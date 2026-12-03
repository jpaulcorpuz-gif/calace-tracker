-- LMS Part 9: Inbox (school email).
-- Email itself stays in Gmail: the "inbox" Edge Function reads and sends it with the Google connections the tracker
-- already has (the shared school mailbox, drive_connection row 2, and each staff member's own work email,
-- staff_mailboxes). The database only keeps what Gmail can't:
--   inbox_portal       per student: when they last opened their Inbox in the Student Portal (for the unread dot)
--   inbox_portal_sent  messages students wrote from the portal (rate limit, and who wrote them)
-- Staff access to the shared mailbox is the new "inbox" permission (0 none, 1 read, 2 read and send). It lives in
-- staff.permissions like the other areas, so no column is needed. Both tables are used only by the Edge Function
-- (service role): row level security is on with no policies, so nobody can read them through the API.

create table if not exists public.inbox_portal (
  student_id uuid primary key references public.students(id) on delete cascade,
  seen_at timestamptz not null default now()
);
alter table public.inbox_portal enable row level security;

create table if not exists public.inbox_portal_sent (
  id bigint generated always as identity primary key,
  student_id uuid not null references public.students(id) on delete cascade,
  gmail_id text,
  thread_id text,
  subject text,
  created_at timestamptz not null default now()
);
create index if not exists inbox_portal_sent_student on public.inbox_portal_sent (student_id, created_at desc);
alter table public.inbox_portal_sent enable row level security;

revoke all on public.inbox_portal, public.inbox_portal_sent from anon, authenticated;
