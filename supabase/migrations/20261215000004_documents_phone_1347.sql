-- School phone on new receipts, invoices, statements and the Welcome Letter email: (408) 256-1347 instead of 256-0763.
-- Documents already issued keep the details they were issued with.
update public.settings set value = jsonb_set(value::jsonb, '{docs,school,phone}', '"(408) 256-1347"')
where key = 'billing' and value::jsonb #>> '{docs,school,phone}' = '(408) 256-0763';
update public.email_templates set body_html = replace(body_html, '(408) 256-0763', '(408) 256-1347')
where auto_key = 'welcome_letter' and body_html like '%(408) 256-0763%';
