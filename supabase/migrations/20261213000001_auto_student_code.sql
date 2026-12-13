-- Every new student gets a Student ID automatically (registration page, tracker "Add student", imports).
-- strmera numbers start at CNA-101001 so they can't collide with IDs Project1 still hands out (CNA-1006xx).
create sequence if not exists private.student_code_seq start with 101001;

create or replace function private.students_assign_code()
returns trigger language plpgsql security definer set search_path to ''
as $$
declare c text;
begin
  if coalesce(trim(new.student_code), '') = '' then
    loop
      c := 'CNA-' || nextval('private.student_code_seq');
      exit when not exists (select 1 from public.students where upper(trim(student_code)) = c);
    end loop;
    new.student_code := c;
  end if;
  return new;
end $$;

drop trigger if exists students_assign_code on public.students;
create trigger students_assign_code before insert on public.students
for each row execute function private.students_assign_code();

-- Give an ID to students who don't have one, oldest first (test records left alone).
do $$
declare r record; c text;
begin
  for r in select id from public.students
           where coalesce(trim(student_code), '') = ''
             and not ((coalesce(first_name, '') || ' ' || coalesce(last_name, '')) ~* 'test|demo|sample|fake|claude')
           order by created_at, last_name, first_name
  loop
    loop
      c := 'CNA-' || nextval('private.student_code_seq');
      exit when not exists (select 1 from public.students where upper(trim(student_code)) = c);
    end loop;
    update public.students set student_code = c where id = r.id;
  end loop;
end $$;
