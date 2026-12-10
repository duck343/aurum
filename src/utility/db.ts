import { parentPort } from 'node:worker_threads';
import { DatabaseSync, type StatementSync } from 'node:sqlite';
import { hostMatches, siteOf, validSite } from '../shared/site';
import type { BookmarkEntry, DataArgs, DataOp, DataReply, DataRequest, DataResults, HistoryEntry, Suggestion, TopEntry } from '../shared/data';

const SCHEMA_VERSION = 1;
const DAY = 86400000;
const HALF_LIFE = 14 * DAY;
const FTS_SCAN = 1500;
const LIKE_SCAN = 1000;
const POOL = 30;

interface UrlRow {
  id: number;
  url: string;
  title: string;
  host: string;
  visit_count: number;
  typed_count: number;
  last_visit: number;
}

interface Statements {
  upsertUrl: StatementSync;
  insertVisit: StatementSync;
  setTitle: StatementSync;
  hostRange: StatementSync;
  bookmarkAdd: StatementSync;
  bookmarkMove: StatementSync;
  bookmarkRemove: StatementSync;
  bookmarkHas: StatementSync;
  bookmarkList: StatementSync;
  historyRemove: StatementSync;
  topRecent: StatementSync;
  topFrequent: StatementSync;
  bookmarkMaxPos: StatementSync;
  bookmarkUpdateTitle: StatementSync;
}

let db: DatabaseSync | null = null;
let fts = false;
let st: Statements | null = null;
const dynamic = new Map<string, StatementSync>();
let visits = new Int32Array(1024);
let typeds = new Int32Array(1024);
let lasts = new Float64Array(1024);

function need(): { db: DatabaseSync; st: Statements } {
  if (!db || !st) throw new Error('database not open');
  return { db, st };
}

function cached(sql: string): StatementSync {
  const { db: d } = need();
  let s = dynamic.get(sql);
  if (!s) {
    s = d.prepare(sql);
    dynamic.set(sql, s);
  }
  return s;
}

function growStats(id: number): void {
  if (id < visits.length) return;
  let n = visits.length;
  while (n <= id) n *= 2;
  const v = new Int32Array(n);
  const t = new Int32Array(n);
  const l = new Float64Array(n);
  v.set(visits);
  t.set(typeds);
  l.set(lasts);
  visits = v;
  typeds = t;
  lasts = l;
}

function setStats(id: number, v: number, t: number, l: number): void {
  growStats(id);
  visits[id] = v;
  typeds[id] = t;
  lasts[id] = l;
}

function reloadStats(): void {
  const { db: d } = need();
  visits.fill(0);
  typeds.fill(0);
  lasts.fill(0);
  for (const r of d.prepare('SELECT id, visit_count, typed_count, last_visit FROM urls').iterate() as Iterable<unknown>) {
    const x = r as UrlRow;
    setStats(x.id, x.visit_count, x.typed_count, x.last_visit);
  }
}

function hostOf(url: string): string {
  try {
    return new URL(url).hostname.toLowerCase();
  } catch {
    return '';
  }
}

function allowed(url: string): boolean {
  return /^(https?|file):/i.test(url);
}

function escapeLike(t: string): string {
  return t.replace(/[\\%_]/g, (c) => '\\' + c);
}

function tokens(text: string): string[] {
  return text.toLowerCase().split(/\s+/).filter(Boolean).slice(0, 6);
}

