import { shell } from 'electron';
import { execFile } from 'node:child_process';
import { OLD_REGISTRY } from './legacy';
import { storeBuild } from './store-mode';

export type DefaultState = 'yes' | 'no' | 'unregistered' | 'unknown';

const APP = 'Aurum';
const NAME = 'Aurum';
const URL_CLASS = 'AurumURL';
const HTML_CLASS = 'AurumHTML';
const CLIENT = `HKCU\\Software\\Clients\\StartMenuInternet\\${APP}`;
const CLASSES = 'HKCU\\Software\\Classes';
const REGISTERED = 'HKCU\\Software\\RegisteredApplications';
const ASSOC = 'HKCU\\Software\\Microsoft\\Windows\\Shell\\Associations\\UrlAssociations\\https';

function reg(args: string[]): Promise<{ ok: boolean; out: string }> {
  return new Promise((resolve) => {
    execFile('reg.exe', args, { windowsHide: true, timeout: 8000 }, (error, stdout) => resolve({ ok: !error, out: String(stdout ?? '') }));
  });
}

function value(out: string, name: string): string | null {
  for (const line of out.split(/\r?\n/)) {
    const parts = line.trim().split(/\s{2,}|\t/);
    if (parts[0]?.toLowerCase() === name.toLowerCase() && parts.length >= 3) return parts.slice(2).join(' ').trim();
  }
  return null;
}

export async function defaultStatus(): Promise<DefaultState> {
  if (process.platform !== 'win32') return 'unknown';
  if (!storeBuild) {
    const registered = await reg(['query', REGISTERED, '/v', APP]);
    if (!registered.ok) return 'unregistered';
  }
  const latest = await reg(['query', `${ASSOC}\\UserChoiceLatest\\ProgId`, '/v', 'ProgId']);
  const classic = latest.ok ? latest : await reg(['query', `${ASSOC}\\UserChoice`, '/v', 'ProgId']);
  const progId = value(classic.out, 'ProgId');
  if (!classic.ok || !progId) return 'no';
  if (!storeBuild) return progId === URL_CLASS ? 'yes' : 'no';
  if (!/^AppX[a-z0-9]+$/i.test(progId)) return 'no';
  const owner = await reg(['query', `${CLASSES}\\${progId}\\Application`, '/v', 'ApplicationName']);
  return /aurum/i.test(value(owner.out, 'ApplicationName') ?? '') ? 'yes' : 'no';
}

export async function registerSelf(exe: string): Promise<boolean> {
  if (storeBuild) return true;
  await reg(['delete', REGISTERED, '/v', OLD_REGISTRY.app, '/f']);
  for (const key of [`HKCU\\Software\\Clients\\StartMenuInternet\\${OLD_REGISTRY.app}`, `${CLASSES}\\${OLD_REGISTRY.url}`, `${CLASSES}\\${OLD_REGISTRY.html}`]) {
    await reg(['delete', key, '/f']);
  }
  const icon = `${exe},0`;
  const open = `"${exe}" -- "%1"`;
  const writes: Array<[string, string, string]> = [
    [`${CLASSES}\\${URL_CLASS}`, '', `${NAME} URL`],
    [`${CLASSES}\\${URL_CLASS}`, 'URL Protocol', ''],
    [`${CLASSES}\\${URL_CLASS}\\DefaultIcon`, '', icon],
    [`${CLASSES}\\${URL_CLASS}\\shell\\open\\command`, '', open],
    [`${CLASSES}\\${HTML_CLASS}`, '', `${NAME} HTML-Dokument`],
    [`${CLASSES}\\${HTML_CLASS}\\DefaultIcon`, '', icon],
    [`${CLASSES}\\${HTML_CLASS}\\shell\\open\\command`, '', open],
    [CLIENT, '', NAME],
    [`${CLIENT}\\DefaultIcon`, '', icon],
    [`${CLIENT}\\shell\\open\\command`, '', `"${exe}"`],
    [`${CLIENT}\\Capabilities`, 'ApplicationName', NAME],
    [`${CLIENT}\\Capabilities`, 'ApplicationDescription', 'Der Browser ohne Ballast'],
    [`${CLIENT}\\Capabilities`, 'ApplicationIcon', icon],
    [`${CLIENT}\\Capabilities\\URLAssociations`, 'http', URL_CLASS],
    [`${CLIENT}\\Capabilities\\URLAssociations`, 'https', URL_CLASS],
    [`${CLIENT}\\Capabilities\\FileAssociations`, '.htm', HTML_CLASS],
    [`${CLIENT}\\Capabilities\\FileAssociations`, '.html', HTML_CLASS],
    [`${CLIENT}\\Capabilities\\FileAssociations`, '.pdf', HTML_CLASS],
    [`${CLIENT}\\Capabilities\\FileAssociations`, '.svg', HTML_CLASS],
    [`${CLIENT}\\Capabilities\\StartMenu`, 'StartMenuInternet', APP],
    [REGISTERED, APP, `Software\\Clients\\StartMenuInternet\\${APP}\\Capabilities`],
  ];
  for (const [key, name, data] of writes) {
    const args = ['add', key, ...(name ? ['/v', name] : ['/ve']), '/t', 'REG_SZ', '/d', data, '/f'];
    if (!(await reg(args)).ok) return false;
  }
  return true;
}

export async function openDefaultsPage(registered: boolean): Promise<void> {
  await shell.openExternal(registered && !storeBuild ? `ms-settings:defaultapps?registeredAppUser=${APP}` : 'ms-settings:defaultapps');
}
