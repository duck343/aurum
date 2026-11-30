import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { existsSync, readFileSync, statSync } from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { z } from 'zod';

const CALL_TIMEOUT_MS = 90000;

function endpoint() {
  const appData = process.env.APPDATA ?? '';
  const override = process.env.AURUM_MCP_FILE ?? process.env.BOLT_MCP_FILE;
  const candidates = override ? [override] : [path.join(appData, 'Bolt', 'mcp.json'), path.join(os.homedir(), '.aurum', 'mcp.json'), path.join(appData, 'Bolt-dev', 'mcp.json')];
  let best = null;
  for (const file of candidates) {
    if (!existsSync(file)) continue;
    try {
      const info = JSON.parse(readFileSync(file, 'utf8'));
      process.kill(info.pid, 0);
      const mtime = statSync(file).mtimeMs;
      const installed = !file.includes('Bolt-dev');
      if (!best || (installed && !best.installed) || (installed === best.installed && mtime > best.mtime)) best = { ...info, mtime, installed };
    } catch {}
  }
  if (!best) throw new Error('Aurum is not running or MCP access is switched off (Aurum: Einstellungen > Aurum MCP > Zugriff erlauben).');
  return best;
}

let link = null;

function connect() {
  if (link) return link;
  link = new Promise((resolve, reject) => {
    let info;
    try {
      info = endpoint();
    } catch (error) {
      link = null;
      reject(error);
      return;
    }
    const socket = net.connect(info.pipe);
    const pending = new Map();
    let buffer = '';
    let ready = false;
    let next = 1;
    socket.setEncoding('utf8');
    const fail = (error) => {
      link = null;
      for (const { reject: rejectCall, timer } of pending.values()) {
        clearTimeout(timer);
        rejectCall(error);
      }
      pending.clear();
      if (!ready) reject(error);
    };
    socket.on('error', fail);
    socket.on('close', () => fail(new Error('Connection to Aurum closed.')));
    socket.on('connect', () => socket.write(`${JSON.stringify({ token: info.token })}\n`));
    socket.on('data', (chunk) => {
      buffer += chunk;
      let index;
      while ((index = buffer.indexOf('\n')) >= 0) {
        const message = JSON.parse(buffer.slice(0, index));
        buffer = buffer.slice(index + 1);
        if (!ready) {
          ready = true;
          resolve({
            call(method, params) {
              return new Promise((resolveCall, rejectCall) => {
                const id = next++;
                const timer = setTimeout(() => {
                  pending.delete(id);
                  rejectCall(new Error(`Aurum did not answer ${method} in time.`));
                }, CALL_TIMEOUT_MS);
                pending.set(id, { resolve: resolveCall, reject: rejectCall, timer });
                socket.write(`${JSON.stringify({ id, method, params })}\n`);
              });
            },
          });
          continue;
        }
        const entry = pending.get(message.id);
        if (!entry) continue;
        pending.delete(message.id);
        clearTimeout(entry.timer);
        if (message.ok) entry.resolve(message.result);
        else if (message.error === 'Unbekannte Methode') entry.reject(new Error('The running Aurum is an older version without this tool. Restart Aurum (or close the old window) and try again.'));
        else entry.reject(new Error(message.error));
      }
    });
  });
  return link;
}

async function call(method, params = {}) {
  const client = await connect();
  return client.call(method, params);
}

const text = (value) => ({ content: [{ type: 'text', text: value }] });
const failure = (error) => ({ content: [{ type: 'text', text: `Error: ${error.message}` }], isError: true });
const head = (r) => `[${r.id}] ${r.title || '(no title)'}\n${r.url}${r.error ? `\nPage failed to load: ${r.error}` : ''}`;
const elements = (r) => (r.elements ? `\n\nElements (${r.elements.length} of ${r.total}):\n${r.elements.join('\n')}` : '');

const server = new McpServer({ name: 'aurum', version: '0.3.0' });
const tabId = z.number().int().optional().describe('Tab id from aurum_tabs; default is the active tab of the focused window.');

server.registerTool('aurum_tabs', { description: 'List open tabs in Aurum across all windows: id, window id, title, url. * marks the active tab of the focused window, + the visible tab of another window.', inputSchema: z.strictObject({}) }, async () => {
  try {
    const tabs = await call('tabs');
    return text(tabs.map((t) => `${t.active ? '*' : t.shown ? '+' : ' '} [${t.id}] window ${t.window} | ${t.title || '(no title)'}${t.error ? ' (failed to load)' : ''} - ${t.url}`).join('\n'));
  } catch (error) {
    return failure(error);
  }
});

server.registerTool(
  'aurum_open',
  {
    description: 'Open a URL or search text in Aurum and wait until it has loaded. By default it opens a new background tab, so the user can keep working in their own tab; use the returned tab id with the other tools. Search uses the user\'s default engine; prefixes like "@ddg term" pick another engine.',
    inputSchema: z.strictObject({
      url: z.string().describe('URL, domain or search text'),
      show: z.boolean().optional().describe('Bring the new tab to the front. Only when the user wants to see it.'),
      in_place: z.boolean().optional().describe("Load it in the user's active tab instead of a new tab. Only when the user asks for that."),
      new_tab: z.boolean().optional().describe('Kept for older prompts; new tabs are the default.'),
      new_window: z.boolean().optional().describe('Open in a new browser window'),
    }),
  },
  async ({ url, show, in_place, new_window }) => {
    try {
      const r = await call('open', { input: url, show: show === true, in_place: in_place === true, new_window: new_window === true });
      return text(`${head(r)}\nwindow ${r.window}`);
    } catch (error) {
      return failure(error);
    }
  },
);

