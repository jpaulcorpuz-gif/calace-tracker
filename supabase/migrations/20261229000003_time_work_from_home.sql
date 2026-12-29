-- Time Clock: "Work from home" is saved in the time log, and My time can show a place's address and circle on a map.
-- p_home has a default, so pages that were open before this still clock in.
do $m$
declare d text := pg_get_functiondef('public.time_clock_in(bigint,bigint,double precision,double precision,double precision)'::regprocedure); n text; m text;
begin
  n := replace(d, 'p_acc double precision)', 'p_acc double precision, p_home boolean DEFAULT false)');
  n := replace(n, 'if pid is not null then' || chr(10) || '    select * into pl', 'if coalesce(p_home, false) and pid is not null then raise exception ''Choose a place or Work from home, not both.''; end if;' || chr(10) || '  if pid is not null then' || chr(10) || '    select * into pl');
  n := replace(n, 'coalesce(pl.name, v_site), now()', 'case when coalesce(p_home, false) then ''Work from home'' else coalesce(pl.name, v_site) end, now()');
  if n not like '%p_home boolean DEFAULT false)%' or n not like '%not both.%' or n not like '%then ''Work from home'' else%' then raise exception 'time_clock_in has changed: update this migration'; end if;
  drop function public.time_clock_in(bigint, bigint, double precision, double precision, double precision);
  execute n;
  m := pg_get_functiondef('public.time_me(date,date)'::regprocedure);
  if position('''radius_ft'', p.radius_ft' in m) = 0 then
    n := replace(m, '''checked'', p.lat is not null)', '''checked'', p.lat is not null, ''address'', p.address, ''lat'', p.lat, ''lng'', p.lng, ''radius_ft'', p.radius_ft)');
    if n = m then raise exception 'time_me has changed: update this migration'; end if;
    execute n;
  end if;
end $m$;
revoke all on function public.time_clock_in(bigint, bigint, double precision, double precision, double precision, boolean) from public, anon;
grant execute on function public.time_clock_in(bigint, bigint, double precision, double precision, double precision, boolean) to authenticated, service_role;
notify pgrst, 'reload schema';
