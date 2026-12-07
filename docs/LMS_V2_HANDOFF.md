# LMS v2 handoff (sessions of 2026-12-03 to 12-07, Parts 1–8)

## Where things live
- Repo: `C:\Users\Yan\Desktop\CLaude Work\calace-tracker`. Live site: https://jpaulcorpuz-gif.github.io/calace-tracker/
- Supabase project: `gtltpewsxxycrmnnhqum`
- Plan: `docs/LMS_V2_PLAN.md`. Source handoff: `Downloads\CAL_ACE_LMS_Card_Actions_Developer_Handoff.md`. Prototype: `_proto/LMS_Prototype.html` (git-excluded).
- Code: all v2 code is inside `assets/app.js`'s closure. Styles are in `assets/classrooms.css`. Cache version is `?v=` in `index.html`.
- Clinical schedule sheets: Drive folder `1r3Hah6_5Z2ek6p7XM9ATojIpFCGuQ6a7`, with one sheet per group per month.
- Memory notes: `calace-lms-v2-plan.md`, `calace-launch-date.md`.

## Decisions
- v2 stays admin-only (`isAdmin()` in pageAllowed) until after the Dec 21, 2026 launch.
- A classroom is a start date + schedule + clinical site. Each classroom gets its own copy of the curriculum.
- Feed stickers and GIFs are a built-in set (`assets/feed/`), with no outside provider.
- Clinical hours needed: 100. The hours a shift counts for are kept separate from what's credited to a student.
- Only staff mark Absent. A past date with no record shows Pending.
- Recorded attendance keeps that day's facility and instructor. Transfers and facility changes are dated, so history stays.
- **Google Sheets are being retired.** The importer is a one-time bridge for classes already on sheets, used only for the Nov and Dec 2026 classes. New classes are run fully in the tracker.
- Import rules (2026-12-03):
  - Staff paste the sheet tabs into the app.
  - Blank cells stay Pending.
  - Hours = shift length, minus 30 minutes when the shift is over 6 hours.
- Each clinical date has its own instructor, because the sheets rotate instructors by day.

## Done and pushed

| Part | Commit | Version | Migration (run by user) | What |
|---|---|---|---|---|
| 1 | 2ec551b | — | 52 | Library and Classrooms |
| 2 | 1c61378 | g | 53 | Learning Hub and quiz import (functions: student v19, lms v3) |
| 3 | 456644b | h | 54 | Class Feed |
| 4 | 7ff8b50 | 20261203i | 55 | Clinical groups and facilities (Attendance tab, `cgRender`) |
| 5 | 11e62d5 | 20261203j | 56 | Import from schedule sheet; per-date instructor |
| 6 | c35dfe4 | 20261203k | 57 | Daily sign-in sheets (print, upload signed copy, date locks) |
| 7 | 87bf13f | 20261203l, student v8 | 58 | Student Portal "My Classroom"; student function v20; release switch |
| 8 | (this commit) | 20261207b, student v10 | 59 | Classroom Scores (gradebook, per-student view, deadlines, CSV); reminders by email/text with preview; v2 students take classroom quizzes; grading by points (functions: student v21, lms v5) |

Live data:
- The "November 2026 Weekday Cohort" classroom has the real Canyon Springs group: 12 students, 13 group dates plus 1 individual date, and 82 Present marks.
- The Part 4 test groups were deleted.

Part 7 details:
- Students see a "My Classroom" tab (Class Feed, Learning Hub, My Clinicals, Class Members) only once released.
- Release switch: Active Classrooms › "Student Portal: Off" (Off / Preview list / On), stored in settings `lms_v2`, default Off.
- Not yet tested with a real student: put one student email on the Preview list, open their portal with the master password, then check posting, the clinical schedule and the hub.

## Open items
- **Part 7 check:** test with a real Preview-list student before release.
- **Part 8 check:** with a real published classroom quiz:
  - a student takes it (points scoring, feedback in review);
  - the Scores grid shows it;
  - Deadlines opens (it is disabled until a quiz is published);
  - send one real reminder to a test student.
  The preview was tested on 2026-12-07; nothing was sent.
- **Part 8 rules:**
  - Released v2 students take their classroom's published quizzes: one per module, the oldest wins. The program quizzes they copied from count toward them, so attempts on a source quiz count for its copy.
  - Scores are points earned / possible, cut to 5 decimals.
- **Clinical extras the user hasn't answered yet.** These were proposed to remove the last reasons to use sheets:
  - edit or bulk-set instructors on existing dates;
  - a shared make-up day that any student in the classroom can be added to;
  - the "requirements still pending" flag in the clinical grid.
- **December 2026 sheets not imported.** Each December start date and schedule needs its own classroom first, then a group for each sheet.
- **Facility addresses to finish:** "Mountain View" has no address yet, and "White Blossom Care Center" and "Camino Ridge Post Acute" only have a city.
- **Leftover test items:**
  - CNA Hybrid drafts "TEST Vital signs video" (Module 10) and "TEST Module 1 quiz" (Module 1).
  - The removed test announcement in the Nov classroom.
  - "Copy of CNA In-Person" in program Trash.
- **Unresolved:** the prototype shows whole-number scores, but the earlier rule was "2 decimals, never rounded up".

## Working rules
- The user says "Start Part N".
- Migrations go to the user on the clipboard to run in the Supabase SQL Editor, and the user replies "Done".
- Then: test in the browser pane, commit with `-F msgfile` (Co-Authored-By line at the end), push, wait for Pages, update memory.
- Keep student data out of chat and the repo. Never put secrets in config.js. Don't modify the live Project1 sheet.
