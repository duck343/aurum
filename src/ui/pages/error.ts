import { LANG, S } from '../strings';

document.documentElement.lang = LANG;

const params = new URLSearchParams(location.search);
const failed = params.get('url') ?? '';
const reason = params.get('reason') ?? '';
const code = params.get('code') ?? '';
const kind = params.get('kind') ?? '';

function text(id: string, value: string): void {
  const element = document.getElementById(id);
  if (element) element.textContent = value;
}

let host = failed;
let retryable = false;
try {
  const url = new URL(failed);
  host = url.protocol === 'file:' ? decodeURIComponent(url.pathname) : url.host;
  retryable = ['http:', 'https:', 'file:'].includes(url.protocol);
} catch {}

const special = reason === 'ERR_BLOCKED_BY_CLIENT' ? 'block' : reason === 'AURUM_HTTPS' ? 'http' : reason === 'AURUM_CRASH' ? 'crash' : null;
const title = special === 'block' ? S.blockedTitle : special === 'http' ? S.httpsTitle : special === 'crash' ? S.crashTitle : S.errorTitle;
const crashText = kind === 'oom' ? S.crashMemoryText : S.crashText;
document.title = title;
text('error-title', title);
text('error-host', host);
text('error-reason', special === 'block' ? S.blockedText : special === 'http' ? S.httpsText : special === 'crash' ? crashText : S.errors[reason] ?? (reason.startsWith('ERR_CERT') ? S.certFallback : S.errorUnknown));
text('error-code', special === 'crash' ? `${kind} (${code})` : reason && reason !== 'AURUM_HTTPS' ? `${reason} (${code})` : '');

const retry = document.getElementById('error-retry') as HTMLButtonElement;
retry.textContent = special === 'block' ? S.blockedProceed : special === 'http' ? S.httpsProceed : special === 'crash' ? S.reload : S.retry;
retry.hidden = !retryable;
retry.addEventListener('click', () => {
  if (special === 'crash') location.replace(failed);
  else location.href = special ? `app://aurum/pages/allow?k=${special}&u=${encodeURIComponent(failed)}` : failed;
});
