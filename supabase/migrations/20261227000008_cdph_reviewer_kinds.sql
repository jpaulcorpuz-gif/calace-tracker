-- Which classes a CDPH reviewer may open: Hybrid, In-Person or both, set per reviewer in Staff & permissions (user's request, 2026-12-27).
-- Both are on unless an admin turns one off. Classrooms, Library programs, their files and E276C records all follow it.
-- Safe to run again.

alter table public.reviewers add column if not exists can_hybrid boolean not null default true;
alter table public.reviewers add column if not exists can_in_person boolean not null default true;

-- A program that is neither Hybrid nor In-Person needs both.
create or replace function private.reviewer_kind_ok(p_kind text) returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.reviewers r where r.email = private.current_email()
    and case p_kind when 'hybrid' then r.can_hybrid when 'in_person' then r.can_in_person else r.can_hybrid and r.can_in_person end) $$;

-- What a reviewer may open: classrooms and Library programs of their kind that aren't in the Trash. The file check uses this too.
create or replace function private.reviewer_owner_ok(p_program bigint, p_classroom bigint) returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.lms_classrooms r left join public.cohorts c on c.id = r.cohort_id where r.id = p_classroom and r.status <> 'trash'
      and private.reviewer_kind_ok(case when r.track = 'in_person' then 'in_person' else c.program end))
    or exists (select 1 from public.lms_programs p where p.id = p_program and p.status <> 'trash' and private.reviewer_kind_ok(p.program)) $$;

create or replace function public.reviewer_lms() returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  if not private.is_reviewer() then raise exception 'Your reviewer access isn''t open.'; end if;
  return jsonb_build_object(
    'programs', (select coalesce(jsonb_agg(jsonb_build_object('id', p.id, 'name', p.name, 'description', p.description, 'program', p.program, 'color', p.color, 'sort', p.sort, 'status', p.status) order by p.sort, p.id), '[]'::jsonb) from public.lms_programs p where private.reviewer_owner_ok(p.id, null)),
    'rooms', (select coalesce(jsonb_agg(jsonb_build_object('id', r.id, 'program_id', r.program_id, 'cohort_id', r.cohort_id, 'track', r.track, 'site_id', r.site_id, 'name', r.name, 'start_date', r.start_date, 'end_date', r.end_date, 'color', r.color, 'sort', r.sort, 'status', r.status) order by r.sort, r.id), '[]'::jsonb) from public.lms_classrooms r where private.reviewer_owner_ok(null, r.id)),
    'sites', (select coalesce(jsonb_agg(jsonb_build_object('id', s.id, 'name', s.name, 'short_name', s.short_name) order by s.id), '[]'::jsonb) from public.sites s),
    'deadline', (select jsonb_build_object('deadline_days', value -> 'deadline_days', 'deadline_time', value -> 'deadline_time') from public.settings where key = 'lms'),
    'records', (select coalesce(jsonb_agg(jsonb_build_object('id', e.id, 'status', e.status, 'data', e.data, 'signer_name', e.signer_name, 'signed_at', e.signed_at, 'cohort_id', e.cohort_id, 'track', e.track, 'program', c.program, 'start_date', c.start_date) order by c.start_date desc, e.track, e.data ->> 'name'), '[]'::jsonb)
      from public.e276c_records e join public.e276c_releases x on x.record_id = e.id and x.signed_at = e.signed_at join public.cohorts c on c.id = e.cohort_id where e.status = 'final' and private.reviewer_kind_ok(c.program)));
end $$;

-- Saving a reviewer now carries the two choices. Left out, they stay as they were.
drop function if exists public.reviewer_save(text, text, boolean, date);
create or replace function public.reviewer_save(p_email text, p_name text, p_active boolean default true, p_expires date default null, p_hybrid boolean default null, p_in_person boolean default null) returns void language plpgsql security definer set search_path = '' as $$
declare em text := lower(trim(coalesce(p_email, ''))); was public.reviewers; hy boolean; ip boolean;
begin
  if not private.is_admin() then raise exception 'Only an admin can manage reviewers.'; end if;
  if em !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' then raise exception 'Enter the reviewer''s email address.'; end if;
  if coalesce(trim(p_name), '') = '' then raise exception 'Enter the reviewer''s name.'; end if;
  select * into was from public.reviewers where email = em;
  if was.email is null then
    if exists (select 1 from public.staff where email = em) then raise exception 'That email is on the staff list. A reviewer needs their own email.'; end if;
    if exists (select 1 from public.students where lower(email) = em) then raise exception 'That email belongs to a student. A reviewer needs their own email.'; end if;
  end if;
  hy := coalesce(p_hybrid, was.can_hybrid, true); ip := coalesce(p_in_person, was.can_in_person, true);
  if not hy and not ip then raise exception 'Choose Hybrid classes, In-Person classes or both.'; end if;
  insert into public.reviewers (email, full_name, active, expires_on, can_hybrid, can_in_person) values (em, trim(p_name), coalesce(p_active, true), p_expires, hy, ip)
    on conflict (email) do update set full_name = excluded.full_name, active = excluded.active, expires_on = excluded.expires_on, can_hybrid = excluded.can_hybrid, can_in_person = excluded.can_in_person;
  insert into public.activity_log (user_email, action, student_name, details) values (private.actor(), case when was.email is null then 'CDPH reviewer added' else 'CDPH reviewer changed' end, trim(p_name),
    em || case when hy and ip then ' · Hybrid and In-Person' when hy then ' · Hybrid only' else ' · In-Person only' end || case when coalesce(p_active, true) then '' else ' · can''t sign in' end || coalesce(' · until ' || p_expires, ''));
end $$;

revoke all on function private.reviewer_kind_ok(text) from public, anon, authenticated;
revoke all on function private.reviewer_owner_ok(bigint, bigint) from public, anon, authenticated;
do $$ declare f text; begin
  foreach f in array array['public.reviewer_lms()', 'public.reviewer_save(text,text,boolean,date,boolean,boolean)'] loop
    execute format('revoke all on function %s from public, anon; grant execute on function %s to authenticated, service_role', f, f); end loop;
end $$;
