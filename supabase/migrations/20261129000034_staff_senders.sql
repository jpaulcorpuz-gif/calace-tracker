-- Who sent it: texts and emails record the signed-in staff member, whichever mailbox or phone number was used.
--  * Each staff member can connect their own work email (Gmail / Google Workspace, send permission only) and pick it in the From list.
--  * Emails from a personal mailbox CC calace@cna.school; emails from calace@cna.school CC the sender's work email.
--  * Texts still go out from the CAL ACE Quo number, attributed to the staff member's Quo user when one matches.

-- Staff members' own sending mailboxes. Only the Edge Functions (service role) read these.
create table if not exists public.staff_mailboxes (
  staff_email text primary key references public.staff (email) on update cascade on delete cascade,
  account_email text not null,
  refresh_token text not null,
  scopes text,
  connected_at timestamptz not null default now()
);
alter table public.staff_mailboxes enable row level security;

-- Who sent each email, from which address, and its Message-ID (to recognise the copy that lands in the CAL ACE mailbox).
alter table public.email_sends
  add column if not exists from_email text,
  add column if not exists cc text,
  add column if not exists bcc text,
  add column if not exists message_id text,
  add column if not exists gmail_id text,
  add column if not exists sender_name text;
create index if not exists email_sends_message_id on public.email_sends (message_id) where message_id is not null;

-- Optional link from a staff member to their Quo user (texts are attributed to it). Empty = match by email.
alter table public.staff add column if not exists quo_user_id text;
