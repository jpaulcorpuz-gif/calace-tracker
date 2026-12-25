-- Dec 24 follow-up, parts 3-6: the Instructor Portal.
--  * Instructors are assigned in a classroom's Class Members, from the active staff list. What they can open follows those assignments:
--    class_access rows of instructors are now kept by the database. CDPH reviewers keep their own list.
--  * The Schedule: an instructor reads only entries with their own name on them.
--  * Availability works on its own (it needs the Time Clock, not Shifts).
-- Safe to run more than once.

-- ---------------------------------------------------------------- 1. assignments
alter table public.lms_members alter column reason set default '';

create or replace function private.sync_instructor(p_email text) returns void
language sql security definer set search_path = '' as $$
  with want as (
    select distinct lower(m.email) as email, r.cohort_id, nullif(r.track, 'in_person') as track
      from public.lms_members m join public.lms_classrooms r on r.id = m.classroom_id and r.status in ('active', 'archived')
      join public.staff s on s.email = lower(m.email) and s.role = 'instructor'
     where m.kind = 'instructor' and m.removed_at is null and lower(m.email) = lower(p_email)),
  gone as (delete from public.class_access a where a.email = lower(p_email) and not exists (select 1 from public.reviewers v where v.email = a.email)
     and not exists (select 1 from want w where w.cohort_id = a.cohort_id and w.track is not distinct from a.track) returning 1)
  insert into public.class_access (email, cohort_id, track) select email, cohort_id, track from want
    where not exists (select 1 from public.class_access a where a.email = want.email and a.cohort_id = want.cohort_id and a.track is not distinct from want.track)
  on conflict do nothing
$$;

-- Adding an instructor: always a person on the staff list, with the name and email from their staff record, once per classroom.
create or replace function private.guard_lms_instructor() returns trigger
language plpgsql security definer set search_path = '' as $$
declare s public.staff; r public.lms_classrooms;
begin
  if new.kind <> 'instructor' then
    if tg_op = 'INSERT' and coalesce(trim(new.reason), '') = '' then raise exception 'Add the reason.'; end if;
    return new;
  end if;
  if tg_op = 'UPDATE' and pg_trigger_depth() > 1 then return new; end if;   -- following a change to the staff record or the classroom
  if coalesce(private.current_email(), '') <> '' and not private.is_admin() then raise exception 'Only an admin can change a classroom''s instructors.'; end if;
  if tg_op = 'UPDATE' and new.removed_at is not null then return new; end if;
  if tg_op = 'UPDATE' and new.email is not distinct from old.email and new.classroom_id is not distinct from old.classroom_id and old.removed_at is null then return new; end if;
  select * into s from public.staff where email = lower(trim(coalesce(new.email, ''))) and role = 'instructor' and active;
  if s.email is null then raise exception 'Choose an active instructor from the staff list.'; end if;
  if s.email !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' then raise exception 'This instructor has no work email. Add it on Staff & permissions first.'; end if;
  select * into r from public.lms_classrooms where id = new.classroom_id;
  if r.id is null then raise exception 'Choose the classroom.'; end if;
  if exists (select 1 from public.lms_members m where m.classroom_id = r.id and m.kind = 'instructor' and m.removed_at is null and lower(m.email) = s.email and m.id is distinct from new.id) then
    raise exception '% is already assigned to this classroom.', coalesce(nullif(trim(s.full_name), ''), s.email); end if;
  new.email := s.email; new.name := coalesce(nullif(trim(s.full_name), ''), s.email); new.cohort_id := r.cohort_id; new.track := nullif(r.track, 'in_person'); new.reason := coalesce(new.reason, '');
  return new;
end $$;
drop trigger if exists lms_members_instructor on public.lms_members;
create trigger lms_members_instructor before insert or update on public.lms_members for each row execute function private.guard_lms_instructor();
create unique index if not exists lms_members_one_instructor on public.lms_members (classroom_id, lower(email)) where kind = 'instructor' and removed_at is null and classroom_id is not null and email is not null;

