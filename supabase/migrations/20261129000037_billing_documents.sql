-- Billing & Payments, part 2: financial documents (invoices, Official Receipts, Statements of Account).
-- Each issued document keeps a snapshot of exactly what it showed (data), so re-printing or re-sending it later gives the same
-- document even after payments, plans or school details change. Updated figures go on a new statement instead.
-- Numbers are unique and sequential per type and year, e.g. INV-2026-00001, CA-2026-00001, SOA-2026-00001.

create table if not exists public.billing_documents (
  id bigint generated always as identity primary key,
  kind text not null check (kind in ('invoice', 'receipt', 'statement')),
  number text not null unique,
  student_id uuid references public.students (id) on delete set null,
  payment_id bigint references public.payments (id) on delete set null,
  issue_date date not null default current_date,
  due_date date,
  amount numeric(10, 2),          -- invoice: amount due now; receipt: amount received; statement: balance
  status text not null default 'issued' check (status in ('draft', 'issued', 'cancelled', 'void')),
  data jsonb not null,            -- snapshot used to draw the document
  created_by text not null default private.actor(),
  created_at timestamptz not null default now(),
  sent_at timestamptz,
  sent_to text,
  note text
);
create index if not exists billing_documents_student on public.billing_documents (student_id);
-- One Official Receipt per payment (a voided one can be re-issued).
create unique index if not exists billing_documents_one_receipt on public.billing_documents (payment_id) where kind = 'receipt' and status <> 'void';

alter table public.billing_documents enable row level security;
drop policy if exists "read billing documents" on public.billing_documents;
create policy "read billing documents" on public.billing_documents for select to authenticated
  using ((select private.perm('payments')) >= 1 or (select private.perm('cna')) >= 1);
drop policy if exists "add billing documents" on public.billing_documents;
create policy "add billing documents" on public.billing_documents for insert to authenticated
  with check ((select private.perm('payments')) = 2);
drop policy if exists "update billing documents" on public.billing_documents;
create policy "update billing documents" on public.billing_documents for update to authenticated
  using ((select private.perm('payments')) = 2) with check ((select private.perm('payments')) = 2);
-- No delete policy: issued documents are kept. Cancel or void them instead.

create table if not exists public.billing_counters (prefix text not null, year int not null, n int not null default 0, primary key (prefix, year));
alter table public.billing_counters enable row level security;

-- Next number for a document type: PREFIX-YEAR-00001. Staff who can edit payments only.
create or replace function public.next_billing_number(p_kind text) returns text
language plpgsql security definer set search_path = '' as $$
declare pre text; y int := extract(year from (now() at time zone 'America/Los_Angeles'))::int; k int;
begin
  if (select private.perm('payments')) < 2 then raise exception 'Only staff who can edit payments can issue billing documents.'; end if;
  select coalesce(nullif(btrim(value -> 'prefixes' ->> p_kind), ''), case p_kind when 'invoice' then 'INV' when 'receipt' then 'CA' else 'SOA' end)
    into pre from public.settings where key = 'billing';
  pre := coalesce(pre, case p_kind when 'invoice' then 'INV' when 'receipt' then 'CA' else 'SOA' end);
  insert into public.billing_counters (prefix, year, n) values (pre, y, 1)
    on conflict (prefix, year) do update set n = public.billing_counters.n + 1 returning n into k;
  return pre || '-' || y || '-' || lpad(k::text, 5, '0');
end $$;
revoke all on function public.next_billing_number(text) from public, anon;
grant execute on function public.next_billing_number(text) to authenticated;

-- Log every document issued, sent, cancelled or voided.
create or replace function private.log_billing_document() returns trigger
language plpgsql security definer set search_path = '' as $$
declare s_name text; what text;
begin
  select last_name || ', ' || first_name into s_name from public.students where id = new.student_id;
  what := case new.kind when 'invoice' then 'Invoice' when 'receipt' then 'Official Receipt' else 'Statement of Account' end;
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
drop trigger if exists billing_documents_log on public.billing_documents;
create trigger billing_documents_log after insert or update on public.billing_documents for each row execute function private.log_billing_document();

do $$ begin alter publication supabase_realtime add table public.billing_documents; exception when others then null; end $$;
