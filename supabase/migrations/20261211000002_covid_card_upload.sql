-- Covid vaccination card: students (Student Portal) and staff (tracker) can upload it; uploading ticks covid_vaccine.
alter table public.student_files drop constraint if exists student_files_kind_check;
alter table public.student_files add constraint student_files_kind_check check (kind = any (array[
  '283b_signed', '283b_unsigned', '283b_final', 'live_scan', 'tb_test', 'physical_exam', 'valid_id',
  'photo', 'theory_certificate', 'cna_completion', 'waiver', 'other', 'receipt', 'covid_card']));

create or replace function private.tick_requirement_on_upload()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.kind = 'live_scan' then
    update public.students set live_scan = true where id = new.student_id and not live_scan;
  elsif new.kind = '283b_signed' then
    update public.students set form_283b = true where id = new.student_id and not form_283b;
  elsif new.kind = 'physical_exam' then
    update public.students set physical_exam = true where id = new.student_id and not physical_exam;
  elsif new.kind = 'tb_test' then
    update public.students set tb_test = true where id = new.student_id and not tb_test;
  elsif new.kind = 'valid_id' then
    update public.students set valid_id = true where id = new.student_id and not valid_id;
  elsif new.kind = 'covid_card' then
    update public.students set covid_vaccine = true where id = new.student_id and not covid_vaccine;
  end if;
  return new;
end $$;
