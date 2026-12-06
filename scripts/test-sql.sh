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
SQL

dropdb "$DB"
echo "SQL tests passed"
