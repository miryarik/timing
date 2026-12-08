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

// --- 12/24-hour clock ------------------------------------------------------------
// One app-wide preference, defaulting to what the OS locale uses. App re-renders
// everything when it changes, so plain functions can read it.

const CLOCK_KEY = "timing.hour12";
const localeHour12 = () => {
  const hc = new Intl.DateTimeFormat([], { hour: "numeric" }).resolvedOptions().hourCycle;
  return hc === "h11" || hc === "h12";
};
let hour12 = (() => {
  const v = typeof localStorage !== "undefined" ? localStorage.getItem(CLOCK_KEY) : null;
  return v == null ? localeHour12() : v === "1";
})();
export const getHour12 = () => hour12;
export function setHour12(v: boolean) {
  hour12 = v;
  localStorage.setItem(CLOCK_KEY, v ? "1" : "0");
}

/** "09:30" or "9:30 AM" */
export const fmtTime = (d: Date | string) =>
  new Date(d).toLocaleTimeString([], hour12 ? { hour: "numeric", minute: "2-digit", hour12: true } : { hour: "2-digit", minute: "2-digit", hour12: false });

/** Whole hour of day (0-24): "09:00" or "9 AM" */
export function fmtHour(h: number): string {
  if (!hour12) return `${String(h % 24 === 0 && h > 0 ? 24 : h).padStart(2, "0")}:00`;
  const hh = h % 24;
  return `${hh % 12 === 0 ? 12 : hh % 12} ${hh < 12 ? "AM" : "PM"}`;
}

/** Compact axis label: "09" or "9a" */
export function fmtHourShort(h: number): string {
  if (!hour12) return String(h).padStart(2, "0");
  const hh = h % 24;
  return `${hh % 12 === 0 ? 12 : hh % 12}${hh < 12 ? "a" : "p"}`;
}

/** Duration typed by a person, in minutes: "8" / "1.5" (hours), "90m", "1h30", "1h 30m", "1:30".
 *  Returns null for empty input, undefined when it can't be read. */
export function parseDurationText(input: string): number | null | undefined {
  const t = input.trim().toLowerCase().replace(/\s+/g, "");
  if (!t) return null;
  let m = t.match(/^(\d+):(\d{1,2})$/);
  if (m) return +m[2] < 60 ? +m[1] * 60 + +m[2] : undefined;
  m = t.match(/^(\d+(?:\.\d+)?)(?:h|hr|hrs|hours?)?$/);
  if (m) return Math.round(parseFloat(m[1]) * 60);
  m = t.match(/^(?:(\d+(?:\.\d+)?)(?:h|hr|hrs|hours?))?(?:(\d+)(?:m|min|mins|minutes?)?)?$/);
  if (m && (m[1] || m[2])) return Math.round(parseFloat(m[1] ?? "0") * 60) + parseInt(m[2] ?? "0");
  return undefined;
}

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
//   "sleep 2am-12pm", "gym 6-7:30pm"       12-hour times; a missing am/pm is inferred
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
const TIMESPAN = /^(\d{1,2})(?::(\d{2}))?(am?|pm?)?[-–](\d{1,2})(?::(\d{2}))?(am?|pm?)?$/i;

type Mer = "a" | "p";
const to24 = (h: number, mer: Mer) => (h % 12) + (mer === "p" ? 12 : 0);
const flip = (m: Mer): Mer => (m === "a" ? "p" : "a");

/** Resolve a typed span to 24-hour hours, or null if it isn't a valid time span.
 *  "9-11pm" -> 21-23, "11-1pm" -> 11-13, "11pm-1" -> 23-1. Without am/pm it is
 *  read as 24-hour, except in 12-hour mode where "2-4" means the latest past
 *  occurrence (2-4 PM at 5 PM, 2-4 AM at 9 AM). */
function resolveSpan(s: RegExpMatchArray, nowMin: number): [number, number] | null {
  const h1 = +s[1], m1 = +(s[2] ?? 0), h2 = +s[4], m2 = +(s[5] ?? 0);
  let a = s[3]?.[0].toLowerCase() as Mer | undefined;
  let b = s[6]?.[0].toLowerCase() as Mer | undefined;
  if (m1 > 59 || m2 > 59) return null;
  if (!a && !b && !(hour12 && h1 >= 1 && h1 <= 12 && h2 >= 1 && h2 <= 12)) {
    return h1 < 24 && h2 < 24 ? [h1, h2] : null;
  }
  if ((a && (h1 < 1 || h1 > 12)) || (b && (h2 < 1 || h2 > 12))) return null;
  // the side without a suffix takes the other side's, flipped if that would end before it starts
  const pair = (am: Mer, bm: Mer | undefined): [number, number] => {
    const s1 = to24(h1, am);
    let e = to24(h2, bm ?? am);
    if (!bm && e * 60 + m2 <= s1 * 60 + m1) e = to24(h2, flip(am));
    return [s1, e];
  };
  if (a) return pair(a, b);
  if (b) {
    let st = to24(h1, b);
    if (st * 60 + m1 >= to24(h2, b) * 60 + m2) st = to24(h1, flip(b));
    return [st, to24(h2, b)];
  }
  // 12-hour mode, no suffix at all: PM if that start has already happened today
  const pm = pair("p", undefined);
  return pm[0] * 60 + m1 <= nowMin ? pm : pair("a", undefined);
}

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
  // "9-10:30 pm" -> "9-10:30pm"
  if (words.length >= 2 && /^(am?|pm?)$/i.test(words[words.length - 1]) && /\d$/.test(words[words.length - 2])) {
    words = [...words.slice(0, -2), words[words.length - 2] + words[words.length - 1]];
  }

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
      const hrs = resolveSpan(s, now.getHours() * 60 + now.getMinutes());
      if (hrs) {
        const [h1, h2] = hrs, m1 = +(s[2] ?? 0), m2 = +(s[5] ?? 0);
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

// --- clock minutes ------------------------------------------------------------------

/** "22:30" -> 1350 */
export const toMinutes = (hhmm: string) => { const [h, m] = hhmm.split(":").map(Number); return h * 60 + m; };
/** 1350 -> "22:30" (wraps around midnight) */
export const toHHMM = (min: number) => { const m = ((Math.round(min) % 1440) + 1440) % 1440; return `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`; };
/** 1350 -> "10:30 PM" or "22:30", following the clock setting */
export const fmtClockMinutes = (min: number) => { const m = ((Math.round(min) % 1440) + 1440) % 1440; return fmtTime(new Date(2000, 0, 1, Math.floor(m / 60), m % 60)); };

/** A trend in minutes/day per week, in words: "20m more a day, every week". */
export const weekly = (s: number) => `${fmtDuration(Math.abs(s) * 60)} ${s > 0 ? "more" : "less"} a day, every week`;
