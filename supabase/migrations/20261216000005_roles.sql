-- Roles (Dec 14 handoff, part 8). Ships OFF: settings.features.roles (Off / On).
--  * Instructors see only the start dates an admin assigns to them (class_access). Everything else is closed by default:
--    each table has a restrictive rule for instructors, so a direct API call gets the same answer as the page.
--    They mark attendance and set deadlines; they can't change scores, members, program materials or settings.
--  * While Off, instructors get no class pages at all (they keep Time Clock, Schedule, Chat with staff, and their own email).
--  * CDPH reviewers are NOT staff. They live in their own table, have no access to any table, and read only through
--    reviewer_* functions: assigned start dates, published materials, the published Program Schedule, released E276C records.
--  * Admin, office and view-only accounts work exactly as before.

-- ---------------------------------------------------------------- tables
create table if not exists public.reviewers (
  email text primary key check (email = lower(email) and email ~ '^[^@\s]+@[^@\s]+\.[^@\s]+$'),
  full_name text not null, active boolean not null default true, expires_on date,
  must_change_password boolean not null default true, password_set_at timestamptz,
  created_by text not null default private.actor(), created_at timestamptz not null default now());
create table if not exists public.class_access (
  id bigint generated always as identity primary key, email text not null check (email = lower(email)),
  cohort_id bigint not null references public.cohorts(id) on delete cascade,
  track text check (track in ('weekday', 'weekend', 'in_person')),   -- null = every schedule of that start date
  added_by text not null default private.actor(), added_at timestamptz not null default now());
create unique index if not exists class_access_one on public.class_access (email, cohort_id, coalesce(track, ''));
create index if not exists class_access_cohort on public.class_access (cohort_id);
-- A release belongs to one signature: unlocking and signing again needs a new release.
create table if not exists public.e276c_releases (
  record_id bigint primary key references public.e276c_records(id) on delete cascade, signed_at timestamptz not null,
  released_by text not null default private.actor(), released_at timestamptz not null default now());
alter table public.reviewers enable row level security;
alter table public.class_access enable row level security;
alter table public.e276c_releases enable row level security;
revoke all on public.reviewers, public.class_access, public.e276c_releases from anon, authenticated;
grant select, insert, update, delete on public.reviewers, public.class_access, public.e276c_releases to service_role;
grant select on public.e276c_releases to authenticated;

-- ---------------------------------------------------------------- who is asking
create or replace function private.roles_on() returns boolean language sql stable security definer set search_path = '' as $$
  select private.feature_state('roles') = 'on' $$;
create or replace function private.is_instructor() returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.staff s where s.active and s.role = 'instructor' and s.email = private.current_email()) $$;
create or replace function private.is_school_staff() returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.staff s where s.active and s.role <> 'instructor' and s.email = private.current_email()) $$;
-- Is this start date and schedule assigned to this person? p_track null = any schedule of the start date.
create or replace function private.class_ok(p_email text, p_cohort bigint, p_track text) returns boolean language sql stable security definer set search_path = '' as $$
  select private.roles_on() and exists (select 1 from public.class_access a where a.email = p_email and a.cohort_id = p_cohort and (a.track is null or p_track is null or a.track = p_track)) $$;
create or replace function private.my_class(p_cohort bigint, p_track text) returns boolean language sql stable security definer set search_path = '' as $$
  select private.class_ok(private.current_email(), p_cohort, p_track) $$;
create or replace function private.student_ok(p_email text, p_student uuid) returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.students s where s.id = p_student and private.class_ok(p_email, s.cohort_id, private.chat_track(s.program, s.schedule)))
      or exists (select 1 from public.lms_members m where m.student_id = p_student and m.kind = 'student' and m.removed_at is null and m.cohort_id is not null
                 and exists (select 1 from public.class_access a where a.email = p_email and a.cohort_id = m.cohort_id and (a.track is null or m.track is null or a.track = m.track))
                 and private.roles_on()) $$;
create or replace function private.my_student(p_student uuid) returns boolean language sql stable security definer set search_path = '' as $$
  select private.student_ok(private.current_email(), p_student) $$;
create or replace function private.my_program(p_program text) returns boolean language sql stable security definer set search_path = '' as $$
  select private.roles_on() and exists (select 1 from public.class_access a join public.cohorts c on c.id = a.cohort_id where a.email = private.current_email() and p_program in (c.program, 'all')) $$;
