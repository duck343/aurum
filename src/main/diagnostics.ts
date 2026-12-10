import { app, clipboard } from 'electron';
import os from 'node:os';
import type { Hub } from './hub';
import { M } from './i18n';
import { leanMachine } from './lean';

export function copyDiagnostics(hub: Hub): void {
  const labels = M().diagnostics;
  const extensions = hub.extensions?.list().map((entry) => `${entry.name} ${entry.version}`).join(', ') || '-';
  const gpu = Object.entries(app.getGPUFeatureStatus()).map(([key, value]) => `${key}=${value}`).join(', ');
  const rows = [
    `Aurum ${app.getVersion()}`, `Chromium ${process.versions.chrome}`, `Electron ${process.versions.electron}`,
    `Windows ${os.release()}`, `${labels.arch}: ${process.arch}`, `${labels.cores}: ${os.availableParallelism()}`,
    `RAM: ${Math.round(os.totalmem() / 1024 ** 3)} GB`, `GPU: ${gpu}`, `${labels.lean}: ${leanMachine() ? labels.on : labels.off}`,
    `${labels.tabs}: ${hub.totalTabs().all}`, `${labels.extensions}: ${extensions}`,
  ];
  clipboard.writeText(rows.join('\n'));
}
