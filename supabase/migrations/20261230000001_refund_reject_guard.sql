-- A refund request can be rejected or cancelled whatever the student has paid. The limit (never more than the net confirmed
-- payments) still applies to every other status, so a rejected request can't be approved past it later.
create or replace function private.guard_refund() returns trigger
language plpgsql security definer set search_path = '' as $$
declare net numeric;
begin
  new.updated_at := now();
  if new.status not in ('rejected', 'cancelled') and new.approved_amount is not null and new.approved_amount > 0 then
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
