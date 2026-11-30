import type { Session, WebContents } from 'electron';
import type { SitePermissions } from './site-permissions';

const PAGE_ALLOWED = new Set(['fullscreen', 'mediaKeySystem', 'clipboard-sanitized-write', 'pointerLock']);

export function lockDownPages(session: Session, onMediaKeys?: (contents: WebContents) => void, sites?: SitePermissions): void {
  session.setPermissionRequestHandler((webContents, permission, callback, details) => {
    if (sites?.request(webContents, permission, details, callback)) return;
    callback(PAGE_ALLOWED.has(permission));
  });
  session.setPermissionCheckHandler((contents, permission, requestingOrigin, details) => {
    if (permission === 'mediaKeySystem' && contents && onMediaKeys) onMediaKeys(contents);
    const site = sites?.check(contents, permission, requestingOrigin, details);
    if (site !== undefined && site !== null) return site;
    return PAGE_ALLOWED.has(permission);
  });
  session.setDevicePermissionHandler(() => false);
}

export function lockDownUi(session: Session): void {
  session.setPermissionRequestHandler((_webContents, _permission, callback) => callback(false));
  session.setPermissionCheckHandler(() => false);
  session.setDevicePermissionHandler(() => false);
}
