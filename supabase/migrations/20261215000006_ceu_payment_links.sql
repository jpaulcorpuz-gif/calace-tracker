-- CEU billing: payment links for CEU sign-ups (Billing & Payments → CEU). One link pays for one class date.
-- CEU people aren't in public.students, so these are kept apart from payment_requests and the tuition ledger.
-- Only the billing Edge Function writes here; a link turns "paid" only when Stripe's signed webhook confirms it.
create table if not exists public.ceu_payment_links (
  id bigint generated always as identity primary key,
  token text not null unique default encode(extensions.gen_random_bytes(18), 'hex'),
  registration_id bigint references public.ceu_registrations (id) on delete set null,
  student_name text not null,
  class_day date,
  description text not null,
  amount numeric(10, 2) not null check (amount > 0 and amount <= 1000),
  status text not null default 'open' check (status in ('open', 'paid', 'cancelled')),
  expires_at timestamptz not null default now() + interval '30 days',
  stripe_pi text unique,
  card_fee numeric(10, 2) not null default 0,
  paid_at timestamptz,
  sent_to text,
  sent_at timestamptz,
  created_by text not null default private.actor(),
  created_at timestamptz not null default now()
);
create index if not exists ceu_payment_links_registration on public.ceu_payment_links (registration_id);
create unique index if not exists ceu_payment_links_one_open on public.ceu_payment_links (registration_id) where status = 'open';
alter table public.ceu_payment_links enable row level security;
revoke all on public.ceu_payment_links from anon, authenticated;
grant select on public.ceu_payment_links to authenticated;
drop policy if exists "read ceu payment links" on public.ceu_payment_links;
create policy "read ceu payment links" on public.ceu_payment_links for select to authenticated
  using ((select private.perm('programs')) >= 1);
do $$ begin
  if not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'ceu_payment_links') then
    alter publication supabase_realtime add table public.ceu_payment_links;
  end if;
end $$;