function ftsQuote(t: string): string {
  return '"' + t.replace(/"/g, '""') + '"';
}

function strip(host: string): string {
  return host.startsWith('www.') ? host.slice(4) : host;
}

function frecency(visits: number, typed: number, last: number, now: number): number {
  const decay = Math.pow(0.5, Math.max(0, now - last) / HALF_LIFE);
  return (0.5 + Math.log1p(visits) + 1.5 * Math.log1p(typed)) * (0.25 + decay);
}

function open(file: string): { fts: boolean; version: number } {
  if (db) closeDb();
  const d = new DatabaseSync(file);
  d.exec('PRAGMA journal_mode = WAL');
  d.exec('PRAGMA synchronous = NORMAL');
  d.exec('PRAGMA busy_timeout = 5000');
  d.exec('PRAGMA foreign_keys = ON');
  d.exec('PRAGMA temp_store = MEMORY');
  const opts = (d.prepare('PRAGMA compile_options').all() as unknown as { compile_options: string }[]).map((r) => r.compile_options);
  fts = opts.includes('ENABLE_FTS5');
  let version = (d.prepare('PRAGMA user_version').get() as unknown as { user_version: number }).user_version;
  if (version < 1) {
    d.exec('BEGIN');
    d.exec(`
      CREATE TABLE IF NOT EXISTS urls (
        id INTEGER PRIMARY KEY,
        url TEXT NOT NULL UNIQUE,
        title TEXT NOT NULL DEFAULT '',
        host TEXT NOT NULL DEFAULT '',
        visit_count INTEGER NOT NULL DEFAULT 0,
        typed_count INTEGER NOT NULL DEFAULT 0,
        last_visit INTEGER NOT NULL DEFAULT 0
      );
      CREATE INDEX IF NOT EXISTS urls_host ON urls(host);
      CREATE INDEX IF NOT EXISTS urls_last ON urls(last_visit DESC);
      CREATE INDEX IF NOT EXISTS urls_freq ON urls(visit_count DESC);
      CREATE TABLE IF NOT EXISTS visits (
        id INTEGER PRIMARY KEY,
        url_id INTEGER NOT NULL REFERENCES urls(id) ON DELETE CASCADE,
        at INTEGER NOT NULL
      );
      CREATE INDEX IF NOT EXISTS visits_url ON visits(url_id);
      CREATE INDEX IF NOT EXISTS visits_at ON visits(at);
      CREATE TABLE IF NOT EXISTS bookmarks (
        id INTEGER PRIMARY KEY,
        url TEXT NOT NULL UNIQUE,
        title TEXT NOT NULL DEFAULT '',
        added_at INTEGER NOT NULL,
        position INTEGER NOT NULL DEFAULT 0
      );
      CREATE INDEX IF NOT EXISTS bookmarks_pos ON bookmarks(position, added_at);
    `);
    d.exec(`PRAGMA user_version = ${SCHEMA_VERSION}`);
    d.exec('COMMIT');
    version = SCHEMA_VERSION;
  }
  const columns = (d.prepare('PRAGMA table_info(bookmarks)').all() as unknown as { name: string }[]).map((c) => c.name);
  if (!columns.includes('folder')) d.exec("ALTER TABLE bookmarks ADD COLUMN folder TEXT NOT NULL DEFAULT ''");
  if (fts) {
    const has = d.prepare("SELECT 1 AS x FROM sqlite_master WHERE name = 'urls_fts'").get();
    if (!has) {
      d.exec('BEGIN');
      d.exec(`
        CREATE VIRTUAL TABLE urls_fts USING fts5(url, title, content='urls', content_rowid='id', tokenize='trigram');
        CREATE TRIGGER urls_ai AFTER INSERT ON urls BEGIN
          INSERT INTO urls_fts(rowid, url, title) VALUES (new.id, new.url, new.title);
        END;
        CREATE TRIGGER urls_ad AFTER DELETE ON urls BEGIN
          INSERT INTO urls_fts(urls_fts, rowid, url, title) VALUES ('delete', old.id, old.url, old.title);
        END;
        CREATE TRIGGER urls_au AFTER UPDATE OF url, title ON urls WHEN old.url IS NOT new.url OR old.title IS NOT new.title BEGIN
          INSERT INTO urls_fts(urls_fts, rowid, url, title) VALUES ('delete', old.id, old.url, old.title);
          INSERT INTO urls_fts(rowid, url, title) VALUES (new.id, new.url, new.title);
        END;
      `);
      d.exec("INSERT INTO urls_fts(urls_fts) VALUES ('rebuild')");
      d.exec('COMMIT');
    }
  }
  db = d;
  dynamic.clear();
  st = {
    upsertUrl: d.prepare(
      `INSERT INTO urls(url, title, host, visit_count, typed_count, last_visit) VALUES (?, ?, ?, 1, ?, ?)
       ON CONFLICT(url) DO UPDATE SET
         title = CASE WHEN excluded.title <> '' THEN excluded.title ELSE urls.title END,
         visit_count = urls.visit_count + 1,
         typed_count = urls.typed_count + excluded.typed_count,
         last_visit = MAX(urls.last_visit, excluded.last_visit)
       RETURNING id, visit_count, typed_count, last_visit`,
    ),
    insertVisit: d.prepare('INSERT INTO visits(url_id, at) VALUES (?, ?)'),
    setTitle: d.prepare('UPDATE urls SET title = ? WHERE url = ?'),
    hostRange: d.prepare(
      'SELECT id, url, title, host, visit_count, typed_count, last_visit FROM urls WHERE (host >= ? AND host < ?) OR (host >= ? AND host < ?) LIMIT 60',
    ),
    bookmarkAdd: d.prepare('INSERT OR IGNORE INTO bookmarks(url, title, added_at, position, folder) VALUES (?, ?, ?, ?, ?)'),
    bookmarkMove: d.prepare('UPDATE bookmarks SET folder = ? WHERE url = ?'),
    bookmarkUpdateTitle: d.prepare('UPDATE bookmarks SET title = ? WHERE url = ?'),
    bookmarkMaxPos: d.prepare('SELECT COALESCE(MAX(position), 0) AS p FROM bookmarks'),
    bookmarkRemove: d.prepare('DELETE FROM bookmarks WHERE url = ?'),
    bookmarkHas: d.prepare('SELECT 1 AS x FROM bookmarks WHERE url = ?'),
    bookmarkList: d.prepare('SELECT url, title, added_at, folder FROM bookmarks ORDER BY folder, position, added_at, id'),
    historyRemove: d.prepare('DELETE FROM urls WHERE url = ?'),
    topRecent: d.prepare('SELECT id, url, title, host, visit_count, typed_count, last_visit FROM urls ORDER BY last_visit DESC LIMIT 300'),
    topFrequent: d.prepare('SELECT id, url, title, host, visit_count, typed_count, last_visit FROM urls ORDER BY visit_count DESC, last_visit DESC LIMIT 300'),
  };
  reloadStats();
  return { fts, version };
}

function closeDb(): void {
  if (!db) return;
  try {
    db.exec('PRAGMA wal_checkpoint(TRUNCATE)');
  } catch {}
  try {
    db.close();
  } catch {}
  db = null;
  st = null;
  dynamic.clear();
}

function recordVisit(url: string, title: string, typed: boolean, at: number): boolean {
  if (!allowed(url)) return false;
  const { st: s } = need();
  const row = s.upsertUrl.get(url, title, hostOf(url), typed ? 1 : 0, at) as unknown as UrlRow;
  s.insertVisit.run(row.id, at);
  setStats(row.id, row.visit_count, row.typed_count, row.last_visit);
  return true;
}

function likeClause(count: number, alias: string): string {
  const one = `(${alias}url LIKE ? ESCAPE '\\' OR ${alias}title LIKE ? ESCAPE '\\')`;
  return Array.from({ length: count }, () => one).join(' AND ');
}

function likeParams(toks: string[]): string[] {
  const out: string[] = [];
  for (const t of toks) {
    const p = '%' + escapeLike(t) + '%';
    out.push(p, p);
  }
  return out;
}

function frecencyAt(id: number, now: number): number {
  return frecency(visits[id], typeds[id], lasts[id], now);
}

function candidateIds(toks: string[]): number[] {
  const useFts = fts ? toks.filter((t) => [...t].length >= 3) : [];
  const likeToks = fts ? toks.filter((t) => [...t].length < 3) : toks;
  const params: string[] = [];
  let sql: string;
  if (useFts.length) {
    sql = 'SELECT f.rowid AS id FROM urls_fts f';
    if (likeToks.length) sql += ' JOIN urls u ON u.id = f.rowid';
    sql += ' WHERE urls_fts MATCH ?';
    params.push(useFts.map(ftsQuote).join(' AND '));
    if (likeToks.length) sql += ' AND ' + likeClause(likeToks.length, 'u.');
    sql += ` ORDER BY f.rowid DESC LIMIT ${FTS_SCAN}`;
  } else {
    sql = `SELECT id FROM urls u WHERE ${likeClause(likeToks.length, 'u.')} ORDER BY id DESC LIMIT ${LIKE_SCAN}`;
  }
  params.push(...likeParams(likeToks));
  return (cached(sql).all(...params) as unknown as { id: number }[]).map((r) => r.id);
}

function poolStatement(): StatementSync {
  return cached(
    `SELECT id, url, title, host, visit_count, typed_count, last_visit FROM urls WHERE id IN (${Array.from({ length: POOL }, () => '?').join(',')})`,
  );
}

function suggest(text: string, limit: number): Suggestion[] {
  const toks = tokens(text);
  if (!toks.length) return [];
  const { st: s } = need();
  const now = Date.now();
  const lim = Math.max(1, Math.min(50, limit | 0 || 8));
  const ids = candidateIds(toks);
  const poolIds: number[] = [];
  const poolScores: number[] = [];
  for (const id of ids) {
    const sc = frecencyAt(id, now);
    if (poolIds.length === POOL && sc <= poolScores[POOL - 1]) continue;
    let i = poolIds.length < POOL ? poolIds.length : POOL - 1;
    if (poolIds.length < POOL) {
      poolIds.push(id);
      poolScores.push(sc);
    } else {
      poolIds[i] = id;
      poolScores[i] = sc;
    }
    while (i > 0 && poolScores[i - 1] < poolScores[i]) {
      [poolScores[i - 1], poolScores[i]] = [poolScores[i], poolScores[i - 1]];
      [poolIds[i - 1], poolIds[i]] = [poolIds[i], poolIds[i - 1]];
      i--;
    }
  }
  const first = toks[0];
  const hostRows = s.hostRange.all(first, first + '￿', 'www.' + first, 'www.' + first + '￿') as unknown as UrlRow[];
  const rows: UrlRow[] = [];
  const seen = new Set<number>();
  if (poolIds.length) {
    const padded: number[] = poolIds.slice();
    while (padded.length < POOL) padded.push(0);
    for (const r of poolStatement().all(...padded) as unknown as UrlRow[]) {
      seen.add(r.id);
      rows.push(r);
    }
  }
  for (const r of hostRows) {
    if (seen.has(r.id)) continue;
    const hay = (r.url + ' ' + r.title).toLowerCase();
    if (toks.every((t) => hay.includes(t))) rows.push(r);
  }
  const best = new Map<string, Suggestion>();
  for (const r of rows) {
    let score = frecency(r.visit_count, r.typed_count, r.last_visit, now);
    if (strip(r.host).startsWith(first)) score *= 4;
    best.set(r.url, { url: r.url, title: r.title, kind: 'history', score });
  }
  const bmRows = cached(`SELECT url, title FROM bookmarks WHERE ${likeClause(toks.length, '')} LIMIT 100`).all(...likeParams(toks)) as unknown as {
    url: string;
    title: string;
  }[];
  for (const b of bmRows) {
    const prev = best.get(b.url);
    let score = prev ? prev.score : frecency(0, 0, now - 7 * DAY, now);
    if (!prev && strip(hostOf(b.url)).startsWith(first)) score *= 4;
    score = score * 1.5 + 1.5;
    best.set(b.url, { url: b.url, title: b.title || prev?.title || '', kind: 'bookmark', score });
  }
  return [...best.values()].sort((a, b) => b.score - a.score || (a.url < b.url ? -1 : 1)).slice(0, lim);
}

function historyList(args: DataArgs['historyList']): HistoryEntry[] {
  const toks = args.query ? tokens(args.query) : [];
  const where: string[] = ['visit_count > 0'];
  const params: (string | number)[] = [];
  if (toks.length) {
    where.push(likeClause(toks.length, ''));
    params.push(...likeParams(toks));
  }
  if (typeof args.before === 'number') {
    where.push('last_visit < ?');
    params.push(args.before);
  }
  const lim = Math.max(1, Math.min(1000, args.limit | 0 || 50));
  const rows = cached(
    `SELECT url, title, last_visit, visit_count FROM urls WHERE ${where.join(' AND ')} ORDER BY last_visit DESC, id DESC LIMIT ${lim}`,
  ).all(...params) as unknown as { url: string; title: string; last_visit: number; visit_count: number }[];
  return rows.map((r) => ({ url: r.url, title: r.title, lastVisit: r.last_visit, visitCount: r.visit_count }));
}

function top(limit: number): TopEntry[] {
  const { st: s } = need();
  const now = Date.now();
  const seen = new Set<number>();
  const rows: UrlRow[] = [];
  for (const r of [...(s.topRecent.all() as unknown as UrlRow[]), ...(s.topFrequent.all() as unknown as UrlRow[])]) {
    if (seen.has(r.id)) continue;
    seen.add(r.id);
    rows.push(r);
  }
  return rows
    .map((r) => ({ r, score: frecency(r.visit_count, r.typed_count, r.last_visit, now) }))
    .sort((a, b) => b.score - a.score)
    .slice(0, Math.max(1, Math.min(100, limit | 0 || 10)))
    .map(({ r }) => ({ url: r.url, title: r.title }));
}

function historyClear(since: number | undefined): void {
  const { db: d } = need();
  d.exec('BEGIN');
  try {
    if (typeof since !== 'number') {
      d.exec('DELETE FROM visits');
      d.exec('DELETE FROM urls');
    } else {
      cached(
        `UPDATE urls SET
           visit_count = (SELECT COUNT(*) FROM visits v WHERE v.url_id = urls.id AND v.at < ?),
           last_visit = COALESCE((SELECT MAX(at) FROM visits v WHERE v.url_id = urls.id AND v.at < ?), 0)
         WHERE id IN (SELECT url_id FROM visits WHERE at >= ?)`,
      ).run(since, since, since);
      cached('DELETE FROM visits WHERE at >= ?').run(since);
      d.exec('UPDATE urls SET typed_count = MIN(typed_count, visit_count) WHERE typed_count > visit_count');
      d.exec('DELETE FROM urls WHERE visit_count = 0');
    }
    d.exec('COMMIT');
  } catch (e) {
    d.exec('ROLLBACK');
    throw e;
  }
  reloadStats();
}

type Handlers = { [K in DataOp]: (args: DataArgs[K]) => DataResults[K] };

const handlers: Handlers = {
  open: (a) => open(a.file),
  visit: (a) => {
    recordVisit(a.url, a.title, a.typed, a.at);
    return null;
  },
  bulkVisit: (a) => {
    const { db: d } = need();
    let n = 0;
    d.exec('BEGIN');
    try {
      for (const i of a.items) if (recordVisit(i.url, i.title, !!i.typed, i.at)) n++;
      d.exec('COMMIT');
    } catch (e) {
      d.exec('ROLLBACK');
      throw e;
    }
    return n;
  },
  historyImport: (a) => {
    const { db: d, st: s } = need();
    const known = cached('SELECT id FROM urls WHERE url = ?');
    const visited = cached('SELECT 1 AS x FROM visits WHERE url_id = ? AND at = ?');
    const merge = cached(
      `INSERT INTO urls(url, title, host, visit_count, typed_count, last_visit) VALUES (?, ?, ?, ?, ?, ?)
       ON CONFLICT(url) DO UPDATE SET
         title = CASE WHEN urls.title = '' THEN excluded.title ELSE urls.title END,
         visit_count = MAX(urls.visit_count, excluded.visit_count),
         typed_count = MAX(urls.typed_count, excluded.typed_count),
         last_visit = MAX(urls.last_visit, excluded.last_visit)
       RETURNING id, visit_count, typed_count, last_visit`,
    );
    let added = 0;
    d.exec('BEGIN');
    try {
      for (const item of a.items.slice(0, 50000)) {
        if (typeof item.url !== 'string' || !/^https?:/i.test(item.url) || item.url.length > 2048) continue;
        const at = Math.round(Number(item.at));
        if (!Number.isFinite(at) || at <= 0) continue;
        const fresh = !known.get(item.url);
        const row = merge.get(item.url, String(item.title ?? '').slice(0, 300), hostOf(item.url), Math.max(1, Math.round(Number(item.visits)) || 1), Math.max(0, Math.round(Number(item.typed)) || 0), at) as unknown as UrlRow;
        if (!visited.get(row.id, at)) s.insertVisit.run(row.id, at);
        setStats(row.id, row.visit_count, row.typed_count, row.last_visit);
        if (fresh) added++;
      }
      d.exec('COMMIT');
    } catch (e) {
      d.exec('ROLLBACK');
      throw e;
    }
    return added;
  },
  title: (a) => {
    need().st.setTitle.run(a.title, a.url);
    return null;
  },
  suggest: (a) => suggest(a.text, a.limit),
  bookmarkAdd: (a) => {
    const { st: s } = need();
    const pos = (s.bookmarkMaxPos.get() as unknown as { p: number }).p + 1;
    const res = s.bookmarkAdd.run(a.url, a.title, Date.now(), pos, a.folder ?? '');
    if (!res.changes && a.title) s.bookmarkUpdateTitle.run(a.title, a.url);
    return null;
  },
  bookmarkImport: (a) => {
    const { db: d, st: s } = need();
    let pos = (s.bookmarkMaxPos.get() as unknown as { p: number }).p;
    let added = 0;
    d.exec('BEGIN');
    try {
      for (const item of a.items.slice(0, 20000)) {
        if (typeof item.url !== 'string' || !/^(https?|file|ftp):/i.test(item.url) || /^file:\/\/[^/]/i.test(item.url) || item.url.length > 4096) continue;
        const title = String(item.title ?? '').slice(0, 500);
        const folder = String(item.folder ?? '').slice(0, 300);
        added += Number(s.bookmarkAdd.run(item.url, title, item.addedAt && item.addedAt > 0 ? item.addedAt : Date.now(), ++pos, folder).changes);
      }
      d.exec('COMMIT');
    } catch (error) {
      d.exec('ROLLBACK');
      throw error;
    }
    return added;
  },
  bookmarkMove: (a) => {
    need().st.bookmarkMove.run(a.folder.slice(0, 300), a.url);
    return null;
  },
  bookmarkEdit: (a) => {
    const { st: s } = need();
    s.bookmarkUpdateTitle.run(a.title.slice(0, 500), a.url);
    s.bookmarkMove.run(a.folder.slice(0, 300), a.url);
    return null;
  },
  bookmarkRemove: (a) => {
    need().st.bookmarkRemove.run(a.url);
    return null;
  },
  bookmarkHas: (a) => !!need().st.bookmarkHas.get(a.url),
  bookmarkList: () =>
    (need().st.bookmarkList.all() as unknown as { url: string; title: string; added_at: number; folder: string }[]).map(
      (r): BookmarkEntry => ({ url: r.url, title: r.title, addedAt: r.added_at, folder: r.folder }),
    ),
  historyList: (a) => historyList(a),
  historyRemove: (a) => {
    need().st.historyRemove.run(a.url);
    reloadStats();
    return null;
  },
  historyClear: (a) => {
    historyClear(a.since);
    return null;
  },
  historySites: () => {
    const rows = new Map<string, DataResults['historySites'][number]>();
    for (const row of need().db.prepare("SELECT host, url, visit_count, last_visit FROM urls WHERE url LIKE 'http://%' OR url LIKE 'https://%'").iterate()) {
      const { host, url, visit_count, last_visit } = row as unknown as UrlRow;
      try {
        const origin = new URL(url).origin;
        const entry = rows.get(host) ?? { host, visits: 0, lastVisit: 0, entries: 0, origins: [] };
        entry.visits += visit_count;
        entry.lastVisit = Math.max(entry.lastVisit, last_visit);
        entry.entries++;
        if (!entry.origins.includes(origin)) entry.origins.push(origin);
        rows.set(host, entry);
      } catch {}
    }
    return [...rows.values()];
  },
  historySiteClear: (a) => {
    if (!validSite(a.site)) return 0;
    const { db: d } = need();
    const hosts = (d.prepare('SELECT DISTINCT host FROM urls').all() as unknown as { host: string }[]).filter(({ host }) => hostMatches(host, a.site) && siteOf(host) === a.site);
    let count = 0;
    d.exec('BEGIN');
    try {
      for (const { host } of hosts) count += Number(cached('DELETE FROM urls WHERE host = ?').run(host).changes);
      d.exec('COMMIT');
    } catch (error) {
      d.exec('ROLLBACK');
      throw error;
    }
    reloadStats();
    return count;
  },
  top: (a) => top(a.limit),
  close: () => {
    closeDb();
    return null;
  },
};

function reply(msg: DataReply): void {
  parentPort?.postMessage(msg);
}

parentPort?.on('message', (data) => {
  const req = data as DataRequest;
  try {
    const h = handlers[req.op] as ((args: unknown) => unknown) | undefined;
    if (!h) throw new Error('unknown op ' + String(req.op));
    reply({ id: req.id, ok: true, result: h(req.args ?? {}) });
  } catch (err) {
    reply({ id: req.id, ok: false, error: err instanceof Error ? err.message : String(err) });
  }
});
