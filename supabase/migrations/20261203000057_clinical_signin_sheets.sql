-- LMS v2 Part 6: daily clinical sign-in sheets.
--  * lms_clinical_sheets: the signed paper sheet(s) for one clinical date, stored in the private "materials" bucket
--    under lms/clinical/c<classroom>/s<date id>/... (PDF or photo; a date can have several pages).
--  * Staff mark a sheet "checked" once the attendance entered in the tracker matches it.
--  * A date with a signed sheet can't be removed or changed (like a date with attendance).
-- Reading: "Attendance & exams" (training) view. Uploading, checking and removing: training edit. Safe to run more than once.

create table if not exists public.lms_clinical_sheets (
  id bigint generated always as identity primary key,
  session_id bigint not null references public.lms_clinical_sessions (id) on delete restrict,
  path text not null unique check (path like 'lms/clinical/%'),
  name text not null check (length(trim(name)) > 0),
  size bigint not null default 0,
  mime text,
  uploaded_by text not null default private.actor(),
  uploaded_at timestamptz not null default now(),
  checked_by text,
  checked_at timestamptz
);
create index if not exists lms_clinical_sheets_session on public.lms_clinical_sheets (session_id);

-- Who uploaded and who checked come from the sign-in. Only the check can change after upload.
create or replace function private.guard_lms_csheet() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if tg_op = 'INSERT' then
    new.uploaded_by := private.actor(); new.uploaded_at := now(); new.checked_by := null; new.checked_at := null;
    return new;
  end if;
  if (new.session_id, new.path, new.name, new.size, new.mime, new.uploaded_by, new.uploaded_at) is distinct from (old.session_id, old.path, old.name, old.size, old.mime, old.uploaded_by, old.uploaded_at) then
    raise exception 'Upload a new copy instead of changing this one.';
  end if;
  if new.checked_at is not null and old.checked_at is null then new.checked_at := now(); new.checked_by := private.actor();
  elsif new.checked_at is null then new.checked_by := null;
  end if;
  return new;
end $$;
drop trigger if exists lms_clinical_sheets_guard on public.lms_clinical_sheets;
create trigger lms_clinical_sheets_guard before insert or update on public.lms_clinical_sheets for each row execute function private.guard_lms_csheet();

-- A date with attendance, a student's moved date or a signed sheet can't be changed or removed.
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
  if exists (select 1 from public.lms_clinical_att where session_id = old.id) or exists (select 1 from public.lms_clinical_sessions o where o.replaces = old.id)
     or exists (select 1 from public.lms_clinical_sheets where session_id = old.id) then
    if tg_op = 'DELETE' then raise exception 'This date has attendance, a signed sheet or a student''s moved date. Keep it so those records stay.'; end if;
    if (new.group_id, new.day, new.shift_start, new.shift_end, new.hours, new.student_id, new.replaces) is distinct from (old.group_id, old.day, old.shift_start, old.shift_end, old.hours, old.student_id, old.replaces) then
      raise exception 'This date has attendance, a signed sheet or a student''s moved date. Add a new date instead of changing it.'; end if;
  end if;
  if tg_op = 'DELETE' then return old; end if; return new;
end $$;

-- Logs page.
create or replace function private.log_lms_csheet() returns trigger
language plpgsql security definer set search_path = '' as $$
declare r record; what text; det text;
begin
  if tg_op = 'DELETE' then r := old; else r := new; end if;
  if tg_op = 'INSERT' then what := 'Clinical sign-in sheet uploaded';
  elsif tg_op = 'DELETE' then what := 'Clinical sign-in sheet removed';
  elsif new.checked_at is not null and old.checked_at is null then what := 'Clinical sign-in sheet checked';
  elsif new.checked_at is null and old.checked_at is not null then what := 'Clinical sign-in sheet unchecked';
  else return null;
  end if;
  select c.name || ' · ' || f.name || ' · ' || to_char(s.day, 'Mon DD, YYYY') into det
    from public.lms_clinical_sessions s join public.lms_clinical_groups g on g.id = s.group_id
    join public.lms_classrooms c on c.id = g.classroom_id join public.lms_facilities f on f.id = private.lms_facility_at(g.id, s.day)
    where s.id = r.session_id;
  insert into public.activity_log (user_email, action, details) values (private.actor(), what, coalesce(det, '') || ' · ' || r.name);
  return null;
end $$;
drop trigger if exists lms_clinical_sheets_log on public.lms_clinical_sheets;
create trigger lms_clinical_sheets_log after insert or update or delete on public.lms_clinical_sheets for each row execute function private.log_lms_csheet();

alter table public.lms_clinical_sheets enable row level security;
drop policy if exists "read lms_clinical_sheets" on public.lms_clinical_sheets;
create policy "read lms_clinical_sheets" on public.lms_clinical_sheets for select to authenticated using ((select private.perm('training')) >= 1);
drop policy if exists "add lms_clinical_sheets" on public.lms_clinical_sheets;
create policy "add lms_clinical_sheets" on public.lms_clinical_sheets for insert to authenticated with check ((select private.perm('training')) = 2);
drop policy if exists "change lms_clinical_sheets" on public.lms_clinical_sheets;
create policy "change lms_clinical_sheets" on public.lms_clinical_sheets for update to authenticated using ((select private.perm('training')) = 2) with check ((select private.perm('training')) = 2);
drop policy if exists "remove lms_clinical_sheets" on public.lms_clinical_sheets;
create policy "remove lms_clinical_sheets" on public.lms_clinical_sheets for delete to authenticated using ((select private.perm('training')) = 2);
