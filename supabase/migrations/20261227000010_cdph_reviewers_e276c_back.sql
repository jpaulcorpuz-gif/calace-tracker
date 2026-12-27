-- CDPH reviewers see the released E276C records again (user's decision, 2026-12-27): only signed records an admin released, and only for
-- the kind of class (Hybrid or In-Person) the reviewer may open. Same function as in 20261227000008. Safe to run again.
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

revoke all on function public.reviewer_lms() from public, anon;
grant execute on function public.reviewer_lms() to authenticated, service_role;
