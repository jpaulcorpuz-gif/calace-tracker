-- The live Stripe account is shared with other CAL ACE sites (CEU sales, payment links).
-- Their payments reach strmera's webhook with no student attached; keep only office-terminal
-- payments in Unmatched Transactions and skip the rest.
create or replace function private.unmatched_terminal_only() returns trigger
language plpgsql set search_path = '' as $$
begin
  if new.provider = 'stripe' and coalesce((new.raw ->> 'terminal')::boolean, false) = false then
    return null;
  end if;
  return new;
end $$;

drop trigger if exists unmatched_terminal_only on public.unmatched_transactions;
create trigger unmatched_terminal_only before insert on public.unmatched_transactions
for each row execute function private.unmatched_terminal_only();
