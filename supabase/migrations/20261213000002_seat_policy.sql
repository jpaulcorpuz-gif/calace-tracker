-- CNA seats: first come, first served by payment (CAL ACE policy, 2026-12-13).
-- A seat is held by a student with any payment, counted per clinical group (class + facility + schedule; In-Person
-- has one group per class). When an unpaid student's group is full, the Student Portal shows the choices before they
-- can pay: the group's waitlist, another San Jose facility in the same class and schedule (Hybrid), or a later class.
-- The choice is applied straight away and saved in seat_requests for staff to confirm.

create table if not exists public.seat_requests (
  id bigint generated always as identity primary key,
  student_id uuid not null references public.students(id) on delete cascade,
  kind text not null check (kind in ('waitlist', 'site', 'class')),
  from_cohort_id bigint, from_site_id bigint, schedule text,
  to_cohort_id bigint, to_site_id bigint,
  status text not null default 'pending' check (status in ('pending', 'confirmed', 'changed')),
  source text not null default 'portal',
  created_at timestamptz not null default now(),
  decided_by text, decided_at timestamptz, note text
);
create index if not exists seat_requests_student on public.seat_requests(student_id);
create index if not exists seat_requests_pending on public.seat_requests(status) where status = 'pending';
alter table public.seat_requests enable row level security;
drop policy if exists "read seat requests" on public.seat_requests;
create policy "read seat requests" on public.seat_requests for select to authenticated using ((select private.perm('cna')) >= 1);
drop policy if exists "change seat requests" on public.seat_requests;
create policy "change seat requests" on public.seat_requests for update to authenticated
  using ((select private.perm('cna')) = 2) with check ((select private.perm('cna')) = 2);
drop policy if exists "add seat requests" on public.seat_requests;
create policy "add seat requests" on public.seat_requests for insert to authenticated with check ((select private.perm('cna')) = 2);

