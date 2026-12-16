-- Dec 14 handoff, part 4: availability and time off. People set the hours they can usually work, change single days and ask for time off.
--  * Own switch: settings.features.availability (off / admins / on). It also needs Shifts (and so the Time Clock) on.
--  * Approved time off blocks assigning, offering and picking up a shift. Being marked unavailable only warns the office: they may know better.
--  * Someone who never filled in their hours counts as "not set", never as unavailable.
--  * The office side needs edit access to Schedule. Nobody answers their own request. Nobody reaches the tables directly.

create or replace function public.set_feature(p_key text, p_state text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare old text := private.feature_state(p_key); v jsonb;
begin
  if not private.is_admin() then raise exception 'Only an admin can turn features on or off.'; end if;
  if p_key is null or p_key not in ('time_clock', 'shifts', 'availability') then raise exception 'Unknown feature.'; end if;
  if p_state is null or p_state not in ('off', 'admins', 'on') then raise exception 'Choose Off, Admins only or On.'; end if;
  if p_key = 'shifts' and p_state <> 'off' and private.feature_state('time_clock') = 'off' then raise exception 'Turn on the Time Clock first. Shifts are part of that page.'; end if;
  if p_key = 'availability' and p_state <> 'off' and private.shift_state() = 'off' then raise exception 'Turn on Shifts first. Availability works together with it.'; end if;
  insert into public.settings (key, value) values ('features', jsonb_build_object(p_key, p_state))
    on conflict (key) do update set value = public.settings.value || excluded.value, updated_at = now() returning value into v;
  if old <> p_state then
    insert into public.activity_log (user_email, action, field, old_value, new_value) values (private.actor(), 'Feature switch changed', p_key, old, p_state);
  end if;
  return v;
end $$;

-- ---------------------------------------------------------------- tables
create table if not exists public.avail_weeks (          -- usual week: 7 rows of {on, from, to}, Monday first
  email text primary key, week jsonb not null, updated_at timestamptz not null default now()
);
create table if not exists public.avail_days (           -- single days that differ from the usual week
  email text not null, day date not null, is_on boolean not null, from_t time, to_t time, updated_at timestamptz not null default now(),
  primary key (email, day), check (not is_on or (from_t is not null and to_t is not null and to_t > from_t))
);
create table if not exists public.time_off (
  id bigint generated always as identity primary key,
  email text not null, name text not null,
  start_day date not null, end_day date not null check (end_day >= start_day),
  reason text,
  status text not null default 'requested' check (status in ('requested', 'approved', 'declined', 'cancelled')),
  created_at timestamptz not null default now(),
  decided_by text, decided_at timestamptz, decision_note text
);
create index if not exists time_off_email on public.time_off (email, start_day);
do $$ declare t text; begin
  foreach t in array array['avail_weeks', 'avail_days', 'time_off'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from anon, authenticated', t);
  end loop;
end $$;

-- ---------------------------------------------------------------- helpers
create or replace function private.avail_state() returns text
language sql stable security definer set search_path = '' as $$
  select case when 'off' in (private.feature_state('availability'), private.shift_state()) then 'off'
    when 'admins' in (private.feature_state('availability'), private.shift_state()) then 'admins' else 'on' end
$$;
create or replace function private.avail_guard(p_office boolean default false) returns text
language plpgsql stable security definer set search_path = '' as $$
begin
  if not private.is_staff() then raise exception 'Please sign in again.'; end if;
  if private.avail_state() = 'off' or (private.avail_state() = 'admins' and not private.is_admin()) then raise exception 'Availability isn''t turned on yet.'; end if;
  if p_office and private.perm('schedule') < 2 then raise exception 'You need edit access to the Schedule for this. Ask an admin.'; end if;
  return private.current_email();
end $$;
create or replace function private.avail_today() returns date language sql stable set search_path = '' as $$ select (now() at time zone 'America/Los_Angeles')::date $$;
-- One person on one day: null = not set, else {on, from, to, day_only}
create or replace function private.avail_on(p_email text, p_day date) returns jsonb
language sql stable security definer set search_path = '' as $$
  select coalesce(
    (select jsonb_build_object('on', d.is_on, 'from', to_char(d.from_t, 'HH24:MI'), 'to', to_char(d.to_t, 'HH24:MI'), 'day_only', true) from public.avail_days d where d.email = p_email and d.day = p_day),
    (select w.week -> (extract(isodow from p_day)::int - 1) from public.avail_weeks w where w.email = p_email))
$$;
create or replace function private.avail_away(p_email text, p_from date, p_to date) returns boolean
language sql stable security definer set search_path = '' as $$
  select private.avail_state() <> 'off' and exists (select 1 from public.time_off o where o.email = p_email and o.status = 'approved' and o.start_day <= p_to and o.end_day >= p_from)
$$;
-- Why a time doesn't suit someone, in words, or null. Only a warning.
create or replace function private.avail_soft(p_email text, p_day date, p_start time, p_end time) returns text
language plpgsql stable security definer set search_path = '' as $$
declare a jsonb;
begin
  if private.avail_state() = 'off' then return null; end if;
  a := private.avail_on(p_email, p_day);
  if a is null then return null; end if;
  if not (a ->> 'on')::boolean then return 'marked unavailable that day'; end if;
  if p_start is not null and (p_start < (a ->> 'from')::time or coalesce(p_end, p_start) > (a ->> 'to')::time or p_end <= p_start) then
    return 'available only ' || to_char((a ->> 'from')::time, 'FMHH12:MI AM') || ' – ' || to_char((a ->> 'to')::time, 'FMHH12:MI AM');
  end if;
  return null;
end $$;
-- Every shift rule already asks this: approved time off now counts like another shift at that time.
create or replace function private.shift_clash(p_email text, v public.schedule_events) returns text
language sql stable security definer set search_path = '' as $$
  select coalesce((select x.title from private.time_shifts(p_email, v.day - 1, v.day + 1) x, private.shift_item(v) i
      where x.id <> v.id and x.kind <> 'event' and x.starts < (i ->> 'ends')::timestamptz and x.ends > (i ->> 'starts')::timestamptz limit 1),
    case when private.avail_away(p_email, v.day, v.day + case when v.end_time <= v.start_time then 1 else 0 end) then 'approved time off' end)
$$;
create or replace function private.avail_tell_office(p_kind text, p_who text, p_ranges jsonb, p_note text) returns void
language sql security definer set search_path = '' as $$
  select private.shift_tell(private.shift_cfg() ->> 'office_email', 'office_' || p_kind, jsonb_build_object('who', p_who, 'ranges', p_ranges, 'note', nullif(trim(p_note), '')))
$$;
create or replace function private.avail_shifts(p_email text, p_from date, p_to date) returns jsonb
language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_build_object('id', x.id, 'title', x.title, 'starts', x.starts, 'ends', x.ends, 'place', x.place_name, 'day', x.day) order by x.starts), '[]'::jsonb)
    from private.time_shifts(p_email, p_from, p_to) x where x.kind <> 'event'
