-- Staff can hold a CNA seat for one unpaid student (2026-12-24). The class keeps its seat and waitlist limits: a held
-- seat counts as taken for everyone else, and only that student can pay for it. A hold is for one group (class +
-- facility + schedule) and ends by itself after its last day, when the student pays, or if they change group.
alter table public.students add column if not exists seat_hold_until date;
alter table public.students add column if not exists seat_hold_for text;

create or replace function private.seat_key(s public.students) returns text language sql immutable set search_path = public as $$
  select coalesce(s.clinical_cohort_id, s.cohort_id) || '|' || s.site_id || '|' || case when s.program = 'in_person' then 'weekday' else coalesce(s.schedule, 'weekday') end
$$;
create or replace function private.seat_held(s public.students) returns boolean language sql stable set search_path = public as $$
  select coalesce(s.seat_hold_until >= (now() at time zone 'America/Los_Angeles')::date and s.seat_hold_for = private.seat_key(s)
    and not s.waitlist and not s.withdrawn and not s.dropped and not coalesce(s.clinical_later, false), false)
$$;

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
      and (exists (select 1 from payments p where p.student_id = s.id and coalesce(p.status, 'confirmed') = 'confirmed' and p.amount > 0)
           or private.seat_held(s)))   -- a seat staff are holding counts as taken for everyone else
  select (select n from lim), (select count(*) from here where not waitlist)::int, (select count(*) from here where waitlist)::int;
$$;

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
  if private.seat_held(s) then return jsonb_build_object('applies', true, 'full', false, 'held', true, 'held_until', s.seat_hold_until); end if;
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

-- Hold a seat until a date, or release it (p_until null). Only staff who can edit CNA students.
create or replace function public.cna_seat_hold(p_student uuid, p_until date default null)
returns public.students language plpgsql security definer set search_path = public as $$
declare s students; c cohorts; g record; t date := (now() at time zone 'America/Los_Angeles')::date;
begin
  if private.perm('cna') <> 2 then raise exception 'You don''t have permission to hold seats. Ask an admin for access.' using errcode = '42501'; end if;
  perform pg_advisory_xact_lock(hashtext('cna_seat_hold'));   -- two staff can't hold the last seat at once
  select * into s from students where id = p_student for update;
  if s.id is null then raise exception 'Student not found.' using errcode = 'P0001'; end if;
  if p_until is null then
    update students set seat_hold_until = null, seat_hold_for = null where id = s.id returning * into s; return s;
  end if;
  if s.program not in ('hybrid', 'in_person') or s.withdrawn or s.dropped then raise exception 'Only an active CNA student can have a seat held.' using errcode = 'P0001'; end if;
  if exists (select 1 from payments p where p.student_id = s.id and coalesce(p.status, 'confirmed') = 'confirmed' and p.amount > 0) then
    raise exception 'This student has already paid, so a hold isn''t needed.' using errcode = 'P0001'; end if;
  select * into c from cohorts where id = coalesce(s.clinical_cohort_id, s.cohort_id);
  if c.id is null or s.site_id is null or coalesce(s.clinical_later, false) then raise exception 'Choose the start date and clinical site first, then hold the seat.' using errcode = 'P0001'; end if;
  if p_until < t then raise exception 'Choose today or a later date.' using errcode = 'P0001'; end if;
  if p_until > greatest(c.start_date, t) then raise exception 'The hold can''t go past the first day of class.' using errcode = 'P0001'; end if;
  select * into g from private.cna_group(c.id, s.site_id, case when s.program = 'in_person' then 'weekday' else coalesce(s.schedule, 'weekday') end);
  if g.taken - (case when private.seat_held(s) then 1 else 0 end) >= g.cap then
    raise exception 'All % seats are already paid or held, so there is no seat to hold.', g.cap using errcode = 'P0001'; end if;
  s.waitlist := false;
  update students set waitlist = false, seat_hold_until = p_until, seat_hold_for = private.seat_key(s) where id = s.id returning * into s;
  return s;
end $$;

revoke all on function private.seat_key(public.students), private.seat_held(public.students), private.cna_group(bigint, bigint, text) from public, anon, authenticated;
revoke all on function public.cna_seat_info(uuid) from public, anon, authenticated;
grant execute on function public.cna_seat_info(uuid) to service_role;
revoke all on function public.cna_seat_hold(uuid, date) from public, anon;
grant execute on function public.cna_seat_hold(uuid, date) to authenticated;
