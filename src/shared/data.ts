export interface OpenResult {
  fts: boolean;
  version: number;
}

export interface Suggestion {
  url: string;
  title: string;
  kind: 'history' | 'bookmark';
  score: number;
}

export interface BookmarkEntry {
  url: string;
  title: string;
  addedAt: number;
  folder: string;
}

export interface BookmarkImport {
  url: string;
  title: string;
  folder: string;
  addedAt?: number;
}

export interface HistoryEntry {
  url: string;
  title: string;
  lastVisit: number;
  visitCount: number;
}

export interface HistorySite {
  host: string;
  visits: number;
  lastVisit: number;
  entries: number;
  origins: string[];
}

export interface TopEntry {
  url: string;
  title: string;
}

export interface BulkVisitItem {
  url: string;
  title: string;
  typed?: boolean;
  at: number;
}

export interface HistoryImport {
  url: string;
  title: string;
  visits: number;
  typed: number;
  at: number;
}

export interface DataArgs {
  open: { file: string };
  visit: { url: string; title: string; typed: boolean; at: number };
  bulkVisit: { items: BulkVisitItem[] };
  historyImport: { items: HistoryImport[] };
  title: { url: string; title: string };
  suggest: { text: string; limit: number };
  bookmarkAdd: { url: string; title: string; folder?: string };
  bookmarkImport: { items: BookmarkImport[] };
  bookmarkMove: { url: string; folder: string };
  bookmarkEdit: { url: string; title: string; folder: string };
  bookmarkRemove: { url: string };
  bookmarkHas: { url: string };
  bookmarkList: Record<string, never>;
  historyList: { query?: string; limit: number; before?: number };
  historyRemove: { url: string };
  historyClear: { since?: number };
  historySites: Record<string, never>;
  historySiteClear: { site: string };
  top: { limit: number };
  close: Record<string, never>;
}

export interface DataResults {
  open: OpenResult;
  visit: null;
  bulkVisit: number;
  historyImport: number;
  title: null;
  suggest: Suggestion[];
  bookmarkAdd: null;
  bookmarkImport: number;
  bookmarkMove: null;
  bookmarkEdit: null;
  bookmarkRemove: null;
  bookmarkHas: boolean;
  bookmarkList: BookmarkEntry[];
  historyList: HistoryEntry[];
  historyRemove: null;
  historyClear: null;
  historySites: HistorySite[];
  historySiteClear: number;
  top: TopEntry[];
  close: null;
}

export type DataOp = keyof DataArgs;

export interface DataRequest {
  id: number;
  op: DataOp;
  args: unknown;
}

export type DataReply = { id: number; ok: true; result: unknown } | { id: number; ok: false; error: string };