create or replace function private.my_meeting(p_meeting bigint) returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.zoom_meetings z where z.id = p_meeting and private.my_class(z.cohort_id, z.track)) $$;
create or replace function private.is_reviewer() returns boolean language sql stable security definer set search_path = '' as $$
  select private.roles_on() and not private.is_staff() and exists (select 1 from public.reviewers r where r.email = private.current_email() and r.active
    and (r.expires_on is null or r.expires_on >= (now() at time zone 'America/Los_Angeles')::date)) $$;
-- Published material that this person's start dates can see.
create or replace function private.material_ok(p_email text, m public.materials) returns boolean language sql stable security definer set search_path = '' as $$
  select private.roles_on() and not coalesce(m.archived, false) and (m.status = 'published' or (m.status = 'scheduled' and m.publish_at <= now()))
    and exists (select 1 from public.class_access a join public.cohorts c on c.id = a.cohort_id where a.email = p_email and m.program in (c.program, 'all')
                and (m.audience = 'program' or (m.audience = 'cohorts' and a.cohort_id = any (m.cohort_ids)))) $$;
create or replace function private.file_ok(p_path text) returns boolean language sql stable security definer set search_path = '' as $$
  select (private.is_instructor() or private.is_reviewer()) and exists (select 1 from public.materials m where m.file_path = p_path and private.material_ok(private.current_email(), m)) $$;
-- Names an instructor may look up in Chat: staff, themself, and people in conversations they can open.
create or replace function private.chat_known(p_person bigint) returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.chat_people p where p.id = p_person and (p.kind = 'staff' or p.email = private.current_email()))
      or exists (select 1 from public.chat_members m where m.person_id = p_person and private.chat_access(m.conversation_id))
      or exists (select 1 from public.chat_conversations c where c.kind = 'dm' and p_person in (c.person_a, c.person_b) and private.chat_me() in (c.person_a, c.person_b)) $$;

-- Instructors: Attendance & exams while the switch is on, the calendar to look at, and nothing else, whatever is saved on the account.
create or replace function private.perm(area text) returns integer language sql stable security definer set search_path = '' as $$
  select coalesce((
    select case when s.role = 'admin' then 2
                when s.role = 'instructor' then case area when 'training' then case when private.roles_on() then 2 else 0 end when 'schedule' then 1 else 0 end
                else coalesce((s.permissions ->> area)::int, 0) end
    from public.staff s where s.active and s.email = private.current_email()
  ), 0)
$$;
-- Server functions read the saved access, so keep it the same as the rule above.
create or replace function private.staff_role_rules() returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if tg_op = 'DELETE' then delete from public.class_access where email = old.email; return old; end if;
  if tg_op = 'UPDATE' and new.email <> old.email then update public.class_access set email = new.email where email = old.email; end if;
  if exists (select 1 from public.reviewers where email = new.email) then raise exception 'That email belongs to a CDPH reviewer. Remove the reviewer first.'; end if;
  if new.role = 'instructor' then new.permissions := jsonb_build_object('training', 2, 'schedule', 1); end if;
  return new;
end $$;
drop trigger if exists staff_role_rules on public.staff;
create trigger staff_role_rules before insert or update or delete on public.staff for each row execute function private.staff_role_rules();