$$;

-- ---------------------------------------------------------------- my availability
create or replace function public.avail_me(p_from date, p_to date) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare me text := private.avail_guard();
begin
  if p_from is null or p_to is null or p_to < p_from or p_to - p_from > 62 then raise exception 'Choose a shorter period.'; end if;
  return jsonb_build_object('today', private.avail_today(),
    'week', (select week from public.avail_weeks where email = me),
    'days', coalesce((select jsonb_object_agg(d.day, jsonb_build_object('on', d.is_on, 'from', to_char(d.from_t, 'HH24:MI'), 'to', to_char(d.to_t, 'HH24:MI'))) from public.avail_days d where d.email = me and d.day between p_from and p_to), '{}'::jsonb),
    'shifts', private.avail_shifts(me, p_from, p_to),
    'off', coalesce((select jsonb_agg(jsonb_build_object('id', o.id, 'start', o.start_day, 'end', o.end_day, 'reason', o.reason, 'status', o.status, 'note', o.decision_note) order by o.start_day desc, o.id desc)
      from public.time_off o where o.email = me and o.end_day >= least(p_from, private.avail_today() - 180)), '[]'::jsonb));
end $$;
create or replace function public.avail_week_save(p_week jsonb) returns void
language plpgsql security definer set search_path = '' as $$
declare me text := private.avail_guard(); x jsonb; o jsonb := '[]'::jsonb; f time; t time;
begin
  if jsonb_typeof(p_week) is distinct from 'array' or jsonb_array_length(p_week) <> 7 then raise exception 'Fill in all seven days.'; end if;
  for x in select * from jsonb_array_elements(p_week) loop
    if coalesce((x ->> 'on')::boolean, false) then
      begin f := (x ->> 'from')::time; t := (x ->> 'to')::time; exception when others then raise exception 'Enter a start and end time for each day you can work.'; end;
      if f is null or t is null then raise exception 'Enter a start and end time for each day you can work.'; end if;
      if t <= f then raise exception 'The end time has to be after the start time.'; end if;
      o := o || jsonb_build_object('on', true, 'from', to_char(f, 'HH24:MI'), 'to', to_char(t, 'HH24:MI'));
    else o := o || jsonb_build_object('on', false); end if;
  end loop;
  insert into public.avail_weeks (email, week) values (me, o) on conflict (email) do update set week = excluded.week, updated_at = now();
