-- Billing & Payments, part 5: refunds and withdrawal settlements.
--  * refunds              one record per refund or withdrawal settlement, with the calculation, approval and payout.
--  * students.verified_hours   theory + clinical hours staff have verified (used by the refund calculator and the
--                              Student Portal estimator; nothing else changes because of it).
--  * billing_documents    two new kinds: Refund Statement (REF-2026-00001) and Credit Memo (CM-2026-00001).
--  * "Can approve refunds" staff permission (admins always can).
-- Refund money leaves only when someone who can approve refunds processes it. A student's refund review request
-- never withdraws them, refunds money, adds charges or cancels installments. Safe to run more than once.

alter table public.students add column if not exists verified_hours numeric(6, 2);

create table if not exists public.refunds (
  id bigint generated always as identity primary key,
  student_id uuid not null references public.students (id) on delete cascade,
  kind text not null check (kind in ('withdrawal', 'full', 'partial', 'custom', 'duplicate', 'overpayment')),
  status text not null default 'draft' check (status in ('draft', 'pending_review', 'pending_approval', 'approved', 'processing', 'refunded',
    'balance_due', 'settled', 'rejected', 'failed', 'cancelled')),
  source text not null default 'staff' check (source in ('staff', 'student')),
  -- the calculation (withdrawal) or the original transaction (ordinary refunds)
  withdrawal_date date,
  after_day1 boolean,
  hours numeric(6, 2),
  rate numeric(10, 2),
  supplies text check (supplies in ('none', 'returned', 'used')),
  paid_total numeric(10, 2),
  prior_refunds numeric(10, 2) not null default 0,
  training_deduction numeric(10, 2) not null default 0,
  registration_deduction numeric(10, 2) not null default 0,
  supplies_deduction numeric(10, 2) not null default 0,
  calculated numeric(10, 2),                 -- positive = refund, negative = estimated balance owed, 0 = nothing either way
  approved_amount numeric(10, 2),            -- what was approved (may differ from calculated, with a reason)
  adjustment_reason text,
  payment_id bigint references public.payments (id) on delete set null,     -- original transaction (ordinary refunds)
  policy jsonb not null default '{}'::jsonb, -- the refund policy used, as it was
  -- payout
  method text check (method in ('stripe', 'zelle', 'cash', 'check', 'none')),
  reference text,
  refund_payment_id bigint references public.payments (id) on delete set null,
  stripe_refund_id text unique,
  student_note text,
  note text,
  created_by text not null default private.actor(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  approved_by text, approved_at timestamptz,
  processed_by text, processed_at timestamptz,
  rejected_reason text
);
create index if not exists refunds_student on public.refunds (student_id);
create index if not exists refunds_open on public.refunds (status) where status not in ('refunded', 'settled', 'rejected', 'cancelled');

alter table public.refunds enable row level security;
drop policy if exists "read refunds" on public.refunds;
create policy "read refunds" on public.refunds for select to authenticated using ((select private.perm('payments')) >= 1);
drop policy if exists "add refunds" on public.refunds;
create policy "add refunds" on public.refunds for insert to authenticated
  with check ((select private.perm('payments')) = 2 and status in ('draft', 'pending_review', 'pending_approval'));
drop policy if exists "change refunds" on public.refunds;
create policy "change refunds" on public.refunds for update to authenticated
  using ((select private.perm('payments')) = 2)
  with check ((select private.perm('payments')) = 2 and (status in ('draft', 'pending_review', 'pending_approval', 'cancelled') or (select private.flag('approve_refunds'))));

-- Approved amounts can't be changed after approval except by someone who can approve refunds (the policy above),
-- and a refund can never be more than what the student has paid, net of earlier refunds.
create or replace function private.guard_refund() returns trigger
language plpgsql security definer set search_path = '' as $$
declare net numeric;
begin
  new.updated_at := now();
  if new.approved_amount is not null and new.approved_amount > 0 then
    select coalesce(sum(amount), 0) into net from public.payments where student_id = new.student_id and status = 'confirmed';
    if new.refund_payment_id is null and new.approved_amount > net + 0.005 then
      raise exception 'A refund can''t be more than the student''s net confirmed payments ($%).', net;
    end if;
  end if;
  if new.calculated is distinct from coalesce(new.approved_amount, new.calculated) and coalesce(btrim(new.adjustment_reason), '') = ''
     and new.status not in ('draft', 'pending_review', 'cancelled', 'rejected') then
    raise exception 'Add the reason the approved amount differs from the calculated amount.';
  end if;
  if tg_op = 'UPDATE' and new.status is distinct from old.status then
    if new.status = 'approved' or (new.status = 'balance_due' and old.status <> 'balance_due') then new.approved_by := coalesce(new.approved_by, private.actor()); new.approved_at := coalesce(new.approved_at, now()); end if;
    if new.status in ('refunded', 'settled') then new.processed_by := coalesce(new.processed_by, private.actor()); new.processed_at := coalesce(new.processed_at, now()); end if;
  end if;
  return new;
end $$;
drop trigger if exists refunds_guard on public.refunds;
create trigger refunds_guard before insert or update on public.refunds for each row execute function private.guard_refund();

create or replace function private.log_refund() returns trigger
language plpgsql security definer set search_path = '' as $$
declare s_name text; amt numeric := coalesce(new.approved_amount, new.calculated);
begin
  if tg_op = 'UPDATE' and new.status is not distinct from old.status and new.approved_amount is not distinct from old.approved_amount then return new; end if;
  select last_name || ', ' || first_name into s_name from public.students where id = new.student_id;
  insert into public.activity_log (user_email, action, student_id, student_name, field, old_value, new_value, details)
  values (private.actor(), case when tg_op = 'INSERT' then case when new.source = 'student' then 'Refund review requested' else 'Refund started' end else 'Refund ' || replace(new.status, '_', ' ') end,
    new.student_id, s_name, 'refund', case when tg_op = 'UPDATE' then old.status end, new.status,
    initcap(new.kind) || coalesce(' $' || amt::text, '') || coalesce(' · ' || new.adjustment_reason, '') || coalesce(' · ' || new.rejected_reason, ''));
  return new;
end $$;
drop trigger if exists refunds_log on public.refunds;
create trigger refunds_log after insert or update on public.refunds for each row execute function private.log_refund();

do $$ begin
  begin alter publication supabase_realtime add table public.refunds; exception when duplicate_object then null; when undefined_object then null; end;
end $$;

-- Refund Statements and Credit Memos.
alter table public.billing_documents drop constraint if exists billing_documents_kind_check;
alter table public.billing_documents add constraint billing_documents_kind_check check (kind in ('invoice', 'receipt', 'statement', 'refund', 'credit_memo'));
alter table public.billing_documents add column if not exists refund_id bigint references public.refunds (id) on delete set null;

create or replace function public.next_billing_number(p_kind text) returns text
language plpgsql security definer set search_path = '' as $$
declare pre text; def text; y int := extract(year from (now() at time zone 'America/Los_Angeles'))::int; k int;
begin
  if (select private.perm('payments')) < 2 then raise exception 'Only staff who can edit payments can issue billing documents.'; end if;
  def := case p_kind when 'invoice' then 'INV' when 'receipt' then 'CA' when 'refund' then 'REF' when 'credit_memo' then 'CM' else 'SOA' end;
  select nullif(btrim(value -> 'prefixes' ->> p_kind), '') into pre from public.settings where key = 'billing';
  pre := coalesce(pre, def);
  insert into public.billing_counters (prefix, year, n) values (pre, y, 1)
    on conflict (prefix, year) do update set n = public.billing_counters.n + 1 returning n into k;
  return pre || '-' || y || '-' || lpad(k::text, 5, '0');
end $$;
revoke all on function public.next_billing_number(text) from public, anon;
grant execute on function public.next_billing_number(text) to authenticated;

create or replace function private.log_billing_document() returns trigger
language plpgsql security definer set search_path = '' as $$
declare s_name text; what text;
begin
  select last_name || ', ' || first_name into s_name from public.students where id = new.student_id;
  what := case new.kind when 'invoice' then 'Invoice' when 'receipt' then 'Official Receipt' when 'refund' then 'Refund Statement' when 'credit_memo' then 'Credit Memo' else 'Statement of Account' end;
  if tg_op = 'INSERT' then
    insert into public.activity_log (user_email, action, student_id, student_name, details)
    values (private.actor(), what || ' issued', new.student_id, s_name, new.number || coalesce(' $' || new.amount::text, ''));
  elsif new.status is distinct from old.status then
    insert into public.activity_log (user_email, action, student_id, student_name, details)
    values (private.actor(), what || ' ' || new.status, new.student_id, s_name, new.number || coalesce(': ' || new.note, ''));
  elsif new.sent_at is distinct from old.sent_at and new.sent_at is not null then
    insert into public.activity_log (user_email, action, student_id, student_name, details)
    values (private.actor(), what || ' sent', new.student_id, s_name, new.number || coalesce(' to ' || new.sent_to, ''));
  end if;
  return new;
end $$;

-- Refund policy (Settings → Refund Policy). Admins can change it; each refund keeps the policy it was calculated with.
update public.settings set value = value || jsonb_build_object('refund', jsonb_build_object(
  'name', 'Standard CNA Refund Policy', 'effective', '2026-01-01', 'hours', 160, 'rate', 11.24,
  'registration', 200, 'supplies', 174, 'estimator', true, 'custom', true))
where key = 'billing' and not (value ? 'refund');


-- A finalized refund or withdrawal settlement adds one settlement line (ref refund:<id>) so refunded tuition never turns
-- into a new balance, and an approved negative settlement shows as the balance owed. Staff who can approve refunds add it.
drop policy if exists "add adjustments" on public.billing_adjustments;
create policy "add adjustments" on public.billing_adjustments for insert to authenticated
  with check ((select private.perm('payments')) = 2 and (kind = 'charge' or coalesce(ref, '') like 'promo:%' or (select private.flag('manage_promotions'))
    or (coalesce(ref, '') like 'refund:%' and (select private.flag('approve_refunds')))));
drop policy if exists "change adjustments" on public.billing_adjustments;
create policy "change adjustments" on public.billing_adjustments for update to authenticated
  using ((select private.perm('payments')) = 2 and (kind = 'charge' or coalesce(ref, '') like 'promo:%' or (select private.flag('manage_promotions'))
    or (coalesce(ref, '') like 'refund:%' and (select private.flag('approve_refunds')))))
  with check ((select private.perm('payments')) = 2 and (kind = 'charge' or coalesce(ref, '') like 'promo:%' or (select private.flag('manage_promotions'))
    or (coalesce(ref, '') like 'refund:%' and (select private.flag('approve_refunds')))));
