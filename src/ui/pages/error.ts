import { LANG, S } from '../strings';

document.documentElement.lang = LANG;

const params = new URLSearchParams(location.search);
const failed = params.get('url') ?? '';
const reason = params.get('reason') ?? '';
const code = params.get('code') ?? '';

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

const special = reason === 'ERR_BLOCKED_BY_CLIENT' ? 'block' : reason === 'AURUM_HTTPS' ? 'http' : null;
const title = special === 'block' ? S.blockedTitle : special === 'http' ? S.httpsTitle : S.errorTitle;
document.title = title;
text('error-title', title);
text('error-host', host);
text('error-reason', special === 'block' ? S.blockedText : special === 'http' ? S.httpsText : S.errors[reason] ?? (reason.startsWith('ERR_CERT') ? S.certFallback : S.errorUnknown));
text('error-code', reason && reason !== 'AURUM_HTTPS' ? `${reason} (${code})` : '');

const retry = document.getElementById('error-retry') as HTMLButtonElement;
retry.textContent = special === 'block' ? S.blockedProceed : special === 'http' ? S.httpsProceed : S.retry;
retry.hidden = !retryable;
retry.addEventListener('click', () => {
  location.href = special ? `app://aurum/pages/allow?k=${special}&u=${encodeURIComponent(failed)}` : failed;
});
