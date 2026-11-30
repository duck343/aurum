import * as electron from 'electron';

interface Components {
  whenReady(): Promise<unknown>;
  status(): Record<string, { status: string; version: string | null }>;
}

const GATE_TIMEOUT_MS = 4000;

export interface DrmStart {
  gate: Promise<void>;
  isReady: () => boolean;
  settled: Promise<{ ok: boolean; ms: number; detail: string }>;
}

export function startDrm(): DrmStart {
  const components = (electron as unknown as { components?: Components }).components;
  const t0 = performance.now();
  if (!components) {
    const none = { ok: false, ms: 0, detail: 'components api missing' };
    return { gate: Promise.resolve(), isReady: () => true, settled: Promise.resolve(none) };
  }
  const settled = components.whenReady().then(
    () => ({ ok: true, ms: Math.round(performance.now() - t0), detail: JSON.stringify(components.status()) }),
    (error: unknown) => ({ ok: false, ms: Math.round(performance.now() - t0), detail: String(error) }),
  );
  const timeout = new Promise<void>((resolve) => setTimeout(resolve, GATE_TIMEOUT_MS));
  const gate = Promise.race([settled.then(() => undefined), timeout]);
  let ready = false;
  void settled.then(() => {
    ready = true;
  });
  return { gate, isReady: () => ready, settled };
}
