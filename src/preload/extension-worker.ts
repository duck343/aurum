import { contextBridge, ipcRenderer } from 'electron';

const CHANNEL = 'aurum:installed';
const READY = 'aurum:worker-ready';

type Listener = (details: unknown) => void;

if (process.type === 'service-worker') {
  try {
    contextBridge.exposeInMainWorld('__aurumRuntime', {
      onInstalled: (listener: Listener) => {
        ipcRenderer.on(CHANNEL, (_event, details) => listener(details));
      },
      ready: () => ipcRenderer.invoke(READY).then((details) => details ?? null, () => null),
    });
    contextBridge.executeInMainWorld({
      func: () => {
        const scope = globalThis as unknown as { __aurumRuntime?: { onInstalled(listener: (details: unknown) => void): void; ready(): Promise<unknown> }; chrome?: { runtime?: { onInstalled?: { addListener(l: (d: unknown) => void): void; removeListener(l: (d: unknown) => void): void; hasListener(l: (d: unknown) => void): boolean } } } };
        const bridge = scope.__aurumRuntime;
        delete scope.__aurumRuntime;
        const event = scope.chrome?.runtime?.onInstalled;
        if (!bridge || !event) return;
        const listeners = new Map<(d: unknown) => void, (d: unknown) => void>();
        let fired = false;
        let waiting: { details: unknown } | null = null;
        let scheduled = false;
        const add = event.addListener.bind(event);
        const remove = event.removeListener.bind(event);
        const dispatch = (details: unknown) => {
          fired = true;
          for (const listener of listeners.keys()) {
            try {
              listener(details);
            } catch (error) {
              console.error(error);
            }
          }
        };
        const flush = () => {
          if (scheduled || !waiting) return;
          scheduled = true;
          setTimeout(() => {
            const held = waiting;
            waiting = null;
            if (held && !fired) dispatch(held.details);
          }, 0);
        };
        event.addListener = (listener) => {
          if (typeof listener !== 'function' || listeners.has(listener)) return;
          const wrapped = (details: unknown) => {
            fired = true;
            listener(details);
          };
          listeners.set(listener, wrapped);
          add(wrapped);
          flush();
        };
        event.removeListener = (listener) => {
          const wrapped = listeners.get(listener);
          if (!wrapped) return;
          listeners.delete(listener);
          remove(wrapped);
        };
        event.hasListener = (listener) => listeners.has(listener);
        const receive = (details: unknown) => {
          if (fired || !details) return;
          waiting = { details };
          if (listeners.size) flush();
        };
        bridge.onInstalled(receive);
        void bridge.ready().then(receive);
      },
    });
  } catch {}
}
