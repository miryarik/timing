import { invoke } from "@tauri-apps/api/core";

export type Slot = 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8;

export interface Category {
  id: number;
  name: string;
  color_slot: Slot;
  weekly_target_minutes: number | null;
  /** null = no limit, 0 = always negative, n = minutes per day before it turns negative */
  daily_limit_minutes: number | null;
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
  flagged: boolean;
  daily_limit_minutes: number | null;
}

export interface Recent {
  description: string;
  category_id: number | null;
  category_name: string | null;
  color_slot: Slot | null;
  tags: string[];
  flagged: boolean;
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

export type NegReason = "flagged" | "always" | "over_limit";
export interface NegSpan { entry_id: number; reason: NegReason; start: string; end: string }
export interface Negative {
  total_seconds: number;
  prev_total_seconds: number;
  change_pct: number | null;
  tracked_seconds: number;
  days: number;
  negative_days: number;
  clean_days: number;
  today_seconds: number | null;
  clean_streak: number;
  by_reason: Record<NegReason, number>;
  by_category: {
    category_id: number | null; name: string | null; color_slot: Slot | null; daily_limit_minutes: number | null;
    seconds: number; flagged_seconds: number | null; always_seconds: number | null; over_limit_seconds: number | null;
    days: number; prev_seconds: number;
  }[];
  daily: DailyRow[];
  heatmap: Heatmap;
  triggers: { category_id: number | null; name: string | null; color_slot: Slot | null; n: number; share: number }[];
  negative_entries: number;
  start_effect: {
    category_id: number; name: string; color_slot: Slot; n: number; r: number | null;
    late_excess: number | null; early_excess: number | null; median_offset: number;
  }[];
  goal_impact: { neg_days: number; clean_days: number; goal_on_neg: number | null; goal_on_clean: number | null };
  trend: { slope_min_per_day_per_week: number | null; r2: number | null; n: number };
}

export interface Report {
  summary: Summary;
  by_category: CategoryRow[];
  daily: DailyRow[];
  top_activities: ActivityRow[];
  by_tag: TagRow[];
  heatmap: Heatmap;
  focus: Focus;
  negative: Negative;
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
// --- time windows ---------------------------------------------------------------

export type WindowKind = "within" | "avoid";
export interface TimeWindow { id: number; category_id: number; kind: WindowKind; start_time: string; end_time: string }

export type WindowStatus = "kept" | "disrupted" | "missed" | "broken" | "in_progress" | "no_data";
export interface WindowSpan { start: string; end: string; category_id: number | null; name: string | null; color_slot: Slot | null; own: boolean }
export interface WindowInstance {
  day: string;
  start: string;
  end: string;
  margin_seconds: number;
  status: WindowStatus;
  /** the category's time inside the window */
  in_seconds: number;
  /** the category's sessions belonging to this occurrence, and how much of them fell outside */
  assigned_seconds: number;
  off_seconds: number;
  actual_start: string | null;
  actual_end: string | null;
  /** seconds; positive = late */
  start_drift: number | null;
  end_drift: number | null;
  intrusion_seconds: number;
  intrusions: { category_id: number | null; name: string | null; color_slot: Slot | null; seconds: number }[];
  untracked_seconds: number;
  spans: WindowSpan[];
}
export interface WindowReport {
  id: number;
  category_id: number;
  name: string;
  color_slot: Slot;
  kind: WindowKind;
  start_time: string;
  end_time: string;
  summary: {
    nights: number; kept: number; disrupted: number; missed: number; broken: number;
    median_start_drift: number | null; median_end_drift: number | null;
    in_window_share: number | null; avg_in_seconds: number | null;
    avg_intrusion_seconds: number | null; avg_untracked_seconds: number | null;
  };
  instances: WindowInstance[];
}

// --- weekly plan --------------------------------------------------------------------

export interface PlanBlock { id: number; category_id: number; dow: number; start_time: string; end_time: string; source: "manual" | "suggested" }
export type NewBlock = { categoryId: number; dow: number; startTime: string; endTime: string };
export type BlockStatus = "kept" | "partial" | "missed" | "untracked" | "in_progress" | "upcoming";
export interface PlanOccurrence {
  block_id: number; category_id: number; name: string; color_slot: Slot;
  day: string; start: string; end: string; status: BlockStatus;
  length_seconds: number; elapsed_seconds: number; kept_seconds: number; untracked_seconds: number;
  replaced_by: { category_id: number | null; name: string | null; color_slot: Slot | null; seconds: number }[];
}
export interface PlanVsActual {
  /** share of planned time (so far) spent on the planned activity */
  kept_share: number | null;
  by_category: {
    category_id: number; name: string; color_slot: Slot;
    planned_seconds: number; planned_total_seconds: number; kept_seconds: number; actual_seconds: number;
  }[];
  blocks: PlanOccurrence[];
}
/** Sleep Regularity Index (-100..100) and social jetlag for an activity with a set time. */
export interface Regularity {
  category_id: number; name: string; color_slot: Slot;
  sri: number | null; day_pairs: number;
  /** median midpoint of the night, minutes after noon, on nights before work days / Fri-Sat nights */
  mid_work: number | null; mid_free: number | null; n_work: number; n_free: number;
  social_jetlag_minutes: number | null; median_seconds: number | null;
  nights: { night: string; mid: number; seconds: number; free: boolean }[];
}
export interface CategoryProfile { category_id: number; median_session_seconds: number | null; sessions: number; hours: { hour: number; seconds: number }[] }

export const api = {
  listCategories: () => invoke<Category[]>("list_categories"),
  createCategory: (c: { name: string; colorSlot: number; weeklyTargetMinutes: number | null; dailyLimitMinutes: number | null }) =>
    invoke<Category>("create_category", c),
  updateCategory: (c: { id: number; name: string; colorSlot: number; weeklyTargetMinutes: number | null; dailyLimitMinutes: number | null; archived: boolean }) =>
    invoke<Category>("update_category", c),
  deleteCategory: (id: number) => invoke<void>("delete_category", { id }),

  currentEntry: () => invoke<Entry | null>("current_entry"),
  startTimer: (e: { description: string; categoryId: number | null; tags: string[]; flagged: boolean }) => invoke<Entry>("start_timer", e),
  stopTimer: () => invoke<Entry | null>("stop_timer"),

  listEntries: (from: Date, to: Date) =>
    invoke<Entry[]>("list_entries", { from: from.toISOString(), to: to.toISOString() }),
  createEntry: (e: { description: string; categoryId: number | null; tags: string[]; startedAt: Date; endedAt: Date; flagged: boolean }) =>
    invoke<Entry>("create_entry", { ...e, startedAt: e.startedAt.toISOString(), endedAt: e.endedAt.toISOString() }),
  updateEntry: (e: { id: number; description: string; categoryId: number | null; tags: string[]; startedAt: Date; endedAt: Date | null; flagged: boolean }) =>
    invoke<Entry>("update_entry", { ...e, startedAt: e.startedAt.toISOString(), endedAt: e.endedAt?.toISOString() ?? null }),
  deleteEntry: (id: number) => invoke<void>("delete_entry", { id }),
  recentActivities: (limit = 8) => invoke<Recent[]>("recent_activities", { limit }),

  report: (from: Date, to: Date) =>
    invoke<Report>("report", { from: from.toISOString(), to: to.toISOString(), tz: TZ }),
  negativeSpans: (from: Date, to: Date) =>
    invoke<NegSpan[]>("negative_spans", { from: from.toISOString(), to: to.toISOString(), tz: TZ }),
  insights: (days = 28) => invoke<Insights>("insights", { tz: TZ, days }),

  listWindows: () => invoke<TimeWindow[]>("list_windows"),
  createWindow: (w: { categoryId: number; kind: WindowKind; startTime: string; endTime: string }) => invoke<number>("create_window", w),
  updateWindow: (w: { id: number; categoryId: number; kind: WindowKind; startTime: string; endTime: string }) => invoke<void>("update_window", w),
  deleteWindow: (id: number) => invoke<void>("delete_window", { id }),
  listPlan: () => invoke<PlanBlock[]>("list_plan"),
  createPlanBlocks: (b: { categoryId: number; days: number[]; startTime: string; endTime: string }) => invoke<void>("create_plan_blocks", b),
  updatePlanBlock: (b: { id: number } & NewBlock) => invoke<void>("update_plan_block", b),
  deletePlanBlock: (id: number) => invoke<void>("delete_plan_block", { id }),
  replaceSuggestedPlan: (blocks: NewBlock[]) => invoke<void>("replace_suggested_plan", { blocks }),
  planVsActual: (from: Date, to: Date) => invoke<PlanVsActual>("plan_vs_actual", { from: from.toISOString(), to: to.toISOString(), tz: TZ }),
  categoryProfile: (days = 28) => invoke<CategoryProfile[]>("category_profile", { tz: TZ, days }),
  sleepRegularity: (days = 28) => invoke<Regularity[]>("sleep_regularity", { tz: TZ, days }),
  windows: (from: Date, to: Date) => invoke<WindowReport[]>("windows", { from: from.toISOString(), to: to.toISOString(), tz: TZ }),
};

export function errorText(e: unknown): string {
  return typeof e === "string" ? e : e instanceof Error ? e.message : JSON.stringify(e);
}
