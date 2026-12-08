-- Sleep regularity ------------------------------------------------------------------
-- For each activity with a "should happen" set time (in practice: sleep), over the last
-- p_days completed local days:
--
-- Sleep Regularity Index (Phillips et al., 2017): sample the day every 15 minutes and
-- ask "is the activity going on now, and was it going on exactly 24 hours ago?". SRI is
-- 200 * P(same state) - 100: 100 = the same hours every day, 0 = no relation between one
-- day and the next. Only pairs where both days were tracked count, so a day with
-- nothing logged doesn't read as "awake all day".
--
-- Social jetlag (Wittmann et al., 2006): how far the midpoint of the night moves on free
-- nights (Friday and Saturday) compared with nights before a working day. A "night" is
-- the activity's sessions grouped by the date 12 hours before they start, so 02:00 on
-- Sunday belongs to Saturday night. Midpoints are minutes after noon of that date, so
-- they never wrap around midnight.

create function analytics.sleep_regularity(p_tz text, p_days int default 28)
returns json language sql stable as $$
    with r as (
        select (now() at time zone p_tz)::date as today,
               (now() at time zone p_tz)::date - p_days as first
    ), cats as (
        select distinct c.id, c.name, c.color_slot
        from time_window w join category c on c.id = w.category_id
        where w.kind = 'within' and not c.archived
    ), tracked as (
        -- local days with anything logged
        select d::date as day
        from r, generate_series(r.first, r.today - 1, interval '1 day') d
        where exists (select 1 from entry e
                      where e.started_at < ((d::date + 1)::timestamp at time zone p_tz)
                        and coalesce(e.ended_at, now()) > (d::date::timestamp at time zone p_tz))
    ), epochs as (
        -- 15-minute samples (at their midpoint) whose day and next day were both tracked
        select c.id as category_id, t
        from cats c, r,
             generate_series(r.first::timestamp, (r.today - 1)::timestamp - interval '15 minutes', interval '15 minutes') t
        where t::date in (select day from tracked) and (t + interval '1 day')::date in (select day from tracked)
    ), states as (
        select ep.category_id, ep.t,
               exists (select 1 from entry e
                       where e.category_id = ep.category_id
                         and e.started_at <= ((ep.t + interval '7.5 minutes') at time zone p_tz)
                         and coalesce(e.ended_at, now()) > ((ep.t + interval '7.5 minutes') at time zone p_tz)) as a,
               exists (select 1 from entry e
                       where e.category_id = ep.category_id
                         and e.started_at <= ((ep.t + interval '1 day 7.5 minutes') at time zone p_tz)
                         and coalesce(e.ended_at, now()) > ((ep.t + interval '1 day 7.5 minutes') at time zone p_tz)) as b
        from epochs ep
    ), sri as (
        select category_id, 200.0 * avg((a = b)::int) - 100 as sri, count(*) / 96.0 as day_pairs,
               bool_or(a or b) as any_activity
        from states group by 1
    ), nights as (
        select e.category_id, ((e.started_at at time zone p_tz) - interval '12 hours')::date as night,
               min(e.started_at) as s, max(e.ended_at) as f, sum(extract(epoch from e.ended_at - e.started_at)) as secs
        from entry e join cats c on c.id = e.category_id, r
        where e.ended_at is not null
          and ((e.started_at at time zone p_tz) - interval '12 hours')::date between r.first and r.today - 2
        group by 1, 2
    ), nm as (
        select n.*,
               extract(epoch from ((n.s + (n.f - n.s) / 2) at time zone p_tz) - (n.night + time '12:00')) / 60 as mid,
               extract(isodow from n.night) in (5, 6) as free
        from nights n
    ), per as (
        select category_id,
               percentile_cont(0.5) within group (order by mid) filter (where not free) as mid_work,
               percentile_cont(0.5) within group (order by mid) filter (where free) as mid_free,
               count(*) filter (where not free) as n_work,
               count(*) filter (where free) as n_free,
               percentile_cont(0.5) within group (order by secs) as median_seconds,
               json_agg(json_build_object('night', night, 'mid', round(mid), 'seconds', secs, 'free', free) order by night) as nights
        from nm group by 1
    )
    select coalesce(json_agg(json_build_object(
               'category_id', c.id, 'name', c.name, 'color_slot', c.color_slot,
               'sri', case when s.any_activity then round(s.sri, 1) end, 'day_pairs', coalesce(round(s.day_pairs), 0),
               'mid_work', p.mid_work, 'mid_free', p.mid_free, 'n_work', coalesce(p.n_work, 0), 'n_free', coalesce(p.n_free, 0),
               'social_jetlag_minutes', p.mid_free - p.mid_work,
               'median_seconds', p.median_seconds, 'nights', coalesce(p.nights, '[]'))), '[]')
    from cats c left join sri s on s.category_id = c.id left join per p on p.category_id = c.id
$$;

alter function analytics.sleep_regularity(text, int) set jit = off;
