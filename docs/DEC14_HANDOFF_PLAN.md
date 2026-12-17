# December 14 handoff: what is already built and what to add

Sources: `CAL-ACE-CRM-Developer-Handoff-Updated.pdf` (6 pages), `HANDOFF.md` (time clock, scheduling, payroll), `Demo.html`.
Compared with the live tracker on 2026-12-16. Parts 1 (for the time clock) and 2 were built that day; the rest is not built yet.

## Ground rules
- Every new feature ships **off**, with an admin-only on/off switch. Students and instructors see "Coming Soon". The server refuses
  it too, not only the page. Switch on only after CAL ACE confirms CDPH approval (PDF page 1).
- Built inside strmera on the existing database, not as separate Google Apps Script apps with a Google Sheet (the handoff's way).
- Student attendance, check-in and Zoom verification are not touched by the staff time clock.

## Already built (skip)
- Attendance grid: Theory, Clinicals, Make-up, Zoom sync, exceptions, verification; student check-in
- Gradebook: filters, attempts, deadlines, reminders, exports; correcting a saved score (old and new value logged)
- Program Library and Classrooms, classroom members, clinical groups (admins only until released)
- E276C records; Final 283B release with the student's list of what is missing
- Live Scan, TB test and Physical exam: upload, Pending, staff approve or ask for a new copy
- OASYS application number; My Grades; Announcements; program schedules
- Inbox (own work email, and the school mailbox only with permission); student Inbox with Write to CAL ACE
- Chat: direct messages, groups, emoji, search; floating Chat bubble for staff and students
- Schedule month/week/day with instructors and events; Locations (sites); Logs; staff roles and permissions; Leads; all Billing

## To add
1. **Release switches.** Settings page for admins, Coming Soon screens, checks in the database and Edge Functions.
2. **Time clock.** Clock in and out, breaks, location check (a radius for each site), clock-in limits, automatic clock-out,
   timesheets, staff corrections with a reason. Staff see only their own; authorized admins see everyone.
3. **Shifts.** Confirm or dispute, post open shifts, claim, drop, admin override (the original is never deleted), planned breaks,
   email and text notices, dropped-shift badge.
4. **Availability and time off.** Weekly hours, day changes, requests, admin approval, blocked days in the shift picker.
5. **Pay.** Rates (hourly, flat, per student) copied onto each summary, summaries on the 15th and 30th, adjustments, disputes,
   early payment, approve, mark paid, PDF, CSV, audit. Pay always uses actual clocked hours.
6. **Requirements.** View own files; 283B Not Submitted / Pending Review / Cleared; valid ID and every upload wait for review;
   OASYS number plus screenshot; only cleared items get the green check; lock on the school-signed 283B.
7. **Academic Records.** Program Completion Certificate (with or without border, award date), release, student page with locks;
   admins can type a score into a blank grade cell (M1-M17, Final).
8. **Roles.** Instructors limited to their assigned start dates; Program Library read-only for them; CDPH reviewer role
   (read-only: assigned classrooms and released records); Student Management for admins, without the duplicate Members tab;
   classroom Zoom card under Attendance > Theory.
9. **Look and messages.** Student sidebar on computers and menu drawer on phones; notification bell for students; chat and email
   alerts for staff; Inbox and Chat side by side with minimize and maximize; photos and files in Chat.
10. **pdfFiller check.** Find out how signed 283B, onboarding and consent forms reach the student record. Needs a test form.

Not planned: voice and video calls (needs a paid calling service; the demo's calls are pretend).

## Waiting on CAL ACE
- Merchant fee: the PDF says keep the student surcharge off until CAL ACE confirms the rules, and then credit cards only.
  It is on now for credit and debit cards.
- The approved completion certificate template (with and without border).
- Who is paid as an employee and who as a contractor. The demo has no overtime, meal-break or tax rules.
- Requirements follow-up count, and removing the duplicate Requirements tab (the PDF says still undecided).
- `API_CONTRACT.md` and the other files HANDOFF.md names were not sent.

## Time clock: how it was built (parts 1 and 2)
- Switch: Staff & permissions > New features (Off / Admins only / On), kept in `settings.features`. Migration `20261216000001_time_clock.sql`.
- Page: `assets/timeclock.js` and `.css`. The time tables have no client access; every rule is in the `time_*` database functions.
- People use their own strmera sign-in, not the handoff's private link. Instructors need an account, then their Schedule name is linked in Setup.
- Nobody can approve or change their own hours. Old times and reasons are kept.
- Location is read once at clock-in and clock-out; only the distance is saved. A web page can't watch for someone leaving the site.
- Seeing everyone's hours needs the Time & Pay permission (admins have it; nobody else by default).

## Shifts: how it was built (part 3)

- Own switch, `settings.features.shifts` (Off / Admins only / On) on Staff & permissions. It also needs the Time Clock on. Ships Off.
- The Schedule still says who works what. `shift_people` (told / confirmed / problem), `shift_offers`, `shift_moves` (every change, kept even if the entry is removed) and `shift_notices` sit around it. No client access; everything goes through the `shift_*` functions in `supabase/migrations/20261216000002_shifts.sql`.
- Instructors: Time Clock > My time (confirm, report a problem, drop, pick up, get texts). A drop goes to the office and is never reopened to everyone by itself.
- Office (edit access to Schedule): Schedule > Shifts (To do, Confirmations, History, Settings). An open shift is a Schedule entry without an instructor.
- Changing the day, time or facility of a shift asks the person to confirm again. People are told again only when the office presses "Tell". Removing a shift, or giving it to someone else, tells the person if they had been told or had answered.
- Picking up or assigning a shift is refused if the person already has one at that time, or has clocked in for it (taking off).
- Messages: a job (`shift-notices`, every minute) calls the `shifts` function only when something is waiting. Email from the CAL ACE mailbox; texts only to people who entered their own mobile number and ticked the box. Reminders (24 h, 1 h) start Off and go once per shift and time. While set to Admins only, only admins get messages.
- Planned breaks are saved on the Schedule entry (`schedule_events.breaks`) and are for planning only. Pay uses clocked hours.
- Screens: `assets/shifts.js`, hooked into `timeclock.js` and `app.js`.

## Availability and time off: how it was built (part 4)

- Own switch, `settings.features.availability`. It also needs Shifts (and the Time Clock) on. Ships Off.
- Tables `avail_weeks` (usual week), `avail_days` (single days) and `time_off`; no client access, everything through the `avail_*` functions in `supabase/migrations/20261216000003_availability.sql`.
- People: Time Clock > Availability. Month calendar (Monday first), pick several days at once, usual week, time-off requests. Days next to each other become one request. They can cancel until it's over.
- Office (edit access to Schedule): Schedule > Shifts > Time off. Approve, decline with a reason, take back, and a two-week "Who can work" table. Nobody answers their own request.
- Approved time off blocks assigning, offering and picking up (it goes through `private.shift_clash`, which every shift rule already uses). Being marked unavailable, or a shift outside someone's hours, only warns the office; an offer to all instructors doesn't message those people, but they can still see it.
- Someone who hasn't set hours counts as "not set", never as unavailable. Approving time off doesn't remove shifts; the office sees which ones are left.
- The Schedule entry form warns while typing an instructor (`avail_check`). It never blocks saving.
- Messages use `shift_notices` and the `shifts` function: the office email hears about requests and cancelled approvals, the person hears the answer.
- Screens: `assets/availability.js`.

## Requirements: how it was built (part 6)

- Own switch, `settings.features.requirements` ("Requirements review"). Ships Off. Admins only = only student records whose email belongs
  to an active admin, so it can be tried without touching real students.
- Rules are in `supabase/migrations/20261216000004_requirements.sql`. On: every student upload waits for review, and so does a filled-in 283B
  staff attach. A replacement unticks the requirement until staff approve it. What was already cleared stays cleared.
  Project1 links (no Drive file) are never sent to review.
- OASYS: number and screenshot are saved together (`student_oasys_save`, called only by the `student` function). Document kind `oasys_proof`,
  kept in an "OASYS screenshots" folder inside the Signed 283B folder. Approving it ticks OASYS and sets the status to Submitted.
- Student Portal: Not submitted / Pending review / New copy needed / Cleared; View file (`my_file`, own files only); a locked row for the
  school-signed 283B. Once the school-signed copy is uploaded and the student's 283B is cleared, the student can't replace theirs.
- Tracker: same Approve / Ask for a new copy buttons on every document. Saving an open profile never writes back a document tick that staff
  didn't change, because the student may have sent a new file meanwhile.
- Reminder emails (`mail`) don't call a 283B "missing" while it waits for review.
- Not built, waiting on CAL ACE: the Requirements follow-up count and removing the duplicate Requirements tab. pdfFiller check is part 10.

## Roles: how it was built (part 8)

Switch: Staff & permissions > New features > **Instructors & CDPH reviewers** (Off / On). While Off, instructors and reviewers see "Coming Soon" and the database gives them no class data.

- **Database** (`20261216000005_roles.sql`): `class_access` holds which start date + schedule each instructor or reviewer has. Every public table has an extra "not for instructors" rule; only the tables an instructor needs are opened, and only for assigned classes. Admin, office and view-only access is unchanged. A saved instructor always gets the fixed access `training 2, schedule 1` (trigger `staff_role_rules`).
- **Instructors** can: mark and verify attendance, sync and match Zoom, set quiz deadlines, email reminders, sign E276C, chat in their class groups, use their own work email. They can't: change scores, members, materials or settings, or open profiles, payments, documents, notes, Student Management. Student details come from `class_roster()` (name, ID, email, schedule, facility).
- **CDPH reviewers** are in `reviewers`, never in `staff`. They have no table access; everything comes from `reviewer_me()` / `reviewer_class()`: published Program Schedule, published materials, and E276C records an admin released (`e276c_release`). Unlocking a record hides it until it's released again. They don't see attendance or grades.
- **Server functions**: `comms`, `ceu`, `student` (master sign-in) refuse instructors; `lms` and `zoom` check the class; `staff-auth` signs reviewers in with the same 3-try lock.
- **Screens**: `assets/roles.js` (assignments, reviewers list, reviewer page, switch), the rest in `app.js` (`isInstructor()`, `rolesOn()`, `canManage()`).
- **Members**: with the switch On, the Members card leaves Student Management; Attendance has a link to add or remove a class member by hand.
- **Zoom card**: classroom (LMS v2, still hidden) > Attendance > Theory opens Attendance on that class and clinical group.
- **Left open**: office staff still have Student Management (the handoff says admin-only); office staff can still correct grades until part 7 (Academic Records).

## Look and messages: how it was built (part 9)

Switch: Staff & permissions > New features > **Look and messages** (`settings.features.messages`: Off / Admins only / On). Admins only = admins, and students whose email belongs to an admin. While Off, everyone sees the old pages.

- **Database** (`20261217000001_messages.sql`): `files` on `chat_messages`, `chat_history` and `chat_reports`; private bucket `chat-files` (10 MB; photos, PDF, Word, Excel, PowerPoint, text). A file opens only for people who can open a conversation it was sent in. Unsending or removing the message closes it (the stored file isn't erased); staff can still open a reported message's files until the report is handled. `chat_send_files` sends and forwards. `student_look` tells the `student` function to send `look: true`.
- **Chat** (`chat.js`): paperclip, paste or drag, up to 5 at a time. Photos are made smaller (2000 px) and saved again, which drops location details. Search finds people by role too ("instructor", "admin"); students only find classmates that way.
- **Students** (`student.js`, `body.nl`): side menu on computers, menu drawer on phones, no Chat tab (the corner bubble is the Chat), Inbox / Sent, and the bell: payments due within 7 days or past due, payment requests, quizzes due within 7 days or past due, announcements, released 283B, new school email. What was seen is remembered per browser.
- **Staff** (`app.js`, `mw-` names): Inbox and Chat on one page, half and half, each with Minimize / Maximize / Restore. Inbox starts in the person's own work email when it's connected; the school mailbox still needs School inbox access. The Messages button next to $ lists unread chats and unread email of the last 3 days and opens the exact one. Group chats count as unread only after the person has opened that group once (as before).
- **Functions changed**: `student` (look), `inbox` (`theirs` / `mine` on the student's list).
- **Not built**: voice and video calls (the handoff's own version is simulated; real calls need a paid service).
