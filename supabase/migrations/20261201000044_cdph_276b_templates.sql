-- Curriculum templates from CAL ACE's CDPH E276B Online Nurse Assistant Training Program Daily Schedules
-- (provider ELS 0041, revision date 01/08/2026): one for weekday clinicals, one for weekend clinicals.
-- Theory is the same on both: 15 days x 4 hours = 60 (9am-1pm or 5pm-9pm). Clinical: weekday 12 x 8 + 4 = 100 hours,
-- weekend 8 x 12 + 4 = 100 hours. Make-up days are not in the templates (the class calendar has them).
-- One row per module block with the approved grouped hours; per-topic hours are not invented.
-- Loaded as drafts: check them in LMS > Academic Workspace > Curriculum Templates, then approve.
-- Run after 20261201000043_academic_workspace.sql. Safe to run more than once (skips if already loaded).

do $$
declare wd bigint; we bigint;
begin
  if exists (select 1 from public.curriculum_templates where name in ('CNA Hybrid Weekday (CDPH 276B)', 'CNA Hybrid Weekend (CDPH 276B)')) then
    raise notice 'CDPH 276B templates are already loaded.'; return;
  end if;
  insert into public.curriculum_templates (name, program, format, notes, created_by) values ('CNA Hybrid Weekday (CDPH 276B)', 'hybrid', 'weekday',
    'From CDPH E276B, ELS 0041, revision 01/08/2026. Theory Mon-Fri 4 hours (9am-1pm or 5pm-9pm); clinical Mon-Fri 8 hours (7am-3:30pm), 100 hours in 13 days; lunch 11:30am-12pm. Theory make-up: Saturday of week 3. Clinical make-up: 2 days in week 6. Module 13 footnote: non-SNF/ICF providers may complete A.2, or any 2 hours of training from another module, to meet the 60-hour theory minimum.', 'CDPH 276B import')
    returning id into wd;
  insert into public.curriculum_templates (name, program, format, notes, created_by) values ('CNA Hybrid Weekend (CDPH 276B)', 'hybrid', 'weekend',
    'From CDPH E276B, ELS 0041, revision 01/08/2026. Theory Mon-Fri 4 hours (9am-1pm or 5pm-9pm); clinical Sat-Sun 12 hours (7am-7:30pm), 100 hours in 9 days; lunch 11:30am-12pm. Theory make-up: Saturday of week 3. Clinical make-up: Monday and Tuesday of week 8. Module 13 footnote: non-SNF/ICF providers may complete A.2, or any 2 hours of training from another module, to meet the 60-hour theory minimum.', 'CDPH 276B import')
    returning id into we;

  -- Theory: the same 15 days on both templates.
  insert into public.curriculum_items (template_id, kind, day_no, seq, module, item_code, topic, hours)
  select t, 'theory', v.day_no, v.seq, v.module, v.item_code, v.topic, v.hours from unnest(array[wd, we]) as t,
  (values
    (1, 1, 1, '1–5', 'Introduction: 1. Roles and responsibilities of a Certified Nurse Assistant (CNA); 2. Title 22, Division 5, California Code of Regulations, overview; 3. Requirements for nurse assistant certification; 4. Professionalism; 5. Ethics and confidentiality', 2),
    (1, 2, 2, '1–3', 'Patient Rights (2 of 3 hours): 1. Title 22 Section 72527; 2. Health and Safety Code Sections 1599.1, 1599.2, 1599.3; 3. Code of Federal Regulations Part 483 Sections 483.10, 483.12, 483.13 and 483.15', 2),
    (2, 1, 2, '4', 'Patient Rights (remaining 1 of 3 hours): 4. Preventing, recognizing and reporting residents'' rights violations (one hour required for this component)', 1),
    (2, 2, 3, '1–5', 'Interpersonal Skills: 1. Communications; 2. Defense mechanisms; 3. Sociocultural factors; 4. Attitudes toward illness and health care; 5. Family interaction', 2),
    (2, 3, 4, '1–5', 'Prevention and Management of Catastrophe and Unusual Occurrences: 1. Emergency; 2. General safety rules; 3. Fire and disaster plans; 4. Roles and procedures for Certified Nurse Assistants (CNA); 5. Patient safety', 1),
    (3, 1, 5, '1–4', 'Body Mechanics: 1. Basic rules of body mechanics; 2. Transfer techniques; 3. Ambulation; 4. Proper use of body mechanics and positioning techniques', 2),
    (3, 2, 6, '1–3', 'Medical and Surgical Asepsis: 1. Micro-organisms; 2. Universal precautions (Standard Precautions); 3. Basic principles of asepsis', 2),
    (4, 1, 7, '1–3', 'Weights and Measures: 1. The metric system; 2. Weight, length and liquid volume; 3. Military time, i.e. a 24-hour clock', 1),
    (4, 2, 8, '1–2', 'Patient Care Skills (3 of 14 hours): 1. Bathing and medicinal baths; 2. Dressing', 3),
    (5, 1, 8, '3–4', 'Patient Care Skills (4 of 14 hours): 3. Oral hygiene; 4. Hair care, hair shampoo, medicinal shampoo, nail care and shaving', 4),
    (6, 1, 8, '5–6', 'Patient Care Skills (4 of 14 hours): 5. Prosthetic devices; 6. Skin care including prevention of decubitus ulcers', 4),
    (7, 1, 8, '7–9', 'Patient Care Skills (remaining 3 of 14 hours): 7. Elimination needs; 8. Bowel and bladder retraining; 9. Weighing and measuring the patient', 3),
    (7, 2, 9, '1–2', 'Patient Care Procedures (1 of 7 hours): 1. Collection of specimens, including stool, urine and sputum; 2. Care of patients with tubing to include but not be limited to urinary, gastric, oxygen and intravenous. This care does not include inserting, suctioning or changing the tubes', 1),
    (8, 1, 9, '3–5', 'Patient Care Procedures (4 of 7 hours): 3. Intake and output; 4. Bed making; 5. Cleansing enemas and laxative suppositories', 4),
    (9, 1, 9, '6–7', 'Patient Care Procedures (remaining 2 of 7 hours): 6. Admission, transfer and discharge; 7. Bandages and non-sterile dry dressings, including the application of non-legend topical ointments to intact skin surfaces', 2),
    (9, 2, 10, '1–4', 'Vital Signs (2 of 3 hours): 1. Purpose of vital signs; 2. Factors affecting vital signs; 3. Normal ranges; 4. Methods of measurement', 2),
    (10, 1, 10, '5–8', 'Vital Signs (remaining 1 of 3 hours): 5. Temperature, pulse, respiration; 6. Blood pressure; 7. Abnormalities; 8. Recording', 1),
    (10, 2, 11, '1–3', 'Nutrition: 1. Proper nutrition; 2. Feeding techniques; 3. Diet therapy', 2),
    (10, 3, 12, '1', 'Emergency Procedures (1 of 2 hours): 1. Signs and symptoms of distress', 1),
    (11, 1, 12, '2–3', 'Emergency Procedures (remaining 1 of 2 hours): 2. Immediate and temporary intervention; 3. Emergency codes', 1),
    (11, 2, 13, 'A.1', 'Long-Term Care Patient, SNF/ICF (2 hours): A.1 Special needs of persons with developmental and mental disorders including intellectual disability, cerebral palsy, epilepsy, Parkinson''s disease and mental illness', 2),
    (11, 3, 13, 'B–F', 'Long-Term Care Patient, SNF/ICF (B–F, minimum 1 hour): B. Introduction to anatomy and physiology; C. Physical and behavioral needs and changes; D. Community resources available; E. Psychological, social and recreational needs; F. Common diseases and disorders including signs and symptoms', 1),
    (12, 1, 13, 'A.2', 'Long-Term Care Patient, SNF/ICF (remaining 2 of 5 hours): A.2 Special needs of persons with Alzheimer''s disease and related dementias', 2),
    (12, 2, 14, '1–7', 'Rehabilitative Nursing: 1. Promoting patient''s potential; 2. Devices and equipment; 3. Activities of daily living; 4. Family interactions; 5. Complication of inactivity; 6. Ambulation; 7. Range of motion', 2),
    (13, 1, 15, '1–5', 'Observation and Charting: 1. Observation of patients and reporting responsibility; 2. Patient care plan; 3. Patient care documentation; 4. Legal issues of charting; 5. Medical terminologies and abbreviations', 4),
    (14, 1, 16, '1–6', 'Death and Dying: 1. Stages of grief; 2. Emotional and spiritual needs of the patient and family; 3. Rights of the dying patient; 4. Signs of approaching death; 5. Monitoring of the patient; 6. Postmortem care', 2),
    (14, 2, 17, '1', 'Abuse, per HSC 1337.1 and 1337.3 (2 of 6 hours): 1. Preventing, recognizing and reporting instances of resident abuse', 2),
    (15, 1, 17, '1', 'Abuse, per HSC 1337.1 and 1337.3 (remaining 4 of 6 hours): 1. Preventing, recognizing and reporting instances of resident abuse', 4)
  ) as v(day_no, seq, module, item_code, topic, hours);

  -- Weekday clinicals: 13 days, Mon-Fri 7am-3:30pm (CDPH days 17-29).
  insert into public.curriculum_items (template_id, kind, day_no, seq, module, item_code, topic, hours)
  select wd, 'clin', v.day_no, v.seq, v.module, v.item_code, v.topic, v.hours from (values
    (1, 1, 2, '1–6', 'Resident''s Rights: 1. Knock on door before entering; 2. Pull privacy curtains during care; 3. Treat patient with respect and dignity; 4. Keep patient information confidential; 5. Encourage patient to make choices; 6. Explain procedures to patient', 1),
    (1, 2, 4, '1–3', 'Prevention and Management of Catastrophe and Unusual Occurrences: 1. Demonstrate fire/disaster procedures; 2. Handles oxygen safely; 3. Use of fire extinguisher', 1),
    (1, 3, 5, '1–6', 'Body Mechanics: 1. General use of gait belt; 2. Assist patient up to head of bed with two assistants; 3. Turn and position the patient (supine, side-lying, use of lift sheet); 4. Assist transfer from bed to chair or wheelchair; 5. Assist transfer from chair or wheelchair to bed; 6. Use of mechanical lift', 4),
    (1, 4, 6, '1–2', 'Medical and Surgical Asepsis (2 of 8 hours): 1. Hand washing; 2. Proper handling of linen', 2),
    (2, 1, 6, '3–4', 'Medical and Surgical Asepsis (6 of 8 hours, continued): 3. Use of standard precautions: gloving, gowning, applying mask; 4. Dispose trash and waste by double bagging', 6),
    (2, 2, 7, '1–3', 'Weights and Measures: 1. Measure oral intake; 2. Measure urinary output; 3. Use military time in documentation', 1),
    (2, 3, 8, '1–2', 'Patient Care Skills (1 of 40 hours): 1. Back rub; 2. Bed bath and partial bath', 1),
    (3, 1, 8, '3–7', 'Patient Care Skills (8 of 40 hours, continued): 3. Tub bath; 4. Shower; 5. Assist with oral hygiene; 6. Mouth care with an unconscious patient; 7. Denture care', 8),
    (4, 1, 8, '8–15', 'Patient Care Skills (8 of 40 hours, continued): 8. Nail care; 9. Combing a patient''s hair; 10. Shampooing a bedridden resident; 11. Shampooing with shower or tub bath; 12. Use of medical shampoo; 13. Shave patient with razor and electric shaver; 14. Dress and undress a patient; 15. Change clothes of patient with IV', 8),
    (5, 1, 8, '16–19', 'Patient Care Skills (8 of 40 hours, continued): 16. Assist with use of urinal; 17. Assist with the use of a bedpan; 18. Assist to toilet or bedside commode; 19. Bladder training', 8),
    (6, 1, 8, '20–23', 'Patient Care Skills (8 of 40 hours, continued): 20. Bowel retraining; 21. Perineal care; 22. Care and use of artificial limbs; 23. Use and application of splints', 8),
    (7, 1, 8, '24–27', 'Patient Care Skills (7 of 40 hours, continued): 24. Apply and remove behind-the-ear hearing aid; 25. Measure height of patient in bed; 26. Weigh patient in bed; 27. Measure and weigh patient using upright scale', 7),
    (7, 2, 9, '1', 'Resident Care Procedures (1 of 20 hours): 1. Collect and identify specimens such as sputum, urine (clean catch) and stool', 1),
    (8, 1, 9, '2–5', 'Resident Care Procedures (8 of 20 hours, continued): 2. Make an occupied bed; 3. Make an unoccupied bed; 4. Administer commercially prepared cleansing enema; 5. Administer enemas: tap water, soap suds', 8),
    (9, 1, 9, '6–8', 'Resident Care Procedures (8 of 20 hours, continued): 6. Administer laxative suppository; 7. Empty urinary bag; 8. Care for patient with tubing: oxygen, IV, gastrostomy, nasogastric, urinary catheter', 8),
    (10, 1, 9, '9–12', 'Resident Care Procedures (3 of 20 hours, continued): 9. Apply anti-embolic hose, elastic stockings (TED hose); 10. Admit, transfer and discharge patient; 11. Apply non-sterile dressing; 12. Apply topical non-prescription ointment', 3),
    (10, 2, 10, '1–3', 'Vital Signs (5 of 6 hours): 1. Measure and record temperature using mercury-free and electronic devices: oral, axillary and rectal; 2. Measure and record pulse: radial and apical; 3. Measure and record respiration', 5),
    (11, 1, 10, '4', 'Vital Signs (1 of 6 hours): 4. Measure and record blood pressure: manual stethoscope, sphygmomanometer, and digital/electronic devices', 1),
    (11, 2, 11, '1–4', 'Nutrition: 1. Feed the patient who is unable to feed themselves; 2. Assist patients who can feed self; 3. Verify patient given correct diet tray; 4. Use assistive devices such as orthopedic utensils, cups and other devices', 6),
    (11, 3, 12, '1–5', 'Emergency Procedures: 1. Apply postural support as safety devices; 2. Apply soft wrist/ankle restraints as safety devices; 3. Heimlich maneuver (abdominal thrust), conscious patient; 4. Heimlich maneuver (abdominal thrust) for unconscious patient; 5. Position call light properly', 1),
    (12, 1, 13, '1–4', 'Long-Term Care Patient, per HSC 1337.1 and 1337.3 (4 clinical hours required): 1. Use of dementia-related communication skills, including listening and speaking strategies; 2. Identify your name and purpose of interaction; 3. Make eye contact at patient''s eye level; 4. Use of a continuum of verbal and non-verbal physical techniques such as redirection for combative patients', 4),
    (12, 2, 14, '1–5', 'Rehabilitative/Restorative Care: 1. Perform range of motion exercises; 2. Assist ambulation of patient using gait belt; 3. Assist patient to ambulate with walker; 4. Assist patient to ambulate with cane; 5. Proper use of rehabilitative devices', 4),
    (13, 1, 15, '1–4', 'Observation and Charting: 1. Report appropriate information to charge nurse; 2. Document vital signs and activities of daily living timely and correctly; 3. Document changes in patient bodily functions and behavior; 4. Participate in resident care planning', 4)
  ) as v(day_no, seq, module, item_code, topic, hours);

  -- Weekend clinicals: 9 days, Sat-Sun 7am-7:30pm (CDPH days 17-25).
  insert into public.curriculum_items (template_id, kind, day_no, seq, module, item_code, topic, hours)
  select we, 'clin', v.day_no, v.seq, v.module, v.item_code, v.topic, v.hours from (values
    (1, 1, 2, '1–6', 'Resident''s Rights: 1. Knock on door before entering; 2. Pull privacy curtains during care; 3. Treat patient with respect and dignity; 4. Keep patient information confidential; 5. Encourage patient to make choices; 6. Explain procedures to patient', 1),
    (1, 2, 4, '1–3', 'Prevention and Management of Catastrophe and Unusual Occurrences: 1. Demonstrate fire/disaster procedures; 2. Handles oxygen safely; 3. Use of fire extinguisher', 1),
    (1, 3, 5, '1–6', 'Body Mechanics: 1. General use of gait belt; 2. Assist patient up to head of bed with two assistants; 3. Turn and position the patient (supine, side-lying, use of lift sheet); 4. Assist transfer from bed to chair or wheelchair; 5. Assist transfer from chair or wheelchair to bed; 6. Use of mechanical lift', 4),
    (1, 4, 6, '1–3', 'Medical and Surgical Asepsis (6 of 8 hours): 1. Hand washing; 2. Proper handling of linen; 3. Use of standard precautions: gloving, gowning', 6),
    (2, 1, 6, '3–4', 'Medical and Surgical Asepsis (2 of 8 hours, continued): 3. Applying mask; 4. Dispose trash and waste by double bagging', 2),
    (2, 2, 7, '1–3', 'Weights and Measures: 1. Measure oral intake; 2. Measure urinary output; 3. Use military time in documentation', 1),
    (2, 3, 8, '1–7', 'Patient Care Skills (9 of 40 hours): 1. Back rub; 2. Bed bath and partial bath; 3. Tub bath; 4. Shower; 5. Assist with oral hygiene; 6. Mouth care with an unconscious patient; 7. Denture care', 9),
    (3, 1, 8, '8–16', 'Patient Care Skills (12 of 40 hours): 8. Nail care; 9. Combing a patient''s hair; 10. Shampooing a bedridden resident; 11. Shampooing with shower or tub bath; 12. Use of medical shampoo; 13. Shave patient with razor and electric shaver; 14. Dress and undress a patient; 15. Change clothes of patient with IV; 16. Assist with use of urinal', 12),
    (4, 1, 8, '17–23', 'Patient Care Skills (12 of 40 hours): 17. Assist with the use of a bedpan; 18. Assist to toilet or bedside commode; 19. Bladder retraining; 20. Bowel retraining; 21. Perineal care; 22. Care and use of artificial limbs; 23. Use and application of splints', 12),
    (5, 1, 8, '24–27', 'Patient Care Skills (7 of 40 hours): 24. Apply and remove behind-the-ear hearing aid; 25. Measure height of patient in bed; 26. Weigh patient in bed; 27. Measure and weigh patient using upright scale', 7),
    (5, 2, 9, '1–3', 'Resident Care Procedures (5 of 20 hours): 1. Collect and identify specimens: sputum, urine (clean catch), stool; 2. Make occupied bed; 3. Make unoccupied bed', 5),
    (6, 1, 9, '4–9', 'Resident Care Procedures (12 of 20 hours): 4. Administer commercially prepared cleansing enema; 5. Administer enemas: tap water, soap suds; 6. Administer laxative suppository; 7. Empty urinary bag; 8. Care for patient with tubing: oxygen, IV, gastrostomy, nasogastric, urinary catheter; 9. Apply antiembolic hose, elastic stockings (TED hose)', 12),
    (7, 1, 9, '10–12', 'Resident Care Procedures (3 of 20 hours): 10. Admit, transfer and discharge patient; 11. Apply non-sterile dressing; 12. Apply topical non-prescription ointment', 3),
    (7, 2, 10, '1–4', 'Vital Signs (6 hours): 1. Measure and record temperature using mercury-free and electronic devices: oral, axillary, rectal; 2. Measure and record pulse: radial and apical; 3. Measure and record respiration; 4. Measure and record blood pressure: manual (stethoscope, sphygmomanometer) and digital/electronic', 6),
    (7, 3, 11, '1–2', 'Nutrition (3 of 6 hours): 1. Feed the patient who is unable to feed themselves; 2. Assist patient who can feed self', 3),
    (8, 1, 11, '3–4', 'Nutrition (3 of 6 hours): 3. Verify patient given correct diet tray; 4. Use of assistive devices such as orthopedic utensils, cups and other devices', 3),
    (8, 2, 12, '1–5', 'Emergency Procedures: 1. Apply postural supports as safety devices; 2. Apply soft wrist/ankle restraints as safety devices; 3. Heimlich maneuver for conscious patient; 4. Heimlich maneuver for unconscious patient; 5. Position call light properly', 1),
    (8, 3, 13, '1–4', 'Long-Term Care Patient, per HSC 1337.1 and 1337.3 (4 clinical hours required; specific skills suggested): 1. Use of dementia-related communication skills, including listening and speaking strategies; 2. Identify your name and purpose of interaction; 3. Make eye contact at patient''s eye level; 4. Use of a continuum of verbal and other non-physical techniques such as redirect for combative patients', 4),
    (8, 4, 14, '1–5', 'Rehabilitative/Restorative Care: 1. Perform range of motion exercises; 2. Assist ambulation of patient using gait belt; 3. Assist patient to ambulate with walker; 4. Assist patient to ambulate with cane; 5. Proper use of rehabilitative devices', 4),
    (9, 1, 15, '1–4', 'Observation and Charting: 1. Report appropriate information to charge nurse; 2. Document vital signs and activities of daily living timely and correctly; 3. Document changes in patient bodily functions and behavior; 4. Participate in resident care planning', 4)
  ) as v(day_no, seq, module, item_code, topic, hours);
end $$;

-- Check: hours per template and kind (theory 60 / clinical 100 on both).
select t.name, i.kind, count(distinct i.day_no) as days, sum(i.hours) as hours
from public.curriculum_items i join public.curriculum_templates t on t.id = i.template_id
where t.name like '%(CDPH 276B)' group by 1, 2 order by 1, 2;