-- ---------------------------------------------------------------- what instructors can reach directly
do $$
declare t record; r text; ins text; upd text; del text; rules jsonb := jsonb_build_object(
  -- table, what they can read, insert, change, delete ("no" = never)
  'staff', array['email = (select private.current_email())', 'no', 'no', 'no'],
  'settings', array['key in (''attendance'', ''lms'', ''zoom'', ''features'')', 'no', 'no', 'no'],
  'activity_log', array['user_email = (select private.current_email())', 'true', 'no', 'no'],
  'sites', array['true', 'no', 'no', 'no'], 'classrooms', array['true', 'no', 'no', 'no'], 'program_classes', array['true', 'no', 'no', 'no'],
  'schedule_events', array['true', 'no', 'no', 'no'],
  'cohorts', array['private.my_class(id, null)', 'no', 'no', 'no'], 'cohort_sites', array['private.my_class(cohort_id, null)', 'no', 'no', 'no'],
  'class_days', array['private.my_class(cohort_id, track)', 'no', 'no', 'no'],
  'attendance', array['private.my_class(cohort_id, track)', 'private.my_class(cohort_id, track) and private.my_student(student_id)', 'private.my_class(cohort_id, track) and private.my_student(student_id)', 'no'],
  'quiz_attempts', array['private.my_student(student_id)', 'no', 'no', 'no'],
  'quiz_deadlines', array['case when student_id is null then private.my_class(cohort_id, track) else private.my_student(student_id) end',
     'case when student_id is null then track is not null and private.my_class(cohort_id, track) else private.my_student(student_id) end',
     'case when student_id is null then track is not null and private.my_class(cohort_id, track) else private.my_student(student_id) end',
     'case when student_id is null then track is not null and private.my_class(cohort_id, track) else private.my_student(student_id) end'],
  'lms_members', array['cohort_id is not null and private.my_class(cohort_id, track)', 'no', 'no', 'no'],
  'lms_reminders', array['private.my_student(student_id)', 'no', 'no', 'no'],
  'materials', array['private.material_ok((select private.current_email()), materials)', 'no', 'no', 'no'],
  'quizzes', array['status = ''published'' and not archived and classroom_id is null and lms_program_id is null and private.my_program(program)', 'no', 'no', 'no'],
  'quiz_questions', array['exists (select 1 from public.quizzes q where q.id = quiz_id)', 'no', 'no', 'no'],
  'program_schedules', array['private.my_class(cohort_id, track)', 'no', 'no', 'no'],
  'e276c_records', array['private.my_class(cohort_id, track)', 'no', 'no', 'no'],
  'zoom_meetings', array['private.my_class(cohort_id, track)', 'no', 'no', 'no'],
  'zoom_registrants', array['private.my_meeting(meeting_id)', 'no', 'no', 'no'],
  'zoom_participation', array['private.my_meeting(meeting_id)', 'no', 'private.my_meeting(meeting_id) and (student_id is null or private.my_student(student_id))', 'no'],
  'chat_conversations', array['true', 'no', 'no', 'no'], 'chat_members', array['true', 'no', 'no', 'no'], 'chat_messages', array['true', 'no', 'no', 'no'],   -- private.chat_access already decides
  'chat_people', array['private.chat_known(id)', 'no', 'no', 'no']);
begin
  for t in select c.relname n from pg_class c join pg_namespace s on s.oid = c.relnamespace where s.nspname = 'public' and c.relkind in ('r', 'p') order by 1 loop
    r := coalesce(rules -> t.n ->> 0, 'no'); ins := coalesce(rules -> t.n ->> 1, 'no'); upd := coalesce(rules -> t.n ->> 2, 'no'); del := coalesce(rules -> t.n ->> 3, 'no');
    execute format('drop policy if exists "instructor reads" on public.%I; drop policy if exists "instructor adds" on public.%I; drop policy if exists "instructor changes" on public.%I; drop policy if exists "instructor removes" on public.%I; drop policy if exists "not for instructors" on public.%I', t.n, t.n, t.n, t.n, t.n);
    if not rules ? t.n then
      execute format('create policy "not for instructors" on public.%I as restrictive for all to authenticated using (not (select private.is_instructor())) with check (not (select private.is_instructor()))', t.n); continue;
    end if;
    execute format('create policy "instructor reads" on public.%I as restrictive for select to authenticated using (not (select private.is_instructor()) or (%s))', t.n, case r when 'no' then 'false' else r end);
    execute format('create policy "instructor adds" on public.%I as restrictive for insert to authenticated with check (not (select private.is_instructor()) or (%s))', t.n, case ins when 'no' then 'false' else ins end);
    execute format('create policy "instructor changes" on public.%I as restrictive for update to authenticated using (not (select private.is_instructor()) or (%s)) with check (not (select private.is_instructor()) or (%s))', t.n, case upd when 'no' then 'false' else upd end, case upd when 'no' then 'false' else upd end);
    execute format('create policy "instructor removes" on public.%I as restrictive for delete to authenticated using (not (select private.is_instructor()) or (%s))', t.n, case del when 'no' then 'false' else del end);
  end loop;
end $$;
drop policy if exists "staff read e276c releases" on public.e276c_releases;
create policy "staff read e276c releases" on public.e276c_releases for select to authenticated using ((select private.perm('training')) >= 1);

