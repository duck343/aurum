import { app } from 'electron';
import os from 'node:os';

const FEW_CORES = 4;
const LITTLE_MEMORY = 6 * 1024 ** 3;

let drawing: boolean | null = null;

function softwareDrawing(): boolean {
  if (drawing === null) drawing = !String(app.getGPUFeatureStatus().gpu_compositing ?? '').startsWith('enabled');
  return drawing;
}

app.on('gpu-info-update', () => {
  drawing = null;
});

const forced = app.isPackaged ? undefined : process.argv.find((arg) => arg.startsWith('--aurum-lean='))?.slice(13);

export function leanMachine(): boolean {
  if (forced) return forced === '1';
  return os.availableParallelism() <= FEW_CORES || os.totalmem() < LITTLE_MEMORY || softwareDrawing();
}
