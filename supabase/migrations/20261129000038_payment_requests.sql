-- Billing & Payments, part 3: payment requests (secure links staff send by email or Quo SMS) and online card payments.
-- A link pays one amount for one student. The amount is checked again against the student's balance when they pay,
-- and the payment is only recorded when Stripe's signed webhook confirms it.

create table if not exists public.payment_requests (
  id bigint generated always as identity primary key,
  token text not null unique default encode(extensions.gen_random_bytes(18), 'hex'),
  student_id uuid not null references public.students (id) on delete cascade,
  amount numeric(10, 2) not null check (amount > 0),
  description text not null,
  stages text[] not null default '{}',
  due_date date,
  invoice_id bigint references public.billing_documents (id) on delete set null,
  status text not null default 'open' check (status in ('open', 'paid', 'cancelled')),
  expires_at timestamptz not null default now() + interval '30 days',
  stripe_pi text,
  paid_at timestamptz,
  sent_via text,
  sent_at timestamptz,
  created_by text not null default private.actor(),
  created_at timestamptz not null default now()
);
create index if not exists payment_requests_student on public.payment_requests (student_id);
alter table public.payment_requests enable row level security;
drop policy if exists "read payment requests" on public.payment_requests;
create policy "read payment requests" on public.payment_requests for select to authenticated using ((select private.perm('payments')) >= 1);
drop policy if exists "add payment requests" on public.payment_requests;
create policy "add payment requests" on public.payment_requests for insert to authenticated with check ((select private.perm('payments')) = 2);
drop policy if exists "change payment requests" on public.payment_requests;
create policy "change payment requests" on public.payment_requests for update to authenticated using ((select private.perm('payments')) = 2) with check ((select private.perm('payments')) = 2);
