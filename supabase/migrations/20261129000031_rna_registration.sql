-- RNA registration on our own page (jpaulcorpuz-gif.github.io/rna), replacing the Google Form.
-- Sign-ups go into the existing rna_hha_registrations list (Program = RNA), in the same shape as the imported rows.
-- Class dates come from Class Configuration → RNA (program_classes, program = 'rna').

-- After registering, the page can upload a CNA certificate and payment proof for that one sign-up for 24 hours.
-- Only a hash of the token is kept; no policies, so only the Edge Function (service role) uses this table.
create table if not exists public.registration_tokens (
  token_hash text primary key,
  table_name text not null check (table_name in ('rna_hha_registrations')),
  record_id bigint not null,
  expires_at timestamptz not null,
  created_at timestamptz not null default now()
);
alter table public.registration_tokens enable row level security;

insert into public.settings (key, value) values ('rna', jsonb_build_object(
  'registration_fee', 50, 'total', 600, 'balance', 550,
  'stripe_link', 'https://buy.stripe.com/8wM8xK6XvcYX8WkdQZ',
  'location', '1535 Landess Ave, Unit 103, Milpitas, CA 95035', 'open', true))
on conflict (key) do nothing;
