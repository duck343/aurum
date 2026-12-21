import { app } from 'electron';
import { open, type FileHandle } from 'node:fs/promises';
import path from 'node:path';

const MAX_RESOURCES = 24 * 1024 * 1024;
const MAX_IMAGE = 1024 * 1024;
const WANTED = 64;
const RT_ICON = 3;
const RT_GROUP_ICON = 14;

const byExtension = new Map<string, Promise<string>>();

async function bytesAt(handle: FileHandle, at: number, length: number): Promise<Buffer> {
  const buffer = Buffer.alloc(length);
  const { bytesRead } = await handle.read(buffer, 0, length, at);
  return buffer.subarray(0, bytesRead);
}

function children(resources: Buffer, at: number): Array<{ id: number; at: number; folder: boolean }> {
  const count = resources.readUInt16LE(at + 12) + resources.readUInt16LE(at + 14);
  const out = [];
  for (let index = 0; index < count; index++) {
    const entry = at + 16 + index * 8;
    const target = resources.readUInt32LE(entry + 4);
    out.push({ id: resources.readUInt32LE(entry), at: target & 0x7fffffff, folder: target >>> 31 === 1 });
  }
  return out;
}

function firstLeaf(resources: Buffer, base: number, start: { at: number; folder: boolean } | undefined): Buffer | null {
  let spot = start;
  for (let depth = 0; spot?.folder; depth++) {
    if (depth > 2) return null;
    spot = children(resources, spot.at)[0];
  }
  if (!spot) return null;
  const from = resources.readUInt32LE(spot.at) - base;
  const size = resources.readUInt32LE(spot.at + 4);
  return from >= 0 && size > 0 && size <= MAX_IMAGE && from + size <= resources.length ? resources.subarray(from, from + size) : null;
}

async function resourcesOf(handle: FileHandle): Promise<{ data: Buffer; base: number } | null> {
  const head = await bytesAt(handle, 0, 8192);
  const pe = head.readUInt32LE(0x3c);
  if (head.readUInt16LE(0) !== 0x5a4d || head.readUInt32LE(pe) !== 0x4550) return null;
  const optional = pe + 24;
  const base = head.readUInt32LE(optional + (head.readUInt16LE(optional) === 0x20b ? 112 : 96) + 16);
  if (!base) return null;
  const sections = optional + head.readUInt16LE(pe + 20);
  for (let index = 0; index < head.readUInt16LE(pe + 6); index++) {
    const section = sections + index * 40;
    const start = head.readUInt32LE(section + 12);
    const size = head.readUInt32LE(section + 16);
    if (base < start || base >= start + size) continue;
    return { data: await bytesAt(handle, head.readUInt32LE(section + 20) + base - start, Math.min(size - (base - start), MAX_RESOURCES)), base };
  }
  return null;
}

async function programIcon(file: string): Promise<string> {
  const handle = await open(file, 'r');
  try {
    const found = await resourcesOf(handle);
    if (!found) return '';
    const { data, base } = found;
    const types = children(data, 0);
    const images = types.find((entry) => entry.id === RT_ICON);
    const group = firstLeaf(data, base, types.find((entry) => entry.id === RT_GROUP_ICON));
    if (!images || !group) return '';
    const sizes = Array.from({ length: group.readUInt16LE(4) }, (_item, index) => {
      const at = 6 + index * 14;
      return { at, width: group[at]! || 256, bits: group.readUInt16LE(at + 6) };
    }).sort((a, b) => b.bits - a.bits || a.width - b.width);
    const deep = sizes.filter((size) => size.bits === sizes[0]!.bits);
    const best = deep.find((size) => size.width >= WANTED) ?? deep.at(-1);
    if (!best) return '';
    const id = group.readUInt16LE(best.at + 12);
    const image = firstLeaf(data, base, children(data, images.at).find((entry) => entry.id === id));
    if (!image) return '';
    const header = Buffer.alloc(22);
    header.writeUInt16LE(1, 2);
    header.writeUInt16LE(1, 4);
    group.copy(header, 6, best.at, best.at + 8);
    header.writeUInt32LE(image.length, 14);
    header.writeUInt32LE(22, 18);
    return `data:image/x-icon;base64,${Buffer.concat([header, image]).toString('base64')}`;
  } finally {
    await handle.close();
  }
}

function extensionIcon(extension: string): Promise<string> {
  let icon = byExtension.get(extension);
  if (!icon) {
    icon = app.getFileIcon(path.join(app.getPath('temp'), `aurum-dateisymbol${extension}`), { size: 'normal' })
      .then((image) => (image.isEmpty() ? '' : `data:image/png;base64,${image.toPNG().toString('base64')}`), () => '');
    byExtension.set(extension, icon);
  }
  return icon;
}

export async function fileIcon(file: string, complete: boolean): Promise<string> {
  const extension = path.extname(file).toLowerCase();
  if (complete && extension === '.exe') {
    const own = await programIcon(file).catch(() => '');
    if (own) return own;
  }
  return extensionIcon(/^\.[\w-]{1,24}$/.test(extension) ? extension : '.unbekannt');
}
