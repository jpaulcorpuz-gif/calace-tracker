-- LMS v2 Part 5: each clinical date can have its own instructor (the schedule sheets rotate instructors by day).
--  * lms_clinical_sessions.instructor: who teaches that date; empty means the group's instructor.
--  * Attendance keeps the date's instructor (else the group's), like it keeps the day's facility.
-- Safe to run more than once.

alter table public.lms_clinical_sessions add column if not exists instructor text;

create or replace function private.guard_lms_catt() returns trigger
language plpgsql security definer set search_path = '' as $$
declare s record; g record;
begin
  select * into s from public.lms_clinical_sessions where id = new.session_id;
  select * into g from public.lms_clinical_groups where id = s.group_id;
  if tg_op = 'UPDATE' and (new.session_id <> old.session_id or new.student_id <> old.student_id) then raise exception 'Record a different date instead.'; end if;
  if s.student_id is not null then
    if s.student_id <> new.student_id then raise exception 'That date belongs to another student.'; end if;
  elsif private.lms_group_at(g.classroom_id, new.student_id, s.day) is distinct from g.id
     or exists (select 1 from public.lms_clinical_sessions o where o.replaces = s.id and o.student_id = new.student_id) then
    raise exception 'This student isn''t scheduled with this group on that date.';
  end if;
  if new.credited_hours > s.hours then raise exception 'Credited hours can''t be more than the shift''s % hours.', s.hours; end if;
  if tg_op = 'INSERT' then new.facility_id := private.lms_facility_at(g.id, s.day); new.instructor := coalesce(nullif(trim(s.instructor), ''), g.instructor); end if;
  new.marked_by := private.actor(); new.marked_at := now();
  return new;
end $$;
