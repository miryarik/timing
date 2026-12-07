-- Negative time ----------------------------------------------------------------
-- Time counts as negative from three sources:
--   1. an entry flagged by hand                              reason 'flagged'
--   2. a category whose daily limit is 0 (always negative)   reason 'always'
--   3. time past a category's daily limit                    reason 'over_limit'
-- For limits, each entry counts toward the local day it ENDS on, so a night's
-- sleep belongs to the day you wake up. The excess is the last stretch past the
-- limit (for a 10.5h sleep with an 8h limit, the final 2.5h), so "when" analysis
-- sees when the overrun actually happened.

alter table category add column daily_limit_minutes integer check (daily_limit_minutes >= 0);
comment on column category.daily_limit_minutes is
    'null = no limit; 0 = all time is negative; n = time past n minutes per day is negative';

alter table entry add column flagged boolean not null default false;

create or replace view entry_view as
select e.id,
       e.description,
       e.category_id,
       c.name       as category_name,
       c.color_slot,
       e.started_at,
       e.ended_at,
       extract(epoch from coalesce(e.ended_at, now()) - e.started_at)::bigint as seconds,
       coalesce((select array_agg(t.name order by t.name)
                 from entry_tag et join tag t on t.id = et.tag_id
                 where et.entry_id = e.id), '{}') as tags,
       e.flagged,
       c.daily_limit_minutes
from entry e
left join category c on c.id = e.category_id;

-- Negative stretches as real time intervals, clipped to [p_from, p_to).
create function analytics.negative_spans(p_from timestamptz, p_to timestamptz, p_tz text)
returns table (entry_id bigint, category_id bigint, reason text, span_start timestamptz, span_end timestamptz)
language sql stable as $$
    with e as (
        select e.id, e.category_id, e.flagged, c.daily_limit_minutes as lim,
               e.started_at as s, coalesce(e.ended_at, now()) as f,
               (coalesce(e.ended_at, now()) at time zone p_tz)::date as limit_day
        from entry e
        left join category c on c.id = e.category_id
        -- widened so entries earlier on a limit day still count toward its total
        where e.started_at < p_to + interval '1 day'
          and coalesce(e.ended_at, now()) > p_from - interval '2 days'
    ), limited as (
        select e.*, extract(epoch from f - s) as dur,
               coalesce(sum(extract(epoch from f - s)) over (
                   partition by category_id, limit_day order by s
                   rows between unbounded preceding and 1 preceding), 0) as used_before
        from e
        where not flagged and lim > 0
    ), spans as (
        select id, category_id, 'flagged' as reason, s, f from e where flagged
        union all
        select id, category_id, 'always', s, f from e where not flagged and lim = 0
        union all
        select id, category_id, 'over_limit',
               s + make_interval(secs => greatest(0, lim * 60 - used_before)), f
        from limited
        where used_before + dur > lim * 60
    )
    select id, category_id, reason, greatest(s, p_from), least(f, p_to)
    from spans
    where least(f, p_to) > greatest(s, p_from)
$$;

-- The same stretches split at local midnight.
create function analytics.negative_slices(p_from timestamptz, p_to timestamptz, p_tz text)
returns table (entry_id bigint, category_id bigint, reason text, day date,
               slice_start timestamptz, slice_end timestamptz, seconds double precision)
language sql stable as $$
    select n.entry_id, n.category_id, n.reason, d::date,
           greatest(n.span_start, d at time zone p_tz),
           least(n.span_end, (d + interval '1 day') at time zone p_tz),
           extract(epoch from least(n.span_end, (d + interval '1 day') at time zone p_tz)
                            - greatest(n.span_start, d at time zone p_tz))
    from analytics.negative_spans(p_from, p_to, p_tz) n
    cross join lateral generate_series(
        (n.span_start at time zone p_tz)::date::timestamp,
        ((n.span_end - interval '1 microsecond') at time zone p_tz)::date::timestamp,
        interval '1 day') d
$$;

