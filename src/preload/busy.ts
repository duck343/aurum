import { ipcRenderer } from 'electron';
import { PAGE_CHANNEL } from '../shared/page';

const SEARCH = '[type=search], [role=searchbox], [role=combobox], [name=q]';

export function reportBusy(): void {
  const edited = new Set<HTMLElement>();
  let sent = false;

  const holdsText = (field: HTMLElement) => {
    if (!field.isConnected) return false;
    const text = field instanceof HTMLInputElement || field instanceof HTMLTextAreaElement ? field.value : field.textContent;
    return !!text?.trim();
  };
  const inCall = () => [...document.querySelectorAll('video, audio')].some((media) => {
    const { srcObject, paused } = media as HTMLMediaElement;
    return srcObject instanceof MediaStream && !paused;
  });
  const report = () => {
    for (const field of edited) if (!holdsText(field)) edited.delete(field);
    const busy = edited.size > 0 || inCall();
    if (busy === sent) return;
    sent = busy;
    ipcRenderer.send(PAGE_CHANNEL.busy, busy);
  };

  addEventListener('input', (event) => {
    const target = event.composedPath()[0];
    if (!event.isTrusted || !(target instanceof HTMLElement) || target.matches(SEARCH)) return;
    if (target instanceof HTMLInputElement && /^(checkbox|radio|range|color|button|submit)$/.test(target.type)) return;
    edited.add(target);
    report();
  }, true);
  addEventListener('submit', (event) => {
    for (const field of edited) if ((event.target as HTMLElement).contains(field)) edited.delete(field);
    report();
  }, true);
  for (const name of ['playing', 'pause', 'emptied']) addEventListener(name, report, true);
  ipcRenderer.on(PAGE_CHANNEL.busy, report);
}