end $$;
create or replace function public.avail_days_save(p_days date[], p_mode text, p_from text, p_to text) returns integer
language plpgsql security definer set search_path = '' as $$
declare me text := private.avail_guard(); t0 date := private.avail_today(); f time; t time; n int;
begin
  if coalesce(cardinality(p_days), 0) not between 1 and 92 then raise exception 'Choose between 1 and 92 days.'; end if;
  if p_mode is null or p_mode not in ('on', 'off', 'reset') then raise exception 'Choose Available, Unavailable or Usual hours.'; end if;
  if exists (select 1 from unnest(p_days) d where d is null or d < t0) then raise exception 'You can only change today and later.'; end if;
  if exists (select 1 from unnest(p_days) d where d > t0 + 366) then raise exception 'You can go up to a year ahead.'; end if;
  if p_mode = 'reset' then delete from public.avail_days where email = me and day = any (p_days); return cardinality(p_days); end if;
  if p_mode = 'on' then
    begin f := nullif(p_from, '')::time; t := nullif(p_to, '')::time; exception when others then f := null; end;
    if f is null or t is null then raise exception 'Enter a start and end time.'; end if;
    if t <= f then raise exception 'The end time has to be after the start time.'; end if;
  end if;
  insert into public.avail_days (email, day, is_on, from_t, to_t) select distinct me, d, p_mode = 'on', f, t from unnest(p_days) d
    on conflict (email, day) do update set is_on = excluded.is_on, from_t = excluded.from_t, to_t = excluded.to_t, updated_at = now();
  get diagnostics n = row_count; return n;
end $$;

-- Days next to each other become one request.
create or replace function public.avail_off_request(p_days date[], p_reason text) returns integer
language plpgsql security definer set search_path = '' as $$
declare me text := private.avail_guard(); nm text := private.shift_full(me); r jsonb; w text := nullif(left(trim(p_reason), 500), ''); bad record;
begin
  if coalesce(cardinality(p_days), 0) not between 1 and 92 then raise exception 'Choose between 1 and 92 days.'; end if;
  if exists (select 1 from unnest(p_days) d where d is null or d < private.avail_today()) then raise exception 'Time off can only start today or later.'; end if;
  if exists (select 1 from unnest(p_days) d where d > private.avail_today() + 366) then raise exception 'You can go up to a year ahead.'; end if;
  perform pg_advisory_xact_lock(hashtext('time_off:' || me));
  select o.* into bad from public.time_off o where o.email = me and o.status in ('requested', 'approved') and exists (select 1 from unnest(p_days) d where d between o.start_day and o.end_day) limit 1;
  if bad.id is not null then raise exception 'You already asked for time off on %.', to_char(greatest(bad.start_day, (select min(d) from unnest(p_days) d where d between bad.start_day and bad.end_day)), 'FMMon FMDD'); end if;
  with d as (select distinct x d from unnest(p_days) x), g as (select d, d - (row_number() over (order by d))::int k from d), s as (select min(d) a, max(d) b from g group by k),
    i as (insert into public.time_off (email, name, start_day, end_day, reason) select me, nm, a, b, w from s order by a returning start_day, end_day)
  select jsonb_agg(jsonb_build_object('start', start_day, 'end', end_day) order by start_day) into r from i;
  perform private.avail_tell_office('timeoff', nm, r, w);
  insert into public.activity_log (user_email, action, student_name, details) values (me, 'Time off requested', nm, (select string_agg(to_char((x ->> 'start')::date, 'Mon DD') || ' to ' || to_char((x ->> 'end')::date, 'Mon DD, YYYY'), '; ') from jsonb_array_elements(r) x));
  return jsonb_array_length(r);
