-- OASYS application number: students type it in the Student Portal (Requirements); staff see/edit it in the tracker.
-- Saving a number marks OASYS as Submitted (which also ticks the tracker's OASYS box), unless it is already Submitted/Approved.
alter table public.students add column if not exists oasys_number text;

create or replace function private.students_oasys_sync()
returns trigger language plpgsql set search_path to ''
as $$
begin
  if coalesce(trim(new.oasys_number), '') <> ''
     and (tg_op = 'INSERT' or new.oasys_number is distinct from old.oasys_number)
     and coalesce(new.oasys_status, '') not in ('Submitted', 'Approved') then
    new.oasys_status := 'Submitted'; new.oasys := true; return new;
  end if;
  if tg_op = 'UPDATE' and new.oasys is distinct from old.oasys then
    if new.oasys and coalesce(new.oasys_status, '') not in ('Submitted', 'Approved') then new.oasys_status := 'Submitted';
    elsif not new.oasys and new.oasys_status in ('Submitted', 'Approved') then new.oasys_status := 'Not started'; end if;
  else
    new.oasys := coalesce(new.oasys_status, '') in ('Submitted', 'Approved')
                 or (tg_op = 'INSERT' and new.oasys and coalesce(new.oasys_status, '') = '');
    if tg_op = 'INSERT' and new.oasys and coalesce(new.oasys_status, '') = '' then new.oasys_status := 'Submitted'; end if;
  end if;
  return new;
end $$;
