-- Attendance: one row per student and class day.
--  * Theory days: the student presses Check-in in the Student Portal (any time that day, Pacific time) and then sees the Zoom link.
--  * Clinical days: staff mark them in the tracker (Attendance page).
--  * A past theory or clinical day with no row counts as absent; staff can set anyone to present or absent, with a note.
--  * When every theory day (or every clinical day) of the student's schedule is present, the existing "Theory attendance"
--    ("Clinical attendance") box is ticked automatically. It's never unticked automatically.
-- Uses the "Attendance & exams" (training) permission: view to see, edit to mark. Safe to run more than once.

create table if not exists public.attendance (
  id bigint generated always as identity primary key,
  student_id uuid not null references public.students (id) on delete cascade,
  cohort_id bigint,
  track text not null check (track in ('weekday', 'weekend', 'in_person')),
  day date not null,
  kind text not null check (kind in ('theory', 'clin', 'makeup', 'cmk')),
  status text not null check (status in ('present', 'absent')),
  source text not null default 'staff' check (source in ('student', 'staff')),
  checked_in_at timestamptz,
  note text,
  marked_by text not null default private.actor(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (student_id, day, kind)
);
create index if not exists attendance_day on public.attendance (cohort_id, track, day);

alter table public.attendance enable row level security;
drop policy if exists "read attendance" on public.attendance;
create policy "read attendance" on public.attendance for select to authenticated using ((select private.perm('training')) >= 1);
drop policy if exists "mark attendance" on public.attendance;
create policy "mark attendance" on public.attendance for insert to authenticated with check ((select private.perm('training')) = 2);
drop policy if exists "change attendance" on public.attendance;
create policy "change attendance" on public.attendance for update to authenticated using ((select private.perm('training')) = 2) with check ((select private.perm('training')) = 2);

-- Log changes, and tick Theory / Clinical attendance once every day of that kind is present.
create or replace function private.after_attendance() returns trigger
language plpgsql security definer set search_path = '' as $$
declare s public.students; need int; have int; col text; kinds text[];
begin
  select * into s from public.students where id = new.student_id;
  if tg_op = 'INSERT' or new.status is distinct from old.status then
    insert into public.activity_log (user_email, action, student_id, student_name, details)
    values (coalesce(new.marked_by, private.actor()), case when new.source = 'student' and tg_op = 'INSERT' then 'Checked in to class' else 'Attendance marked ' || new.status end,
      new.student_id, s.last_name || ', ' || s.first_name, to_char(new.day, 'Mon DD, YYYY') || ' · ' || case new.kind when 'clin' then 'Clinical' when 'cmk' then 'Clinical make-up' when 'makeup' then 'Make-up' else 'Theory' end || coalesce(' · ' || new.note, ''));
  end if;
  if new.status = 'present' and new.kind in ('theory', 'clin') and new.cohort_id is not null then
    col := case new.kind when 'theory' then 'theory_attendance' else 'clinical_attendance' end;
    select count(*) into need from public.class_days d where d.cohort_id = new.cohort_id and d.track = new.track and d.kind = new.kind;
    select count(*) into have from public.attendance a join public.class_days d on d.cohort_id = a.cohort_id and d.track = a.track and d.day = a.day and d.kind = a.kind
      where a.student_id = new.student_id and a.cohort_id = new.cohort_id and a.kind = new.kind and a.status = 'present';
    if need > 0 and have >= need then
      execute format('update public.students set %I = true where id = $1 and not coalesce(%I, false)', col, col) using new.student_id;
    end if;
  end if;
  return new;
end $$;
drop trigger if exists attendance_after on public.attendance;
create trigger attendance_after after insert or update on public.attendance for each row execute function private.after_attendance();

create or replace function private.touch_attendance() returns trigger
language plpgsql as $$ begin new.updated_at := now(); return new; end $$;
drop trigger if exists attendance_touch on public.attendance;
create trigger attendance_touch before update on public.attendance for each row execute function private.touch_attendance();

do $$ begin
  begin alter publication supabase_realtime add table public.attendance; exception when duplicate_object then null; when undefined_object then null; end;
end $$;

-- The Zoom link students see after checking in (one link for every class). Staff set it on the Attendance page.
insert into public.settings (key, value) values ('attendance', jsonb_build_object('zoom_url', '', 'checkin', true)) on conflict (key) do nothing;

-- Staff who can edit attendance may also change the Zoom link (the "attendance" setting). Other settings stay admin-only.
drop policy if exists "add settings" on public.settings;
create policy "add settings" on public.settings for insert to authenticated with check ((select private.is_admin())
  or (key = 'lead_emails' and (select private.perm('leads')) = 2) or (key = 'attendance' and (select private.perm('training')) = 2));
drop policy if exists "change settings" on public.settings;
create policy "change settings" on public.settings for update to authenticated
  using ((select private.is_admin()) or (key = 'lead_emails' and (select private.perm('leads')) = 2) or (key = 'attendance' and (select private.perm('training')) = 2))
  with check ((select private.is_admin()) or (key = 'lead_emails' and (select private.perm('leads')) = 2) or (key = 'attendance' and (select private.perm('training')) = 2));
