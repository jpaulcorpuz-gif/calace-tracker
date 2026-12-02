-- E276C (CDPH 276C) Individual Student Record: LMS > Academic Workspace > Student Records.
--  * The tracker works out each student's record from the published Program Schedule, attendance (Zoom days must be
--    verified) and the official module quiz scores. A record is Ready when all theory hours are attended, all 17 module
--    quizzes and the final exam are passed.
--  * Generating a record saves a copy of everything on the form (Pending signature). Nothing is final until an instructor
--    e-signs it: their typed name, the date and time are stamped on every page and the record locks.
--  * A signed record can't be changed or deleted. An admin can unlock it with a reason (logged, and the old signature is
--    kept in the record's history); it then needs signing again.
--  * Signed records must be kept: CDPH 4 years, BPPE 5 years from enrollment. A student with a signed record can't be deleted.
-- Uses the "Attendance & exams" (training) permission: view to see, edit to generate and sign. Safe to run more than once.

create table if not exists public.e276c_records (
  id bigint generated always as identity primary key,
  student_id uuid not null references public.students (id) on delete cascade,
  cohort_id bigint not null,
  track text not null check (track in ('weekday', 'weekend', 'in_person')),
  status text not null default 'pending' check (status in ('pending', 'final')),
  data jsonb not null,                       -- everything printed on the form, as of generation
  generated_by text not null default private.actor(),
  generated_at timestamptz not null default now(),
  signed_by text,                            -- staff email
  signer_name text,                          -- the name they typed, printed as Instructor Name
  signed_at timestamptz,
  history jsonb not null default '[]'::jsonb, -- earlier signatures that were unlocked, with the reason
  unique (student_id, cohort_id)
);
create index if not exists e276c_cohort on public.e276c_records (cohort_id, track);
alter table public.e276c_records enable row level security;

drop policy if exists "read e276c" on public.e276c_records;
create policy "read e276c" on public.e276c_records for select to authenticated using ((select private.perm('training')) >= 1);
drop policy if exists "add e276c" on public.e276c_records;
create policy "add e276c" on public.e276c_records for insert to authenticated with check ((select private.perm('training')) = 2 and status = 'pending');
drop policy if exists "change e276c" on public.e276c_records;
create policy "change e276c" on public.e276c_records for update to authenticated using ((select private.perm('training')) = 2) with check ((select private.perm('training')) = 2);
drop policy if exists "remove e276c" on public.e276c_records;
create policy "remove e276c" on public.e276c_records for delete to authenticated using ((select private.perm('training')) = 2 and status = 'pending');

-- Signing and unlocking only happen through the two functions below; everything else can only touch pending records.
create or replace function private.guard_e276c() returns trigger
language plpgsql set search_path = '' as $$
begin
  if tg_op = 'DELETE' then
    if old.status = 'final' then raise exception 'This student has a signed E276C. Signed records must be kept for 5 years, so it can''t be deleted.'; end if;
    return old;
  end if;
  if coalesce(current_setting('calace.e276c', true), '') <> 'ok' then
    if old.status = 'final' then raise exception 'This E276C is signed and locked. An admin can unlock it with a reason.'; end if;
    if new.status = 'final' then raise exception 'Sign the E276C with the Sign button.'; end if;
    new.signed_by := null; new.signer_name := null; new.signed_at := null; new.history := old.history;
    new.generated_by := private.actor(); new.generated_at := now();
  end if;
  return new;
end $$;
drop trigger if exists e276c_guard on public.e276c_records;
create trigger e276c_guard before update or delete on public.e276c_records for each row execute function private.guard_e276c();

create or replace function public.e276c_sign(p_id bigint, p_name text)
returns public.e276c_records language plpgsql security definer set search_path = '' as $$
declare r public.e276c_records; s public.students;
begin
  if (select private.perm('training')) < 2 then raise exception 'You need Attendance & exams edit access to sign.'; end if;
  if coalesce(trim(p_name), '') = '' then raise exception 'Type your full name to sign.'; end if;
  select * into r from public.e276c_records where id = p_id for update;
  if r.id is null then raise exception 'That record isn''t there any more.'; end if;
  if r.status = 'final' then raise exception 'This E276C is already signed.'; end if;
  perform set_config('calace.e276c', 'ok', true);
  update public.e276c_records set status = 'final', signed_by = private.actor(), signer_name = trim(p_name), signed_at = now() where id = p_id returning * into r;
  perform set_config('calace.e276c', '', true);
  select * into s from public.students where id = r.student_id;
  insert into public.activity_log (user_email, action, student_id, student_name, details)
  values (private.actor(), 'E276C signed', r.student_id, s.last_name || ', ' || s.first_name, 'Signed as ' || trim(p_name));
  return r;
end $$;

create or replace function public.e276c_unlock(p_id bigint, p_reason text)
returns public.e276c_records language plpgsql security definer set search_path = '' as $$
declare r public.e276c_records; s public.students;
begin
  if not (select private.is_admin()) then raise exception 'Only an admin can unlock a signed E276C.'; end if;
  if coalesce(trim(p_reason), '') = '' then raise exception 'Add a reason to unlock it.'; end if;
  select * into r from public.e276c_records where id = p_id for update;
  if r.id is null or r.status <> 'final' then raise exception 'This E276C isn''t signed.'; end if;
  perform set_config('calace.e276c', 'ok', true);
  update public.e276c_records set status = 'pending', signed_by = null, signer_name = null, signed_at = null,
    history = history || jsonb_build_array(jsonb_build_object('signed_by', r.signed_by, 'signer_name', r.signer_name, 'signed_at', r.signed_at,
      'unlocked_by', private.actor(), 'unlocked_at', now(), 'reason', trim(p_reason)))
  where id = p_id returning * into r;
  perform set_config('calace.e276c', '', true);
  select * into s from public.students where id = r.student_id;
  insert into public.activity_log (user_email, action, student_id, student_name, details)
  values (private.actor(), 'E276C unlocked', r.student_id, s.last_name || ', ' || s.first_name, trim(p_reason));
  return r;
end $$;

revoke all on function public.e276c_sign(bigint, text) from public, anon;
revoke all on function public.e276c_unlock(bigint, text) from public, anon;
grant execute on function public.e276c_sign(bigint, text) to authenticated;
grant execute on function public.e276c_unlock(bigint, text) to authenticated;

-- Log when a record is generated or regenerated.
create or replace function private.log_e276c() returns trigger
language plpgsql security definer set search_path = '' as $$
declare s public.students;
begin
  if coalesce(current_setting('calace.e276c', true), '') = 'ok' then return new; end if;
  select * into s from public.students where id = new.student_id;
  insert into public.activity_log (user_email, action, student_id, student_name, details)
  values (private.actor(), case when tg_op = 'INSERT' then 'E276C generated' else 'E276C regenerated' end, new.student_id, s.last_name || ', ' || s.first_name, 'Pending signature');
  return new;
end $$;
drop trigger if exists e276c_log on public.e276c_records;
create trigger e276c_log after insert or update on public.e276c_records for each row execute function private.log_e276c();
