-- Text Automations, fifth set: clinical site chosen, date still being set, BLS class, jobs after the state exam and the CNA certificate.
-- All start switched off. Not here: referral and RNA/HHA offers (on hold until the school's attorney has checked them).
alter table public.students
  add column if not exists exam_passed_on date,         -- set by the trigger below, never typed
  add column if not exists cert_expires date;           -- the end date printed on the CNA certificate

-- The day both parts were passed: today, or the last exam date when an old result is typed in later. Job texts count from this day.
create or replace function private.students_exam_passed() returns trigger language plpgsql security definer set search_path to '' as $f$
declare today date := (now() at time zone 'America/Los_Angeles')::date; last date := greatest(new.exam_written_on, new.exam_skills_on);
begin
  if new.exam_written_result = 'pass' and new.exam_skills_result = 'pass' then
    if old.exam_written_result is distinct from 'pass' or old.exam_skills_result is distinct from 'pass' or old.exam_passed_on is null then
      new.exam_passed_on := case when last < today - 45 then last else today end;
    else new.exam_passed_on := old.exam_passed_on; end if;
  else new.exam_passed_on := null; end if;
  return new;
end $f$;
revoke all on function private.students_exam_passed() from public, anon, authenticated;
drop trigger if exists students_exam_passed on public.students;
create trigger students_exam_passed before update on public.students for each row
  when (new.exam_written_result is not null or new.exam_skills_result is not null or new.exam_passed_on is not null or old.exam_passed_on is not null)
  execute function private.students_exam_passed();

insert into public.text_rules (key, sort, body) values
 ('event_tba', 100, 'Hi {first_name}, it''s CAL ACE. We''re confirming the details of your {event}. Please watch for Ms. Yan''s email with the date, time and place. Questions? Reply here.'),
 ('bls_tomorrow', 101, 'Hi {first_name}, reminder: your BLS/CPR class with CAL ACE is tomorrow, {bls_when}. {bls_place} Can''t make it? Reply here.'),
 ('clin_site_set', 102, 'Hi {first_name}, it''s CAL ACE. Your clinical site is set: {clinical_site}. {clinical_address} Clinicals start {clinical_date}. Questions? Reply here.'),
 ('job_openings', 103, 'Hi {first_name}, it''s CAL ACE. Now that you passed, are you looking for a CNA job? Reply JOBS and we''ll tell you what we know about employers hiring near you.'),
 ('job_interview', 104, 'Hi {first_name}, a tip from CAL ACE: get ready for "Why did you become a CNA?" and "Tell us about a hard moment in clinicals." Leave out patient names. Want to practice? Reply here.'),
 ('job_checkin', 105, 'Hi {first_name}, it''s CAL ACE. How is the job search going? If you started working, tell us where. If not, reply and we''ll help.'),
 ('alumni_checkin', 106, 'Hi {first_name}, it''s CAL ACE. It''s been about a month since you finished your class. How are you doing? Need help with your exam or a job? Reply here.'),
 ('cert_added', 107, 'Hi {first_name}, it''s CAL ACE. Your CNA certificate is good until {cert_expires}. To renew, you need 48 training hours in those 2 years, at least 12 each year. Save this text!'),
 ('cert_year1', 108, 'Hi {first_name}, it''s CAL ACE. Your CNA certificate ends in one year, on {cert_expires}. You need at least 12 training hours in each year, 48 in all. How many do you have?'),
 ('cert_renew', 109, 'Hi {first_name}, it''s CAL ACE. Your CNA certificate ends {cert_expires}. You can renew now with the state (CDPH): forms 283C and 283A, plus 48 training hours. Need help? Reply here.'),
 ('cert_final', 110, 'Hi {first_name}, it''s CAL ACE. Your CNA certificate ends {cert_expires}. Did you send your renewal to the state yet? If you already renewed, reply with your new end date.')
on conflict (key) do nothing;
update public.text_rules r set sort = v.n from unnest(array['signup_received','payment_received','paid_in_full','pay_due','pay_missed','event_tba','orientation_day','orientation_after','start_hybrid','start_in_person','first_morning','first_day_done',
  'weekly_checkin','new_module','quiz_unfinished','quiz_failed','quiz_weekly','missed_theory_hybrid','missed_theory_in_person','bls_tomorrow','docs_missing','final_prep','final_reminder','last_theory_day','skills_practice','clin_site_set','clin_event','clin_event_after',
  'clinical_start','first_clinical_done','clinical_week','missed_clinical_hybrid','missed_clinical_in_person','grad_soon','grad_reminder','grad_done','form_sent','exam_unbooked','exam_booked','exam_prep','exam_tomorrow','exam_passed','exam_failed',
  'alumni_checkin','job_openings','job_interview','job_checkin','cert_added','cert_year1','cert_renew','cert_final'])
  with ordinality v(key, n) where r.key = v.key and r.sort is distinct from v.n;
