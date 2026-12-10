import { app, nativeImage } from 'electron';
import { execFile } from 'node:child_process';
import { createReadStream } from 'node:fs';
import { copyFile, mkdir, open, realpath, rename, stat, unlink, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { Readable } from 'node:stream';

export type LookSlot = 'background' | 'logo';
export interface LookFile { kind: 'image' | 'video'; type: string; name: string; file: string; rev: number; still: boolean }
export class LookError extends Error {
  constructor(readonly code: 'missing' | 'big' | 'unsupported') {
    super(code);
    this.name = 'LookError';
  }
}

const BASENAME = /^(background|logo)-\d+\.[a-z0-9]{2,5}(?![\s\S])/;
const IMAGE_LIMIT = 100 * 1024 * 1024;
const VIDEO_LIMIT = 2 * 1024 * 1024 * 1024;
const TYPES: Record<string, string> = {
  png: 'image/png', apng: 'image/apng', jpg: 'image/jpeg', jpeg: 'image/jpeg', jfif: 'image/jpeg',
  gif: 'image/gif', webp: 'image/webp', avif: 'image/avif', svg: 'image/svg+xml', bmp: 'image/bmp', ico: 'image/x-icon',
  mp4: 'video/mp4', m4v: 'video/mp4', mov: 'video/mp4', webm: 'video/webm', mkv: 'video/x-matroska',
  ogv: 'video/ogg', ogg: 'video/ogg',
};
let lastRev = 0;

function folder(): string {
  return path.join(app.getPath('userData'), 'look');
}

function detect(bytes: Buffer, source: string): string {
  const hex = bytes.subarray(0, 16).toString('hex');
  const text = bytes.toString('latin1');
  if (hex.startsWith('89504e470d0a1a0a')) return 'png';
  if (hex.startsWith('ffd8ff')) return 'jpg';
  if (/^GIF8[79]a/.test(text)) return 'gif';
  if (text.startsWith('RIFF')) {
    if (text.slice(8, 12) === 'WEBP') return 'webp';
    if (text.slice(8, 12) === 'AVI ') return 'avi';
  }
  if (hex.startsWith('00000100')) return 'ico';
  if (text.startsWith('BM')) return 'bmp';
  if (/^(49492a00|4d4d002a|49492b00|4d4d002b)/.test(hex)) return 'tiff';
  if (hex.startsWith('4949bc01')) return 'jxr';
  if (hex.startsWith('ff0a') || hex.startsWith('0000000c4a584c200d0a870a')) return 'jxl';
  if (hex.startsWith('0000000c6a5020200d0a870a') || hex.startsWith('ff4fff51')) return 'jp2';
  if (text.startsWith('8BPS')) return 'psd';
  if (text.startsWith('DDS ')) return 'dds';
  if (text.slice(4, 8) === 'ftyp') {
    const brands = text.slice(8, Math.min(bytes.readUInt32BE(0), bytes.length));
    if (/avif|avis/.test(brands)) return 'avif';
    if (/heic|heix|hevc|hevx|mif1|msf1/.test(brands)) return 'heif';
    if (/jp2 |jpx |jpm /.test(brands)) return 'jp2';
    if (brands.startsWith('crx ')) return 'raw';
    if (brands.startsWith('qt  ')) return 'mov';
    if (/isom|iso[2-9]|mp4[12]|avc1|M4V |M4VH|M4VP|MSNV|dash/.test(brands)) return 'mp4';
    return 'unknown';
  }
  if (text.slice(4, 8) === 'moov' || text.slice(4, 8) === 'mdat') return 'mov';
  if (hex.startsWith('1a45dfa3')) return text.includes('webm') ? 'webm' : 'mkv';
  if (text.startsWith('OggS')) return 'ogv';
  if (text.startsWith('FLV')) return 'flv';
  if (hex.startsWith('3026b2758e66cf11a6d900aa0062ce6c')) return 'wmv';
  if (/^000001(ba|b3)/.test(hex)) return 'mpg';
  if (/<svg[\s>]/i.test(bytes.toString('utf8').replace(/\0/g, ''))) return 'svg';
  return path.extname(source).slice(1).toLowerCase();
}

const DECODE = `
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName PresentationCore
$inputStream = [IO.File]::OpenRead($env:AURUM_LOOK_SOURCE)
try {
  $decoder = [Windows.Media.Imaging.BitmapDecoder]::Create($inputStream, [Windows.Media.Imaging.BitmapCreateOptions]::PreservePixelFormat, [Windows.Media.Imaging.BitmapCacheOption]::OnLoad)
  $frame = $decoder.Frames[0]
  $orientation = 1
  try { $orientation = [int]$frame.Metadata.GetQuery('/app1/ifd/{ushort=274}') } catch {
    try { $orientation = [int]$frame.Metadata.GetQuery('/ifd/{ushort=274}') } catch {}
  }
  $transform = New-Object Windows.Media.TransformGroup
  switch ($orientation) {
    2 { $transform.Children.Add((New-Object Windows.Media.ScaleTransform(-1, 1))) }
    3 { $transform.Children.Add((New-Object Windows.Media.RotateTransform(180))) }
    4 { $transform.Children.Add((New-Object Windows.Media.ScaleTransform(1, -1))) }
    5 { $transform.Children.Add((New-Object Windows.Media.ScaleTransform(-1, 1))); $transform.Children.Add((New-Object Windows.Media.RotateTransform(270))) }
    6 { $transform.Children.Add((New-Object Windows.Media.RotateTransform(90))) }
    7 { $transform.Children.Add((New-Object Windows.Media.ScaleTransform(-1, 1))); $transform.Children.Add((New-Object Windows.Media.RotateTransform(90))) }
    8 { $transform.Children.Add((New-Object Windows.Media.RotateTransform(270))) }
  }
  $longest = [Math]::Max($frame.PixelWidth, $frame.PixelHeight)
  if ($longest -gt 3840) { $scale = 3840.0 / $longest; $transform.Children.Add((New-Object Windows.Media.ScaleTransform($scale, $scale))) }
  $bitmap = $frame
  if ($transform.Children.Count -gt 0) { $bitmap = New-Object Windows.Media.Imaging.TransformedBitmap($frame, $transform) }
  $encoder = New-Object Windows.Media.Imaging.PngBitmapEncoder
  $encoder.Frames.Add([Windows.Media.Imaging.BitmapFrame]::Create($bitmap))
  $outputStream = [IO.File]::Create($env:AURUM_LOOK_TARGET)
  try { $encoder.Save($outputStream) } finally { $outputStream.Dispose() }
} finally { $inputStream.Dispose() }
`;

async function convert(source: string, target: string): Promise<void> {
  try {
    await new Promise<void>((resolve, reject) => {
      const shell = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
      execFile(shell, ['-NoProfile', '-NonInteractive', '-Command', DECODE], {
        windowsHide: true, timeout: 30_000, maxBuffer: 65536,
        env: { ...process.env, AURUM_LOOK_SOURCE: source, AURUM_LOOK_TARGET: target },
      }, (error) => error ? reject(error) : resolve());
    });
    if ((await stat(target)).size > 0) return;
  } catch {}
  try {
    const image = await nativeImage.createThumbnailFromPath(source, { width: 2560, height: 2560 });
    if (!image.isEmpty()) {
      const png = image.toPNG();
      if (png.length > 0) {
        await writeFile(target, png);
        return;
      }
    }
  } catch {}
  throw new LookError('unsupported');
}

export async function importLookFile(slot: LookSlot, source: string): Promise<LookFile> {
  if (slot !== 'background' && slot !== 'logo') throw new LookError('unsupported');
  const info = await stat(source).catch(() => null);
  if (!info?.isFile()) throw new LookError('missing');
  const handle = await open(source, 'r').catch(() => null);
  if (!handle) throw new LookError('missing');
  const bytes = Buffer.alloc(65536);
  let length: number;
  try { length = (await handle.read(bytes, 0, bytes.length, 0)).bytesRead; } finally { await handle.close(); }
  const detected = detect(bytes.subarray(0, length), source);
  const video = /^(mp4|m4v|mov|webm|mkv|ogv|ogg|avi|wmv|asf|flv|mpg|mpeg|mpe|m2v|mts|m2ts|ts|vob|3gp|3g2)$/.test(detected);
  if (info.size > (video ? VIDEO_LIMIT : IMAGE_LIMIT)) throw new LookError('big');
  const nativeType = TYPES[detected];
  const ext = nativeType ? detected : 'png';
  const dir = folder();
  await mkdir(dir, { recursive: true });
  let rev: number;
  let file: string;
  let target: string;
  let part: string;
  for (;;) {
    rev = lastRev = Math.max(Date.now(), lastRev + 1);
    file = `${slot}-${rev}.${ext}`;
    target = path.join(dir, file);
    part = `${target}.part`;
    if (await stat(target).catch(() => null)) continue;
    try {
      const reservation = await open(part, 'wx');
      await reservation.close();
      break;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
    }
  }
  try {
    if (nativeType) await copyFile(source, part);
    else await convert(path.resolve(source), part);
    await rename(part, target);
  } catch (error) {
    await unlink(part).catch(() => {});
    throw error;
  }
  return { kind: nativeType && video ? 'video' : 'image', type: nativeType || 'image/png', name: path.basename(source), file, rev, still: !nativeType && video };
}

export function cleanLookFile(value: unknown): LookFile | null {
  if (!value || typeof value !== 'object') return null;
  const item = value as LookFile;
  if ((item.kind !== 'image' && item.kind !== 'video') || typeof item.type !== 'string' ||
      !Object.values(TYPES).includes(item.type) || !item.type.startsWith(`${item.kind}/`) ||
      typeof item.name !== 'string' || typeof item.file !== 'string' || !BASENAME.test(item.file) ||
      !Number.isSafeInteger(item.rev) || item.rev < 0 || typeof item.still !== 'boolean') return null;
  return { kind: item.kind, type: item.type, name: item.name, file: item.file, rev: item.rev, still: item.still };
}

export async function removeLookFile(file: string): Promise<void> {
  if (typeof file === 'string' && BASENAME.test(file)) await unlink(path.join(folder(), file)).catch(() => {});
}

export async function serveLookFile(request: Request, file: LookFile | null): Promise<Response> {
  if (!cleanLookFile(file)) return new Response(null, { status: 404 });
  const headers = new Headers({
    'content-type': file!.type,
    'x-content-type-options': 'nosniff',
    'cache-control': 'private, max-age=31536000, immutable',
    'cross-origin-resource-policy': 'same-origin',
    'content-security-policy': "default-src 'none'; style-src 'unsafe-inline'; sandbox",
    'accept-ranges': 'bytes',
  });
  try {
    const dir = await realpath(folder());
    const target = await realpath(path.join(dir, file!.file));
    if (path.dirname(target).toLowerCase() !== dir.toLowerCase()) return new Response(null, { status: 404 });
    const handle = await open(target, 'r');
    try {
      const info = await handle.stat();
      if (!info.isFile()) { await handle.close(); return new Response(null, { status: 404 }); }
      const size = info.size;
      let start = 0;
      let end = size - 1;
      const range = request.headers.get('range');
      if (range !== null) {
        const match = /^bytes=(\d*)-(\d*)$/.exec(range);
        let valid = !!match && !!(match[1] || match[2]) && size > 0;
        if (match && valid) {
          if (!match[1]) {
            const suffix = Number(match[2]);
            valid = Number.isSafeInteger(suffix) && suffix > 0;
            start = Math.max(0, size - suffix);
          } else {
            start = Number(match[1]);
            end = match[2] ? Number(match[2]) : size - 1;
            valid = Number.isSafeInteger(start) && Number.isSafeInteger(end) && start < size && start <= end;
            end = Math.min(end, size - 1);
          }
        }
        if (!valid) {
          await handle.close();
          headers.set('content-range', `bytes */${size}`);
          headers.set('content-length', '0');
          return new Response(null, { status: 416, headers });
        }
        headers.set('content-range', `bytes ${start}-${end}/${size}`);
      }
      headers.set('content-length', String(Math.max(0, end - start + 1)));
      if (request.method === 'HEAD' || size === 0) {
        await handle.close();
        return new Response(null, { status: range === null ? 200 : 206, headers });
      }
      const stream = createReadStream(target, { fd: handle, start, end });
      const body = Readable.toWeb(stream) as ReadableStream<Uint8Array>;
      return new Response(body, { status: range === null ? 200 : 206, headers });
    } catch (error) {
      await handle.close().catch(() => {});
      throw error;
    }
  } catch {
    return new Response(null, { status: 404 });
  }
}
