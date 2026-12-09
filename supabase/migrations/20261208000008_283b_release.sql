-- Final 283B: staff upload the school-signed 283B; an admin releases it once the student has finished
-- (requirements, quizzes, final exam, attendance, skills checklist, $0 balance); the student downloads it in the portal.

-- 1. New document type, and "receipt" (proof-of-payment uploads were missing from the list, so they were refused).
alter table public.student_files drop constraint if exists student_files_kind_check;
alter table public.student_files add constraint student_files_kind_check check (kind = any (array[
  '283b_signed', '283b_unsigned', '283b_final', 'live_scan', 'tb_test', 'physical_exam', 'valid_id',
  'photo', 'theory_certificate', 'cna_completion', 'waiver', 'other', 'receipt']));

-- 2. Who released it and when (null = not released).
alter table public.students add column if not exists cert_283b_released_at timestamptz;
alter table public.students add column if not exists cert_283b_released_by text;

-- Only the drive function (it checks the admin and that everything is complete) may change these.
create or replace function private.guard_283b_release() returns trigger
language plpgsql set search_path = '' as $$
begin
  if (new.cert_283b_released_at, new.cert_283b_released_by) is distinct from (old.cert_283b_released_at, old.cert_283b_released_by)
     and coalesce((select auth.role()), '') <> 'service_role' and current_user not in ('postgres', 'supabase_admin') then
    raise exception 'Only an admin can release the 283B, from the Final 283B card on the student''s page.';
  end if;
  return new;
end $$;
drop trigger if exists students_guard_283b on public.students;
create trigger students_guard_283b before update on public.students
  for each row execute function private.guard_283b_release();

-- 3. The "283B is ready" email: sent automatically (within 15 minutes) after an admin releases it. Editable in Email Templates.
insert into public.email_templates (name, subject, body_html, auto_key, auto_on)
values ('Your 283B is ready', 'Your signed 283B is ready to download',
  '<p>Hi {first_name},</p><p>Congratulations on completing your {program} program at CAL ACE Nursing Academy!</p>'
  || '<p>Your school-signed CDPH 283B form is ready. Sign in to your Student Portal and open <b>Your 283B</b> to download it:</p>'
  || '<p><a href="https://portal.calacenursingacademy.com/student/">portal.calacenursingacademy.com/student</a></p>'
  || '<p>Keep a copy for your records and your state exam application.</p><p>The CAL ACE team</p>',
  'cert_283b', true)
on conflict (auto_key) do nothing;
