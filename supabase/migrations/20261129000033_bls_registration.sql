-- BLS registration on our own page (jpaulcorpuz-gif.github.io/bls), served by the "rna" Edge Function (program = bls).
-- Sign-ups go into bls_registrations in the same shape as the Google Form rows. Dates come from Class Configuration → BLS.

alter table public.registration_tokens drop constraint if exists registration_tokens_table_name_check;
alter table public.registration_tokens add constraint registration_tokens_table_name_check check (table_name in ('rna_hha_registrations', 'bls_registrations'));

insert into public.settings (key, value) values ('bls', jsonb_build_object(
  'initial_fee', 90, 'renewal_fee', 80, 'location', '1535 Landess Ave Ste 103 Milpitas, CA 95035', 'open', true))
on conflict (key) do nothing;

-- The December class from the BLS page and form (4.5 hours, starts at 9:00 AM).
insert into public.program_classes (program, day, start_time, end_time, location, created_by)
select 'bls', '2026-12-20', '09:00', '13:30', 'CAL ACE Nursing Academy - 1535 Landess Ave Ste 103 Milpitas, CA 95035', 'From the BLS page'
where not exists (select 1 from public.program_classes where program = 'bls' and day = '2026-12-20');
