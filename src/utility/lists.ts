import { net } from 'electron';
import { createHash } from 'node:crypto';
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { CATALOG_URL, ENGINE_CRATE, ENGINE_LAYOUT, pickSources, preprocess, type ListJob } from '../shared/lists-core';

const MAX_LIST_BYTES = 40 * 1024 * 1024;
const MAX_LISTS = 80;
const FETCH_TIMEOUT_MS = 30000;

interface UpdateRequest {
  directory: string;
  nativePath: string;
  resourcesPath: string;
  force: boolean;
}

interface NativeList {
  text: string;
  permissions: number;
  hosts: boolean;
}

interface NativeModule {
  Shield: { fromLists(lists: NativeList[], resources: string | null): { serialize(): Buffer } };
}

interface Cached {
  text: string | null;
  changed: boolean;
}

function fileFor(directory: string, url: string): string {
  return path.join(directory, 'lists', createHash('sha1').update(url).digest('hex').slice(0, 16));
}

async function readText(file: string): Promise<string | null> {
  try {
    return await readFile(file, 'utf8');
  } catch {
    return null;
  }
}

async function fetchCached(directory: string, url: string): Promise<Cached> {
  const base = fileFor(directory, url);
  const [previous, tag] = await Promise.all([readText(`${base}.txt`), readText(`${base}.etag`)]);
  const headers: Record<string, string> = {};
  if (previous !== null && tag) headers['if-none-match'] = tag;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
  try {
    const response = await net.fetch(url, { headers, signal: controller.signal, redirect: 'follow', cache: 'no-store' });
    if (response.status === 304 && previous !== null) return { text: previous, changed: false };
    if (!response.ok) return { text: previous, changed: false };
    const text = await response.text();
    if (text.length === 0 || text.length > MAX_LIST_BYTES) return { text: previous, changed: false };
    if (text === previous) return { text, changed: false };
    await writeFile(`${base}.txt`, text);
    await writeFile(`${base}.etag`, response.headers.get('etag') ?? '');
    return { text, changed: true };
  } catch {
    return { text: previous, changed: false };
  } finally {
    clearTimeout(timer);
  }
}

async function update(request: UpdateRequest) {
  const started = performance.now();
  await mkdir(path.join(request.directory, 'lists'), { recursive: true });
  const catalog = await fetchCached(request.directory, CATALOG_URL);
  if (catalog.text === null) throw new Error('catalog unavailable');
  const jobs: ListJob[] = pickSources(JSON.parse(catalog.text)).slice(0, MAX_LISTS);
  if (jobs.length === 0) throw new Error('catalog has no lists');
  const results = await Promise.all(jobs.map((job) => fetchCached(request.directory, job.url)));
  const mainLists: NativeList[] = [];
  const cookieLists: NativeList[] = [];
  let missing = 0;
  results.forEach((result, index) => {
    const job = jobs[index]!;
    if (result.text === null) {
      missing++;
      return;
    }
    let text = result.text;
    if (!job.hosts) {
      try {
        text = preprocess(job.title, text);
      } catch {
        missing++;
        return;
      }
    }
    (job.layer === 'cookies' ? cookieLists : mainLists).push({ text, permissions: job.permissions, hosts: job.hosts });
  });
  const changed = catalog.changed || results.some((result) => result.changed);
  const count = mainLists.length + cookieLists.length;
  const engineFile = path.join(request.directory, 'engine.dat');
  const cookieFile = path.join(request.directory, 'cookies.dat');
  const metaText = await readText(path.join(request.directory, 'engine.json'));
  let layoutOk = false;
  try {
    layoutOk = metaText !== null && (JSON.parse(metaText) as { layout?: number }).layout === ENGINE_LAYOUT;
  } catch {}
  if (missing > jobs.length / 2) throw new Error(`${missing} of ${jobs.length} lists unavailable`);
  if (mainLists.length === 0) throw new Error('no main lists available');
  if (!changed && layoutOk && !request.force) {
    return { changed: false, lists: count, missing, ms: Math.round(performance.now() - started) };
  }
  const native = require(request.nativePath) as NativeModule;
  const resources = await readText(request.resourcesPath);
  const data = native.Shield.fromLists(mainLists, resources).serialize();
  const cookieData = native.Shield.fromLists(cookieLists, resources).serialize();
  await writeFile(`${engineFile}.tmp`, data);
  await writeFile(`${cookieFile}.tmp`, cookieData);
  await rename(`${engineFile}.tmp`, engineFile);
  await rename(`${cookieFile}.tmp`, cookieFile);
  const bytes = data.length + cookieData.length;
  await writeFile(path.join(request.directory, 'engine.json'), JSON.stringify({ crate: ENGINE_CRATE, layout: ENGINE_LAYOUT, builtAt: Date.now(), lists: count, missing, bytes }));
  return { changed: true, lists: count, missing, bytes, ms: Math.round(performance.now() - started) };
}

process.parentPort.on('message', (event) => {
  const request = event.data as UpdateRequest;
  update(request).then(
    (result) => process.parentPort.postMessage({ ok: true, ...result }),
    (error: unknown) => process.parentPort.postMessage({ ok: false, error: String(error instanceof Error ? error.message : error) }),
  );
});