-- Files: only the files of materials they can see; never upload or delete.
drop policy if exists "instructor files" on storage.objects;
create policy "instructor files" on storage.objects as restrictive for select to authenticated using (not (select private.is_instructor()) or (bucket_id = 'materials' and private.file_ok(name)));
drop policy if exists "instructors add no files" on storage.objects;
create policy "instructors add no files" on storage.objects as restrictive for insert to authenticated with check (not (select private.is_instructor()));
drop policy if exists "instructors change no files" on storage.objects;
create policy "instructors change no files" on storage.objects as restrictive for update to authenticated using (not (select private.is_instructor())) with check (not (select private.is_instructor()));
drop policy if exists "instructors delete no files" on storage.objects;
create policy "instructors delete no files" on storage.objects as restrictive for delete to authenticated using (not (select private.is_instructor()));
drop policy if exists "reviewers open assigned materials" on storage.objects;
create policy "reviewers open assigned materials" on storage.objects for select to authenticated using (bucket_id = 'materials' and (select private.is_reviewer()) and private.file_ok(name));

-- The students on an instructor's classes: only what the class pages need (no phone, address, birth date, notes or money).
create or replace function public.class_roster() returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare out jsonb;
begin
  if not private.is_instructor() then raise exception 'This list is for instructors.'; end if;
  select coalesce(jsonb_agg(jsonb_build_object('id', s.id, 'student_code', s.student_code, 'first_name', s.first_name, 'last_name', s.last_name, 'email', s.email, 'program', s.program,
      'schedule', s.schedule, 'cohort_id', s.cohort_id, 'site_id', s.site_id, 'end_date', s.end_date, 'withdrawn', coalesce(s.withdrawn, false), 'dropped', coalesce(s.dropped, false), 'created_at', s.created_at, 'paid', x.paid)
      order by s.last_name, s.first_name), '[]'::jsonb) into out
  from public.students s
  cross join lateral (select exists (select 1 from public.payments p where p.student_id = s.id and coalesce(p.status, 'confirmed') = 'confirmed' having sum(p.amount) > 0) as paid) x
  where private.my_student(s.id)
    and (x.paid or exists (select 1 from public.lms_members m where m.student_id = s.id and m.kind = 'student' and m.removed_at is null and m.cohort_id is not null));
  return jsonb_build_object('students', out, 'classes', case when private.roles_on() then (select coalesce(jsonb_agg(jsonb_build_object('cohort_id', a.cohort_id, 'track', a.track)), '[]'::jsonb) from public.class_access a where a.email = private.current_email()) else '[]'::jsonb end);
end $$;

-- ---------------------------------------------------------------- chat
create or replace function private.chat_access(p_conv bigint) returns boolean language plpgsql stable security definer set search_path = '' as $$
declare c public.chat_conversations; me bigint := private.chat_me(); em text := private.current_email();
begin
  if em = '' then return false; end if;
  select * into c from public.chat_conversations where id = p_conv;
  if c.id is null then return false; end if;
  if c.kind = 'dm' then return me is not null and me in (c.person_a, c.person_b); end if;
  if c.kind = 'support' then return (me is not null and me = c.person_a) or private.is_school_staff(); end if;
  if private.is_school_staff() then return true; end if;
  if private.is_instructor() then return private.class_ok(em, c.cohort_id, c.track); end if;
  return exists (
    select 1 from public.students s
    where lower(s.email) = em and not coalesce(s.withdrawn, false) and not coalesce(s.dropped, false)
      and ((s.cohort_id = c.cohort_id and private.chat_track(s.program, s.schedule) = c.track
            and exists (select 1 from public.payments p where p.student_id = s.id and p.status = 'confirmed' and p.amount > 0))
        or exists (select 1 from public.lms_members m where m.student_id = s.id and m.kind = 'student' and m.removed_at is null
                   and m.cohort_id = c.cohort_id and (m.track is null or m.track = c.track)))
      and (c.kind = 'cohort' or s.site_id = c.site_id));
