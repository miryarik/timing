-- Postgres JIT made the analytics slow: these queries run in milliseconds, but
-- generate_series makes the planner overestimate their cost, so JIT kicked in
-- and spent ~2s compiling them. Turn JIT off for every analytics entry point
-- (the json-returning functions). Separate from 0002 because databases that
-- already applied 0002 must see it unchanged.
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
