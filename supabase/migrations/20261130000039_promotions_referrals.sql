-- Billing & Payments, part 4: Promotions & Benefits, and Bring a Friend referrals.
--  * promotions          promo codes (e.g. MARYCHRISTMAS) with their benefits, dates, eligible programs, limits and stacking.
--  * student_promotions  a code applied to a student, with each promo inclusion tracked (pending / provided / claimed / not applicable).
--  * billing_adjustments a student's own charges (fees, add-ons), discounts and credits. Tuition and the plan stay as they are:
--                        the balance is tuition + charges - discounts - credits - confirmed payments.
--  * referrals           Bring a Friend: referrer and referred student, $50 credit each once both complete the program.
-- Nothing here changes existing payments, plans or default pricing. Safe to run more than once.

-- Payments can now pay additional charges (fees and add-ons) as well as installments.
alter table public.payments drop constraint if exists payments_stage_check;
alter table public.payments add constraint payments_stage_check check (stage in ('registration', 'reg_balance', 'first_partial', 'final', 'charges'));

create table if not exists public.promotions (
  id bigint generated always as identity primary key,
  code text not null unique check (code ~ '^[A-Z0-9_-]{3,30}$'),
  name text not null,
  description text,
  starts_on date,
  ends_on date,
  programs text[] not null default '{}',        -- empty = every program
  max_uses integer check (max_uses is null or max_uses > 0),
  stackable boolean not null default false,     -- can be combined with another code on the same student
  benefits jsonb not null default '[]'::jsonb,  -- [{ id, type: discount|percent|waiver|upfront|inclusion|addon|referral, label, amount, pct, regular, fee, plan }]
  active boolean not null default true,
  created_by text not null default private.actor(),
  created_at timestamptz not null default now(),
  updated_by text,
  updated_at timestamptz not null default now()
);

create table if not exists public.student_promotions (
  id bigint generated always as identity primary key,
  student_id uuid not null references public.students (id) on delete cascade,
  promotion_id bigint not null references public.promotions (id),
  code text not null,
  data jsonb not null default '{}'::jsonb,      -- the promotion as it was when applied
  items jsonb not null default '[]'::jsonb,     -- [{ id, label, status, date, by }] for inclusions and add-ons
  status text not null default 'applied' check (status in ('applied', 'removed')),
  note text,
  applied_by text not null default private.actor(),
  applied_at timestamptz not null default now(),
  removed_by text,
  removed_at timestamptz
);
create unique index if not exists student_promotions_once on public.student_promotions (student_id, promotion_id) where status = 'applied';
create index if not exists student_promotions_student on public.student_promotions (student_id);

create table if not exists public.billing_adjustments (
  id bigint generated always as identity primary key,
  student_id uuid not null references public.students (id) on delete cascade,
  kind text not null check (kind in ('charge', 'discount', 'credit')),
  label text not null,
  amount numeric(10, 2) not null check (amount > 0),
  due_date date,
  ref text,                                     -- promo:<id>:<benefit>, referral:<id>, fee:<name>… prevents duplicates
  status text not null default 'active' check (status in ('active', 'void')),
  note text,
  created_by text not null default private.actor(),
  created_at timestamptz not null default now(),
  voided_by text,
  voided_at timestamptz,
  void_reason text
);
create unique index if not exists billing_adjustments_once on public.billing_adjustments (student_id, ref) where status = 'active' and ref is not null;
create index if not exists billing_adjustments_student on public.billing_adjustments (student_id);

create table if not exists public.referrals (
  id bigint generated always as identity primary key,
  referrer_id uuid not null references public.students (id) on delete cascade,
  referred_id uuid not null references public.students (id) on delete cascade,
  amount numeric(10, 2) not null default 50 check (amount > 0),
  status text not null default 'pending' check (status in ('pending', 'qualified', 'redeemed', 'void')),
  note text,
  linked_by text not null default private.actor(),
  linked_at timestamptz not null default now(),
  qualified_by text, qualified_at timestamptz,
  redeemed_by text, redeemed_at timestamptz,
  check (referrer_id <> referred_id)
);
create unique index if not exists referrals_once on public.referrals (referred_id) where status <> 'void';   -- a student is referred once
create index if not exists referrals_referrer on public.referrals (referrer_id);

