-- Text Automations: the two "missed" texts become four, one per program, because the absence limits differ
-- (Student Handbooks: Hybrid 2 theory and 2 clinical, In-Person 1 and 1).
-- The old texts become the Hybrid ones. Wording an admin wrote is kept; wording that is new here starts switched off.
do $$ begin
  if exists (select 1 from public.text_rules where key = 'missed_theory') then
    update public.text_rules set key = 'missed_theory_hybrid' where key = 'missed_theory';
    update public.text_rules set is_on = false, on_since = null,
      body = 'Hi {first_name}, we missed you in class {class_day}. {absence_note} Is everything okay? Reply here so we can help you set up your make-up.'
      where key = 'missed_theory_hybrid' and body = 'Hi {first_name}, we missed you in class {class_day}. Is everything okay? Reply here so we can help you set up your make-up.';
  end if;
  if exists (select 1 from public.text_rules where key = 'missed_clinical') then
    update public.text_rules set key = 'missed_clinical_hybrid' where key = 'missed_clinical';
  end if;
end $$;
insert into public.text_rules (key, sort, body) values
 ('missed_theory_in_person', 7, 'Hi {first_name}, we missed you in class {class_day}. {absence_note} Is everything okay? Reply here so we can help you set up your make-up.'),
 ('missed_clinical_in_person', 11, 'Hi {first_name}, you were marked absent from clinicals {class_day}. {absence_note} Please reply so we can arrange your make-up.')
on conflict (key) do nothing;
update public.text_rules r set sort = v.sort from (values ('docs_missing', 8), ('clinical_start', 9), ('missed_clinical_hybrid', 10)) v(key, sort) where r.key = v.key and r.sort <> v.sort;
