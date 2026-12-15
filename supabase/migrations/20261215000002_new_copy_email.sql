-- The email a student gets when staff ask for a new copy of their Live Scan, TB test or Physical exam.
-- The tracker sends it right away (app.js emailNewCopy), not the 15-minute job. Staff can edit it or switch it off in Email Templates.
insert into public.email_templates (name, subject, body_html, auto_key, auto_on)
values ('New copy needed', 'Please upload a new copy of your {document}',
  '<p>Hi {first_name},</p><p>We reviewed the <b>{document}</b> you uploaded and need a new copy.</p>'
  || '<p><b>What needs to be fixed:</b> {reason}</p>'
  || '<p>Please sign in to your Student Dashboard and upload the new copy under Requirements:</p>'
  || '<p><a href="https://portal.calacenursingacademy.com/student/">portal.calacenursingacademy.com/student</a></p>'
  || '<p>If you have any questions, please contact our office.</p><p>Thank you,<br>The CAL ACE team</p>',
  'new_copy', true)
on conflict (auto_key) do nothing;
