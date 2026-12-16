-- Dec 14 handoff, parts 1 and 2: on/off switches for new features, and the staff and instructor time clock.
--  * settings.features = { time_clock: 'off' | 'admins' | 'on' }. Missing means off. Every function below checks it, so a direct call is
--    refused too. New features stay off until CAL ACE confirms CDPH approval.
--  * The time tables have no client access at all: people reach them only through the functions here. Times are the server's own.
--  * Location: the device's position is compared with the place and only the distance is kept, never the coordinates.
--  * Student attendance, check-in and Zoom are not touched.

-- ---------------------------------------------------------------- on/off switches
create or replace function private.feature_state(p_key text) returns text
language sql stable security definer set search_path = '' as $$
  select coalesce((select value ->> p_key from public.settings where key = 'features'), 'off')
$$;
create or replace function private.feature_on(p_key text) returns boolean
language sql stable security definer set search_path = '' as $$
  select case private.feature_state(p_key) when 'on' then private.is_staff() when 'admins' then private.is_admin() else false end
$$;
create or replace function public.set_feature(p_key text, p_state text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare old text := private.feature_state(p_key); v jsonb;
begin
  if not private.is_admin() then raise exception 'Only an admin can turn features on or off.'; end if;
  if p_key is null or p_key not in ('time_clock') then raise exception 'Unknown feature.'; end if;
  if p_state is null or p_state not in ('off', 'admins', 'on') then raise exception 'Choose Off, Admins only or On.'; end if;
  insert into public.settings (key, value) values ('features', jsonb_build_object(p_key, p_state))
    on conflict (key) do update set value = public.settings.value || excluded.value, updated_at = now() returning value into v;
  if old <> p_state then
    insert into public.activity_log (user_email, action, field, old_value, new_value) values (private.actor(), 'Feature switch changed', p_key, old, p_state);
  end if;
  return v;
end $$;

-- ---------------------------------------------------------------- tables
create table if not exists public.time_people (          -- which name on the Schedule belongs to a staff sign-in
  email text primary key,
  schedule_name text,
  clock_on boolean not null default true,
  updated_at timestamptz not null default now()
);
create table if not exists public.time_places (          -- where people may clock in; kept apart from clinical sites, which students see
  id bigint generated always as identity primary key,
  name text not null check (length(trim(name)) between 1 and 80),
  address text,
  site_id bigint unique references public.sites (id) on delete set null,
  lat double precision check (lat between -90 and 90),
  lng double precision check (lng between -180 and 180),
  radius_ft integer not null default 500 check (radius_ft between 100 and 5280),
  active boolean not null default true,
  created_at timestamptz not null default now(),
  check ((lat is null) = (lng is null))
);
create table if not exists public.time_entries (
  id bigint generated always as identity primary key,
  email text not null,
  name text not null,
  event_id bigint references public.schedule_events (id) on delete set null,
  shift_label text, shift_start timestamptz, shift_end timestamptz,
  place_id bigint references public.time_places (id) on delete set null,
  place_name text,
  clock_in timestamptz not null,
  clock_out timestamptz,
  in_check text not null default 'none' check (in_check in ('inside', 'outside', 'unknown', 'none')),
  out_check text check (out_check in ('inside', 'outside', 'unknown', 'none')),
  in_distance_ft integer, out_distance_ft integer,
  out_by text check (out_by in ('self', 'auto', 'admin')),
  unpaid_override_min integer check (unpaid_override_min >= 0),
  note text,
  source text not null default 'clock' check (source in ('clock', 'manual')),
  edited boolean not null default false,
  voided_at timestamptz, voided_by text,
  created_at timestamptz not null default now(),
  check (clock_out is null or clock_out >= clock_in)
);
create unique index if not exists time_entries_one_open on public.time_entries (email) where clock_out is null and voided_at is null;
create index if not exists time_entries_in on public.time_entries (clock_in);
create index if not exists time_entries_email on public.time_entries (email, clock_in);
create index if not exists time_entries_event on public.time_entries (event_id);
create index if not exists time_entries_place on public.time_entries (place_id);
create table if not exists public.time_breaks (
  id bigint generated always as identity primary key,
  entry_id bigint not null references public.time_entries (id) on delete cascade,
  paid boolean not null default false,
  started_at timestamptz not null default now(),
  ended_at timestamptz,
  check (ended_at is null or ended_at >= started_at)
);
create index if not exists time_breaks_entry on public.time_breaks (entry_id);
create unique index if not exists time_breaks_one_open on public.time_breaks (entry_id) where ended_at is null;
create table if not exists public.time_changes (         -- requests to fix a time, and every change the office makes, with old and new values
  id bigint generated always as identity primary key,
  entry_id bigint references public.time_entries (id) on delete set null,
  email text not null, name text not null,
  old_in timestamptz, old_out timestamptz, old_unpaid integer,
  new_in timestamptz, new_out timestamptz, new_unpaid integer,
  kind text not null default 'request' check (kind in ('request', 'admin', 'void')),
  reason text not null,
  status text not null default 'pending' check (status in ('pending', 'approved', 'declined', 'cancelled')),
  requested_by text not null,
  decided_by text, decided_at timestamptz, decision_note text,
  created_at timestamptz not null default now()
);
create index if not exists time_changes_entry on public.time_changes (entry_id);
create index if not exists time_changes_email on public.time_changes (email, created_at);
create unique index if not exists time_changes_one_pending on public.time_changes (entry_id) where status = 'pending' and entry_id is not null;
do $$ declare t text; begin
  foreach t in array array['time_people', 'time_places', 'time_entries', 'time_breaks', 'time_changes'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from anon, authenticated', t);
  end loop;
end $$;

-- ---------------------------------------------------------------- helpers
create or replace function private.time_guard(p_level int default 0) returns text
language plpgsql stable security definer set search_path = '' as $$
begin
  if not private.is_staff() then raise exception 'Please sign in again.'; end if;
  if not private.feature_on('time_clock') then raise exception 'The time clock isn''t turned on yet.'; end if;
  if p_level > 0 and private.perm('timepay') < p_level then raise exception 'You don''t have access to everyone''s hours. Ask an admin.'; end if;
  return private.current_email();
end $$;
create or replace function private.time_cfg() returns jsonb
language sql stable security definer set search_path = '' as $$
  select '{"geofence": true, "elsewhere": true, "unscheduled": true, "early_min": 15, "auto_out": false, "auto_min": 30}'::jsonb
    || coalesce((select value from public.settings where key = 'time_clock'), '{}'::jsonb)
$$;
create or replace function private.time_unpaid(p_id bigint) returns integer
language sql stable security definer set search_path = '' as $$
  select coalesce(e.unpaid_override_min, (select round(coalesce(sum(extract(epoch from coalesce(b.ended_at, now()) - b.started_at)), 0) / 60)::int
    from public.time_breaks b where b.entry_id = e.id and not b.paid)) from public.time_entries e where e.id = p_id
$$;
create or replace function private.time_row(e public.time_entries) returns jsonb
language sql stable security definer set search_path = '' as $$
  select to_jsonb(e) || jsonb_build_object('unpaid_min', u.m,
    'worked_min', greatest(0, round(extract(epoch from coalesce(e.clock_out, now()) - e.clock_in) / 60)::int - u.m),
    'breaks', coalesce((select jsonb_agg(jsonb_build_object('id', b.id, 'paid', b.paid, 'started_at', b.started_at, 'ended_at', b.ended_at) order by b.started_at)
      from public.time_breaks b where b.entry_id = e.id), '[]'::jsonb))
  from (select private.time_unpaid(e.id) m) u
$$;
-- A person's shifts on the Schedule. "Ana Cruz / Ben Lee" in one entry counts for both.
create or replace function private.time_shifts(p_email text, p_from date, p_to date)
returns table (id bigint, title text, kind text, day date, starts timestamptz, ends timestamptz, site_id bigint, place_id bigint, place_name text)
language sql stable security definer set search_path = '' as $$
  select v.id, v.title, v.kind, v.day, (v.day + v.start_time) at time zone 'America/Los_Angeles',
    (v.day + v.end_time + case when v.end_time <= v.start_time then interval '1 day' else interval '0' end) at time zone 'America/Los_Angeles',
    v.site_id, p.id, coalesce(p.name, st.short_name)
  from public.staff s left join public.time_people tp on tp.email = s.email
  join public.schedule_events v on exists (select 1 from regexp_split_to_table(v.instructor, '\s*[,/&;]\s*|\s+and\s+') n
    where lower(trim(n)) = lower(trim(coalesce(nullif(trim(tp.schedule_name), ''), s.full_name))))
  left join public.sites st on st.id = v.site_id
  left join public.time_places p on p.site_id = v.site_id and p.active
  where s.email = p_email and v.day between p_from and p_to and v.start_time is not null and v.end_time is not null
$$;
-- Feet between the device and the place, and whether it counts as inside. The phone's own uncertainty is allowed for, up to 300 ft.
create or replace function private.time_where(p_place bigint, p_lat double precision, p_lng double precision, p_acc double precision, out chk text, out feet integer)
language plpgsql stable security definer set search_path = '' as $$
declare p public.time_places;
begin
  select * into p from public.time_places where id = p_place and active;
  if p.id is null or p.lat is null then chk := 'none'; return; end if;
  if p_lat is null or p_lng is null or not (p_lat between -90 and 90) or not (p_lng between -180 and 180) or coalesce(p_acc, 0) > 500 then chk := 'unknown'; return; end if;
  feet := round(20902231 * 2 * asin(least(1, sqrt(power(sin(radians(p_lat - p.lat) / 2), 2) + cos(radians(p.lat)) * cos(radians(p_lat)) * power(sin(radians(p_lng - p.lng) / 2), 2)))));
  chk := case when feet - least(greatest(coalesce(p_acc, 0), 0) * 3.28084, 300) <= p.radius_ft then 'inside' else 'outside' end;
end $$;
-- Checks a corrected time before it is saved or requested.
create or replace function private.time_check(p_email text, p_entry bigint, p_in timestamptz, p_out timestamptz, p_unpaid int) returns void
language plpgsql stable security definer set search_path = '' as $$
begin
  if p_in is null or p_out is null then raise exception 'Enter both the start and the end time.'; end if;
  if p_out <= p_in then raise exception 'The end time has to be after the start time.'; end if;
  if p_out > now() + interval '1 minute' then raise exception 'The end time can''t be in the future.'; end if;
  if p_out - p_in > interval '24 hours' then raise exception 'One entry can''t be longer than 24 hours.'; end if;
  if coalesce(p_unpaid, 0) < 0 or coalesce(p_unpaid, 0) >= extract(epoch from p_out - p_in) / 60 then raise exception 'The unpaid break can''t be as long as the whole entry.'; end if;
  if exists (select 1 from public.time_entries e where e.email = p_email and e.voided_at is null and e.id is distinct from p_entry
      and tstzrange(e.clock_in, coalesce(e.clock_out, 'infinity')) && tstzrange(p_in, p_out)) then
    raise exception 'That overlaps another time entry.'; end if;
end $$;
-- Typed times ("2026-12-16T08:30") are California time.
create or replace function private.time_pt(p text) returns timestamptz
language plpgsql stable set search_path = '' as $$
begin
  if coalesce(p, '') = '' then return null; end if;
  if p !~ '^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$' then raise exception 'Enter a valid date and time.'; end if;
  return p::timestamp at time zone 'America/Los_Angeles';
end $$;

-- ---------------------------------------------------------------- my own clock
create or replace function public.time_me(p_from date, p_to date) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare me text := private.time_guard(); d date := (now() at time zone 'America/Los_Angeles')::date;
begin
  if p_from is null or p_to is null or p_to - p_from > 62 then raise exception 'Choose a shorter period.'; end if;
  return jsonb_build_object('now', now(), 'cfg', private.time_cfg(), 'level', private.perm('timepay'),
    'name', (select full_name from public.staff where email = me),
    'clock_on', coalesce((select clock_on from public.time_people where email = me), true),
    'open', (select private.time_row(e) from public.time_entries e where e.email = me and e.clock_out is null and e.voided_at is null),
    'shifts', coalesce((select jsonb_agg(to_jsonb(x) order by x.starts) from private.time_shifts(me, d - 1, d + 14) x where x.ends > now()), '[]'::jsonb),
    'places', coalesce((select jsonb_agg(jsonb_build_object('id', p.id, 'name', p.name, 'checked', p.lat is not null) order by p.name) from public.time_places p where p.active), '[]'::jsonb),
    'entries', coalesce((select jsonb_agg(private.time_row(e) order by e.clock_in desc) from public.time_entries e where e.email = me and e.voided_at is null
      and (e.clock_in at time zone 'America/Los_Angeles')::date between p_from and p_to), '[]'::jsonb),
    'changes', coalesce((select jsonb_agg(to_jsonb(c) order by c.id desc) from public.time_changes c where c.email = me and c.created_at > now() - interval '60 days'), '[]'::jsonb));
end $$;

create or replace function public.time_clock_in(p_event bigint, p_place bigint, p_lat double precision, p_lng double precision, p_acc double precision) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare me text := private.time_guard(); cfg jsonb := private.time_cfg(); pl public.time_places; e public.time_entries; nm text; pid bigint := p_place;
  early int := (cfg ->> 'early_min')::int; d date := (now() at time zone 'America/Los_Angeles')::date;
  v_id bigint; v_title text; v_start timestamptz; v_end timestamptz; v_place bigint; v_site text; w_chk text; w_ft int;
begin
  if not coalesce((select clock_on from public.time_people where email = me), true) then raise exception 'Your time clock is turned off. Ask the office.'; end if;
  if exists (select 1 from public.time_entries x where x.email = me and x.clock_out is null and x.voided_at is null) then raise exception 'You''re already clocked in.'; end if;
  if p_event is not null then
    select x.id, x.title, x.starts, x.ends, x.place_id, x.place_name into v_id, v_title, v_start, v_end, v_place, v_site from private.time_shifts(me, d - 1, d + 1) x where x.id = p_event;
    if v_id is null then raise exception 'That shift isn''t yours or isn''t today.'; end if;
    if now() > v_end then raise exception 'That shift is over. Ask the office to add your time.'; end if;
    if now() < v_start - make_interval(mins => early) then raise exception 'It''s too early. You can clock in from % minutes before your shift.', early; end if;
    if v_place is not null then pid := v_place; end if;      -- the shift says where; it can't be swapped for another place
  elsif not (cfg ->> 'unscheduled')::boolean then raise exception 'You can only clock in for a shift on your Schedule.';
  end if;
  if pid is not null then
    select * into pl from public.time_places where id = pid and active;
    if pl.id is null then raise exception 'That place isn''t available. Choose another one.'; end if;
  elsif not (cfg ->> 'elsewhere')::boolean then raise exception 'Choose the place where you''re working.';
  end if;
  select x.chk, x.feet into w_chk, w_ft from private.time_where(pl.id, p_lat, p_lng, p_acc) x;
  if (cfg ->> 'geofence')::boolean then
    if w_chk = 'unknown' then raise exception 'We couldn''t confirm your location. Turn on location for this site, step near a window or outside, and try again.'; end if;
    if w_chk = 'outside' then raise exception 'You''re about % feet from %. Clock in once you''re there.', to_char(w_ft, 'FM999,999,999'), pl.name; end if;
  end if;
  select coalesce(nullif(trim(full_name), ''), email) into nm from public.staff where email = me;
  begin
    insert into public.time_entries (email, name, event_id, shift_label, shift_start, shift_end, place_id, place_name, clock_in, in_check, in_distance_ft)
      values (me, nm, v_id, v_title, v_start, v_end, pl.id, coalesce(pl.name, v_site), now(), w_chk, w_ft) returning * into e;
  exception when unique_violation then raise exception 'You''re already clocked in.'; end;
  return private.time_row(e);
end $$;

create or replace function public.time_break(p_start boolean, p_paid boolean default false) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare me text := private.time_guard(); e public.time_entries;
begin
  select * into e from public.time_entries x where x.email = me and x.clock_out is null and x.voided_at is null for update;
  if e.id is null then raise exception 'You''re not clocked in.'; end if;
  if p_start then
    if exists (select 1 from public.time_breaks b where b.entry_id = e.id and b.ended_at is null) then raise exception 'You''re already on a break.'; end if;
    insert into public.time_breaks (entry_id, paid) values (e.id, coalesce(p_paid, false));
  else
    update public.time_breaks set ended_at = now() where entry_id = e.id and ended_at is null;
    if not found then raise exception 'You''re not on a break.'; end if;
  end if;
  return private.time_row(e);
end $$;

-- Clocking out is never blocked by location: the distance is noted for the office instead.
create or replace function public.time_clock_out(p_lat double precision, p_lng double precision, p_acc double precision, p_note text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare me text := private.time_guard(); e public.time_entries; w_chk text; w_ft int;
begin
  select * into e from public.time_entries x where x.email = me and x.clock_out is null and x.voided_at is null for update;
  if e.id is null then raise exception 'You''re not clocked in.'; end if;
  select x.chk, x.feet into w_chk, w_ft from private.time_where(e.place_id, p_lat, p_lng, p_acc) x;
  update public.time_breaks set ended_at = now() where entry_id = e.id and ended_at is null;
  update public.time_entries set clock_out = now(), out_by = 'self', out_check = w_chk, out_distance_ft = w_ft, note = nullif(left(trim(p_note), 500), '') where id = e.id returning * into e;
  return private.time_row(e);
end $$;

create or replace function public.time_request(p_entry bigint, p_in text, p_out text, p_unpaid int, p_reason text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare me text := private.time_guard(); e public.time_entries; c public.time_changes; i timestamptz := private.time_pt(p_in); o timestamptz := private.time_pt(p_out); nm text; u int;
begin
  if length(trim(coalesce(p_reason, ''))) < 3 then raise exception 'Say what happened, so the office can check it.'; end if;
  if p_entry is not null then
    select * into e from public.time_entries x where x.id = p_entry and x.email = me and x.voided_at is null;
    if e.id is null then raise exception 'That time entry isn''t available.'; end if;
    u := private.time_unpaid(e.id);
  end if;
  perform private.time_check(me, p_entry, i, o, p_unpaid);
  select coalesce(nullif(trim(full_name), ''), email) into nm from public.staff where email = me;
  begin
    insert into public.time_changes (entry_id, email, name, old_in, old_out, old_unpaid, new_in, new_out, new_unpaid, reason, requested_by)
      values (e.id, me, nm, e.clock_in, e.clock_out, u, i, o, coalesce(p_unpaid, 0), left(trim(p_reason), 500), me) returning * into c;
  exception when unique_violation then raise exception 'You already asked for a fix to this entry. Cancel it first to send a new one.'; end;
  return to_jsonb(c);
end $$;
create or replace function public.time_request_cancel(p_id bigint) returns void
language plpgsql security definer set search_path = '' as $$
declare me text := private.time_guard();
begin
  update public.time_changes set status = 'cancelled', decided_at = now(), decided_by = me where id = p_id and email = me and status = 'pending' and kind = 'request';
  if not found then raise exception 'The office already answered that request.'; end if;
end $$;

-- ---------------------------------------------------------------- everyone's hours (Time & Pay permission: 1 view, 2 edit)
create or replace function public.time_team(p_from date, p_to date) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare d date := (now() at time zone 'America/Los_Angeles')::date;
begin
  perform private.time_guard(1);
  if p_from is null or p_to is null or p_to - p_from > 62 then raise exception 'Choose a shorter period.'; end if;
  return jsonb_build_object('now', now(), 'cfg', private.time_cfg(),
    'people', coalesce((select jsonb_agg(jsonb_build_object('email', s.email, 'name', coalesce(nullif(trim(s.full_name), ''), s.email), 'role', s.role, 'active', s.active, 'schedule_name', tp.schedule_name,
      'clock_on', coalesce(tp.clock_on, true), 'shifts', (select count(*) from private.time_shifts(s.email, d, d + 60))) order by lower(coalesce(s.full_name, s.email)))
      from public.staff s left join public.time_people tp on tp.email = s.email), '[]'::jsonb),
    'schedule_names', coalesce((select jsonb_agg(distinct trim(n)) from public.schedule_events v, regexp_split_to_table(v.instructor, '\s*[,/&;]\s*|\s+and\s+') n where v.day >= d - 60 and trim(n) <> ''), '[]'::jsonb),
    'places', coalesce((select jsonb_agg(to_jsonb(p) order by p.active desc, p.name) from public.time_places p), '[]'::jsonb),
    'open', coalesce((select jsonb_agg(private.time_row(e) order by e.clock_in) from public.time_entries e where e.clock_out is null and e.voided_at is null), '[]'::jsonb),
    'entries', coalesce((select jsonb_agg(private.time_row(e) order by e.clock_in desc) from public.time_entries e where (e.clock_in at time zone 'America/Los_Angeles')::date between p_from and p_to), '[]'::jsonb),
    'pending', coalesce((select jsonb_agg(to_jsonb(c) order by c.id) from public.time_changes c where c.status = 'pending'), '[]'::jsonb),
    'changes', coalesce((select jsonb_agg(to_jsonb(c) order by c.id desc) from public.time_changes c where c.status <> 'pending' and c.created_at > now() - interval '90 days'), '[]'::jsonb));
end $$;

create or replace function private.time_apply(p_entry bigint, p_email text, p_name text, p_in timestamptz, p_out timestamptz, p_unpaid int, p_place bigint) returns bigint
language plpgsql security definer set search_path = '' as $$
declare r bigint;
begin
  perform private.time_check(p_email, p_entry, p_in, p_out, p_unpaid);
  if p_entry is null then
    insert into public.time_entries (email, name, place_id, place_name, clock_in, clock_out, out_by, unpaid_override_min, source)
      values (p_email, p_name, p_place, (select name from public.time_places where id = p_place), p_in, p_out, 'admin', coalesce(p_unpaid, 0), 'manual') returning id into r;
  else
    update public.time_breaks set ended_at = greatest(started_at, least(now(), p_out)) where entry_id = p_entry and ended_at is null;
    update public.time_entries set clock_in = p_in, clock_out = p_out, out_by = coalesce(out_by, 'admin'), unpaid_override_min = coalesce(p_unpaid, 0), edited = true
      where id = p_entry and voided_at is null returning id into r;
    if r is null then raise exception 'That time entry was removed.'; end if;
  end if;
  return r;
end $$;
create or replace function public.time_decide(p_id bigint, p_approve boolean, p_note text) returns void
language plpgsql security definer set search_path = '' as $$
declare me text := private.time_guard(2); c public.time_changes; r bigint;
begin
  select * into c from public.time_changes where id = p_id and status = 'pending' for update;
  if c.id is null then raise exception 'That request was already answered.'; end if;
  if c.email = me then raise exception 'Someone else has to approve changes to your own time.'; end if;
  if p_approve then
    if c.old_in is not null and c.entry_id is null then raise exception 'That time entry was removed.'; end if;
    r := private.time_apply(c.entry_id, c.email, c.name, c.new_in, c.new_out, c.new_unpaid, null);
  elsif length(trim(coalesce(p_note, ''))) < 3 then raise exception 'Say why, so they know what to change.';
  end if;
  update public.time_changes set status = case when p_approve then 'approved' else 'declined' end, entry_id = coalesce(r, entry_id), decided_by = me, decided_at = now(), decision_note = nullif(left(trim(p_note), 500), '') where id = c.id;
  insert into public.activity_log (user_email, action, details) values (me, case when p_approve then 'Time fix approved' else 'Time fix declined' end, 'For ' || c.name);
end $$;
create or replace function public.time_admin_save(p_entry bigint, p_email text, p_in text, p_out text, p_unpaid int, p_place bigint, p_reason text) returns void
language plpgsql security definer set search_path = '' as $$
declare me text := private.time_guard(2); e public.time_entries; em text; nm text; r bigint; i timestamptz := private.time_pt(p_in); o timestamptz := private.time_pt(p_out); u int;
begin
  if length(trim(coalesce(p_reason, ''))) < 3 then raise exception 'Add the reason for the change.'; end if;
  if p_entry is not null then
    select * into e from public.time_entries where id = p_entry and voided_at is null for update;
    if e.id is null then raise exception 'That time entry was removed.'; end if;
    em := e.email; nm := e.name; u := private.time_unpaid(e.id);
  else
    select s.email, coalesce(nullif(trim(s.full_name), ''), s.email) into em, nm from public.staff s where s.email = lower(p_email);
    if em is null then raise exception 'Choose a staff member.'; end if;
  end if;
  if em = me then raise exception 'Someone else has to change your own time.'; end if;
  r := private.time_apply(p_entry, em, nm, i, o, p_unpaid, p_place);
  insert into public.time_changes (entry_id, email, name, old_in, old_out, old_unpaid, new_in, new_out, new_unpaid, kind, reason, status, requested_by, decided_by, decided_at)
    values (r, em, nm, e.clock_in, e.clock_out, u, i, o, coalesce(p_unpaid, 0), 'admin', left(trim(p_reason), 500), 'approved', me, me, now());
  update public.time_changes set status = 'cancelled', decided_by = me, decided_at = now(), decision_note = 'The office changed this entry.' where entry_id = r and status = 'pending';
  insert into public.activity_log (user_email, action, details) values (me, case when p_entry is null then 'Time entry added' else 'Time entry changed' end, 'For ' || nm);
end $$;
create or replace function public.time_admin_void(p_entry bigint, p_reason text) returns void
language plpgsql security definer set search_path = '' as $$
declare me text := private.time_guard(2); e public.time_entries;
begin
  if length(trim(coalesce(p_reason, ''))) < 3 then raise exception 'Add the reason for removing it.'; end if;
  select * into e from public.time_entries where id = p_entry and voided_at is null for update;
  if e.id is null then raise exception 'That time entry was already removed.'; end if;
  if e.email = me then raise exception 'Someone else has to change your own time.'; end if;
  insert into public.time_changes (entry_id, email, name, old_in, old_out, old_unpaid, kind, reason, status, requested_by, decided_by, decided_at)
    values (e.id, e.email, e.name, e.clock_in, e.clock_out, private.time_unpaid(e.id), 'void', left(trim(p_reason), 500), 'approved', me, me, now());
  update public.time_changes set status = 'cancelled', decided_by = me, decided_at = now(), decision_note = 'The office removed this entry.' where entry_id = e.id and status = 'pending';
  update public.time_breaks set ended_at = now() where entry_id = e.id and ended_at is null;
  update public.time_entries set voided_at = now(), voided_by = me where id = e.id;
  insert into public.activity_log (user_email, action, details) values (me, 'Time entry removed', 'For ' || e.name);
end $$;
create or replace function public.time_person_save(p_email text, p_schedule_name text, p_on boolean) returns void
language plpgsql security definer set search_path = '' as $$
declare me text := private.time_guard(2); n text := nullif(trim(p_schedule_name), '');
begin
  if not exists (select 1 from public.staff where email = p_email) then raise exception 'Choose a staff member.'; end if;
  if n is not null and exists (select 1 from public.time_people t join public.staff s on s.email = t.email where t.email <> p_email and lower(trim(t.schedule_name)) = lower(n)) then
    raise exception 'That Schedule name is already linked to someone else.'; end if;
  insert into public.time_people (email, schedule_name, clock_on) values (p_email, n, coalesce(p_on, true))
    on conflict (email) do update set schedule_name = excluded.schedule_name, clock_on = excluded.clock_on, updated_at = now();
  insert into public.activity_log (user_email, action, details) values (me, 'Time clock person changed', 'For ' || p_email);
end $$;
create or replace function public.time_place_save(p_id bigint, p jsonb) returns bigint
language plpgsql security definer set search_path = '' as $$
declare me text := private.time_guard(2); r bigint; nm text := trim(coalesce(p ->> 'name', ''));
begin
  if nm = '' then raise exception 'Enter a name for the place.'; end if;
  if ((p ->> 'lat') is null) <> ((p ->> 'lng') is null) then raise exception 'Enter both numbers of the map position.'; end if;
  begin
    if p_id is null then
      insert into public.time_places (name, address, site_id, lat, lng, radius_ft, active) values (left(nm, 80), nullif(trim(p ->> 'address'), ''), (p ->> 'site_id')::bigint,
        (p ->> 'lat')::float8, (p ->> 'lng')::float8, coalesce((p ->> 'radius_ft')::int, 500), coalesce((p ->> 'active')::boolean, true)) returning id into r;
    else
      update public.time_places set name = left(nm, 80), address = nullif(trim(p ->> 'address'), ''), site_id = (p ->> 'site_id')::bigint, lat = (p ->> 'lat')::float8, lng = (p ->> 'lng')::float8,
        radius_ft = coalesce((p ->> 'radius_ft')::int, 500), active = coalesce((p ->> 'active')::boolean, true) where id = p_id returning id into r;
      if r is null then raise exception 'That place is gone. Refresh the page.'; end if;
    end if;
  exception when unique_violation then raise exception 'Another place is already linked to that clinical site.';
    when check_violation then raise exception 'Check the map position, and keep the distance between 100 and 5,280 feet.'; end;
  insert into public.activity_log (user_email, action, details) values (me, 'Time clock place saved', nm);
  return r;
end $$;
create or replace function public.time_config_save(p jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare me text := private.time_guard(2); v jsonb;
begin
  v := jsonb_build_object('geofence', coalesce((p ->> 'geofence')::boolean, true), 'elsewhere', coalesce((p ->> 'elsewhere')::boolean, true), 'unscheduled', coalesce((p ->> 'unscheduled')::boolean, true),
    'early_min', least(240, greatest(0, coalesce((p ->> 'early_min')::int, 15))), 'auto_out', coalesce((p ->> 'auto_out')::boolean, false), 'auto_min', least(240, greatest(0, coalesce((p ->> 'auto_min')::int, 30))));
  insert into public.settings (key, value) values ('time_clock', v) on conflict (key) do update set value = excluded.value, updated_at = now();
  insert into public.activity_log (user_email, action, details) values (me, 'Time clock rules changed', v::text);
  return v;
end $$;

-- ---------------------------------------------------------------- automatic clock-out (only for shifts on the Schedule, and only when the rule is on)
create or replace function private.time_auto_out() returns integer
language plpgsql security definer set search_path = '' as $$
declare cfg jsonb := private.time_cfg(); m int := (cfg ->> 'auto_min')::int; n int := 0; e record;
begin
  if private.feature_state('time_clock') = 'off' or not (cfg ->> 'auto_out')::boolean then return 0; end if;
  for e in select x.id, greatest(x.clock_in, x.shift_end + make_interval(mins => m)) t from public.time_entries x
    where x.clock_out is null and x.voided_at is null and x.shift_end is not null and now() >= x.shift_end + make_interval(mins => m) for update loop
    update public.time_breaks set ended_at = greatest(started_at, e.t) where entry_id = e.id and ended_at is null;
    update public.time_entries set clock_out = e.t, out_by = 'auto', out_check = 'none' where id = e.id;
    n := n + 1;
  end loop;
  return n;
end $$;

-- Only signed-in staff can call the public functions; the private ones are for these functions alone.
do $$ declare f record; begin
  for f in select p.oid::regprocedure::text sig, n.nspname sch from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where (n.nspname = 'public' and p.proname in ('set_feature', 'time_me', 'time_clock_in', 'time_break', 'time_clock_out', 'time_request', 'time_request_cancel', 'time_team', 'time_decide',
        'time_admin_save', 'time_admin_void', 'time_person_save', 'time_place_save', 'time_config_save'))
      or (n.nspname = 'private' and p.proname in ('feature_state', 'feature_on', 'time_guard', 'time_cfg', 'time_unpaid', 'time_row', 'time_shifts', 'time_where', 'time_check', 'time_pt', 'time_apply', 'time_auto_out')) loop
    execute format('revoke all on function %s from public, anon, authenticated', f.sig);
    if f.sch = 'public' then execute format('grant execute on function %s to authenticated', f.sig); end if;
  end loop;
end $$;
select cron.schedule('time-auto-out', '*/5 * * * *', 'select private.time_auto_out()');