end $$;
create or replace function public.avail_off_cancel(p_id bigint) returns void
language plpgsql security definer set search_path = '' as $$
declare me text := private.avail_guard(); o public.time_off;
begin
  select * into o from public.time_off where id = p_id and email = me for update;
  if o.id is null or o.status not in ('requested', 'approved') then raise exception 'That request can''t be cancelled any more.'; end if;
  if o.end_day < private.avail_today() then raise exception 'That time off is already over.'; end if;
  update public.time_off set status = 'cancelled' where id = o.id;
  if o.status = 'approved' then perform private.avail_tell_office('timeoff_back', o.name, jsonb_build_array(jsonb_build_object('start', o.start_day, 'end', o.end_day)), null); end if;
  insert into public.activity_log (user_email, action, student_name, details) values (me, 'Time off cancelled', o.name, to_char(o.start_day, 'Mon DD') || ' to ' || to_char(o.end_day, 'Mon DD, YYYY'));
end $$;

-- ---------------------------------------------------------------- the office (edit access to Schedule)
create or replace function public.avail_board(p_from date) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare me text := private.avail_guard(true); t0 date := private.avail_today(); a date := coalesce(p_from, t0);
begin
  return jsonb_build_object('from', a, 'me', me,
    'off', coalesce((select jsonb_agg(to_jsonb(o) || jsonb_build_object('by', private.shift_full(o.decided_by), 'shifts', case when o.status in ('requested', 'approved') and o.end_day >= t0 then private.avail_shifts(o.email, greatest(o.start_day, t0), o.end_day) else '[]'::jsonb end) order by o.start_day, o.id)
      from public.time_off o where o.status = 'requested' or o.end_day >= t0 - 90), '[]'::jsonb),
    'people', coalesce((select jsonb_agg(jsonb_build_object('email', s.email, 'name', private.shift_full(s.email), 'role', s.role, 'set', exists (select 1 from public.avail_weeks w where w.email = s.email),
        'days', (select jsonb_agg(jsonb_build_object('a', private.avail_on(s.email, g.d), 'shifts', (select count(*) from private.time_shifts(s.email, g.d, g.d) x where x.kind <> 'event'),
            'off', (select case when bool_or(o.status = 'approved') then 'approved' else 'requested' end from public.time_off o where o.email = s.email and o.status in ('approved', 'requested') and g.d between o.start_day and o.end_day having count(*) > 0)) order by g.d)
          from (select a + n d from generate_series(0, 13) n) g)) order by (s.role <> 'instructor'), lower(private.shift_full(s.email)))
      from public.staff s where s.active and (s.role = 'instructor' or exists (select 1 from public.avail_weeks w where w.email = s.email) or exists (select 1 from public.avail_days d where d.email = s.email and d.day >= t0) or exists (select 1 from public.time_off o where o.email = s.email and o.end_day >= t0 and o.status in ('approved', 'requested')))), '[]'::jsonb));
end $$;
create or replace function public.avail_off_decide(p_id bigint, p_approve boolean, p_note text) returns void
language plpgsql security definer set search_path = '' as $$
declare me text := private.avail_guard(true); o public.time_off; n text := nullif(left(trim(p_note), 500), '');
begin
  select * into o from public.time_off where id = p_id for update;
  if o.id is null or not (o.status = 'requested' or (o.status = 'approved' and not coalesce(p_approve, false))) then raise exception 'That request was already answered or cancelled. Refresh the page.'; end if;
  if o.email = me then raise exception 'Someone else has to answer your own request.'; end if;
  if p_approve is null then raise exception 'Choose Approve or Decline.'; end if;
  if not p_approve and n is null then raise exception 'Give a reason, so they know why.'; end if;
  if o.status = 'approved' and o.end_day < private.avail_today() then raise exception 'That time off is already over.'; end if;
  update public.time_off set status = case when p_approve then 'approved' else 'declined' end, decided_by = me, decided_at = now(), decision_note = n where id = o.id;
  perform private.shift_tell(o.email, case when p_approve then 'timeoff_yes' else 'timeoff_no' end, jsonb_build_object('ranges', jsonb_build_array(jsonb_build_object('start', o.start_day, 'end', o.end_day)), 'note', n));
  insert into public.activity_log (user_email, action, student_name, details) values (me, case when p_approve then 'Time off approved' else 'Time off declined' end, o.name, to_char(o.start_day, 'Mon DD') || ' to ' || to_char(o.end_day, 'Mon DD, YYYY'));
