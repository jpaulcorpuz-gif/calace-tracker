-- OASYS as a tick box in the CNA Requirements columns (no upload).
-- The existing oasys_status (Not started / Submitted / Approved) stays, because the Student Portal and the
-- "Exam hold" check read it. The two are kept in step:
--   box ticked   -> status becomes Submitted (if it wasn't Submitted/Approved)
--   box unticked -> status becomes Not started
--   status set to Submitted/Approved -> box ticked; set to Not started or empty -> box unticked
alter table public.students add column if not exists oasys boolean not null default false;

alter table public.students disable trigger students_log;
alter table public.students disable trigger students_touch;
update public.students set oasys = true where oasys_status in ('Submitted', 'Approved') and not oasys;
alter table public.students enable trigger students_log;
alter table public.students enable trigger students_touch;

create or replace function private.students_oasys_sync()
returns trigger language plpgsql set search_path to ''
as $$
begin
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

-- Named so it runs after students_guard (triggers of one kind run in name order).
drop trigger if exists students_oasys_sync on public.students;
create trigger students_oasys_sync before insert or update on public.students
for each row execute function private.students_oasys_sync();
