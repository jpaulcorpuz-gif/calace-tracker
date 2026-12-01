-- Billing & Payments, part 6: office card terminal, Unmatched Transactions and automatic payment reminders.
--  * unmatched_transactions  card / terminal payments that couldn't be matched to a student, waiting for staff to assign.
--                            One row per provider transaction, so nothing is imported twice.
--  * billing_reminders       every reminder sent (or tried), one per installment, due date, timing and channel: never twice.
--  * A daily job (8:00 AM Pacific) asks the billing Edge Function to send the reminders that are due. It only sends when
--    reminders are turned on under Billing & Payments → Settings, and never for paid, verifying, withdrawn or dropped accounts.
-- Safe to run more than once.

create table if not exists public.unmatched_transactions (
  id bigint generated always as identity primary key,
  provider text not null default 'stripe' check (provider in ('stripe', 'square', 'clover', 'other')),
  external_id text not null,
  amount numeric(10, 2) not null check (amount > 0),
  paid_at timestamptz,
  description text,
  card text,
  suggested_student_id uuid references public.students (id) on delete set null,
  status text not null default 'open' check (status in ('open', 'assigned', 'ignored')),
  student_id uuid references public.students (id) on delete set null,
  payment_id bigint references public.payments (id) on delete set null,
  note text,
  raw jsonb not null default '{}'::jsonb,
  created_by text not null default private.actor(),
  created_at timestamptz not null default now(),
  assigned_by text, assigned_at timestamptz,
  unique (provider, external_id)
);
alter table public.unmatched_transactions enable row level security;
drop policy if exists "read unmatched" on public.unmatched_transactions;
create policy "read unmatched" on public.unmatched_transactions for select to authenticated using ((select private.perm('payments')) >= 1);
drop policy if exists "add unmatched" on public.unmatched_transactions;
create policy "add unmatched" on public.unmatched_transactions for insert to authenticated with check ((select private.perm('payments')) = 2 and status = 'open');
drop policy if exists "assign unmatched" on public.unmatched_transactions;
create policy "assign unmatched" on public.unmatched_transactions for update to authenticated
  using ((select private.perm('payments')) = 2 and (select private.flag('verify_payments')))
  with check ((select private.perm('payments')) = 2 and (select private.flag('verify_payments')));

create or replace function private.log_unmatched() returns trigger
language plpgsql security definer set search_path = '' as $$
declare s_name text;
begin
  if tg_op = 'UPDATE' and new.status is not distinct from old.status then return new; end if;
  if new.student_id is not null then select last_name || ', ' || first_name into s_name from public.students where id = new.student_id; end if;
  insert into public.activity_log (user_email, action, student_id, student_name, details)
  values (private.actor(), case when tg_op = 'INSERT' then 'Unmatched transaction added' when new.status = 'assigned' then 'Unmatched transaction assigned' else 'Unmatched transaction ' || new.status end,
    new.student_id, s_name, initcap(new.provider) || ' ' || new.external_id || ' $' || new.amount::text || coalesce(' · ' || new.note, ''));
  return new;
end $$;
drop trigger if exists unmatched_log on public.unmatched_transactions;
create trigger unmatched_log after insert or update on public.unmatched_transactions for each row execute function private.log_unmatched();

create table if not exists public.billing_reminders (
  id bigint generated always as identity primary key,
  student_id uuid not null references public.students (id) on delete cascade,
  stage text not null,
  due_date date not null,
  offset_days integer not null,
  channel text not null check (channel in ('email', 'sms')),
  amount numeric(10, 2),
  status text not null default 'sent' check (status in ('sent', 'failed')),
  detail text,
  sent_at timestamptz not null default now(),
  unique (student_id, stage, due_date, offset_days, channel)
);
create index if not exists billing_reminders_sent on public.billing_reminders (sent_at desc);
alter table public.billing_reminders enable row level security;
drop policy if exists "read reminders" on public.billing_reminders;
create policy "read reminders" on public.billing_reminders for select to authenticated using ((select private.perm('payments')) >= 1);

do $$ begin
  begin alter publication supabase_realtime add table public.unmatched_transactions; exception when duplicate_object then null; when undefined_object then null; end;
end $$;

-- The daily job proves itself to the Edge Function with a random token that only the database and the function can read.
create table if not exists private.job_tokens (name text primary key, token text not null);
insert into private.job_tokens (name, token) values ('billing_reminders', encode(extensions.gen_random_bytes(24), 'hex')) on conflict (name) do nothing;
create or replace function public.billing_job_ok(p_token text) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from private.job_tokens where name = 'billing_reminders' and token = p_token)
$$;
revoke all on function public.billing_job_ok(text) from public, anon, authenticated;
grant execute on function public.billing_job_ok(text) to service_role;

do $$ begin
  perform cron.unschedule('billing-reminders');
exception when others then null; end $$;
select cron.schedule('billing-reminders', '0 16 * * *', $job$
  select net.http_post(
    url := 'https://gtltpewsxxycrmnnhqum.supabase.co/functions/v1/billing/reminders-run',
    headers := jsonb_build_object('Content-Type', 'application/json', 'x-job-token', (select token from private.job_tokens where name = 'billing_reminders')),
    body := '{}'::jsonb, timeout_milliseconds := 120000)
$job$);

-- Defaults: reminders off until an admin turns them on; the office terminal uses Stripe Terminal.
update public.settings set value = value
  || case when value ? 'reminders' then '{}'::jsonb else jsonb_build_object('reminders', jsonb_build_object('enabled', false, 'offsets', jsonb_build_array(-7, -3, 0, 3), 'email', true, 'sms', false)) end
  || case when value ? 'terminal' then '{}'::jsonb else jsonb_build_object('terminal', jsonb_build_object('provider', 'stripe', 'reader_id', '', 'location', '', 'auto_import', true)) end
where key = 'billing';
