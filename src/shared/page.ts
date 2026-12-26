export interface PagePayload {
  script: string;
  css: string;
  generic: boolean;
  procedural: string[];
}

export const PAGE_CHANNEL = {
  cosmetic: 'page:cosmetic',
  classes: 'page:classes',
  gesture: 'page:gesture',
  busy: 'page:busy',
  credentials: 'page:credentials',
  fill: 'page:fill',
  logins: 'page:logins',
  login: 'page:login',
  autofillList: 'page:autofill-list',
  autofillGet: 'page:autofill-get',
  autofillManage: 'page:autofill-manage',
  background: 'page:background',
  settingsGet: 'settings:get',
  settingsSet: 'settings:set',
  settingsAct: 'settings:act',
  settingsQuery: 'settings:query',
  settingsChanged: 'settings:changed',
  startSuggest: 'start:suggest',
  startHide: 'start:hide',
  lookSet: 'look:set',
  lookFile: 'look:file',
  lookReset: 'look:reset',
  menuTheme: 'look:menu',
  lookChanged: 'look:changed',
} as const;

export const AGENT_PAGE_ARG = '--aurum-agent-page';

export interface PageCalm {
  size: number;
  quietMs: number;
  inert: boolean;
}
