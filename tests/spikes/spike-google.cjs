const { session } = require('electron');
const { spikes, makeWindow } = require('./run.cjs');

spikes.google = async () => {
  const ses = session.defaultSession;
  const win = makeWindow();
  win.show();
  const visited = [];
  let blockedNotice = false;
  win.webContents.on('did-navigate', (event, url) => {
    visited.push(url.split('?')[0].slice(0, 90));
  });
  win.webContents.on('did-finish-load', async () => {
    try {
      const text = await win.webContents.executeJavaScript('document.body ? document.body.innerText.slice(0, 4000) : ""', true);
      if (/may not be secure|nicht sicher|Couldn.t sign you in|Anmeldung nicht möglich/i.test(text)) blockedNotice = true;
    } catch {}
  });
  await win.loadURL('https://accounts.google.com/');
  await new Promise((resolve) => win.on('closed', resolve));
  const cookies = await ses.cookies.get({ domain: '.google.com' });
  const names = new Set(cookies.map((c) => c.name));
  const signedIn = names.has('SID') || names.has('__Secure-1PSID');
  return {
    visited: visited.slice(-12),
    blockedNotice,
    signedIn,
    pass: signedIn && !blockedNotice,
  };
};