-- Who can do what:
--  * anyone with billing access sees promotions, adjustments and referrals;
--  * staff who can edit payments apply promo codes, track inclusions, add fees and link referrals;
--  * creating or changing promotions, one-off discounts or credits, and qualifying / redeeming referrals needs
--    "Can manage promotions & pricing" (admins always can).
alter table public.promotions enable row level security;
alter table public.student_promotions enable row level security;
alter table public.billing_adjustments enable row level security;
alter table public.referrals enable row level security;

drop policy if exists "read promotions" on public.promotions;
create policy "read promotions" on public.promotions for select to authenticated using ((select private.perm('payments')) >= 1);
drop policy if exists "add promotions" on public.promotions;
create policy "add promotions" on public.promotions for insert to authenticated with check ((select private.flag('manage_promotions')));
drop policy if exists "change promotions" on public.promotions;
create policy "change promotions" on public.promotions for update to authenticated using ((select private.flag('manage_promotions'))) with check ((select private.flag('manage_promotions')));

drop policy if exists "read student promotions" on public.student_promotions;
create policy "read student promotions" on public.student_promotions for select to authenticated using ((select private.perm('payments')) >= 1);
drop policy if exists "apply student promotions" on public.student_promotions;
create policy "apply student promotions" on public.student_promotions for insert to authenticated with check ((select private.perm('payments')) = 2);
drop policy if exists "change student promotions" on public.student_promotions;
create policy "change student promotions" on public.student_promotions for update to authenticated using ((select private.perm('payments')) = 2) with check ((select private.perm('payments')) = 2);

drop policy if exists "read adjustments" on public.billing_adjustments;
create policy "read adjustments" on public.billing_adjustments for select to authenticated using ((select private.perm('payments')) >= 1);
drop policy if exists "add adjustments" on public.billing_adjustments;
create policy "add adjustments" on public.billing_adjustments for insert to authenticated
  with check ((select private.perm('payments')) = 2 and (kind = 'charge' or coalesce(ref, '') like 'promo:%' or (select private.flag('manage_promotions'))));
drop policy if exists "change adjustments" on public.billing_adjustments;
create policy "change adjustments" on public.billing_adjustments for update to authenticated
  using ((select private.perm('payments')) = 2 and (kind = 'charge' or coalesce(ref, '') like 'promo:%' or (select private.flag('manage_promotions'))))
  with check ((select private.perm('payments')) = 2 and (kind = 'charge' or coalesce(ref, '') like 'promo:%' or (select private.flag('manage_promotions'))));

drop policy if exists "read referrals" on public.referrals;
create policy "read referrals" on public.referrals for select to authenticated using ((select private.perm('payments')) >= 1);
drop policy if exists "link referrals" on public.referrals;
create policy "link referrals" on public.referrals for insert to authenticated with check ((select private.perm('payments')) = 2 and status = 'pending');
drop policy if exists "change referrals" on public.referrals;
create policy "change referrals" on public.referrals for update to authenticated
  using ((select private.perm('payments')) = 2)
  with check ((select private.perm('payments')) = 2 and (status in ('pending', 'void') or (select private.flag('manage_promotions'))));

