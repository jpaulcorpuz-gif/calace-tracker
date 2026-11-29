-- Student dashboard (jpaulcorpuz-gif.github.io/student). Students never read tables directly: the "student" Edge Function
-- signs them in by email, finds their own student row, and returns only their data.

-- Announcements staff post from the tracker (Tools › Student Portal), shown on the student dashboard.
create table if not exists public.announcements (
  id bigint generated always as identity primary key,
  title text not null,
  body text,
  program text,                       -- null = everyone; or hybrid / in_person
  cohort_id bigint references public.cohorts(id) on delete cascade,   -- null = every start date
  pinned boolean not null default false,
  starts_on date not null default current_date,
  ends_on date,
  created_by text,
  created_at timestamptz not null default now()
);
create index if not exists announcements_dates on public.announcements (starts_on, ends_on);
alter table public.announcements enable row level security;
create policy "read announcements" on public.announcements for select to authenticated using ((select private.is_staff()));
create policy "manage announcements" on public.announcements for all to authenticated
  using ((select private.is_admin()) or (select private.perm('cna')) = 2)
  with check ((select private.is_admin()) or (select private.perm('cna')) = 2);

-- When a student last opened the dashboard (shown on their profile in the tracker).
alter table public.students add column if not exists portal_seen_at timestamptz;
