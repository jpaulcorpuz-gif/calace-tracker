-- Payment reminders go only to students who registered in strmera. Students brought over from
-- Project1 (students.source_row is set) paid under the old tracker and are never reminded.
-- The billing function records each reminder in billing_reminders before sending it and skips
-- the send when no row is saved, so skipping the row here stops the email or text.
create or replace function private.reminders_strmera_only() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if exists (select 1 from public.students s where s.id = new.student_id and s.source_row is not null) then
    return null;
  end if;
  return new;
end $$;

drop trigger if exists reminders_strmera_only on public.billing_reminders;
create trigger reminders_strmera_only before insert on public.billing_reminders
for each row execute function private.reminders_strmera_only();