server.registerTool(
  'aurum_read',
  {
    description: 'Read a tab: visible page text and/or a numbered list of interactive elements. Use the [ref] numbers in aurum_act.',
    inputSchema: z.strictObject({
      tab: tabId,
      mode: z.enum(['both', 'text', 'elements']).optional().describe('Default both'),
      max_chars: z.number().int().optional().describe('Text limit, default 6000'),
      max_elements: z.number().int().optional().describe('Element limit, default 120'),
    }),
  },
  async ({ tab, mode, max_chars, max_elements }) => {
    try {
      const r = await call('read', { tab, mode, max_chars, limit: max_elements });
      const body = r.text !== undefined ? `\n\n${r.text}${r.length > r.text.length ? `\n[... ${r.length - r.text.length} more characters cut off, max_chars is capped at 60000]` : ''}` : '';
      return text(head(r) + body + elements(r));
    } catch (error) {
      return failure(error);
    }
  },
);

const step = z.strictObject({
  action: z.enum(['click', 'type', 'key', 'select', 'scroll', 'wait', 'navigate', 'back', 'forward', 'reload']),
  ref: z.number().int().optional().describe('Element ref from aurum_read'),
  selector: z.string().optional().describe('CSS selector'),
  match: z.string().optional().describe('Visible text or label of the element'),
  text: z.string().optional().describe('type: text to insert'),
  clear: z.boolean().optional().describe('type: replace existing text, default true'),
  submit: z.boolean().optional().describe('type: press Enter afterwards'),
  keys: z.string().optional().describe('key: e.g. "Enter", "ctrl+a", "Tab Tab Enter"'),
  value: z.string().optional().describe('select: option value or text'),
  dy: z.number().optional().describe('scroll: pixels, negative scrolls up'),
  ms: z.number().optional().describe('wait: milliseconds or timeout for wait_text'),
  wait_text: z.string().optional().describe('wait: until this text appears'),
  url: z.string().optional().describe('navigate: URL or search text'),
});

server.registerTool(
  'aurum_act',
  {
    description: 'Run several actions in one call on a tab (click, type, key, select, scroll, wait, navigate, back, forward, reload). Stops at the first failing step. Clicks are real input events, so popups and forms behave as for a person.',
    inputSchema: z.strictObject({ tab: tabId, steps: z.array(step).min(1).max(40), snapshot: z.boolean().optional().describe('Return the element list afterwards') }),
  },
  async ({ tab, steps, snapshot }) => {
    try {
      const r = await call('act', { tab, steps, snapshot: snapshot === true });
      return { content: [{ type: 'text', text: `${r.steps.join('\n')}\n\n${head(r)}${elements(r)}` }], isError: !r.ok };
    } catch (error) {
      return failure(error);
    }
  },
);

server.registerTool(
  'aurum_screenshot',
  { description: 'JPEG screenshot of a tab. Works for background tabs too and does not switch the visible tab.', inputSchema: z.strictObject({ tab: tabId, max_width: z.number().int().optional().describe('Width limit in pixels, default 1280') }) },
  async ({ tab, max_width }) => {
    try {
      const r = await call('screenshot', { tab, max_width });
      return { content: [{ type: 'image', data: r.data, mimeType: r.mime }, { type: 'text', text: `[${r.id}] ${r.width}x${r.height}` }] };
    } catch (error) {
      return failure(error);
    }
  },
);

server.registerTool(
  'aurum_tab',
  { description: 'Activate (also brings its window to the front), close, reload, or go back/forward in a tab.', inputSchema: z.strictObject({ tab: z.number().int().describe('Tab id from aurum_tabs'), action: z.enum(['activate', 'close', 'reload', 'back', 'forward']) }) },
  async ({ tab, action }) => {
    try {
      const r = await call('tab', { tab, action });
      return text(r.closed ? `closed [${r.closed}]` : r.steps ? `[${r.id}] ${r.steps.join(', ')}` : head(r));
    } catch (error) {
      return failure(error);
    }
  },
);

server.registerTool(
  'aurum_windows',
  { description: 'List Aurum windows with their id, focus state, size and tabs (* marks each window\'s visible tab).', inputSchema: z.strictObject({}) },
  async () => {
    try {
      const windows = await call('windows');
      return text(windows.map((w) => `${w.focused ? '*' : ' '} window ${w.id}${w.private ? ' (private)' : ''} ${w.bounds.width}x${w.bounds.height} | ${w.title}\n${w.tabs.map((t) => `    ${t.id === w.active ? '*' : ' '} [${t.id}] ${t.title || '(no title)'} - ${t.url}`).join('\n')}`).join('\n'));
    } catch (error) {
      return failure(error);
    }
  },
);

server.registerTool(
  'aurum_window',
  {
    description: 'Manage browser windows: open a new window (optionally with a URL), open a private window (runs as its own process and cannot be controlled through this server), focus or close a window by id from aurum_windows.',
    inputSchema: z.strictObject({
      action: z.enum(['open', 'private', 'focus', 'close']),
      url: z.string().optional().describe('open/private: URL or search text for the first tab'),
      window: z.number().int().optional().describe('focus/close: window id from aurum_windows'),
    }),
  },
  async ({ action, url, window }) => {
    try {
      const r = await call('window', { action, input: url, window });
      if (r.opened !== undefined) return text(`opened window ${r.opened}\n${head(r.tab)}`);
      if (r.private) return text(`opened a private window${r.pid ? ` (process ${r.pid})` : ''}; it keeps no history and is not reachable through MCP`);
      if (r.focused !== undefined) return text(`focused window ${r.focused}`);
      return text(`closed window ${r.closed}`);
    } catch (error) {
      return failure(error);
    }
  },
);

await server.connect(new StdioServerTransport());
