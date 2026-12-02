import type { WebContents } from 'electron';

const seen = new Map<number, number>();

export function noteRealInput(contents: WebContents): void {
  const id = contents.id;
  if (!seen.has(id)) contents.once('destroyed', () => seen.delete(id));
  seen.set(id, Date.now());
}

export function realInputWithin(id: number, ms: number): boolean {
  const at = seen.get(id);
  return at !== undefined && Date.now() - at <= ms;
}