-- Consecutive clean (no negative time) completed days ending yesterday,
-- counted no further back than the first day anything was tracked.
create function analytics.clean_streak(p_tz text)
returns int language sql stable as $$
    with today as (
        select (now() at time zone p_tz)::date as d
    ), first_day as (
        select coalesce((select (min(started_at) at time zone p_tz)::date from entry), (select d from today)) as d
    ), neg as (
        select distinct s.day
        from today, analytics.negative_slices(((today.d - 400)::timestamp at time zone p_tz),
                                              (today.d::timestamp at time zone p_tz), p_tz) s
    )
    select greatest(0, least(
        (select d from today) - 1 - coalesce((select max(day) from neg), (select d from first_day) - 1),
        (select d from today) - (select d from first_day)))
$$;

-- Everything the UI shows about negative time for one range.
create function analytics.negative(p_from timestamptz, p_to timestamptz, p_tz text)
returns json language sql stable as $$
    with sl as (
        select * from analytics.negative_slices(p_from, p_to, p_tz)
    ), spans as (
        select * from analytics.negative_spans(p_from, p_to, p_tz)
    ), tracked as (
        select * from analytics.day_slices(p_from, p_to, p_tz)
    ), days as (
        -- local days of the range that have started
        select d::date as day, row_number() over (order by d) - 1 as idx
        from generate_series((p_from at time zone p_tz)::date::timestamp,
                             ((least(p_to, now()) - interval '1 microsecond') at time zone p_tz)::date::timestamp,
                             interval '1 day') d
    ), per_day as (
        select days.day, days.idx,
               coalesce((select sum(seconds) from sl where sl.day = days.day), 0) as neg,
               coalesce((select sum(seconds) from tracked t where t.day = days.day), 0) as tracked,
               coalesce((select sum(t.seconds) from tracked t join category c on c.id = t.category_id
                         where t.day = days.day and c.weekly_target_minutes is not null), 0) as goal
        from days
    ), prev as (
        select coalesce(sum(seconds), 0) as total
        from analytics.negative_slices(p_from - (p_to - p_from), p_from, p_tz)
    ), prev_cat as (
        select category_id, sum(seconds) as seconds
        from analytics.negative_slices(p_from - (p_to - p_from), p_from, p_tz) group by 1
    ), by_cat as (
        select sl.category_id, c.name, c.color_slot, c.daily_limit_minutes,
               sum(sl.seconds) as seconds,
               sum(sl.seconds) filter (where sl.reason = 'flagged')    as flagged_seconds,
               sum(sl.seconds) filter (where sl.reason = 'always')     as always_seconds,
               sum(sl.seconds) filter (where sl.reason = 'over_limit') as over_limit_seconds,
               count(distinct sl.day) as days,
               coalesce((select p.seconds from prev_cat p where p.category_id is not distinct from sl.category_id), 0) as prev_seconds
        from sl left join category c on c.id = sl.category_id
        group by 1, 2, 3, 4
    ), cells as (
        select extract(isodow from h)::int as dow, extract(hour from h)::int as hour,
               sum(extract(epoch from least(sl.slice_end, (h + interval '1 hour') at time zone p_tz)
                                    - greatest(sl.slice_start, h at time zone p_tz))) as seconds
        from sl
        cross join lateral generate_series(
            date_trunc('hour', sl.slice_start at time zone p_tz),
            date_trunc('hour', (sl.slice_end - interval '1 microsecond') at time zone p_tz),
            interval '1 hour') h
        group by 1, 2
    ), weekdays as (
        select extract(isodow from day)::int as dow, count(*) as n from days group by 1
    ), neg_entries as (
        select distinct entry_id from spans
    ), triggers as (
        -- what was logged just before (ending within 30 min of) an entry that went negative
        select prev.category_id, count(*) as n
        from neg_entries ne
        join entry cur on cur.id = ne.entry_id
        cross join lateral (
            select p.category_id from entry p
            where p.ended_at <= cur.started_at and p.ended_at > cur.started_at - interval '30 minutes'
              and p.id <> cur.id
            order by p.ended_at desc limit 1) prev
        where prev.category_id is distinct from cur.category_id
        group by 1
    ), sessions as (
        -- sessions of limited categories: how late they started vs how far over they ran
        select e.category_id,
               -- seconds after noon, so late nights sort after evenings (00:30 -> 12.5h)
               mod(extract(epoch from (e.started_at at time zone p_tz)::time)::numeric + 43200, 86400) as start_offset,
               coalesce((select sum(extract(epoch from sp.span_end - sp.span_start)) from spans sp
                         where sp.entry_id = e.id and sp.reason = 'over_limit'), 0) as excess
        from entry e join category c on c.id = e.category_id
        where c.daily_limit_minutes > 0 and not e.flagged and e.ended_at is not null
          and e.started_at >= p_from and e.started_at < p_to
    ), start_effect as (
        select s.category_id, c.name, c.color_slot, count(*) as n,
               corr(s.start_offset::float8, s.excess::float8) as r,
               avg(s.excess) filter (where s.start_offset > m.med) as late_excess,
               avg(s.excess) filter (where s.start_offset <= m.med) as early_excess,
               m.med as median_offset
        from sessions s
        join (select category_id, percentile_cont(0.5) within group (order by start_offset) as med
              from sessions group by 1) m on m.category_id = s.category_id
        join category c on c.id = s.category_id
        group by s.category_id, c.name, c.color_slot, m.med
        having count(*) >= 5
    )
    select json_build_object(
        'total_seconds',      (select coalesce(sum(seconds), 0) from sl),
        'prev_total_seconds', (select total from prev),
        'change_pct',         (select case when prev.total > 0
                                   then round((((select coalesce(sum(seconds), 0) from sl) - prev.total) / prev.total * 100)::numeric, 1)
                               end from prev),
        'tracked_seconds',    (select coalesce(sum(seconds), 0) from tracked),
        'days',               (select count(*) from per_day),
        'negative_days',      (select count(*) from per_day where neg > 0),
        'clean_days',         (select count(*) from per_day where neg = 0 and tracked > 0),
        'today_seconds',      (select neg from per_day where day = (now() at time zone p_tz)::date),
        'clean_streak',       analytics.clean_streak(p_tz),
        'by_reason', json_build_object(
            'flagged',    (select coalesce(sum(seconds), 0) from sl where reason = 'flagged'),
            'always',     (select coalesce(sum(seconds), 0) from sl where reason = 'always'),
            'over_limit', (select coalesce(sum(seconds), 0) from sl where reason = 'over_limit')),
        'by_category', coalesce((select json_agg(b order by b.seconds desc) from by_cat b), '[]'),
        'daily', coalesce((select json_agg(json_build_object('day', day, 'category_id', category_id, 'seconds', s) order by day)
                           from (select day, category_id, sum(seconds) as s from sl group by 1, 2) x), '[]'),
        'heatmap', json_build_object(
            'cells',    coalesce((select json_agg(cells) from cells), '[]'),
            'weekdays', coalesce((select json_object_agg(dow, n) from weekdays), '{}')),
        'triggers', coalesce((select json_agg(json_build_object(
                        'category_id', t.category_id, 'name', c.name, 'color_slot', c.color_slot, 'n', t.n,
                        'share', t.n::float / nullif((select count(*) from neg_entries), 0)) order by t.n desc)
                      from triggers t left join category c on c.id = t.category_id), '[]'),
        'negative_entries', (select count(*) from neg_entries),
        'start_effect', coalesce((select json_agg(start_effect) from start_effect), '[]'),
        -- does negative time crowd out goal time on the same day?
        'goal_impact', (select json_build_object(
                'neg_days',        count(*) filter (where neg > 0),
                'clean_days',      count(*) filter (where neg = 0),
                'goal_on_neg',     avg(goal) filter (where neg > 0),
                'goal_on_clean',   avg(goal) filter (where neg = 0))
            from per_day where tracked > 0),
        'trend', (select json_build_object(
                'slope_min_per_day_per_week', regr_slope(neg / 60.0, idx) * 7,
                'r2', regr_r2(neg / 60.0, idx),
                'n', count(*))
            from per_day where day < (now() at time zone p_tz)::date)
    )
$$;

-- These queries run in milliseconds, but generate_series makes the planner
-- overestimate their cost, so JIT kicks in and spends ~2s compiling them.
-- Turn JIT off for every analytics entry point (the json-returning functions).
do $$
declare f regprocedure;
begin
    for f in select p.oid::regprocedure from pg_proc p
             join pg_namespace n on n.oid = p.pronamespace
             where n.nspname = 'analytics' and p.prorettype = 'json'::regtype
    loop
        execute format('alter function %s set jit = off', f);
    end loop;
end $$;
