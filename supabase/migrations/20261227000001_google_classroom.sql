-- View-only Google Classroom page in the staff app (Student Management > Learning Management System > Google Classroom).
-- The "gclassroom" Edge Function reads classes with the office account's offline access; these tables hold that connection.
-- Neither table has a policy, so only the server (service role) can read or write them.
create table if not exists public.google_classroom_connection (
  id            integer primary key default 1 check (id = 1),
  refresh_token text not null,
  account_email text not null,
  connected_by  text not null,
  connected_at  timestamptz not null default now()
);
alter table public.google_classroom_connection enable row level security;
revoke all on public.google_classroom_connection from anon, authenticated;
comment on table public.google_classroom_connection is 'Google Classroom offline access (view only). Server only.';

create table if not exists public.google_classroom_states (
  state      text primary key,
  created_by text not null,
  return_to  text not null,
  created_at timestamptz not null default now()
);
alter table public.google_classroom_states enable row level security;
revoke all on public.google_classroom_states from anon, authenticated;
comment on table public.google_classroom_states is 'One-time codes for the Google Classroom sign-in. Server only.';
