-- Dec 14 handoff, part 3: shifts. Instructors confirm, report a problem, drop and pick up shifts; the office sees what needs cover.
--  * The Schedule stays the one place that says who works what (schedule_events.instructor). These tables hold the answers, offers,
--    drops and notices around it. A drop or override never deletes the shift, and who had it before is kept in shift_moves.
--  * Own switch: settings.features.shifts (off / admins / on). It also needs the time clock to be on. Every function checks it.
--  * Office side: edit access to Schedule. Nobody reaches the tables directly.
--  * Emails and texts go out only after the office presses a button, someone drops / offers / picks up, or a reminder rule is on.

create or replace function public.set_feature(p_key text, p_state text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare old text := private.feature_state(p_key); v jsonb;
begin
  if not private.is_admin() then raise exception 'Only an admin can turn features on or off.'; end if;
  if p_key is null or p_key not in ('time_clock', 'shifts') then raise exception 'Unknown feature.'; end if;
  if p_state is null or p_state not in ('off', 'admins', 'on') then raise exception 'Choose Off, Admins only or On.'; end if;
  if p_key = 'shifts' and p_state <> 'off' and private.feature_state('time_clock') = 'off' then raise exception 'Turn on the Time Clock first. Shifts are part of that page.'; end if;
  insert into public.settings (key, value) values ('features', jsonb_build_object(p_key, p_state))
    on conflict (key) do update set value = public.settings.value || excluded.value, updated_at = now() returning value into v;
  if old <> p_state then
    insert into public.activity_log (user_email, action, field, old_value, new_value) values (private.actor(), 'Feature switch changed', p_key, old, p_state);
  end if;
  return v;
end $$;

-- ---------------------------------------------------------------- tables
alter table public.schedule_events add column if not exists breaks jsonb not null default '[]'::jsonb;   -- planned breaks: [{name, paid, minutes, start}]
alter table public.time_people add column if not exists phone text, add column if not exists text_ok boolean not null default false;

create table if not exists public.shift_people (        -- where one person stands on one shift
  event_id bigint not null references public.schedule_events (id) on delete cascade,
  email text not null,
  told_at timestamptz, told_snap text,
  answer text check (answer in ('confirmed', 'problem')), answer_snap text, answer_note text, answered_at timestamptz, answered_by text,
  primary key (event_id, email)
);
create table if not exists public.shift_offers (
  id bigint generated always as identity primary key,
  event_id bigint not null references public.schedule_events (id) on delete cascade,
  to_all boolean not null default false,
  emails text[] not null default '{}', declined text[] not null default '{}',
  note text,
  expires_at timestamptz not null,
  status text not null default 'open' check (status in ('open', 'taken', 'closed')),
  taken_by text, taken_at timestamptz,
  created_by text not null, created_at timestamptz not null default now()
);
create index if not exists shift_offers_event on public.shift_offers (event_id);
create unique index if not exists shift_offers_one_open on public.shift_offers (event_id) where status = 'open';
create table if not exists public.shift_moves (         -- every change of who works a shift; the shift's own details are copied so it outlives the entry
  id bigint generated always as identity primary key,
  event_id bigint references public.schedule_events (id) on delete set null,
  title text not null, starts timestamptz, ends timestamptz, place text,
  mode text not null check (mode in ('drop', 'unassign', 'open', 'reassign', 'claim')),
  from_name text, from_email text, to_name text, to_email text,
  reason text, by_email text not null, at timestamptz not null default now(),
  cover text check (cover in ('needed', 'done'))        -- drops only: does somebody still have to be found
);
create index if not exists shift_moves_event on public.shift_moves (event_id);
create index if not exists shift_moves_at on public.shift_moves (at);
create table if not exists public.shift_notices (       -- one email and/or text to one person
  id bigint generated always as identity primary key,
  email text not null,                                  -- a staff address, or the office address for kind office_*
  kind text not null,
  data jsonb not null,
  key text unique,                                      -- reminders: once per person, shift and time
  status text not null default 'pending' check (status in ('pending', 'sending', 'sent', 'failed', 'skipped')),
  info text,
  created_at timestamptz not null default now(), taken_at timestamptz, done_at timestamptz
);
create index if not exists shift_notices_pending on public.shift_notices (id) where status in ('pending', 'sending');
do $$ declare t text; begin
  foreach t in array array['shift_people', 'shift_offers', 'shift_moves', 'shift_notices'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from anon, authenticated', t);
  end loop;
end $$;

-- ---------------------------------------------------------------- helpers
create or replace function private.shift_state() returns text
language sql stable security definer set search_path = '' as $$
  select case when 'off' in (private.feature_state('shifts'), private.feature_state('time_clock')) then 'off'
    when 'admins' in (private.feature_state('shifts'), private.feature_state('time_clock')) then 'admins' else 'on' end
$$;
create or replace function private.shift_guard(p_office boolean default false) returns text
language plpgsql stable security definer set search_path = '' as $$
begin
  if not private.is_staff() then raise exception 'Please sign in again.'; end if;
  if private.shift_state() = 'off' or (private.shift_state() = 'admins' and not private.is_admin()) then raise exception 'Shifts aren''t turned on yet.'; end if;
  if p_office and private.perm('schedule') < 2 then raise exception 'You need edit access to the Schedule for this. Ask an admin.'; end if;
  return private.current_email();
end $$;
create or replace function private.shift_cfg() returns jsonb
language sql stable security definer set search_path = '' as $$
  select '{"office_email": "", "remind24": false, "remind1": false}'::jsonb || coalesce((select value from public.settings where key = 'shifts'), '{}'::jsonb)
$$;
create or replace function private.shift_split(p text) returns text[]
language sql immutable set search_path = '' as $$
  select coalesce(array_agg(trim(n) order by o), '{}') from regexp_split_to_table(coalesce(p, ''), '\s*[,/&;]\s*|\s+and\s+') with ordinality x(n, o) where trim(n) <> ''
$$;
-- The name a person goes by on the Schedule: the one linked in Time Clock > Setup, or their full name ("Ana Cruz, RN" counts as Ana Cruz).
create or replace function private.shift_name(p_email text) returns text
language sql stable security definer set search_path = '' as $$
  select (private.shift_split(coalesce(nullif(trim(t.schedule_name), ''), s.full_name)))[1] from public.staff s left join public.time_people t on t.email = s.email where s.email = p_email
$$;
create or replace function private.time_shifts(p_email text, p_from date, p_to date)
returns table (id bigint, title text, kind text, day date, starts timestamptz, ends timestamptz, site_id bigint, place_id bigint, place_name text)
language sql stable security definer set search_path = '' as $$
  select v.id, v.title, v.kind, v.day, (v.day + v.start_time) at time zone 'America/Los_Angeles',
    (v.day + v.end_time + case when v.end_time <= v.start_time then interval '1 day' else interval '0' end) at time zone 'America/Los_Angeles',
    v.site_id, p.id, coalesce(p.name, st.short_name)
  from (select private.shift_name(p_email) nm) me
  join public.schedule_events v on exists (select 1 from unnest(private.shift_split(v.instructor)) n where lower(n) = lower(me.nm))
  left join public.sites st on st.id = v.site_id
  left join public.time_places p on p.site_id = v.site_id and p.active
  where v.day between p_from and p_to and v.start_time is not null and v.end_time is not null
$$;
create or replace function private.shift_snap(v public.schedule_events) returns text
language sql stable set search_path = '' as $$ select concat_ws('|', v.day, v.start_time, v.end_time, coalesce(v.site_id::text, '-')) $$;
-- Everything the screens and messages need about one shift. Notes are left out of messages on purpose.
create or replace function private.shift_item(v public.schedule_events) returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('id', v.id, 'title', v.title, 'kind', v.kind, 'instructor', v.instructor, 'breaks', v.breaks, 'place', coalesce(p.name, s.short_name), 'address', coalesce(p.address, s.address),
    'starts', (v.day + v.start_time) at time zone 'America/Los_Angeles',
    'ends', (v.day + v.end_time + case when v.end_time <= v.start_time then interval '1 day' else interval '0' end) at time zone 'America/Los_Angeles')
  from (select 1) x left join public.sites s on s.id = v.site_id left join public.time_places p on p.site_id = v.site_id and p.active
$$;
-- A shift that can still change hands: it has times and hasn't ended. Meetings and events aren't shifts.
create or replace function private.shift_live(p_event bigint, p_lock boolean default false) returns public.schedule_events
language plpgsql security definer set search_path = '' as $$
declare v public.schedule_events;
begin
  if p_lock then select * into v from public.schedule_events where id = p_event for update; else select * into v from public.schedule_events where id = p_event; end if;
  if v.id is null then raise exception 'That shift is no longer on the Schedule.'; end if;
  if v.start_time is null or v.end_time is null or v.kind = 'event' then raise exception 'That Schedule entry isn''t a shift.'; end if;
  if (private.shift_item(v) ->> 'ends')::timestamptz <= now() then raise exception 'That shift is already over.'; end if;
  return v;
end $$;
create or replace function private.shift_clash(p_email text, v public.schedule_events) returns text
language sql stable security definer set search_path = '' as $$
  select x.title from private.time_shifts(p_email, v.day - 1, v.day + 1) x, private.shift_item(v) i
  where x.id <> v.id and x.kind <> 'event' and x.starts < (i ->> 'ends')::timestamptz and x.ends > (i ->> 'starts')::timestamptz limit 1
$$;
create or replace function private.shift_has(p_email text, v public.schedule_events) returns boolean
language sql stable security definer set search_path = '' as $$ select exists (select 1 from unnest(private.shift_split(v.instructor)) n where lower(n) = lower(private.shift_name(p_email))) $$;
create or replace function private.shift_clocked(p_email text, p_event bigint) returns boolean
language sql stable security definer set search_path = '' as $$ select exists (select 1 from public.time_entries e where e.event_id = p_event and e.email = p_email and e.voided_at is null) $$;
-- Swaps names on the Schedule entry: takes one off and/or puts one on. Anyone else on the same entry stays.
create or replace function private.shift_swap(v public.schedule_events, p_off text, p_on text) returns void
language plpgsql security definer set search_path = '' as $$
declare l text[];
begin
  select coalesce(array_agg(n order by o), '{}') into l from unnest(private.shift_split(v.instructor)) with ordinality x(n, o) where p_off is null or lower(n) <> lower(p_off);
  if p_on is not null and not exists (select 1 from unnest(l) n where lower(n) = lower(p_on)) then l := l || p_on; end if;
  perform set_config('calace.shift_swap', '1', true);   -- the Schedule trigger leaves this change to us
  update public.schedule_events set instructor = nullif(array_to_string(l, ' / '), '') where id = v.id;
  perform set_config('calace.shift_swap', '', true);
end $$;
create or replace function private.shift_move(v public.schedule_events, p_mode text, p_from text, p_from_email text, p_to text, p_to_email text, p_reason text, p_by text, p_cover text) returns void
language sql security definer set search_path = '' as $$
  insert into public.shift_moves (event_id, title, starts, ends, place, mode, from_name, from_email, to_name, to_email, reason, by_email, cover)
  select v.id, v.title, (i ->> 'starts')::timestamptz, (i ->> 'ends')::timestamptz, i ->> 'place', p_mode, p_from, p_from_email, p_to, p_to_email, nullif(left(trim(p_reason), 500), ''), p_by, p_cover from private.shift_item(v) i
$$;
create or replace function private.shift_tell(p_email text, p_kind text, p_data jsonb, p_key text default null) returns void
language plpgsql security definer set search_path = '' as $$
declare st text := private.shift_state();
begin
  if st = 'off' or coalesce(trim(p_email), '') = '' then return; end if;
  insert into public.shift_notices (email, kind, data, key, status, info, done_at)
  select p_email, p_kind, p_data, p_key, case when ok then 'pending' else 'skipped' end, case when not ok then 'Testing: only admins get messages' end, case when not ok then now() end
  from (select st = 'on' or p_kind like 'office\_%' or exists (select 1 from public.staff where email = p_email and role = 'admin' and active) ok) x
  on conflict (key) do nothing;
end $$;
create or replace function private.shift_office(p_kind text, v public.schedule_events, p_who text, p_note text) returns void
language sql security definer set search_path = '' as $$
  select private.shift_tell(private.shift_cfg() ->> 'office_email', 'office_' || p_kind, jsonb_build_object('shifts', jsonb_build_array(private.shift_item(v)), 'who', p_who, 'note', nullif(trim(p_note), '')))
$$;
create or replace function private.shift_full(p_email text) returns text
language sql stable security definer set search_path = '' as $$ select coalesce(nullif(trim(full_name), ''), email) from public.staff where email = p_email $$;
create or replace function private.shift_covered(p_event bigint) returns void
language sql security definer set search_path = '' as $$
  update public.shift_moves set cover = 'done' where id = (select id from public.shift_moves where event_id = p_event and cover = 'needed' order by id limit 1)
$$;

-- ---------------------------------------------------------------- my shifts
create or replace function public.shift_me() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare me text := private.shift_guard(); d date := (now() at time zone 'America/Los_Angeles')::date;
begin
  return jsonb_build_object('now', now(),
    'contact', (select jsonb_build_object('phone', t.phone, 'text_ok', t.text_ok) from public.time_people t where t.email = me),
    'mine', coalesce((select jsonb_agg(private.shift_item(v) || jsonb_build_object('notes', v.notes, 'started', x.starts <= now(), 'clocked', private.shift_clocked(me, v.id),
        'answer', case when p.answer_snap = private.shift_snap(v) then p.answer end, 'answer_note', case when p.answer_snap = private.shift_snap(v) then p.answer_note end,
        'changed', p.answer_snap is not null and p.answer_snap <> private.shift_snap(v)) order by x.starts)
      from private.time_shifts(me, d - 1, d + 60) x join public.schedule_events v on v.id = x.id left join public.shift_people p on p.event_id = v.id and p.email = me
      where x.ends > now() and x.kind <> 'event'), '[]'::jsonb),
    'offers', coalesce((select jsonb_agg(private.shift_item(v) || jsonb_build_object('offer', o.id, 'note', o.note, 'expires_at', o.expires_at, 'only_me', not o.to_all and cardinality(o.emails) = 1, 'clash', private.shift_clash(me, v)) order by v.day, v.start_time)
      from public.shift_offers o join public.schedule_events v on v.id = o.event_id where o.status = 'open' and private.shift_open_to(o, v, me)), '[]'::jsonb));
end $$;
create or replace function private.shift_open_to(o public.shift_offers, v public.schedule_events, p_email text) returns boolean
language sql stable security definer set search_path = '' as $$
  select o.status = 'open' and o.expires_at > now() and (private.shift_item(v) ->> 'starts')::timestamptz > now() and not p_email = any (o.declined) and not private.shift_has(p_email, v)
    and (p_email = any (o.emails) or (o.to_all and exists (select 1 from public.staff s where s.email = p_email and s.active and s.role = 'instructor')))
$$;

create or replace function public.shift_answer(p_events bigint[], p_answer text, p_note text) returns integer
language plpgsql security definer set search_path = '' as $$
declare me text := private.shift_guard(); v public.schedule_events; e bigint; n int := 0;
begin
  if p_answer is null or p_answer not in ('confirmed', 'problem') then raise exception 'Choose Confirm or Report a problem.'; end if;
  if p_answer = 'problem' and length(trim(coalesce(p_note, ''))) < 3 then raise exception 'Say what''s wrong, so the office can fix it.'; end if;
  if coalesce(cardinality(p_events), 0) = 0 or cardinality(p_events) > 100 then raise exception 'Choose at least one shift.'; end if;
  foreach e in array p_events loop
    v := private.shift_live(e);
    if not private.shift_has(me, v) then raise exception 'That shift isn''t yours any more. Refresh the page.'; end if;
    insert into public.shift_people (event_id, email, answer, answer_snap, answer_note, answered_at, answered_by) values (e, me, p_answer, private.shift_snap(v), nullif(left(trim(p_note), 500), ''), now(), me)
      on conflict (event_id, email) do update set answer = excluded.answer, answer_snap = excluded.answer_snap, answer_note = excluded.answer_note, answered_at = now(), answered_by = me;
    if p_answer = 'problem' then perform private.shift_office('problem', v, private.shift_full(me), p_note); end if;
    n := n + 1;
  end loop;
  return n;
end $$;

create or replace function public.shift_drop(p_event bigint, p_reason text) returns void
language plpgsql security definer set search_path = '' as $$
declare me text := private.shift_guard(); v public.schedule_events := private.shift_live(p_event, true); nm text := private.shift_name(me);
begin
  if not private.shift_has(me, v) then raise exception 'That shift isn''t yours any more. Refresh the page.'; end if;
  if (private.shift_item(v) ->> 'starts')::timestamptz <= now() then raise exception 'That shift already started. Call the office at (408) 256-1347.'; end if;
  if private.shift_clocked(me, p_event) then raise exception 'You already clocked in for that shift.'; end if;
  perform private.shift_swap(v, nm, null);
  perform private.shift_move(v, 'drop', nm, me, null, null, p_reason, me, 'needed');
  delete from public.shift_people where event_id = p_event and email = me;
  perform private.shift_office('drop', v, private.shift_full(me), p_reason);
  insert into public.activity_log (user_email, action, student_name, details) values (me, 'Shift dropped', v.title || ' on ' || to_char(v.day, 'Mon DD, YYYY'), nm);
end $$;

create or replace function public.shift_claim(p_offer bigint) returns void
language plpgsql security definer set search_path = '' as $$
declare me text := private.shift_guard(); o public.shift_offers; v public.schedule_events; nm text := private.shift_name(me); c text;
begin
  select * into o from public.shift_offers where id = p_offer for update;
  if o.id is null or o.status <> 'open' then raise exception 'Someone already picked up that shift, or the offer was withdrawn.'; end if;
  v := private.shift_live(o.event_id, true);
  if not private.shift_open_to(o, v, me) then raise exception 'That offer isn''t open to you any more.'; end if;
  if nm is null then raise exception 'Your account has no name yet. Ask an admin to add it.'; end if;
  c := private.shift_clash(me, v); if c is not null then raise exception 'You already have "%" at that time.', c; end if;
  perform private.shift_swap(v, null, nm);
  select * into v from public.schedule_events where id = v.id;
  update public.shift_offers set status = 'taken', taken_by = me, taken_at = now() where id = o.id;
  perform private.shift_move(v, 'claim', null, null, nm, me, null, me, null); perform private.shift_covered(v.id);
  insert into public.shift_people (event_id, email, answer, answer_snap, answered_at, answered_by) values (v.id, me, 'confirmed', private.shift_snap(v), now(), me)
    on conflict (event_id, email) do update set answer = 'confirmed', answer_snap = excluded.answer_snap, answer_note = null, answered_at = now(), answered_by = me;
  perform private.shift_office('claim', v, private.shift_full(me), null);
  insert into public.activity_log (user_email, action, student_name, details) values (me, 'Shift picked up', v.title || ' on ' || to_char(v.day, 'Mon DD, YYYY'), nm);
end $$;
create or replace function public.shift_decline(p_offer bigint) returns void
language plpgsql security definer set search_path = '' as $$
declare me text := private.shift_guard(); o public.shift_offers; v public.schedule_events;
begin
  select * into o from public.shift_offers where id = p_offer and status = 'open' for update;
  if o.id is null then return; end if;
  select * into v from public.schedule_events where id = o.event_id;
  if not private.shift_open_to(o, v, me) then return; end if;
  update public.shift_offers set declined = declined || me where id = o.id;
  if not o.to_all and o.emails <@ (o.declined || me) then perform private.shift_office('decline', v, private.shift_full(me), null); end if;   -- nobody left to say yes
end $$;
create or replace function public.shift_contact(p_phone text, p_text_ok boolean) returns void
language plpgsql security definer set search_path = '' as $$
declare me text := private.shift_guard(); d text := regexp_replace(coalesce(p_phone, ''), '\D', '', 'g');
begin
  if length(d) = 11 and left(d, 1) = '1' then d := substr(d, 2); end if;
  if d <> '' and length(d) <> 10 then raise exception 'Enter a 10-digit mobile number.'; end if;
  if coalesce(p_text_ok, false) and d = '' then raise exception 'Enter your mobile number to get texts.'; end if;
  insert into public.time_people (email, phone, text_ok) values (me, nullif(d, ''), coalesce(p_text_ok, false)) on conflict (email) do update set phone = excluded.phone, text_ok = excluded.text_ok, updated_at = now();
end $$;

-- ---------------------------------------------------------------- the office (edit access to Schedule)
create or replace function public.shift_board(p_from date, p_to date) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  perform private.shift_guard(true);
  if p_from is null or p_to is null or p_to - p_from > 92 then raise exception 'Choose a shorter period.'; end if;
  return (with who as materialized (select s.email, coalesce(nullif(trim(s.full_name), ''), s.email) nm, lower(private.shift_name(s.email)) k, s.role, coalesce(t.text_ok and t.phone is not null, false) txt from public.staff s left join public.time_people t on t.email = s.email where s.active),
    ev as materialized (select v, private.shift_item(v) i, private.shift_snap(v) snap from public.schedule_events v where v.day >= (now() at time zone 'America/Los_Angeles')::date - 1 and v.start_time is not null and v.end_time is not null and v.kind <> 'event')
  select jsonb_build_object('now', now(), 'cfg', private.shift_cfg(),
    'people', coalesce((select jsonb_agg(jsonb_build_object('email', email, 'name', nm, 'role', role, 'text', txt) order by (role <> 'instructor'), lower(nm)) from who), '[]'::jsonb),
    'rows', coalesce((select jsonb_agg(ev.i || jsonb_build_object('who', n, 'email', w.email, 'text', w.txt, 'note', case when p.answer_snap = ev.snap then p.answer_note end, 'told_at', p.told_at, 'answered_by', p.answered_by,
        'state', case when w.email is null then 'nolink' when p.answer_snap = ev.snap then p.answer when p.told_snap = ev.snap then 'waiting' when p.event_id is not null and coalesce(p.told_snap, p.answer_snap) is not null then 'changed' else 'new' end) order by ev.i ->> 'starts', n)
      from ev cross join lateral unnest(private.shift_split((ev.v).instructor)) n left join lateral (select * from who where k = lower(n) limit 1) w on true left join public.shift_people p on p.event_id = (ev.v).id and p.email = w.email
      where (ev.v).day between p_from and p_to and (ev.i ->> 'ends')::timestamptz > now()), '[]'::jsonb),
    'empty', coalesce((select jsonb_agg(ev.i order by ev.i ->> 'starts') from ev where private.shift_split((ev.v).instructor) = '{}' and (ev.i ->> 'starts')::timestamptz > now()), '[]'::jsonb),
    'drops', coalesce((select jsonb_agg(ev.i || jsonb_build_object('move', m.id, 'mode', m.mode, 'from', m.from_name, 'reason', m.reason, 'at', m.at) order by ev.i ->> 'starts') from public.shift_moves m join ev on (ev.v).id = m.event_id where m.cover = 'needed' and (ev.i ->> 'ends')::timestamptz > now()), '[]'::jsonb),
    'offers', coalesce((select jsonb_agg(ev.i || jsonb_build_object('offer', o.id, 'to_all', o.to_all, 'names', (select jsonb_agg(private.shift_full(e)) from unnest(o.emails) e), 'declined', (select jsonb_agg(private.shift_full(e)) from unnest(o.declined) e), 'expires_at', o.expires_at,
        'status', case when o.status = 'open' and (o.expires_at <= now() or (ev.i ->> 'starts')::timestamptz <= now()) then 'expired' else o.status end, 'taken_by', private.shift_full(o.taken_by), 'note', o.note) order by o.id desc)
      from public.shift_offers o join ev on (ev.v).id = o.event_id where o.status <> 'closed'), '[]'::jsonb),
    'problems', (select count(*) from ev join public.shift_people p on p.event_id = (ev.v).id and p.answer = 'problem' and p.answer_snap = ev.snap where (ev.i ->> 'ends')::timestamptz > now() and private.shift_has(p.email, ev.v)),
    'history', coalesce((select jsonb_agg(to_jsonb(m) order by m.id desc) from (select * from public.shift_moves order by id desc limit 100) m), '[]'::jsonb),
    'notices', coalesce((select jsonb_agg(jsonb_build_object('id', n.id, 'to', coalesce(private.shift_full(n.email), n.email), 'kind', n.kind, 'count', jsonb_array_length(n.data -> 'shifts'), 'status', n.status, 'info', n.info, 'at', n.created_at) order by n.id desc)
      from (select * from public.shift_notices order by id desc limit 60) n), '[]'::jsonb)));
end $$;

-- Tells people about their shifts: one message each, however many shifts. p_kind: assigned or reminder.
create or replace function public.shift_notify(p_items jsonb, p_kind text) returns integer
language plpgsql security definer set search_path = '' as $$
declare x record; n int := 0;
begin
  perform private.shift_guard(true);
  if p_kind is null or p_kind not in ('assigned', 'reminder') then raise exception 'Unknown message.'; end if;
  if jsonb_typeof(p_items) is distinct from 'array' or jsonb_array_length(p_items) not between 1 and 300 then raise exception 'Choose at least one shift.'; end if;
  for x in select s.email, jsonb_agg(private.shift_item(v) order by v.day, v.start_time) shifts, array_agg(v.id) ids
    from (select distinct (j ->> 'id')::bigint id, j ->> 'email' email from jsonb_array_elements(p_items) j) i join public.schedule_events v on v.id = i.id join public.staff s on s.email = i.email and s.active
    where private.shift_has(s.email, v) and v.start_time is not null and v.end_time is not null and (private.shift_item(v) ->> 'ends')::timestamptz > now() group by s.email loop
    perform private.shift_tell(x.email, p_kind, jsonb_build_object('shifts', x.shifts));
    insert into public.shift_people (event_id, email, told_at, told_snap) select v.id, x.email, now(), private.shift_snap(v) from public.schedule_events v where v.id = any (x.ids)
      on conflict (event_id, email) do update set told_at = now(), told_snap = excluded.told_snap;
    n := n + 1;
  end loop;
  if n = 0 then raise exception 'Nobody to tell: those people have no strmera account, or the shifts changed. Refresh the page.'; end if;
  return n;
end $$;
create or replace function public.shift_confirm_for(p_event bigint, p_email text) returns void
language plpgsql security definer set search_path = '' as $$
declare me text := private.shift_guard(true); v public.schedule_events := private.shift_live(p_event);
begin
  if not private.shift_has(p_email, v) then raise exception 'They aren''t on that shift any more. Refresh the page.'; end if;
  insert into public.shift_people (event_id, email, answer, answer_snap, answered_at, answered_by) values (p_event, p_email, 'confirmed', private.shift_snap(v), now(), me)
    on conflict (event_id, email) do update set answer = 'confirmed', answer_snap = excluded.answer_snap, answer_note = null, answered_at = now(), answered_by = me;
  insert into public.activity_log (user_email, action, student_name, details) values (me, 'Shift confirmed for', v.title || ' on ' || to_char(v.day, 'Mon DD, YYYY'), private.shift_full(p_email));
end $$;

create or replace function public.shift_offer(p_event bigint, p_emails text[], p_hours numeric, p_note text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare me text := private.shift_guard(true); v public.schedule_events := private.shift_live(p_event, true); al boolean := p_emails is null; l text[]; busy text[]; o bigint; ex timestamptz; st timestamptz := (private.shift_item(v) ->> 'starts')::timestamptz; e text;
begin
  if st <= now() then raise exception 'That shift already started.'; end if;
  if p_hours is null or p_hours not between 1 and 336 then raise exception 'Choose how long the offer stays open.'; end if;
  ex := least(now() + make_interval(mins => (p_hours * 60)::int), st);
  select coalesce(array_agg(s.email) filter (where private.shift_clash(s.email, v) is null), '{}'), coalesce(array_agg(private.shift_full(s.email)) filter (where private.shift_clash(s.email, v) is not null), '{}') into l, busy
    from public.staff s where s.active and not private.shift_has(s.email, v) and private.shift_name(s.email) is not null and (case when al then s.role = 'instructor' else s.email = any (p_emails) end);
  if cardinality(l) = 0 then raise exception '%', case when cardinality(busy) > 0 then 'They already have another shift at that time: ' || array_to_string(busy, ', ') || '.' when al then 'No instructor has a strmera account yet. Add them on Staff & permissions first.' else 'Choose at least one person.' end; end if;
  update public.shift_offers set status = 'closed' where event_id = p_event and status = 'open';      -- a new offer replaces the old one
  insert into public.shift_offers (event_id, to_all, emails, note, expires_at, created_by) values (p_event, al, case when al then '{}'::text[] else l end, nullif(left(trim(p_note), 300), ''), ex, me) returning id into o;
  foreach e in array l loop
    perform private.shift_tell(e, 'offer', jsonb_build_object('shifts', jsonb_build_array(private.shift_item(v)), 'expires_at', ex, 'note', nullif(left(trim(p_note), 300), '')));
  end loop;
  insert into public.activity_log (user_email, action, student_name, details) values (me, 'Shift offered', v.title || ' on ' || to_char(v.day, 'Mon DD, YYYY'), case when al then 'All instructors' else cardinality(l) || ' chosen' end);
  return jsonb_build_object('offered', cardinality(l), 'busy', to_jsonb(busy));
end $$;
create or replace function public.shift_offer_close(p_offer bigint) returns void
language plpgsql security definer set search_path = '' as $$
begin
  perform private.shift_guard(true);
  update public.shift_offers set status = 'closed' where id = p_offer and status = 'open';
  if not found then raise exception 'That offer was already picked up or withdrawn.'; end if;
end $$;

-- Takes a person off a shift for them: reassign to someone, open (offer to all instructors) or unassign (cover later). Nothing is deleted.
create or replace function public.shift_override(p_event bigint, p_name text, p_mode text, p_to text, p_hours numeric, p_reason text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare me text := private.shift_guard(true); v public.schedule_events := private.shift_live(p_event, true); nm text; em text; tn text; c text; told boolean; r jsonb := '{}'::jsonb;
begin
  if p_mode is null or p_mode not in ('reassign', 'unassign', 'open') then raise exception 'Choose what should happen with the shift.'; end if;
  select n into nm from unnest(private.shift_split(v.instructor)) n where lower(n) = lower(trim(p_name));
  if nm is null then raise exception 'They aren''t on that shift any more. Refresh the page.'; end if;
  select s.email into em from public.staff s where s.active and lower(private.shift_name(s.email)) = lower(nm) limit 1;
  if em is not null and private.shift_clocked(em, p_event) then raise exception '% already clocked in for that shift.', nm; end if;
  if p_mode = 'reassign' then
    tn := private.shift_name(p_to);
    if tn is null or not exists (select 1 from public.staff where email = p_to and active) then raise exception 'Choose who takes the shift.'; end if;
    if private.shift_has(p_to, v) then raise exception '% is already on that shift.', tn; end if;
    c := private.shift_clash(p_to, v); if c is not null then raise exception '% already has "%" at that time.', tn, c; end if;
  end if;
  perform private.shift_swap(v, nm, tn);
  perform private.shift_move(v, p_mode, nm, em, tn, case when tn is not null then p_to end, p_reason, me, case when p_mode <> 'reassign' then 'needed' end);
  if em is not null then
    delete from public.shift_people where event_id = p_event and email = em;
    perform private.shift_tell(em, 'removed', jsonb_build_object('shifts', jsonb_build_array(private.shift_item(v)), 'note', nullif(left(trim(p_reason), 300), '')));
  end if;
  select * into v from public.schedule_events where id = p_event;
  if p_mode = 'reassign' then
    perform private.shift_tell(p_to, 'assigned', jsonb_build_object('shifts', jsonb_build_array(private.shift_item(v))));
    insert into public.shift_people (event_id, email, told_at, told_snap) values (p_event, p_to, now(), private.shift_snap(v)) on conflict (event_id, email) do update set told_at = now(), told_snap = excluded.told_snap, answer = null, answer_snap = null, answer_note = null;
  elsif p_mode = 'open' then r := public.shift_offer(p_event, null, p_hours, null); end if;
  insert into public.activity_log (user_email, action, student_name, details) values (me, 'Shift changed by office', v.title || ' on ' || to_char(v.day, 'Mon DD, YYYY'), nm || ' → ' || coalesce(tn, case p_mode when 'open' then 'open shift' else 'needs cover' end));
  return r;
end $$;
-- Puts someone on a shift that has nobody, or that was dropped.
create or replace function public.shift_assign(p_event bigint, p_email text) returns void
language plpgsql security definer set search_path = '' as $$
declare me text := private.shift_guard(true); v public.schedule_events := private.shift_live(p_event, true); tn text := private.shift_name(p_email); c text;
begin
  if tn is null or not exists (select 1 from public.staff where email = p_email and active) then raise exception 'Choose who takes the shift.'; end if;
  if private.shift_has(p_email, v) then raise exception '% is already on that shift.', tn; end if;
  c := private.shift_clash(p_email, v); if c is not null then raise exception '% already has "%" at that time.', tn, c; end if;
  perform private.shift_swap(v, null, tn); perform private.shift_covered(p_event);
  update public.shift_offers set status = 'closed' where event_id = p_event and status = 'open';
  select * into v from public.schedule_events where id = p_event;
  perform private.shift_move(v, 'reassign', null, null, tn, p_email, null, me, null);
  perform private.shift_tell(p_email, 'assigned', jsonb_build_object('shifts', jsonb_build_array(private.shift_item(v))));
  insert into public.shift_people (event_id, email, told_at, told_snap) values (p_event, p_email, now(), private.shift_snap(v)) on conflict (event_id, email) do update set told_at = now(), told_snap = excluded.told_snap, answer = null, answer_snap = null, answer_note = null;
end $$;
create or replace function public.shift_no_cover(p_move bigint) returns void
language plpgsql security definer set search_path = '' as $$
begin
  perform private.shift_guard(true);
  update public.shift_moves set cover = 'done' where id = p_move and cover = 'needed';
end $$;
create or replace function public.shift_config_save(p jsonb) returns void
language plpgsql security definer set search_path = '' as $$
declare me text := private.shift_guard(true); v jsonb; em text := lower(trim(coalesce(p ->> 'office_email', '')));
begin
  if em <> '' and em !~ '^[^@\s,;]+@[^@\s,;]+\.[^@\s,;]+$' then raise exception 'Enter one email address for the office.'; end if;
  v := jsonb_build_object('office_email', em, 'remind24', coalesce((p ->> 'remind24')::boolean, false), 'remind1', coalesce((p ->> 'remind1')::boolean, false));
  insert into public.settings (key, value) values ('shifts', v) on conflict (key) do update set value = excluded.value, updated_at = now();
  insert into public.activity_log (user_email, action, details) values (me, 'Shift settings changed', v::text);
end $$;

-- ---------------------------------------------------------------- changes made straight on the Schedule
-- Someone who was told about a shift, or confirmed it, hears about it when it's removed or given to someone else. Never blocks the Schedule.
-- (Removing is caught BEFORE, while shift_people still exists; returning old lets the removal go ahead.)
create or replace function private.shift_schedule_changed() returns trigger
language plpgsql security definer set search_path = '' as $$
declare p record; i jsonb;
begin
  if coalesce(current_setting('calace.shift_swap', true), '') = '1' or private.shift_state() = 'off' then return old; end if;
  if tg_op = 'UPDATE' and old.instructor is not distinct from new.instructor then return old; end if;
  if old.start_time is null or old.end_time is null then return old; end if;
  i := private.shift_item(old);
  if (i ->> 'starts')::timestamptz > now() then
    for p in select * from public.shift_people where event_id = old.id loop
      if private.shift_has(p.email, old) and (tg_op = 'DELETE' or not private.shift_has(p.email, new)) then
        perform private.shift_tell(p.email, case when tg_op = 'DELETE' then 'cancelled' else 'removed' end, jsonb_build_object('shifts', jsonb_build_array(i)));
        if tg_op = 'UPDATE' then delete from public.shift_people where event_id = old.id and email = p.email; end if;
      end if;
    end loop;
  end if;
  if tg_op = 'UPDATE' and exists (select 1 from unnest(private.shift_split(new.instructor)) n where not lower(n) = any (select lower(x) from unnest(private.shift_split(old.instructor)) x)) then
    perform private.shift_covered(new.id);
    update public.shift_offers set status = 'closed' where event_id = new.id and status = 'open';
  end if;
  return old;
exception when others then raise warning 'shift notice: %', sqlerrm; return old;
end $$;
drop trigger if exists schedule_events_shift_upd on public.schedule_events;
create trigger schedule_events_shift_upd after update on public.schedule_events for each row execute function private.shift_schedule_changed();
drop trigger if exists schedule_events_shift_del on public.schedule_events;
create trigger schedule_events_shift_del before delete on public.schedule_events for each row execute function private.shift_schedule_changed();

-- ---------------------------------------------------------------- sending (the shifts function, every minute when something is waiting)
insert into private.job_tokens (name, token) values ('shift_notices', encode(extensions.gen_random_bytes(24), 'hex')) on conflict (name) do nothing;
create or replace function public.shift_notices_take(p_token text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare r jsonb;
begin
  if not exists (select 1 from private.job_tokens where name = 'shift_notices' and token = p_token) then raise exception 'Not allowed.'; end if;
  update public.shift_notices set status = 'failed', info = 'Stopped halfway; it may or may not have arrived', done_at = now() where status = 'sending' and taken_at < now() - interval '10 minutes';
  update public.shift_notices set status = 'skipped', info = 'Not sent in time', done_at = now() where status = 'pending' and created_at < now() - interval '12 hours';
  if private.shift_state() = 'off' then return '[]'::jsonb; end if;
  with t as (update public.shift_notices set status = 'sending', taken_at = now() where id in (select id from public.shift_notices where status = 'pending' order by id limit 15 for update skip locked) returning *)
  select coalesce(jsonb_agg(jsonb_build_object('id', t.id, 'email', t.email, 'kind', t.kind, 'data', t.data, 'name', private.shift_full(t.email), 'phone', case when p.text_ok and t.kind not like 'office\_%' then p.phone end) order by t.id), '[]'::jsonb) into r
    from t left join public.time_people p on p.email = t.email;
  return r;
end $$;
create or replace function public.shift_notice_done(p_token text, p_id bigint, p_ok boolean, p_info text) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not exists (select 1 from private.job_tokens where name = 'shift_notices' and token = p_token) then raise exception 'Not allowed.'; end if;
  update public.shift_notices set status = case when p_ok then 'sent' else 'failed' end, info = left(p_info, 300), done_at = now() where id = p_id and status = 'sending';
end $$;
create or replace function private.shift_tick() returns integer
language plpgsql security definer set search_path = '' as $$
declare cfg jsonb := private.shift_cfg(); x record; d date := (now() at time zone 'America/Los_Angeles')::date; n int;
begin
  if private.shift_state() = 'off' then return 0; end if;
  if (cfg ->> 'remind24')::boolean or (cfg ->> 'remind1')::boolean then
    for x in select s.email, t.id, t.starts, v from public.staff s cross join lateral private.time_shifts(s.email, d, d + 1) t join public.schedule_events v on v.id = t.id where s.active and t.kind <> 'event' and t.starts > now() loop
      if x.starts <= now() + interval '1 hour' then
        if (cfg ->> 'remind1')::boolean then perform private.shift_tell(x.email, 'reminder', jsonb_build_object('shifts', jsonb_build_array(private.shift_item(x.v))), concat_ws(':', 'r1', x.id, x.email, x.starts)); end if;
      elsif x.starts <= now() + interval '24 hours' and (cfg ->> 'remind24')::boolean then
        perform private.shift_tell(x.email, 'reminder', jsonb_build_object('shifts', jsonb_build_array(private.shift_item(x.v))), concat_ws(':', 'r24', x.id, x.email, x.starts));
      end if;
    end loop;
  end if;
  select count(*) into n from public.shift_notices where status = 'pending';
  if n > 0 then
    perform net.http_post(url := 'https://gtltpewsxxycrmnnhqum.supabase.co/functions/v1/shifts/run',
      headers := jsonb_build_object('Content-Type', 'application/json', 'x-job-token', (select token from private.job_tokens where name = 'shift_notices')), body := '{}'::jsonb, timeout_milliseconds := 60000);
  end if;
  return n;
end $$;

do $$ declare f record; begin
  for f in select p.oid::regprocedure::text sig, n.nspname sch, p.proname nm from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where (n.nspname in ('public', 'private') and p.proname like 'shift\_%') or (n.nspname = 'private' and p.proname = 'time_shifts') loop
    execute format('revoke all on function %s from public, anon, authenticated', f.sig);
    if f.nm in ('shift_notices_take', 'shift_notice_done') then execute format('grant execute on function %s to service_role', f.sig);
    elsif f.sch = 'public' then execute format('grant execute on function %s to authenticated', f.sig); end if;
  end loop;
end $$;
select cron.schedule('shift-notices', '* * * * *', 'select private.shift_tick()');