end $$;
-- Small changes to functions that are otherwise the same. Each one must find its text, or nothing is applied.
do $$
declare x record; d text; n text;
begin
  for x in select * from (values
    ('public.chat_inbox()', '(staff and c.last_sender is not null)', '(staff and not private.is_instructor() and c.last_sender is not null)'),
    ('public.chat_support_for(uuid)', 'if not private.is_staff() then', 'if not private.is_school_staff() then'),
    ('public.chat_lock(bigint,boolean)', 'if not private.is_staff() then', 'if not private.is_school_staff() then'),
    ('public.chat_resolve(bigint,boolean)', 'if not private.is_staff() then', 'if not private.is_school_staff() then'),
    ('public.chat_people_search(text)', 'and lower(s.email) not in (select email from public.staff)', 'and (not private.is_instructor() or private.my_student(s.id)) and lower(s.email) not in (select email from public.staff)'),
    ('public.chat_dm(text)', 'where s.email is not null and md5(lower(s.email)) = p_key', 'where (not private.is_instructor() or private.my_student(s.id)) and s.email is not null and md5(lower(s.email)) = p_key'),
    ('public.lms_copy_content(bigint,bigint,bigint,bigint)', 'if not (select private.perm(''training'')) = 2 then', 'if private.is_instructor() or not (select private.perm(''training'')) = 2 then'),
    ('public.e276c_sign(bigint,text)', 'if r.id is null then', 'if r.id is null or (private.is_instructor() and not private.my_class(r.cohort_id, r.track)) then')
  ) v(f, old, new) loop
    d := pg_get_functiondef(x.f::regprocedure);
    if position(x.new in d) > 0 then continue; end if;
    n := replace(d, x.old, x.new);
    if n = d then raise exception 'Could not update %', x.f; end if;
    execute n;
  end loop;
end $$;

-- ---------------------------------------------------------------- admins set it up
create or replace function public.roles_admin() returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  if not private.is_admin() then raise exception 'Only an admin can see this.'; end if;
  return jsonb_build_object(
    'access', (select coalesce(jsonb_agg(jsonb_build_object('email', a.email, 'cohort_id', a.cohort_id, 'track', a.track) order by a.id), '[]'::jsonb) from public.class_access a),
    'reviewers', (select coalesce(jsonb_agg(to_jsonb(r) order by r.full_name), '[]'::jsonb) from public.reviewers r));
end $$;
create or replace function public.class_access_save(p_email text, p_rows jsonb) returns void language plpgsql security definer set search_path = '' as $$
declare em text := lower(trim(coalesce(p_email, ''))); nm text; was text; now_ text;
begin
  if not private.is_admin() then raise exception 'Only an admin can assign start dates.'; end if;
  select coalesce(full_name, email) into nm from public.staff where email = em and role = 'instructor';
  if nm is null then select full_name into nm from public.reviewers where email = em; end if;
  if nm is null then raise exception 'Only instructors and CDPH reviewers are assigned to start dates.'; end if;
  if jsonb_typeof(coalesce(p_rows, '[]'::jsonb)) <> 'array' then raise exception 'Choose the start dates again.'; end if;
  if exists (select 1 from jsonb_array_elements(p_rows) x left join public.cohorts c on c.id = (x ->> 'cohort_id')::bigint
             where c.id is null or (c.program = 'in_person' and coalesce(x ->> 'track', 'in_person') <> 'in_person') or (c.program <> 'in_person' and x ->> 'track' = 'in_person')) then raise exception 'That start date and schedule don''t go together.'; end if;
  was := (select string_agg(to_char(c.start_date, 'YYYY-MM-DD') || coalesce(' ' || a.track, ''), ', ' order by c.start_date, a.track) from public.class_access a join public.cohorts c on c.id = a.cohort_id where a.email = em);
  delete from public.class_access where email = em;
  insert into public.class_access (email, cohort_id, track) select distinct em, (x ->> 'cohort_id')::bigint, nullif(x ->> 'track', '') from jsonb_array_elements(p_rows) x;
  now_ := (select string_agg(to_char(c.start_date, 'YYYY-MM-DD') || coalesce(' ' || a.track, ''), ', ' order by c.start_date, a.track) from public.class_access a join public.cohorts c on c.id = a.cohort_id where a.email = em);
  if was is distinct from now_ then insert into public.activity_log (user_email, action, student_name, field, old_value, new_value) values (private.actor(), 'Assigned start dates changed', nm, 'class_access', coalesce(was, 'none'), coalesce(now_, 'none')); end if;
