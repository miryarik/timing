-- Time windows ------------------------------------------------------------------
-- A category can have windows when it should happen ('within', e.g. Sleep
-- 22:00-07:00) or should not ('avoid', e.g. Gaming 00:00-06:00). A window may
-- cross midnight; each occurrence ("instance") belongs to the local day it
-- starts on, so the 22:00-07:00 window starting Dec 7 is "the night of Dec 7".
--
-- For every instance the analysis reports:
--   in_seconds        the category's time inside the window
--   assigned_*        the category's sessions that belong to this occurrence
--                     (they overlap the window or come within a margin of it;
--                     each goes to the nearest occurrence), so "slept 04:12-11:32"
--                     counts for the night of Dec 7 even though most of it is late
--   start/end_drift   how far those sessions started / ended from the window edges
--   intrusions        other activities inside a 'within' window (the disruptions)
--   untracked         window time with nothing logged
--   status            kept / disrupted / missed / in_progress ('within');
--                     kept / broken / in_progress ('avoid');
--                     no_data when nothing at all is logged in or near the
--                     window (a day you didn't track): left out of the summary

create table time_window (
    id          bigint generated always as identity primary key,
    category_id bigint not null references category(id) on delete cascade,
    kind        text not null check (kind in ('within', 'avoid')),
    start_time  time not null,
    end_time    time not null,
    created_at  timestamptz not null default now(),
    constraint time_window_not_empty check (end_time <> start_time)
);
create index on time_window (category_id);

create function analytics.overlap_seconds(a1 timestamptz, a2 timestamptz, b1 timestamptz, b2 timestamptz)
returns double precision language sql immutable as $$
    select greatest(0, extract(epoch from least(a2, b2) - greatest(a1, b1)))::double precision
$$;

-- Window occurrences overlapping [p_from, p_to), as real instants (DST-safe).
create function analytics.window_instances(p_from timestamptz, p_to timestamptz, p_tz text)
returns table (window_id bigint, category_id bigint, kind text, day date, ws timestamptz, we timestamptz)
language sql stable as $$
    select w.id, w.category_id, w.kind, d.day,
           (d.day + w.start_time) at time zone p_tz,
           ((d.day + (w.end_time <= w.start_time)::int) + w.end_time) at time zone p_tz
    from time_window w
    cross join lateral (
        select g::date as day
        from generate_series((p_from at time zone p_tz)::date - 1, (p_to at time zone p_tz)::date, interval '1 day') g
    ) d
    where (d.day + w.start_time) at time zone p_tz < p_to
      and ((d.day + (w.end_time <= w.start_time)::int) + w.end_time) at time zone p_tz > p_from
$$;

create function analytics.windows(p_from timestamptz, p_to timestamptz, p_tz text)
returns json language sql stable as $$
    with ai as (   -- occurrences, widened so sessions near the range edges find their night
        select wi.*, wi.ws + (wi.we - wi.ws) / 2 as mid,
               -- sessions this close to a window still belong to it (capped so
               -- neighbouring occurrences never compete for the same session)
               least(interval '6 hours', (interval '24 hours' - (wi.we - wi.ws)) / 2) as margin
        from analytics.window_instances(p_from - interval '2 days', p_to + interval '2 days', p_tz) wi
    ), e as (
        select e.id, e.category_id, c.name, c.color_slot, e.started_at as s, coalesce(e.ended_at, now()) as f
        from entry e left join category c on c.id = e.category_id
        where e.started_at < p_to + interval '3 days' and coalesce(e.ended_at, now()) > p_from - interval '3 days'
    ), own as (    -- each session of a 'within' category goes to its nearest occurrence
        select distinct on (e.id, ai.window_id) ai.window_id, ai.ws as inst, e.s, e.f
        from e join ai on ai.category_id = e.category_id and ai.kind = 'within'
                      and e.s < ai.we + ai.margin and e.f > ai.ws - ai.margin
        order by e.id, ai.window_id, abs(extract(epoch from (e.s + (e.f - e.s) / 2) - ai.mid))
    ), m as (
        select i.window_id, i.kind, i.day, i.ws, i.we, i.margin,
               least(i.we, now()) as wn,
               coalesce((select sum(analytics.overlap_seconds(e.s, e.f, i.ws, least(i.we, now())))
                         from e where e.category_id = i.category_id), 0) as in_s,
               coalesce((select sum(analytics.overlap_seconds(e.s, e.f, i.ws, least(i.we, now()))) from e), 0) as tracked_s,
               coalesce(a.assigned_s, 0) as assigned_s, coalesce(a.assigned_in_s, 0) as assigned_in_s,
               a.actual_start, a.actual_end,
               case when i.kind = 'within' then coalesce(x.total, 0) else 0 end as intr_s,
               case when i.kind = 'within' then coalesce(x.list, '[]') else '[]' end as intrusions,
               (select coalesce(json_agg(json_build_object(
                           'start', greatest(e.s, i.ws - i.margin), 'end', least(e.f, i.we + i.margin),
                           'category_id', e.category_id, 'name', e.name, 'color_slot', e.color_slot,
                           'own', coalesce(e.category_id = i.category_id, false)) order by e.s), '[]')
                from e where e.s < i.we + i.margin and e.f > i.ws - i.margin) as spans,
               exists (select 1 from e where e.s < i.we + i.margin and e.f > i.ws - i.margin) as has_data
        from ai i
        left join lateral (
            select sum(extract(epoch from o.f - o.s)) as assigned_s,
                   sum(analytics.overlap_seconds(o.s, o.f, i.ws, i.we)) as assigned_in_s,
                   min(o.s) as actual_start, max(o.f) as actual_end
            from own o where o.window_id = i.window_id and o.inst = i.ws
        ) a on true
        left join lateral (
            select sum(t.sec) as total,
                   json_agg(json_build_object('category_id', t.category_id, 'name', t.name,
                                              'color_slot', t.color_slot, 'seconds', t.sec) order by t.sec desc) as list
            from (select e.category_id, e.name, e.color_slot,
                         sum(analytics.overlap_seconds(e.s, e.f, i.ws, least(i.we, now()))) as sec
                  from e
                  where e.category_id is distinct from i.category_id and e.s < least(i.we, now()) and e.f > i.ws
                  group by 1, 2, 3) t
        ) x on true
        where i.ws < p_to and i.we > p_from and i.ws <= now()
    ), r as (
        select m.*,
               case
                   when not m.has_data then 'no_data'
                   when m.kind = 'avoid' then
                       case when m.in_s >= 300 then 'broken' when m.wn < m.we then 'in_progress' else 'kept' end
                   when m.wn < m.we then 'in_progress'
                   when m.assigned_s = 0 then 'missed'
                   when m.assigned_s - m.assigned_in_s <= 1800 and m.intr_s <= 1800 then 'kept'
                   else 'disrupted'
               end as status,
               extract(epoch from m.actual_start - m.ws) as start_drift,
               case when m.actual_end < now() - interval '1 minute' then extract(epoch from m.actual_end - m.we) end as end_drift
        from m
    )
    select coalesce(json_agg(json_build_object(
               'id', w.id, 'category_id', w.category_id, 'name', c.name, 'color_slot', c.color_slot,
               'kind', w.kind, 'start_time', to_char(w.start_time, 'HH24:MI'), 'end_time', to_char(w.end_time, 'HH24:MI'),
               'summary', (
                   select json_build_object(
                       'nights', count(*) filter (where status not in ('in_progress', 'no_data')),
                       'kept', count(*) filter (where status = 'kept'),
                       'disrupted', count(*) filter (where status = 'disrupted'),
                       'missed', count(*) filter (where status = 'missed'),
                       'broken', count(*) filter (where status = 'broken'),
                       'median_start_drift', percentile_cont(0.5) within group (order by start_drift)
                           filter (where status not in ('in_progress', 'no_data') and start_drift is not null),
                       'median_end_drift', percentile_cont(0.5) within group (order by end_drift)
                           filter (where status not in ('in_progress', 'no_data') and end_drift is not null),
                       'in_window_share', sum(assigned_in_s) filter (where status <> 'no_data') / nullif(sum(assigned_s) filter (where status <> 'no_data'), 0),
                       'avg_in_seconds', avg(in_s) filter (where status not in ('in_progress', 'no_data')),
                       'avg_intrusion_seconds', avg(intr_s) filter (where status not in ('in_progress', 'no_data')),
                       'avg_untracked_seconds', avg(extract(epoch from wn - ws) - tracked_s) filter (where status not in ('in_progress', 'no_data')))
                   from r where r.window_id = w.id),
               'instances', (
                   select coalesce(json_agg(json_build_object(
                              'day', r.day, 'start', r.ws, 'end', r.we, 'margin_seconds', extract(epoch from r.margin),
                              'status', r.status, 'in_seconds', r.in_s,
                              'assigned_seconds', r.assigned_s, 'off_seconds', r.assigned_s - r.assigned_in_s,
                              'actual_start', r.actual_start, 'actual_end', r.actual_end,
                              'start_drift', r.start_drift, 'end_drift', r.end_drift,
                              'intrusion_seconds', r.intr_s, 'intrusions', r.intrusions,
                              'untracked_seconds', greatest(0, extract(epoch from r.wn - r.ws) - r.tracked_s),
                              'spans', r.spans) order by r.ws desc), '[]')
                   from r where r.window_id = w.id)
           ) order by c.name, w.start_time), '[]')
    from time_window w join category c on c.id = w.category_id
    where not c.archived
$$;
alter function analytics.windows(timestamptz, timestamptz, text) set jit = off;