-- One clinical group: its seat limit and how many paid students hold a seat or wait.
create or replace function private.cna_group(p_cohort bigint, p_site bigint, p_sched text)
returns table (cap int, taken int, waiting int)
language sql stable security definer set search_path = public as $$
  with c as (select id, program, seats from cohorts where id = p_cohort),
  def as (select coalesce(nullif((select case when jsonb_typeof(value) = 'object' then value->>'value' else value #>> '{}' end from settings where key = 'seat_cap'), '')::int, 13) n),
  lim as (
    select case when c.program = 'in_person' then coalesce(c.seats, (select n from def))
                else coalesce((select cs.seats from cohort_sites cs where cs.cohort_id = c.id and cs.site_id = p_site), (select n from def)) end n
    from c),
  here as (
    select s.waitlist from students s, c
    where not s.withdrawn and not s.dropped and not coalesce(s.clinical_later, false)
      and coalesce(s.clinical_cohort_id, s.cohort_id) = c.id and s.site_id = p_site
      and (c.program = 'in_person' or s.schedule = p_sched)
      and exists (select 1 from payments p where p.student_id = s.id and coalesce(p.status, 'confirmed') = 'confirmed' and p.amount > 0))
  select (select n from lim), (select count(*) from here where not waitlist)::int, (select count(*) from here where waitlist)::int;
$$;

-- Groups with open seats in one class for one schedule (Hybrid facilities, or the In-Person group).
create or replace function private.cna_open_groups(p_cohort bigint, p_sched text)
returns table (site_id bigint, site text, city text, seats_left int)
language sql stable security definer set search_path = public as $$
  select si.id, si.name, si.city, (g.cap - g.taken - g.waiting)::int
  from cohorts c
  join sites si on (c.program = 'in_person' and si.kind = 'in_person')
                or (c.program = 'hybrid' and si.kind = 'clinical' and coalesce(si.active, true) and exists (
                     select 1 from cohort_sites cs where cs.cohort_id = c.id and cs.site_id = si.id and cs.availability in ('both', p_sched)))
  cross join lateral private.cna_group(c.id, si.id, p_sched) g
  where c.id = p_cohort and g.taken + g.waiting < g.cap
  order by si.sort_order nulls last, si.name;
$$;

-- What the Student Portal needs: is this student's group full, and what can they choose instead?
create or replace function public.cna_seat_info(p_student uuid)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare s students; c cohorts; si sites; g record; paid boolean; is_full boolean; wl_open boolean; v_sched text; waiting int;
  sites_j jsonb := '[]'; classes_j jsonb := '[]';
begin
  select * into s from students where id = p_student;
  if s.id is null or s.program not in ('hybrid', 'in_person') or s.withdrawn or s.dropped then return jsonb_build_object('applies', false); end if;
  paid := exists (select 1 from payments p where p.student_id = s.id and coalesce(p.status, 'confirmed') = 'confirmed' and p.amount > 0);
  select * into c from cohorts where id = coalesce(s.clinical_cohort_id, s.cohort_id);
  if paid or s.waitlist or c.id is null or s.site_id is null or coalesce(s.clinical_later, false) then
    return jsonb_build_object('applies', false, 'paid', paid, 'waitlist', s.waitlist);
  end if;
  v_sched := case when s.program = 'in_person' then 'weekday' else coalesce(s.schedule, 'weekday') end;
  select * into g from private.cna_group(c.id, s.site_id, v_sched);
  is_full := g.taken + g.waiting >= g.cap;   -- paid students already waiting come before new payers
  select * into si from sites where id = s.site_id;
  if not is_full then return jsonb_build_object('applies', true, 'full', false, 'seats_left', g.cap - g.taken - g.waiting); end if;
  wl_open := c.waitlist_seats is null or g.waiting < c.waitlist_seats;
  -- Another San Jose facility in the same class and schedule (Hybrid, when their facility is in San Jose).
  if s.program = 'hybrid' and coalesce(si.city, '') ilike 'san jose%' then
    select coalesce(jsonb_agg(jsonb_build_object('site_id', o.site_id, 'site', o.site, 'city', o.city, 'seats_left', o.seats_left)), '[]') into sites_j
    from private.cna_open_groups(c.id, v_sched) o where o.site_id <> s.site_id and coalesce(o.city, '') ilike 'san jose%';
  end if;
  -- The next three later classes with open seats (same program and schedule).
  select coalesce(jsonb_agg(x order by x->>'start'), '[]') into classes_j from (
    select jsonb_build_object('cohort_id', k.id, 'start', k.start_date,
             'end', case when v_sched = 'weekend' then coalesce(k.weekend_end, k.weekday_end) else coalesce(k.weekday_end, k.weekend_end) end,
             'groups', (select jsonb_agg(jsonb_build_object('site_id', o.site_id, 'site', o.site, 'city', o.city, 'seats_left', o.seats_left)
                                         order by (o.site_id = s.site_id) desc, o.seats_left desc) from private.cna_open_groups(k.id, v_sched) o)) x
    from cohorts k
    where k.program = s.program and k.open and not k.archived and k.start_date > c.start_date and k.start_date >= current_date
      and (k.closes_on is null or k.closes_on >= current_date)
      and exists (select 1 from private.cna_open_groups(k.id, v_sched))
    order by k.start_date limit 3) q;
  return jsonb_build_object('applies', true, 'full', true, 'program', s.program, 'schedule', v_sched,
    'group', jsonb_build_object('cohort_id', c.id, 'start', c.start_date, 'site_id', s.site_id, 'site', si.name, 'city', si.city, 'cap', g.cap, 'taken', g.taken, 'waiting', g.waiting),
    'waitlist_open', wl_open, 'sites', sites_j, 'classes', classes_j);
end $$;

-- Apply a choice (re-checked here, first come first served) and save it for staff to confirm.
create or replace function public.cna_seat_choose(p_student uuid, p_kind text, p_cohort bigint, p_site bigint, p_source text default 'portal', p_by text default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare info jsonb; s students; k cohorts; ok boolean; v_end date; rid bigint; v_label text;
begin
  info := public.cna_seat_info(p_student);
  if not coalesce((info->>'full')::boolean, false) then raise exception 'Your group has a seat now. Reload the page and pay as usual.' using errcode = 'P0001'; end if;
  select * into s from students where id = p_student;
  if p_kind = 'waitlist' then
    if not (info->>'waitlist_open')::boolean then raise exception 'This group''s waitlist is full too. Choose another option.' using errcode = 'P0001'; end if;
    update students set waitlist = true where id = s.id;
    v_label := 'Waitlist for the full group';
  elsif p_kind = 'site' then
    ok := exists (select 1 from jsonb_array_elements(info->'sites') e where (e->>'site_id')::bigint = p_site);
    if not ok then raise exception 'That facility just filled up. Reload the page and choose again.' using errcode = 'P0001'; end if;
    update students set site_id = p_site where id = s.id;
    v_label := 'Moved to ' || (select name from sites where id = p_site);
  elsif p_kind = 'class' then
    ok := exists (select 1 from jsonb_array_elements(info->'classes') e, jsonb_array_elements(e->'groups') gg
                  where (e->>'cohort_id')::bigint = p_cohort and (gg->>'site_id')::bigint = p_site);
    if not ok then raise exception 'That class just filled up. Reload the page and choose again.' using errcode = 'P0001'; end if;
    select * into k from cohorts where id = p_cohort;
    v_end := case when (info->>'schedule') = 'weekend' then coalesce(k.weekend_end, k.weekday_end) else coalesce(k.weekday_end, k.weekend_end) end;
    update students set cohort_id = p_cohort, clinical_cohort_id = case when clinical_cohort_id is null then null else p_cohort end,
      site_id = p_site, end_date = v_end where id = s.id;
    v_label := 'Moved to the ' || to_char(k.start_date, 'Mon FMDD, YYYY') || ' class at ' || (select name from sites where id = p_site);
  else raise exception 'Choose an option.' using errcode = 'P0001';
  end if;
  insert into seat_requests (student_id, kind, from_cohort_id, from_site_id, schedule, to_cohort_id, to_site_id, source)
  values (s.id, p_kind, (info->'group'->>'cohort_id')::bigint, (info->'group'->>'site_id')::bigint, info->>'schedule',
          case when p_kind = 'class' then p_cohort else (info->'group'->>'cohort_id')::bigint end,
          case when p_kind = 'waitlist' then (info->'group'->>'site_id')::bigint else p_site end, p_source)
  returning id into rid;
  insert into activity_log (user_email, action, student_id, student_name, details)
  values (coalesce(p_by, s.email), 'Group full: seat choice', s.id, s.last_name || ', ' || s.first_name, v_label || ' (staff to confirm)');
  return jsonb_build_object('ok', true, 'request_id', rid, 'label', v_label);
end $$;

revoke all on function private.cna_group(bigint, bigint, text), private.cna_open_groups(bigint, text) from public, anon, authenticated;
revoke all on function public.cna_seat_info(uuid), public.cna_seat_choose(uuid, text, bigint, bigint, text, text) from public, anon, authenticated;
grant execute on function public.cna_seat_info(uuid), public.cna_seat_choose(uuid, text, bigint, bigint, text, text) to service_role;
