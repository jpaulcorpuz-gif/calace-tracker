-- LMS Part 5: members, quiz reminders and LMS settings.
--  * Members come from enrollment automatically (paid, active students on a start date and schedule; instructors from
--    the Program Schedule). lms_members holds the authorized exceptions: a student or instructor added by hand, with a
--    reason. Removing one keeps the row (removed_at) so the history stays.
--  * lms_reminders logs every quiz reminder email (sent by hand from Grades, or automatically), so automatic ones
--    repeat only every few days and stop once the quiz is done.
--  * The "lms" setting: quiz deadline time, reminder rules, and whether students see their classmates.
--  * A daily job (8 AM Pacific) sends automatic reminders when they're turned on (off until someone turns them on).
-- Uses the "Attendance & exams" (training) permission: view to see, edit to change. Safe to run more than once.

create table if not exists public.lms_members (
  id bigint generated always as identity primary key,
  cohort_id bigint not null references public.cohorts (id) on delete cascade,
  track text check (track in ('weekday', 'weekend', 'in_person')),
  kind text not null check (kind in ('student', 'instructor')),
  student_id uuid references public.students (id) on delete cascade,
  name text,
  email text,
  reason text not null,
  added_by text not null default private.actor(),
  added_at timestamptz not null default now(),
  removed_at timestamptz,
  removed_by text,
  removed_reason text,
  check (kind <> 'student' or student_id is not null),
  check (kind <> 'instructor' or coalesce(trim(name), '') <> '')
);
create index if not exists lms_members_cohort on public.lms_members (cohort_id, track) where removed_at is null;

create table if not exists public.lms_reminders (
  id bigint generated always as identity primary key,
  student_id uuid not null references public.students (id) on delete cascade,
  quiz_id bigint references public.quizzes (id) on delete set null,
  kind text not null check (kind in ('manual', 'before', 'overdue', 'failed')),
  subject text,
  status text not null default 'sent' check (status in ('sent', 'failed')),
  error text,
  sent_by text not null default 'Automatic reminders',
  sent_at timestamptz not null default now()
);
create index if not exists lms_reminders_student on public.lms_reminders (student_id, quiz_id, kind, sent_at desc);

alter table public.lms_members enable row level security;
alter table public.lms_reminders enable row level security;
drop policy if exists "read lms_members" on public.lms_members;
create policy "read lms_members" on public.lms_members for select to authenticated using ((select private.perm('training')) >= 1);
drop policy if exists "add lms_members" on public.lms_members;
create policy "add lms_members" on public.lms_members for insert to authenticated with check ((select private.perm('training')) = 2);
drop policy if exists "change lms_members" on public.lms_members;
create policy "change lms_members" on public.lms_members for update to authenticated using ((select private.perm('training')) = 2) with check ((select private.perm('training')) = 2);
drop policy if exists "read lms_reminders" on public.lms_reminders;
create policy "read lms_reminders" on public.lms_reminders for select to authenticated using ((select private.perm('training')) >= 1);
-- (reminders are written only by the lms function)

-- Log member changes.
create or replace function private.log_lms_member() returns trigger
language plpgsql security definer set search_path = '' as $$
declare s public.students; c public.cohorts; who text;
begin
  select * into c from public.cohorts where id = new.cohort_id;
  if new.student_id is not null then select * into s from public.students where id = new.student_id; end if;
  who := coalesce(s.first_name || ' ' || s.last_name, new.name);
  if tg_op = 'INSERT' then
    insert into public.activity_log (user_email, action, student_id, student_name, details)
    values (private.actor(), 'LMS member added', new.student_id, case when s.id is not null then s.last_name || ', ' || s.first_name end,
      initcap(new.kind) || ' ' || who || ' added to ' || to_char(c.start_date, 'Mon DD, YYYY') || ' · ' || new.reason);
  elsif new.removed_at is not null and old.removed_at is null then
    new.removed_by := private.actor();
    insert into public.activity_log (user_email, action, student_id, student_name, details)
    values (private.actor(), 'LMS member removed', new.student_id, case when s.id is not null then s.last_name || ', ' || s.first_name end,
      initcap(new.kind) || ' ' || who || ' removed from ' || to_char(c.start_date, 'Mon DD, YYYY') || coalesce(' · ' || new.removed_reason, ''));
  end if;
  return new;
end $$;
drop trigger if exists lms_members_log_ins on public.lms_members;
create trigger lms_members_log_ins after insert on public.lms_members for each row execute function private.log_lms_member();
drop trigger if exists lms_members_log_upd on public.lms_members;
create trigger lms_members_log_upd before update on public.lms_members for each row execute function private.log_lms_member();

-- The "lms" setting (defaults) and who may change it: staff with training edit access, like "attendance".
insert into public.settings (key, value) values ('lms', jsonb_build_object(
  'deadline_time', '17:00', 'deadline_days', 1, 'show_members', true,
  'reminders', jsonb_build_object('enabled', false, 'before_hours', 48, 'overdue', true, 'failed', true, 'repeat_days', 3)))
on conflict (key) do nothing;
drop policy if exists "add settings" on public.settings;
create policy "add settings" on public.settings for insert to authenticated with check ((select private.is_admin())
  or (key = 'lead_emails' and (select private.perm('leads')) = 2) or (key in ('attendance', 'lms') and (select private.perm('training')) = 2));
drop policy if exists "change settings" on public.settings;
create policy "change settings" on public.settings for update to authenticated
  using ((select private.is_admin()) or (key = 'lead_emails' and (select private.perm('leads')) = 2) or (key in ('attendance', 'lms') and (select private.perm('training')) = 2))
  with check ((select private.is_admin()) or (key = 'lead_emails' and (select private.perm('leads')) = 2) or (key in ('attendance', 'lms') and (select private.perm('training')) = 2));

-- The daily job: a private token the lms function checks, and the schedule (8 AM Pacific = 15:00 or 16:00 UTC; 15:00 UTC).
insert into private.job_tokens (name, token) values ('lms_reminders', encode(extensions.gen_random_bytes(24), 'hex')) on conflict (name) do nothing;
create or replace function public.lms_job_ok(p_token text) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from private.job_tokens where name = 'lms_reminders' and token = p_token)
$$;
revoke all on function public.lms_job_ok(text) from public, anon, authenticated;
grant execute on function public.lms_job_ok(text) to service_role;

do $$ begin
  perform cron.unschedule('lms-reminders');
exception when others then null; end $$;
select cron.schedule('lms-reminders', '0 15 * * *', $job$
  select net.http_post(
    url := 'https://gtltpewsxxycrmnnhqum.supabase.co/functions/v1/lms/run',
    headers := jsonb_build_object('Content-Type', 'application/json', 'x-job-token', (select token from private.job_tokens where name = 'lms_reminders')),
    body := '{}'::jsonb, timeout_milliseconds := 120000)
$job$);
