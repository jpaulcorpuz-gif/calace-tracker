# LMS v2: Classrooms, Class Feed and Clinical Groups

Source: `CAL_ACE_LMS_Card_Actions_Developer_Handoff.md` plus `LMS_Prototype.html` (the reference for the intended look and behavior).
The live tracker stays the system of record. Everything is built on the existing tables (cohorts, sites, students,
materials, quizzes, attendance, lms_members, zoom) instead of starting over.

## Decisions (2026-12-03)

- **Timing:** build now, keep it hidden until after the Dec 21 launch. A setting turns on "LMS v2" for admins only while
  it's being built; the current LMS pages stay as they are until the switch.
- **Classroom = start date + schedule + clinical site**, e.g. "December 2026 Weekend Cohort · Site B".
  Inside it, clinical **groups** are the facilities the students rotate through.
- **Independent copies:** Create Classroom copies the Library program's modules, materials, quizzes and settings.
  Editing a classroom never changes the Library or another classroom. Existing shared materials and quizzes are
  copied once into each active classroom when v2 is switched on.
- Still open: the clinical scheduling Sheet link (Part 5).

## Parts

1. **Library and Classrooms.** Admin nav: Library (titled "Program"), Active Classrooms, Archived Classrooms.
   Program cards and classroom cards (program, status, site label, start/end) with Open and Color.
   ⋯ menus (admins): Move up/down/top/bottom, Edit, Copy, Archive/Restore, Delete to Trash/Restore
   (a program with linked classrooms offers Archive instead). Create Classroom: program, start, end (≥ start),
   schedule, clinical site, then a preview of matched students before it is created. Theme presets
   (pink, red, gray, …) plus a custom color, separate for programs and classrooms. The classroom shell has the
   tabs Class Feed, Learning Hub, Attendance, Scores and Class Members. Class Members has Add Student and Add
   Instructor (a manual student also shows in the gradebook).
2. **Learning Hub and quiz builder.** Expandable modules with ⋯ (Rename topic, Add learning resource, Move up/down),
   compact colored resource cards with ⋯ (Edit, Delete, Copy link, Move up/down), Preview as Student and
   publishing rules. Add Quiz: questions, correct answer, points, feedback, totals. Import Questions from CSV
   or pasted text, with row errors shown before adding. Changing a quiz never changes past scores or attempts.
3. **Class Feed.** Posts and announcements (pin/unpin) with basic rich text, Drive/YouTube/web links and file
   uploads. Comments and threaded replies with a compact composer: emoji, stickers, GIF search, camera (photo
   upload), and @mentions of classmates. Authors edit/delete their own posts; authorized staff moderate. Only
   the classroom's students and authorized staff can see it. The Student Portal's Announcements page stays separate.
4. **Clinical groups and facilities.** Facility directory (+ Add facility: name, full address, scheduling phone).
   Clinical groups per classroom (facility, instructor, shift, dates). The Clinicals view gets a Clinical Group
   dropdown with the facility, instructor and shift in the group header. Group ⋯: Manage clinical dates,
   Individual date adjustment, Assign or transfer student (effective date), Schedule facility change (effective
   date), Edit group settings, Daily sign-in sheets. Statuses: Present, Pending (due, not yet recorded),
   Absent (staff entry only), Partial, Excused. Credited hours are kept apart from shift length. Past attendance,
   hours and sheets never change when a student, instructor or facility changes.
5. **Clinical Sheet import (one time).** Read the clinical scheduling Sheet, map cohorts, groups, facilities,
   instructors, students, dates, shifts, make-ups and any attendance to tracker IDs, and show a check
   (unmatched people or sites, duplicate dates, totals that don't match) before anything is saved. After
   cutover the Sheet is no longer used.
6. **Daily sign-in sheets.** Print a dated sheet for a group and session (facility resolved for that date).
   Upload the signed copy to that session (private storage). Staff record attendance from it in the tracker.
7. **Student Portal classroom.** The classroom with its five tabs, plus **My Clinical Assignment**: facility, address,
   instructor, scheduling contact, shift, the student's own clinical schedule, status, credited hours and make-ups,
   and an "Upcoming facility change" notice. Students see only their own assignment and attendance.
8. **Scores and reminders.** Complete Gradebook and per-student view, manual score edits, overall as a percentage.
   Email or text reminders (pending, overdue, failed-needs-retake) to one student or a filtered group, with a
   preview of recipients and message before sending.

## Release checklist (after all parts)

Card order survives a reload; edit, copy, archive and Trash recovery work; only admins see the menus; programs with
classrooms are protected; classroom copies stay independent; enrollment matching and manual additions work;
the feed (media, replies) works; CSV import, score edits, reminders and Zoom all work. Clinicals: imported totals
match, a transfer keeps prior attendance, an individual date adjustment works, a facility change shows the old site
before and the new one from its date, sign-in sheets print and upload, and attendance records. Checked with two test
classrooms, an admin and a student account, on desktop and mobile.
