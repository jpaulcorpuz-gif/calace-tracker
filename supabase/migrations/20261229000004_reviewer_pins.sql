-- Google Classroom for CDPH reviewers: the same pinned classes and order staff see, to look at only.
-- Only ids of classes this reviewer may open are returned.
create or replace function public.reviewer_gclassroom_layout() returns jsonb language sql stable security definer set search_path = '' as $$
  with ok as (select g.course_id from public.google_classroom_reviewer_classes g where private.is_reviewer() and private.reviewer_kind_ok(g.kind))
  select jsonb_build_object(
    'pinned', (select coalesce(jsonb_agg(p.id order by p.n), '[]'::jsonb) from public.google_classroom_layout l cross join unnest(l.pinned) with ordinality p(id, n) where l.id = 1 and p.id in (select course_id from ok)),
    'sort', (select coalesce(jsonb_agg(p.id order by p.n), '[]'::jsonb) from public.google_classroom_layout l cross join unnest(l.sort) with ordinality p(id, n) where l.id = 1 and p.id in (select course_id from ok))) $$;
revoke all on function public.reviewer_gclassroom_layout() from public, anon;
grant execute on function public.reviewer_gclassroom_layout() to authenticated, service_role;
notify pgrst, 'reload schema';
