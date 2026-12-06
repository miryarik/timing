-- Core tables -----------------------------------------------------------------

create table category (
    id                    bigint generated always as identity primary key,
    name                  text not null unique check (length(trim(name)) > 0),
    -- index into the fixed 8-slot categorical palette (identity, not rank)
    color_slot            smallint not null default 1 check (color_slot between 1 and 8),
    weekly_target_minutes integer check (weekly_target_minutes > 0),
    archived              boolean not null default false,
    created_at            timestamptz not null default now()
);

create table entry (
    id          bigint generated always as identity primary key,
    description text not null default '',
    category_id bigint references category (id) on delete set null,
    started_at  timestamptz not null,
    ended_at    timestamptz,               -- null = timer is running
    check (ended_at is null or ended_at > started_at),
    -- time can't be spent twice: no two entries may overlap
    -- (a running entry has an open upper bound)
    constraint entry_no_overlap exclude using gist (tstzrange(started_at, ended_at) with &&)
);

-- at most one running timer
create unique index entry_one_running on entry ((true)) where ended_at is null;
create index entry_started_at on entry (started_at);
create index entry_category on entry (category_id);

create table tag (
    id   bigint generated always as identity primary key,
    name text not null unique check (length(trim(name)) > 0)
);

create table entry_tag (
    entry_id bigint not null references entry (id) on delete cascade,
    tag_id   bigint not null references tag (id) on delete cascade,
    primary key (entry_id, tag_id)
);

-- Read model ------------------------------------------------------------------

create view entry_view as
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
                 where et.entry_id = e.id), '{}') as tags
from entry e
left join category c on c.id = e.category_id;

-- Analytics -------------------------------------------------------------------
-- Every function takes a half-open range [p_from, p_to) and the user's IANA
-- time zone, so "a day" and "an hour" mean the user's local day and hour.
-- Entries crossing a boundary are clipped and split; a running entry counts
-- up to now().

create schema analytics;

-- The webview may report a zone name this server's tz database lacks (e.g. the
-- legacy alias "Asia/Calcutta"). Use it if Postgres knows it, else fall back to
-- the server's own TimeZone (for a local desktop install, the machine's zone).
create function analytics.resolve_tz(p_tz text)
returns text language plpgsql stable as $$
begin
    perform now() at time zone p_tz;
    return p_tz;
exception when invalid_parameter_value then
    return current_setting('TimeZone');
end
$$;

-- Entries clipped to the range and split at local midnight.
create function analytics.day_slices(p_from timestamptz, p_to timestamptz, p_tz text)
returns table (entry_id bigint, category_id bigint, description text, day date,
               slice_start timestamptz, slice_end timestamptz, seconds double precision)
language sql stable as $$
    with e as (
        select id, category_id, description,
               greatest(started_at, p_from)                   as s,
               least(coalesce(ended_at, now()), p_to)         as f
        from entry
        where started_at < p_to and coalesce(ended_at, now()) > p_from
    ), split as (
        select e.id, e.category_id, e.description, d::date as day,
               greatest(e.s, d at time zone p_tz)                         as ss,
               least(e.f, (d + interval '1 day') at time zone p_tz)       as sf
        from e
        cross join lateral generate_series(
            (e.s at time zone p_tz)::date::timestamp,
            ((e.f - interval '1 microsecond') at time zone p_tz)::date::timestamp,
            interval '1 day') d
        where e.f > e.s
    )
    select id, category_id, description, day, ss, sf, extract(epoch from sf - ss)
    from split
    where sf > ss
$$;

-- Same, split at local hour boundaries (for the weekday x hour heatmap).
create function analytics.hour_slices(p_from timestamptz, p_to timestamptz, p_tz text)
returns table (category_id bigint, local_hour timestamp, seconds double precision)
language sql stable as $$
    select s.category_id, h,
           extract(epoch from least(s.slice_end, (h + interval '1 hour') at time zone p_tz)
                            - greatest(s.slice_start, h at time zone p_tz))
    from analytics.day_slices(p_from, p_to, p_tz) s
    cross join lateral generate_series(
        date_trunc('hour', s.slice_start at time zone p_tz),
        date_trunc('hour', (s.slice_end - interval '1 microsecond') at time zone p_tz),
        interval '1 hour') h
