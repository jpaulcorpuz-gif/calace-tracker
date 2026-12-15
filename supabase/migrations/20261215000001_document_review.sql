-- Student-uploaded Live Scan, TB test and Physical exam wait for staff review before the requirement is ticked.
-- Staff uploads (and the other documents) tick right away, as before. Files already on record stay approved.
alter table public.student_files add column if not exists review_status text not null default 'approved';
alter table public.student_files add column if not exists review_note text;
alter table public.student_files add column if not exists reviewed_by text;
alter table public.student_files add column if not exists reviewed_at timestamptz;
alter table public.student_files drop constraint if exists student_files_review_check;
alter table public.student_files add constraint student_files_review_check
  check (review_status in ('pending', 'approved', 'rejected') and (review_status <> 'rejected' or btrim(coalesce(review_note, '')) <> ''));
create index if not exists student_files_pending on public.student_files (student_id) where review_status = 'pending';

-- Decides the status of a new file, and stamps who reviewed it (the app can't set these itself).
create or replace function private.student_files_review()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if tg_op = 'INSERT' then
    new.review_status := case when new.uploaded_by ilike 'Student:%' and new.kind in ('live_scan', 'tb_test', 'physical_exam') then 'pending' else 'approved' end;
    new.review_note := null; new.reviewed_by := null; new.reviewed_at := null;
  elsif new.review_status is distinct from old.review_status then
    if new.kind not in ('live_scan', 'tb_test', 'physical_exam') then raise exception 'This document doesn''t need a review.'; end if;
    if new.review_status <> 'rejected' then new.review_note := null; end if;
    new.reviewed_by := private.actor(); new.reviewed_at := now();
  else
    new.reviewed_by := old.reviewed_by; new.reviewed_at := old.reviewed_at;
  end if;
  return new;
end $$;
drop trigger if exists student_files_review on public.student_files;
create trigger student_files_review before insert or update on public.student_files
  for each row execute function private.student_files_review();

-- Uploading ticks the requirement, unless the file is waiting for review.
create or replace function private.tick_requirement_on_upload()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.review_status <> 'approved' then return new; end if;
  if new.kind = 'live_scan' then
    update public.students set live_scan = true where id = new.student_id and not live_scan;
  elsif new.kind = '283b_signed' then
    update public.students set form_283b = true where id = new.student_id and not form_283b;
  elsif new.kind = 'physical_exam' then
    update public.students set physical_exam = true where id = new.student_id and not physical_exam;
  elsif new.kind = 'tb_test' then
    update public.students set tb_test = true where id = new.student_id and not tb_test;
  elsif new.kind = 'valid_id' then
    update public.students set valid_id = true where id = new.student_id and not valid_id;
  elsif new.kind = 'covid_card' then
    update public.students set covid_vaccine = true where id = new.student_id and not covid_vaccine;
  end if;
  return new;
end $$;

-- Approving ticks the requirement; asking for a new copy unticks it. Both go in the activity log.
create or replace function private.student_files_reviewed()
returns trigger language plpgsql security definer set search_path = '' as $$
declare s_name text;
begin
  if new.review_status = 'approved' then
    execute format('update public.students set %1$I = true where id = $1 and not %1$I', new.kind) using new.student_id;
  elsif new.review_status = 'rejected' then
    execute format('update public.students set %1$I = false where id = $1 and %1$I', new.kind) using new.student_id;
  end if;
  select last_name || ', ' || first_name into s_name from public.students where id = new.student_id;
  insert into public.activity_log (user_email, action, student_id, student_name, field, new_value, details)
  values (private.actor(), case new.review_status when 'approved' then 'Document approved' when 'rejected' then 'New copy requested' else 'Document back to review' end,
          new.student_id, s_name, 'file:' || new.kind, new.file_name, new.review_note);
  return new;
end $$;
drop trigger if exists student_files_reviewed on public.student_files;
create trigger student_files_reviewed after update on public.student_files
  for each row when (old.review_status is distinct from new.review_status) execute function private.student_files_reviewed();

-- Ticking the requirement by hand also approves the file that was waiting, so the student doesn't keep seeing "Under review".
create or replace function private.students_tick_approves()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  update public.student_files f set review_status = 'approved'
  where f.student_id = new.id and f.review_status = 'pending'
    and ((f.kind = 'live_scan' and new.live_scan and not old.live_scan)
      or (f.kind = 'tb_test' and new.tb_test and not old.tb_test)
      or (f.kind = 'physical_exam' and new.physical_exam and not old.physical_exam));
  return null;
end $$;
drop trigger if exists students_tick_approves on public.students;
create trigger students_tick_approves after update of live_scan, tb_test, physical_exam on public.students
  for each row when ((new.live_scan and not old.live_scan) or (new.tb_test and not old.tb_test) or (new.physical_exam and not old.physical_exam))
  execute function private.students_tick_approves();