end $$;
-- Who suits one shift: "no" can't take it (another shift or approved time off), "soft" is only a warning. Works with Availability off too.
create or replace function public.shift_fit(p_event bigint) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare v public.schedule_events;
begin
  perform private.shift_guard(true);
  select * into v from public.schedule_events where id = p_event;
  if v.id is null or v.start_time is null or v.end_time is null then return '{}'::jsonb; end if;
  return coalesce((select jsonb_object_agg(s.email, jsonb_build_object('no', private.shift_clash(s.email, v), 'soft', private.avail_soft(s.email, v.day, v.start_time, v.end_time))) from public.staff s where s.active), '{}'::jsonb);
end $$;
-- A hint while someone is typing a Schedule entry. Never blocks saving it.
create or replace function public.avail_check(p_names text, p_days date[], p_start time, p_end time) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  perform private.avail_guard(true);
  if coalesce(cardinality(p_days), 0) not between 1 and 200 then return '[]'::jsonb; end if;
  return coalesce((select jsonb_agg(jsonb_build_object('name', x.nm, 'day', x.d, 'why', x.why) order by x.d, x.nm) from (
    select n nm, d, case when private.avail_away(s.email, d, d) then 'approved time off' else private.avail_soft(s.email, d, p_start, p_end) end why
      from unnest(private.shift_split(p_names)) n join public.staff s on s.active and lower(private.shift_name(s.email)) = lower(n) cross join unnest(p_days) d) x where x.why is not null), '[]'::jsonb);
end $$;

-- Offers to everyone: people marked unavailable still see the shift, but don't get a message about it.
create or replace function public.shift_offer(p_event bigint, p_emails text[], p_hours numeric, p_note text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare me text := private.shift_guard(true); v public.schedule_events := private.shift_live(p_event, true); al boolean := p_emails is null; l text[]; busy text[]; quiet text[]; o bigint; ex timestamptz; st timestamptz := (private.shift_item(v) ->> 'starts')::timestamptz; e text;
begin
  if st <= now() then raise exception 'That shift already started.'; end if;
  if p_hours is null or p_hours not between 1 and 336 then raise exception 'Choose how long the offer stays open.'; end if;
  ex := least(now() + make_interval(mins => (p_hours * 60)::int), st);
  with c as (select s.email, private.shift_clash(s.email, v) is not null as b, al and private.avail_soft(s.email, v.day, v.start_time, v.end_time) is not null as q
    from public.staff s where s.active and not private.shift_has(s.email, v) and private.shift_name(s.email) is not null and (case when al then s.role = 'instructor' else s.email = any (p_emails) end))
  select coalesce(array_agg(email) filter (where not b), '{}'), coalesce(array_agg(private.shift_full(email)) filter (where b), '{}'), coalesce(array_agg(email) filter (where q and not b), '{}') into l, busy, quiet from c;
  if cardinality(l) = 0 then raise exception '%', case when cardinality(busy) > 0 then 'They already have another shift or time off at that time: ' || array_to_string(busy, ', ') || '.' when al then 'No instructor has a strmera account yet. Add them on Staff & permissions first.' else 'Choose at least one person.' end; end if;
  update public.shift_offers set status = 'closed' where event_id = p_event and status = 'open';      -- a new offer replaces the old one
  insert into public.shift_offers (event_id, to_all, emails, note, expires_at, created_by) values (p_event, al, case when al then '{}'::text[] else l end, nullif(left(trim(p_note), 300), ''), ex, me) returning id into o;
  foreach e in array l loop
    if not e = any (quiet) then perform private.shift_tell(e, 'offer', jsonb_build_object('shifts', jsonb_build_array(private.shift_item(v)), 'expires_at', ex, 'note', nullif(left(trim(p_note), 300), ''))); end if;
  end loop;
  insert into public.activity_log (user_email, action, student_name, details) values (me, 'Shift offered', v.title || ' on ' || to_char(v.day, 'Mon DD, YYYY'), case when al then 'All instructors' else cardinality(l) || ' chosen' end);
  return jsonb_build_object('offered', cardinality(l), 'busy', to_jsonb(busy), 'quiet', (select coalesce(jsonb_agg(private.shift_full(q)), '[]'::jsonb) from unnest(quiet) q));
end $$;

do $$ declare f record; begin
  for f in select p.oid::regprocedure::text sig, n.nspname sch from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname in ('public', 'private') and (p.proname like 'avail\_%' or p.proname in ('shift_fit', 'shift_offer', 'shift_clash')) loop
    execute format('revoke all on function %s from public, anon, authenticated', f.sig);
    if f.sch = 'public' then execute format('grant execute on function %s to authenticated', f.sig); end if;
  end loop;
end $$;
