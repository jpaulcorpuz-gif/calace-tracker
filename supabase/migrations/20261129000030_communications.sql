-- Communications: texts and calls from Quo, emails from Gmail (calace@cna.school), on each student's card and on a
-- Communications page. Full conversations are read live from Quo and Gmail by the "comms" Edge Function; this table
-- only keeps the recent activity feed (new texts, missed calls, voicemails, incoming emails) with read/unread.

create table if not exists public.comm_events (
  id bigint generated always as identity primary key,
  source text not null check (source in ('quo', 'gmail', 'tracker')),
  kind text not null check (kind in ('sms', 'call', 'voicemail', 'email')),
  direction text check (direction in ('incoming', 'outgoing')),
  external_id text unique,
  phone text, email text,
  student_id uuid references public.students (id) on delete set null,
  who text, title text, preview text, status text,
  occurred_at timestamptz not null default now(),
  read_at timestamptz, read_by text,
  data jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);
create index if not exists comm_events_when on public.comm_events (occurred_at desc);
create index if not exists comm_events_student on public.comm_events (student_id, occurred_at desc);
alter table public.comm_events enable row level security;
create policy "staff read communications" on public.comm_events for select to authenticated using ((select private.is_staff()));
create policy "staff mark communications read" on public.comm_events for update to authenticated using ((select private.is_staff())) with check ((select private.is_staff()));
alter publication supabase_realtime add table public.comm_events;

-- Who is this? Match a phone number (any format) or an email to a student, preferring a current one.
create or replace function public.comm_match(p_phone text, p_email text)
returns table (student_id uuid, name text)
language sql stable security definer set search_path = '' as $$
  select s.id, btrim(concat_ws(' ', s.first_name, s.last_name))
  from public.students s
  where (length(regexp_replace(coalesce(p_phone, ''), '\D', '', 'g')) >= 10
         and right(regexp_replace(coalesce(s.phone, ''), '\D', '', 'g'), 10) = right(regexp_replace(p_phone, '\D', '', 'g'), 10))
     or (coalesce(p_email, '') <> '' and lower(s.email) = lower(btrim(p_email)))
  order by (s.withdrawn or s.dropped), s.created_at desc
  limit 1
$$;
revoke all on function public.comm_match(text, text) from public, anon, authenticated;
grant execute on function public.comm_match(text, text) to service_role;

-- The Quo webhook signing secret and similar values, readable and writable only by the Edge Function.
create or replace function public.comm_secret(p_name text) returns text
language sql stable security definer set search_path = '' as $$
  select value from private.app_secrets where name = p_name and name like 'quo_%'
$$;
create or replace function public.comm_set_secret(p_name text, p_value text) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if p_name not like 'quo_%' then raise exception 'not allowed'; end if;
  insert into private.app_secrets (name, value) values (p_name, p_value) on conflict (name) do update set value = excluded.value;
end $$;
revoke all on function public.comm_secret(text) from public, anon, authenticated;
revoke all on function public.comm_set_secret(text, text) from public, anon, authenticated;
grant execute on function public.comm_secret(text) to service_role;
grant execute on function public.comm_set_secret(text, text) to service_role;

-- New emails from students reach the feed every 5 minutes (Quo texts and calls arrive instantly by webhook).
select cron.schedule('calace-gmail-feed', '*/5 * * * *', $cron$
  select net.http_post(
    url := 'https://gtltpewsxxycrmnnhqum.supabase.co/functions/v1/comms/gmail-sync',
    headers := jsonb_build_object('Content-Type', 'application/json', 'x-cron-key', (select value from private.app_secrets where name = 'cron')),
    body := '{}'::jsonb)
$cron$);
