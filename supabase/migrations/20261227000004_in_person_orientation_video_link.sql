-- The In-Person Welcome Letter email links to the Orientation Video page. Old copy kept in the backup schema.
create schema if not exists backup;
create table if not exists backup.email_templates_20261227 as select * from public.email_templates where auto_key = 'welcome_letter_in_person';
alter table backup.email_templates_20261227 enable row level security;
update public.email_templates
set body_html = replace(body_html, 'Watch the required Orientation Video and', 'Watch the required <a href="https://calacenursingacademy.com/orientation/">Orientation Video</a> and')
where auto_key = 'welcome_letter_in_person';
