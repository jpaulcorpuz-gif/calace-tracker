-- LMS v2 Part 4: clinical facilities and clinical groups.
--  * lms_facilities: the facility directory (name, full address, scheduling phone). Starts with the clinical sites.
--  * lms_clinical_groups: the groups inside a classroom. Each has a facility, an instructor, a shift and the hours one
--    shift is worth (credited hours are recorded separately and can be less).
--  * lms_clinical_moves: a scheduled facility change for a group from an effective date.
--  * lms_clinical_assign: which group a student is in from an effective date (a transfer is a new row; history stays).
--  * lms_clinical_sessions: the group's clinical dates, plus individual dates for one student (a moved date or a make-up).
--  * lms_clinical_att: what staff recorded for a student on a date: present, partial, absent or excused, with credited
--    hours. It keeps the facility and instructor of that day, so later changes never rewrite the past.
--    Nothing recorded on a past date shows as Pending. Absent is a staff entry only.
-- Reading: "Attendance & exams" (training) view. Dates and attendance: training edit. Facilities, groups, facility
-- changes and transfers: admins. Records that already have attendance can't be changed in ways that rewrite it.
-- Safe to run more than once.

create table if not exists public.lms_facilities (
  id bigint generated always as identity primary key,
  name text not null check (length(trim(name)) > 0),
  address text not null check (length(trim(address)) > 0),
  phone text,
  active boolean not null default true,
  site_id bigint references public.sites (id) on delete set null,
  created_by text not null default private.actor(),
  updated_by text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create unique index if not exists lms_facilities_unique on public.lms_facilities (lower(trim(name)), lower(trim(address)));

create table if not exists public.lms_clinical_groups (
  id bigint generated always as identity primary key,
  classroom_id bigint not null references public.lms_classrooms (id) on delete restrict,
  facility_id bigint not null references public.lms_facilities (id) on delete restrict,
  instructor text not null default '',
  shift_start time not null default '07:00',
  shift_end time not null default '15:30',
  hours numeric(5, 2) not null default 8,
  phone text,
  sort int not null default 0,
  created_by text not null default private.actor(),
  updated_by text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (shift_end > shift_start and hours > 0 and hours * 60 <= extract(epoch from (shift_end - shift_start)) / 60)
);
create index if not exists lms_clinical_groups_room on public.lms_clinical_groups (classroom_id, sort);

create table if not exists public.lms_clinical_moves (
  id bigint generated always as identity primary key,
  group_id bigint not null references public.lms_clinical_groups (id) on delete cascade,
  facility_id bigint not null references public.lms_facilities (id) on delete restrict,
  effective date not null,
  created_by text not null default private.actor(),
  created_at timestamptz not null default now(),
  unique (group_id, effective)
);

create table if not exists public.lms_clinical_assign (
  id bigint generated always as identity primary key,
  classroom_id bigint not null references public.lms_classrooms (id) on delete restrict,
  student_id uuid not null references public.students (id) on delete cascade,
  group_id bigint not null references public.lms_clinical_groups (id) on delete restrict,
  effective date not null,
  created_by text not null default private.actor(),
  created_at timestamptz not null default now(),
  unique (classroom_id, student_id, effective)
);
create index if not exists lms_clinical_assign_group on public.lms_clinical_assign (group_id);

create table if not exists public.lms_clinical_sessions (
  id bigint generated always as identity primary key,
  group_id bigint not null references public.lms_clinical_groups (id) on delete restrict,
  day date not null,
  shift_start time not null,
  shift_end time not null,
  hours numeric(5, 2) not null,
  makeup boolean not null default false,
  student_id uuid references public.students (id) on delete cascade,
  replaces bigint references public.lms_clinical_sessions (id) on delete restrict,
  created_by text not null default private.actor(),
  created_at timestamptz not null default now(),
  check (shift_end > shift_start and hours > 0 and hours * 60 <= extract(epoch from (shift_end - shift_start)) / 60),
  check (replaces is null or student_id is not null)
);
create index if not exists lms_clinical_sessions_group on public.lms_clinical_sessions (group_id, day);
create unique index if not exists lms_clinical_sessions_unique on public.lms_clinical_sessions (group_id, day, shift_start) where student_id is null;

create table if not exists public.lms_clinical_att (
  id bigint generated always as identity primary key,
  session_id bigint not null references public.lms_clinical_sessions (id) on delete restrict,
  student_id uuid not null references public.students (id) on delete cascade,
  status text not null check (status in ('present', 'partial', 'absent', 'excused')),
  credited_hours numeric(5, 2) not null default 0,
  facility_id bigint references public.lms_facilities (id) on delete set null,
  instructor text,
  note text,
  marked_by text not null default private.actor(),
  marked_at timestamptz not null default now(),
  unique (session_id, student_id),
  check ((status in ('present', 'partial')) = (credited_hours > 0) and credited_hours >= 0)
);
create index if not exists lms_clinical_att_student on public.lms_clinical_att (student_id);

-- Which group a student is in on a day, and where a group is on a day.
create or replace function private.lms_group_at(p_room bigint, p_student uuid, p_day date) returns bigint
language sql stable security definer set search_path = '' as $$
  select group_id from public.lms_clinical_assign where classroom_id = p_room and student_id = p_student and effective <= p_day order by effective desc limit 1
$$;
create or replace function private.lms_facility_at(p_group bigint, p_day date) returns bigint
language sql stable security definer set search_path = '' as $$
  select coalesce((select facility_id from public.lms_clinical_moves where group_id = p_group and effective <= p_day order by effective desc limit 1),
                  (select facility_id from public.lms_clinical_groups where id = p_group))
$$;

-- Stamps.
drop trigger if exists lms_facilities_touch on public.lms_facilities;
create trigger lms_facilities_touch before update on public.lms_facilities for each row execute function private.touch_lms_card();
drop trigger if exists lms_clinical_groups_touch on public.lms_clinical_groups;
create trigger lms_clinical_groups_touch before update on public.lms_clinical_groups for each row execute function private.touch_lms_card();

-- A group's facility is set once it has dates; after that, use a scheduled facility change.
create or replace function private.guard_lms_cgroup() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.classroom_id <> old.classroom_id then raise exception 'A clinical group stays in its classroom.'; end if;
  if new.facility_id <> old.facility_id and exists (select 1 from public.lms_clinical_sessions where group_id = old.id) then
    raise exception 'This group has clinical dates. Use Schedule facility change instead, so past dates keep their facility.';
  end if;
  return new;
end $$;
drop trigger if exists lms_clinical_groups_guard on public.lms_clinical_groups;
create trigger lms_clinical_groups_guard before update on public.lms_clinical_groups for each row execute function private.guard_lms_cgroup();

-- A facility change can't start on or before a date that already has attendance in that group.
create or replace function private.guard_lms_cmove() returns trigger
language plpgsql security definer set search_path = '' as $$
declare g bigint; d date;
begin
  if tg_op = 'INSERT' then g := new.group_id; d := new.effective;
  elsif tg_op = 'DELETE' then g := old.group_id; d := old.effective;
  else g := new.group_id; d := least(new.effective, old.effective);
  end if;
  if exists (select 1 from public.lms_clinical_att a join public.lms_clinical_sessions s on s.id = a.session_id where s.group_id = g and s.day >= d) then
    raise exception 'Attendance is already recorded on or after that date. Choose a later effective date so recorded days keep their facility.';
  end if;
  if tg_op = 'DELETE' then return old; end if; return new;
end $$;
drop trigger if exists lms_clinical_moves_guard on public.lms_clinical_moves;
create trigger lms_clinical_moves_guard before insert or update or delete on public.lms_clinical_moves for each row execute function private.guard_lms_cmove();

-- A transfer can't start on or before a date the student already has attendance in this classroom.
create or replace function private.guard_lms_cassign() returns trigger
language plpgsql security definer set search_path = '' as $$
declare r record;
begin
  if tg_op = 'DELETE' then r := old; else r := new; end if;
  if tg_op = 'DELETE' and not exists (select 1 from public.students where id = old.student_id) then return old; end if;   -- the student itself is being deleted
  if tg_op = 'UPDATE' then raise exception 'Add a new assignment instead of changing one.'; end if;
  if tg_op = 'INSERT' and not exists (select 1 from public.lms_clinical_groups where id = new.group_id and classroom_id = new.classroom_id) then
    raise exception 'That clinical group belongs to another classroom.';
  end if;
  if exists (select 1 from public.lms_clinical_att a join public.lms_clinical_sessions s on s.id = a.session_id join public.lms_clinical_groups g on g.id = s.group_id
             where a.student_id = r.student_id and g.classroom_id = r.classroom_id and s.day >= r.effective) then
    raise exception 'This student already has clinical attendance on or after that date. Choose a later effective date so those records stay with their group.';
  end if;
  if tg_op = 'DELETE' then return old; end if; return new;
end $$;
drop trigger if exists lms_clinical_assign_guard on public.lms_clinical_assign;
create trigger lms_clinical_assign_guard before insert or update or delete on public.lms_clinical_assign for each row execute function private.guard_lms_cassign();

-- A date with attendance (or a student's moved date pointing at it) can't be changed or removed.
create or replace function private.guard_lms_csession() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if tg_op = 'INSERT' then
    if new.replaces is not null then
      if not exists (select 1 from public.lms_clinical_sessions o where o.id = new.replaces and o.student_id is null and o.group_id = new.group_id) then
        raise exception 'Pick one of this group''s dates to replace.'; end if;
      if exists (select 1 from public.lms_clinical_att where session_id = new.replaces and student_id = new.student_id) then
        raise exception 'This student already has attendance on that date. Add a separate make-up date instead.'; end if;
      if exists (select 1 from public.lms_clinical_sessions o where o.replaces = new.replaces and o.student_id = new.student_id) then
        raise exception 'That date is already moved for this student.'; end if;
    end if;
    return new;
  end if;
  if tg_op = 'DELETE' and old.student_id is not null and not exists (select 1 from public.students where id = old.student_id) then return old; end if;
  if exists (select 1 from public.lms_clinical_att where session_id = old.id) or exists (select 1 from public.lms_clinical_sessions o where o.replaces = old.id) then
    if tg_op = 'DELETE' then raise exception 'This date has attendance or a student''s moved date. Keep it so those records stay.'; end if;
    if (new.group_id, new.day, new.shift_start, new.shift_end, new.hours, new.student_id, new.replaces) is distinct from (old.group_id, old.day, old.shift_start, old.shift_end, old.hours, old.student_id, old.replaces) then
      raise exception 'This date has attendance or a student''s moved date. Add a new date instead of changing it.'; end if;
  end if;
  if tg_op = 'DELETE' then return old; end if; return new;
end $$;
drop trigger if exists lms_clinical_sessions_guard on public.lms_clinical_sessions;
create trigger lms_clinical_sessions_guard before insert or update or delete on public.lms_clinical_sessions for each row execute function private.guard_lms_csession();

-- Attendance: only for a student scheduled on that date, credited hours up to the shift's worth, and the day's facility
-- and instructor kept with it.
create or replace function private.guard_lms_catt() returns trigger
language plpgsql security definer set search_path = '' as $$
declare s record; g record;
begin
  select * into s from public.lms_clinical_sessions where id = new.session_id;
  select * into g from public.lms_clinical_groups where id = s.group_id;
  if tg_op = 'UPDATE' and (new.session_id <> old.session_id or new.student_id <> old.student_id) then raise exception 'Record a different date instead.'; end if;
  if s.student_id is not null then
    if s.student_id <> new.student_id then raise exception 'That date belongs to another student.'; end if;
  elsif private.lms_group_at(g.classroom_id, new.student_id, s.day) is distinct from g.id
     or exists (select 1 from public.lms_clinical_sessions o where o.replaces = s.id and o.student_id = new.student_id) then
    raise exception 'This student isn''t scheduled with this group on that date.';
  end if;
  if new.credited_hours > s.hours then raise exception 'Credited hours can''t be more than the shift''s % hours.', s.hours; end if;
  if tg_op = 'INSERT' then new.facility_id := private.lms_facility_at(g.id, s.day); new.instructor := g.instructor; end if;
  new.marked_by := private.actor(); new.marked_at := now();
  return new;
end $$;
drop trigger if exists lms_clinical_att_guard on public.lms_clinical_att;
create trigger lms_clinical_att_guard before insert or update on public.lms_clinical_att for each row execute function private.guard_lms_catt();

-- Logs page.
create or replace function private.log_lms_clinical() returns trigger
language plpgsql security definer set search_path = '' as $$
declare r record; what text; det text; sid uuid; sname text;
begin
  if tg_op = 'DELETE' then r := old; else r := new; end if;
  if tg_table_name = 'lms_facilities' then
    what := case when tg_op = 'INSERT' then 'Clinical facility added' else 'Clinical facility edited' end; det := r.name;
  elsif tg_table_name = 'lms_clinical_groups' then
    what := case when tg_op = 'INSERT' then 'Clinical group created' when tg_op = 'DELETE' then 'Clinical group deleted' else 'Clinical group edited' end;
    det := (select name from public.lms_classrooms where id = r.classroom_id) || ' · ' || (select name from public.lms_facilities where id = r.facility_id) || ' · ' || r.instructor;
  elsif tg_table_name = 'lms_clinical_moves' then
    what := case when tg_op = 'DELETE' then 'Clinical facility change cancelled' else 'Clinical facility change scheduled' end;
    det := (select f.name from public.lms_facilities f where f.id = r.facility_id) || ' from ' || to_char(r.effective, 'Mon DD, YYYY');
  elsif tg_table_name = 'lms_clinical_assign' then
    what := case when tg_op = 'DELETE' then 'Clinical assignment removed' else 'Clinical group assigned' end; sid := r.student_id;
    det := (select f.name from public.lms_clinical_groups g join public.lms_facilities f on f.id = g.facility_id where g.id = r.group_id) || ' from ' || to_char(r.effective, 'Mon DD, YYYY');
  else
    what := case when tg_op = 'DELETE' then 'Clinical attendance cleared' else 'Clinical attendance recorded' end; sid := r.student_id;
    det := (select to_char(day, 'Mon DD, YYYY') from public.lms_clinical_sessions where id = r.session_id) || case when tg_op = 'DELETE' then '' else ' · ' || r.status || ' · ' || r.credited_hours || ' h' end;
  end if;
  if sid is not null then select last_name || ', ' || first_name into sname from public.students where id = sid; if sname is null then sid := null; end if; end if;
  insert into public.activity_log (user_email, action, student_id, student_name, details) values (private.actor(), what, sid, sname, det);
  return null;
end $$;
drop trigger if exists lms_facilities_log on public.lms_facilities;
create trigger lms_facilities_log after insert or update on public.lms_facilities for each row execute function private.log_lms_clinical();
drop trigger if exists lms_clinical_groups_log on public.lms_clinical_groups;
create trigger lms_clinical_groups_log after insert or update or delete on public.lms_clinical_groups for each row execute function private.log_lms_clinical();
drop trigger if exists lms_clinical_moves_log on public.lms_clinical_moves;
create trigger lms_clinical_moves_log after insert or delete on public.lms_clinical_moves for each row execute function private.log_lms_clinical();
drop trigger if exists lms_clinical_assign_log on public.lms_clinical_assign;
create trigger lms_clinical_assign_log after insert or delete on public.lms_clinical_assign for each row execute function private.log_lms_clinical();
drop trigger if exists lms_clinical_att_log on public.lms_clinical_att;
create trigger lms_clinical_att_log after insert or update or delete on public.lms_clinical_att for each row execute function private.log_lms_clinical();

-- Who can do what.
do $$ declare t text; begin
  foreach t in array array['lms_facilities', 'lms_clinical_groups', 'lms_clinical_moves', 'lms_clinical_assign', 'lms_clinical_sessions', 'lms_clinical_att'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('drop policy if exists "read %1$s" on public.%1$I', t);
    execute format('create policy "read %1$s" on public.%1$I for select to authenticated using ((select private.perm(''training'')) >= 1)', t);
    execute format('drop policy if exists "add %1$s" on public.%1$I', t);
    execute format('drop policy if exists "change %1$s" on public.%1$I', t);
    execute format('drop policy if exists "remove %1$s" on public.%1$I', t);
  end loop;
  -- admins: facilities, groups, facility changes, assignments
  foreach t in array array['lms_facilities', 'lms_clinical_groups', 'lms_clinical_moves', 'lms_clinical_assign'] loop
    execute format('create policy "add %1$s" on public.%1$I for insert to authenticated with check ((select private.is_admin()))', t);
    execute format('create policy "change %1$s" on public.%1$I for update to authenticated using ((select private.is_admin())) with check ((select private.is_admin()))', t);
    if t <> 'lms_facilities' then
      execute format('create policy "remove %1$s" on public.%1$I for delete to authenticated using ((select private.is_admin()))', t);
    end if;
  end loop;
  -- training edit: dates and attendance
  foreach t in array array['lms_clinical_sessions', 'lms_clinical_att'] loop
    execute format('create policy "add %1$s" on public.%1$I for insert to authenticated with check ((select private.perm(''training'')) = 2)', t);
    execute format('create policy "change %1$s" on public.%1$I for update to authenticated using ((select private.perm(''training'')) = 2) with check ((select private.perm(''training'')) = 2)', t);
    execute format('create policy "remove %1$s" on public.%1$I for delete to authenticated using ((select private.perm(''training'')) = 2)', t);
  end loop;
end $$;

-- The directory starts with the clinical sites students enroll in ("Group X - City" becomes "X").
insert into public.lms_facilities (name, address, site_id, active, created_by)
select trim(regexp_replace(regexp_replace(s.name, '^Group\s+', '', 'i'), '\s+-\s+[^-]+$', '')),
       coalesce(nullif(trim(s.address), ''), nullif(trim(s.city), ''), 'Address to be added'), s.id, s.active, 'setup'
from public.sites s
where s.kind = 'clinical'
  and not exists (select 1 from public.lms_facilities f where f.site_id = s.id)
on conflict do nothing;