$$;

-- Headline numbers, plus the same numbers for the equal-length period before.
create function analytics.summary(p_from timestamptz, p_to timestamptz, p_tz text)
returns json language sql stable as $$
    with cur as (
        select coalesce(sum(seconds), 0) as total,
               count(distinct day)       as active_days,
               count(distinct entry_id)  as entries
        from analytics.day_slices(p_from, p_to, p_tz)
    ), prev as (
        select coalesce(sum(seconds), 0) as total,
               count(distinct day)       as active_days
        from analytics.day_slices(p_from - (p_to - p_from), p_from, p_tz)
    ), span as (
        select greatest(1, ceil(extract(epoch from least(p_to, now()) - p_from) / 86400))::int as days
    )
    select json_build_object(
        'total_seconds',        cur.total,
        'entries',              cur.entries,
        'active_days',          cur.active_days,
        'days_in_range',        span.days,
        'avg_per_active_day',   case when cur.active_days > 0 then cur.total / cur.active_days else 0 end,
        'avg_per_day',          cur.total / span.days,
        'prev_total_seconds',   prev.total,
        'prev_active_days',     prev.active_days,
        'change_pct',           case when prev.total > 0 then round(((cur.total - prev.total) / prev.total * 100)::numeric, 1) end
    )
    from cur, prev, span
$$;

-- Where the time went, by category, with share and previous-period comparison.
create function analytics.by_category(p_from timestamptz, p_to timestamptz, p_tz text)
returns json language sql stable as $$
    with cur as (
        select category_id, sum(seconds) as seconds, count(distinct entry_id) as sessions
        from analytics.day_slices(p_from, p_to, p_tz) group by 1
    ), prev as (
        select category_id, sum(seconds) as seconds
        from analytics.day_slices(p_from - (p_to - p_from), p_from, p_tz) group by 1
    ), rows as (
        select cur.category_id, c.name, c.color_slot, cur.seconds, cur.sessions,
               coalesce(prev.seconds, 0) as prev_seconds,
               cur.seconds / nullif(sum(cur.seconds) over (), 0) as share
        from cur
        left join prev on prev.category_id is not distinct from cur.category_id
        left join category c on c.id = cur.category_id
    )
    select coalesce(json_agg(rows order by seconds desc), '[]') from rows
$$;

-- Seconds per local day per category (days with nothing are omitted; the UI fills).
create function analytics.daily(p_from timestamptz, p_to timestamptz, p_tz text)
returns json language sql stable as $$
    select coalesce(json_agg(r order by r.day, r.category_id), '[]')
    from (select day, category_id, sum(seconds) as seconds
          from analytics.day_slices(p_from, p_to, p_tz)
          group by 1, 2) r
$$;

-- What the time was actually spent on: grouped by description within category.
create function analytics.top_activities(p_from timestamptz, p_to timestamptz, p_tz text, p_limit int default 15)
returns json language sql stable as $$
    select coalesce(json_agg(r order by r.seconds desc), '[]')
    from (select nullif(trim(s.description), '') as description,
                 s.category_id, c.name as category_name, c.color_slot,
                 sum(s.seconds) as seconds, count(distinct s.entry_id) as sessions
          from analytics.day_slices(p_from, p_to, p_tz) s
          left join category c on c.id = s.category_id
          group by 1, 2, 3, 4
          order by 5 desc
          limit p_limit) r
$$;

create function analytics.by_tag(p_from timestamptz, p_to timestamptz, p_tz text)
returns json language sql stable as $$
    select coalesce(json_agg(r order by r.seconds desc), '[]')
    from (select t.name as tag, sum(s.seconds) as seconds, count(distinct s.entry_id) as sessions
          from analytics.day_slices(p_from, p_to, p_tz) s
          join entry_tag et on et.entry_id = s.entry_id
          join tag t on t.id = et.tag_id
          group by 1) r
$$;

