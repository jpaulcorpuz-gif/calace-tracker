-- The school's Zelle address is payments@calacenursingacademy.com (confirmed by the user 2026-12-15). Billing showed payment@.
-- Used by the Student Portal, new invoices, payment requests and the tracker. Documents already issued are not changed.
update public.settings set value = jsonb_set(value::jsonb, '{zelle_email}', '"payments@calacenursingacademy.com"')
where key = 'billing' and value::jsonb ->> 'zelle_email' = 'payment@calacenursingacademy.com';