-- The log: no trailing dot when there is no reason.
create or replace function private.log_lms_member() returns trigger
language plpgsql security definer set search_path = '' as $$
declare s public.students; c public.cohorts; who text;
begin
  select * into c from public.cohorts where id = new.cohort_id;
  if new.student_id is not null then select * into s from public.students where id = new.student_id; end if;
  who := coalesce(s.first_name || ' ' || s.last_name, new.name);
  if tg_op = 'INSERT' then
    insert into public.activity_log (user_email, action, student_id, student_name, details)
    values (private.actor(), 'LMS member added', new.student_id, case when s.id is not null then s.last_name || ', ' || s.first_name end,
      initcap(new.kind) || ' ' || who || ' added to ' || to_char(c.start_date, 'Mon DD, YYYY') || coalesce(' · ' || nullif(trim(new.reason), ''), ''));
  elsif new.removed_at is not null and old.removed_at is null then
    new.removed_by := private.actor();
    insert into public.activity_log (user_email, action, student_id, student_name, details)
    values (private.actor(), 'LMS member removed', new.student_id, case when s.id is not null then s.last_name || ', ' || s.first_name end,
      initcap(new.kind) || ' ' || who || ' removed from ' || to_char(c.start_date, 'Mon DD, YYYY') || coalesce(' · ' || new.removed_reason, ''));
  end if;
  return new;
end $$;

-- Whatever changes an assignment (the member, the classroom, the staff record) updates what the instructor can open.
create or replace function private.sync_instructor_member() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if tg_op <> 'INSERT' and old.kind = 'instructor' and old.email is not null then perform private.sync_instructor(old.email); end if;
  if tg_op <> 'DELETE' and new.kind = 'instructor' and new.email is not null then perform private.sync_instructor(new.email); end if;
  return null;
end $$;
drop trigger if exists lms_members_sync on public.lms_members;
create trigger lms_members_sync after insert or update or delete on public.lms_members for each row execute function private.sync_instructor_member();

create or replace function private.sync_instructor_room() returns trigger
language plpgsql security definer set search_path = '' as $$
declare e text;
begin
  if new.cohort_id is distinct from old.cohort_id or new.track is distinct from old.track then
    update public.lms_members set cohort_id = new.cohort_id, track = nullif(new.track, 'in_person') where classroom_id = new.id and kind = 'instructor' and removed_at is null;
  end if;
  for e in select distinct email from public.lms_members where classroom_id = new.id and kind = 'instructor' and removed_at is null and email is not null loop perform private.sync_instructor(e); end loop;
  return null;
end $$;
drop trigger if exists lms_classrooms_sync on public.lms_classrooms;
create trigger lms_classrooms_sync after update of status, cohort_id, track on public.lms_classrooms for each row execute function private.sync_instructor_room();

create or replace function private.sync_instructor_staff() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if tg_op = 'DELETE' then
    update public.lms_members set removed_at = now(), removed_reason = 'Removed from staff' where kind = 'instructor' and removed_at is null and lower(email) = old.email;
    return null;
  end if;
  if new.email is distinct from old.email or new.full_name is distinct from old.full_name then
    update public.lms_members set email = new.email, name = coalesce(nullif(trim(new.full_name), ''), new.email) where kind = 'instructor' and removed_at is null and lower(email) = old.email;
  end if;
  if new.role is distinct from old.role and 'instructor' in (new.role, old.role) then perform private.sync_instructor(new.email); end if;
  return null;
end $$;
drop trigger if exists staff_sync_classes on public.staff;
create trigger staff_sync_classes after update or delete on public.staff for each row execute function private.sync_instructor_staff();

