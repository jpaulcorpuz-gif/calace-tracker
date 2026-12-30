-- Text Automations, third set: quizzes, the theory final and the end of theory. All start switched off.
insert into public.text_rules (key, sort, body) values
 ('new_module', 11, 'Hi {first_name}, it''s CAL ACE. Today in class: {modules}. The slides and quiz are in your Student Portal: {quiz_link}'),
 ('quiz_unfinished', 12, 'Hi {first_name}, it''s CAL ACE. You haven''t finished the {quizzes} yet. Finish here: {quiz_link} Stuck? Reply to this text.'),
 ('quiz_failed', 13, 'Hi {first_name}, it''s CAL ACE. You didn''t reach 79% on the {quizzes}. You can retake each quiz once, so review the slides first: {quiz_link} Need help? Reply here.'),
 ('quiz_weekly', 14, 'Hi {first_name}, it''s CAL ACE. You still have to finish the {quizzes}. Please catch up this weekend: {quiz_link} Need help? Reply here.'),
 ('final_prep', 18, 'Hi {first_name}, it''s CAL ACE. Your theory final exam is {exam_date}. Start reviewing your slides and quizzes now: {quiz_link} Questions? Reply here.'),
 ('final_reminder', 19, 'Hi {first_name}, it''s CAL ACE. Reminder: your theory final exam is {exam_date}. You need 79% to pass. Review here: {quiz_link}'),
 ('last_theory_day', 20, 'Hi {first_name}, it''s CAL ACE. Today is your last day of theory. Great work! Clinicals are next. Check your Student Portal for anything still missing: {portal_link}'),
 ('skills_practice', 21, 'Hi {first_name}, it''s CAL ACE. Clinicals start {clinical_date}. Take time to practice at home: handwashing, vital signs and transfers are good ones to start with.')
on conflict (key) do nothing;
update public.text_rules r set sort = v.sort from (values ('missed_theory_hybrid', 15), ('missed_theory_in_person', 16), ('docs_missing', 17), ('clinical_start', 22), ('first_clinical_done', 23),
  ('clinical_week', 24), ('missed_clinical_hybrid', 25), ('missed_clinical_in_person', 26)) v(key, sort) where r.key = v.key and r.sort <> v.sort;