-- When you work: total seconds per ISO weekday (1=Mon) x local hour,
-- with the number of such weekdays in range so the UI can show averages.
create function analytics.heatmap(p_from timestamptz, p_to timestamptz, p_tz text)
returns json language sql stable as $$
    with cells as (
        select extract(isodow from local_hour)::int as dow,
               extract(hour from local_hour)::int   as hour,
               sum(seconds)                          as seconds
        from analytics.hour_slices(p_from, p_to, p_tz)
        group by 1, 2
    ), weekdays as (
        select extract(isodow from d)::int as dow, count(*) as n
        from generate_series((p_from at time zone p_tz)::date::timestamp,
                             ((p_to - interval '1 microsecond') at time zone p_tz)::date::timestamp,
                             interval '1 day') d
        group by 1
    )
    select json_build_object(
        'cells',    coalesce((select json_agg(cells) from cells), '[]'),
        'weekdays', coalesce((select json_object_agg(dow, n) from weekdays), '{}'))
$$;

-- How you work: session lengths, fragmentation, context switching, day span.
create function analytics.focus(p_from timestamptz, p_to timestamptz, p_tz text,
                                p_deep_minutes int default 45, p_short_minutes int default 15)
returns json language sql stable as $$
    with s as (
        -- whole sessions (not day-split) that overlap the range, clipped to it
        select e.id, e.category_id,
               greatest(e.started_at, p_from) as st,
               least(coalesce(e.ended_at, now()), p_to) as en,
               extract(epoch from least(coalesce(e.ended_at, now()), p_to)
                                - greatest(e.started_at, p_from)) as secs
        from entry e
        where e.started_at < p_to and coalesce(e.ended_at, now()) > p_from
    ), ordered as (
        select s.*, (st at time zone p_tz)::date as day,
               lag(category_id) over (partition by (st at time zone p_tz)::date order by st) as prev_cat,
               row_number()     over (partition by (st at time zone p_tz)::date order by st) as rn
        from s where secs > 0
    ), per_day as (
        select day,
               count(*) filter (where rn > 1 and prev_cat is distinct from category_id) as switches,
               extract(epoch from max(en) - min(st)) as span,
               sum(secs) as tracked
        from ordered group by day
    )
    select json_build_object(
        'sessions',               (select count(*) from ordered),
        'median_session_seconds', (select percentile_cont(0.5) within group (order by secs) from ordered),
        'p90_session_seconds',    (select percentile_cont(0.9) within group (order by secs) from ordered),
        'longest_session_seconds',(select max(secs) from ordered),
        'deep_share',             (select coalesce(sum(secs) filter (where secs >= p_deep_minutes * 60), 0) / nullif(sum(secs), 0) from ordered),
        'fragmented_share',       (select coalesce(sum(secs) filter (where secs <  p_short_minutes * 60), 0) / nullif(sum(secs), 0) from ordered),
        'deep_minutes',           p_deep_minutes,
        'short_minutes',          p_short_minutes,
        'avg_switches_per_day',   (select avg(switches) from per_day),
        'avg_day_span_seconds',   (select avg(span) from per_day),
        'coverage',               (select sum(tracked) / nullif(sum(span), 0) from per_day),
        'histogram', coalesce((
            select json_agg(json_build_object('bucket', b.label, 'sessions', coalesce(n, 0), 'seconds', coalesce(t, 0)) order by b.ord)
            from (values (1, '<15m', 0, 15), (2, '15–30m', 15, 30), (3, '30–60m', 30, 60),
                         (4, '1–2h', 60, 120), (5, '2h+', 120, 1000000)) b(ord, label, lo, hi)
            left join lateral (
                select count(*) n, sum(secs) t from ordered
                where secs >= b.lo * 60 and secs < b.hi * 60) x on true), '[]')
    )
$$;

