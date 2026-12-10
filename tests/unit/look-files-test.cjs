const { app, nativeImage } = require('electron');
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { randomBytes } = require('node:crypto');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aurum-look-'));
app.setPath('userData', dir);
let failed = 0;

function check(name, condition, detail) {
  if (condition) console.log('ok   ' + name);
  else {
    failed++;
    console.log('FAIL ' + name + (detail === undefined ? '' : ' :: ' + String(detail)));
  }
}

async function main() {
  await app.whenReady();
  const root = path.join(__dirname, '..', '..');
  const bundle = path.join(dir, 'look-files.cjs');
  const builder = `require('esbuild').buildSync({entryPoints:[process.env.AURUM_LOOK_ENTRY],outfile:process.env.AURUM_LOOK_BUNDLE,bundle:true,platform:'node',format:'cjs',target:'node24',external:['electron'],logLevel:'warning'})`;
  execFileSync('node', ['-e', builder], {
    cwd: root, stdio: 'inherit', windowsHide: true,
    env: { ...process.env, AURUM_LOOK_ENTRY: path.join(root, 'src/main/look-files.ts'), AURUM_LOOK_BUNDLE: bundle },
  });
  const { importLookFile, removeLookFile, serveLookFile, cleanLookFile, LookError } = require(bundle);
  const source = path.join(dir, "space and umlaut äöü O'Brien.png");
  const width = 37;
  const height = 23;
  const image = nativeImage.createFromBitmap(Buffer.alloc(width * height * 4, 192), { width, height });
  const png = image.toPNG();
  fs.writeFileSync(source, png);
  const imported = await importLookFile('background', source);
  const stored = path.join(dir, 'look', imported.file);
  check('PNG copied byte-equal with special path', fs.readFileSync(stored).equals(png));
  check('PNG metadata', imported.kind === 'image' && imported.type === 'image/png' && !imported.still && imported.name === path.basename(source));
  check('clean accepts imported entry', JSON.stringify(cleanLookFile(imported)) === JSON.stringify(imported));
  const disguised = path.join(dir, 'renamed.xyz');
  fs.copyFileSync(source, disguised);
  const magic = await importLookFile('logo', disguised);
  check('PNG magic overrides unknown extension', magic.type === 'image/png' && magic.file.endsWith('.png') && fs.readFileSync(path.join(dir, 'look', magic.file)).equals(png));
  const misleading = path.join(dir, 'renamed.avi');
  fs.copyFileSync(source, misleading);
  check('PNG magic overrides video extension', (await importLookFile('logo', misleading)).kind === 'image');
  const tiff = path.join(dir, "TIFF ä O'Brien.tiff");
  const shell = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
  const script = `
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName PresentationCore
$inputStream = [IO.File]::OpenRead($env:AURUM_LOOK_SOURCE)
try {
  $decoder = [Windows.Media.Imaging.BitmapDecoder]::Create($inputStream, [Windows.Media.Imaging.BitmapCreateOptions]::PreservePixelFormat, [Windows.Media.Imaging.BitmapCacheOption]::OnLoad)
  $encoder = New-Object Windows.Media.Imaging.TiffBitmapEncoder
  $encoder.Frames.Add($decoder.Frames[0])
  $outputStream = [IO.File]::Create($env:AURUM_LOOK_TARGET)
  try { $encoder.Save($outputStream) } finally { $outputStream.Dispose() }
} finally { $inputStream.Dispose() }
`;
  execFileSync(shell, ['-NoProfile', '-NonInteractive', '-Command', script], {
    windowsHide: true, timeout: 30000,
    env: { ...process.env, AURUM_LOOK_SOURCE: source, AURUM_LOOK_TARGET: tiff },
  });
  const converted = await importLookFile('background', tiff);
  const convertedPath = path.join(dir, 'look', converted.file);
  const decoded = nativeImage.createFromPath(convertedPath);
  check('TIFF converted to PNG with original dimensions', converted.type === 'image/png' && fs.readFileSync(convertedPath).subarray(0, 8).equals(png.subarray(0, 8)) && !decoded.isEmpty() && decoded.getSize().width === width && decoded.getSize().height === height);
  const fakePng = path.join(dir, 'tiff-disguised.png');
  fs.copyFileSync(tiff, fakePng);
  const convertedMagic = await importLookFile('logo', fakePng);
  check('TIFF magic overrides PNG extension', fs.readFileSync(path.join(dir, 'look', convertedMagic.file)).subarray(0, 8).equals(png.subarray(0, 8)));
  const random = path.join(dir, 'random.xyz');
  fs.writeFileSync(random, randomBytes(256));
  async function rejects(name, file, code) {
    try { await importLookFile('logo', file); check(name, false); }
    catch (error) { check(name, error instanceof LookError && error.code === code, error); }
  }
  await rejects('random bytes unsupported', random, 'unsupported');
  await rejects('missing file rejected', path.join(dir, 'absent.png'), 'missing');
  await rejects('directory rejected', dir, 'missing');
  const large = path.join(dir, 'large.png');
  fs.writeFileSync(large, png);
  fs.truncateSync(large, 100 * 1024 * 1024 + 1);
  await rejects('oversized image rejected', large, 'big');
  const request = (range, method = 'GET') => new Request('https://aurum.test/look', { method, headers: range === undefined ? {} : { range } });
  let response = await serveLookFile(request(), imported);
  check('200 streams complete file', response.status === 200 && Buffer.from(await response.arrayBuffer()).equals(png) && response.headers.get('content-length') === String(png.length));
  check('security and cache headers', response.headers.get('content-type') === 'image/png' && response.headers.get('x-content-type-options') === 'nosniff' && response.headers.get('cross-origin-resource-policy') === 'same-origin' && response.headers.get('cache-control') === 'private, max-age=31536000, immutable' && response.headers.get('content-security-policy') === "default-src 'none'; style-src 'unsafe-inline'; sandbox" && response.headers.get('accept-ranges') === 'bytes');
  for (const [range, start, end] of [['bytes=2-8', 2, 8], ['bytes=8-', 8, png.length - 1], ['bytes=-9', png.length - 9, png.length - 1], ['bytes=0-999999', 0, png.length - 1], ['bytes=-999999', 0, png.length - 1]]) {
    response = await serveLookFile(request(range), imported);
    check('206 ' + range, response.status === 206 && response.headers.get('content-range') === `bytes ${start}-${end}/${png.length}` && response.headers.get('content-length') === String(end - start + 1) && Buffer.from(await response.arrayBuffer()).equals(png.subarray(start, end + 1)));
  }
  for (const range of ['bytes=999999-', 'bytes=8-2', 'bytes=-0', 'bytes=-', 'bytes=0-1,4-5', 'items=0-2', 'bytes=9007199254740993-']) {
    response = await serveLookFile(request(range), imported);
    check('416 ' + range, response.status === 416 && response.headers.get('content-range') === `bytes */${png.length}`);
  }
  response = await serveLookFile(request(undefined, 'HEAD'), imported);
  check('HEAD returns length without body', response.status === 200 && response.body === null && response.headers.get('content-length') === String(png.length));
  response = await serveLookFile(request(), imported);
  await response.body.cancel();
  check('stream cancellation completes', true);
  check('null gives 404', (await serveLookFile(request(), null)).status === 404);
  const outside = path.join(dir, 'logo-123.png');
  fs.writeFileSync(outside, png);
  for (const file of ['../logo-123.png', '..\\logo-123.png', outside, 'logo-123.png:stream', 'logo-123.PNG', 'logo-123.png\n', 'background-1.png/../logo-123.png']) {
    check('clean rejects traversal or invalid basename ' + file, cleanLookFile({ ...imported, file }) === null);
    await removeLookFile(file);
    check('remove preserves outside file ' + file, fs.existsSync(outside));
    check('serve rejects unsafe basename ' + file, (await serveLookFile(request(), { ...imported, file })).status === 404);
  }
  for (const change of [{ rev: NaN }, { rev: -1 }, { still: 'false' }, { kind: 'other' }, { type: 'text/html' }, { name: null }]) {
    check('clean rejects invalid fields ' + JSON.stringify(change), cleanLookFile({ ...imported, ...change }) === null);
  }
  const parallel = await Promise.all(Array.from({ length: 5 }, () => importLookFile('logo', source)));
  check('concurrent imports have unique revisions', new Set(parallel.map((entry) => entry.rev)).size === parallel.length);
  await removeLookFile(imported.file);
  check('remove deletes valid file', !fs.existsSync(stored));
  check('missing stored file gives 404', (await serveLookFile(request(), imported)).status === 404);
  await removeLookFile(imported.file);
  check('remove ignores missing file', true);
  check('no partial files left', !fs.readdirSync(path.join(dir, 'look')).some((name) => name.endsWith('.part')));
}

main().catch((error) => { check('test execution', false, error.stack || error); }).finally(() => {
  try { fs.rmSync(dir, { recursive: true, force: true }); }
  catch {}
  app.exit(failed ? 1 : 0);
});
