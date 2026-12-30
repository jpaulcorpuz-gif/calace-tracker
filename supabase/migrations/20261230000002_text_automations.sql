-- Text Automations: automatic texts to CNA students through Quo. Everything starts switched off.
-- Only admins can see these tables; every change goes through the "texts" Edge Function.
create table if not exists public.text_config (
  id int primary key default 1 check (id = 1),
  enabled boolean not null default false,        -- the main switch
  approve boolean not null default true,         -- staff approve each text before it goes out
  problem text,                                  -- why sending stopped (no Quo credits, for example)
  last_run timestamptz,
  updated_by text, updated_at timestamptz not null default now()
);
insert into public.text_config (id) values (1) on conflict (id) do nothing;

create table if not exists public.text_rules (
  key text primary key,
  sort int not null,
  is_on boolean not null default false,
  on_since timestamptz,                          -- nothing dated before this is ever sent
  body text not null check (length(body) between 1 and 600),
  updated_by text, updated_at timestamptz not null default now()
);
insert into public.text_rules (key, sort, body) values
 ('pay_due', 1, 'Hi {first_name}, it''s CAL ACE. Your {payment} of {amount} is due {due_date}. Pay in your Student Portal: {portal_link} Already paid? Please ignore this.'),
 ('pay_missed', 2, 'Hi {first_name}, it''s CAL ACE. Your {payment} of {amount} was due {due_date}. Pay here: {portal_link} Need help? Reply to this text.'),
 ('start_hybrid', 3, 'Hi {first_name}, your CNA class starts tomorrow, {start_date}, on Zoom. Join 9 AM to 1 PM or 5 PM to 9 PM. Your link is in the Student Portal, Attendance tab: {portal_link} Please use your full name in Zoom.'),
 ('start_in_person', 4, 'Hi {first_name}, your CNA class starts tomorrow, {start_date}, at 7:30 AM: 1535 Landess Ave, Unit 103, Milpitas. Please arrive a few minutes early.'),
 ('first_morning', 5, 'Good morning {first_name}! Your first CNA class is today on Zoom, 9 AM to 1 PM or 5 PM to 9 PM. Your link is in the Student Portal, Attendance tab: {portal_link}'),
 ('missed_theory', 6, 'Hi {first_name}, we missed you in class {class_day}. Is everything okay? Reply here so we can help you set up your make-up.'),
 ('docs_missing', 7, 'Hi {first_name}, it''s CAL ACE. We still need: {missing_items}. These are {docs_due}. Upload in your Student Portal: {portal_link}'),
 ('clinical_start', 8, 'Hi {first_name}, your clinicals start tomorrow, {clinical_date}, at {clinical_site}. {clinical_address} Please get there early. Questions? Reply here.'),
 ('missed_clinical', 9, 'Hi {first_name}, you were marked absent from clinicals {class_day}. Please reply so we can arrange your make-up.')
on conflict (key) do nothing;

create table if not exists public.text_queue (
  id bigint generated always as identity primary key,
  student_id uuid not null references public.students (id) on delete cascade,
  rule text not null references public.text_rules (key),
  event text not null,                           -- what the text is about (an installment and its due date, a class day)
  send_on date not null,
  body text not null,
  status text not null default 'waiting' check (status in ('waiting', 'ready', 'sending', 'sent', 'failed', 'unsure', 'skipped', 'removed', 'expired')),
  info text,
  external_id text,
  decided_by text, created_at timestamptz not null default now(), taken_at timestamptz, sent_at timestamptz,
  unique (student_id, rule, event)               -- each text goes to a student at most once
);
create index if not exists text_queue_open on public.text_queue (send_on) where status in ('waiting', 'ready', 'sending');
create index if not exists text_queue_sent on public.text_queue (sent_at desc);

do $$ declare t text; begin
  foreach t in array array['text_config', 'text_rules', 'text_queue'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from anon, authenticated', t);
    execute format('grant select on public.%I to authenticated', t);
    execute format('grant all on public.%I to service_role', t);
    execute format('drop policy if exists admins_read on public.%I', t);
    execute format('create policy admins_read on public.%I for select to authenticated using ((select private.is_admin()))', t);
  end loop;
end $$;

-- Every 15 minutes. While the main switch is off the function stops at once.
select cron.schedule('text-automations', '5,20,35,50 * * * *', $cron$
  select net.http_post(
    url := 'https://gtltpewsxxycrmnnhqum.supabase.co/functions/v1/texts/run',
    headers := jsonb_build_object('Content-Type', 'application/json', 'x-cron-key', (select value from private.app_secrets where name = 'cron')),
    body := '{}'::jsonb, timeout_milliseconds := 120000)
$cron$);
