-- CDPH reviewers: a view-only Google Classroom page, and no more E276C records (user's decisions, 2026-12-27).
-- An admin marks each Google class as Hybrid or In-Person. A class without a mark is never shown to reviewers.
-- The "gclassroom" Edge Function asks reviewer_gclassroom() which classes the signed-in reviewer may open. Safe to run again.

create table if not exists public.google_classroom_reviewer_classes (
  course_id  text primary key check (course_id ~ '^[0-9]{1,30}$'),
  kind       text not null check (kind in ('hybrid', 'in_person')),
  updated_by text,
  updated_at timestamptz not null default now()
);
alter table public.google_classroom_reviewer_classes enable row level security;
revoke all on public.google_classroom_reviewer_classes from anon, authenticated;
grant select on public.google_classroom_reviewer_classes to authenticated;
grant select, insert, update, delete on public.google_classroom_reviewer_classes to service_role;
drop policy if exists "admins read google_classroom_reviewer_classes" on public.google_classroom_reviewer_classes;
create policy "admins read google_classroom_reviewer_classes" on public.google_classroom_reviewer_classes for select to authenticated using ((select private.is_admin()));
comment on table public.google_classroom_reviewer_classes is 'Google classes CDPH reviewers may see, and whether each is Hybrid or In-Person.';

-- Mark a class ('hybrid' or 'in_person'), or take the mark away (null).
create or replace function public.gclassroom_reviewer_mark(p_course text, p_name text, p_kind text) returns void language plpgsql security definer set search_path = '' as $$
declare old text;
begin
  if not private.is_admin() then raise exception 'Only an admin can choose what CDPH reviewers see.'; end if;
  if p_course is null or p_course !~ '^[0-9]{1,30}$' then raise exception 'Choose a class first.'; end if;
  if p_kind is not null and p_kind not in ('hybrid', 'in_person') then raise exception 'Choose Hybrid, In-Person or Not shown.'; end if;
  select kind into old from public.google_classroom_reviewer_classes where course_id = p_course;
  if old is not distinct from p_kind then return; end if;
  if p_kind is null then delete from public.google_classroom_reviewer_classes where course_id = p_course;
  else insert into public.google_classroom_reviewer_classes (course_id, kind, updated_by) values (p_course, p_kind, private.actor())
    on conflict (course_id) do update set kind = excluded.kind, updated_by = excluded.updated_by, updated_at = now(); end if;
  insert into public.activity_log (user_email, action, details, old_value, new_value) values (private.actor(), 'Google class for CDPH reviewers changed', left(coalesce(p_name, p_course), 200), coalesce(old, 'not shown'), coalesce(p_kind, 'not shown'));
end $$;

-- The Google class ids the signed-in reviewer may open. Null: not an open reviewer account.
create or replace function public.reviewer_gclassroom() returns jsonb language sql stable security definer set search_path = '' as $$
  select case when private.is_reviewer() then (select coalesce(jsonb_agg(g.course_id), '[]'::jsonb) from public.google_classroom_reviewer_classes g where private.reviewer_kind_ok(g.kind)) end $$;

create or replace function public.reviewer_lms() returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  if not private.is_reviewer() then raise exception 'Your reviewer access isn''t open.'; end if;
  return jsonb_build_object(
    'programs', (select coalesce(jsonb_agg(jsonb_build_object('id', p.id, 'name', p.name, 'description', p.description, 'program', p.program, 'color', p.color, 'sort', p.sort, 'status', p.status) order by p.sort, p.id), '[]'::jsonb) from public.lms_programs p where private.reviewer_owner_ok(p.id, null)),
    'rooms', (select coalesce(jsonb_agg(jsonb_build_object('id', r.id, 'program_id', r.program_id, 'cohort_id', r.cohort_id, 'track', r.track, 'site_id', r.site_id, 'name', r.name, 'start_date', r.start_date, 'end_date', r.end_date, 'color', r.color, 'sort', r.sort, 'status', r.status) order by r.sort, r.id), '[]'::jsonb) from public.lms_classrooms r where private.reviewer_owner_ok(null, r.id)),
    'sites', (select coalesce(jsonb_agg(jsonb_build_object('id', s.id, 'name', s.name, 'short_name', s.short_name) order by s.id), '[]'::jsonb) from public.sites s),
    'deadline', (select jsonb_build_object('deadline_days', value -> 'deadline_days', 'deadline_time', value -> 'deadline_time') from public.settings where key = 'lms'),
    'records', '[]'::jsonb);   -- E276C records are no longer shown to reviewers; kept empty for pages opened before this change
end $$;

do $$ declare f text; begin
  foreach f in array array['public.reviewer_lms()', 'public.reviewer_gclassroom()', 'public.gclassroom_reviewer_mark(text,text,text)'] loop
    execute format('revoke all on function %s from public, anon; grant execute on function %s to authenticated, service_role', f, f); end loop;
end $$;
