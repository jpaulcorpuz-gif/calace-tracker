-- Text Automations, second set: seven more texts, all starting switched off, and the texting consent from the sign-up page.
-- text_consent: true = agreed, false = said no (no automatic texts at all), null = not asked (students from before the box).
alter table public.students add column if not exists text_consent boolean, add column if not exists text_consent_at timestamptz;

insert into public.text_rules (key, sort, body) values
 ('signup_received', 1, 'Hi {first_name}, it''s CAL ACE. We got your registration for the CNA class starting {start_date}. Watch your email for your next steps. Questions? Reply here.'),
 ('payment_received', 2, 'Hi {first_name}, it''s CAL ACE. We received your payment of {amount}. Thank you! Your balance is now {balance}. See your account: {portal_link}'),
 ('paid_in_full', 3, 'Hi {first_name}, it''s CAL ACE. We received your payment of {amount}. Your account is now paid in full. Thank you!'),
 ('first_day_done', 9, 'Hi {first_name}, it''s CAL ACE. You finished your first day of class. Great start! Any questions so far? Reply here.'),
 ('weekly_checkin', 10, 'Hi {first_name}, it''s CAL ACE. How is class going this week? If you''re stuck on a lesson or a quiz, reply here and we''ll help.'),
 ('first_clinical_done', 15, 'Hi {first_name}, it''s CAL ACE. You finished your first clinical day! How did it go? Reply here with any questions. Please leave out patient details.'),
 ('clinical_week', 16, 'Hi {first_name}, it''s CAL ACE. You finished another week of clinicals. Good work! Need help with anything? Reply here. Please leave out patient details.')
on conflict (key) do nothing;
update public.text_rules r set sort = v.sort from (values ('pay_due', 4), ('pay_missed', 5), ('start_hybrid', 6), ('start_in_person', 7), ('first_morning', 8), ('missed_theory_hybrid', 11),
  ('missed_theory_in_person', 12), ('docs_missing', 13), ('clinical_start', 14), ('missed_clinical_hybrid', 17), ('missed_clinical_in_person', 18)) v(key, sort) where r.key = v.key and r.sort <> v.sort;