-- The old list on Staff & permissions stays for CDPH reviewers only.
create or replace function public.class_access_save(p_email text, p_rows jsonb) returns void
language plpgsql security definer set search_path = '' as $$
declare em text := lower(trim(coalesce(p_email, ''))); nm text; was text; now_ text;
begin
  if not private.is_admin() then raise exception 'Only an admin can assign start dates.'; end if;
  if exists (select 1 from public.staff where email = em and role = 'instructor') then raise exception 'Instructors are assigned in the classroom now: open it and go to Class Members.'; end if;
  select full_name into nm from public.reviewers where email = em;
  if nm is null then raise exception 'Only CDPH reviewers are assigned to start dates here.'; end if;
  if jsonb_typeof(coalesce(p_rows, '[]'::jsonb)) <> 'array' then raise exception 'Choose the start dates again.'; end if;
  if exists (select 1 from jsonb_array_elements(p_rows) x left join public.cohorts c on c.id = (x ->> 'cohort_id')::bigint
             where c.id is null or (c.program = 'in_person' and coalesce(x ->> 'track', 'in_person') <> 'in_person') or (c.program <> 'in_person' and x ->> 'track' = 'in_person')) then raise exception 'That start date and schedule don''t go together.'; end if;
  was := (select string_agg(to_char(c.start_date, 'YYYY-MM-DD') || coalesce(' ' || a.track, ''), ', ' order by c.start_date, a.track) from public.class_access a join public.cohorts c on c.id = a.cohort_id where a.email = em);
  delete from public.class_access where email = em;
  insert into public.class_access (email, cohort_id, track) select distinct em, (x ->> 'cohort_id')::bigint, nullif(x ->> 'track', '') from jsonb_array_elements(p_rows) x;
  now_ := (select string_agg(to_char(c.start_date, 'YYYY-MM-DD') || coalesce(' ' || a.track, ''), ', ' order by c.start_date, a.track) from public.class_access a join public.cohorts c on c.id = a.cohort_id where a.email = em);
  if was is distinct from now_ then insert into public.activity_log (user_email, action, student_name, field, old_value, new_value) values (private.actor(), 'Assigned start dates changed', nm, 'class_access', coalesce(was, 'none'), coalesce(now_, 'none')); end if;
end $$;

-- Assignments made the old way: carried over when exactly one classroom matches; the rest go to the log for the office to look at.
do $$ declare a record; n int; room bigint; begin
  for a in select x.*, s.full_name, c.start_date, c.program from public.class_access x join public.staff s on s.email = x.email and s.role = 'instructor' join public.cohorts c on c.id = x.cohort_id
      where not exists (select 1 from public.lms_members m join public.lms_classrooms r on r.id = m.classroom_id and r.status in ('active', 'archived') where m.kind = 'instructor' and m.removed_at is null and lower(m.email) = x.email and r.cohort_id = x.cohort_id and (x.track is null or r.track = x.track)) loop
    select count(*), min(r.id) into n, room from public.lms_classrooms r where r.status in ('active', 'archived') and r.cohort_id = a.cohort_id and (r.track = a.track or (a.track is null and r.track = 'in_person'));
    if n = 1 and exists (select 1 from public.staff where email = a.email and active) then
      insert into public.lms_members (cohort_id, track, kind, name, email, reason, classroom_id) values (a.cohort_id, a.track, 'instructor', a.full_name, a.email, 'Carried over from Assigned start dates', room);
    else
      insert into public.activity_log (user_email, action, student_name, details) values ('Tracker', 'Instructor assignment to review', a.full_name,
        'Was assigned to the ' || to_char(a.start_date, 'Mon DD, YYYY') || coalesce(' ' || a.track, '') || ' start date. ' || case when n = 0 then 'It has no classroom' else n || ' classrooms match' end || ', so it wasn''t carried over. Assign them in the classroom''s Class Members.');
    end if;
  end loop;
  perform private.sync_instructor(email) from public.staff where role = 'instructor';
end $$;

-- ---------------------------------------------------------------- 2. an instructor's own schedule
create or replace function private.my_schedule_name() returns text
language sql stable security definer set search_path = '' as $$ select lower(private.shift_name(private.current_email())) $$;
create or replace function private.on_schedule(p_instructor text, p_name text) returns boolean
language sql immutable security definer set search_path = '' as $$ select p_name is not null and exists (select 1 from unnest(private.shift_split(p_instructor)) n where lower(n) = p_name) $$;
revoke all on function private.my_schedule_name(), private.on_schedule(text, text) from public, anon;
grant execute on function private.my_schedule_name(), private.on_schedule(text, text) to authenticated, service_role;
revoke all on function private.sync_instructor(text), private.guard_lms_instructor(), private.sync_instructor_member(), private.sync_instructor_room(), private.sync_instructor_staff() from public, anon, authenticated;

do $$ declare t text; begin
  foreach t in array array['schedule_events', 'program_classes'] loop
    execute format('drop policy if exists "instructor reads" on public.%I', t);
    execute format('create policy "instructor reads" on public.%I as restrictive for select to authenticated using ((not (select private.is_instructor())) or private.on_schedule(instructor, (select private.my_schedule_name())))', t);
  end loop;
end $$;

