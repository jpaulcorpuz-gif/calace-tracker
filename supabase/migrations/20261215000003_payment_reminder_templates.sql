-- Payment reminder emails become editable in Email Templates: before the due date, on the due date, and past due.
-- The billing function (remindersRun) fills them in and sends them at 8:00 AM on the days chosen in Billing settings.
insert into public.email_templates (name, subject, body_html, auto_key, auto_on)
values
 ('Payment reminder: before the due date', 'Payment reminder: {installment} due {due_date}',
  '<p>Hi {first_name}, this is CAL ACE Nursing Academy. Your {installment} of {amount} is due {due_date}. You can pay in your Student Portal: <a href="https://portal.calacenursingacademy.com/student/">https://portal.calacenursingacademy.com/student/</a> (Billing). Already paid? Thank you, please ignore this message.</p><p>CAL ACE Nursing Academy<br>(408) 256-1347</p>',
  'pay_reminder_before', true),
 ('Payment reminder: due today', 'Payment reminder: {installment} due {due_date}',
  '<p>Hi {first_name}, this is CAL ACE Nursing Academy. Your {installment} of {amount} is due today ({due_date}). You can pay in your Student Portal: <a href="https://portal.calacenursingacademy.com/student/">https://portal.calacenursingacademy.com/student/</a> (Billing). Already paid? Thank you, please ignore this message.</p><p>CAL ACE Nursing Academy<br>(408) 256-1347</p>',
  'pay_reminder_today', true),
 ('Payment reminder: past due', 'Past due: {installment} - CAL ACE Nursing Academy',
  '<p>Hi {first_name}, this is CAL ACE Nursing Academy. Your {installment} of {amount} was due {due_date} and is now past due. You can pay in your Student Portal: <a href="https://portal.calacenursingacademy.com/student/">https://portal.calacenursingacademy.com/student/</a> (Billing). Already paid? Thank you, please ignore this message.</p><p>CAL ACE Nursing Academy<br>(408) 256-1347</p>',
  'pay_reminder_past', true)
on conflict (auto_key) do nothing;
