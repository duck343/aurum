self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (e) => e.waitUntil(self.clients.claim()));
self.addEventListener('message', async (e) => {
  if (!e.data || !e.data.probe) return;
  const out = {};
  for (const kind of ['allowed', 'blocked']) {
    try {
      const res = await fetch(`/probe-sw-${kind}.txt`, { cache: 'no-store' });
      out[kind] = res.status;
    } catch (err) {
      out[kind] = 'failed';
    }
  }
  e.ports[0].postMessage(out);
});