-- Direction over the last p_days completed days: per category, a least-squares slope of daily
-- minutes (expressed as minutes/day gained per week), mean, variability (CV),
-- and the 7-day rolling average series. Zero days count as zero.
create function analytics.trends(p_tz text, p_days int default 28)
returns json language sql stable as $$
    with bounds as (
        -- completed days only: a partial today would bias every slope down
        -- plus a 6-day lead-in so the first 7-day average is over a full week
        select ((now() at time zone p_tz)::date - p_days - 6)::timestamp at time zone p_tz as f,
               ((now() at time zone p_tz)::date)::timestamp at time zone p_tz          as t
    ), days as (
        select d::date as day, row_number() over (order by d) - 1 as idx
        from bounds, generate_series((f at time zone p_tz)::date::timestamp,
                                     ((t at time zone p_tz)::date - 1)::timestamp, interval '1 day') d
    ), sliced as (
        select s.day, s.category_id, (sum(s.seconds) / 60.0)::numeric as minutes
        from bounds, analytics.day_slices(bounds.f, bounds.t, p_tz) s
        group by 1, 2
    ), cats as (
        select distinct category_id from sliced
    ), grid as (
        select c.category_id, d.day, d.idx, coalesce(s.minutes, 0) as minutes
        from cats c cross join days d
        left join sliced s on s.category_id is not distinct from c.category_id and s.day = d.day
    ), rolled as (
        select r.* from (
            select g.*, avg(minutes) over (partition by category_id order by day
                                           rows between 6 preceding and current row) as rolling7
            from grid g) r
        where r.idx >= 6              -- drop the lead-in: stats cover exactly p_days
    ), stats as (
        select category_id,
               regr_slope(minutes, idx) * 7      as slope_min_per_day_per_week,
               avg(minutes)                      as mean_min_per_day,
               stddev_pop(minutes)               as sd_min_per_day,
               stddev_pop(minutes) / nullif(avg(minutes), 0) as cv,
               regr_r2(minutes, idx)             as r2,
               count(*) filter (where minutes > 0) as active_days,
               json_agg(json_build_object('day', day, 'minutes', round(minutes, 1),
                                          'rolling7', round(rolling7, 1)) order by day) as series
        from rolled group by category_id
    )
    select coalesce(json_agg(json_build_object(
                'category_id', st.category_id, 'name', c.name, 'color_slot', c.color_slot,
                'slope_min_per_day_per_week', round(st.slope_min_per_day_per_week::numeric, 2),
                'mean_min_per_day', round(st.mean_min_per_day, 1),
                'sd_min_per_day',   round(st.sd_min_per_day, 1),
                'cv',               round(st.cv, 2),
                'r2',               round(st.r2::numeric, 3),
                'active_days',      st.active_days,
                'days',             p_days,
                'series',           st.series) order by st.mean_min_per_day desc), '[]')
    from stats st left join category c on c.id = st.category_id
$$;

-- Weekly goals: progress this (ISO, local) week, where you should be by now at
-- an even pace, projection to week end, and how many consecutive completed
-- weeks hit the target.
create function analytics.goals(p_tz text)
returns json language sql stable as $$
    with wk as (
        select date_trunc('week', now() at time zone p_tz) at time zone p_tz as ws
    ), wk2 as (
        select ws, ws + interval '7 days' as we,
               extract(epoch from now() - ws) / extract(epoch from interval '7 days') as elapsed
        from wk
    ), g as (
        select c.id, c.name, c.color_slot, c.weekly_target_minutes * 60.0 as target
        from category c
        where c.weekly_target_minutes is not null and not c.archived
    ), done as (
        select s.category_id, sum(s.seconds) as seconds
        from wk2, analytics.day_slices(wk2.ws, wk2.we, p_tz) s group by 1
    ), hist as (
        -- last 26 completed weeks
        select g.id, w.n,
               coalesce((select sum(seconds) from analytics.day_slices(
                    wk2.ws - (w.n * interval '7 days'), wk2.ws - ((w.n - 1) * interval '7 days'), p_tz) x
                 where x.category_id = g.id), 0) >= g.target as hit
        from g, wk2, generate_series(1, 26) w(n)
    ), streak as (
        select id, coalesce(min(n) filter (where not hit) - 1, 26) as weeks
        from hist group by id
    )
    select coalesce(json_agg(json_build_object(
                'category_id', g.id, 'name', g.name, 'color_slot', g.color_slot,
                'target_seconds', g.target,
                'done_seconds', coalesce(d.seconds, 0),
                'expected_by_now_seconds', g.target * wk2.elapsed,
                'projected_seconds', coalesce(d.seconds, 0) / greatest(wk2.elapsed, 1.0/168),
                'week_elapsed', wk2.elapsed,
                'streak_weeks', st.weeks) order by g.name), '[]')
    from g cross join wk2
    left join done d on d.category_id = g.id
    left join streak st on st.id = g.id
$$;
