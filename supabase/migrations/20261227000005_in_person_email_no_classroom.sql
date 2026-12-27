-- In-Person students don't need a Google Classroom link or class code, so their Welcome Letter email leaves Google Classroom out.
update public.email_templates
set body_html = replace(replace(body_html, E'{classroom_section}\n', ''), 'Orientation Video</a> and join Google Classroom', 'Orientation Video</a>')
where auto_key = 'welcome_letter_in_person';
