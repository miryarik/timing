import type { Category } from "./api";

// --- formatting ---------------------------------------------------------------

/** 5400 -> "1h 30m", 300 -> "5m", 20 -> "<1m" */
export function fmtDuration(seconds: number): string {
  const m = Math.round(seconds / 60);
  if (seconds > 0 && m === 0) return "<1m";
  const h = Math.floor(m / 60);
  const r = m % 60;
  if (h === 0) return `${r}m`;
  return r === 0 ? `${h}h` : `${h}h ${r}m`;
}

/** Compact hours for axes and tiles: 5400 -> "1.5h" */
export function fmtHours(seconds: number): string {
  const h = seconds / 3600;
  if (h === 0) return "0h";
  if (h < 10) return `${h.toFixed(1).replace(/\.0$/, "")}h`;
  return `${Math.round(h)}h`;
}

/** Running clock: 3725 -> "1:02:05" */
export function fmtClock(seconds: number): string {
  const s = Math.max(0, Math.floor(seconds));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const r = s % 60;
  return `${h}:${String(m).padStart(2, "0")}:${String(r).padStart(2, "0")}`;
}

export const fmtTime = (d: Date | string) =>
  new Date(d).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });

export const fmtPct = (x: number | null | undefined, digits = 0) =>
  x == null ? "–" : `${(x * 100).toFixed(digits)}%`;

export const fmtDay = (d: Date | string) =>
  new Date(d).toLocaleDateString([], { weekday: "short", month: "short", day: "numeric" });

/** "HH:MM" for <input type="time"> */
export const toTimeInput = (d: Date) =>
  `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;

/** Local YYYY-MM-DD (matches the day keys the SQL returns for the user's tz). */
export const dayKey = (d: Date) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;

// --- ranges -------------------------------------------------------------------

export const startOfDay = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate());
export const addDays = (d: Date, n: number) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n, d.getHours(), d.getMinutes(), d.getSeconds());

export type RangeKey = "today" | "week" | "last7" | "month" | "last30" | "last90";
export interface Range { key: RangeKey; label: string; from: Date; to: Date }

export function makeRange(key: RangeKey, now = new Date()): Range {
  const today = startOfDay(now);
  const tomorrow = addDays(today, 1);
  switch (key) {
    case "today":
      return { key, label: "Today", from: today, to: tomorrow };
    case "week": {
      const monday = addDays(today, -((today.getDay() + 6) % 7));
      return { key, label: "This week", from: monday, to: addDays(monday, 7) };
    }
    case "last7":
      return { key, label: "Last 7 days", from: addDays(today, -6), to: tomorrow };
    case "month": {
      const first = new Date(today.getFullYear(), today.getMonth(), 1);
      return { key, label: "This month", from: first, to: new Date(today.getFullYear(), today.getMonth() + 1, 1) };
    }
    case "last30":
      return { key, label: "Last 30 days", from: addDays(today, -29), to: tomorrow };
    case "last90":
      return { key, label: "Last 90 days", from: addDays(today, -89), to: tomorrow };
  }
}

export const RANGE_KEYS: RangeKey[] = ["today", "week", "last7", "month", "last30", "last90"];

/** Every local day key in [from, to). */
export function daysIn(from: Date, to: Date): string[] {
  const out: string[] = [];
  for (let d = startOfDay(from); d < to; d = addDays(d, 1)) out.push(dayKey(d));
  return out;
}

// --- quick entry --------------------------------------------------------------
//
//   "fix login bug @Deep work #focus"      start a timer
//   "standup @Meetings 15m"                log 15 minutes ending now
//   "lunch 12:30-13:15"                    log a past block today
//   "doom scrolling @Social 40m !"         a standalone "!" flags it as negative time
//
// "@name" matches the longest existing category name (case-insensitive, spaces
// allowed); an unknown single word after "@" proposes a new category.

export interface Parsed {
  description: string;
  category: Category | null;
  newCategory: string | null;
  tags: string[];
  flagged: boolean;
  durationMin: number | null;
  range: { start: Date; end: Date } | null;
}

const DURATION = /^(?:(\d+(?:\.\d+)?)h|(?:(\d+)h)?(\d+)m)$/i;
const TIMESPAN = /^(\d{1,2})(?::(\d{2}))?-(\d{1,2})(?::(\d{2}))?$/;

export function parseQuick(input: string, categories: Category[], now = new Date()): Parsed {
  let text = ` ${input} `;
  let category: Category | null = null;
  let newCategory: string | null = null;

  const at = text.search(/\s@/);
  if (at >= 0) {
    const rest = text.slice(at + 2);
    const lower = rest.toLowerCase();
    const match = categories
      .filter((c) => !c.archived)
      .filter((c) => {
        const n = c.name.toLowerCase();
        return lower.startsWith(n) && /^\s/.test(rest.slice(n.length) || " ");
      })
      .sort((a, b) => b.name.length - a.name.length)[0];
    if (match) {
      category = match;
      text = text.slice(0, at + 1) + rest.slice(match.name.length);
    } else {
      const word = rest.match(/^(\S+)/)?.[1];
      if (word) {
        newCategory = word.replace(/_/g, " ");
        text = text.slice(0, at + 1) + rest.slice(word.length);
      }
    }
  }

  const tokens = text.trim().split(/\s+/).filter(Boolean);
  const tags = tokens.filter((t) => t.startsWith("#") && t.length > 1).map((t) => t.slice(1).toLowerCase());
  const flagged = tokens.includes("!");
  let words = tokens.filter((t) => !(t.startsWith("#") && t.length > 1) && t !== "!");

  let durationMin: number | null = null;
  let range: Parsed["range"] = null;
  const last = words[words.length - 1];
  if (last) {
    const d = last.match(DURATION);
    const s = last.match(TIMESPAN);
    if (d) {
      durationMin = d[1] ? Math.round(parseFloat(d[1]) * 60) : (parseInt(d[2] ?? "0") * 60 + parseInt(d[3]));
      if (durationMin <= 0) durationMin = null;
      else words = words.slice(0, -1);
    } else if (s) {
      const [h1, m1, h2, m2] = [+s[1], +(s[2] ?? 0), +s[3], +(s[4] ?? 0)];
      if (h1 < 24 && h2 < 24 && m1 < 60 && m2 < 60) {
        const today = startOfDay(now);
        const end = new Date(today.getFullYear(), today.getMonth(), today.getDate(), h2, m2);
        let start = new Date(today.getFullYear(), today.getMonth(), today.getDate(), h1, m1);
        if (start >= end) start = addDays(start, -1); // "23:00-1:00" crosses midnight
        if (start > now) { start = addDays(start, -1); end.setDate(end.getDate() - 1); } // "21-22" typed in the morning = last night
        range = { start, end };
        words = words.slice(0, -1);
      }
    }
  }

  return { description: words.join(" "), category, newCategory, tags, flagged, durationMin, range };
}
