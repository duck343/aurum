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
  const override = process.env.AURUM_MCP_FILE;
  const candidates = override ? [override] : [path.join(appData, 'Aurum', 'mcp.json'), path.join(appData, 'Bolt', 'mcp.json'), path.join(os.homedir(), '.aurum', 'mcp.json'), path.join(appData, 'Aurum-dev', 'mcp.json'), path.join(appData, 'Bolt-dev', 'mcp.json')];
  let best = null;
  for (const file of candidates) {
    if (!existsSync(file)) continue;
    try {
      const info = JSON.parse(readFileSync(file, 'utf8'));
      process.kill(info.pid, 0);
      const mtime = statSync(file).mtimeMs;
      const installed = !/-dev[\\/]/.test(file);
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
            call(method, params, timeout) {
              return new Promise((resolveCall, rejectCall) => {
                const id = next++;
                const timer = setTimeout(() => {
                  pending.delete(id);
                  rejectCall(new Error(`Aurum did not answer ${method} in time.`));
                }, timeout);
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

async function call(method, params = {}, timeout = CALL_TIMEOUT_MS) {
  const client = await connect();
  return client.call(method, params, timeout);
}

const text = (value) => ({ content: [{ type: 'text', text: value }] });
const failure = (error) => ({ content: [{ type: 'text', text: `Error: ${error.message}` }], isError: true });
const head = (r) => `[${r.id}] ${r.title || '(no title)'}\n${r.url}${r.error ? `\nPage failed to load: ${r.error}` : ''}`;
const elements = (r) => (r.elements ? `\n\nElements (${r.elements.length} of ${r.total}):\n${r.elements.join('\n')}` : '');

const server = new McpServer(
  { name: 'aurum', version: '0.4.0' },
  {
    instructions:
      "Aurum is the user's own Chromium browser with their logins and a built-in ad and tracker blocker. To read or extract data from pages (one or many), use aurum_fetch first: it loads pages invisibly and in parallel, skips images, media and fonts, and returns only text, links, HTML or the result of a JavaScript expression, without opening tabs or disturbing the user. Sites treat it as a normal browser, not a bot. Use aurum_open, aurum_read and aurum_act only when you must click, type or log in, and aurum_eval to pull structured data from an open tab. Sites where the user is already signed in stay signed in, but Aurum never fills saved passwords into tabs you drive or into aurum_fetch pages; if a site asks for a password, tell the user to sign in themselves. The settings page, private tabs and local files are not reachable through this server.",
  },
);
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
  action: z.enum(['click', 'type', 'key', 'select', 'upload', 'scroll', 'wait', 'navigate', 'back', 'forward', 'reload']),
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
  files: z.array(z.string()).optional().describe('upload: absolute local file paths for a file input (ref/selector/match, or the only file input on the page). No file dialog opens.'),
});

server.registerTool(
  'aurum_act',
  {
    description: 'Run several actions in one call on a tab (click, type, key, select, upload files, scroll, wait, navigate, back, forward, reload). Stops at the first failing step. Clicks are real input events, so popups and forms behave as for a person.',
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

const fetchPage = (p) => {
  const lines = [`${p.error ? 'FAILED' : 'OK'} ${p.final || p.url}${p.status ? ` (HTTP ${p.status})` : ''} ${p.ms} ms${p.title ? ` | ${p.title}` : ''}`];
  if (p.error) lines.push(`Error: ${p.error}`);
  if (p.text !== undefined) lines.push(p.text + (p.length > p.text.length ? `\n[... ${p.length - p.text.length} more characters, raise max_chars]` : ''));
  if (p.html !== undefined) lines.push(p.html + (p.length > p.html.length ? `\n[... ${p.length - p.html.length} more characters, raise max_chars]` : ''));
  if (p.links) lines.push(p.links.map((l) => `- ${l.text || '(no text)'} | ${l.href}`).join('\n'));
  if (p.value !== undefined) lines.push(`eval: ${JSON.stringify(p.value, null, 1)}`);
  return lines.join('\n');
};

server.registerTool(
  'aurum_fetch',
  {
    description:
      "Fast, invisible page loading for reading and scraping. Loads one or many URLs in parallel inside Aurum without opening tabs (the user sees nothing), with the user's logins and Aurum's ad blocker, waits until the page has rendered, and returns text, links or HTML, plus the result of an optional JavaScript expression per page. Light mode (default) skips images, media and fonts, which makes pages load much faster. Prefer this over aurum_open + aurum_read whenever you only need content.",
    inputSchema: z.strictObject({
      urls: z.array(z.string()).min(1).max(50).describe('Up to 50 URLs or domains'),
      extract: z.enum(['text', 'links', 'html', 'none']).optional().describe('Default text. links gives unique absolute links with their text; none returns only title and status (use with eval)'),
      eval: z.string().optional().describe('JavaScript expression evaluated on each page after it settled, may be async and must return JSON, e.g. [...document.querySelectorAll("h2")].map(e => e.innerText)'),
      wait_text: z.string().optional().describe('Wait until this text appears before extracting (for pages that load data late)'),
      light: z.boolean().optional().describe('Skip images, media and fonts. Default true'),
      parallel: z.number().int().min(1).max(8).optional().describe('Pages loaded at the same time, default 4'),
      timeout_ms: z.number().int().optional().describe('Per page, default 20000, max 60000'),
      max_chars: z.number().int().optional().describe('Per page text/HTML limit, default 8000, max 100000'),
    }),
  },
  async (params) => {
    try {
      const r = await call('fetch', params, 600000);
      const failed = r.pages.filter((p) => p.error).length;
      const summary = `${r.pages.length} page(s) in ${r.ms} ms${failed ? `, ${failed} failed` : ''}`;
      return text(`${summary}\n\n${r.pages.map(fetchPage).join('\n\n---\n\n')}`);
    } catch (error) {
      return failure(error);
    }
  },
);

server.registerTool(
  'aurum_eval',
  {
    description: 'Evaluate a JavaScript expression in an open tab and return its JSON result, e.g. to extract a table or list as structured data. Runs isolated from the page scripts but sees the full DOM. May be async.',
    inputSchema: z.strictObject({ tab: tabId, expression: z.string().describe('Expression, e.g. [...document.querySelectorAll("table tr")].map(r => [...r.cells].map(c => c.innerText))') }),
  },
  async ({ tab, expression }) => {
    try {
      const r = await call('eval', { tab, expression });
      return text(`${head(r)}\n\n${JSON.stringify(r.value, null, 1)}`);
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