end $$;
create or replace function public.reviewer_save(p_email text, p_name text, p_active boolean default true, p_expires date default null) returns void language plpgsql security definer set search_path = '' as $$
declare em text := lower(trim(coalesce(p_email, ''))); was public.reviewers;
begin
  if not private.is_admin() then raise exception 'Only an admin can manage reviewers.'; end if;
  if em !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' then raise exception 'Enter the reviewer''s email address.'; end if;
  if coalesce(trim(p_name), '') = '' then raise exception 'Enter the reviewer''s name.'; end if;
  select * into was from public.reviewers where email = em;
  if was.email is null then
    if exists (select 1 from public.staff where email = em) then raise exception 'That email is on the staff list. A reviewer needs their own email.'; end if;
    if exists (select 1 from public.students where lower(email) = em) then raise exception 'That email belongs to a student. A reviewer needs their own email.'; end if;
  end if;
  insert into public.reviewers (email, full_name, active, expires_on) values (em, trim(p_name), coalesce(p_active, true), p_expires)
    on conflict (email) do update set full_name = excluded.full_name, active = excluded.active, expires_on = excluded.expires_on;
  insert into public.activity_log (user_email, action, student_name, details) values (private.actor(), case when was.email is null then 'CDPH reviewer added' else 'CDPH reviewer changed' end, trim(p_name),
    em || case when coalesce(p_active, true) then '' else ' · can''t sign in' end || coalesce(' · until ' || p_expires, ''));
end $$;
create or replace function public.reviewer_remove(p_email text) returns void language plpgsql security definer set search_path = '' as $$
declare r public.reviewers;
begin
  if not private.is_admin() then raise exception 'Only an admin can manage reviewers.'; end if;
  delete from public.reviewers where email = lower(trim(p_email)) returning * into r; if r.email is null then return; end if;
  delete from public.class_access where email = r.email;
  insert into public.activity_log (user_email, action, student_name, details) values (private.actor(), 'CDPH reviewer removed', r.full_name, r.email);
end $$;
create or replace function public.e276c_release(p_ids bigint[], p_on boolean) returns integer language plpgsql security definer set search_path = '' as $$
declare r record; n int := 0;
begin
  if not private.is_admin() then raise exception 'Only an admin can release records.'; end if;
  for r in select e.*, s.first_name, s.last_name, x.signed_at as rel from public.e276c_records e join public.students s on s.id = e.student_id left join public.e276c_releases x on x.record_id = e.id where e.id = any (p_ids) for update of e loop
    if p_on and r.status <> 'final' then raise exception '%''s E276C isn''t signed yet. Only signed records can be released.', r.first_name || ' ' || r.last_name; end if;
    if p_on = (r.rel is not null and r.rel = r.signed_at) then continue; end if;
    delete from public.e276c_releases where record_id = r.id;
    if p_on then insert into public.e276c_releases (record_id, signed_at) values (r.id, r.signed_at); end if;
    insert into public.activity_log (user_email, action, student_id, student_name) values (private.actor(), case when p_on then 'E276C released to CDPH reviewers' else 'E276C release taken back' end, r.student_id, r.last_name || ', ' || r.first_name);
    n := n + 1;
  end loop;
  return n;
end $$;

-- ---------------------------------------------------------------- the reviewer's read-only pages
create or replace function public.reviewer_me() returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare r public.reviewers; em text := private.current_email();
begin
  if private.is_staff() then return null; end if;
  select * into r from public.reviewers where email = em; if r.email is null then return null; end if;
  if not r.active or r.expires_on < (now() at time zone 'America/Los_Angeles')::date then return jsonb_build_object('closed', true); end if;
  return jsonb_build_object('email', r.email, 'name', r.full_name, 'expires_on', r.expires_on, 'must_change', r.must_change_password or r.password_set_at is null, 'on', private.roles_on(),
    'classes', case when private.roles_on() then (select coalesce(jsonb_agg(x order by x ->> 'start_date' desc, x ->> 'track'), '[]'::jsonb) from (
      select distinct jsonb_build_object('cohort_id', c.id, 'program', c.program, 'track', k.track, 'start_date', c.start_date, 'end_date', case k.track when 'weekday' then c.weekday_end when 'weekend' then c.weekend_end else coalesce(c.weekday_end, c.weekend_end) end) as x
      from public.class_access a join public.cohorts c on c.id = a.cohort_id
      cross join lateral (select unnest(case when c.program = 'in_person' then array['in_person'] when a.track is null then array['weekday', 'weekend'] else array[a.track] end) as track) k
      where a.email = em) q) else '[]'::jsonb end);
