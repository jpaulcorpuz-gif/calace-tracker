-- Text Automations, fourth set: orientation, clinical orientation, graduation (dates from the Schedule page) and the state exam
-- (dates and results staff enter in the student's profile). All start switched off.
alter table public.students
  add column if not exists exam_sent date,              -- the signed 283B went to Credentia
  add column if not exists exam_written_on date,
  add column if not exists exam_written_at text check (exam_written_at ~ '^\d\d:\d\d$'),
  add column if not exists exam_written_result text check (exam_written_result in ('pass', 'fail')),
  add column if not exists exam_skills_on date,
  add column if not exists exam_skills_at text check (exam_skills_at ~ '^\d\d:\d\d$'),
  add column if not exists exam_skills_result text check (exam_skills_result in ('pass', 'fail'));

insert into public.text_rules (key, sort, body) values
 ('orientation_day', 100, 'Hi {first_name}, reminder: your CAL ACE orientation is {event_when}. {event_place} Questions? Reply here.'),
 ('orientation_after', 101, 'Hi {first_name}, it''s CAL ACE. That''s it for orientation. Next, upload your documents in your Student Portal: {portal_link} Missed it or have questions? Reply here.'),
 ('clin_event', 102, 'Hi {first_name}, reminder from CAL ACE: {event} is {event_when}. {event_place} Can''t make it? Reply here.'),
 ('clin_event_after', 103, 'Hi {first_name}, it''s CAL ACE. Clinicals are next. Please check your Student Portal for your schedule and anything still missing: {portal_link}'),
 ('grad_soon', 104, 'Hi {first_name}, it''s CAL ACE. {event} is {event_when}. {event_place} Can you come? Please reply YES or NO.'),
 ('grad_reminder', 105, 'Hi {first_name}, reminder from CAL ACE: {event} is {event_when}. {event_place} See you there!'),
 ('grad_done', 106, 'Hi {first_name}, congratulations from all of us at CAL ACE! We''re proud of you. Next is your state exam. Need help getting ready? Reply here.'),
 ('form_sent', 107, 'Hi {first_name}, it''s CAL ACE. Your signed 283B was sent to Credentia. Next is your state exam date. Questions? Reply here.'),
 ('exam_unbooked', 108, 'Hi {first_name}, it''s CAL ACE. We don''t have a state exam date for you yet. If you have one, reply with it. If you need help, reply HELP ME BOOK.'),
 ('exam_booked', 109, 'Hi {first_name}, it''s CAL ACE. Your state exam is set: {exam_details}. Something not right? Reply here.'),
 ('exam_prep', 110, 'Hi {first_name}, your state exam is coming up: {exam_details}. Practice a little every day. Want help from CAL ACE? Reply here.'),
 ('exam_tomorrow', 111, 'Hi {first_name}, it''s CAL ACE. Your state exam is tomorrow: {exam_details}. Bring your ID, check your Credentia email, and get there early. You''ve got this!'),
 ('exam_passed', 112, 'Congratulations {first_name}! You passed your state exam. Everyone at CAL ACE is proud of you.'),
 ('exam_failed', 113, 'Hi {first_name}, it''s CAL ACE. You still need to pass the {exam_part}, and you only retake what you didn''t pass. We can help you prepare and book it. Reply here.')
on conflict (key) do nothing;
update public.text_rules r set sort = v.n from unnest(array['signup_received','payment_received','paid_in_full','pay_due','pay_missed','orientation_day','orientation_after','start_hybrid','start_in_person','first_morning','first_day_done',
  'weekly_checkin','new_module','quiz_unfinished','quiz_failed','quiz_weekly','missed_theory_hybrid','missed_theory_in_person','docs_missing','final_prep','final_reminder','last_theory_day','skills_practice','clin_event','clin_event_after',
  'clinical_start','first_clinical_done','clinical_week','missed_clinical_hybrid','missed_clinical_in_person','grad_soon','grad_reminder','grad_done','form_sent','exam_unbooked','exam_booked','exam_prep','exam_tomorrow','exam_passed','exam_failed'])
  with ordinality v(key, n) where r.key = v.key and r.sort is distinct from v.n;
