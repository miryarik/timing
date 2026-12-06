import { invoke } from "@tauri-apps/api/core";

export type Slot = 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8;

export interface Category {
  id: number;
  name: string;
  color_slot: Slot;
  weekly_target_minutes: number | null;
  archived: boolean;
}

export interface Entry {
  id: number;
  description: string;
  category_id: number | null;
  category_name: string | null;
  color_slot: Slot | null;
  started_at: string;
  ended_at: string | null;
  seconds: number;
  tags: string[];
}

export interface Recent {
  description: string;
  category_id: number | null;
  category_name: string | null;
  color_slot: Slot | null;
  tags: string[];
  last_used: string;
}

export interface Summary {
  total_seconds: number;
  entries: number;
  active_days: number;
  days_in_range: number;
  avg_per_active_day: number;
  avg_per_day: number;
  prev_total_seconds: number;
  prev_active_days: number;
  change_pct: number | null;
}

export interface CategoryRow {
  category_id: number | null;
  name: string | null;
  color_slot: Slot | null;
  seconds: number;
  sessions: number;
  prev_seconds: number;
  share: number;
}

export interface DailyRow { day: string; category_id: number | null; seconds: number }
export interface ActivityRow {
  description: string | null;
  category_id: number | null;
  category_name: string | null;
  color_slot: Slot | null;
  seconds: number;
  sessions: number;
}
export interface TagRow { tag: string; seconds: number; sessions: number }
export interface Heatmap {
  cells: { dow: number; hour: number; seconds: number }[];
  weekdays: Record<string, number>;
}
export interface Focus {
  sessions: number;
  median_session_seconds: number | null;
  p90_session_seconds: number | null;
  longest_session_seconds: number | null;
  deep_share: number | null;
  fragmented_share: number | null;
  deep_minutes: number;
  short_minutes: number;
  avg_switches_per_day: number | null;
  avg_day_span_seconds: number | null;
  coverage: number | null;
  histogram: { bucket: string; sessions: number; seconds: number }[];
}

export interface Report {
  summary: Summary;
  by_category: CategoryRow[];
  daily: DailyRow[];
  top_activities: ActivityRow[];
  by_tag: TagRow[];
  heatmap: Heatmap;
  focus: Focus;
}

export interface Goal {
  category_id: number;
  name: string;
  color_slot: Slot;
  target_seconds: number;
  done_seconds: number;
  expected_by_now_seconds: number;
  projected_seconds: number;
  week_elapsed: number;
  streak_weeks: number;
}

export interface Trend {
  category_id: number | null;
  name: string | null;
  color_slot: Slot | null;
  slope_min_per_day_per_week: number | null;
  mean_min_per_day: number;
  sd_min_per_day: number;
  cv: number | null;
  r2: number | null;
  active_days: number;
  days: number;
  series: { day: string; minutes: number; rolling7: number }[];
}

export interface Insights { goals: Goal[]; trends: Trend[] }

export const TZ = Intl.DateTimeFormat().resolvedOptions().timeZone;

// Tauri maps camelCase argument names to the Rust snake_case parameters.
export const api = {
  listCategories: () => invoke<Category[]>("list_categories"),
  createCategory: (c: { name: string; colorSlot: number; weeklyTargetMinutes: number | null }) =>
    invoke<Category>("create_category", c),
  updateCategory: (c: { id: number; name: string; colorSlot: number; weeklyTargetMinutes: number | null; archived: boolean }) =>
    invoke<Category>("update_category", c),
  deleteCategory: (id: number) => invoke<void>("delete_category", { id }),

  currentEntry: () => invoke<Entry | null>("current_entry"),
  startTimer: (e: { description: string; categoryId: number | null; tags: string[] }) => invoke<Entry>("start_timer", e),
  stopTimer: () => invoke<Entry | null>("stop_timer"),

  listEntries: (from: Date, to: Date) =>
    invoke<Entry[]>("list_entries", { from: from.toISOString(), to: to.toISOString() }),
  createEntry: (e: { description: string; categoryId: number | null; tags: string[]; startedAt: Date; endedAt: Date }) =>
    invoke<Entry>("create_entry", { ...e, startedAt: e.startedAt.toISOString(), endedAt: e.endedAt.toISOString() }),
  updateEntry: (e: { id: number; description: string; categoryId: number | null; tags: string[]; startedAt: Date; endedAt: Date | null }) =>
    invoke<Entry>("update_entry", { ...e, startedAt: e.startedAt.toISOString(), endedAt: e.endedAt?.toISOString() ?? null }),
  deleteEntry: (id: number) => invoke<void>("delete_entry", { id }),
  recentActivities: (limit = 8) => invoke<Recent[]>("recent_activities", { limit }),

  report: (from: Date, to: Date) =>
    invoke<Report>("report", { from: from.toISOString(), to: to.toISOString(), tz: TZ }),
  insights: (days = 28) => invoke<Insights>("insights", { tz: TZ, days }),
};

export function errorText(e: unknown): string {
  return typeof e === "string" ? e : e instanceof Error ? e.message : JSON.stringify(e);
}