-- Every change goes in the activity log with the staff member's name.
create or replace function private.log_benefit_change() returns trigger
language plpgsql security definer set search_path = '' as $$
declare sid uuid; s_name text; act text; det text;
begin
  if tg_table_name = 'billing_adjustments' then
    sid := new.student_id;
    act := case when tg_op = 'INSERT' then initcap(new.kind) || ' added' when new.status = 'void' and old.status <> 'void' then initcap(new.kind) || ' removed' else initcap(new.kind) || ' changed' end;
    det := new.label || ' $' || new.amount::text || coalesce(' · ' || new.void_reason, '') || coalesce(' · ' || new.note, '');
  elsif tg_table_name = 'student_promotions' then
    sid := new.student_id;
    act := case when tg_op = 'INSERT' then 'Promo code applied' when new.status = 'removed' and old.status <> 'removed' then 'Promo code removed' else 'Promo benefits updated' end;
    det := new.code;
  elsif tg_table_name = 'referrals' then
    sid := new.referred_id;
    act := case when tg_op = 'INSERT' then 'Referral linked' else 'Referral ' || new.status end;
    select 'Referred by ' || last_name || ', ' || first_name into det from public.students where id = new.referrer_id;
  else
    act := case when tg_op = 'INSERT' then 'Promotion created' else 'Promotion changed' end;
    det := new.code || ' · ' || new.name || case when not new.active then ' (inactive)' else '' end;
  end if;
  if sid is not null then select last_name || ', ' || first_name into s_name from public.students where id = sid; end if;
  insert into public.activity_log (user_email, action, student_id, student_name, details) values (private.actor(), act, sid, s_name, det);
  return new;
end $$;
drop trigger if exists promotions_log on public.promotions;
create trigger promotions_log after insert or update on public.promotions for each row execute function private.log_benefit_change();
drop trigger if exists student_promotions_log on public.student_promotions;
create trigger student_promotions_log after insert or update on public.student_promotions for each row execute function private.log_benefit_change();
drop trigger if exists billing_adjustments_log on public.billing_adjustments;
create trigger billing_adjustments_log after insert or update on public.billing_adjustments for each row execute function private.log_benefit_change();
drop trigger if exists referrals_log on public.referrals;
create trigger referrals_log after insert or update on public.referrals for each row execute function private.log_benefit_change();

-- Live updates in the tracker.
do $$ begin
  begin alter publication supabase_realtime add table public.billing_adjustments; exception when duplicate_object then null; when undefined_object then null; end;
  begin alter publication supabase_realtime add table public.student_promotions; exception when duplicate_object then null; when undefined_object then null; end;
  begin alter publication supabase_realtime add table public.referrals; exception when duplicate_object then null; when undefined_object then null; end;
end $$;

-- The example from the specification. Admins can change or turn it off under Billing & Payments → Promotions.
insert into public.promotions (code, name, description, starts_on, ends_on, programs, stackable, benefits, created_by)
values ('MARYCHRISTMAS', 'Holiday Enrollment Offer', 'Enroll with $50 upfront. The $50 is a partial payment, not a discount: tuition stays $1,798 and the remaining installments are adjusted.',
  '2026-11-14', '2026-12-24', '{hybrid,in_person}', false, jsonb_build_array(
    jsonb_build_object('id', 'upfront', 'type', 'upfront', 'label', '$50 upfront payment (partial payment, not a discount)', 'amount', 50, 'plan', 'promo_50'),
    jsonb_build_object('id', 'bp', 'type', 'inclusion', 'label', 'BP kit and stethoscope'),
    jsonb_build_object('id', 'guide', 'type', 'inclusion', 'label', 'Ultimate CNA Study Guide 2026-2027'),
    jsonb_build_object('id', 'skills', 'type', 'inclusion', 'label', 'Skills exam tutorial'),
    jsonb_build_object('id', 'written', 'type', 'inclusion', 'label', 'Written exam review questions'),
    jsonb_build_object('id', 'pdf', 'type', 'inclusion', 'label', 'Punjabi or Spanish PDF textbooks'),
    jsonb_build_object('id', 'bls', 'type', 'addon', 'label', 'BLS', 'regular', 90, 'amount', 45),
    jsonb_build_object('id', 'referral', 'type', 'referral', 'label', 'Bring a Friend: $50 credit each after both complete the program', 'amount', 50)),
  'setup')
on conflict (code) do nothing;
