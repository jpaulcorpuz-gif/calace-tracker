# Project1 → strmera dry run (Dec 8, 2026)

Read-only comparison. **Nothing in strmera was changed.** Project1 was copied into a private
holding table (`project1_staging`) and compared against live strmera. Counts only; no student
details are in this file.

## Students (CNA)

| | Count |
|---|---|
| Rows in Project1 Students tab (with an ID or email) | 801 |
| Matched to a strmera student | 733 |
| **New in Project1, not in strmera yet** | **65** |
| In strmera from the Nov 24 import but no longer in Project1 | 7 |
| Added directly in strmera (not from Project1) | 6 |

New students by start date (all of these classes already exist in strmera):

| Start | Program | New |
|---|---|---|
| Dec 7, 2026 | Hybrid | 21 (1 has an email already used by another strmera student) |
| Jan 4, 2027 | In-Person | 16 |
| Jan 11, 2027 | Hybrid | 17 (1 withdrawn) |
| Feb 1, 2027 | In-Person | 1 |
| Feb 16, 2027 | Hybrid | 5 |
| Mar 22 / Apr 26 / May 31 / Aug 9, 2027 | Hybrid | 1 each |
| Jul 5, 2027 | In-Person | 1 |

## Matched students whose details differ

Almost all differences go one way: **ticked in Project1, not yet in strmera** (staff kept working in Project1).

| Item | Ticked only in Project1 | Only in strmera |
|---|---|---|
| Attended orientation | 33 | 0 |
| 1st partial payment | 21 | 0 |
| Final payment | 16 | 1 |
| Registration payment | 7 | 0 |
| 283B form | 16 | 0 |
| Live Scan | 12 | 0 |
| Physical exam | 12 | 0 |
| TB test | 10 | 0 |
| Skills checklist | 4 | 1 |
| Clinical attendance | 2 | 0 |
| Withdrawn | 4 | 1 |
| Waitlist | 0 | 5 |

Other differences: class/start date 35 (5 also edited in strmera), notes 19 (2 also edited
in strmera), name 8 (2), phone 6, email 5, address 5.

"Also edited in strmera" = the student record was changed in strmera after the Nov 24 import, so
those need a person to pick which version is right.

## Other tabs

| Tab | In Project1 | Not in strmera yet | In strmera now |
|---|---|---|---|
| Payment Log (Stripe) | 453 | 68 since Nov 24 | not imported by design |
| RNA/HHA registrations | 52 | 2 | 50 |
| BLS | 919 | 7 | 913 |
| CEU registrations | 2,642 | 92 | 2,555 |
| Leads | 455 | 72 | 383 |
| Removed students | 33 | 3 | 20 |

Registrations tab: 80 sign-ups have an email not found in strmera; 17 of those are not on the
Project1 Students tab either (sign-ups that never became students).

## Recommended catch-up (not done — needs your OK)

1. Backup strmera first.
2. **Add only** — the 65 new students, missing RNA/HHA, BLS, CEU, leads and removed-student rows.
3. **Fill in ticks** that are on in Project1 but off in strmera (orientation, forms, payments).
   Never untick anything strmera has.
4. Show the ~10 "changed in both" students to staff to decide by hand.
5. Never use the built-in "Import from Project1" (REPLACE) button.
6. Then freeze Project1 so staff only use strmera.
