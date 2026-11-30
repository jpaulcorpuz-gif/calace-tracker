-- Billing & Payments, part 1: one shared ledger (the payments table) with verification.
--  * Every payment has a status. Only "confirmed" payments count toward what a student has paid.
--    Zelle, cash, check and manual terminal payments can be recorded as "pending" and confirmed by someone allowed to verify.
--  * Reference / check number, proof of payment, description, and who verified it, when.
--  * Existing payments stay exactly as they are and are treated as confirmed.

alter table public.payments
  add column if not exists status text not null default 'confirmed',
  add column if not exists reference text,
  add column if not exists description text,
  add column if not exists proof_url text,
  add column if not exists proof_file_id text,
  add column if not exists verified_by text,
  add column if not exists verified_at timestamptz,
  add column if not exists status_note text;
do $$ begin
  alter table public.payments add constraint payments_status_check check (status in ('pending', 'confirmed', 'rejected', 'returned', 'reversed'));
exception when duplicate_object then null; end $$;
create index if not exists payments_status on public.payments (status) where status <> 'confirmed';

-- A boolean flag from a staff member's permissions (admins have every flag).
create or replace function private.flag(name text) returns boolean
language sql stable security definer set search_path = '' as $$
  select coalesce((
    select s.role = 'admin' or coalesce((s.permissions ->> name) = 'true', false)
    from public.staff s where s.active and s.email = private.current_email()
  ), false)
$$;

-- Confirming (or rejecting / returning / reversing) a manual payment needs the "verify payments" permission.
-- Stripe payments arrive from the payment system (no signed-in staff) and are confirmed by it.
create or replace function private.guard_payment_status() returns trigger
language plpgsql security definer set search_path = '' as $$
declare staff_call boolean := private.current_email() is not null and private.current_email() <> '';
begin
  if not staff_call then return new; end if;   -- Edge Functions / webhooks (service role)
  if tg_op = 'INSERT' then
    if new.status = 'confirmed' and coalesce(new.method, '') <> 'stripe' and not private.flag('verify_payments') then
      new.status := 'pending';   -- recorded, waiting for someone who can verify it
    end if;
    if new.status = 'confirmed' then new.verified_by := coalesce(new.verified_by, private.actor()); new.verified_at := coalesce(new.verified_at, now()); end if;
  elsif new.status is distinct from old.status then
    if not private.flag('verify_payments') then raise exception 'Only staff who can verify payments can change a payment''s status.'; end if;
    new.verified_by := private.actor(); new.verified_at := now();
  end if;
  return new;
end $$;
drop trigger if exists payments_guard on public.payments;
create trigger payments_guard before insert or update on public.payments for each row execute function private.guard_payment_status();

-- Staff who can already edit payments keep working as before: they can also verify. Admins can turn it off per person.
update public.staff set permissions = coalesce(permissions, '{}'::jsonb) || '{"verify_payments": true}'::jsonb
where role <> 'admin' and coalesce(permissions ->> 'payments', '0') = '2' and not (coalesce(permissions, '{}'::jsonb) ? 'verify_payments');

-- The log line says when a payment is pending, confirmed, rejected...
create or replace function private.log_payment_change() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  r public.payments;
  s_name text;
  label text;
  act text;
begin
  r := case when tg_op = 'DELETE' then old else new end;
  select last_name || ', ' || first_name into s_name from public.students where id = r.student_id;
  label := r.stage || ' $' || r.amount::text
           || coalesce(' ' || r.method, '')
           || coalesce(' ' || to_char(r.paid_on, 'MM/DD/YYYY'), '')
           || case when r.status <> 'confirmed' then ' (' || r.status || ')' else '' end
           || coalesce(' ref ' || r.reference, '');
  act := case tg_op when 'INSERT' then case when r.status = 'pending' then 'Payment recorded, waiting for verification' else 'Payment recorded' end
                    when 'DELETE' then 'Payment removed'
                    else case when new.status is distinct from old.status then 'Payment ' || new.status else 'Payment edited' end end;
  insert into public.activity_log (user_email, action, student_id, student_name, field, old_value, new_value, details)
  values (
    private.actor(), act, r.student_id, s_name, 'payment:' || r.stage,
    case when tg_op <> 'INSERT' then old.amount::text end,
    case when tg_op <> 'DELETE' then new.amount::text end,
    label
  );
  return r;
end $$;

-- A student's own due dates when they differ from their plan (Edit Payment Schedule). The plan itself is not changed.
alter table public.students add column if not exists pay_due jsonb not null default '{}'::jsonb;

-- Billing settings (Programs & Pricing and Payment Methods). Installment amounts stay in pay_plans.
insert into public.settings (key, value) values ('billing', jsonb_build_object(
  'tuition', jsonb_build_object('hybrid', 1798, 'in_person', 1798),
  'due', jsonb_build_object(            -- when each installment is due: enrollment | start | start+N | end | end-N
    'registration', 'enrollment', 'reg_balance', 'start', 'first_partial', 'start+14', 'final', 'end'),
  'fees', jsonb_build_array(
    jsonb_build_object('name', 'Make-up hours', 'amount', 11.24, 'per', 'hour'),
    jsonb_build_object('name', 'BLS', 'amount', 90, 'per', 'each')),
  'methods', jsonb_build_object('stripe', true, 'zelle', true, 'cash', true, 'check', true, 'terminal', true),
  'zelle_email', 'payment@calacenursingacademy.com',
  'check_payee', '',
  'office', 'CAL ACE Nursing Academy, 1535 Landess Avenue, Unit 103, Milpitas, CA 95035'
)) on conflict (key) do nothing;
