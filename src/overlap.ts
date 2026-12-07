// When a new block would overlap existing entries, work out the ways to make
// it fit, so quick entry can offer them instead of failing on the database's
// no-overlap rule.

export interface Span { start: number; end: number } // ms epoch
export interface Existing { id: number; started_at: string; ended_at: string | null }

export interface Trim<E extends Existing> { entry: E; start: Date; end: Date }

export interface OverlapPlan<E extends Existing> {
  conflicts: E[];
  /** the only free part of the block, when exactly one is left (log that instead) */
  fit: { start: Date; end: Date } | null;
  /** shorten each conflicting entry so the block fits whole; null if any can't be trimmed */
  trims: Trim<E>[] | null;
}

const MIN = 60_000;

export function planOverlap<E extends Existing>(target: Span, entries: E[]): OverlapPlan<E> {
  // a running entry occupies everything from its start onwards (that is how the DB sees it)
  const span = (e: E): Span => ({ start: Date.parse(e.started_at), end: e.ended_at ? Date.parse(e.ended_at) : Infinity });
  const conflicts = entries
    .filter((e) => { const s = span(e); return s.start < target.end && s.end > target.start; })
    .sort((a, b) => span(a).start - span(b).start);
  if (conflicts.length === 0) return { conflicts, fit: null, trims: null };

  // free pieces of the target once conflicts are removed
  const free: Span[] = [];
  let cursor = target.start;
  for (const e of conflicts) {
    const s = span(e);
    if (s.start - cursor >= MIN) free.push({ start: cursor, end: s.start });
    cursor = Math.max(cursor, s.end);
  }
  if (target.end - cursor >= MIN) free.push({ start: cursor, end: target.end });
  const fit = free.length === 1 ? { start: new Date(free[0].start), end: new Date(free[0].end) } : null;

  // trimming works when each conflict only pokes in from one side and keeps at least a minute
  const trims: Trim<E>[] = [];
  for (const e of conflicts) {
    const s = span(e);
    if (!e.ended_at) return { conflicts, fit, trims: null }; // leave a running timer alone
    if (s.start < target.start && s.end <= target.end && target.start - s.start >= MIN) {
      trims.push({ entry: e, start: new Date(s.start), end: new Date(target.start) });
    } else if (s.start >= target.start && s.end > target.end && s.end - target.end >= MIN) {
      trims.push({ entry: e, start: new Date(target.end), end: new Date(s.end) });
    } else {
      return { conflicts, fit, trims: null }; // inside the block, or spans all of it
    }
  }
  return { conflicts, fit, trims };
}
