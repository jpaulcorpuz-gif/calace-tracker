-- LMS Part 6: Zoom attendance for CNA Hybrid theory.
--  * Two recurring Zoom meetings per start date and schedule (AM 9-1 and PM 5-9 Pacific), made by the zoom function
--    from the published Program Schedule. Each student joins with a personal registration link (zoom_registrants),
--    so Zoom's reports say who they are. Never matched by display name alone.
--  * zoom_participation keeps every join/leave segment from Zoom's past-meeting reports.
--  * Credit per class day: one full session = 4 hours (at least 3 h 45 min connected inside the session, reconnects
--    merged, AM and PM never combined). Partial sessions and anyone Zoom couldn't match go to Review Exceptions.
--  * Zoom-based attendance rows (source 'zoom') wait for instructor verification. Staff decisions always win.
--  * Zoom keys go in Supabase secrets (ZOOM_ACCOUNT_ID, ZOOM_CLIENT_ID, ZOOM_CLIENT_SECRET), never here.
-- Uses the "Attendance & exams" (training) permission. Safe to run more than once.

-- Attendance rows can now come from Zoom, carry minutes and flags, and be verified.
alter table public.attendance drop constraint if exists attendance_source_check;
alter table public.attendance add constraint attendance_source_check check (source in ('student', 'staff', 'zoom'));
alter table public.attendance
  add column if not exists session text check (session in ('am', 'pm')),
  add column if not exists minutes numeric(6, 1),
  add column if not exists credited_hours numeric(4, 2),
  add column if not exists flags text[] not null default '{}',
  add column if not exists detail jsonb,
  add column if not exists verified_by text,
  add column if not exists verified_at timestamptz;

create table if not exists public.zoom_meetings (
  id bigint generated always as identity primary key,
  cohort_id bigint not null references public.cohorts (id) on delete cascade,
  track text not null check (track in ('weekday', 'weekend', 'in_person')),
  session text not null check (session in ('am', 'pm')),
  zoom_id text not null,
  topic text,
  host_email text,
  start_url_note text,
  join_url text,
  occurrences jsonb not null default '[]',      -- [{id, start}] class days kept on the meeting
  status text not null default 'active' check (status in ('active', 'removed')),
  created_by text not null default private.actor(),
  created_at timestamptz not null default now(),
  last_synced_at timestamptz
);
create unique index if not exists zoom_meetings_one on public.zoom_meetings (cohort_id, track, session) where status = 'active';

create table if not exists public.zoom_registrants (
  id bigint generated always as identity primary key,
  meeting_id bigint not null references public.zoom_meetings (id) on delete cascade,
  student_id uuid not null references public.students (id) on delete cascade,
  registrant_id text not null,
  join_url text not null,
  created_at timestamptz not null default now(),
  unique (meeting_id, student_id)
);

create table if not exists public.zoom_participation (
  id bigint generated always as identity primary key,
  meeting_id bigint not null references public.zoom_meetings (id) on delete cascade,
  day date not null,
  session text not null check (session in ('am', 'pm')),
  instance_uuid text not null,
  participant_key text not null,               -- Zoom's participant id + join time, so re-syncing doesn't duplicate
  name text,
  email text,
  registrant_id text,
  join_time timestamptz,
  leave_time timestamptz,
  duration_sec int,
  student_id uuid references public.students (id) on delete set null,
  matched_by text check (matched_by in ('registrant', 'email', 'manual')),
  ignored boolean not null default false,
  synced_at timestamptz not null default now(),
  unique (meeting_id, instance_uuid, participant_key)
);
create index if not exists zoom_participation_day on public.zoom_participation (meeting_id, day);

alter table public.zoom_meetings enable row level security;
alter table public.zoom_registrants enable row level security;
alter table public.zoom_participation enable row level security;
do $$ declare t text; begin
  foreach t in array array['zoom_meetings', 'zoom_registrants', 'zoom_participation'] loop
    execute format('drop policy if exists "read %1$s" on public.%1$I', t);
    execute format('create policy "read %1$s" on public.%1$I for select to authenticated using ((select private.perm(''training'')) >= 1)', t);
  end loop;
end $$;
-- Staff match or ignore unmatched Zoom attendees here; everything else is written by the zoom function.
drop policy if exists "match zoom_participation" on public.zoom_participation;
create policy "match zoom_participation" on public.zoom_participation for update to authenticated using ((select private.perm('training')) = 2) with check ((select private.perm('training')) = 2);

-- Log verification and matching.
create or replace function private.log_zoom_verify() returns trigger
language plpgsql security definer set search_path = '' as $$
declare s public.students;
begin
  if new.verified_at is not null and old.verified_at is null then
    select * into s from public.students where id = new.student_id;
    insert into public.activity_log (user_email, action, student_id, student_name, details)
    values (coalesce(new.verified_by, private.actor()), 'Attendance verified', new.student_id, s.last_name || ', ' || s.first_name,
      to_char(new.day, 'Mon DD, YYYY') || ' · ' || new.status || coalesce(' · ' || upper(new.session) || ' session', '') || coalesce(' · ' || new.minutes || ' min on Zoom', ''));
  end if;
  return new;
end $$;
drop trigger if exists attendance_verify_log on public.attendance;
create trigger attendance_verify_log after update on public.attendance for each row execute function private.log_zoom_verify();

-- The "zoom" setting: on/off for Zoom-based attendance, the default host, and the rules.
insert into public.settings (key, value) values ('zoom', jsonb_build_object('enabled', false, 'host_email', '', 'full_minutes', 225, 'late_minutes', 10))
on conflict (key) do nothing;
drop policy if exists "add settings" on public.settings;
create policy "add settings" on public.settings for insert to authenticated with check ((select private.is_admin())
  or (key = 'lead_emails' and (select private.perm('leads')) = 2) or (key in ('attendance', 'lms', 'zoom') and (select private.perm('training')) = 2));
drop policy if exists "change settings" on public.settings;
create policy "change settings" on public.settings for update to authenticated
  using ((select private.is_admin()) or (key = 'lead_emails' and (select private.perm('leads')) = 2) or (key in ('attendance', 'lms', 'zoom') and (select private.perm('training')) = 2))
  with check ((select private.is_admin()) or (key = 'lead_emails' and (select private.perm('leads')) = 2) or (key in ('attendance', 'lms', 'zoom') and (select private.perm('training')) = 2));

-- Nightly: pull Zoom reports for the day's sessions (11:30 PM Pacific, after the evening session).
insert into private.job_tokens (name, token) values ('zoom_sync', encode(extensions.gen_random_bytes(24), 'hex')) on conflict (name) do nothing;
create or replace function public.zoom_job_ok(p_token text) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from private.job_tokens where name = 'zoom_sync' and token = p_token)
$$;
revoke all on function public.zoom_job_ok(text) from public, anon, authenticated;
grant execute on function public.zoom_job_ok(text) to service_role;
do $$ begin
  perform cron.unschedule('zoom-sync');
exception when others then null; end $$;
select cron.schedule('zoom-sync', '30 7 * * *', $job$
  select net.http_post(
    url := 'https://gtltpewsxxycrmnnhqum.supabase.co/functions/v1/zoom/sync',
    headers := jsonb_build_object('Content-Type', 'application/json', 'x-job-token', (select token from private.job_tokens where name = 'zoom_sync')),
    body := '{}'::jsonb, timeout_milliseconds := 300000)
$job$);
