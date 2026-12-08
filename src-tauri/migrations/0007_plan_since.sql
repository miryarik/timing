-- A plan only counts from when it existed. Without this, a plan built on Thursday was
-- judged against Monday to Wednesday too ("You followed 0% of your plan"), and the
-- advice read days before the plan as days the plan was ignored.
-- created_at is reset when a block is edited, since the edited block is a new promise.

alter table plan_block add column created_at timestamptz not null default now();

drop function analytics.plan_instances(timestamptz, timestamptz, text);

-- Plan block occurrences overlapping [p_from, p_to) that end after the block was
-- created; since = when the block started to count.
create function analytics.plan_instances(p_from timestamptz, p_to timestamptz, p_tz text)
returns table (block_id bigint, category_id bigint, day date, ps timestamptz, pe timestamptz, since timestamptz)
language sql stable as $$
    select b.id, b.category_id, d.day,
           (d.day + b.start_time) at time zone p_tz,
           ((d.day + (b.end_time <= b.start_time)::int) + b.end_time) at time zone p_tz,
           b.created_at
    from plan_block b
    cross join lateral (
        select g::date as day
        from generate_series((p_from at time zone p_tz)::date - 1, (p_to at time zone p_tz)::date, interval '1 day') g
    ) d
    where extract(isodow from d.day) = b.dow
      and (d.day + b.start_time) at time zone p_tz < p_to
      and ((d.day + (b.end_time <= b.start_time)::int) + b.end_time) at time zone p_tz > greatest(p_from, b.created_at)
$$;

-- Same as in 0006, except each occurrence counts only from the block's creation.
create or replace function analytics.plan_vs_actual(p_from timestamptz, p_to timestamptz, p_tz text)
returns json language sql stable as $$
    with lim as (select least(p_to, now()) as t),
    i as (
        select pi.*, c.name, c.color_slot,
               greatest(pi.ps, p_from, pi.since) as cs, least(pi.pe, p_to) as ce
        from analytics.plan_instances(p_from, p_to, p_tz) pi
        join category c on c.id = pi.category_id
        where not c.archived
    ), e as (
        select e.category_id, c.name, c.color_slot, e.started_at as s, coalesce(e.ended_at, now()) as f
        from entry e left join category c on c.id = e.category_id
        where e.started_at < p_to and coalesce(e.ended_at, now()) > p_from
    ), b as (
        select i.*, lim.t,
               extract(epoch from i.ce - i.cs) as length_s,
               greatest(0, extract(epoch from least(i.ce, lim.t) - i.cs)) as elapsed_s,
               coalesce((select sum(analytics.overlap_seconds(e.s, e.f, i.cs, least(i.ce, lim.t)))
                         from e where e.category_id = i.category_id), 0) as kept_s,
               coalesce((select sum(analytics.overlap_seconds(e.s, e.f, i.cs, least(i.ce, lim.t))) from e), 0) as tracked_s,
               (select coalesce(json_agg(json_build_object('category_id', t.category_id, 'name', t.name,
                                                           'color_slot', t.color_slot, 'seconds', t.sec) order by t.sec desc), '[]')
                from (select e.category_id, e.name, e.color_slot,
                             sum(analytics.overlap_seconds(e.s, e.f, i.cs, least(i.ce, lim.t))) as sec
                      from e
                      where e.category_id is distinct from i.category_id and e.s < least(i.ce, lim.t) and e.f > i.cs
                      group by 1, 2, 3) t
                where t.sec > 0) as replaced_by
        from i cross join lim
    ), bs as (
        select b.*,
               case
                   when b.cs >= b.t then 'upcoming'
                   when b.ce > b.t then 'in_progress'
                   when b.kept_s >= 0.8 * b.length_s then 'kept'
                   when b.kept_s >= 0.2 * b.length_s then 'partial'
                   when b.tracked_s > 0 then 'missed'
                   else 'untracked'
               end as status
        from b
    ), actual as (
        select e.category_id, sum(analytics.overlap_seconds(e.s, e.f, p_from, (select t from lim))) as sec
        from e group by 1
    ), cats as (
        select c.id, c.name, c.color_slot,
               coalesce((select sum(elapsed_s) from bs where bs.category_id = c.id), 0) as planned_s,
               coalesce((select sum(length_s) from bs where bs.category_id = c.id), 0) as planned_total_s,
               coalesce((select sum(kept_s) from bs where bs.category_id = c.id), 0) as kept_s,
               coalesce((select a.sec from actual a where a.category_id = c.id), 0) as actual_s
        from category c where not c.archived
    )
    select json_build_object(
        'kept_share', (select sum(kept_s) / nullif(sum(elapsed_s), 0) from bs),
        'by_category', (
            select coalesce(json_agg(json_build_object(
                       'category_id', id, 'name', name, 'color_slot', color_slot,
                       'planned_seconds', planned_s, 'planned_total_seconds', planned_total_s,
                       'kept_seconds', kept_s, 'actual_seconds', actual_s)
                   order by planned_total_s desc, actual_s desc), '[]')
            from cats where planned_total_s > 0 or actual_s > 0),
        'blocks', (
            select coalesce(json_agg(json_build_object(
                       'block_id', block_id, 'category_id', category_id, 'name', name, 'color_slot', color_slot,
                       'day', day, 'start', ps, 'end', pe, 'status', status,
                       'length_seconds', length_s, 'elapsed_seconds', elapsed_s, 'kept_seconds', kept_s,
                       'untracked_seconds', greatest(0, elapsed_s - tracked_s), 'replaced_by', replaced_by)
                   order by ps), '[]')
            from bs))
$$;

alter function analytics.plan_vs_actual(timestamptz, timestamptz, text) set jit = off;
