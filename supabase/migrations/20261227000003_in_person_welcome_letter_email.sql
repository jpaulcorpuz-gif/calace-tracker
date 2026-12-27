-- The Welcome Letter email for CNA In-Person students. The Welcome Letter button in a student's profile picks it by program
-- (app.js profileTpl). Like the Hybrid one it has an auto_key so it can't be deleted, but it is never automatic.
insert into public.email_templates (name, subject, body_html, auto_key, auto_on)
values ('Welcome Letter (In-Person)', 'Welcome to CAL ACE Nursing Academy: Your In-Person Welcome Letter and Formal Enrollment Certification',
$body$<p>Dear {full_name},</p>
<p><b>Welcome to CAL ACE Nursing Academy!</b> On behalf of our leadership team, instructors, and staff, we are pleased to welcome you to the <b>{start_date} In-Person Cohort</b> of our <b>Nurse Assistant Training Program (NATP)</b>.</p>
<p>Attached to this email is your official <b>Welcome Letter and Formal Enrollment Certification</b>. It confirms your enrollment and explains your schedule, requirements, policies, and student resources.</p>
<div style="background:#D1FAE5;border-left:4px solid #0F766E;border-radius:6px;padding:12px 16px;margin:16px 0">
<p style="margin:0 0 8px;font-weight:700;color:#0F766E">YOUR PROGRAM AT A GLANCE</p>
<p style="margin:0">First Day of Class: <b>{start_date}</b><br>Week 1, Theory: <b>Monday to Friday, 7:30 AM - 8:00 PM</b>, in our classroom at 1535 Landess Avenue, Unit 103, Milpitas, CA 95035<br>Weeks 2 and 3, Clinicals: <b>Monday to Friday, 7:00 AM - 5:30 PM</b><br>Clinical Location: <b>{clinical_location}</b></p>
</div>
<p style="margin:20px 0 8px;font-weight:700;color:#0F766E">WHAT'S INSIDE YOUR WELCOME LETTER</p>
<ul>
<li>Program structure and schedule: one week of theory in our Milpitas classroom, followed by two weeks of hands-on clinical training</li>
<li>Quiz, passing, and final exam standards</li>
<li>Onboarding, required forms, and health and clearance documents</li>
<li>Clinical site information, attendance policy, and clinical conduct expectations</li>
<li>Tuition, payment schedule, what to bring to class, and instructor contacts</li>
</ul>
{classroom_section}
<div style="background:#FDE6E1;border-left:4px solid #E0533C;border-radius:6px;padding:12px 16px;margin:20px 0">
<p style="margin:0 0 8px;font-weight:700;color:#B03A26">BEFORE YOUR FIRST DAY</p>
<p style="margin:0 0 8px">Please <b>read your Welcome Letter carefully and in full</b>, then:</p>
<ul style="margin:0 0 8px">
<li>Sign your <b>In-Person Onboarding</b> packet: <a href="{onboarding_link}">{onboarding_link}</a></li>
<li>Watch the required Orientation Video and join Google Classroom</li>
<li>Complete your requirements: TB test, physical exam, Live Scan, CDPH 283B/OASYS, and COVID-19 record or declination waiver</li>
</ul>
<p style="margin:0">All requirements are due no later than <b>{docs_due}</b>, the 2nd day of class. Clinicals begin in Week 2, so a missing or late document may keep you from starting clinicals on time.</p>
</div>
<p>If you have any questions or need assistance, simply reply to this email or call our office at <b>(408) 256-1347</b>. Our team is happy to help.</p>
<p>Thank you for choosing CAL ACE Nursing Academy. We look forward to seeing you in our Milpitas classroom on <b>{start_date}</b>!</p>
<p>Warm regards,</p>
<p><b>Admissions and Administration Department</b><br>CAL ACE Nursing Academy<br>1535 Landess Avenue, Unit 103, Milpitas, CA 95035<br><a href="mailto:calace@cna.school">calace@cna.school</a> | (408) 256-1347<br><a href="https://calacenursingacademy.com/">https://calacenursingacademy.com/</a></p>$body$, 'welcome_letter_in_person', false)
on conflict (auto_key) do nothing;
