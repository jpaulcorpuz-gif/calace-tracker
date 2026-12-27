-- CNA In-Person clinicals can be with a later class than theory (staff choose it in the profile).
-- 1. In-Person theory is on campus, so that student fills a seat in the theory class AND in the clinical class.
-- 2. "Group is full" class choice: a student whose clinicals are already with another class keeps the theory class.
-- Nothing changes for students whose theory and clinicals are with the same class. Function changes only; no student data.
create or replace function private.cna_group(p_cohort bigint, p_site bigint, p_sched text)
returns table(cap integer, taken integer, waiting integer)
language sql stable security definer set search_path to 'public' as $function$
  with c as (select id, program, seats from cohorts where id = p_cohort),
  def as (select coalesce(nullif((select case when jsonb_typeof(value) = 'object' then value->>'value' else value #>> '{}' end from settings where key = 'seat_cap'), '')::int, 13) n),
  lim as (
    select case when c.program = 'in_person' then coalesce(c.seats, (select n from def))
                else coalesce((select cs.seats from cohort_sites cs where cs.cohort_id = c.id and cs.site_id = p_site), (select n from def)) end n
    from c),
  here as (
    select s.waitlist from students s, c
    where not s.withdrawn and not s.dropped and not coalesce(s.clinical_later, false)
      and (coalesce(s.clinical_cohort_id, s.cohort_id) = c.id or (c.program = 'in_person' and s.program = 'in_person' and s.cohort_id = c.id))
      and s.site_id = p_site
      and (c.program = 'in_person' or s.schedule = p_sched)
      and (exists (select 1 from payments p where p.student_id = s.id and coalesce(p.status, 'confirmed') = 'confirmed' and p.amount > 0)
           or private.seat_held(s)))   -- a seat staff are holding counts as taken for everyone else
  select (select n from lim), (select count(*) from here where not waitlist)::int, (select count(*) from here where waitlist)::int;
$function$;

do $$
declare d text := pg_get_functiondef('public.cna_seat_choose(uuid,text,bigint,bigint,text,text)'::regprocedure);
  a text := 'update students set cohort_id = p_cohort, clinical_cohort_id';
  b text := 'update students set cohort_id = case when clinical_cohort_id <> cohort_id then cohort_id else p_cohort end, clinical_cohort_id';
begin
  if position(b in d) > 0 then return; end if;   -- already applied
  if position(a in d) = 0 then raise exception 'cna_seat_choose is not the expected version'; end if;
  execute replace(d, a, b);
end $$;
