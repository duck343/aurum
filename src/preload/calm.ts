import { AGENT_PAGE_ARG, type PageCalm } from '../shared/page';

const RUNNABLE = /^$|^module$|javascript|ecmascript/i;
const ACTIVE = 'iframe, frame, [onload], [onerror], meta[http-equiv=refresh i]';

export function watchCalm(): void {
  if (!process.isMainFrame || !process.argv.includes(AGENT_PAGE_ARG)) return;
  let changedAt = performance.now();
  let scripted = false;
  new MutationObserver((records) => {
    changedAt = performance.now();
    if (scripted) return;
    for (const record of records) {
      for (const node of record.addedNodes) {
        if (/^script$/i.test(node.nodeName) && RUNNABLE.test((node as Element).getAttribute('type') ?? '')) scripted = true;
      }
    }
  }).observe(document, { subtree: true, childList: true, characterData: true, attributes: true });
  (globalThis as { aurumCalm?: () => PageCalm }).aurumCalm = () => ({
    size: document.body ? document.body.innerText.length : 0,
    quietMs: performance.now() - changedAt,
    inert: !scripted && !document.querySelector(ACTIVE),
  });
}