-- ---------------------------------------------------------------- 3. Availability without Shifts
create or replace function private.avail_state() returns text
language sql stable security definer set search_path = '' as $$
  select case when 'off' in (private.feature_state('availability'), private.feature_state('time_clock')) then 'off'
    when 'admins' in (private.feature_state('availability'), private.feature_state('time_clock')) then 'admins' else 'on' end
$$;
-- Time-off messages follow the Availability switch; every other message still follows Shifts.
create or replace function private.shift_tell(p_email text, p_kind text, p_data jsonb, p_key text default null) returns void
language plpgsql security definer set search_path = '' as $$
declare st text := case when p_kind like '%timeoff%' then private.avail_state() else private.shift_state() end;
begin
  if st = 'off' or coalesce(trim(p_email), '') = '' then return; end if;
  insert into public.shift_notices (email, kind, data, key, status, info, done_at)
  select p_email, p_kind, p_data, p_key, case when ok then 'pending' else 'skipped' end, case when not ok then 'Testing: only admins get messages' end, case when not ok then now() end
  from (select st = 'on' or p_kind like 'office\_%' or exists (select 1 from public.staff where email = p_email and role = 'admin' and active) ok) x
  on conflict (key) do nothing;
end $$;
create or replace function public.set_feature(p_key text, p_state text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare old text := private.feature_state(p_key); v jsonb;
begin
  if not private.is_admin() then raise exception 'Only an admin can turn features on or off.'; end if;
  if p_key is null or p_key not in ('time_clock', 'shifts', 'availability', 'requirements', 'roles', 'messages', 'quizzes') then raise exception 'Unknown feature.'; end if;
  if p_state is null or p_state not in ('off', 'admins', 'on') then raise exception 'Choose Off, Admins only or On.'; end if;
  if p_key = 'roles' and p_state = 'admins' then raise exception 'Instructor and reviewer access is either Off or On.'; end if;
  if p_key = 'shifts' and p_state <> 'off' and private.feature_state('time_clock') = 'off' then raise exception 'Turn on the Time Clock first. Shifts are part of that page.'; end if;
  if p_key = 'availability' and p_state <> 'off' and private.feature_state('time_clock') = 'off' then raise exception 'Turn on the Time Clock first. Availability is part of that page.'; end if;
  insert into public.settings (key, value) values ('features', jsonb_build_object(p_key, p_state))
    on conflict (key) do update set value = public.settings.value || excluded.value, updated_at = now() returning value into v;
  if old <> p_state then
    insert into public.activity_log (user_email, action, field, old_value, new_value) values (private.actor(), 'Feature switch changed', p_key, old, p_state);
  end if;
  return v;
end $$;
-- With Shifts off, only the time-off messages go out.
create or replace function public.shift_notices_take(p_token text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare r jsonb; sh boolean := private.shift_state() <> 'off'; av boolean := private.avail_state() <> 'off';
begin
  if not exists (select 1 from private.job_tokens where name = 'shift_notices' and token = p_token) then raise exception 'Not allowed.'; end if;
  update public.shift_notices set status = 'failed', info = 'Stopped halfway; it may or may not have arrived', done_at = now() where status = 'sending' and taken_at < now() - interval '10 minutes';
  update public.shift_notices set status = 'skipped', info = 'Not sent in time', done_at = now() where status = 'pending' and created_at < now() - interval '12 hours';
  if not sh and not av then return '[]'::jsonb; end if;
  with t as (update public.shift_notices set status = 'sending', taken_at = now() where id in (select id from public.shift_notices where status = 'pending' and case when kind like '%timeoff%' then av else sh end order by id limit 15 for update skip locked) returning *)
  select coalesce(jsonb_agg(jsonb_build_object('id', t.id, 'email', t.email, 'kind', t.kind, 'data', t.data, 'name', private.shift_full(t.email), 'phone', case when p.text_ok and t.kind not like 'office\_%' then p.phone end) order by t.id), '[]'::jsonb) into r
    from t left join public.time_people p on p.email = t.email;
  return r;
end $$;
CREATE OR REPLACE FUNCTION private.shift_tick()
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare cfg jsonb := private.shift_cfg(); x record; d date := (now() at time zone 'America/Los_Angeles')::date; n int;
begin
  if private.shift_state() = 'off' and private.avail_state() = 'off' then return 0; end if;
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
end $function$;
