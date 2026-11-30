import { app } from 'electron';
import { existsSync } from 'node:fs';
import { copyFile, mkdir, stat } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

export const storeBuild = process.windowsStore === true || (app.isPackaged && existsSync(path.join(path.dirname(process.execPath), '..', 'AppxManifest.xml'))) || (!app.isPackaged && process.argv.includes('--aurum-store-test'));
export const sharedDir = path.join(os.homedir(), '.aurum');

export function bundledMcpServer(): string {
  return app.isPackaged ? path.join(process.resourcesPath, 'app.asar.unpacked', 'dist', 'mcp', 'aurum-mcp.mjs') : path.join(__dirname, '..', 'mcp', 'aurum-mcp.mjs');
}

export function mcpServerPath(): string {
  return storeBuild ? path.join(sharedDir, 'aurum-mcp.mjs') : bundledMcpServer();
}

export async function shareMcpServer(): Promise<void> {
  if (!storeBuild) return;
  const source = bundledMcpServer();
  const target = mcpServerPath();
  const [from, to] = await Promise.all([stat(source).catch(() => null), stat(target).catch(() => null)]);
  if (!from || (to && to.size === from.size && to.mtimeMs >= from.mtimeMs)) return;
  await mkdir(sharedDir, { recursive: true });
  await copyFile(source, target);
}
