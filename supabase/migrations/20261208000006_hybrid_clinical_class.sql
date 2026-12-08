-- CNA Hybrid: theory and clinicals can be in different classes (from the January 2027 classes on).
-- students.cohort_id stays the THEORY class (attendance, LMS, Zoom). students.clinical_cohort_id is the class whose
-- clinicals the student joins (same class or a later one, finished within 1 year of the theory start);
-- clinical_later = registered without a clinical date yet. Students from before keep both empty and work as before.
-- Final payment for these students is due on the clinical Sunday: 2nd Sunday of weekday clinicals = 3rd Sunday of
-- weekend clinicals. It is kept in students.pay_due.final with "_auto" listing it, so billing and reminders use it as is.

alter table public.students add column if not exists clinical_cohort_id bigint references public.cohorts(id) on delete set null;
alter table public.students add column if not exists clinical_later boolean not null default false;
create index if not exists students_clinical_cohort_idx on public.students (clinical_cohort_id);

-- The clinical Sunday of a class for a track (null if the class has no clinical days yet).
create or replace function public.clinical_due(p_cohort bigint, p_track text) returns date
language sql stable set search_path = '' as $$
  select (f + ((7 - extract(dow from f)::int) % 7) + case when p_track = 'weekend' then 14 else 7 end)::date
  from (select min(day) as f from public.class_days where cohort_id = p_cohort and track = p_track and kind = 'clin') x
  where f is not null
$$;

create or replace function private.students_clinical_due() returns trigger
language plpgsql security definer set search_path = '' as $$
declare due date; auto jsonb; pd jsonb;
begin
  if new.program is distinct from 'hybrid' or (new.clinical_cohort_id is null and not new.clinical_later) then return new; end if;
  if tg_op = 'UPDATE' and new.clinical_cohort_id is not distinct from old.clinical_cohort_id and new.clinical_later = old.clinical_later
     and new.schedule is not distinct from old.schedule and new.program is not distinct from old.program then return new; end if;
  pd := coalesce(new.pay_due, '{}'::jsonb);
  auto := coalesce(pd->'_auto', '[]'::jsonb);
  -- a date staff typed by hand (final set but not marked auto) is left alone
  if pd ? 'final' and not auto ? 'final' then return new; end if;
  due := case when new.clinical_later then null else public.clinical_due(new.clinical_cohort_id, case when new.schedule = 'weekend' then 'weekend' else 'weekday' end) end;
  if due is null then pd := (pd - 'final') || jsonb_build_object('_auto', auto - 'final');
  else pd := pd || jsonb_build_object('final', due::text, '_auto', (auto - 'final') || '["final"]'::jsonb); end if;
  if pd->'_auto' = '[]'::jsonb then pd := pd - '_auto'; end if;
  new.pay_due := pd;
  return new;
end $$;
drop trigger if exists students_clinical_due on public.students;
create trigger students_clinical_due before insert or update on public.students for each row execute function private.students_clinical_due();

-- When the official calendar changes, move the automatic clinical Sunday with it.
create or replace function private.class_days_clinical_due() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  update public.students s set pay_due = s.pay_due || jsonb_build_object('final', d.due::text)
  from (select st.id, public.clinical_due(st.clinical_cohort_id, case when st.schedule = 'weekend' then 'weekend' else 'weekday' end) as due
        from public.students st where st.clinical_cohort_id is not null and not st.clinical_later and st.pay_due->'_auto' ? 'final') d
  where s.id = d.id and d.due is not null and s.pay_due->>'final' is distinct from d.due::text;
  return null;
end $$;
drop trigger if exists class_days_clinical_due on public.class_days;
create trigger class_days_clinical_due after insert or update or delete on public.class_days for each statement execute function private.class_days_clinical_due();