end $$;
create or replace function public.reviewer_class(p_cohort bigint, p_track text) returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare em text := private.current_email(); c public.cohorts;
begin
  if not private.is_reviewer() or p_track is null or not private.class_ok(em, p_cohort, p_track) then raise exception 'This class isn''t assigned to you.'; end if;
  select * into c from public.cohorts where id = p_cohort;
  return jsonb_build_object(
    'schedule', (select jsonb_build_object('version', s.version, 'published_at', s.published_at, 'items', s.published) from public.program_schedules s where s.cohort_id = p_cohort and s.track = p_track and s.version > 0 and s.published is not null),
    'materials', (select coalesce(jsonb_agg(jsonb_build_object('id', m.id, 'section', m.section, 'module', m.module, 'topic', m.topic, 'kind', m.kind, 'title', m.title, 'description', m.description, 'url', m.url, 'file_path', m.file_path, 'file_name', m.file_name) order by m.module nulls last, m.sort, m.id), '[]'::jsonb)
      from public.materials m where private.material_ok(em, m) and m.program in (c.program, 'all') and (m.audience = 'program' or p_cohort = any (m.cohort_ids))),
    'records', (select coalesce(jsonb_agg(jsonb_build_object('id', e.id, 'status', e.status, 'data', e.data, 'signer_name', e.signer_name, 'signed_at', e.signed_at) order by e.data ->> 'name'), '[]'::jsonb)
      from public.e276c_records e join public.e276c_releases x on x.record_id = e.id and x.signed_at = e.signed_at where e.cohort_id = p_cohort and e.track = p_track and e.status = 'final'));
end $$;

-- For the server functions (lms, zoom): is this class / are these students this instructor's?
create or replace function public.class_access_ok(p_email text, p_cohort bigint, p_track text) returns boolean language sql stable security definer set search_path = '' as $$ select p_track is not null and private.class_ok(lower(p_email), p_cohort, p_track) $$;
create or replace function public.class_students_ok(p_email text, p_ids uuid[]) returns boolean language sql stable security definer set search_path = '' as $$ select coalesce(bool_and(private.student_ok(lower(p_email), i)), false) from unnest(p_ids) i $$;

-- ---------------------------------------------------------------- the switch
create or replace function public.set_feature(p_key text, p_state text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare old text := private.feature_state(p_key); v jsonb;
begin
  if not private.is_admin() then raise exception 'Only an admin can turn features on or off.'; end if;
  if p_key is null or p_key not in ('time_clock', 'shifts', 'availability', 'requirements', 'roles') then raise exception 'Unknown feature.'; end if;
  if p_state is null or p_state not in ('off', 'admins', 'on') then raise exception 'Choose Off, Admins only or On.'; end if;
  if p_key = 'roles' and p_state = 'admins' then raise exception 'Instructor and reviewer access is either Off or On.'; end if;
  if p_key = 'shifts' and p_state <> 'off' and private.feature_state('time_clock') = 'off' then raise exception 'Turn on the Time Clock first. Shifts are part of that page.'; end if;
  if p_key = 'availability' and p_state <> 'off' and private.shift_state() = 'off' then raise exception 'Turn on Shifts first. Availability works together with it.'; end if;
  insert into public.settings (key, value) values ('features', jsonb_build_object(p_key, p_state))
    on conflict (key) do update set value = public.settings.value || excluded.value, updated_at = now() returning value into v;
  if old <> p_state then
    insert into public.activity_log (user_email, action, field, old_value, new_value) values (private.actor(), 'Feature switch changed', p_key, old, p_state);
  end if;
  return v;
end $$;

do $$ declare f text; begin
  foreach f in array array['roles_on()', 'is_instructor()', 'is_school_staff()', 'class_ok(text,bigint,text)', 'my_class(bigint,text)', 'student_ok(text,uuid)', 'my_student(uuid)', 'my_meeting(bigint)', 'my_program(text)', 'material_ok(text,public.materials)', 'file_ok(text)', 'is_reviewer()', 'chat_known(bigint)'] loop
    execute format('revoke all on function private.%s from public, anon; grant execute on function private.%s to authenticated, service_role', f, f); end loop;
  foreach f in array array['class_roster()', 'roles_admin()', 'class_access_save(text,jsonb)', 'reviewer_save(text,text,boolean,date)', 'reviewer_remove(text)', 'e276c_release(bigint[],boolean)', 'reviewer_me()', 'reviewer_class(bigint,text)'] loop
    execute format('revoke all on function public.%s from public, anon; grant execute on function public.%s to authenticated', f, f); end loop;
  foreach f in array array['class_access_ok(text,bigint,text)', 'class_students_ok(text,uuid[])'] loop
    execute format('revoke all on function public.%s from public, anon, authenticated; grant execute on function public.%s to service_role', f, f); end loop;
end $$;
