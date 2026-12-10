-- Card fees (Billing → Payment Methods → Card fees).
-- A credit card surcharge, when CAL ACE turns it on, is paid on top of tuition and never pays down an installment.
-- payments.amount stays the amount credited to tuition; the surcharge is kept here, on the first ledger row of that card payment.
alter table public.payments add column if not exists card_fee numeric(10,2) not null default 0 check (card_fee >= 0);
comment on column public.payments.card_fee is 'Credit card surcharge paid with this card payment (not tuition). 0 when none.';

-- Default settings: Stripe cost estimate 2.9% + $0.30 (U.S. online cards); student surcharge OFF.
update public.settings
set value = jsonb_set(value, '{card_fees}', '{"rate": 2.9, "fixed": 0.30, "surcharge": {"on": false, "rate": 2.9}}'::jsonb, true)
where key = 'billing' and not (value ? 'card_fees');
