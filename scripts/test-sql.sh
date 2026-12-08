#!/usr/bin/env bash
# Builds a throwaway database from the migrations and checks the analytics
# functions against hand-computed answers. Usage: npm run test:sql
set -euo pipefail
cd "$(dirname "$0")/.."
DB=${TEST_DB:-timing_test}

dropdb --if-exists "$DB" >/dev/null
createdb "$DB"
for f in src-tauri/migrations/*.sql; do
  psql -q -v ON_ERROR_STOP=1 -1 -d "$DB" -f "$f"
done

psql -q -v ON_ERROR_STOP=1 -d "$DB" <<'SQL'
\set QUIET on
set client_min_messages = warning;
insert into category (name, color_slot, weekly_target_minutes) values ('Work', 1, 600), ('Gym', 2, null);

do $$
declare
  tz constant text := 'Europe/Berlin';
  j json;
  n int;
  old_tz text;
begin
  -- 1. an entry across midnight is split into the two local days
  insert into entry (description, category_id, started_at, ended_at)
  values ('late', 1, '2026-03-10 23:00 Europe/Berlin', '2026-03-11 01:30 Europe/Berlin');
  select json_agg(json_build_object('d', day, 'm', seconds / 60) order by day) into j
  from analytics.day_slices('2026-03-10 00:00 Europe/Berlin', '2026-03-12 00:00 Europe/Berlin', tz);
  assert j::text = '[{"d" : "2026-03-10", "m" : 60}, {"d" : "2026-03-11", "m" : 90}]', 'midnight split: ' || j;

  -- 2. ... and into local hours
  select count(*) into n from analytics.hour_slices('2026-03-10 00:00 Europe/Berlin', '2026-03-12 00:00 Europe/Berlin', tz);
  assert n = 3, 'hour slices: ' || n;

  -- 3. clipping to the requested range
  select sum(seconds) / 60 into n from analytics.day_slices('2026-03-11 00:00 Europe/Berlin', '2026-03-11 01:00 Europe/Berlin', tz);
  assert n = 60, 'clip: ' || n;

  -- 4. DST: 2026-03-29 in Berlin has 23 hours; a 00:00-24:00 entry is 23h long and stays one day
  insert into entry (description, category_id, started_at, ended_at)
  values ('dst', 2, '2026-03-29 00:00 Europe/Berlin', '2026-03-30 00:00 Europe/Berlin');
  select json_agg(json_build_object('d', day, 'h', seconds / 3600)) into j
  from analytics.day_slices('2026-03-29 00:00 Europe/Berlin', '2026-03-30 00:00 Europe/Berlin', tz);
  assert j::text = '[{"d" : "2026-03-29", "h" : 23}]', 'dst: ' || j;

  -- 5. summary + comparison with the equal-length period before
  j := analytics.summary('2026-03-11 00:00 Europe/Berlin', '2026-03-12 00:00 Europe/Berlin', tz);
  assert (j->>'total_seconds')::numeric = 5400, 'summary total: ' || j;
  assert (j->>'prev_total_seconds')::numeric = 3600, 'summary prev: ' || j;
  assert (j->>'change_pct')::numeric = 50, 'summary change: ' || j;

  -- 6. by_category shares add up to 1
  j := analytics.by_category('2026-03-01 00:00 Europe/Berlin', '2026-04-01 00:00 Europe/Berlin', tz);
  assert abs((select sum((x->>'share')::numeric) from json_array_elements(j) x) - 1) < 1e-9, 'shares: ' || j;

  -- 7. focus: two sessions (150m, 23h) -> median 12h45m, nothing fragmented
  j := analytics.focus('2026-03-01 00:00 Europe/Berlin', '2026-04-01 00:00 Europe/Berlin', tz);
  assert (j->>'sessions')::int = 2 and (j->>'fragmented_share')::numeric = 0, 'focus: ' || j;
  assert (j->>'median_session_seconds')::numeric = (9000 + 82800) / 2, 'median: ' || j;

  -- 8. unknown / legacy zone names fall back to the server zone
  assert analytics.resolve_tz('Europe/Berlin') = 'Europe/Berlin', 'tz passthrough';
  assert analytics.resolve_tz('Not/AZone') = current_setting('TimeZone'), 'tz fallback';
  -- legacy names browsers report resolve to the right zone even when the session
  -- runs in UTC (as it does under the app's driver)
  old_tz := current_setting('TimeZone');
  perform set_config('TimeZone', 'UTC', true);
  assert (now() at time zone analytics.resolve_tz('Asia/Calcutta')) - (now() at time zone 'UTC') = interval '5 hours 30 minutes',
    'legacy alias: ' || analytics.resolve_tz('Asia/Calcutta');
  perform set_config('TimeZone', old_tz, true);
end $$;

-- 9. integrity: overlap and a second running timer are rejected
do $$
begin
  begin
    insert into entry (started_at, ended_at) values ('2026-03-11 01:00 Europe/Berlin', '2026-03-11 02:00 Europe/Berlin');
    raise exception 'overlap was accepted';
  exception when exclusion_violation then null;
  end;
  insert into entry (started_at) values (now() - interval '10 minutes');
  begin
    insert into entry (started_at) values (now() + interval '1 day');
    raise exception 'second running timer was accepted';
  exception when unique_violation or exclusion_violation then null;
  end;
end $$;

-- 10. running entry counts up to now; trends cover exactly the completed days;
--     goals streak counts consecutive completed weeks that met the target
delete from entry;
do $$
declare
  tz constant text := 'Europe/Berlin';
  ws timestamptz := date_trunc('week', now() at time zone tz) at time zone tz;
  j json; g json;
begin
  insert into entry (category_id, started_at) values (1, now() - interval '30 minutes');
  j := analytics.summary(now() - interval '1 hour', now() + interval '1 hour', tz);
  assert (j->>'total_seconds')::numeric between 1790 and 1810, 'running: ' || j;
  delete from entry;

  -- 10h of Work in each of the last 3 full weeks, 1h the week before that
  for w in 1..3 loop
    insert into entry (category_id, started_at, ended_at)
    values (1, ws - w * interval '7 days' + interval '1 day 8 hours', ws - w * interval '7 days' + interval '1 day 18 hours');
  end loop;
  insert into entry (category_id, started_at, ended_at)
  values (1, ws - interval '28 days' + interval '1 day 8 hours', ws - interval '28 days' + interval '1 day 9 hours');
  g := analytics.goals(tz) -> 0;
  assert (g->>'streak_weeks')::int = 3, 'streak: ' || g;
  assert (g->>'target_seconds')::numeric = 36000, 'target: ' || g;

  j := analytics.trends(tz, 28) -> 0;
  assert json_array_length(j->'series') = 28, 'trend length: ' || json_array_length(j->'series');
  assert (j->'series'->27->>'day')::date = (now() at time zone tz)::date - 1, 'trend ends yesterday';
end $$;
-- 11. negative time: limits, flags, "always negative", day attribution, streaks
delete from entry;
insert into category (name, color_slot, daily_limit_minutes) values ('Sleep', 3, 480), ('Scroll', 4, 30), ('Junk', 5, 0);
do $$
declare
  tz constant text := 'Europe/Berlin';
  sleep_id bigint := (select id from category where name = 'Sleep');
  scroll_id bigint := (select id from category where name = 'Scroll');
  junk_id bigint := (select id from category where name = 'Junk');
  j json; n int; t text;
begin
  -- 9.5h sleep across midnight: the excess is the last 1.5h, on the wake day
  insert into entry (category_id, started_at, ended_at)
  values (sleep_id, '2026-05-04 23:00 Europe/Berlin', '2026-05-05 08:30 Europe/Berlin');
  select string_agg(reason || ' ' || to_char(span_start at time zone tz, 'HH24:MI') || '-' || to_char(span_end at time zone tz, 'HH24:MI'), ',')
    into t from analytics.negative_spans('2026-05-04 00:00 Europe/Berlin', '2026-05-06 00:00 Europe/Berlin', tz);
  assert t = 'over_limit 07:00-08:30', 'sleep excess: ' || t;
  select string_agg(day::text, ',') into t from analytics.negative_slices('2026-05-04 00:00 Europe/Berlin', '2026-05-06 00:00 Europe/Berlin', tz);
  assert t = '2026-05-05', 'excess day: ' || t;

  -- two 20m scroll sessions vs a 30m limit: the second one goes over by its last 10m
  insert into entry (category_id, started_at, ended_at) values
    (scroll_id, '2026-05-05 10:00 Europe/Berlin', '2026-05-05 10:20 Europe/Berlin'),
    (scroll_id, '2026-05-05 15:00 Europe/Berlin', '2026-05-05 15:20 Europe/Berlin');
  -- a flagged scroll session is negative in full and doesn't use up the limit
  insert into entry (category_id, started_at, ended_at, flagged) values
    (scroll_id, '2026-05-05 12:00 Europe/Berlin', '2026-05-05 12:45 Europe/Berlin', true);
  -- a limit of 0 makes all of it negative
  insert into entry (category_id, started_at, ended_at) values
    (junk_id, '2026-05-05 18:00 Europe/Berlin', '2026-05-05 18:05 Europe/Berlin');
  select string_agg(reason || ' ' || to_char(span_start at time zone tz, 'HH24:MI') || '-' || to_char(span_end at time zone tz, 'HH24:MI'), ',' order by span_start)
    into t from analytics.negative_spans('2026-05-05 00:00 Europe/Berlin', '2026-05-06 00:00 Europe/Berlin', tz);
  assert t = 'over_limit 07:00-08:30,flagged 12:00-12:45,over_limit 15:10-15:20,always 18:00-18:05', 'spans: ' || t;

  j := analytics.negative('2026-05-05 00:00 Europe/Berlin', '2026-05-06 00:00 Europe/Berlin', tz);
  assert (j->>'total_seconds')::numeric = (90 + 45 + 10 + 5) * 60, 'neg total: ' || (j->>'total_seconds');
  assert (j->'by_reason'->>'flagged')::numeric = 45 * 60, 'by reason: ' || (j->>'by_reason');

  -- clean streak: nothing negative since 2026-05-05, nothing tracked before 2026-05-04
  delete from entry;
  insert into entry (category_id, started_at, ended_at) values
    (junk_id, now() - interval '3 days', now() - interval '3 days' + interval '5 minutes'),
    (sleep_id, now() - interval '10 days', now() - interval '10 days' + interval '1 hour');
  n := analytics.clean_streak(tz);
  assert n between 1 and 3, 'streak: ' || n;
end $$;

-- 12. time windows: a 22:00-07:00 sleep window across midnight, per night;
--     an avoid window; nights with nothing logged are no_data
do $$
declare
  tz constant text := 'Europe/Berlin';
  bed bigint; gym bigint;
  j json; n json; t text;
begin
  delete from entry;
  insert into category (name, color_slot) values ('Bed', 5) returning id into bed;
  select id into gym from category where name = 'Gym';
  insert into time_window (category_id, kind, start_time, end_time) values
    (bed, 'within', '22:00', '07:00'), (gym, 'avoid', '23:00', '05:00');
  insert into entry (category_id, started_at, ended_at) values
    -- night of Jun 1: gym 23:00-00:30 inside the window, then sleep 01:00-09:30
    (gym, '2026-06-01 23:00 Europe/Berlin', '2026-06-02 00:30 Europe/Berlin'),
    (bed, '2026-06-02 01:00 Europe/Berlin', '2026-06-02 09:30 Europe/Berlin'),
    -- night of Jun 2: on time
    (bed, '2026-06-02 22:15 Europe/Berlin', '2026-06-03 06:45 Europe/Berlin'),
    -- night of Jun 3: tracked an evening but never slept -> missed
    (gym, '2026-06-03 20:00 Europe/Berlin', '2026-06-03 21:00 Europe/Berlin');
  j := analytics.windows('2026-06-01 00:00 Europe/Berlin', '2026-06-04 00:00 Europe/Berlin', tz);

  select w into j from json_array_elements(j) w where (w->>'name') = 'Bed';
  select string_agg((x->>'day') || ' ' || (x->>'status'), ',' order by x->>'day') into t from json_array_elements(j->'instances') x;
  assert t = '2026-05-31 no_data,2026-06-01 disrupted,2026-06-02 kept,2026-06-03 missed', 'statuses: ' || t;

  select x into n from json_array_elements(j->'instances') x where x->>'day' = '2026-06-01';
  assert (n->>'in_seconds')::numeric = 360 * 60, 'in window: ' || n;
  assert (n->>'assigned_seconds')::numeric = 510 * 60 and (n->>'off_seconds')::numeric = 150 * 60, 'assigned/off: ' || n;
  assert (n->>'start_drift')::numeric = 180 * 60 and (n->>'end_drift')::numeric = 150 * 60, 'drift: ' || n;
  assert (n->>'intrusion_seconds')::numeric = 90 * 60 and (n->'intrusions'->0->>'name') = 'Gym', 'intrusions: ' || n;
  assert (n->>'untracked_seconds')::numeric = 90 * 60, 'untracked: ' || n;

  select x into n from json_array_elements(j->'instances') x where x->>'day' = '2026-06-02';
  assert (n->>'start_drift')::numeric = 15 * 60 and (n->>'end_drift')::numeric = -15 * 60, 'on-time drift: ' || n;

  assert (j->'summary'->>'nights')::int = 3 and (j->'summary'->>'kept')::int = 1, 'summary: ' || (j->>'summary');
  assert (j->'summary'->>'median_start_drift')::numeric = (180 + 15) / 2.0 * 60, 'median drift: ' || (j->>'summary');

  j := analytics.windows('2026-06-01 00:00 Europe/Berlin', '2026-06-04 00:00 Europe/Berlin', tz);
  select w into j from json_array_elements(j) w where (w->>'name') = 'Gym';
  select string_agg((x->>'day') || ' ' || (x->>'status'), ',' order by x->>'day') into t from json_array_elements(j->'instances') x;
  assert t = '2026-05-31 no_data,2026-06-01 broken,2026-06-02 kept,2026-06-03 kept', 'avoid statuses: ' || t;
end $$;

-- 13. plan vs reality: a 09:00-11:00 block, half kept, the rest taken over or untracked;
--     a block across midnight belongs to the day it starts
do $$
declare
  tz constant text := 'Europe/Berlin';
  d constant date := '2026-06-10';
  bed bigint; work bigint; gym bigint;
  j json; b json; c json;
begin
  delete from entry; delete from time_window;
  select id into bed from category where name = 'Bed';
  select id into work from category where name = 'Work';
  select id into gym from category where name = 'Gym';
  insert into plan_block (category_id, dow, start_time, end_time, created_at) values
    (work, extract(isodow from d), '09:00', '11:00', '2026-01-01'),
    (bed, extract(isodow from d), '23:00', '07:00', '2026-01-01');
  insert into entry (category_id, started_at, ended_at) values
    (work, '2026-06-10 09:30 Europe/Berlin', '2026-06-10 10:30 Europe/Berlin'),
    (gym,  '2026-06-10 10:30 Europe/Berlin', '2026-06-10 11:00 Europe/Berlin'),
    (bed,  '2026-06-10 23:00 Europe/Berlin', '2026-06-11 07:00 Europe/Berlin');
  j := analytics.plan_vs_actual('2026-06-10 00:00 Europe/Berlin', '2026-06-12 00:00 Europe/Berlin', tz);

  select x into b from json_array_elements(j->'blocks') x where (x->>'category_id')::bigint = work;
  assert b->>'status' = 'partial' and (b->>'kept_seconds')::numeric = 3600, 'work block: ' || b;
  assert (b->>'untracked_seconds')::numeric = 1800 and (b->'replaced_by'->0->>'name') = 'Gym'
         and (b->'replaced_by'->0->>'seconds')::numeric = 1800, 'replaced/untracked: ' || b;

  select x into b from json_array_elements(j->'blocks') x where (x->>'category_id')::bigint = bed;
  assert b->>'status' = 'kept' and b->>'day' = '2026-06-10', 'overnight block: ' || b;

  select x into c from json_array_elements(j->'by_category') x where (x->>'category_id')::bigint = work;
  assert (c->>'planned_seconds')::numeric = 7200 and (c->>'actual_seconds')::numeric = 3600
         and (c->>'kept_seconds')::numeric = 3600, 'by category: ' || c;
  assert round((j->>'kept_share')::numeric, 3) = round((3600 + 28800) / (7200 + 28800.0), 3), 'kept share: ' || (j->>'kept_share');

  -- a plan only counts from when the block was made: created at 10:00, the work block
  -- counts 10:00-11:00 (30 min kept), and a block made the next day doesn't count at all
  update plan_block set created_at = '2026-06-10 10:00 Europe/Berlin' where category_id = work;
  update plan_block set created_at = '2026-06-11 12:00 Europe/Berlin' where category_id = bed;
  j := analytics.plan_vs_actual('2026-06-10 00:00 Europe/Berlin', '2026-06-12 00:00 Europe/Berlin', tz);
  assert json_array_length(j->'blocks') = 1, 'blocks before creation are left out: ' || (j->'blocks');
  b := j->'blocks'->0;
  assert (b->>'length_seconds')::numeric = 3600 and (b->>'kept_seconds')::numeric = 1800 and b->>'status' = 'partial',
         'block created mid-way counts from then: ' || b;
end $$;

-- 14. sleep regularity: the same hours every night scores 100; moving Friday and
--     Saturday nights 3 hours later gives 180 minutes of social jetlag and a lower score
do $$
declare
  tz constant text := 'Europe/Berlin';
  today date := (now() at time zone tz)::date;
  bed bigint;
  j json;
begin
  delete from entry; delete from time_window; delete from plan_block;
  select id into bed from category where name = 'Bed';
  insert into time_window (category_id, kind, start_time, end_time) values (bed, 'within', '23:00', '07:00');
  insert into entry (category_id, started_at, ended_at)
  select bed, (d + time '23:00') at time zone tz, (d + 1 + time '07:00') at time zone tz
  from generate_series(today - 40, today - 1, interval '1 day') g, lateral (select g::date as d) x;

  j := analytics.sleep_regularity(tz, 28)->0;
  assert (j->>'sri')::numeric = 100 and (j->>'day_pairs')::int = 27, 'regular sleep: ' || j;
  assert (j->>'social_jetlag_minutes')::numeric = 0 and (j->>'mid_work')::numeric = 900, 'no jetlag: ' || j;

  update entry set started_at = started_at + interval '3 hours', ended_at = ended_at + interval '3 hours'
  where extract(isodow from (started_at at time zone tz)::date) in (5, 6);
  j := analytics.sleep_regularity(tz, 28)->0;
  assert (j->>'social_jetlag_minutes')::numeric = 180, 'social jetlag: ' || j;
  assert (j->>'sri')::numeric between 50 and 95, 'irregular sleep scores lower: ' || (j->>'sri');
end $$;
SQL

dropdb "$DB"
echo "SQL tests passed"
