-- HHA registration on our own page (jpaulcorpuz-gif.github.io/hha), served by the same Edge Function as RNA ("rna", program = hha).
-- Sign-ups go into rna_hha_registrations (Program = HHA). Class dates come from Class Configuration → HHA.

insert into public.settings (key, value) values ('hha', jsonb_build_object(
  'registration_fee', 50, 'total', 650, 'balance', 600,
  'stripe_link', 'https://buy.stripe.com/8wM8xK6XvcYX8WkdQZ',
  'location', '1535 Landess Ave, Unit 103, Milpitas, CA 95035', 'open', true))
on conflict (key) do nothing;

-- The January 2027 class from the HHA page (theory in Milpitas, clinicals at Herman Health Care Center).
insert into public.program_classes (program, title, day, end_day, start_time, end_time, location, notes, created_by)
select 'hha', 'Jan 9, 10, 16 & 17', '2027-01-09', '2027-01-17', '07:30', '18:00',
       'Theory: CAL ACE, 1535 Landess Ave, Suite 103, Milpitas · Clinicals: Herman Health Care Center, 2295 Plummer Ave, San Jose',
       'Saturdays and Sundays: Jan 9, 10, 16 and 17. Subject to change.', 'From the HHA page'
where not exists (select 1 from public.program_classes where program = 'hha' and day = '2027-01-09');
