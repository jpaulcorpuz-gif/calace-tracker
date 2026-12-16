-- Requirements (Dec 14 handoff, part 6). Ships OFF: settings.features.requirements.
--  * Off: nothing changes. Student uploads of Live Scan, TB test and Physical exam wait for review, the rest tick right away.
--  * On: every student upload waits for review, and so does a filled-in 283B that staff attach. A replacement unticks the requirement
--    until staff approve it. OASYS needs the application number AND a screenshot, saved together, and waits for review too.
--  * Admins only: only student records whose email belongs to an active admin get the new rules, so it can be tried safely.
--  * Files already on record keep their status. Links carried over from Project1 (no Drive file) are never sent to review.

create or replace function public.set_feature(p_key text, p_state text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare old text := private.feature_state(p_key); v jsonb;
begin
  if not private.is_admin() then raise exception 'Only an admin can turn features on or off.'; end if;
  if p_key is null or p_key not in ('time_clock', 'shifts', 'availability', 'requirements') then raise exception 'Unknown feature.'; end if;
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

alter table public.student_files drop constraint if exists student_files_kind_check;
alter table public.student_files add constraint student_files_kind_check check (kind = any (array[
  '283b_signed', '283b_unsigned', '283b_final', 'live_scan', 'tb_test', 'physical_exam', 'valid_id', 'photo', 'theory_certificate',
  'cna_completion', 'waiver', 'other', 'receipt', 'covid_card', 'oasys_proof']));

-- Which requirement a document belongs to (null: none, so it's never reviewed).
create or replace function private.doc_req(p_kind text) returns text
language sql immutable set search_path = '' as $$
  select case p_kind when 'live_scan' then 'live_scan' when 'tb_test' then 'tb_test' when 'physical_exam' then 'physical_exam' when '283b_signed' then 'form_283b'
    when 'valid_id' then 'valid_id' when 'covid_card' then 'covid_vaccine' when 'oasys_proof' then 'oasys' end
$$;
create or replace function private.reqs_on(p_student uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select case private.feature_state('requirements') when 'on' then true
    when 'admins' then exists (select 1 from public.students s join public.staff t on t.email = lower(btrim(s.email)) where s.id = p_student and t.active and t.role = 'admin')
    else false end
$$;

-- A new file's status, and who reviewed it (the app can't set these itself).
create or replace function private.student_files_review()
returns trigger language plpgsql security definer set search_path = '' as $$
declare mine boolean;
begin
  if tg_op = 'INSERT' then
    mine := coalesce(new.uploaded_by, '') ilike 'Student:%';
    new.review_status := case
      when mine and new.kind in ('live_scan', 'tb_test', 'physical_exam', 'oasys_proof') then 'pending'
      when mine and new.kind in ('283b_signed', 'valid_id', 'covid_card') and private.reqs_on(new.student_id) then 'pending'
      when new.kind = '283b_signed' and new.drive_file_id is not null and private.reqs_on(new.student_id) then 'pending'
      else 'approved' end;
    new.review_note := null; new.reviewed_by := null; new.reviewed_at := null;
  elsif new.review_status is distinct from old.review_status then
    if private.doc_req(new.kind) is null then raise exception 'This document doesn''t need a review.'; end if;
    if new.review_status <> 'rejected' then new.review_note := null; end if;
    if new.review_status = 'pending' then new.reviewed_by := null; new.reviewed_at := null;
    else new.reviewed_by := private.actor(); new.reviewed_at := now(); end if;
  else
    new.reviewed_by := old.reviewed_by; new.reviewed_at := old.reviewed_at;
  end if;
  return new;
end $$;

-- An approved upload ticks the requirement. With the new rules on, one that waits for review unticks it.
create or replace function private.tick_requirement_on_upload()
returns trigger language plpgsql security definer set search_path = '' as $$
declare k text := private.doc_req(new.kind);
begin
  if k is null then return new; end if;
  if new.review_status = 'approved' then
    execute format('update public.students set %1$I = true where id = $1 and not coalesce(%1$I, false)', k) using new.student_id;
  elsif new.review_status = 'pending' and private.reqs_on(new.student_id) then
    execute format('update public.students set %1$I = false where id = $1 and %1$I', k) using new.student_id;
  end if;
  return new;
end $$;

create or replace function private.student_files_reviewed()
returns trigger language plpgsql security definer set search_path = '' as $$
declare s_name text; k text := private.doc_req(new.kind);
begin
  if new.review_status = 'approved' then
    execute format('update public.students set %1$I = true where id = $1 and not coalesce(%1$I, false)', k) using new.student_id;
  elsif new.review_status = 'rejected' then
    execute format('update public.students set %1$I = false where id = $1 and %1$I', k) using new.student_id;
  end if;
  select last_name || ', ' || first_name into s_name from public.students where id = new.student_id;
  insert into public.activity_log (user_email, action, student_id, student_name, field, new_value, details)
  values (private.actor(), case new.review_status when 'approved' then 'Document approved' when 'rejected' then 'New copy requested' else 'Document back to review' end,
          new.student_id, s_name, 'file:' || new.kind, new.file_name, new.review_note);
  return new;
end $$;

-- Ticking a requirement by hand also approves the file that was waiting.
create or replace function private.students_tick_approves()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  update public.student_files f set review_status = 'approved'
  where f.student_id = new.id and f.review_status = 'pending'
    and case f.kind when 'live_scan' then new.live_scan and not old.live_scan
      when 'tb_test' then new.tb_test and not old.tb_test
      when 'physical_exam' then new.physical_exam and not old.physical_exam
      when '283b_signed' then new.form_283b and not old.form_283b
      when 'valid_id' then new.valid_id and not old.valid_id
      when 'covid_card' then new.covid_vaccine and not old.covid_vaccine
      when 'oasys_proof' then new.oasys and not old.oasys
      else false end;
  return null;
end $$;
-- No column list: oasys can also be ticked by another trigger (when staff set the OASYS status).
drop trigger if exists students_tick_approves on public.students;
create trigger students_tick_approves after update on public.students
  for each row when ((new.live_scan and not old.live_scan) or (new.tb_test and not old.tb_test) or (new.physical_exam and not old.physical_exam)
    or (new.form_283b and not old.form_283b) or (new.valid_id and not old.valid_id) or (new.covid_vaccine and not old.covid_vaccine) or (new.oasys and not old.oasys))
  execute function private.students_tick_approves();

-- Same as before, except that a number a student sends in with the new rules doesn't mark OASYS as Submitted: staff approval does.
create or replace function private.students_oasys_sync()
returns trigger language plpgsql set search_path to ''
as $$
begin
  if coalesce(current_setting('calace.oasys_review', true), '') <> '1'
     and coalesce(trim(new.oasys_number), '') <> ''
     and (tg_op = 'INSERT' or new.oasys_number is distinct from old.oasys_number)
     and coalesce(new.oasys_status, '') not in ('Submitted', 'Approved') then
    new.oasys_status := 'Submitted'; new.oasys := true; return new;
  end if;
  if tg_op = 'UPDATE' and new.oasys is distinct from old.oasys then
    if new.oasys and coalesce(new.oasys_status, '') not in ('Submitted', 'Approved') then new.oasys_status := 'Submitted';
    elsif not new.oasys and new.oasys_status in ('Submitted', 'Approved') then new.oasys_status := 'Not started'; end if;
  else
    new.oasys := coalesce(new.oasys_status, '') in ('Submitted', 'Approved')
                 or (tg_op = 'INSERT' and new.oasys and coalesce(new.oasys_status, '') = '');
    if tg_op = 'INSERT' and new.oasys and coalesce(new.oasys_status, '') = '' then new.oasys_status := 'Submitted'; end if;
  end if;
  return new;
end $$;

-- ---------------------------------------------------------------- called by the student function only
create or replace function public.student_reqs_on(p_student uuid) returns boolean
language sql stable security definer set search_path = '' as $$ select private.reqs_on(p_student) $$;

-- Saves the OASYS number and screenshot together, waiting for review. p_file: {url, file_name, size_bytes, drive_file_id}, or null to
-- keep the screenshot already on file and only correct the number. Returns the earlier Drive files, to put in Drive's trash.
create or replace function public.student_oasys_save(p_student uuid, p_number text, p_file jsonb default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare s public.students; num text := btrim(coalesce(p_number, '')); f public.student_files; gone jsonb := '[]'; fid bigint;
begin
  select * into s from public.students where id = p_student for update;
  if s.id is null then raise exception 'We couldn''t find your student record.'; end if;
  if not private.reqs_on(p_student) then raise exception 'This isn''t available yet.'; end if;
  if s.withdrawn or s.dropped then raise exception 'Your enrollment isn''t active. Text us at (408) 256-1347.'; end if;
  if s.oasys_status = 'Approved' then raise exception 'Your OASYS application is already approved. Text us at (408) 256-1347 if something needs to change.'; end if;
  if num !~ '^[A-Za-z0-9][A-Za-z0-9 -]{2,39}$' then raise exception 'Enter your OASYS application number (letters and numbers only).'; end if;
  select * into f from public.student_files where student_id = p_student and kind = 'oasys_proof' order by uploaded_at desc, id desc limit 1;
  if p_file is null then
    if f.id is null then raise exception 'Add a screenshot that shows your submitted application and its number.'; end if;
    if f.review_status = 'rejected' then raise exception 'Please add a new screenshot. The office couldn''t accept the last one.'; end if;
    if s.oasys_number is not distinct from num then return jsonb_build_object('changed', false, 'old', gone); end if;
  end if;
  perform set_config('calace.oasys_review', '1', true);
  if p_file is null then
    update public.students set oasys_number = num, oasys = false where id = p_student;
    update public.student_files set review_status = 'pending' where id = f.id and review_status <> 'pending';
  else
    update public.students set oasys_number = num where id = p_student and oasys_number is distinct from num;
    insert into public.student_files (student_id, kind, url, file_name, size_bytes, drive_file_id, uploaded_by)
    values (p_student, 'oasys_proof', p_file ->> 'url', p_file ->> 'file_name', (p_file ->> 'size_bytes')::bigint, p_file ->> 'drive_file_id', 'Student: ' || s.email) returning id into fid;
    select coalesce(jsonb_agg(drive_file_id) filter (where drive_file_id is not null), '[]') into gone from public.student_files where student_id = p_student and kind = 'oasys_proof' and id <> fid;
    delete from public.student_files where student_id = p_student and kind = 'oasys_proof' and id <> fid;
  end if;
  perform set_config('calace.oasys_review', '', true);
  return jsonb_build_object('changed', true, 'old', gone);
end $$;

do $$ declare f record; begin
  for f in select p.oid::regprocedure::text sig, n.nspname sch, p.proname from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where (n.nspname = 'public' and p.proname in ('student_reqs_on', 'student_oasys_save', 'set_feature')) or (n.nspname = 'private' and p.proname in ('reqs_on', 'doc_req')) loop
    execute format('revoke all on function %s from public, anon, authenticated', f.sig);
    if f.proname = 'set_feature' then execute format('grant execute on function %s to authenticated', f.sig);
    elsif f.sch = 'public' then execute format('grant execute on function %s to service_role', f.sig); end if;
  end loop;
end $$;
