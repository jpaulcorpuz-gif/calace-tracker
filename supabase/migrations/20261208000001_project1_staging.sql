-- Project1 dry run: a staging copy of the Project1 Sheet, so it can be compared with the tracker before anything is imported.
-- Only the service role can read or write these tables (RLS on, no policies). Nothing here changes tracker data.
create table if not exists public.project1_staging (
  tab text not null,
  row_num int not null,
  data jsonb not null,
  pulled_at timestamptz not null default now(),
  primary key (tab, row_num)
);
alter table public.project1_staging enable row level security;

-- One-time key that lets the project1-preview function run without a staff sign-in. Set and cleared by an admin in SQL.
create table if not exists public.project1_preview_key (
  id int primary key default 1 check (id = 1),
  key text not null,
  expires_at timestamptz not null
);
alter table public.project1_preview_key enable row level security;
