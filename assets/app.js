/* strmera — staff app (CAL ACE Nursing Academy) on Supabase.
   Every change goes straight to the database; triggers there write the Activity Log. */
(function () {
"use strict";

const CFG = window.CALACE_CONFIG;
const sb = window.supabase.createClient(CFG.supabaseUrl, CFG.supabaseKey, {
  auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true }
});
// Sign out on this device even when the server has already ended the session (a password change does that).
async function signOutHere() {
  try { await sb.auth.signOut({ scope: "local" }); } catch (e) {}
  try { Object.keys(localStorage).filter(k => /^sb-.*-auth-token/.test(k)).forEach(k => localStorage.removeItem(k)); } catch (e) {}
  location.reload();
}

/* ---------------- Configuration ---------------- */
const PROGRAMS = [["hybrid", "CNA Hybrid"], ["in_person", "CNA In-Person"]];
const STAGES = [["registration", "Registration", "Reg"], ["reg_balance", "Reg balance", "Bal"], ["first_partial", "1st partial", "1st"], ["final", "Final payment", "Final"]];
const METHODS = [["stripe", "Stripe", "S"], ["zelle", "Zelle", "Z"], ["cash", "Cash", "C"], ["terminal", "Terminal", "T"], ["check", "Check", "CH"]];
const REQS = [["form_283b", "283B form", "283B"], ["live_scan", "Live Scan", "Live Scan"], ["tb_test", "TB test", "TB test"], ["physical_exam", "Physical exam", "Physical"], ["onboarding", "Onboarding letter", "Onboarding"], ["valid_id", "Valid ID", "Valid ID"], ["skills_checklist", "Skills checklist", "Skills"]];
const CLINICAL_REQS = ["form_283b", "live_scan", "tb_test", "physical_exam", "onboarding", "valid_id"];
// Covid vaccination: required only for students at American River Center (Sacramento), needed before clinicals there.
const COVID = ["covid_vaccine", "Covid vaccination", "Covid"];
const GRID_REQS = [...REQS.slice(0, 6), COVID, ...REQS.slice(6)];
const ATT = [["theory_attendance", "Theory attendance", "Theory"], ["clinical_attendance", "Clinical attendance", "Clinical"]];
const EXAMS = [["quizzes", "Quizzes 1–17", "Quizzes"], ["final_exam", "Final exam", "Final exam"]];
const OASYS = ["", "Not started", "Submitted", "Approved"];
const DOCS = [["live_scan", "Live Scan"], ["283b_signed", "Signed 283B"], ["physical_exam", "Physical exam"], ["tb_test", "TB test"], ["valid_id", "Valid ID"]];
const FOLDER_KINDS = DOCS.concat([["receipt", "Payment receipts"], ["rna_hha", "RNA/HHA/BLS documents"]]);   // Drive folders to choose: the documents plus receipts students upload
const DOC_REQ = { live_scan: "live_scan", "283b_signed": "form_283b", physical_exam: "physical_exam", tb_test: "tb_test", valid_id: "valid_id" };   // the database ticks these on upload
const DRIVE_FN = CFG.supabaseUrl + "/functions/v1/drive/";
const DOC_MAX_BYTES = 10 * 1024 * 1024;
const DOC_TYPES = ["application/pdf", "image/jpeg", "image/png", "image/heic", "image/heif", "image/webp"];
const PLAN_NAMES = { standard: "Standard", promo_50: "Promo $50", in_person: "In-Person" };
const VIEWS = [["all", "All active"], ["owe", "Balance due"], ["hold", "On hold"], ["ready", "Ready for state exam"], ["waitlist", "Waitlist"], ["out", "Withdrawn or dropped"]];
const FIELD_LABELS = {
  first_name: "First name", last_name: "Last name", email: "Email", phone: "Phone", address: "Address", date_of_birth: "Date of birth",
  gender: "Gender", emergency_name: "Emergency contact", emergency_phone: "Emergency phone", student_code: "Student ID",
  referral_source: "How they heard", guardian_name: "Guardian name", guardian_relationship: "Guardian relationship", guardian_phone: "Guardian phone", guardian_email: "Guardian email",
  program: "Program", pay_plan: "Pay plan", cohort_id: "Start date", clinical_cohort_id: "Clinicals with class", clinical_later: "Clinicals not chosen yet", schedule: "Schedule", site_id: "Clinical site", end_date: "End date",
  waitlist: "Waitlist", withdrawn: "Withdrawn", dropped: "Dropped", waiver_minor: "Minor waiver", covid_vaccine: "Covid vaccination", orientation: "Attended orientation",
  oasys_status: "OASYS", english_score: "English assessment", notes: "Notes", notes_by: "Notes by", portal_invite: "Portal invite", evaluation: "Evaluation"
};
[...REQS, ...ATT, ...EXAMS].forEach(([k, l]) => FIELD_LABELS[k] = l);
// Leads: three follow-up emails. Each is due this many days after the previous step (sign-up for the first).
const FOLLOWUPS = [["followup_1_at", "Follow-up 1", 1], ["followup_2_at", "Follow-up 2", 3], ["followup_3_at", "Follow-up 3", 7]];
FOLLOWUPS.forEach(([k, l]) => FIELD_LABELS[k] = l + " email");
/* Staff access. Areas are 0 none, 1 view, 2 edit; admins have everything. The database enforces the same rules
   (private.perm), so these checks only decide what to show. */
const AREAS = [
  ["cna", "CNA students", "Roster, profiles, requirements, documents, start dates"],
  ["training", "Attendance & exams", "Theory and clinical attendance, quizzes, final exam, skills checklist"],
  ["payments", "Payments", "Record and remove payments"],
  ["programs", "RNA, HHA, BLS, CEU", "Sign-ups for the other programs"],
  ["leads", "Leads & follow-ups", "Unpaid students and follow-up emails"],
  ["overview", "Business Overview", "Money collected and enrollment charts on the Dashboard"],
  ["logs", "Logs", "The full change history"],
  ["schedule", "Schedule", "Calendar of classes, clinicals and events"],
  ["templates", "Email templates", "Compose emails, edit templates, turn automatic emails on or off"],
  ["inbox", "School inbox", "Read the shared school mailbox in Inbox; edit also sends, archives and keeps drafts"],
  ["staff", "Staff & permissions", "This page: add staff and change their access"]
];
const ROLES = [["admin", "Admin"], ["office", "Office staff"], ["instructor", "Instructor"], ["viewer", "View only"]];
const ROLE_PRESETS = {
  office: { cna: 2, training: 2, payments: 2, programs: 2, leads: 2, overview: 0, logs: 1, templates: 2, inbox: 2, schedule: 2, staff: 0, delete: false, export: true, verify_payments: true },
  instructor: { cna: 1, training: 2, payments: 0, programs: 1, leads: 0, overview: 0, logs: 0, templates: 0, inbox: 0, schedule: 1, staff: 0, delete: false, export: false },
  viewer: { cna: 1, training: 1, payments: 1, programs: 1, leads: 1, overview: 1, logs: 1, templates: 1, inbox: 1, schedule: 1, staff: 0, delete: false, export: false }
};
const TRAINING_KEYS = ["theory_attendance", "clinical_attendance", "quizzes", "final_exam", "skills_checklist", "evaluation"];
function isAdmin() { return !!(S.me && S.me.role === "admin"); }
function can(area, level = 1) { if (!S.me) return false; if (isAdmin()) return true; return num((S.me.permissions || {})[area]) >= level; }
function canFlag(f) { return isAdmin() || !!(S.me && (S.me.permissions || {})[f]); }
function pageAllowed(p) {
  if (p === "home") return can("cna") || can("training") || can("leads") || can("overview");
  if (p === "schedule") return can("schedule");
  if (p === "students") return can("cna") || can("training");
  if (p === "other") return can("programs");
  if (p === "leads") return can("leads");
  if (p === "overview") return false;   // merged into the Dashboard
  if (p === "log") return can("logs");
  if (p === "staff") return can("staff");
  if (p === "templates") return can("templates");
  if (p === "export") return canFlag("export");
  if (p === "classes") return can("cna") || can("training") || can("programs");
  if (p === "portal") return can("cna");
  if (p === "comms") return can("cna") || can("leads") || can("training");
  if (p === "billing") return can("payments") || can("overview");
  if (p === "attendance") return can("training");
  if (p === "lms") return can("training") || can("cna");
  if (p === "workspace") return can("training");
  if (p === "materials") return can("training");
  if (p === "grades") return can("training");
  if (p === "members") return can("training");
  if (p === "library" || p === "classrooms" || p === "classroom" || p === "lprogram") return isAdmin();   // LMS v2: admins only until it is released
  if (p === "chat") return !!S.me;   // every staff member can message
  if (p === "inbox") return !!S.me;  // the school mailbox needs the inbox permission; anyone can read their own work email
  if (p === "drive") return isAdmin();
  return false;
}
function viewOnly(what) { toast(`You can view ${what} but not change it. Ask an admin for edit access.`); }
const LEAD_VIEWS = [["all", "All leads"], ["due", "Follow-up due"], ["new", "Not contacted"], ["done", "All 3 sent"]];

const TODAY = new Date(); TODAY.setHours(0, 0, 0, 0);
const ISO_TODAY = iso(TODAY);
const CHECK = '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3.5 8.5l3 3 6-7"/></svg>';

/* ---------------- State ---------------- */
const S = {
  me: null, loaded: false, page: "home", program: "hybrid",
  students: [], payments: [], payAll: [], files: [], cohorts: [], sites: [], cohortSites: [], settings: {}, log: [],
  q: "", cohort: "", sched: "", loc: "", view: "all", logProg: "", logLimit: 300,
  localTouch: {}, seenLogId: 0, drive: null, other: "rna", status: "paid", lview: "all", lprog: "", lcohort: "",
  sel: new Set(), selCtx: ""   // ticked students on the current list (student ids, or "r"+id for RNA/HHA/BLS/CEU sign-ups)
};

/* ---------------- Ticked students: copy their emails ---------------- */
function pick(key) { return `<input type="checkbox" class="pick" data-pick="${esc(key)}"${S.sel.has(key) ? " checked" : ""} aria-label="Select">`; }
function pickAll() { return `<input type="checkbox" class="pick pick-all" data-pickall="1" aria-label="Select everyone in this list">`; }
function selKeys() {   // everyone in the current list, with its filters and search
  if (S.page === "students") return filtered().map(s => s.id);
  if (S.page === "leads") return leadsFiltered().map(s => s.id);
  if (S.page === "other") return oFiltered().map(r => "r" + r.id);
  return [];
}
function selPeople() {
  return [...S.sel].map(k => {
    if (k[0] === "r") { const cfg = oCfg(), r = (OT.rows[cfg.table] || []).find(x => "r" + x.id === k); return r ? { key: k, name: recName(cfg, r), email: String(r.data[cfg.email] || r.email || "").trim() } : null; }
    const s = S.students.find(x => x.id === k); return s ? { name: s.first_name + " " + s.last_name, email: String(s.email || "").trim() } : null;
  }).filter(Boolean);
}
function updateSelBar() {
  const bar = $("selbar"), keys = selKeys(), keySet = new Set(keys);
  [...S.sel].forEach(k => { if (!keySet.has(k)) S.sel.delete(k); });   // drop people filtered out of view
  document.querySelectorAll(".pick-all").forEach(a => { const n = keys.filter(k => S.sel.has(k)).length; a.checked = !!n && n === keys.length; a.indeterminate = n > 0 && n < keys.length; });
  if (!S.sel.size) { bar.hidden = true; return; }
  const ppl = selPeople(), emails = [...new Set(ppl.map(p => p.email.toLowerCase()).filter(e => /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(e)))];
  bar.hidden = false;
  bar.innerHTML = `<span><b class="num">${S.sel.size}</b> selected · ${emails.length} ${emails.length === 1 ? "email" : "emails"}${ppl.length - emails.length > 0 ? ` <small>(${ppl.length - emails.length} without a valid email)</small>` : ""}</span>
    <button class="primary" type="button" id="sel-copy"${emails.length ? "" : " disabled"}>Copy emails</button>
    ${can("templates") || can("leads", 2) ? `<button class="ghost" type="button" id="sel-mail"${emails.length ? "" : " disabled"}>Compose email</button>` : ""}
    ${canFlag("export") ? `<button class="ghost" type="button" id="sel-export">Export CSV</button>` : ""}
    <button class="ghost" type="button" id="sel-all">Select all ${keys.length}</button>
    <button class="ghost" type="button" id="sel-clear">Clear</button>`;
  $("sel-copy").onclick = async () => {
    const text = emails.join(", ");
    try { await navigator.clipboard.writeText(text); toast(`Copied ${emails.length} ${emails.length === 1 ? "email" : "emails"}. Paste them into the To or Bcc field.`); }
    catch (e) { const ta = document.createElement("textarea"); ta.value = text; document.body.appendChild(ta); ta.select(); try { document.execCommand("copy"); toast(`Copied ${emails.length} emails`); } catch (er) { toast("Couldn't copy. Try again."); } ta.remove(); }
  };
  if ($("sel-mail")) $("sel-mail").onclick = () => {
    const people = [...S.sel].map(k => { if (k[0] === "r") { const p = selPeople().find(x => x.key === k); return p || null; } const s = S.students.find(x => x.id === k); return s ? { email: s.email, student: s } : null; }).filter(Boolean);
    composeTo(people.length ? people : ppl);
  };
  if ($("sel-export")) $("sel-export").onclick = () => {
    const label = S.page === "other" ? OTHER[S.other].label : S.page === "leads" ? "Leads" : lab(PROGRAMS, S.program);
    S.exportSet = { kind: S.page === "other" ? "records" : "students", cfgKey: S.page === "other" ? S.other : null, keys: [...S.sel], label };
    closeDrawer(); S.page = "export"; render(); routeAnim();
  };
  $("sel-all").hidden = S.sel.size >= keys.length;
  $("sel-all").onclick = () => { keys.forEach(k => S.sel.add(k)); syncPicks(); };
  $("sel-clear").onclick = () => { S.sel.clear(); syncPicks(); };
}
function syncPicks() { document.querySelectorAll("[data-pick]").forEach(c => c.checked = S.sel.has(c.dataset.pick)); updateSelBar(); }
document.addEventListener("change", e => {
  const c = e.target;
  if (c.dataset && c.dataset.pick) { if (c.checked) S.sel.add(c.dataset.pick); else S.sel.delete(c.dataset.pick); updateSelBar(); }
  else if (c.dataset && c.dataset.pickall) { const keys = selKeys(); if (c.checked) keys.forEach(k => S.sel.add(k)); else keys.forEach(k => S.sel.delete(k)); syncPicks(); }
});
try { const p = localStorage.getItem("calace.program") || ""; if (PROGRAMS.some(x => x[0] === p)) { S.program = p; S.page = "students"; } else if (p === "overview") S.page = "home"; else if (["home", "schedule", "leads", "staff", "templates", "export", "classes", "portal", "comms", "billing", "attendance", "lms", "workspace", "materials", "grades", "members", "chat", "inbox", "library", "classrooms", "classroom", "lprogram"].includes(p)) S.page = p; else if (/^o:(rna|hha|bls|ceu)$/.test(p)) { S.page = "other"; S.other = p.slice(2); }
  if (localStorage.getItem("calace.ovView") === "site") S.ovView = "site"; } catch (e) {}

/* ---------------- Helpers ---------------- */
const $ = id => document.getElementById(id);
// Line icons for the sidebar (24px grid, drawn with currentColor).
const ICONS = {
  camera: '<path d="M4 8h3l2-3h6l2 3h3a1 1 0 0 1 1 1v10a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V9a1 1 0 0 1 1-1z"/><circle cx="12" cy="13.5" r="3.5"/>',
  upload: '<path d="M12 16V4m-5 5 5-5 5 5M5 20h14"/>',
  play: '<circle cx="12" cy="12" r="9"/><path d="m10 8.5 5 3.5-5 3.5z"/>',
  home: '<path d="M3.5 10.5 12 3.5l8.5 7V20a1 1 0 0 1-1 1H15v-6H9v6H4.5a1 1 0 0 1-1-1z"/>',
  laptop: '<rect x="4" y="5" width="16" height="11" rx="1.5"/><path d="M2 19.5h20"/>',
  users: '<circle cx="9" cy="8" r="3.2"/><path d="M3 20c0-3.3 2.7-6 6-6s6 2.7 6 6"/><path d="M16 4.8a3.2 3.2 0 0 1 0 6.2M21 20c0-2.7-1.6-5-4-5.7"/>',
  book: '<path d="M5 4h11a3 3 0 0 1 3 3v13H8a3 3 0 0 1-3-3z"/><path d="M5 17a3 3 0 0 1 3-3h11"/>',
  house: '<path d="M4 11 12 4l8 7v9H4z"/><path d="M12 17.5s-3-1.8-3-4a1.7 1.7 0 0 1 3-1 1.7 1.7 0 0 1 3 1c0 2.2-3 4-3 4z"/>',
  heart: '<path d="M12 20s-7.5-4.6-7.5-10.2A4 4 0 0 1 12 7.3a4 4 0 0 1 7.5 2.5C19.5 15.4 12 20 12 20z"/>',
  award: '<circle cx="12" cy="9" r="5"/><path d="m8.6 13.4-1.6 7.1 5-2.6 5 2.6-1.6-7.1"/>',
  chart: '<path d="M5 20v-8M11 20V5M17 20v-5M3 20.5h18"/>',
  target: '<circle cx="12" cy="12" r="8.5"/><circle cx="12" cy="12" r="4.5"/><circle cx="12" cy="12" r=".9"/>',
  activity: '<path d="M3 12h4l3-7 4 14 3-7h4"/>',
  shield: '<path d="M12 3 5 6v6c0 4.5 3 7.5 7 9 4-1.5 7-4.5 7-9V6z"/><path d="m9 12 2 2 4-4"/>',
  folder: '<path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/>',
  mail: '<rect x="3" y="5" width="18" height="14" rx="2.5"/><path d="m4 7.5 8 6 8-6"/>',
  download: '<path d="M12 4v11M7 10l5 5 5-5M5 20h14"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  calendar: '<rect x="3.5" y="5" width="17" height="15.5" rx="2.5"/><path d="M3.5 10h17M8 3v4M16 3v4"/>',
  arrow: '<path d="M5 12h14M13 6l6 6-6 6"/>',
  link: '<path d="M10 14a4 4 0 0 0 5.66 0l3-3a4 4 0 0 0-5.66-5.66l-1 1"/><path d="M14 10a4 4 0 0 0-5.66 0l-3 3a4 4 0 0 0 5.66 5.66l1-1"/>',
  sliders: '<path d="M4 6h10M18 6h2M4 12h4M12 12h8M4 18h12M20 18h0"/><circle cx="16" cy="6" r="2"/><circle cx="10" cy="12" r="2"/><circle cx="18" cy="18" r="2"/>',
  file: '<path d="M7 3h7l5 5v12a1 1 0 0 1-1 1H7a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1z"/><path d="M14 3v5h5M9 13h6M9 17h6"/>',
  chat: '<path d="M21 12a8 8 0 0 1-11.6 7.1L4 20l1-4.6A8 8 0 1 1 21 12z"/>',
  phone: '<path d="M5 4h4l2 5-2.5 1.5a11 11 0 0 0 5 5L15 13l5 2v4a2 2 0 0 1-2 2A16 16 0 0 1 3 6a2 2 0 0 1 2-2"/>',
  phoneIn: '<path d="M5 4h4l2 5-2.5 1.5a11 11 0 0 0 5 5L15 13l5 2v4a2 2 0 0 1-2 2A16 16 0 0 1 3 6a2 2 0 0 1 2-2"/><path d="M15 3v6h6M21 3l-6 6"/>',
  phoneOut: '<path d="M5 4h4l2 5-2.5 1.5a11 11 0 0 0 5 5L15 13l5 2v4a2 2 0 0 1-2 2A16 16 0 0 1 3 6a2 2 0 0 1 2-2"/><path d="M15 3h6v6M21 3l-6 6"/>',
  phoneX: '<path d="M5 4h4l2 5-2.5 1.5a11 11 0 0 0 5 5L15 13l5 2v4a2 2 0 0 1-2 2A16 16 0 0 1 3 6a2 2 0 0 1 2-2"/><path d="m15 3 6 6M21 3l-6 6"/>',
  voicemail: '<circle cx="6.5" cy="12" r="3.5"/><circle cx="17.5" cy="12" r="3.5"/><path d="M6.5 15.5h11"/>',
  send: '<path d="m22 2-7 20-4-9-9-4z"/><path d="M22 2 11 13"/>',
  inbox: '<path d="M22 12h-6l-2 3h-4l-2-3H2"/><path d="M5.5 5h13L22 12v6a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2v-6z"/>',
  search: '<circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/>',
  sparkle: '<path d="M12 3l1.8 5.2L19 10l-5.2 1.8L12 17l-1.8-5.2L5 10l5.2-1.8z"/>',
  people: '<circle cx="9" cy="9" r="3"/><path d="M4 18c.6-2.6 2.6-4 5-4s4.4 1.4 5 4"/><circle cx="16.5" cy="9.5" r="2.4"/><path d="M15.5 14.2c2.2.1 3.9 1.5 4.5 3.8"/>',
  card: '<rect x="2.5" y="5" width="19" height="14" rx="2.5"/><path d="M2.5 10h19M6.5 15h4"/>',
  attend: '<path d="M9 4h6M9 2.5h6a1 1 0 0 1 1 1V5H8V3.5a1 1 0 0 1 1-1z"/><path d="M8 4H6a1 1 0 0 0-1 1v15a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1V5a1 1 0 0 0-1-1h-2"/><path d="m9 13 2 2 4-4"/>'
};
function icon(n, cls) { return `<svg class="${cls || "ic"}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICONS[n] || ""}</svg>`; }
function initials(name) { const p = String(name || "").replace(/[^\p{L}\s'-]/gu, " ").trim().split(/\s+/); return ((p[0] || "?")[0] + (p.length > 1 ? p[p.length - 1][0] : "")).toUpperCase(); }
const AV_COLORS = ["#E2F4F1", "#E2E9F3", "#DDE5FB", "#E8E4F6", "#DCEEF5", "#E6ECF5", "#F1E6EC"];
function avColor(key) { let h = 0; for (const ch of String(key || "")) h = (h * 31 + ch.charCodeAt(0)) >>> 0; return AV_COLORS[h % AV_COLORS.length]; }
function avatar(name, key) { return `<span class="av" style="--av:${avColor(key || name)}" aria-hidden="true">${esc(initials(name))}</span>`; }
function iso(d) { return d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0") + "-" + String(d.getDate()).padStart(2, "0"); }
function esc(v) { return String(v == null ? "" : v).replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c])); }
// Gmail snippets arrive HTML-encoded ("yesterday&#39;s"): decode as plain text (a textarea never runs markup), then esc() again.
function unent(v) { const t = document.createElement("textarea"); t.innerHTML = String(v == null ? "" : v); return t.value; }
function num(v) { const n = parseFloat(v); return isFinite(n) ? n : 0; }
function money(n) { return "$" + Math.round(num(n)).toLocaleString("en-US"); }
function lab(arr, k) { return (arr.find(x => x[0] === k) || [k, k])[1]; }
function fmtDate(s, withYear = true) { if (!s) return "—"; const d = new Date(s + "T00:00:00"); if (isNaN(d)) return s; return d.toLocaleDateString("en-US", withYear ? { month: "short", day: "numeric", year: "numeric" } : { month: "short", day: "numeric" }); }
function shortDate(s) { if (!s) return ""; const p = s.split("-"); return p.length === 3 ? (+p[1]) + "/" + (+p[2]) : s; }
function fmtTime(s) { return new Date(s).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" }); }
function dayLabel(s) { const d = new Date(s); d.setHours(0, 0, 0, 0); const diff = Math.round((TODAY - d) / 864e5); if (diff === 0) return "Today"; if (diff === 1) return "Yesterday"; return d.toLocaleDateString("en-US", { weekday: "long", month: "short", day: "numeric", year: d.getFullYear() === TODAY.getFullYear() ? undefined : "numeric" }); }
function daysUntil(s) { if (!s) return Infinity; return Math.round((new Date(s + "T00:00:00") - TODAY) / 864e5); }
function methodName(m) { return (METHODS.find(x => x[0] === m) || [0, ""])[1]; }
function methodCode(m) { return (METHODS.find(x => x[0] === m) || [0, 0, ""])[2]; }
function fullName(s) { return (s.last_name || "") + ", " + (s.first_name || ""); }
function cohortOf(s) { return S.cohorts.find(c => c.id === s.cohort_id) || null; }
function siteOf(s) { return S.sites.find(x => x.id === s.site_id) || null; }
function isSac(s) { const x = siteOf(s); return !!x && /american river/i.test(x.name + " " + x.short_name); }   // Covid vaccination applies to American River Center only (not Cedarwood)
function reqsFor(s) { return isSac(s) ? GRID_REQS : REQS; }
function reqCell(s, k, l, cls) { return k === "covid_vaccine" && !isSac(s) ? `<button class="tk na" type="button" disabled aria-label="Covid vaccination: American River Center only" title="Covid vaccination: American River Center only">–</button>` : toggleCell(k, l, s[k], cls); }
function startOf(s) { const c = cohortOf(s); return c ? c.start_date : ""; }
function endOf(s) { if (s.end_date) return s.end_date; const c = cohortOf(s); return c ? (s.schedule === "weekend" && c.weekend_end ? c.weekend_end : c.weekday_end) || "" : ""; }
function ageAt(dob, on) { if (!dob) return null; const b = new Date(dob + "T00:00:00"), d = new Date((on || ISO_TODAY) + "T00:00:00"); let a = d.getFullYear() - b.getFullYear(); if (d < new Date(d.getFullYear(), b.getMonth(), b.getDate())) a--; return a; }
function isMinor(s) { const a = ageAt(s.date_of_birth, startOf(s) || ISO_TODAY); return a != null && a < 18; }
function setConn(text, state) { const c = $("conn"); c.innerHTML = `<i class="dot ${state}" aria-hidden="true"></i>`; c.append(text); }
function shake(el) { if (!el) return; el.classList.remove("shake"); void el.offsetWidth; el.classList.add("shake"); setTimeout(() => el.classList.remove("shake"), 450); }
let enterTimer = null;
function routeAnim() {
  const w = $("wrap"); w.classList.remove("route"); void w.offsetWidth; w.classList.add("route"); setTimeout(() => w.classList.remove("route"), 320);
  if (!motionOn()) return;
  // "enter" lets the chart lines, ring and progress bars draw in (CSS); it's only on while a page opens, so live updates don't replay it.
  w.classList.remove("enter"); void w.offsetWidth; w.classList.add("enter"); clearTimeout(enterTimer); enterTimer = setTimeout(() => w.classList.remove("enter"), 1100);
  staggerIn(w);
  document.querySelectorAll("#ledger b.num, #wrap .ring-pct, #wrap .hc b.num, #wrap .ring-key b.num, #wrap .ov-v").forEach(countUp);
}
// Cards and rows come in one after another (the first 14 in each list; longer lists show the rest at once).
const STAGGER_SEL = "tbody > tr, .mlist > *, .lms-card, .sd, .rp, .rs, .ra, .hc, .ov-tile, .cc-row";
function staggerIn(w) {
  const seen = new Map();
  w.querySelectorAll(STAGGER_SEL).forEach(el => {
    const i = seen.get(el.parentNode) || 0; seen.set(el.parentNode, i + 1);
    if (i >= 14) return;
    el.style.setProperty("--stg-i", i); el.classList.remove("stg-in"); el.classList.add("stg-in");
    el.addEventListener("animationend", () => { el.classList.remove("stg-in"); el.style.removeProperty("--stg-i"); }, { once: true });
  });
}
// Numbers count up from 0 to their value ("$1,250", "88%", "12"), then show the exact original text.
function countUp(el) {
  const text = el.textContent, m = text.match(/^(\D*?)(\d[\d,]*(?:\.\d+)?)([\s\S]*)$/); if (!m) return;
  const target = parseFloat(m[2].replace(/,/g, "")); if (!(target > 1)) return;
  const dec = (m[2].split(".")[1] || "").length, commas = m[2].includes(",");
  const fmt = v => commas ? v.toLocaleString("en-US", { minimumFractionDigits: dec, maximumFractionDigits: dec }) : v.toFixed(dec);
  const t0 = performance.now(), dur = 650;
  const step = now => {
    if (!el.isConnected || el.textContent === text && now > t0 + dur) return;
    const p = Math.min(1, (now - t0) / dur), e = 1 - Math.pow(1 - p, 3);
    el.textContent = p < 1 ? m[1] + fmt(dec ? target * e : Math.round(target * e)) + m[3] : text;
    if (p < 1) requestAnimationFrame(step);
  };
  el.textContent = m[1] + fmt(0) + m[3]; requestAnimationFrame(step);
}
// The highlighted tab slides to the one you picked instead of jumping (any .tabs / .seg style button group).
const PILL_SEL = ".tabs, .seg, .seg-mini, .cc-tabs, .bill-views", PILLS = new Map();
function slidePills() {
  document.querySelectorAll(PILL_SEL).forEach(g => {
    const btns = [...g.children].filter(b => b.tagName === "BUTTON"), on = btns.find(b => b.getAttribute("aria-pressed") === "true" || b.getAttribute("aria-selected") === "true");
    const key = (g.id || g.getAttribute("aria-label") || g.className) + "|" + btns.length;
    if (!on) { PILLS.delete(key); return; }
    const r = { x: on.offsetLeft, y: on.offsetTop, w: on.offsetWidth, h: on.offsetHeight, b: on }, prev = PILLS.get(key); PILLS.set(key, r);
    if (!prev || prev.b === on || !motionOn() || !prev.w || !r.w || (prev.x === r.x && prev.y === r.y && prev.w === r.w)) return;
    const ghost = document.createElement("span"); ghost.className = "seg-ghost"; ghost.setAttribute("aria-hidden", "true");
    ghost.style.cssText = `left:${r.x}px;top:${r.y}px;width:${r.w}px;height:${r.h}px`;
    g.appendChild(ghost); on.classList.add("seg-hide");
    const a = ghost.animate([{ transform: `translate(${prev.x - r.x}px,${prev.y - r.y}px)`, width: prev.w + "px" }, { transform: "none", width: r.w + "px" }], { duration: 280, easing: "cubic-bezier(.23,1,.32,1)" });
    const done = () => { ghost.remove(); on.style.transition = "none"; on.classList.remove("seg-hide"); void on.offsetWidth; on.style.transition = ""; }; a.onfinish = done; a.oncancel = done;
  });
}
{ let q = false; new MutationObserver(() => { if (q) return; q = true; requestAnimationFrame(() => { q = false; slidePills(); }); }).observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ["aria-pressed", "aria-selected"] }); }
function errText(e) {
  const m = (e && (e.message || e.error_description)) || "";
  if (/row-level security|permission/i.test(m)) return "You don't have permission to change this. Ask an admin to add you to the staff list.";
  if (/duplicate key.*email/i.test(m)) return "Another student already uses this email.";
  if (/duplicate key.*student_code/i.test(m)) return "Another student already has this Student ID.";
  if (/Failed to fetch|NetworkError/i.test(m)) return "Couldn't reach the database. Check your connection and try again.";
  return m || "Something went wrong. Try again.";
}

/* ---------------- Motion switch and intro ---------------- */
const SYS_REDUCED = !!(window.matchMedia && matchMedia("(prefers-reduced-motion: reduce)").matches);
let motionPref = null; try { motionPref = localStorage.getItem("calace.motion"); } catch (e) {}
function motionOn() { return motionPref ? motionPref === "on" : !SYS_REDUCED; }
function applyMotion() {
  document.documentElement.dataset.motion = motionOn() ? "on" : "off";
  const b = $("motion-toggle");
  b.setAttribute("aria-pressed", motionOn());
  b.textContent = motionOn() ? "Animations: on" : "Animations: off" + (!motionPref && SYS_REDUCED ? " (your computer reduces motion)" : "");
}
function playIntro() {
  if (!motionOn() || document.querySelector(".intro")) return;
  const el = document.createElement("div"); el.className = "intro"; el.setAttribute("aria-hidden", "true");
  el.innerHTML = `<div class="intro__box"><svg class="intro__ring" viewBox="0 0 120 120"><circle cx="60" cy="60" r="54"/></svg>
    <div class="intro__mark sm-mark"><img src="assets/brand/strmera-icon.svg" alt=""></div>
    <div class="intro__word sm-name">strm<span>era.</span></div><div class="intro__tag">CAL ACE Nursing Academy</div></div>`;
  document.body.appendChild(el);
  const leave = () => { if (el.classList.contains("leaving")) return; el.classList.add("leaving"); setTimeout(() => el.remove(), 480); };
  el.addEventListener("click", leave); setTimeout(leave, 1300);
}
applyMotion();
$("motion-toggle").addEventListener("click", () => {
  motionPref = motionOn() ? "off" : "on"; try { localStorage.setItem("calace.motion", motionPref); } catch (e) {}
  applyMotion(); if (motionOn()) playIntro();
});

/* ---------------- Money and standing ---------------- */
function plan(s) { return (S.settings.pay_plans || {})[s.pay_plan] || {}; }
function stageName(k) { return k === "charges" ? "Additional charges" : lab(STAGES, k); }
function paidFor(s, stage) { return S.payments.filter(p => p.student_id === s.id && p.stage === stage).reduce((t, p) => t + num(p.amount), 0); }
function lastPay(s, stage) { const r = S.payments.filter(p => p.student_id === s.id && p.stage === stage); return r[r.length - 1] || null; }
// A student's own charges (fees, add-ons), discounts and credits (Billing part 4). Tuition and the plan never change.
function adjOf(s) {
  const list = (S.adjust || []).filter(a => a.student_id === s.id && a.status === "active");
  const sum = k => list.filter(a => a.kind === k).reduce((t, a) => t + num(a.amount), 0);
  return { list, charges: sum("charge"), discounts: sum("discount"), credits: sum("credit") };
}
const r2 = n => Math.round(n * 100) / 100;
function moneyOf(s) {
  const pl = plan(s), ad = adjOf(s), tuition = STAGES.reduce((t, [k]) => t + num(pl[k]), 0);
  const paid = S.payments.filter(p => p.student_id === s.id).reduce((t, p) => t + num(p.amount), 0);
  const reductions = ad.discounts + ad.credits, due = r2(tuition + ad.charges - reductions);
  return { due, tuition, charges: ad.charges, reductions, paid, balance: Math.max(0, r2(due - paid)), credit: Math.max(0, r2(paid - due)) };
}
function assess(s) {
  const m = moneyOf(s);
  const missing = CLINICAL_REQS.filter(k => !s[k]).map(k => (REQS.find(r => r[0] === k) || [0, 0, k])[2]);
  if (!s.orientation) missing.push("Orientation");
  if (isMinor(s) && !s.waiver_minor) missing.push("Minor waiver");
  if (isSac(s) && !s.covid_vaccine) missing.push("Covid vaccination");
  const trainingDone = s.theory_attendance && s.clinical_attendance && s.quizzes && s.final_exam && s.skills_checklist;
  const oasysDone = ["Submitted", "Approved"].includes(s.oasys_status);
  const examHolds = [];
  if (!oasysDone) examHolds.push("OASYS");
  if (m.balance > 0) examHolds.push(money(m.balance) + " balance");
  let tone, text, why = "";
  if (s.withdrawn) { tone = "off"; text = "Withdrawn"; }
  else if (s.dropped) { tone = "off"; text = "Dropped"; }
  else if (missing.length) { tone = "hold"; text = "Hold for clinicals"; why = "Missing " + missing.join(", "); }
  else if (trainingDone && !examHolds.length) { tone = "ok"; text = "Ready for state exam"; }
  else if (trainingDone) { tone = "due"; text = "Exam hold"; why = examHolds.join(", "); }
  else { tone = "go"; text = "Cleared for clinicals"; why = m.balance > 0 ? money(m.balance) + " still due" : "Paid in full"; }
  return { m, tone, text, why, ready: tone === "ok", out: s.withdrawn || s.dropped };
}

/* ---------------- Loading and live updates ---------------- */
// Every row of a table. Supabase returns at most 1,000 rows per request, so read it in pages of 1,000.
// (Payments and student files passed 1,000 rows; one request would silently drop the newest ones.)
async function allRows(table, order = "id") {
  let all = [];
  for (let from = 0; ; from += 1000) {
    const { data, error } = await sb.from(table).select("*").order(order).order("id").range(from, from + 999);
    if (error) return { data: null, error };
    all = all.concat(data || []); if (!data || data.length < 1000) return { data: all, error: null };
  }
}
// The same for a filtered query: build() makes a fresh query each time (it must have an order), read in pages of 1,000.
async function pagedRows(build) {
  let all = [];
  for (let from = 0; ; from += 1000) {
    const { data, error } = await build().range(from, from + 999);
    if (error) return { data: all, error };
    all = all.concat(data || []); if (!data || data.length < 1000) return { data: all, error: null };
  }
}
async function loadAll() {
  const res = await Promise.all([
    allRows("students"),
    allRows("payments"),
    sb.from("cohorts").select("*").order("start_date"),
    sb.from("sites").select("*").order("sort_order"),
    sb.from("cohort_sites").select("*"),
    sb.from("settings").select("*"),
    sb.from("activity_log").select("*").order("at", { ascending: false }).order("id", { ascending: false }).limit(1000),
    allRows("student_files"),
    sb.from("email_templates").select("*").order("id"),
    allRows("schedule_events", "day"),
    sb.from("classrooms").select("*"),
    sb.from("program_classes").select("*").order("day"),
    sb.from("calendar_changes").select("*").eq("status", "pending").order("id")
  ]);
  const bad = res.find(r => r.error); if (bad) throw bad.error;
  [S.students, S.payAll, S.cohorts, S.sites, S.cohortSites] = res.slice(0, 5).map(r => r.data); syncPays();
  S.settings = Object.fromEntries(res[5].data.map(r => [r.key, r.value]));
  S.log = res[6].data;
  S.files = res[7].data;
  S.templates = res[8].data;
  S.events = res[9].data;
  S.classrooms = res[10].data;
  S.progClasses = res[11].data;
  S.calChanges = res[12].data;
  let seen = null; try { seen = localStorage.getItem("calace.seenLog"); } catch (e) {}
  S.seenLogId = seen ? +seen : maxLogId();   // first visit: nothing counts as new
  S.loaded = true;
}
function byNewest(a, b) { return String(b.at).localeCompare(String(a.at)) || b.id - a.id; }
function maxLogId() { return S.log.reduce((m, x) => Math.max(m, x.id), 0); }
function upsertLocal(arr, row) { const i = arr.findIndex(x => x.id === row.id); if (i >= 0) arr[i] = row; else arr.push(row); }
function removeLocal(arr, id) { const i = arr.findIndex(x => x.id === id); if (i >= 0) arr.splice(i, 1); }
function subscribe() {
  sb.channel("tracker")
    .on("postgres_changes", { event: "*", schema: "public", table: "students" }, p => {
      if (p.eventType === "DELETE") removeLocal(S.students, p.old.id); else upsertLocal(S.students, p.new);
      render(); if (draftId === (p.new && p.new.id)) { renderHistory(); refresh283b(); }
    })
    .on("postgres_changes", { event: "*", schema: "public", table: "payments" }, p => {
      if (p.eventType === "DELETE") removeLocal(S.payAll, p.old.id); else upsertLocal(S.payAll, p.new); syncPays(); if (S.page === "billing" && !$("layer").innerHTML) renderBilling();
      render(); refreshLedger(); refresh283b();
    })
    .on("postgres_changes", { event: "*", schema: "public", table: "billing_adjustments" }, p => benefitChange("adjust", p))
    .on("postgres_changes", { event: "*", schema: "public", table: "student_promotions" }, p => benefitChange("stuPromos", p))
    .on("postgres_changes", { event: "*", schema: "public", table: "referrals" }, p => benefitChange("referrals", p))
    .on("postgres_changes", { event: "*", schema: "public", table: "refunds" }, p => benefitChange("refunds", p))
    .on("postgres_changes", { event: "*", schema: "public", table: "unmatched_transactions" }, p => benefitChange("unmatched", p))
    .on("postgres_changes", { event: "*", schema: "public", table: "attendance" }, p => { const r = p.new && p.new.id ? p.new : null; if (S.page === "attendance" && r && r.cohort_id === ATTN.cohort && r.track === ATTN.track && !$("layer").innerHTML && !document.querySelector(".att-pop")) { upsertLocal(ATTN.recs, r); renderAttendance(); } })
    .on("postgres_changes", { event: "*", schema: "public", table: "quiz_attempts" }, () => { if (S.page === "grades" && !$("layer").innerHTML) { clearTimeout(GR.t); GR.t = setTimeout(() => grLoad(true).then(() => renderGrades()), 800); } })
    .on("postgres_changes", { event: "*", schema: "public", table: "billing_documents" }, p => { if (p.eventType === "DELETE") removeLocal(S.docs, p.old.id); else upsertLocal(S.docs, p.new); if (S.page === "billing" && !$("layer").innerHTML) renderBilling(); refreshBillTab(); })
    .on("postgres_changes", { event: "*", schema: "public", table: "student_files" }, p => {
      if (p.eventType === "DELETE") removeLocal(S.files, p.old.id); else upsertLocal(S.files, p.new);
      refreshDocs();
    })
    .on("postgres_changes", { event: "*", schema: "public", table: "schedule_events" }, p => {
      S.events = S.events || [];
      if (p.eventType === "DELETE") removeLocal(S.events, p.old.id); else upsertLocal(S.events, p.new);
      renderRail(); if (S.page === "schedule" && !$("layer").innerHTML) renderSchedule();
    })
    .on("postgres_changes", { event: "*", schema: "public", table: "email_templates" }, p => {
      S.templates = S.templates || [];
      if (p.eventType === "DELETE") removeLocal(S.templates, p.old.id); else upsertLocal(S.templates, p.new);
      if (S.page === "templates" && !$("layer").innerHTML) renderTemplates();
    })
    .on("postgres_changes", { event: "*", schema: "public", table: "staff" }, p => {
      const row = p.new && p.new.email ? p.new : null;
      if (row && S.me && row.email === S.me.email) { Object.assign(S.me, row); render(); }   // my access changed
      if (S.page === "staff") loadStaff();
    })
    .on("postgres_changes", { event: "*", schema: "public", table: "rna_hha_registrations" }, p => onRecordChange("rna_hha_registrations", p))
    .on("postgres_changes", { event: "*", schema: "public", table: "bls_registrations" }, p => onRecordChange("bls_registrations", p))
    .on("postgres_changes", { event: "*", schema: "public", table: "ceu_registrations" }, p => onRecordChange("ceu_registrations", p))
    .on("postgres_changes", { event: "*", schema: "public", table: "comm_events" }, p => {
      if (!S.comm) return;
      if (p.eventType === "DELETE") removeLocal(S.comm, p.old.id); else { upsertLocal(S.comm, p.new); S.comm.sort((a, b) => String(b.occurred_at).localeCompare(String(a.occurred_at))); }
      renderRail(); if (S.page === "comms" && !$("layer").innerHTML) renderComms();
      if (p.eventType === "INSERT" && p.new.direction === "incoming" && !p.new.read_at) toast(`${p.new.who || "Someone"}: ${p.new.kind === "sms" ? "new text" : p.new.kind === "email" ? "new email" : p.new.kind === "voicemail" ? "new voicemail" : p.new.status === "missed" ? "missed call" : "call"}`);
      if (drawerTab === "comms" && draftId && p.new && p.new.student_id === draftId) renderStuComms(true);
    })
    .on("postgres_changes", { event: "INSERT", schema: "public", table: "activity_log" }, p => {
      if (!S.log.some(x => x.id === p.new.id)) { S.log.unshift(p.new); S.log.sort(byNewest); }
      renderRail(); if (S.page === "log") renderLog(); renderHistory(); renderRecHistory();
    })
    .subscribe(status => {
      if (status === "SUBSCRIBED") setConn("Live: teammates' changes show up as they happen.", "live");
      else if (status === "CHANNEL_ERROR" || status === "TIMED_OUT") setConn("Live updates paused. Reload to reconnect.", "");
    });
}

/* ---------------- Filtering ---------------- */
function inProgram() { return S.students.filter(s => s.program === S.program); }
// Status dropdown. "Paid" (the default after every reload) means any payment recorded; the follow-up lists are paid students only.
// Students past their end date only appear under "Completed / past end date" (and All students).
// Unpaid students (initial sign-ups) are worked from the Leads page instead.
const STATUSES = [["paid", "Paid"], ["noassign", "No assignment"], ["incomplete", "Incomplete requirements"], ["completed", "Completed / past end date"], ["ready283b", "Ready for 283B"], ["waitlist", "Waitlist"], ["out", "Withdrawn or dropped"], ["any", "All students"]];
function pastEnd(s) { const e = endOf(s); return !!e && e < ISO_TODAY; }
function paidIds() { const t = new Map(); S.payments.forEach(p => t.set(p.student_id, (t.get(p.student_id) || 0) + num(p.amount))); return new Set([...t].filter(([, v]) => v > 0).map(([k]) => k)); }
function noAssignment(s) { return !s.cohort_id || !s.site_id || !(s.schedule === "weekday" || s.schedule === "weekend"); }
function missingReqs(s) { return reqsFor(s).filter(([k]) => k !== "skills_checklist" && !s[k]); }
function statusMatch(st, s, paid) {
  if (st === "any") return true;
  if (st === "completed") return pastEnd(s);
  if (st === "ready283b") return !s.cert_283b_released_at && ready283b(s).ready;   // finished (any end date), signed 283B not released yet
  if (st === "out") return !!(s.withdrawn || s.dropped);
  if (pastEnd(s)) return false;
  if (st === "waitlist") return !!s.waitlist;
  if (st === "initial") return !paid.has(s.id);
  if (!paid.has(s.id)) return false;
  if (st === "noassign") return noAssignment(s);
  if (st === "incomplete") return missingReqs(s).length > 0;
  return true;
}
function inStatus() { const paid = paidIds(); return inProgram().filter(s => statusMatch(S.status, s, paid)); }
function filtered() {
  const q = S.q.trim().toLowerCase();
  return inStatus().filter(s => {
    const a = assess(s);
    if (S.status === "out" ? !a.out : a.out) return false;   // withdrawn and dropped students only appear under their own option
    if (S.cohort && String(s.cohort_id) !== S.cohort) return false;
    if (S.sched && s.schedule !== S.sched) return false;
    if (S.loc && String(s.site_id) !== S.loc) return false;
    if (q) { const hay = [s.first_name, s.last_name, s.email, s.phone, s.notes, s.student_code].join(" ").toLowerCase(); if (!hay.includes(q)) return false; }
    if (S.view === "owe" && a.m.balance <= 0) return false;
    if (S.view === "hold" && a.tone !== "hold") return false;
    if (S.view === "ready" && !a.ready) return false;
    if (S.view === "waitlist" && !s.waitlist) return false;
    return true;
  }).sort((a, b) => (a.last_name || "").localeCompare(b.last_name || "") || (a.first_name || "").localeCompare(b.first_name || ""));
}

/* ---------------- Rail and header ---------------- */
function renderRail() {
  const paid = paidIds();
  const nLeads = leadList().length;
  $("leads-ct").textContent = nLeads || ""; $("nav-leads").setAttribute("aria-current", S.page === "leads");
    $("nav-home").setAttribute("aria-current", S.page === "home"); $("nav-home-li").hidden = !pageAllowed("home");
  $("nav-sched").setAttribute("aria-current", S.page === "schedule"); $("nav-sched-li").hidden = !pageAllowed("schedule");
  $("sched-ct").textContent = (S.events || []).filter(e => e.day === ISO_TODAY).length || "";
  document.querySelectorAll(".rail [data-icon]").forEach(b => { const s = b.querySelector("span"); if (s && !s.querySelector(".ic")) s.insertAdjacentHTML("afterbegin", icon(b.dataset.icon)); });
  $("nav-staff").setAttribute("aria-current", S.page === "staff");
  $("nav-classes").setAttribute("aria-current", S.page === "classes"); $("nav-classes-li").hidden = !pageAllowed("classes");
  $("nav-tpl").setAttribute("aria-current", S.page === "templates"); $("nav-export").setAttribute("aria-current", S.page === "export");
  $("nav-tpl-li").hidden = !can("templates"); $("nav-export-li").hidden = !canFlag("export"); $("tools-group").hidden = !can("templates") && !canFlag("export") && !pageAllowed("classes") && !pageAllowed("portal");
  $("export-ct").textContent = S.exportSet && S.exportSet.keys.length ? S.exportSet.keys.length : "";
  $("nav-leads-li").hidden = !can("leads"); $("nav-log-li").hidden = !can("logs"); $("nav-staff-li").hidden = !can("staff");
  const addOk = S.page === "other" ? can("programs", 2) : S.page === "leads" ? (can("cna", 2) || can("leads", 2)) : can("cna", 2);
  $("add-student").hidden = !addOk; $("export-csv").hidden = !canFlag("export");
  // What this person may change, for the stylesheet to hide edit-only controls.
  const b = document.body.dataset; b.payEdit = can("payments", 2); b.cnaEdit = can("cna", 2); b.stuSave = can("cna", 2) || can("training", 2) || can("leads", 2);
  b.canDelete = canFlag("delete"); b.progEdit = can("programs", 2); b.leadEdit = can("leads", 2);
  // One "Students" entry; the programs are a segmented control on that page.
  const nStu = S.students.filter(s => !s.withdrawn && !s.dropped && paid.has(s.id) && !pastEnd(s)).length;
  $("programs").innerHTML = pageAllowed("students") || can("programs")
    ? `<li><button type="button" data-stuhub="1" aria-current="${S.page === "students" || S.page === "other"}"><span>${icon("users")}Students</span><span class="ct">${nStu || ""}</span></button></li>` : "";
  $("add-student").textContent = S.page === "other" ? "+ Add " + OTHER[S.other].label + " sign-up" : "+ Add student";
  $("nav-log").setAttribute("aria-current", S.page === "log");
  $("nav-comms").setAttribute("aria-current", S.page === "comms"); $("nav-comms-li").hidden = !pageAllowed("comms");
  $("nav-billing").setAttribute("aria-current", S.page === "billing"); $("nav-billing-li").hidden = !pageAllowed("billing");
  $("nav-lms").setAttribute("aria-current", S.page === "lms" || S.page === "portal" || S.page === "attendance" || S.page === "workspace" || S.page === "materials" || S.page === "grades" || S.page === "members" || S.page === "chat" || S.page === "inbox" || S.page === "library" || S.page === "classrooms" || S.page === "classroom" || S.page === "lprogram"); $("nav-lms-li").hidden = !pageAllowed("lms");
  { const n = S.payAll.filter(p => p.status === "pending").length; $("billing-ct").textContent = n ? n + " to verify" : ""; }
  if (!S.comm && pageAllowed("comms")) loadComm();
  const nComm = (S.comm || []).filter(e => !e.read_at && e.direction === "incoming").length, cct = $("comms-ct");
  cct.textContent = nComm ? (nComm > 99 ? "99+" : nComm) : ""; cct.className = "ct" + (nComm ? " warn" : "");
  $("nav-drive-li").hidden = !(S.me && S.me.role === "admin");
  $("nav-drive").setAttribute("aria-current", S.page === "drive");
  const fol = S.settings.drive_folders || {};
  const dct = $("drive-ct"); dct.textContent = S.drive && (!driveReady() || FOLDER_KINDS.some(([k]) => !(fol[k] && fol[k].id))) ? "Set up" : ""; dct.className = "ct" + (dct.textContent ? " warn" : "");
  const fresh = S.log.filter(x => x.id > S.seenLogId).length;
  $("log-ct").textContent = fresh && S.page !== "log" ? (fresh > 99 ? "99+" : fresh) + " new" : "";
}
function opts(sel, label, values, cur) {
  sel.innerHTML = `<option value="">${esc(label)}</option>` + values.map(([v, l]) => `<option value="${esc(v)}"${String(v) === String(cur) ? " selected" : ""}>${esc(l)}</option>`).join("");
}
// Segmented control on the Students page: CNA Hybrid, CNA In-Person, RNA, HHA, BLS, CEU.
function renderSeg() {
  const on = S.page === "students" || S.page === "other", seg = $("seg");
  seg.hidden = !on; if (!on) return;
  const paid = paidIds();
  const items = (pageAllowed("students") ? PROGRAMS.map(([id, name]) => {
      const n = S.students.filter(s => s.program === id && !s.withdrawn && !s.dropped && paid.has(s.id) && !pastEnd(s)).length;
      return { attr: `data-prog="${id}"`, label: name, n, sel: S.page === "students" && S.program === id };
    }) : []).concat(can("programs") ? OTHER_KEYS.map(k => ({ attr: `data-oprog="${k}"`, label: OTHER[k].label, n: oCount(k), sel: S.page === "other" && S.other === k })) : []);
  seg.innerHTML = items.map(x => `<button type="button" role="tab" ${x.attr} aria-selected="${x.sel}">${esc(x.label)}${x.n ? `<span class="seg-n num">${Number(x.n).toLocaleString("en-US")}</span>` : ""}</button>`).join("");
  const cur = seg.querySelector('[aria-selected="true"]');   // on narrow screens, keep the current program in view
  if (cur && seg.scrollWidth > seg.clientWidth) seg.scrollLeft = cur.offsetLeft - (seg.clientWidth - cur.offsetWidth) / 2;
}
function renderHeader() {
  renderSeg();
  const isLog = S.page === "log", isDrive = S.page === "drive", isOther = S.page === "other", isLeads = S.page === "leads";
  ["f-status", "f-cohort", "f-sched", "f-loc"].forEach(id => $(id).hidden = isLog || isDrive || isOther || isLeads || S.page === "overview");
  $("views").hidden = !(isOther || isLeads);   // the CNA pages use the status dropdown instead of tabs
  $("f-lprog").hidden = !isLeads; $("f-lcohort").hidden = !isLeads;
  if (S.page === "home") {
    ["f-logprog", "f-odate", "q", "views", "f-status", "f-cohort", "f-sched", "f-loc", "f-lprog", "f-lcohort"].forEach(id => $(id).hidden = true);
    const first = ((S.me && S.me.full_name) || "").split(" ")[0] || "there";
    $("prog-title").innerHTML = `<span class="hello">Hello, <b>${esc(first)}</b>!</span>`;
    $("ledger").innerHTML = `<span>${esc(TODAY.toLocaleDateString("en-US", { weekday: "long", month: "long", day: "numeric" }))}. Here's where things stand.</span>`;
    return;
  }
  const plain = { staff: ["Staff & permissions", "Who can sign in to the tracker and what each person can see and change."],
    templates: ["Email Templates", "Write emails, keep templates, and choose which emails go out automatically."],
    export: ["Export Student File", "Download the ticked students as a CSV file."],
    portal: ["Announcements", "The announcements students see on their dashboard, and the dashboard link."],
    comms: ["Communications", "New texts, calls, voicemails and emails from students. Click one to open the student's conversation."],
    attendance: ["Attendance", "Theory check-ins from the Student Portal and clinical attendance. Pick a start date, schedule and class day."],
    lms: ["Student Management", "Everything for one program and start date: materials, attendance, members, grades, messages and the Student Portal."],
    workspace: ["Academic Workspace", "Staff only. Curriculum templates, each start date's Program Schedule and the setup checklist."],
    materials: ["Program Materials", "Modules, slides, videos, reviewers and resources students see in their LMS. Add links or upload files, then publish."],
    grades: ["Grades", "Module quiz and final exam scores for a start date. Click a score to see every attempt, correct a score or give a student more time."],
    inbox: ["Inbox", "School email from the shared school mailbox and your own work email. Students' replies from the Student Portal arrive here too."],
    chat: ["Chat","Messages with students and staff. Each start date gets its own group chats. Don't share patient names or health details."],
    members: ["Members","Students and instructors on a start date. Students come from enrollment; add an exception by hand with a reason."],
    library: ["Library", "LMS v2 preview (admins only). Programs are the templates for future classrooms."],
    classrooms: [LC.roomList === "active" ? "Active Classrooms" : "Archived Classrooms", "LMS v2 preview (admins only). One classroom per start date, schedule and clinical site."],
    classroom: ["Classroom", "LMS v2 preview (admins only). Class Feed, Learning Hub, Attendance, Scores and Class Members."],
    lprogram: ["Program", "LMS v2 preview (admins only). The Library program's Learning Hub: the template every new classroom copies."],
    billing: ["Billing & Payments", "Student accounts, balances and due dates, every payment in one ledger, and payments waiting to be verified."],
    classes: ["Class Configuration", "Start dates, clinical facilities, seats, and the official RNA, HHA, BLS and CEU class dates."],
    schedule: ["Schedule", "Classes, clinicals and events by day. Click a day to see it, or an entry to change it."] }[S.page];
  if (plain) {
    ["f-logprog", "f-odate", "q", "views", "f-status", "f-cohort", "f-sched", "f-loc"].forEach(id => $(id).hidden = true);
    $("prog-title").textContent = plain[0];
    // Attendance and the Academic Workspace live inside the LMS: show the way back.
    if ((S.page === "portal" || S.page === "attendance" || S.page === "workspace" || S.page === "materials" || S.page === "grades" || S.page === "members" || S.page === "chat" || S.page === "inbox" || S.page === "library" || S.page === "classrooms" || S.page === "classroom" || S.page === "lprogram") && pageAllowed("lms")) $("prog-title").innerHTML = `<button type="button" class="lms-crumb" data-page="lms">Student Management</button><span class="lms-sep" aria-hidden="true">›</span>${esc(plain[0])}`;
    $("ledger").innerHTML = `<span>${esc(plain[1])}</span>`;
    return;
  }
  if (S.page === "overview") {
    ["f-logprog", "f-odate", "q", "views"].forEach(id => $(id).hidden = true);
    $("prog-title").textContent = "Business Overview";
    $("ledger").innerHTML = `<span>CNA students and payments as of ${esc(fmtDate(ISO_TODAY))}. Updates live as staff record changes.</span>`;
    return;
  }
  if (isLeads) { $("f-logprog").hidden = true; $("f-odate").hidden = true; $("q").hidden = false; leadsHeader(); return; }
  $("f-logprog").hidden = !isLog;
  $("f-odate").hidden = !isOther;
  $("q").hidden = isDrive;
  if (isOther) { otherHeader(); return; }
  if (isDrive) { $("prog-title").textContent = "Google Cloud"; $("ledger").innerHTML = `<span>Google Drive for student documents, and the Gmail accounts the tracker sends and reads email with.</span>`; return; }
  $("q").placeholder = isLog ? "Search by student, change or staff member" : "Search name, email, phone, Student ID or notes";
  if (isLog) {
    $("prog-title").textContent = "Logs";
    opts($("f-logprog"), "All programs", PROGRAMS.concat(OTHER_KEYS.map(k => ["o:" + k, OTHER[k].label])), S.logProg);
    $("ledger").innerHTML = `<span>Every change, with who made it and when. Newest first.</span>`;
    return;
  }
  $("prog-title").textContent = "Students";
  const allPaid = paidIds(), everyone = inProgram();
  $("f-status").innerHTML = STATUSES.map(([k, l]) => { const n = everyone.filter(s => (k === "out" || (!s.withdrawn && !s.dropped)) && statusMatch(k, s, allPaid)).length;
    return `<option value="${k}"${S.status === k ? " selected" : ""}>${esc(l)} (${n})</option>`; }).join("");
  const ps = inStatus();
  // Start dates follow the official calendar: running and upcoming cohorts first (soonest first), then completed ones.
  const nIn = c => ps.filter(s => s.cohort_id === c.id && !s.withdrawn && !s.dropped).length;
  const cohorts = S.cohorts.filter(c => c.program === S.program && (!c.archived || ps.some(s => s.cohort_id === c.id)));
  const ends = c => [c.weekday_end, c.weekend_end].filter(Boolean).sort().pop() || c.start_date;
  const upcoming = cohorts.filter(c => ends(c) >= ISO_TODAY).sort((a, b) => a.start_date.localeCompare(b.start_date));
  const done = cohorts.filter(c => ends(c) < ISO_TODAY).sort((a, b) => b.start_date.localeCompare(a.start_date));
  if (S.cohort && !cohorts.some(c => String(c.id) === S.cohort)) S.cohort = "";
  const copt = c => { const n = nIn(c), st = c.start_date <= ISO_TODAY && ends(c) >= ISO_TODAY ? " (in progress)" : "";
    return `<option value="${c.id}"${String(c.id) === S.cohort ? " selected" : ""}>${esc(fmtDate(c.start_date) + st + " · " + n + (n === 1 ? " student" : " students"))}</option>`; };
  $("f-cohort").innerHTML = `<option value="">All start dates</option>` +
    (upcoming.length ? `<optgroup label="In progress and upcoming">${upcoming.map(copt).join("")}</optgroup>` : "") +
    (done.length ? `<optgroup label="Completed">${done.map(copt).join("")}</optgroup>` : "");
  opts($("f-sched"), "Weekday and weekend", [["weekday", "Weekday"], ["weekend", "Weekend"]], S.sched);
  const sites = S.sites.filter(x => ps.some(s => s.site_id === x.id));
  opts($("f-loc"), "All clinical sites", sites.map(x => [x.id, x.short_name]), S.loc);
  $("views").innerHTML = VIEWS.map(([k, l]) => `<button type="button" data-view="${k}" aria-pressed="${S.view === k}">${l}</button>`).join("");

  const active = ps.filter(s => !s.withdrawn && !s.dropped);
  const as = active.map(assess);
  const owed = as.filter(a => a.m.balance > 0);
  const held = as.filter(a => a.tone === "hold");
  const ready = as.filter(a => a.ready);
  const wl = active.filter(s => s.waitlist).length;
  $("ledger").innerHTML =
    `<button type="button" data-view="all" aria-pressed="${S.view === "all"}"><b class="num">${active.length}</b> active</button>` +
    `<button type="button" class="owed" data-view="owe" aria-pressed="${S.view === "owe"}"><b class="num">${money(owed.reduce((t, a) => t + a.m.balance, 0))}</b> owed by ${owed.length}</button>` +
    `<button type="button" class="held" data-view="hold" aria-pressed="${S.view === "hold"}"><b class="num">${held.length}</b> on hold for clinicals</button>` +
    `<button type="button" data-view="ready" aria-pressed="${S.view === "ready"}"><b class="num">${ready.length}</b> ready for state exam</button>` +
    (wl ? `<button type="button" data-view="waitlist" aria-pressed="${S.view === "waitlist"}"><b class="num">${wl}</b> on waitlist</button>` : "");
}

/* ---------------- Grid ---------------- */
function payTag(p) { if (!p) return ""; const c = methodCode(p.method), d = shortDate(p.paid_on); return c && d ? c + "-" + d : (c || d); }
function payCell(s, k, urgent) {
  const due = num(plan(s)[k]), paid = paidFor(s, k), name = lab(STAGES, k), lp = lastPay(s, k);
  if (due <= 0) return `<button class="tk na" type="button" disabled aria-label="${name}: not part of this plan">–</button>`;
  const how = lp ? [methodName(lp.method), lp.paid_on ? fmtDate(lp.paid_on) : ""].filter(Boolean).join(", ") : "";
  const tag = paid > 0 ? `<span class="pm${lp && lp.method ? "" : " miss"}" aria-hidden="true">${esc(payTag(lp) || "No method")}</span>` : "";
  if (paid >= due) return `<button class="tk amt done" type="button" data-pay="${k}" aria-label="${name}: paid ${money(paid)}${how ? ", " + esc(how) : ""}" title="Paid ${money(paid)}${how ? ", " + esc(how) : ""}">${money(paid)}</button>${tag}`;
  // Nothing left to pay overall (paid ahead in an earlier stage, or a discount/credit): this stage counts as paid.
  if (moneyOf(s).balance <= 0) { const t = `Paid in full${paid > 0 ? ": " + money(paid) + " here" : ""}, nothing left to pay (covered by earlier payments)`;
    return `<button class="tk amt done" type="button" data-pay="${k}" aria-label="${name}: ${esc(t)}" title="${esc(t)}">${paid > 0 ? money(paid) : CHECK}</button>${tag}`; }
  if (paid > 0) return `<button class="tk amt part" type="button" data-pay="${k}" aria-label="${name}: ${money(paid)} of ${money(due)} paid" title="${money(paid)} of ${money(due)} paid">${money(paid)}</button>${tag}`;
  return `<button class="tk amt ${urgent ? "due" : ""}" type="button" data-pay="${k}" aria-label="${name}: ${money(due)} due" title="${money(due)} due"></button>`;
}
function toggleCell(k, label, on, cls) {
  return `<button class="tk ${on ? "done" : cls}" type="button" data-key="${k}" aria-pressed="${!!on}" aria-label="${esc(label)}" title="${esc(label)}${on ? ": done" : ": not yet"}">${on ? CHECK : ""}</button>`;
}
function rowFlags(s) {
  let flags = "";
  if (isMinor(s)) flags += `<span class="flag">Minor${s.waiver_minor ? ", waiver in" : ", needs waiver"}</span>`;
  if (s.waitlist) flags += `<span class="flag wl">Waitlist</span>`;
  if (S.status === "noassign") { const need = [!s.cohort_id && "start date", !(s.schedule === "weekday" || s.schedule === "weekend") && "weekday or weekend", !s.site_id && "clinical site"].filter(Boolean); if (need.length) flags += `<span class="flag">Needs ${need.join(", ")}</span>`; }
  const eng = String(s.english_score || "").match(/^(\d+)\s*\/\s*(\d+)$/);
  if (eng && +eng[1] / +eng[2] < 0.7) flags += `<span class="flag">English ${esc(s.english_score)}</span>`;
  return flags;
}
// Phone view: one card per student instead of the wide table. Same buttons and data attributes, so clicks work the same.
const PHONE = window.matchMedia("(max-width: 700px)");
function card(s, i) {
  const a = assess(s), c = cohortOf(s), site = siteOf(s), start = c ? c.start_date : "";
  const started = daysUntil(start) <= 0, soon = daysUntil(start) <= 14;
  const nlog = S.log.filter(x => x.student_id === s.id).length;
  const it = (inner, label) => `<div class="mt">${inner}<span class="mt-l">${esc(label)}</span></div>`;
  const grp = (title, items) => `<div class="mg"><h4>${title}</h4><div class="mt-row">${items}</div></div>`;
  return `<article class="mc${a.out ? " inactive" : ""}" data-id="${esc(s.id)}">
    <div class="mc-head">${pick(s.id)}<span class="rn">${i + 1}</span>
      <div class="mc-who"><button class="name" type="button" data-open="1">${esc(s.last_name)}, ${esc(s.first_name)}</button>${rowFlags(s)}
        <div class="sub">${start ? fmtDate(start, false) + " – " + fmtDate(endOf(s)) : "No start date"}${s.schedule === "weekend" ? " · Weekend" : s.schedule === "weekday" ? " · Weekday" : ""}${site ? " · " + esc(site.short_name) : ""}${s.student_code ? " · " + esc(s.student_code) : ""}</div></div>
      <div class="mc-bal ${a.m.balance > 0 ? "owe" : "zero"}">${a.m.balance > 0 ? money(a.m.balance) : "Paid"}<small>of ${money(a.m.due)}</small></div></div>
    <div class="mc-state"><span class="pill ${a.tone}">${a.text}</span>${a.why ? `<span class="why">${esc(a.why)}</span>` : ""}</div>
    ${grp("Payments", STAGES.map(([k, , sh]) => it(`<span class="pw-wrap">${payCell(s, k, k === "registration" || started)}</span>`, sh)).join(""))}
    ${grp("Requirements", reqsFor(s).map(([k, l, sh]) => it(reqCell(s, k, l, soon && (CLINICAL_REQS.includes(k) || k === "covid_vaccine") ? "hold" : ""), sh)).join(""))}
    ${grp("Attendance and exams", [...ATT, ...EXAMS].map(([k, l, sh]) => it(toggleCell(k, l, s[k], ""), sh)).join(""))}
    ${s.notes ? `<p class="mc-note">${esc(s.notes)}</p>` : ""}
    <div class="acts"><button type="button" data-open="notes">${s.notes ? "Edit note" : "Add note"}</button><button type="button" data-open="history">History${nlog ? " (" + nlog + ")" : ""}</button></div>
  </article>`;
}
function row(s, i) {
  const a = assess(s), c = cohortOf(s), site = siteOf(s);
  const start = c ? c.start_date : "";
  const flags = rowFlags(s), nlog = S.log.filter(x => x.student_id === s.id).length;
  let cells = "";
  const started = daysUntil(start) <= 0, soon = daysUntil(start) <= 14;
  STAGES.forEach(([k], i) => { cells += `<td class="cell pc${i === 0 ? " gs" : ""}" data-ck="pay.${k}"><span class="pw-wrap">${payCell(s, k, k === "registration" || started)}</span></td>`; });
  GRID_REQS.forEach(([k, l], i) => { const need = soon && (CLINICAL_REQS.includes(k) || k === "covid_vaccine"); cells += `<td class="cell${i === 0 ? " gs" : ""}" data-ck="${k}">${reqCell(s, k, l, need ? "hold" : "")}</td>`; });
  ATT.forEach(([k, l], i) => { cells += `<td class="cell${i === 0 ? " gs" : ""}" data-ck="${k}">${toggleCell(k, l, s[k], "")}</td>`; });
  EXAMS.forEach(([k, l], i) => { cells += `<td class="cell${i === 0 ? " gs" : ""}" data-ck="${k}">${toggleCell(k, l, s[k], "")}</td>`; });
  return `<tr data-id="${esc(s.id)}" class="${a.out ? "inactive" : ""}">
    <td class="sticky who">${pick(s.id)}<span class="rn" aria-hidden="true">${i + 1}</span><button class="name" type="button" data-open="1">${esc(s.last_name)}, ${esc(s.first_name)}</button>${flags}
      <div class="sub"><span class="d">${start ? fmtDate(start, false) + " – " + fmtDate(endOf(s)) : "No start date"}</span><span>${s.schedule === "weekend" ? "Weekend" : s.schedule === "weekday" ? "Weekday" : ""}</span></div>
      <div class="sub"><span>${esc(s.student_code || "")}</span>${site ? `<span>${esc(site.short_name)}</span>` : ""}</div></td>
    <td class="state" data-ck="state"><span class="pill ${a.tone}">${a.text}</span>${a.why ? `<div class="why">${esc(a.why)}</div>` : ""}</td>
    <td class="bal num ${a.m.balance > 0 ? "owe" : "zero"}" data-ck="bal">${a.m.balance > 0 ? money(a.m.balance) : "Paid"}<small>of ${money(a.m.due)}</small></td>
    ${cells}
    <td class="note gs">${s.notes ? `<p>${esc(s.notes)}</p>` : ""}<div class="acts"><button type="button" data-open="notes">${s.notes ? "Edit note" : "Add note"}</button><button type="button" data-open="history">History${nlog ? " (" + nlog + ")" : ""}</button></div></td>
  </tr>`;
}
function head(n) {
  const rot = (arr, pay) => arr.map(([k, l, short], i) => `<th class="rot${pay ? " pw" : ""}${i === 0 ? " gs" : ""}" scope="col"><div><span>${esc(short)}</span></div></th>`).join("");
  return `<thead>
   <tr class="g"><th class="sticky"></th><th></th><th></th>
     <th colspan="${STAGES.length}" class="gs">Payments</th><th colspan="${GRID_REQS.length}" class="gs">Requirements</th><th colspan="${ATT.length}" class="gs">Attendance</th><th colspan="${EXAMS.length}" class="gs">Exams</th><th class="gs"></th></tr>
   <tr class="c"><th class="sticky lbl who" scope="col">${pickAll()}Students <span class="cnt">${n}</span></th><th class="lbl" scope="col">Standing</th><th class="lbl" scope="col" style="text-align:right">Balance</th>
     ${rot(STAGES, true)}${rot(GRID_REQS)}${rot(ATT)}${rot(EXAMS)}
     <th class="lbl gs" scope="col">Notes</th></tr></thead>`;
}
let prevSigs = null;
function cellSigs(list) {
  const m = new Map();
  list.forEach(s => {
    STAGES.forEach(([k]) => m.set(s.id + "|pay." + k, paidFor(s, k) + "|" + payTag(lastPay(s, k))));
    [...GRID_REQS, ...ATT, ...EXAMS].forEach(([k]) => m.set(s.id + "|" + k, !!s[k]));
    const a = assess(s); m.set(s.id + "|state", a.text + "|" + a.why); m.set(s.id + "|bal", a.m.balance);
  });
  return m;
}
function markChanges(w, prev, sigs) {
  const rows = new Set();
  sigs.forEach((v, key) => {
    if (!prev.has(key) || prev.get(key) === v) return;
    const [id, ck] = key.split("|");
    const tr = w.querySelector(`tr[data-id="${CSS.escape(id)}"]`); if (!tr) return;
    const td = tr.querySelector(`td[data-ck="${ck}"]`); if (td) td.classList.add("chg");
    rows.add(id);
  });
  rows.forEach(id => {
    const t = S.localTouch[id]; if (t && Date.now() - t < 4000) return;
    const tr = w.querySelector(`tr[data-id="${CSS.escape(id)}"]`); if (tr) tr.classList.add("remote");
  });
}
// "Clear filters" bar under the list, shown whenever a search or filter is narrowing it (every program).
function listFoot(shown, total, noun, on) {
  if (!on) return "";
  return `<div class="list-foot"><span>Showing <b>${shown.toLocaleString("en-US")}</b> of ${total.toLocaleString("en-US")} ${noun}</span><button class="ghost" type="button" id="clear-filters">Clear filters</button></div>`;
}
function cnaFiltersOn() { return !!(S.q || S.status !== "paid" || S.cohort || S.sched || S.loc || (S.view && S.view !== "all")); }
function otherFiltersOn() { const d = OT.date[S.other] || "", v = OT.view[S.other] || "all"; return !!(S.q || v !== "all" || (d && !(oCfg().period && d === "week"))); }
function renderGrid() {
  const w = $("wrap");
  if (!S.loaded) { w.innerHTML = `<div class="skel" aria-label="Loading students"><i></i><i></i><i></i><i></i></div>`; return; }
  const list = filtered();
  if (!list.length) {
    w.innerHTML = inProgram().length
      ? `<div class="empty"><h3>No students match these filters</h3><p>Try a different start date or view, or clear the search.</p><button class="ghost" type="button" id="clear-filters">Clear filters</button></div>`
      : `<div class="empty"><h3>No ${esc(lab(PROGRAMS, S.program))} students yet</h3><p>Add a student to start tracking their payments, requirements, attendance and exams.</p><button class="primary" type="button" data-add="1">Add student</button></div>`;
    return;
  }
  if (PHONE.matches) {
    prevSigs = null;
    w.innerHTML = `<p class="mc-count">${list.length} ${list.length === 1 ? "student" : "students"}</p><div class="mlist">${list.map((s, i) => card(s, i)).join("")}</div>${listFoot(list.length, inProgram().length, "students", cnaFiltersOn())}
      <div class="legend"><span><i class="tk done">${CHECK}</i>Done</span><span><i class="tk hold"></i>Needed before clinicals</span><span>Tap a box to change it. Every change is logged.</span></div>`;
    return;
  }
  const firstShow = !S.shownGrid; S.shownGrid = true;
  const sigs = cellSigs(list), prev = prevSigs; prevSigs = sigs;
  const keepX = w.scrollLeft, keepY = w.scrollTop;
  w.innerHTML = `<table class="grid${firstShow ? " enter" : ""}">${head(list.length)}<tbody>${list.map((s, i) => row(s, i)).join("")}</tbody></table>${listFoot(list.length, inProgram().length, "students", cnaFiltersOn())}
   <div class="legend"><span><i class="tk done">${CHECK}</i>Done</span><span><i class="tk amt done">$800</i>Paid in full</span><span><i class="tk amt part">$400</i>Partly paid</span><span><i class="tk due"></i>Payment due now</span><span><i class="tk hold"></i>Needed before clinicals</span><span><i class="tk"></i>Not yet</span><span>Under payments: S Stripe, Z Zelle, C Cash, T Terminal, CH Check, then the date paid.</span><span>Click any box to change it. Every change is logged.</span></div>`;
  w.scrollLeft = keepX; w.scrollTop = keepY;
  if (firstShow) { w.querySelectorAll("tbody tr").forEach((tr, i) => tr.style.setProperty("--i", Math.min(i, 24))); setTimeout(() => { const g = w.querySelector(".grid"); if (g) g.classList.remove("enter"); }, 1200); }
  else if (prev) markChanges(w, prev, sigs);
  applyCrosshair();
}

/* ---------------- Logs ---------------- */
function fmtVal(field, v) {
  if (v == null || v === "") return "—";
  if (/^(true|false)$/i.test(v)) return v.toLowerCase() === "true" ? "Yes" : "No";
  if (field === "cohort_id" || field === "clinical_cohort_id") { const c = S.cohorts.find(x => String(x.id) === String(v)); return c ? fmtDate(c.start_date) : v; }
  if (field === "site_id") { const x = S.sites.find(y => String(y.id) === String(v)); return x ? x.short_name : v; }
  if (field === "pay_plan") return planName(v);
  if (field === "program") return lab(PROGRAMS, v);
  if (/^\d{4}-\d{2}-\d{2}$/.test(v)) return fmtDate(v);
  if (/^\d{4}-\d{2}-\d{2}T/.test(v)) { const d = new Date(v); if (!isNaN(d)) return "Sent " + d.toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }); }
  if (field && field.startsWith("payment:")) return money(v);
  return v.length > 160 ? v.slice(0, 157) + "…" : v;
}
function describeLog(e) {
  if (e.action === "Field changed") {
    const f = FIELD_LABELS[e.field] || e.field;
    return `<b>${esc(f)}</b> <span class="ft"><span class="from">${esc(fmtVal(e.field, e.old_value))}</span><span class="arrow" aria-label="changed to">→</span><span>${esc(fmtVal(e.field, e.new_value))}</span></span>`;
  }
  if (e.action.startsWith("Payment")) {
    const st = lab(STAGES, (e.field || "").replace("payment:", ""));
    const d = String(e.details || "").split(" ");
    const extra = [d[2] ? methodName(d[2]) || d[2] : "", d[3] || ""].filter(Boolean).join(", ");
    return `<b>${esc(e.action)}</b> ${esc(st)} ${esc(money(e.new_value || e.old_value))}${extra ? ` <span class="ar">(${esc(extra)})</span>` : ""}`;
  }
  if (e.action.startsWith("File")) {
    const kind = (e.field || "").replace("file:", "");
    return `<b>${esc(e.action)}</b> ${esc(lab(FOLDER_KINDS, kind))}${e.new_value ? ` <span class="ar">(${esc(e.new_value)})</span>` : ""}`;
  }
  return `<b>${esc(e.action)}</b>${e.details ? ` <span class="ar">${esc(e.details)}</span>` : ""}`;
}
function entryHtml(e, withStudent) {
  const s = S.students.find(x => x.id === e.student_id);
  return `<div class="entry${withStudent ? "" : " compact"}">
    <span class="t">${fmtTime(e.at)}</span>
    ${withStudent ? (s ? `<button class="stu" type="button" data-stu="${esc(s.id)}">${esc(fullName(s))}</button>` : `<span class="ar">${esc(e.student_name || "School-wide")}</span>`) : ""}
    <span class="what">${describeLog(e)}</span>
    <span class="meta">by <span class="by">${esc(e.user_email)}</span></span>
  </div>`;
}
function groupByDay(list, withStudent) {
  let html = "", last = "";
  list.forEach(e => { const d = dayLabel(e.at); if (d !== last) { html += `<h3 class="day">${esc(d)}</h3>`; last = d; } html += entryHtml(e, withStudent); });
  return html;
}
function renderLog() {
  const w = $("wrap");
  const q = S.q.trim().toLowerCase();
  const olab = S.logProg.startsWith("o:") ? OTHER[S.logProg.slice(2)].label : "";
  let list = S.log.filter(e => {
    if (!S.logProg) return true;
    if (olab) return !e.student_id && ((e.field || "").startsWith(olab + ": ") || String(e.action).startsWith(olab + " sign-up"));
    const s = S.students.find(x => x.id === e.student_id); return s && s.program === S.logProg;
  });
  if (q) list = list.filter(e => [e.student_name, e.field && FIELD_LABELS[e.field], e.action, e.old_value, e.new_value, e.user_email, e.details].join(" ").toLowerCase().includes(q));
  if (!list.length) { w.innerHTML = `<div class="log"><div class="log-empty"><h3>No changes match</h3><p>Try another search or program.</p></div></div>`; return; }
  const shown = list.slice(0, S.logLimit);
  w.innerHTML = `<div class="log">${groupByDay(shown, true)}${list.length > shown.length ? `<button class="ghost more" type="button" id="log-more">Show older changes</button>` : ""}</div>`;
  if (S.log.length) { S.seenLogId = maxLogId(); try { localStorage.setItem("calace.seenLog", S.seenLogId); } catch (e) {} renderRail(); }
}
/* ---------------- Other programs: RNA, HHA, BLS, CEU ----------------
   Each sign-up is one row whose `data` holds the Project1 columns by name; ticks are "TRUE"/"FALSE" like the Sheet.
   The database logs every change to `data` (private.log_record_change). */
const isOn = v => v === true || String(v).toUpperCase() === "TRUE";
// Document boxes count as done when the file is in Drive, until staff tick or untick them by hand.
const DOC_FILE = { "CNA License": "CNA License File", "Live Scan": "Live Scan File", "Physical Exam": "Physical Exam File", "TB Test": "TB Test File", "283D": "283D File" };
const hasFile = v => /^https?:\/\//i.test(v || "");
function tickOn(r, k) {
  if (k === "__checkin") return !!r.data["Attended At"];
  if (DOC_FILE[k] && !(k in r.data)) return hasFile(r.data[DOC_FILE[k]]);
  return isOn(r.data[k]);
}
const RNA_HHA = (prog, balance, docs, training) => ({
  label: prog, table: "rna_hha_registrations", match: r => (r.data.Program || r.program) === prog, blank: { Program: prog },
  when: "Registered", name: r => r.data["Full Name"], email: "Email", phone: "Phone",
  cols: [["Start Date", "Start date"]], dateLabel: "Start date", dateOf: r => parseMDY(r.data["Start Date"]),
  ticks: [["Registration $50", "Reg $50"], ["Paid in Full", "Balance " + balance], ...docs.map(k => [k, k]), ...training],
  note: "Comment",
  card: [
    ["Contact", [["Full Name", "Full name", "text", "w"], ["Email", "Email", "email"], ["Phone", "Phone", "tel"], ["Address", "Home address with city", "text", "w"], ["CNA Certification", "Active CNA certification?", "text"], ["CNA License Number", "CNA license number", "text"]]],
    ["Enrollment", [["Program", "Program", ["RNA", "HHA"]], ["Start Date", "Start date (M/D/YYYY)", "text"], ["RNA Date", "Date chosen on the form", "ro"], ["Registered", "Signed up", "ro"], ["Added By", "Added by", "ro"]]],
    ["Payments", [["Registration $50", "Registration $50 paid", "tick"], ["Registration $50 Comment", "Registration note (e.g. Z 10/20)", "text"], ["Paid in Full", "Balance " + balance + " paid", "tick"], ["Paid in Full Comment", "Balance note", "text"], ["Payment Proof File", "Proof of payment (uploaded)", "file"]]],
    ["Documents", [...docs.map(k => [DOC_FILE[k], k + " file", "file"]), ...docs.map(k => [k, k, "tick"])]],
    ["Training", training.map(([k, l]) => [k, l, "tick"])],
    ["Notes", [["Comment", "Notes", "long"]]]
  ],
  views: [["all", "All", () => true], ["unpaid", "Balance not paid", r => !isOn(r.data["Paid in Full"])], ["paid", "Paid in full", r => isOn(r.data["Paid in Full"])], ["done", "Complete", r => isOn(r.data.Complete)]]
    .concat(training.some(t => t[0] === "Waitlist") ? [["wl", "Waitlist", r => isOn(r.data.Waitlist)]] : [])
});
const OTHER = {
  rna: RNA_HHA("RNA", "$550", ["CNA License"], [["Attendance", "Attendance"], ["Complete", "Complete"], ["Waitlist", "Waitlist"]]),
  hha: RNA_HHA("HHA", "$600", ["CNA License", "Live Scan", "Physical Exam", "TB Test", "283D"],
    [["Theory 1", "Theory 1"], ["Theory 2", "Theory 2"], ["Clinical 1", "Clinical 1"], ["Clinical 2", "Clinical 2"], ["Complete", "Complete"], ["Waitlist", "Waitlist"]]),
  bls: {
    label: "BLS", table: "bls_registrations", match: () => true, blank: {},
    when: "Timestamp", email: "Email", phone: "Phone Number",
    name: r => { const f = String(r.data["Full Name"] || "").trim(), l = String(r.data["Last Name"] || "").trim(); return l && !f.toLowerCase().includes(l.toLowerCase()) ? f + " " + l : f; },
    cols: [["BLS Dates", "BLS class"]], dateLabel: "Class date", dateOf: r => parseClassDate(r.data["BLS Dates"], r.data.Timestamp),
    ticks: [["Paid", "Paid"], ["Complete", "Complete"]],
    note: "Comment",
    card: [
      ["Contact", [["Full Name", "First name (or full name)", "text"], ["Last Name", "Last name", "text"], ["Email", "Email", "email"], ["Phone Number", "Phone", "tel"], ["Home Address with City", "Home address with city", "text", "w"]]],
      ["Class", [["BLS Dates", "BLS class date", "text", "w"], ["Certification", "Initial or renewal", "text"], ["BLS Card File", "Current BLS card (renewals)", "file"], ["Timestamp", "Signed up", "ro"], ["Paid", "Paid", "tick"], ["Complete", "Complete", "tick"]]],
      ["Notes", [["Comment", "Notes", "long"]]]
    ],
    views: [["all", "All", () => true], ["unpaid", "Not paid", r => !isOn(r.data.Paid)], ["paid", "Paid", r => isOn(r.data.Paid)], ["done", "Complete", r => isOn(r.data.Complete)]]
  },
  ceu: {
    label: "CEU", table: "ceu_registrations", match: () => true, blank: {},
    when: "Name", email: "Your Email", phone: "Your Phone number",
    name: r => [r.data["First Name"], r.data["Last Name"]].map(x => String(x || "").trim()).filter(Boolean).join(" "),
    cols: [["Topics and Dates you will attend?", "Topics and dates"], ["Registration ID", "Registration ID"]], period: true,
    dateOf: r => parseClassDate(r.data["Topics and Dates you will attend?"], r.data.Name) || (whenTime(r.data.Name) ? iso(new Date(whenTime(r.data.Name))) : ""),
    ticks: [["__checkin", "Checked in"]],
    card: [
      ["Contact", [["First Name", "First name", "text"], ["Last Name", "Last name", "text"], ["Your Email", "Email", "email"], ["Your Phone number", "Phone", "tel"], ["Address", "Address", "text", "w"]]],
      ["Classes", [["Topics and Dates you will attend?", "Topics and dates", "long"], ["Name", "Signed up", "ro"], ["Registration ID", "Registration ID", "ro"], ["Email Sent", "Confirmation email sent", "ro"]]],
      ["Check-in", [["Attended At", "Attended on (M/D/YYYY)", "text"], ["Attended Time", "Time", "text"], ["Checked In By", "Checked in by", "text"], ["Cash Received", "Cash received", "text"], ["Walk-in", "Walk-in", "ro"], ["Cancelled", "Cancelled (any text here cancels it)", "text", "w"]]]
    ],
    views: [["all", "All", () => true], ["in", "Checked in", r => !!r.data["Attended At"]], ["notin", "Not checked in", r => !r.data["Attended At"]],
      ["nocash", "Cash not received", r => !!r.data["Attended At"] && !!r.data["Registration ID"] && !r.data["Cash Received"]]]
  }
};
const OTHER_KEYS = Object.keys(OTHER);
const OT = { rows: {}, loading: {}, counts: {}, limit: 300, view: {}, date: {}, prev: null };
function oCfg() { return OTHER[S.other]; }
function recName(cfg, r) { return (cfg.name(r) || "").trim() || "(no name)"; }
function whenTime(v) { const t = Date.parse(v || ""); return isNaN(t) ? 0 : t; }
function whenShort(v) { return String(v || "").split(" ")[0]; }
function mdy(d) { return (d.getMonth() + 1) + "/" + d.getDate() + "/" + d.getFullYear(); }
function oRows(k) { const c = OTHER[k], all = OT.rows[c.table]; return all ? all.filter(c.match) : null; }
function oCount(k) { const r = oRows(k); return r ? r.length : OT.counts[k]; }
async function loadOtherCounts() {
  const q = (table, prog) => { let x = sb.from(table).select("id", { count: "exact", head: true }); return prog ? x.eq("program", prog) : x; };
  const res = await Promise.all([q("rna_hha_registrations", "RNA"), q("rna_hha_registrations", "HHA"), q("bls_registrations"), q("ceu_registrations")]);
  ["rna", "hha", "bls", "ceu"].forEach((k, i) => { if (!res[i].error) OT.counts[k] = res[i].count; });
  renderRail();
}
async function loadOtherTable(table) {
  if (OT.rows[table] || OT.loading[table]) return;
  OT.loading[table] = true;
  try {
    let all = [], from = 0;
    for (;;) {
      const { data, error } = await sb.from(table).select("*").order("id").range(from, from + 999);
      if (error) throw error;
      all = all.concat(data); if (data.length < 1000) break; from += 1000;
    }
    OT.rows[table] = all;
  } catch (e) { toast("Couldn't load sign-ups: " + errText(e)); }
  OT.loading[table] = false;
  render();
}
/* Date filter on the program pages: a start or class date for RNA, HHA and BLS; a sign-up period for CEU. */
const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
function parseMDY(v) { const m = String(v || "").match(/^\s*(\d{1,2})\/(\d{1,2})\/(\d{4})/); return m ? `${m[3]}-${m[1].padStart(2, "0")}-${m[2].padStart(2, "0")}` : ""; }
// BLS class dates are free text such as "April 10, starts at 9:30am, …": take the first month and day; with no year, use the
// sign-up year (or the next year when that date was already well before the sign-up).
function parseClassDate(text, signedUp) {
  let mo, day, y = 0;
  const m = String(text || "").match(/\b(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.?\s+(\d{1,2})(?:st|nd|rd|th)?\b(?:,?\s*(\d{4}))?/i);
  if (m) { mo = MONTHS.indexOf(m[1].toLowerCase()); day = +m[2]; y = m[3] ? +m[3] : 0; }
  else {   // numeric, e.g. "03/21" or "3/21/25"
    const n = String(text || "").match(/\b(\d{1,2})\/(\d{1,2})(?:\/(\d{2}|\d{4}))?\b/);
    if (!n) return "";
    mo = +n[1] - 1; day = +n[2]; y = n[3] ? (n[3].length === 2 ? 2000 + +n[3] : +n[3]) : 0;
    if (mo < 0 || mo > 11) return "";
  }
  if (day < 1 || day > 31) return "";
  if (!y) { const t = whenTime(signedUp); if (!t) return ""; const s = new Date(t); y = s.getFullYear(); if (new Date(y, mo, day) < new Date(y, s.getMonth(), s.getDate() - 14)) y++; }
  return iso(new Date(y, mo, day));
}
// CEU: by class date — this week (last Sunday to this Saturday), then this month and each later month with classes.
// Past classes aren't listed; searching looks through every sign-up.
const WEEK_START = (() => { const d = new Date(TODAY); d.setDate(d.getDate() - d.getDay()); return d; })();
const WEEK_FROM = iso(WEEK_START), WEEK_TO = iso(new Date(WEEK_START.getFullYear(), WEEK_START.getMonth(), WEEK_START.getDate() + 6));
const THIS_MONTH = ISO_TODAY.slice(0, 7);
function monthLabel(ym) { const [y, m] = ym.split("-"); return new Date(+y, +m - 1, 1).toLocaleDateString("en-US", { month: "long", year: "numeric" }); }
function oDateMatch(cfg, r, v) {
  if (cfg.period) v = v || "week";
  if (!v) return true;
  if (cfg.period) { const d = cfg.dateOf(r); return v === "week" ? d >= WEEK_FROM && d <= WEEK_TO : d.slice(0, 7) === v.slice(2); }
  const d = cfg.dateOf(r); return v === "none" ? !d : d === v;
}
function oDated() {
  const cfg = oCfg(), v = OT.date[S.other] || "", rows = oRows(S.other) || [];
  if (cfg.period && S.q.trim()) return rows;   // CEU search covers past sign-ups too
  return rows.filter(r => oDateMatch(cfg, r, v));
}
function oDateOptions() {
  const cfg = oCfg(), rows = oRows(S.other) || [], cur = OT.date[S.other] || "";
  if (cfg.period) {
    const months = new Set([THIS_MONTH]); rows.forEach(r => { const ym = cfg.dateOf(r).slice(0, 7); if (ym > THIS_MONTH) months.add(ym); });
    (S.progClasses || []).forEach(c => { if (c.program === S.other && !c.archived && c.day.slice(0, 7) > THIS_MONTH) months.add(c.day.slice(0, 7)); });
    const choices = [["week", `This week (${fmtDate(WEEK_FROM, false)} – ${fmtDate(WEEK_TO, false)})`]].concat([...months].sort().map(ym => ["m:" + ym, monthLabel(ym)]));
    return choices.map(([k, l]) => { const n = rows.filter(r => oDateMatch(cfg, r, k)).length; return `<option value="${k}"${(cur || "week") === k ? " selected" : ""}>${esc(l)} · ${n.toLocaleString("en-US")}</option>`; }).join("");
  }
  const counts = new Map(); let none = 0;
  rows.forEach(r => { const d = cfg.dateOf(r); if (d) counts.set(d, (counts.get(d) || 0) + 1); else none++; });
  // Official classes from Class Configuration are listed even before anyone signs up for them.
  const official = new Map((S.progClasses || []).filter(c => c.program === S.other && !c.archived).map(c => [c.day, c]));
  official.forEach((c, d) => { if (!counts.has(d)) counts.set(d, 0); });
  const dates = [...counts.keys()], up = dates.filter(d => d >= ISO_TODAY).sort(), past = dates.filter(d => d < ISO_TODAY).sort().reverse();
  const opt = d => `<option value="${d}"${cur === d ? " selected" : ""}>${esc(fmtDate(d))}${official.has(d) ? " ★" : ""} · ${counts.get(d)}</option>`;
  return `<option value="">All ${esc(cfg.dateLabel.toLowerCase())}s</option>` + (up.length ? `<optgroup label="Upcoming${official.size ? " (★ official class)" : ""}">${up.map(opt).join("")}</optgroup>` : "")
    + (past.length ? `<optgroup label="Past">${past.map(opt).join("")}</optgroup>` : "") + (none ? `<option value="none"${cur === "none" ? " selected" : ""}>No ${esc(cfg.dateLabel.toLowerCase())} · ${none}</option>` : "");
}
function oFiltered() {
  const cfg = oCfg(), rows = oDated(), q = S.q.trim().toLowerCase();
  const v = cfg.views.find(x => x[0] === (OT.view[S.other] || "all")) || cfg.views[0];
  return rows.filter(r => v[2](r) && (!q || (recName(cfg, r) + " " + Object.values(r.data).join(" ")).toLowerCase().includes(q)))
    .sort((a, b) => whenTime(b.data[cfg.when]) - whenTime(a.data[cfg.when]) || b.id - a.id);
}
const oTickOn = tickOn;
function oRow(cfg, r, i) {
  const em = r.data[cfg.email], ph = r.data[cfg.phone], note = cfg.note ? r.data[cfg.note] : "";
  const ticks = cfg.ticks.map(([k, l], i) => {
    const on = oTickOn(r, k), title = k === "__checkin" && on ? `Checked in ${r.data["Attended At"]}${r.data["Checked In By"] ? " by " + r.data["Checked In By"] : ""}` : l + (on ? ": done" : ": not yet");
    return `<td class="cell${i === 0 ? " gs" : ""}" data-ck="${esc(k)}"><button class="tk ${on ? "done" : ""}" type="button" data-rtick="${esc(k)}" aria-pressed="${on}" aria-label="${esc(l)}" title="${esc(title)}">${on ? CHECK : ""}</button></td>`;
  }).join("");
  return `<tr data-rid="${r.id}">
    <td class="sticky who">${pick("r" + r.id)}<span class="rn" aria-hidden="true">${i + 1}</span><button class="name" type="button" data-ropen="1">${esc(recName(cfg, r))}</button>${isOn(r.data.Waitlist) ? `<span class="flag wl">Waitlist</span>` : ""}
      <div class="sub">${em ? `<span>${esc(em)}</span>` : ""}${ph ? `<span>${esc(ph)}</span>` : ""}</div></td>
    <td class="txt nowrap">${esc(whenShort(r.data[cfg.when]) || "—")}</td>
    ${cfg.cols.map(([k]) => `<td class="txt">${esc(r.data[k] || "—")}</td>`).join("")}
    ${ticks}
    ${cfg.note ? `<td class="note gs">${note ? `<p>${esc(note)}</p>` : ""}<div class="acts"><button type="button" data-ropen="notes">${note ? "Edit note" : "Add note"}</button></div></td>` : `<td class="note gs"><div class="acts"><button type="button" data-ropen="1">Open</button></div></td>`}
  </tr>`;
}
function oCard(cfg, r, i) {
  const em = r.data[cfg.email], ph = r.data[cfg.phone], note = cfg.note ? r.data[cfg.note] : "";
  const ticks = cfg.ticks.map(([k, l]) => { const on = oTickOn(r, k);
    return `<div class="mt"><button class="tk ${on ? "done" : ""}" type="button" data-rtick="${esc(k)}" aria-pressed="${on}" aria-label="${esc(l)}">${on ? CHECK : ""}</button><span class="mt-l">${esc(l)}</span></div>`; }).join("");
  return `<article class="mc" data-rid="${r.id}">
    <div class="mc-head">${pick("r" + r.id)}<span class="rn">${i + 1}</span>
      <div class="mc-who"><button class="name" type="button" data-ropen="1">${esc(recName(cfg, r))}</button>${isOn(r.data.Waitlist) ? `<span class="flag wl">Waitlist</span>` : ""}
        <div class="sub">${[em, ph].filter(Boolean).map(esc).join(" · ")}</div>
        <div class="sub">Signed up ${esc(whenShort(r.data[cfg.when]) || "—")}${cfg.cols.map(([k, l]) => r.data[k] ? ` · ${esc(l)}: ${esc(r.data[k])}` : "").join("")}</div></div></div>
    <div class="mg"><div class="mt-row">${ticks}</div></div>
    ${note ? `<p class="mc-note">${esc(note)}</p>` : ""}
    <div class="acts"><button type="button" data-ropen="${cfg.note ? "notes" : "1"}">${cfg.note ? (note ? "Edit note" : "Add note") : "Open"}</button></div>
  </article>`;
}
function renderOther() {
  const w = $("wrap"), cfg = oCfg();
  if (!OT.rows[cfg.table]) { loadOtherTable(cfg.table); w.innerHTML = `<div class="skel" aria-label="Loading sign-ups"><i></i><i></i><i></i><i></i></div>`; return; }
  const list = oFiltered();
  if (!list.length) {
    w.innerHTML = (oRows(S.other) || []).length
      ? `<div class="empty"><h3>No ${esc(cfg.label)} sign-ups match</h3><p>Try another view, or clear the search.</p><button class="ghost" type="button" id="clear-filters">Clear filters</button></div>`
      : `<div class="empty"><h3>No ${esc(cfg.label)} sign-ups yet</h3><p>Add one to start tracking it.</p><button class="primary" type="button" data-add="1">Add sign-up</button></div>`;
    return;
  }
  const shown = list.slice(0, OT.limit);
  const more = list.length > shown.length ? `<button class="ghost more" type="button" id="rec-more">Show ${Math.min(300, list.length - shown.length)} more of ${list.length - shown.length}</button>` : "";
  if (PHONE.matches) { OT.prev = null; w.innerHTML = `<p class="mc-count">${list.length.toLocaleString("en-US")} ${list.length === 1 ? "sign-up" : "sign-ups"}</p><div class="mlist">${shown.map((r, i) => oCard(cfg, r, i)).join("")}</div>${more}${listFoot(list.length, (oRows(S.other) || []).length, "sign-ups", otherFiltersOn())}`; return; }
  const sig = new Map(); shown.forEach(r => cfg.ticks.forEach(([k]) => sig.set(r.id + "|" + k, oTickOn(r, k))));
  const prev = OT.prev && OT.prev.page === S.other ? OT.prev.sig : null; OT.prev = { page: S.other, sig };
  const keepX = w.scrollLeft, keepY = w.scrollTop;
  w.innerHTML = `<table class="grid ogrid"><thead>
    <tr class="g"><th class="sticky"></th><th></th>${cfg.cols.map(() => "<th></th>").join("")}<th colspan="${cfg.ticks.length}" class="gs">Progress</th><th class="gs"></th></tr>
    <tr class="c"><th class="sticky lbl who" scope="col">${pickAll()}Students <span class="cnt">${list.length.toLocaleString("en-US")}</span></th><th class="lbl" scope="col">Signed up</th>${cfg.cols.map(([, l]) => `<th class="lbl" scope="col">${esc(l)}</th>`).join("")}
      ${cfg.ticks.map(([, l], i) => `<th class="rot${i === 0 ? " gs" : ""}" scope="col"><div><span>${esc(l)}</span></div></th>`).join("")}
      <th class="lbl gs" scope="col">${cfg.note ? "Notes" : ""}</th></tr></thead>
    <tbody>${shown.map((r, i) => oRow(cfg, r, i)).join("")}</tbody></table>
    ${more}${listFoot(list.length, (oRows(S.other) || []).length, "sign-ups", otherFiltersOn())}
    <div class="legend"><span><i class="tk done">${CHECK}</i>Done</span><span><i class="tk"></i>Not yet</span><span>Newest sign-ups first. Click a box to change it, or a name to see everything. Every change is logged.</span></div>`;
  w.scrollLeft = keepX; w.scrollTop = keepY;
  if (prev) sig.forEach((v, key) => { if (prev.has(key) && prev.get(key) !== v) { const [id, k] = key.split("|"); const td = w.querySelector(`tr[data-rid="${id}"] td[data-ck="${CSS.escape(k)}"]`); if (td) td.classList.add("chg"); } });
  applyCrosshair();
}
function otherHeader() {
  const cfg = oCfg(), rows = oRows(S.other) ? oDated() : null, cur = OT.view[S.other] || "all";
  $("prog-title").textContent = "Students";
  $("f-odate").innerHTML = oDateOptions(); $("f-odate").setAttribute("aria-label", cfg.period ? "Signed up" : cfg.dateLabel);
  $("q").placeholder = cfg.period ? "Search all CEU sign-ups, past ones too" : "Search name, email, phone or notes";
  $("views").innerHTML = cfg.views.map(([k, l]) => `<button type="button" data-rview="${k}" aria-pressed="${cur === k}">${esc(l)}</button>`).join("");
  if (!rows) { $("ledger").innerHTML = `<span>Loading sign-ups…</span>`; return; }
  $("ledger").innerHTML = cfg.views.map(([k, l, f], i) => { const n = rows.filter(f).length; return `<button type="button" data-rview="${k}" aria-pressed="${cur === k}"><b class="num">${n.toLocaleString("en-US")}</b> ${i === 0 ? (n === 1 ? "sign-up" : "sign-ups") : esc(l.toLowerCase())}</button>`; }).join("");
}
async function saveRecord(cfg, id, data) {
  const all = OT.rows[cfg.table], r = all.find(x => x.id === id), before = { ...r };
  const draft = { ...r, data };
  const patch = { data, full_name: recName(cfg, draft) === "(no name)" ? null : recName(cfg, draft), email: (data[cfg.email] || "").trim() || null, phone: (data[cfg.phone] || "").trim() || null };
  if (cfg.table === "rna_hha_registrations") patch.program = data.Program || null;
  Object.assign(r, patch); render();
  const { data: row, error } = await sb.from(cfg.table).update(patch).eq("id", id).select().single();
  if (error) { Object.assign(r, before); render(); throw error; }
  upsertLocal(all, row); return row;
}
async function toggleRecTick(t) {
  const cfg = oCfg(), id = +t.closest("[data-rid]").dataset.rid, r = OT.rows[cfg.table].find(x => x.id === id); if (!r) return;
  const k = t.dataset.rtick, before = r.data, label = t.getAttribute("aria-label"), who = recName(cfg, r), data = { ...r.data };
  const wasOn = oTickOn(r, k);
  if (k === "__checkin") { if (wasOn) { delete data["Attended At"]; delete data["Checked In By"]; } else { data["Attended At"] = mdy(new Date()); data["Checked In By"] = (S.me.full_name || S.me.email).split(" ")[0]; } }
  else data[k] = wasOn ? "FALSE" : "TRUE";
  t.classList.add("busy");
  try {
    await saveRecord(cfg, id, data);
    toast(`${label} ${wasOn ? "unticked" : "ticked off"} for ${who}`, () => saveRecord(cfg, id, before).then(() => toast("Change undone. The undo is logged too.")).catch(err => toast(errText(err))));
  } catch (err) { t.classList.remove("busy"); shake(t); toast(errText(err)); }
}

/* Record card */
let recCtx = null;
function openRecord(id, focus) {
  const cfg = oCfg(), isNew = !id;
  const r = isNew ? { id: null, data: { ...cfg.blank } } : OT.rows[cfg.table].find(x => x.id === id);
  if (!r) return;
  recCtx = { key: S.other, id: r.id, tab: focus === "history" ? "history" : "profile" };
  const known = new Set(cfg.card.flatMap(([, f]) => f.map(x => x[0])));
  const extra = Object.keys(r.data).filter(k => !known.has(k) && r.data[k] !== "" && r.data[k] != null);
  let n = 0; const ids = {};
  const fieldHtml = ([k, label, type, cls]) => {
    const v = r.data[k], fid = "rf-" + (n++), def = type === "tick" ? tickOn(r, k) : null; ids[k] = { fid, type, def };
    if (type === "tick") return chk(fid, label, def);
    if (type === "long") return `<div class="f w"><label for="${fid}">${esc(label)}</label><textarea id="${fid}">${esc(v || "")}</textarea></div>`;
    if (type === "ro") return `<div class="f ${cls || ""}"><span class="lbl-ro">${esc(label)}</span><span class="ro">${esc(v || "—")}</span></div>`;
    if (type === "file") { const up = !isNew && (cfg.table === "rna_hha_registrations" || cfg.table === "bls_registrations") && can("programs", 2);
      return `<div class="f"><span class="lbl-ro">${esc(label)}</span><span class="ro rec-file" data-file="${esc(k)}">${/^https?:\/\//i.test(v || "") ? `<a href="${esc(v)}" target="_blank" rel="noopener">Open in Drive</a>` : esc(v || "Not uploaded")}
        ${up ? `<label class="rec-up">${icon("download")}<span>${/^https?:\/\//i.test(v || "") ? "Replace" : "Upload"}</span><input type="file" accept=".pdf,image/*" data-recup="${esc(k)}" hidden></label>` : ""}</span></div>`; }
    if (Array.isArray(type)) return sel(fid, esc(label), v || type[0], type, cls);
    return field(fid, esc(label), v || "", type, cls);
  };
  const section = ([title, fields]) => {
    const ticks = fields.filter(f => f[2] === "tick"), rest = fields.filter(f => f[2] !== "tick");
    return `<section><h3>${esc(title)}</h3>${rest.length ? `<div class="fg">${rest.map(fieldHtml).join("")}</div>` : ""}${ticks.length ? `<div class="checks"${rest.length ? ' style="margin-top:10px"' : ""}>${ticks.map(fieldHtml).join("")}</div>` : ""}</section>`;
  };
  recCtx.ids = ids;
  const title = isNew ? `New ${cfg.label} sign-up` : recName(cfg, r);
  $("layer").innerHTML = `<div class="scrim" data-close="1"></div>
  <div class="drawer" role="dialog" aria-modal="true" aria-labelledby="dh-title">
    <div class="dh"><div><h2 id="dh-title">${esc(title)}</h2>
      <p>${isNew ? "Fill in what you have now. Everything can be changed later." : `${esc(cfg.label)} · signed up ${esc(whenShort(r.data[cfg.when]) || "date unknown")}`}</p></div>
      <button class="x" type="button" data-close="1" aria-label="Close">×</button></div>
    ${isNew ? "" : `<div class="dtabs" role="tablist"><button type="button" role="tab" data-rtab="profile" aria-selected="${recCtx.tab === "profile"}">Details</button><button type="button" role="tab" data-rtab="history" aria-selected="${recCtx.tab === "history"}">History</button></div>`}
    <form class="db" id="rf" autocomplete="off"${recCtx.tab === "history" ? " hidden" : ""}>
      ${cfg.card.map(section).join("")}
      ${extra.length ? section(["Other answers from the form", extra.map(k => [k, k, /^(true|false)$/i.test(r.data[k]) ? "tick" : String(r.data[k]).length > 80 ? "long" : "text", "w"])]) : ""}
    </form>
    <div class="db" id="hist"${recCtx.tab === "history" ? "" : " hidden"}></div>
    <div class="df" id="df"${recCtx.tab === "history" ? " hidden" : ""}>
      <button class="primary" type="button" id="rsave">${isNew ? "Add sign-up" : "Save changes"}</button><button class="ghost" type="button" data-close="1">Cancel</button>
      ${isNew ? "" : `<button class="danger" type="button" id="rdel">Delete sign-up</button>`}
      <span class="err" id="save-err" hidden></span>
    </div>
  </div>`;
  $("rf").addEventListener("submit", e => e.preventDefault());
  // RNA/HHA requirement files: upload straight to the RNA/HHA documents Drive folder; the requirement ticks itself.
  $("rf").querySelectorAll("[data-recup]").forEach(inp => inp.addEventListener("change", async () => {
    const f = inp.files[0], field = inp.dataset.recup, box = inp.closest(".rec-file"), lbl = inp.closest(".rec-up").querySelector("span"); if (!f) return;
    if (f.size > 10 * 1024 * 1024) { toast("Files can be up to 10 MB."); inp.value = ""; return; }
    lbl.textContent = "Uploading…";
    try {
      const { data } = await sb.auth.getSession(), fd = new FormData(); fd.append("record_id", r.id); fd.append("table", cfg.table); fd.append("field", field); fd.append("file", f);
      const res = await fetch(CFG.supabaseUrl + "/functions/v1/rna/staff-upload", { method: "POST", headers: { Authorization: "Bearer " + data.session.access_token, apikey: CFG.supabaseKey }, body: fd });
      const j = await res.json().catch(() => ({})); if (!res.ok) throw new Error(j.error || "Upload failed (" + res.status + ").");
      r.data[field] = j.url; if (j.ticked) { r.data[j.ticked] = "TRUE"; if (ids[j.ticked] && $(ids[j.ticked].fid)) $(ids[j.ticked].fid).checked = true; }
      const a = box.querySelector("a"); if (a) a.href = j.url; else box.firstChild.replaceWith(Object.assign(document.createElement("a"), { href: j.url, target: "_blank", rel: "noopener", textContent: "Open in Drive" }));
      lbl.textContent = "Replace"; toast(`Uploaded ${j.name}${j.ticked ? " · " + j.ticked + " ticked" : ""}`);
    } catch (e) { lbl.textContent = r.data[field] ? "Replace" : "Upload"; toast(e.message); }
    inp.value = "";
  }));
  $("rsave").onclick = saveRecordForm;
  if ($("rdel")) $("rdel").onclick = askRecDelete;
  renderRecHistory();
  if (recCtx.tab === "profile") {
    const target = focus === "notes" && cfg.note && ids[cfg.note] ? $(ids[cfg.note].fid) : $("rf").querySelector("input:not([type=checkbox]),textarea");
    setTimeout(() => { if (target) { target.scrollIntoView({ block: "center" }); target.focus(); } }, 50);
  }
}
function setRecTab(t) {
  recCtx.tab = t;
  document.querySelectorAll("[data-rtab]").forEach(b => b.setAttribute("aria-selected", b.dataset.rtab === t));
  $("rf").hidden = t !== "profile"; $("df").hidden = t !== "profile"; $("hist").hidden = t !== "history";
  renderRecHistory();
}
async function renderRecHistory() {
  if (!recCtx || recCtx.tab !== "history" || !recCtx.id) return;
  const ctx = recCtx, cfg = OTHER[ctx.key], r = OT.rows[cfg.table].find(x => x.id === ctx.id); if (!r) return;
  const name = r.full_name, labels = cfg.table === "rna_hha_registrations" ? ["RNA", "HHA"] : [cfg.label];
  const mine = e => e.student_name === name && !e.student_id && labels.some(l => (e.field || "").startsWith(l + ": ") || String(e.action).startsWith(l + " sign-up"));
  const paint = list => { if (recCtx !== ctx || !$("hist")) return; $("hist").innerHTML = list.length ? groupByDay(list, false) : `<div class="log-empty"><h3>No changes yet</h3><p>Every tick and edit for this sign-up will be listed here with who made it and when. Changes made in the Google Sheet before the move aren't included.</p></div>`; };
  paint(S.log.filter(mine));
  if (!name) return;
  const { data } = await sb.from("activity_log").select("*").eq("student_name", name).is("student_id", null).order("at", { ascending: false }).limit(300);
  if (data) paint(data.filter(mine));
}
function readRecForm(base) {
  const data = { ...base };
  Object.entries(recCtx.ids).forEach(([k, { fid, type, def }]) => {
    const el = $(fid); if (!el) return;
    if (type === "tick") { if (!(k in base) && el.checked === def) return; data[k] = el.checked ? "TRUE" : "FALSE"; return; }
    const v = el.value.trim();
    if (v) data[k] = v; else delete data[k];
  });
  return data;
}
async function saveRecordForm() {
  const cfg = OTHER[recCtx.key], err = $("save-err"), btn = $("rsave");
  const fail = msg => { err.hidden = false; err.textContent = msg; shake(btn); };
  const base = recCtx.id ? OT.rows[cfg.table].find(x => x.id === recCtx.id).data : { ...cfg.blank };
  const data = readRecForm(base);
  const draft = { data }, name = recName(cfg, draft);
  if (name === "(no name)") return fail("Add a name to save this sign-up.");
  const em = data[cfg.email]; if (em && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(em)) return fail("That email address doesn't look right.");
  btn.disabled = true;
  try {
    if (recCtx.id) {
      if (JSON.stringify(Object.entries(base).sort()) === JSON.stringify(Object.entries(data).sort())) { closeDrawer(); toast("No changes to save"); return; }
      const n = new Set([...Object.keys(base), ...Object.keys(data)].filter(k => base[k] !== data[k])).size;
      await saveRecord(cfg, recCtx.id, data);
      closeDrawer(); toast(`Saved ${n} ${n === 1 ? "change" : "changes"} for ${name}`);
    } else {
      const now = new Date(), stamp = mdy(now) + " " + now.toTimeString().slice(0, 8);
      if (!data[cfg.when]) data[cfg.when] = stamp;
      if (cfg.table === "rna_hha_registrations" && !data["Added By"]) data["Added By"] = S.me.full_name || S.me.email;
      const row = { data, full_name: name, email: (em || "").trim() || null, phone: (data[cfg.phone] || "").trim() || null };
      if (cfg.table === "rna_hha_registrations") row.program = data.Program || null;
      const { data: saved, error } = await sb.from(cfg.table).insert(row).select().single();
      if (error) throw error;
      upsertLocal(OT.rows[cfg.table], saved);
      const k = OTHER_KEYS.find(x => OTHER[x].table === cfg.table && OTHER[x].match(saved)); if (k) S.other = k;
      closeDrawer(); render(); toast(`Added ${name} to ${cfg.label}`);
    }
  } catch (e) { btn.disabled = false; fail(errText(e)); }
}
function askRecDelete() {
  const cfg = OTHER[recCtx.key], r = OT.rows[cfg.table].find(x => x.id === recCtx.id), name = recName(cfg, r);
  $("rdel").outerHTML = `<span class="confirm" id="confirm">Delete ${esc(name)}'s sign-up for good? The log keeps the history. <button type="button" id="del-yes">Delete</button><button type="button" class="no" id="del-no">Keep</button></span>`;
  $("del-no").onclick = () => { $("confirm").outerHTML = `<button class="danger" type="button" id="rdel">Delete sign-up</button>`; $("rdel").onclick = askRecDelete; };
  $("del-yes").onclick = async () => {
    try {
      const { error } = await sb.from(cfg.table).delete().eq("id", r.id);
      if (error) throw error;
      removeLocal(OT.rows[cfg.table], r.id); closeDrawer(); render(); toast(`Deleted ${name}'s ${cfg.label} sign-up`);
    } catch (e) { const er = $("save-err"); er.hidden = false; er.textContent = errText(e); }
  };
}
function onRecordChange(table, p) {
  const all = OT.rows[table]; if (!all) { if (p.eventType !== "UPDATE") loadOtherCounts(); return; }
  if (p.eventType === "DELETE") removeLocal(all, p.old.id); else upsertLocal(all, p.new);
  if (S.page === "other" && OTHER[S.other].table === table) { renderHeader(); renderOther(); }
  renderRail();
}

/* ---------------- Leads: CNA students with no payment yet ----------------
   Recording any payment takes a student off this page and onto Paid on their CNA page. */
function leadList() { const paid = paidIds(); return S.students.filter(s => !paid.has(s.id) && !s.withdrawn && !s.dropped); }
function nextFollowup(s) {
  let base = s.created_at;
  for (const [k, l, days] of FOLLOWUPS) {
    if (!s[k]) {
      const d = base ? new Date(base) : new Date(TODAY); d.setHours(0, 0, 0, 0); d.setDate(d.getDate() + days);
      const due = iso(d); return { k, l, due, overdue: due < ISO_TODAY, today: due === ISO_TODAY };
    }
    base = s[k];
  }
  return null;
}
function leadMatch(v, s) {
  const nx = nextFollowup(s);
  if (v === "due") return !!nx && nx.due <= ISO_TODAY;
  if (v === "new") return FOLLOWUPS.every(([k]) => !s[k]);
  if (v === "done") return !nx;
  return true;
}
// Leads: filter by start date ("none" = no start date picked yet).
function leadCohortOk(s) { return !S.lcohort || (S.lcohort === "none" ? !s.cohort_id : String(s.cohort_id) === S.lcohort); }
function leadCohortOpts() {
  const leads = leadList().filter(s => !S.lprog || s.program === S.lprog), n = id => leads.filter(s => s.cohort_id === id).length;
  const cs = S.cohorts.filter(c => leads.some(s => s.cohort_id === c.id));
  const upcoming = cs.filter(c => c.start_date >= ISO_TODAY).sort((a, b) => a.start_date.localeCompare(b.start_date));
  const past = cs.filter(c => c.start_date < ISO_TODAY).sort((a, b) => b.start_date.localeCompare(a.start_date));
  const none = leads.filter(s => !s.cohort_id).length;
  if (S.lcohort && S.lcohort !== "none" && !cs.some(c => String(c.id) === S.lcohort)) S.lcohort = "";
  if (S.lcohort === "none" && !none) S.lcohort = "";
  const o = c => { const k = n(c.id); return `<option value="${c.id}"${String(c.id) === S.lcohort ? " selected" : ""}>${esc((S.lprog ? "" : lab(PROGRAMS, c.program) + " · ") + fmtDate(c.start_date) + " · " + k + (k === 1 ? " lead" : " leads"))}</option>`; };
  $("f-lcohort").innerHTML = `<option value="">All start dates</option>`
    + (upcoming.length ? `<optgroup label="Upcoming">${upcoming.map(o).join("")}</optgroup>` : "")
    + (past.length ? `<optgroup label="Already started">${past.map(o).join("")}</optgroup>` : "")
    + (none ? `<option value="none"${S.lcohort === "none" ? " selected" : ""}>No start date yet · ${none} ${none === 1 ? "lead" : "leads"}</option>` : "");
}
function leadsFiltered() {
  const q = S.q.trim().toLowerCase();
  return leadList().filter(s => (!S.lprog || s.program === S.lprog) && leadCohortOk(s) && leadMatch(S.lview, s)
    && (!q || [s.first_name, s.last_name, s.email, s.phone, s.notes, s.student_code].join(" ").toLowerCase().includes(q)))
    .sort((a, b) => { const x = nextFollowup(a), y = nextFollowup(b); return (x ? x.due : "9999") .localeCompare(y ? y.due : "9999") || (a.last_name || "").localeCompare(b.last_name || ""); });
}
function leadsHeader() {
  $("prog-title").textContent = "Leads";
  $("q").placeholder = "Search name, email, phone or notes";
  opts($("f-lprog"), "All programs", PROGRAMS, S.lprog);
  leadCohortOpts();
  const base = leadList().filter(s => (!S.lprog || s.program === S.lprog) && leadCohortOk(s));
  $("views").innerHTML = LEAD_VIEWS.map(([k, l]) => `<button type="button" data-lview="${k}" aria-pressed="${S.lview === k}">${esc(l)}</button>`).join("");
  $("ledger").innerHTML = LEAD_VIEWS.map(([k, l], i) => { const n = base.filter(s => leadMatch(k, s)).length;
    return `<button type="button" class="${k === "due" && n ? "held" : ""}" data-lview="${k}" aria-pressed="${S.lview === k}"><b class="num">${n}</b> ${i === 0 ? (n === 1 ? "lead" : "leads") : esc(l.toLowerCase())}</button>`; }).join("");
}
function nextStep(s) {
  const nx = nextFollowup(s);
  if (!nx) return `<span class="pill ok">All follow-ups sent</span>`;
  if (nx.overdue) return `<span class="pill hold">${nx.l} overdue</span><div class="why">Was due ${fmtDate(nx.due, false)}</div>`;
  if (nx.today) return `<span class="pill due">${nx.l} due today</span>`;
  return `<span class="pill go">${nx.l} on ${fmtDate(nx.due, false)}</span>`;
}
function fuButton(s, k, l) {
  const on = !!s[k], when = on ? new Date(s[k]).toLocaleDateString("en-US", { month: "short", day: "numeric" }) : "";
  return `<button class="tk ${on ? "done" : ""}" type="button" data-fu="${k}" aria-pressed="${on}" aria-label="${esc(l)} email" title="${esc(l)} email${on ? ": sent " + when : ": not sent"}">${on ? CHECK : ""}</button>${on ? `<span class="pm" aria-hidden="true">${esc(when)}</span>` : ""}`;
}
function leadSub(s) {
  const c = cohortOf(s);
  return [lab(PROGRAMS, s.program), c ? "Starts " + fmtDate(c.start_date, false) : "No start date", s.schedule === "weekend" ? "Weekend" : s.schedule === "weekday" ? "Weekday" : ""].filter(Boolean).join(" · ");
}
function leadRow(s, i) {
  const nlog = S.log.filter(x => x.student_id === s.id).length;
  return `<tr data-id="${esc(s.id)}">
    <td class="sticky who">${pick(s.id)}<span class="rn" aria-hidden="true">${i + 1}</span><button class="name" type="button" data-open="1">${esc(s.last_name)}, ${esc(s.first_name)}</button>${s.waitlist ? `<span class="flag wl">Waitlist</span>` : ""}
      <div class="sub"><span class="d">${esc(leadSub(s))}</span></div>
      <div class="sub">${s.email ? `<span>${esc(s.email)}</span>` : ""}${s.phone ? `<span>${esc(s.phone)}</span>` : ""}</div></td>
    <td class="state">${nextStep(s)}</td>
    <td class="cell pc gs" data-ck="pay.registration"><span class="pw-wrap">${payCell(s, "registration", true)}</span></td>
    ${FOLLOWUPS.map(([k, l], j) => `<td class="cell${j === 0 ? " gs" : ""}"><span class="pw-wrap">${fuButton(s, k, l)}</span></td>`).join("")}
    <td class="note gs">${s.notes ? `<p>${esc(s.notes)}</p>` : ""}<div class="acts"><button type="button" data-open="notes">${s.notes ? "Edit note" : "Add note"}</button><button type="button" data-open="history">History${nlog ? " (" + nlog + ")" : ""}</button></div></td>
  </tr>`;
}
function leadCard(s, i) {
  return `<article class="mc" data-id="${esc(s.id)}">
    <div class="mc-head">${pick(s.id)}<span class="rn">${i + 1}</span>
      <div class="mc-who"><button class="name" type="button" data-open="1">${esc(s.last_name)}, ${esc(s.first_name)}</button>${s.waitlist ? `<span class="flag wl">Waitlist</span>` : ""}
        <div class="sub">${esc(leadSub(s))}</div><div class="sub">${[s.email, s.phone].filter(Boolean).map(esc).join(" · ")}</div></div></div>
    <div class="mc-state">${nextStep(s)}</div>
    <div class="mg"><div class="mt-row">
      <div class="mt"><span class="pw-wrap">${payCell(s, "registration", true)}</span><span class="mt-l">Registration</span></div>
      ${FOLLOWUPS.map(([k, l]) => `<div class="mt"><span class="pw-wrap">${fuButton(s, k, l)}</span><span class="mt-l">${esc(l.replace("Follow-up", "Email"))}</span></div>`).join("")}
    </div></div>
    ${s.notes ? `<p class="mc-note">${esc(s.notes)}</p>` : ""}
    <div class="acts"><button type="button" data-open="notes">${s.notes ? "Edit note" : "Add note"}</button><button type="button" data-open="history">History</button></div>
  </article>`;
}
/* ---------------- Email: templates, rich editor, composer ----------------
   Templates live in public.email_templates (shared by all staff). The tracker doesn't send email yet: staff copy the
   formatted email into Gmail (formatting and images survive the paste) or open a Gmail draft (plain text).
   Automatic emails are switched on or off per template; they start once a sending account is connected. */
const AUTO_EMAILS = {
  followup_1: { when: "To unpaid leads, 1 day after they sign up", field: "followup_1_at" },
  followup_2: { when: "To unpaid leads, 3 days after Follow-up 1", field: "followup_2_at" },
  followup_3: { when: "To unpaid leads, 7 days after Follow-up 2", field: "followup_3_at" },
  welcome: { when: "When a student's first payment is recorded" },
  start_reminder: { when: "Days before the student's start date", days: true },
  missing_reqs: { when: "To paid students still missing requirements, days before their start date", days: true },
  cert_283b: { when: "When an admin releases the student's Final 283B in strmera" }
};
const PROFILE_EMAILS = [["packet", "Packet"], ["welcome_letter", "Welcome Letter"]];   // buttons in the student profile
const AUTO_ORDER = ["followup_1", "followup_2", "followup_3", "welcome", "start_reminder", "missing_reqs", "cert_283b"];
const EMAIL_FIELDS = [["first_name", "First name"], ["last_name", "Last name"], ["program", "Program"], ["start_date", "Start date"], ["schedule", "Weekday/weekend"],
  ["site", "Clinical site"], ["registration", "Registration fee"], ["balance", "Balance owed"], ["missing_requirements", "Missing requirements"], ["email", "Student email"], ["phone", "Student phone"], ["staff_name", "Your name"],
  ["full_name", "Full name"], ["clinical_preference", "Clinical schedule (Weekday/Weekend)"], ["clinical_location", "Clinical location"], ["docs_due", "Documents due (6 days after start)"], ["onboarding_link", "Onboarding link"], ["minor_waiver_section", "Minor Waiver item (only for students under 18)"], ["end_date", "End date"], ["classroom_link", "Google Classroom link (per class)"], ["class_code", "Google Classroom class code (per class)"], ["classroom_section", "Google Classroom box (link + code, per class)"]];
const FONTS = ["Arial", "Georgia", "Helvetica", "Tahoma", "Times New Roman", "Trebuchet MS", "Verdana", "Courier New"];
const SIZES = [["1", "Tiny"], ["2", "Small"], ["3", "Normal"], ["4", "Medium"], ["5", "Large"], ["6", "Huge"]];
function clean(html) {
  if (!window.DOMPurify) return String(html || "").replace(/<script[\s\S]*?<\/script>/gi, "").replace(/\son\w+="[^"]*"/gi, "");
  return DOMPurify.sanitize(String(html || ""), { USE_PROFILES: { html: true }, FORBID_TAGS: ["style", "form", "input", "button"], ADD_ATTR: ["target"] });
}
function htmlToText(html) {
  const d = document.createElement("div");
  d.innerHTML = String(html || "").replace(/<br\s*\/?>/gi, "\n").replace(/<\/(p|div|li|h\d)>/gi, "\n").replace(/<li[^>]*>/gi, "• ");
  return d.textContent.replace(/\n{3,}/g, "\n\n").trim();
}
function emailValues(s) {
  const onboarding = (S.settings.onboarding_link && S.settings.onboarding_link.url) || "";
  if (!s) return { staff_name: (S.me && S.me.full_name) || "The CAL ACE team", onboarding_link: onboarding };
  const c = cohortOf(s), reg = num(plan(s).registration), site = siteOf(s), m = moneyOf(s);
  const missing = reqsFor(s).filter(([k]) => k !== "skills_checklist" && !s[k]).map(([, l]) => l);
  return { first_name: s.first_name || "", last_name: s.last_name || "", program: lab(PROGRAMS, s.program), start_date: c ? fmtDate(c.start_date) : "soon",
    schedule: s.schedule === "weekend" ? "weekend" : s.schedule === "weekday" ? "weekday" : "", site: site ? site.short_name : "your clinical site",
    registration: reg > 0 ? money(reg) : "", balance: money(m.balance), missing_requirements: missing.length ? missing.join(", ") : "nothing — you're all set",
    email: s.email || "", phone: s.phone || "", staff_name: (S.me && S.me.full_name) || "The CAL ACE team",
    full_name: [s.first_name, s.last_name].filter(Boolean).join(" "),
    clinical_preference: s.schedule === "weekend" ? "Weekend" : s.schedule === "weekday" ? "Weekday" : "To be confirmed",
    clinical_location: site ? (site.name || site.short_name) + (site.city && !(site.name || "").includes(site.city) ? ", " + site.city : "") : "To be assigned",
    docs_due: c ? new Date(new Date(c.start_date + "T00:00:00").getTime() + 6 * 864e5).toLocaleDateString("en-US", { weekday: "long", month: "long", day: "numeric", year: "numeric" }) : "6 days after your start date",
    end_date: c ? fmtDate(endOf(s)) : "to be confirmed",
    classroom_link: (classroomFor(s) || {}).link || "will be shared by your instructor", class_code: (classroomFor(s) || {}).code || "will be shared by your instructor",
    onboarding_link: onboarding };
}
// Fill {fields}. In HTML, values are escaped; with no student (a group email) fields are left as written.
// {minor_waiver_section}: a whole block that appears only for students under 18 on their start date (empty for everyone else).
const MINOR_WAIVER_URL = "https://pdf.ac/wDbZB9Ak7";
const MINOR_WAIVER_HTML = `<div style="background:#FFF6DB;border-left:4px solid #E9A23B;border-radius:8px;padding:12px 16px;margin:20px 0">
<p style="margin:0 0 8px;font-weight:700;color:#8A5A00">4. Minor Waiver (students under 18)</p>
<p style="margin:0"><b>Sign the Minor Waiver form:</b> <a href="${MINOR_WAIVER_URL}"><b>${MINOR_WAIVER_URL}</b></a></p></div>`;
// {classroom_section}: the class's Google Classroom link and code, or a note that the instructor will share them.
function classroomHtml(s, html) {
  const r = classroomFor(s) || {}, link = /^https?:\/\//i.test(r.link || "") ? r.link.trim() : "", code = (r.code || "").trim();
  if (!html) return link || code ? `Google Classroom: ${link || "link to follow"}  Class code: ${code || "to follow"}` : "Your Google Classroom link and class code will be shared by your instructor.";
  const rows = link || code
    ? `<p style="margin:0">Classroom link: ${link ? `<a href="${esc(link)}"><b>${esc(link)}</b></a>` : "<b>to follow</b>"}<br>Class code: <b style="font-size:16px;letter-spacing:1px">${esc(code || "to follow")}</b></p>`
    : `<p style="margin:0">Your class's Google Classroom link and class code will be shared by your instructor before your first day.</p>`;
  return `<div style="background:#E8F0FE;border-left:4px solid #1A73E8;border-radius:8px;padding:12px 16px;margin:16px 0">
<p style="margin:0 0 8px;font-weight:700;color:#174EA6">YOUR GOOGLE CLASSROOM</p>${rows}</div>`;
}
function fillEmail(text, s, html) {
  const v = emailValues(s);
  return String(text || "").replace(/\{(\w+)\}/g, (m, k) => {
    if (k === "minor_waiver_section") return !s ? m : isMinor(s) ? (html ? MINOR_WAIVER_HTML : "Sign the Minor Waiver form: " + MINOR_WAIVER_URL) : "";
    if (k === "classroom_section") return !s ? m : classroomHtml(s, html);
    return (k in v && (s || k === "staff_name")) ? (html ? esc(v[k]) : v[k]) : m;
  }).replace(/ {2,}/g, " ");
}
function tplByKey(k) { return (S.templates || []).find(t => t.auto_key === k) || null; }

/* ---------------- Welcome Letter PDF ----------------
   assets/welcome-letter.pdf is the school's letter with {{blanks}}. The tracker covers each blank with its own background
   colour and writes the student's details in the same font, size and colour, so the design and links stay as they are. */
function classroomFor(s) {
  if (!s || !s.cohort_id || !s.site_id || !s.schedule) return null;
  return (S.classrooms || []).find(c => c.cohort_id === s.cohort_id && c.site_id === s.site_id && c.schedule === s.schedule) || null;
}
function classLabel(s) {
  const c = cohortOf(s), site = siteOf(s);
  return [c ? fmtDate(c.start_date) : "No start date", site ? site.short_name || site.name : "no clinical site", s.schedule === "weekend" ? "Weekend" : s.schedule === "weekday" ? "Weekday" : "no schedule"].join(" · ");
}
const longDay = iso => iso ? new Date(iso + "T00:00:00").toLocaleDateString("en-US", { month: "long", day: "numeric", year: "numeric" }) : "";
let pdfLibLoading = null;
function loadPdfLib() {
  if (window.PDFLib) return Promise.resolve(window.PDFLib);
  return pdfLibLoading || (pdfLibLoading = new Promise((ok, no) => {
    const el = document.createElement("script"); el.src = "https://cdnjs.cloudflare.com/ajax/libs/pdf-lib/1.17.1/pdf-lib.min.js";
    el.onload = () => ok(window.PDFLib); el.onerror = () => { pdfLibLoading = null; no(new Error("Couldn't load the PDF tool. Check the connection and try again.")); };
    document.head.appendChild(el);
  }));
}
let letterBytes = null;
async function builtinLetterPdf(s, room) {   // the original Welcome_Letter_Premium.pdf, with each blank mapped by hand
  const { PDFDocument, StandardFonts, rgb, PDFName, PDFString } = await loadPdfLib();
  if (!letterBytes) { const r = await fetch("assets/welcome-letter.pdf"); if (!r.ok) throw new Error("Couldn't load the Welcome Letter file."); letterBytes = await r.arrayBuffer(); }
  const doc = await PDFDocument.load(letterBytes);
  const bold = await doc.embedFont(StandardFonts.TimesRomanBold), reg = await doc.embedFont(StandardFonts.TimesRoman);
  const hex = h => rgb(parseInt(h.slice(1, 3), 16) / 255, parseInt(h.slice(3, 5), 16) / 255, parseInt(h.slice(5, 7), 16) / 255);
  // Standard PDF fonts only know Western characters: drop accents rather than fail on a name like "Nguyễn".
  const safe = t => String(t || "").normalize("NFKD").replace(/[̀-ͯ]/g, "").replace(/[^\x20-\x7e -ÿ–—‘’“”]/g, "");
  const pages = doc.getPages();
  const c = cohortOf(s), site = siteOf(s);
  const start = c ? longDay(c.start_date) : "To be confirmed";
  const wkEnd = c ? longDay(cohortEnd(c, "weekday")) : "", weEnd = c ? longDay(c.weekend_end || cohortEnd(c, "weekend")) : "";
  const name = safe([s.first_name, s.last_name].filter(Boolean).join(" "));
  // Cover a blank (x, baseline y, size, width of the original text) and write new text there, shrinking it to fit `max` if needed.
  const put = (p, o) => {
    const pg = pages[p - 1], f = o.bold ? bold : reg, text = safe(o.text);
    pg.drawRectangle({ x: o.x - 1.5, y: o.y - o.size * 0.28, width: (o.cover || o.w) + 3, height: o.size * 1.12, color: hex(o.bg || "#ffffff") });
    let size = o.size; const max = o.max || o.w; while (size > 7 && f.widthOfTextAtSize(text, size) > max) size -= 0.25;
    const w = f.widthOfTextAtSize(text, size), x = o.center ? o.center - w / 2 : o.x;
    pg.drawText(text, { x, y: o.y, size, font: f, color: hex(o.color || "#2a2a2a") });
    if (o.link) {
      pg.drawLine({ start: { x, y: o.y - 1.2 }, end: { x: x + w, y: o.y - 1.2 }, thickness: 0.6, color: hex(o.color) });
      const annot = doc.context.register(doc.context.obj({ Type: "Annot", Subtype: "Link", Rect: [x, o.y - 3, x + w, o.y + size], Border: [0, 0, 0],
        A: { Type: "Action", S: "URI", URI: PDFString.of(o.link) } }));
      const annots = pg.node.lookup(PDFName.of("Annots"));
      if (annots) annots.push(annot); else pg.node.set(PDFName.of("Annots"), doc.context.obj([annot]));
    }
  };
  // Page 1: cohort line, student box, greeting, first paragraph.
  put(1, { x: 115.1, y: 610.2, size: 12.5, w: 381.7, max: 500, center: 305.95, bold: true, color: "#1e6f9e", text: `${start} Cohort  |  Nurse Assistant Training Program (NATP)` });
  const cell = { size: 12, bold: true, bg: "#f6f9fb", color: "#143d63" };
  put(1, { ...cell, x: 55.6, y: 580, w: 150.3, max: 245, text: name || "Student" });
  put(1, { ...cell, x: 311.4, y: 580, w: 93.1, max: 245, text: start });
  put(1, { ...cell, x: 55.6, y: 549.1, w: 243.3, max: 245, text: c ? `${start} – ${wkEnd}` : "To be confirmed" });
  put(1, { ...cell, x: 311.4, y: 549.1, w: 213, max: 245, text: c ? `${start} – ${weEnd}` : "To be confirmed" });
  put(1, { x: 51.8, y: 503.6, size: 12, w: 128.2, max: 480, bold: true, text: `Dear ${safe(s.first_name) || "Student"},` });
  put(1, { x: 51.8, y: 454, size: 12.5, w: 487.9, max: 505, text: `we are pleased to officially welcome you to the ${start} Cohort of the Nurse Assistant` });
  // Page 2: the Google Classroom row.
  const where = site ? (site.name || site.short_name) : "Clinical site to be assigned";
  const when = s.schedule === "weekend" ? "Weekend Clinical" : s.schedule === "weekday" ? "Weekday Clinical" : "Schedule to be confirmed";
  put(2, { x: 195.9, y: 216.4, size: 12, w: 318.4, max: 350, text: `${where} – ${when}` });
  const link = room && /^https?:\/\//i.test(room.link || "") ? room.link.trim() : "";
  put(2, { x: 195.9, y: 202.6, size: 12, w: 131.1, max: 350, text: link || "Link will be shared by your instructor", color: link ? "#1155cc" : "#2a2a2a", link: link || null });
  put(2, { x: 195.9, y: 188.8, size: 12, w: 159.7, max: 350, text: `Class Code: ${(room && room.code) || "will be shared by your instructor"}` });
  // Page 8: closing line, which ran onto a second line in the original.
  const lead = "Once again, welcome to the CAL ACE CNA Program. We look forward to seeing you on";
  const one = `${lead} ${start}.`;
  if (reg.widthOfTextAtSize(one, 12.5) <= 505) { put(8, { x: 51.8, y: 399.2, size: 12.5, w: 499.8, max: 505, text: one }); put(8, { x: 51.8, y: 384.1, size: 12.5, w: 47, text: "" }); }
  else { put(8, { x: 51.8, y: 399.2, size: 12.5, w: 499.8, max: 505, text: lead }); put(8, { x: 51.8, y: 384.1, size: 12.5, w: 47, max: 505, text: `${start}.` }); }
  doc.setTitle(`Welcome Letter – ${name}`);
  return doc.save();
}
/* ---------------- Uploaded letter PDF: blanks are found by themselves ----------------
   Staff upload any PDF with blanks written like {{FIRST_NAME}} or {{START DATE}} (Email Templates › Welcome Letter).
   For each student the tracker reads the PDF's text, finds every blank (also when a blank breaks across two lines),
   covers it in the colour behind it and writes the value in the same size, weight and colour. */
const normKey = k => String(k || "").toUpperCase().replace(/[^A-Z0-9]+/g, " ").trim();
const LETTER_FIELDS = (() => {
  const when = s => s.schedule === "weekend" ? "Weekend" : s.schedule === "weekday" ? "Weekday" : "To be confirmed";
  const site = s => { const x = siteOf(s); return x ? String(x.name || x.short_name).replace(/^Group\s+/i, "").replace(/\s+-\s+[^-]+$/, "").trim() : "To be assigned"; };
  const start = s => { const c = cohortOf(s); return c ? longDay(c.start_date) : "To be confirmed"; };
  const list = [
    [["STUDENT FULL NAME", "FULL NAME", "STUDENT NAME", "NAME"], "Full name", s => [s.first_name, s.last_name].filter(Boolean).join(" ")],
    [["FIRST NAME", "FIRSTNAME"], "First name", s => s.first_name || ""],
    [["LAST NAME", "LASTNAME"], "Last name", s => s.last_name || ""],
    [["START DATE", "OFFICIAL START", "START"], "Start date", start],
    [["WEEKDAY END DATE", "WEEKDAY END"], "Weekday end date", s => { const c = cohortOf(s); return c ? longDay(cohortEnd(c, "weekday")) : "To be confirmed"; }],
    [["WEEKEND END DATE", "WEEKEND END"], "Weekend end date", s => { const c = cohortOf(s); return c ? longDay(c.weekend_end || cohortEnd(c, "weekend")) : "To be confirmed"; }],
    [["END DATE"], "Student's end date", s => endOf(s) ? longDay(endOf(s)) : "To be confirmed"],
    [["CLINICAL LOCATION AND CLINICAL PREFERENCE", "CLINICAL LOCATION AND PREFERENCE"], "Site and schedule", s => `${site(s)} – ${when(s)} Clinical`],
    [["CLINICAL LOCATION", "CLINICAL SITE", "CLINICAL FACILITY", "FACILITY", "SITE"], "Clinical site", site],
    [["CLINICAL ADDRESS", "FACILITY ADDRESS", "SITE ADDRESS", "CLINICAL SITE ADDRESS"], "Clinical site address", s => (siteOf(s) || {}).address || ""],
    [["CLINICAL PREFERENCE", "CLINICAL SCHEDULE", "SCHEDULE"], "Weekday or weekend", when],
    [["CLASSROOM LINK", "GOOGLE CLASSROOM LINK", "CLASSROOM URL"], "Google Classroom link", (s, room) => (room && /^https?:\/\//i.test(room.link || "") ? room.link.trim() : "Link will be shared by your instructor"), { link: true }],
    [["CLASS CODE", "CLASSROOM CODE"], "Class code", (s, room) => (room && room.code) || "will be shared by your instructor"],
    [["PROGRAM"], "Program", s => lab(PROGRAMS, s.program)],
    [["EMAIL", "STUDENT EMAIL"], "Email", s => s.email || ""],
    [["PHONE", "STUDENT PHONE"], "Phone", s => s.phone || ""],
    [["STUDENT ID"], "Student ID", s => s.student_code || ""],
    [["TODAY", "DATE", "LETTER DATE"], "Today's date", () => longDay(ISO_TODAY)],
  ];
  const map = new Map(); list.forEach(([keys, label, fn, o]) => keys.forEach(k => map.set(k, { label, fn, link: !!(o && o.link) }))); return map;
})();
const BLANK_RE = /\{\{?\s*([A-Za-z][A-Za-z0-9_ ]*?)\s*\}\}?/g;
let pdfjsLib = null;
async function loadPdfJs() {
  if (pdfjsLib) return pdfjsLib;
  const m = await import("https://cdn.jsdelivr.net/npm/pdfjs-dist@4.4.168/build/pdf.min.mjs");
  m.GlobalWorkerOptions.workerSrc = "https://cdn.jsdelivr.net/npm/pdfjs-dist@4.4.168/build/pdf.worker.min.mjs";
  return (pdfjsLib = m);
}
// Groups the PDF's text pieces into blanks: a piece with an unclosed "{{" takes the next pieces, and a stray "{" joins the next one.
async function findBlanks(bytes) {
  const pdfjs = await loadPdfJs(), doc = await pdfjs.getDocument({ data: bytes.slice() }).promise, out = [];
  for (let p = 1; p <= doc.numPages; p++) {
    const page = await doc.getPage(p), tc = await page.getTextContent(), items = tc.items.filter(i => i.str && i.str.length);
    for (let i = 0; i < items.length; i++) {
      let unit = [items[i]], text = items[i].str;
      const open = t => (t.match(/\{\{/g) || []).length > (t.match(/\}\}/g) || []).length;
      while ((open(text) || /^\s*\{+\s*$/.test(text)) && i + 1 < items.length && unit.length < 4) { i++; unit.push(items[i]); text += (/\s$/.test(text) || /^\s/.test(items[i].str) || /\{$/.test(text) ? "" : " ") + items[i].str; }
      if (!/[{}]/.test(text)) continue;
      const keys = []; text.replace(BLANK_RE, (m, k) => { keys.push(normKey(k)); return m; });
      if (keys.length) out.push({ page: p, page_obj: page, items: unit, text, keys, fonts: unit.map(it => it.fontName), styles: tc.styles });
    }
  }
  return { doc, blanks: out };
}
async function uploadedLetterPdf(s, room, cfg) {
  const { PDFDocument, StandardFonts, rgb, PDFName, PDFString } = await loadPdfLib();
  const r = await fetch(cfg.url); if (!r.ok) throw new Error("Couldn't load the uploaded letter PDF.");
  const bytes = new Uint8Array(await r.arrayBuffer());
  const { blanks } = await findBlanks(bytes);
  const out = await PDFDocument.load(bytes), pages = out.getPages();
  const fonts = { tb: await out.embedFont(StandardFonts.TimesRomanBold), tr: await out.embedFont(StandardFonts.TimesRoman), hb: await out.embedFont(StandardFonts.HelveticaBold), hr: await out.embedFont(StandardFonts.Helvetica) };
  const safe = t => String(t || "").normalize("NFKD").replace(/[̀-ͯ]/g, "").replace(/[^\x20-\x7e -ÿ–—‘’“”]/g, "");
  const canvases = new Map(), S2 = 2;
  const pageCanvas = async (b) => {   // the page drawn once, to read the colours behind and of each blank
    if (canvases.has(b.page)) return canvases.get(b.page);
    const vp = b.page_obj.getViewport({ scale: S2 }), c = document.createElement("canvas"); c.width = vp.width; c.height = vp.height;
    await b.page_obj.render({ canvasContext: c.getContext("2d", { willReadFrequently: true }), viewport: vp }).promise;
    const v = { ctx: c.getContext("2d", { willReadFrequently: true }), h: vp.height / S2 }; canvases.set(b.page, v); return v;
  };
  for (const b of blanks) {
    let link = null;
    const text = safe(b.text.replace(BLANK_RE, (m, k) => { const f = LETTER_FIELDS.get(normKey(k)); if (!f) return m; const v = f.fn(s, room); if (f.link && /^https?:/i.test(v)) link = v; return v; }));
    if (text === safe(b.text)) continue;   // only unknown blanks: leave them as they are
    const pg = pages[b.page - 1], { width: pw } = pg.getSize(), first = b.items[0], tx = first.transform;
    const size = Math.hypot(tx[2], tx[3]) || 12, x = tx[4], y = tx[5];
    const cv = await pageCanvas(b), px = (X, Y) => cv.ctx.getImageData(Math.max(0, Math.round(X * S2)), Math.max(0, Math.round((cv.h - Y) * S2)), 1, 1).data;
    const bgPx = px(x - 1.5, y + size * 0.3), bg = rgb(bgPx[0] / 255, bgPx[1] / 255, bgPx[2] / 255);
    const area = cv.ctx.getImageData(Math.round(x * S2), Math.round((cv.h - y - size * 0.8) * S2), Math.max(1, Math.round(first.width * S2)), Math.max(1, Math.round(size * S2))).data;
    let dark = [40, 40, 40], best = 999; for (let i = 0; i < area.length; i += 4) { const t = area[i] + area[i + 1] + area[i + 2]; if (t < best) { best = t; dark = [area[i], area[i + 1], area[i + 2]]; } }
    let fname = ""; try { fname = String((b.page_obj.commonObjs.get(first.fontName) || {}).name || ""); } catch (e) {}
    const bold = /bold|black|heavy|semibold/i.test(fname), serif = /serif/.test((b.styles[first.fontName] || {}).fontFamily || "") && !/sans/i.test((b.styles[first.fontName] || {}).fontFamily || "");
    const font = serif ? (bold ? fonts.tb : fonts.tr) : (bold ? fonts.hb : fonts.hr);
    // Cover every piece of the blank's line(s).
    b.items.forEach(it => { const t2 = it.transform, sz = Math.hypot(t2[2], t2[3]) || size;
      pg.drawRectangle({ x: t2[4] - 1.5, y: t2[5] - sz * 0.28, width: it.width + 3, height: sz * 1.12, color: bg }); });
    const sameLine = b.items.filter(it => Math.abs(it.transform[5] - y) < 1).reduce((m, it) => Math.max(m, it.transform[4] + it.width), x);
    const centered = Math.abs((x + (sameLine - x) / 2) - pw / 2) < 8 && x > 60;
    const room2 = centered ? pw - 2 * 40 : Math.max(sameLine - x, pw - x - 40);
    let sz = size; while (sz > 6 && font.widthOfTextAtSize(text, sz) > room2) sz -= 0.25;
    const w = font.widthOfTextAtSize(text, sz), dx = centered ? pw / 2 - w / 2 : x;
    const color = rgb(dark[0] / 255, dark[1] / 255, dark[2] / 255);
    pg.drawText(text, { x: dx, y, size: sz, font, color });
    if (link) {
      pg.drawLine({ start: { x: dx, y: y - 1.2 }, end: { x: dx + w, y: y - 1.2 }, thickness: 0.6, color });
      const annot = out.context.register(out.context.obj({ Type: "Annot", Subtype: "Link", Rect: [dx, y - 3, dx + w, y + sz], Border: [0, 0, 0], A: { Type: "Action", S: "URI", URI: PDFString.of(link) } }));
      const annots = pg.node.lookup(PDFName.of("Annots")); if (annots) annots.push(annot); else pg.node.set(PDFName.of("Annots"), out.context.obj([annot]));
    }
  }
  out.setTitle(`Welcome Letter – ${safe([s.first_name, s.last_name].filter(Boolean).join(" "))}`);
  return out.save();
}
// Email Templates › Welcome Letter PDF: upload, check which blanks were found, preview, or go back to the original letter.
function letterPdfBox() {
  const cfg = S.settings.welcome_letter_pdf, admin = isAdmin();
  const known = (cfg && cfg.fields) || [], unknown = (cfg && cfg.unknown) || [];
  return `<div class="onb lpdf"><b>Welcome Letter PDF</b> <span class="small-note">Attached to the Welcome Letter email, filled in for each student.</span>
    <div class="lpdf-file">${icon("file")}<span><b>${esc(cfg ? cfg.name : "Original letter (Welcome_Letter_Premium.pdf)")}</b>
      <small>${cfg ? `Uploaded ${esc(fmtDate(String(cfg.at).slice(0, 10)))} by ${esc(cfg.by)} · ${known.length} ${known.length === 1 ? "blank" : "blanks"} found` : "Built in. Upload your own PDF to replace it."}</small></span></div>
    ${cfg ? `<div class="lpdf-tags">${known.map(k => `<span class="lpdf-tag ok">{{${esc(k)}}} → ${esc((LETTER_FIELDS.get(k) || {}).label || "")}</span>`).join("")}${unknown.map(k => `<span class="lpdf-tag bad" title="Not a field the tracker knows, so it stays as written">{{${esc(k)}}} not recognised</span>`).join("")}</div>` : ""}
    <div class="lpdf-acts">${admin ? `<button class="ghost" type="button" id="lpdf-up">${cfg ? "Upload a new PDF" : "Upload letter PDF"}</button><input type="file" id="lpdf-file" accept="application/pdf,.pdf" hidden>` : ""}
      <button class="ghost" type="button" id="lpdf-prev">Preview with a sample student</button>
      ${admin && cfg ? `<button class="linkish-ink" type="button" id="lpdf-reset">Use the original letter</button>` : ""}
      <button class="linkish-ink" type="button" id="lpdf-help">Which blanks can I use?</button></div>
    <div class="lpdf-help" id="lpdf-helpbox" hidden><p class="small-note">Type blanks in your PDF between double curly brackets, in capitals with spaces or underscores, for example <b>{{FIRST_NAME}}</b> or <b>{{START DATE}}</b>. Save the PDF with its text kept as text (not scanned or flattened).</p>
      <div class="lpdf-tags">${[...new Set([...LETTER_FIELDS.values()].map(f => f.label))].map(l => { const k = [...LETTER_FIELDS.entries()].find(([, f]) => f.label === l)[0]; return `<span class="lpdf-tag">{{${esc(k)}}} · ${esc(l)}</span>`; }).join("")}</div></div>
    ${admin ? "" : `<p class="small-note">Only admins can change the letter PDF.</p>`}</div>`;
}
function wireLetterPdfBox() {
  if (!$("lpdf-prev")) return;
  $("lpdf-help").onclick = () => { $("lpdf-helpbox").hidden = !$("lpdf-helpbox").hidden; };
  $("lpdf-prev").onclick = async () => {
    const b = $("lpdf-prev"), s = S.students.find(x => x.cohort_id && x.site_id && x.schedule && !x.withdrawn && cohortOf(x) && cohortEnd(cohortOf(x), x.schedule) >= ISO_TODAY) || S.students[0];
    if (!s) { toast("Add a student first to preview the letter."); return; }
    b.disabled = true; b.textContent = "Preparing…"; const win = window.open("", "_blank");
    try { const bytes = await welcomeLetterPdf(s, classroomFor(s)); const url = URL.createObjectURL(new Blob([bytes], { type: "application/pdf" })); if (win) win.location.href = url; else window.open(url, "_blank"); setTimeout(() => URL.revokeObjectURL(url), 120000); toast(`Filled in as ${s.first_name} ${s.last_name}.`); }
    catch (e) { if (win) win.close(); toast(e.message); }
    b.disabled = false; b.textContent = "Preview with a sample student";
  };
  if ($("lpdf-up")) { $("lpdf-up").onclick = () => $("lpdf-file").click(); $("lpdf-file").onchange = async e => {
    const f = e.target.files[0]; e.target.value = ""; if (!f) return;
    if (!/\.pdf$/i.test(f.name) && f.type !== "application/pdf") { toast("Choose a PDF file."); return; }
    const b = $("lpdf-up"); b.disabled = true; b.textContent = "Reading the PDF…";
    try {
      const { blanks } = await findBlanks(new Uint8Array(await f.arrayBuffer()));
      const keys = [...new Set(blanks.flatMap(x => x.keys))], fields = keys.filter(k => LETTER_FIELDS.has(k)), unknown = keys.filter(k => !LETTER_FIELDS.has(k));
      if (!keys.length && !(await askConfirm({ title: "No blanks found", text: "No blanks like {{FIRST_NAME}} were found in this PDF, so it would be sent the same for every student. Upload it anyway?", ok: "Upload anyway" }))) { b.disabled = false; b.textContent = "Upload a new PDF"; return; }
      b.textContent = "Uploading…";
      const up = await uploadAsset(f, "letters");
      const value = { url: up.url, path: up.path, name: f.name, fields, unknown, by: S.me.email, at: new Date().toISOString() };
      const { error } = await sb.from("settings").upsert({ key: "welcome_letter_pdf", value }); if (error) throw error;
      S.settings.welcome_letter_pdf = value; renderTemplates();
      toast(`Letter uploaded: ${fields.length} ${fields.length === 1 ? "blank" : "blanks"} will be filled in${unknown.length ? `, ${unknown.length} not recognised` : ""}. Use Preview to check it.`);
    } catch (err) { toast(err.message || errText(err)); b.disabled = false; b.textContent = "Upload a new PDF"; }
  }; }
  if ($("lpdf-reset")) $("lpdf-reset").onclick = async e => {
    const b = e.target; if (b.dataset.sure !== "1") { b.dataset.sure = "1"; b.textContent = "Sure? Use the original letter"; return; }
    const { error } = await sb.from("settings").delete().eq("key", "welcome_letter_pdf"); if (error) { toast(errText(error)); return; }
    delete S.settings.welcome_letter_pdf; renderTemplates(); toast("The Welcome Letter uses the original letter again.");
  };
}
// The letter for a student: the uploaded PDF when there is one, otherwise the original letter.
async function welcomeLetterPdf(s, room) {
  const cfg = S.settings.welcome_letter_pdf;
  return cfg && cfg.url ? uploadedLetterPdf(s, room, cfg) : builtinLetterPdf(s, room);
}
function bytesToB64(bytes) { let s = ""; for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000)); return btoa(s); }
const letterName = s => `Welcome Letter - ${[s.first_name, s.last_name].filter(Boolean).join(" ").replace(/[\\/:*?"<>|]/g, "")}.pdf`;
const canClassroom = () => can("templates", 2) || can("cna", 2);
// In the Welcome Letter email: the filled-in PDF, and this student's class Google Classroom link and code (saved for the whole class).
function letterPanel(s) {
  const room = classroomFor(s) || {}, ready = s.cohort_id && s.site_id && s.schedule, edit = canClassroom() && ready;
  return `<div class="letter-box">
    <div class="lb-file">${icon("file")}<span><b>${esc(letterName(s))}</b><small>Attached. Your Welcome Letter, filled in for ${esc(s.first_name)}.</small></span><button class="ghost" type="button" id="lb-preview">Preview PDF</button></div>
    <p class="lb-h">Google Classroom for this class <small>${esc(classLabel(s))}</small></p>
    ${ready ? `<div class="fg">
      <div class="f w"><label for="lb-link">Classroom link</label><input id="lb-link" type="url" placeholder="https://classroom.google.com/c/…" value="${esc(room.link || "")}"${edit ? "" : " disabled"}></div>
      <div class="f"><label for="lb-code">Class code</label><input id="lb-code" type="text" placeholder="abc1234" value="${esc(room.code || "")}"${edit ? "" : " disabled"}></div>
      ${edit ? `<div class="f lb-save"><button class="primary" type="button" id="lb-save">Save for this class</button></div>` : ""}
    </div><p class="small-note">Saved once for everyone with the same start date, clinical site and schedule. Until it's saved, the letter and email say the link will be shared by the instructor.</p>`
    : `<p class="warn-note">Add a start date, clinical site and weekday/weekend to ${esc(s.first_name)}'s profile first, so the right Classroom link can be used.</p>`}
  </div>`;
}
// Templates page: every current or upcoming class (start date + site + weekday/weekend that has CNA students) and its Classroom.
function classroomListHtml() {
  const groups = new Map();
  S.students.forEach(s => {
    if (s.withdrawn || s.dropped || !["hybrid", "in_person"].includes(s.program) || !s.cohort_id || !s.site_id || !s.schedule) return;
    const c = cohortOf(s); if (!c || cohortEnd(c, s.schedule) < ISO_TODAY) return;
    const k = `${s.cohort_id}|${s.site_id}|${s.schedule}`;
    if (!groups.has(k)) groups.set(k, { k, s, start: c.start_date, n: 0 }); groups.get(k).n++;
  });
  const list = [...groups.values()].sort((a, b) => a.start.localeCompare(b.start) || classLabel(a.s).localeCompare(classLabel(b.s)));
  const edit = canClassroom();
  // One flip card per start date: the front shows the date and how many classes have their Classroom set; the back has the boxes.
  const byStart = new Map(); list.forEach(g => { if (!byStart.has(g.s.cohort_id)) byStart.set(g.s.cohort_id, []); byStart.get(g.s.cohort_id).push(g); });
  const cards = [...byStart.entries()].map(([cid, gs]) => {
    const c = S.cohorts.find(x => x.id === cid), set = gs.filter(g => { const r = classroomFor(g.s); return r && r.link; }).length, n = gs.reduce((t, g) => t + g.n, 0);
    const d = new Date(c.start_date + "T00:00:00"), soon = Math.round((d - new Date(ISO_TODAY + "T00:00:00")) / 864e5);
    const tone = set === gs.length ? "ok" : set ? "part" : "none";
    return `<div class="cr-card" data-crcard="${cid}">
      <div class="cr-inner">
        <button type="button" class="cr-face cr-front" data-crflip="${cid}" aria-label="Show Google Classroom links for ${esc(fmtDate(c.start_date))}">
          <span class="cr-mon">${esc(d.toLocaleDateString("en-US", { month: "short" }))}</span>
          <span class="cr-day">${d.getDate()}</span>
          <span class="cr-yr">${d.getFullYear()} · ${soon > 0 ? `starts in ${soon} day${soon === 1 ? "" : "s"}` : "in progress"}</span>
          <span class="cr-meta">${gs.length} ${gs.length === 1 ? "class" : "classes"} · ${n} ${n === 1 ? "student" : "students"}</span>
          <span class="cr-badge ${tone}">${set === gs.length ? "All links set" : `${set} of ${gs.length} links set`}</span>
          <span class="cr-hint">Click to ${edit ? "edit" : "view"} links</span>
        </button>
        <div class="cr-face cr-back" aria-hidden="true">
          <div class="cr-back-h"><b>${esc(fmtDate(c.start_date))}</b><button class="lnk" type="button" data-crflip="${cid}">Done</button></div>
          ${gs.map(g => { const r = classroomFor(g.s) || {}, site = siteOf(g.s); return `<div class="cr-row">
            <div class="cr-lbl"><b>${esc(site ? site.short_name || site.name : "")} · ${g.s.schedule === "weekend" ? "Weekend" : "Weekday"}</b><small>${g.n} ${g.n === 1 ? "student" : "students"}${r.updated_by ? " · saved by " + esc(r.updated_by) : ""}</small></div>
            <input type="url" data-crlink placeholder="https://classroom.google.com/c/…" aria-label="Classroom link" value="${esc(r.link || "")}"${edit ? "" : " disabled"}>
            <div class="cr-code"><input type="text" data-crcode placeholder="Class code" aria-label="Class code" value="${esc(r.code || "")}"${edit ? "" : " disabled"}>
            ${edit ? `<button class="ghost" type="button" data-crsave="${g.k}">Save</button>` : ""}</div></div>`; }).join("")}
        </div>
      </div></div>`;
  });
  return `<div class="onb"><b>Google Classroom for each class</b> <span class="small-note">Used in the Welcome Letter email and its PDF. Click a start date to set the link and code for each clinical site and schedule.</span>
    ${list.length ? `<div class="cr-list">${cards.join("")}</div>`
      : `<p class="small-note">No current or upcoming classes with students yet.</p>`}</div>`;
}
async function saveClassroom(s, link, code) {
  link = String(link || "").trim(); code = String(code || "").trim();
  if (link && !/^https?:\/\/\S+$/i.test(link)) throw new Error("The Classroom link should start with https://");
  const row = { cohort_id: s.cohort_id, site_id: s.site_id, schedule: s.schedule, link, code };
  const { data, error } = await sb.from("classrooms").upsert(row).select().single();
  if (error) throw new Error(/row-level/i.test(error.message) ? "You don't have permission to change Classroom links." : error.message);
  S.classrooms = (S.classrooms || []).filter(c => !(c.cohort_id === row.cohort_id && c.site_id === row.site_id && c.schedule === row.schedule)).concat(data);
  return data;
}
function wireLetterPanel(s, onSaved) {
  $("lb-preview").onclick = async () => {
    const b = $("lb-preview"); b.disabled = true; b.textContent = "Preparing…";
    const win = window.open("", "_blank");
    try {
      const bytes = await welcomeLetterPdf(s, classroomFor(s));
      const url = URL.createObjectURL(new Blob([bytes], { type: "application/pdf" }));
      if (win) win.location.href = url; else window.open(url, "_blank");
      setTimeout(() => URL.revokeObjectURL(url), 120000);
    } catch (e) { if (win) win.close(); toast(e.message); }
    b.disabled = false; b.textContent = "Preview PDF";
  };
  if ($("lb-save")) $("lb-save").onclick = async () => {
    const b = $("lb-save"); b.disabled = true;
    try { await saveClassroom(s, $("lb-link").value, $("lb-code").value); onSaved(); toast("Saved for this class. The email and letter now use it."); }
    catch (e) { toast(e.message); shake(b); }
    b.disabled = false;
  };
}

/* Rich text editor: fonts, sizes, bold/italic/underline, colour, lists, links, pasted or picked images, attachments. */
function editorHtml(id, html, atts) {
  return `<div class="rte" id="${id}">
    <div class="rte-bar" role="toolbar" aria-label="Formatting">
      <select data-cmd="fontName" aria-label="Font"><option value="">Font</option>${FONTS.map(f => `<option value="${f}" style="font-family:${f}">${f}</option>`).join("")}</select>
      <select data-cmd="fontSize" aria-label="Size"><option value="">Size</option>${SIZES.map(([v, l]) => `<option value="${v}">${l}</option>`).join("")}</select>
      <button type="button" data-cmd="bold" aria-label="Bold"><b>B</b></button><button type="button" data-cmd="italic" aria-label="Italic"><i>I</i></button><button type="button" data-cmd="underline" aria-label="Underline"><u>U</u></button>
      <label class="rte-color" title="Text colour"><span>A</span><input type="color" data-cmd="foreColor" value="#1e252d" aria-label="Text colour"></label>
      <button type="button" data-cmd="insertUnorderedList" aria-label="Bulleted list">• List</button><button type="button" data-cmd="insertOrderedList" aria-label="Numbered list">1. List</button>
      <button type="button" data-cmd="link" aria-label="Add link">Link</button>
      <button type="button" data-cmd="image" aria-label="Insert image">Image</button><button type="button" data-cmd="attach" aria-label="Attach file">Attach</button>
      <select data-cmd="field" aria-label="Insert a field"><option value="">Insert field</option>${EMAIL_FIELDS.map(([k, l]) => `<option value="{${k}}">${l}</option>`).join("")}</select>
      <button type="button" data-cmd="removeFormat" aria-label="Clear formatting">Clear</button>
      <input type="file" class="rte-img" accept="image/*" hidden><input type="file" class="rte-file" multiple hidden>
    </div>
    <div class="rte-body" contenteditable="true" spellcheck="true">${clean(html)}</div>
    <div class="rte-atts"></div><span class="rte-busy small-note" hidden>Uploading…</span>
  </div>`;
}
async function uploadAsset(file, folder) {
  if (file.size > 10 * 1024 * 1024) throw new Error(`${file.name || "That file"} is over 10 MB.`);
  const ext = ((file.name || "").match(/\.[A-Za-z0-9]{1,6}$/) || [""])[0].toLowerCase() || (file.type === "image/png" ? ".png" : file.type === "image/jpeg" ? ".jpg" : "");
  const path = `${folder}/${crypto.randomUUID()}${ext}`;
  const { error } = await sb.storage.from("email-assets").upload(path, file, { contentType: file.type || undefined, upsert: false });
  if (error) throw error;
  return { url: sb.storage.from("email-assets").getPublicUrl(path).data.publicUrl, path, name: file.name || "image" + ext, size: file.size };
}
// Wires an editor and returns { html(), atts() }.
function wireEditor(id, atts) {
  const root = $(id), body = root.querySelector(".rte-body"), busy = root.querySelector(".rte-busy");
  let files = (atts || []).slice(), saved = null;
  const keep = () => { const s = getSelection(); if (s.rangeCount && body.contains(s.anchorNode)) saved = s.getRangeAt(0).cloneRange(); };
  const back = () => { body.focus(); if (saved) { const s = getSelection(); s.removeAllRanges(); s.addRange(saved); } };
  body.addEventListener("keyup", keep); body.addEventListener("mouseup", keep); body.addEventListener("blur", keep);
  const drawAtts = () => {
    root.querySelector(".rte-atts").innerHTML = files.map((f, i) => `<span class="rte-att"><a href="${esc(f.url)}" target="_blank" rel="noopener">${esc(f.name)}</a> <small>${fileSize(f.size)}</small><button type="button" data-rmatt="${i}" aria-label="Remove ${esc(f.name)}">×</button></span>`).join("");
  };
  drawAtts();
  root.querySelector(".rte-atts").addEventListener("click", e => { const b = e.target.closest("[data-rmatt]"); if (b) { files.splice(+b.dataset.rmatt, 1); drawAtts(); } });
  const insertImages = async list => {
    busy.hidden = false;
    try { for (const f of list) { const a = await uploadAsset(f, "images"); back(); document.execCommand("insertHTML", false, `<img src="${esc(a.url)}" alt="" style="max-width:100%">`); keep(); } }
    catch (e) { toast("Couldn't add the image: " + errText(e)); }
    busy.hidden = true;
  };
  body.addEventListener("paste", e => {
    const imgs = [...(e.clipboardData ? e.clipboardData.files : [])].filter(f => /^image\//.test(f.type));
    if (imgs.length) { e.preventDefault(); keep(); insertImages(imgs); return; }
    const h = e.clipboardData && e.clipboardData.getData("text/html");
    if (h) { e.preventDefault(); document.execCommand("insertHTML", false, clean(h)); }   // keep formatting, drop anything unsafe
  });
  body.addEventListener("drop", e => { const imgs = [...(e.dataTransfer ? e.dataTransfer.files : [])].filter(f => /^image\//.test(f.type)); if (imgs.length) { e.preventDefault(); insertImages(imgs); } });
  root.querySelector(".rte-bar").addEventListener("mousedown", e => { if (e.target.closest("button")) e.preventDefault(); });   // keep the text selected
  root.querySelector(".rte-bar").addEventListener("click", e => {
    const b = e.target.closest("button[data-cmd]"); if (!b) return;
    const cmd = b.dataset.cmd;
    if (cmd === "image") { keep(); root.querySelector(".rte-img").click(); return; }
    if (cmd === "attach") { root.querySelector(".rte-file").click(); return; }
    if (cmd === "link") { keep(); askText({ title: "Add a link", label: "Link address", placeholder: "https://…", rows: 1, ok: "Add link", need: "Enter the link address." }).then(u => { if (u && /^(https?:|mailto:)/i.test(u)) { back(); document.execCommand("createLink", false, u); } else if (u) toast("Links must start with https:// or mailto:"); }); return; }
    back(); document.execCommand(cmd, false, null); keep();
  });
  root.querySelector(".rte-bar").addEventListener("change", e => {
    const el = e.target, cmd = el.dataset.cmd; if (!cmd || el.type === "file") return;
    if (cmd === "field") { if (el.value) { back(); document.execCommand("insertText", false, el.value); keep(); } el.value = ""; return; }
    if (!el.value) return;
    back(); document.execCommand("styleWithCSS", false, cmd !== "fontSize"); document.execCommand(cmd, false, el.value); keep();
    if (el.tagName === "SELECT") el.value = "";
  });
  root.querySelector(".rte-img").addEventListener("change", e => { const l = [...e.target.files]; e.target.value = ""; if (l.length) insertImages(l); });
  root.querySelector(".rte-file").addEventListener("change", async e => {
    const l = [...e.target.files]; e.target.value = ""; busy.hidden = false;
    try { for (const f of l) files.push(await uploadAsset(f, "attachments")); } catch (er) { toast("Couldn't attach: " + errText(er)); }
    busy.hidden = true; drawAtts();
  });
  return { html: () => clean(body.innerHTML), atts: () => files.slice(), set: (h, a) => { body.innerHTML = clean(h); if (a) { files = a.slice(); drawAtts(); } } };
}
async function copyRich(subject, html, atts) {
  const attHtml = (atts || []).length ? `<p>Attachments:<br>${atts.map(a => `<a href="${esc(a.url)}">${esc(a.name)}</a>`).join("<br>")}</p>` : "";
  const full = html + attHtml, text = htmlToText(full);
  try {
    if (window.ClipboardItem) await navigator.clipboard.write([new ClipboardItem({ "text/html": new Blob([full], { type: "text/html" }), "text/plain": new Blob([text], { type: "text/plain" }) })]);
    else await navigator.clipboard.writeText(text);
    toast("Email copied with its formatting. Paste it into the Gmail message, and copy the subject separately.");
  } catch (e) { toast("Couldn't copy. Select the message and copy it instead."); }
}
function gmailUrl(to, subject, html, bcc) {
  return "https://mail.google.com/mail/?view=cm&fs=1" + (to ? "&to=" + encodeURIComponent(to) : "") + (bcc ? "&bcc=" + encodeURIComponent(bcc) : "")
    + "&su=" + encodeURIComponent(subject) + "&body=" + encodeURIComponent(htmlToText(html));
}

/* Composer: used for one-off emails (to ticked students or anyone) and for the lead follow-up preview. */
let mailCtx = null;
function studentByEmail(e, o, one) {
  e = String(e || "").trim().toLowerCase(); if (!e) return null;
  const m = s => s && String(s.email || "").trim().toLowerCase() === e;
  return ((o && o.people) || []).map(p => p.student).find(m) || (m(one) ? one : null) || S.students.find(m) || null;
}
function openComposer(o) {
  // o: { title, sub, to, bcc, subject, html, atts, student, templateId, followup: {id, k}, pickTemplate }
  mailCtx = o;
  const canSend = !!(S.drive && S.drive.can_send);
  const one = o.student || null, tpls = (S.templates || []).slice().sort((a, b) => a.name.localeCompare(b.name));
  const canEditTpl = can("templates", 2) && o.templateId;
  // From: the signed-in staff member's own work email (once connected) or the CAL ACE mailbox. The other one is copied automatically.
  const mine = canSend && S.drive.my_mailbox ? S.drive.my_mailbox.account : null, shared = canSend ? S.drive.send_account : null;
  let lastFrom = null; try { lastFrom = localStorage.getItem("calace.mailFrom"); } catch (e) {}
  const fromDefault = mine && (o.from || lastFrom || "mine") === "mine" ? "mine" : "shared";
  $("layer").innerHTML = `<div class="scrim" data-close="1"></div>
  <div class="drawer mail wide" role="dialog" aria-modal="true" aria-labelledby="dh-title">
    <div class="dh"><div><h2 id="dh-title">${esc(o.title || "New email")}</h2>${o.sub ? `<p>${esc(o.sub)}</p>` : ""}</div><button class="x" type="button" data-close="1" aria-label="Close">×</button></div>
    <div class="db">
      ${o.notice ? `<p class="warn-note">${esc(o.notice)}</p>` : ""}
      ${o.followup && one && !one.email ? `<p class="warn-note">There's no email address for this student. Add one in their card, or copy the message and send it another way.</p>` : ""}
      <section><div class="fg">
        ${o.pickTemplate ? sel("m-tpl", "Start from a template", "", [["", "Blank email"]].concat(tpls.map(t => [t.id, t.name])), "w") : ""}
        ${canSend ? `<div class="f w"><label for="m-from">From</label><div class="mail-from"><select id="m-from">${mine ? `<option value="mine"${fromDefault === "mine" ? " selected" : ""}>${esc(S.me.name || "Me")} · ${esc(mine)} (my work email)</option>` : ""}<option value="shared"${fromDefault === "shared" ? " selected" : ""}>CAL ACE · ${esc(shared || "school mailbox")}</option></select>${mine ? "" : `<button class="lnk" type="button" id="m-connect">Connect my work email</button>`}</div></div>` : ""}
        <div class="f w"><label for="m-to">${o.bcc != null ? (canSend ? "To: each student gets their own copy" : "Bcc (each student only sees their own address)") : "To"}</label><textarea id="m-to" class="mail-to" rows="2">${esc(o.bcc != null ? o.bcc : o.to || "")}</textarea></div>
        ${canSend ? `<div class="f w"><label for="m-cc">CC</label><div class="mail-cc"><span class="cc-auto" id="m-ccauto" title="Copied automatically so the school keeps a record"></span><input id="m-cc" type="text" placeholder="Add more people (optional)" value="${esc(o.cc || "")}"></div></div>
        <div class="f w"><label for="m-bcc">BCC</label><input id="m-bcc" type="text" placeholder="Optional" value=""></div>` : ""}
        ${field("m-subject", "Subject", o.subject || "", "text", "w")}
      </div>
      ${!one && !(canSend && o.bcc != null) && /\{\w+\}/.test((o.subject || "") + (o.html || "")) ? `<p class="small-note">Fields like {first_name} are filled in only when you email one student, or when you click Send for a group. Remove them before copying.</p>` : ""}
      ${o.letter && one ? letterPanel(one) : ""}
      <div class="f w" style="margin-top:10px"><label>Message</label>${editorHtml("m-ed", o.html || "", o.atts || [])}</div>
      <div class="mail-acts">${canSend ? `<button class="primary" type="button" id="m-send">Send</button><button class="ghost" type="button" id="m-test">Send test to me</button>` : ""}<button class="${canSend ? "ghost" : "primary"}" type="button" id="m-copy">Copy email</button><button class="ghost" type="button" id="m-gmail">Open in Gmail</button><button class="ghost" type="button" id="m-copyto">Copy addresses</button>
        ${canEditTpl ? `<button class="lnk" type="button" id="m-edit-tpl">Edit this template</button>` : ""}</div>
      <p class="small-note">${canSend ? `<b>Send</b> emails it from the address in From with the attachments, and copies the other CAL ACE address automatically${o.bcc != null ? "; each student gets their own copy, with fields like {first_name} filled in for them" : ""}${o.followup ? ", and marks the follow-up sent" : ""}. ` : ""}<b>Copy email</b> keeps fonts, colours and images for pasting into Gmail. <b>Open in Gmail</b> starts a plain-text draft.${canSend ? "" : " Attachments are added as links."}${o.followup && !canSend ? " After you send it, click <b>Mark as sent</b>." : ""}</p>
      <span class="err" id="m-err" hidden></span></section>
    </div>
    <div class="df">${o.followup ? `<button class="primary" type="button" id="m-sent">Mark as sent</button>` : ""}<button class="ghost" type="button" data-close="1">Close</button><span class="err" id="save-err" hidden></span></div>
  </div>`;
  const ed = wireEditor("m-ed", o.atts || []);
  if (o.letter && one) wireLetterPanel(one, () => { if (o.refill) { $("m-subject").value = o.refill.subject(); ed.set(o.refill.html()); } });
  const letterFiles = async s => o.letter && s ? [{ name: letterName(s), data: bytesToB64(await welcomeLetterPdf(s, classroomFor(s))) }] : undefined;
  const addr =() => $("m-to").value.split(/[,;\s]+/).map(x => x.trim()).filter(Boolean).join(", ");
  // CC follows From: my work email → CAL ACE is copied; CAL ACE → my work email is copied.
  const fromVal = () => $("m-from") ? $("m-from").value : "shared";
  const ccAuto = () => fromVal() === "mine" ? shared : (S.me && S.me.email);
  const drawCc = () => { const el = $("m-ccauto"); if (!el) return; const a = ccAuto(); el.hidden = !a; el.innerHTML = a ? `${esc(a)} <i>Automatic</i>` : ""; };
  const sendOpts = () => canSend ? { from: fromVal(), cc: $("m-cc").value, bcc: $("m-bcc").value } : {};
  drawCc();
  if ($("m-from")) $("m-from").onchange = () => { drawCc(); try { localStorage.setItem("calace.mailFrom", fromVal()); } catch (e) {} };
  if ($("m-connect")) $("m-connect").onclick = async () => { if (await askConfirm({ title: "Connect Google Drive", text: "You'll sign in with Google as " + (S.me && S.me.email) + " and come back to the tracker. This email draft will close. Continue?", ok: "Continue" })) connectDrive("mine"); };
  if ($("m-tpl")) $("m-tpl").onchange = e => {
    const t = tpls.find(x => String(x.id) === e.target.value);
    if (!t) { $("m-subject").value = ""; ed.set("", []); return; }
    $("m-subject").value = fillEmail(t.subject, one); ed.set(fillEmail(t.body_html, one, true), t.attachments || []);
  };
  $("m-copy").onclick = () => copyRich($("m-subject").value, ed.html(), ed.atts());
  // Send test to me: one copy to the signed-in staff member, filled in with a real student's details so fields can be checked.
  if ($("m-test")) $("m-test").onclick = async () => {
    const err = $("m-err"), b = $("m-test");
    const sample = one || ((o.people || []).map(p => p.student).find(Boolean)) || S.students.find(s => s.email && s.cohort_id && !s.withdrawn) || S.students[0] || null;
    const subject = $("m-subject").value.trim(); if (!subject) { err.hidden = false; err.textContent = "Add a subject."; return; }
    b.disabled = true; b.textContent = "Sending test…"; err.hidden = true;
    try {
      const r = await mailCall("send", { messages: [{ to: S.me.email, subject: "[Test] " + fillEmail(subject, sample), html: fillEmail(ed.html(), sample, true), student_id: null, kind: "test", files: await letterFiles(sample) }], attachments: ed.atts(), from: fromVal() });
      toast(`Test sent to ${S.me.email}` + (sample ? `, filled in as ${sample.first_name} ${sample.last_name}` : "") + ` (from ${r.from})`);
    } catch (e) { err.hidden = false; err.textContent = e.message; }
    b.disabled = false; b.textContent = "Send test to me";
  };
  if ($("m-send")) $("m-send").onclick = async () => {
    const err = $("m-err"), fail = m => { err.hidden = false; err.textContent = m; shake($("m-send")); };
    const subject = $("m-subject").value.trim(), html = ed.html(), list = addr().split(", ").filter(Boolean);
    if (!list.length) return fail("Add at least one email address.");
    if (!subject) return fail("Add a subject.");
    // Fields are filled per student. An address typed in To that belongs to a student counts as that student.
    const kind = o.kind || (o.followup ? o.followup.k.replace("_at", "") : "manual");
    const hasFields = /\{\w+\}/.test(subject + html);
    const perStudent = o.bcc != null || (hasFields && list.length > 1 && list.every(e => studentByEmail(e, o, one)));
    const messages = perStudent
      ? list.map(e => { const s = studentByEmail(e, o, one); return { to: e, subject: fillEmail(subject, s), html: fillEmail(html, s, true), student_id: s ? s.id : null, kind, template_id: o.templateId || null }; })
      : (() => { const s = list.length === 1 ? studentByEmail(list[0], o, one) : one; return [{ to: list.join(", "), subject: fillEmail(subject, s), html: fillEmail(html, s, true), student_id: s ? s.id : null, kind, template_id: o.templateId || null }]; })();
    if (messages.length > 100) return fail("Send at most 100 emails at a time. Tick fewer students.");
    const left = [...new Set(messages.flatMap(m => (m.subject + m.html).match(/\{\w+\}/g) || []))];
    const btn = $("m-send");
    if (left.length && btn.dataset.sure !== "fields") {
      btn.dataset.sure = "fields"; btn.textContent = "Send anyway?";
      return fail(`${left.join(", ")} can't be filled in because ${messages.length === 1 ? "this address isn't" : "some addresses aren't"} a student in the tracker, so ${left.length === 1 ? "it" : "they"} would be sent as written. Remove ${left.length === 1 ? "it" : "them"}, use Send test to me to check the wording, or click Send anyway.`);
    }
    if (messages.length > 1 && btn.dataset.sure !== "many" && btn.dataset.sure !== "fields") { btn.dataset.sure = "many"; btn.textContent = `Send ${messages.length} emails?`; return; }
    $("m-send").disabled = true; $("m-send").textContent = "Sending…"; err.hidden = true;
    try {
      if (o.letter) {   // each student gets their own filled-in letter
        $("m-send").textContent = "Preparing the letter…";
        for (const m of messages) { const s = S.students.find(x => x.id === m.student_id); if (!s) throw new Error("The Welcome Letter can only go to a student in the tracker."); m.files = await letterFiles(s); }
        $("m-send").textContent = "Sending…";
      }
      const r = await mailCall("send", { messages, attachments: ed.atts(), ...sendOpts() });
      if (o.followup && r.sent) { try { await updateStudent(o.followup.id, { [o.followup.k]: new Date().toISOString() }); } catch (e) {} }
      closeDrawer(); if (o.onSent) o.onSent();
      toast(`Sent ${r.sent} ${r.sent === 1 ? "email" : "emails"} from ${r.from}` + (r.cc ? `, CC ${r.cc}` : "") + (r.failed && r.failed.length ? `. ${r.failed.length} didn't go: ${r.failed.map(f => f.to + " (" + f.error + ")").slice(0, 3).join(", ")}` : ""));
    } catch (e) { btn.disabled = false; btn.textContent = "Send"; delete btn.dataset.sure; fail(e.message); }
  };
  $("m-gmail").onclick = () => { const a = addr(), atts = ed.atts(); const h = ed.html() + (atts.length ? "<p>Attachments:<br>" + atts.map(x => esc(x.name) + ": " + esc(x.url)).join("<br>") + "</p>" : "");
    window.open(o.bcc != null ? gmailUrl("", $("m-subject").value, h, a) : gmailUrl(a, $("m-subject").value, h), "_blank", "noopener"); };
  $("m-copyto").onclick = async () => { try { await navigator.clipboard.writeText(addr()); toast("Addresses copied"); } catch (e) { toast("Couldn't copy the addresses."); } };
  if ($("m-edit-tpl")) $("m-edit-tpl").onclick = () => { const id = o.templateId; closeDrawer(); S.page = "templates"; render(); openTemplate(id); };
  if ($("m-sent")) $("m-sent").onclick = async () => {
    const st = S.students.find(x => x.id === o.followup.id), key = o.followup.k, l = (FOLLOWUPS.find(x => x[0] === key) || [0, "Follow-up"])[1]; if (!st) return;
    $("m-sent").disabled = true;
    try {
      await updateStudent(st.id, { [key]: new Date().toISOString() });
      closeDrawer(); toast(`${l} email marked sent for ${st.first_name} ${st.last_name}`, () => updateStudent(st.id, { [key]: null }).then(() => toast("Change undone. The undo is logged too.")).catch(err => toast(errText(err))));
    } catch (e) { $("m-sent").disabled = false; const er = $("save-err"); er.hidden = false; er.textContent = errText(e); }
  };
  setTimeout(() => ($("m-tpl") || $("m-subject")).focus(), 50);
}
// Lead follow-up preview (from the Leads page boxes).
function openEmail(s, k) {
  const key = k.replace("_at", ""), t = tplByKey(key), l = FOLLOWUPS.find(x => x[0] === k)[1], nx = nextFollowup(s);
  openComposer({
    title: l + " email", sub: `To ${s.first_name} ${s.last_name}` + (nx && nx.k === k ? (nx.overdue ? " · overdue since " + fmtDate(nx.due, false) : nx.today ? " · due today" : " · due " + fmtDate(nx.due, false)) : ""),
    to: s.email || "", subject: t ? fillEmail(t.subject, s) : "", html: t ? fillEmail(t.body_html, s, true) : "", atts: t ? t.attachments : [],
    student: s, templateId: t ? t.id : null, followup: { id: s.id, k }
  });
}
// Compose to the ticked students (from the bar) or a blank email.
function composeTo(people) {
  const emails = [...new Set(people.map(p => (p.email || "").trim().toLowerCase()).filter(e => /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(e)))];
  const one = people.length === 1 && people[0].student ? people[0].student : null;
  openComposer({ title: "New email", sub: people.length ? `${people.length} ${people.length === 1 ? "person" : "people"} · ${emails.length} ${emails.length === 1 ? "address" : "addresses"}` : "",
    to: people.length > 1 ? "" : emails.join(", "), bcc: people.length > 1 ? emails.join(", ") : null, student: one, people, pickTemplate: true, subject: "", html: "" });
}

/* Email Templates page */
// Automatic emails staff add themselves: when they go out and who gets them (auto_rule).
const RULE_EVENTS = [["before_start", "days before the start date"], ["after_start", "days after the start date"], ["after_end", "days after the end date"],
  ["after_signup", "days after the student signs up"], ["first_payment", "days after the student's first payment"]];
const RULE_AUDIENCE = [["paid", "Paid students"], ["unpaid", "Unpaid students (leads)"], ["any", "All students"]];
const RULE_DEFAULT = { event: "before_start", days: 3, audience: "paid", program: "", missing_only: false };
function ruleText(r) {
  r = { ...RULE_DEFAULT, ...(r || {}) };
  const d = Math.max(0, num(r.days)), ev = lab(RULE_EVENTS, r.event);
  const when = d === 0 ? ({ before_start: "On the start date", after_start: "On the start date", after_end: "On the end date", after_signup: "Right after sign-up", first_payment: "Right after the first payment" }[r.event] || ev)
    : `${d} ${d === 1 ? ev.replace("days", "day") : ev}`;
  return [when, lab(RULE_AUDIENCE, r.audience), r.program ? lab(PROGRAMS, r.program) : "both CNA programs", r.missing_only ? "only if missing requirements" : ""].filter(Boolean).join(" · ");
}
function renderTemplates() {
  const w = $("wrap"), edit = can("templates", 2), list = S.templates || [];
  const added = list.filter(t => !t.auto_key && t.auto_rule).sort((a, b) => a.name.localeCompare(b.name));
  const autos = AUTO_ORDER.map(k => tplByKey(k)).filter(Boolean).concat(added), custom = list.filter(t => !t.auto_key && !t.auto_rule).sort((a, b) => a.name.localeCompare(b.name));
  const onCount = autos.filter(t => t.auto_on).length;
  w.innerHTML = `<div class="ov tplp">
    ${S.drive && S.drive.can_send
      ? `<div class="tpl-note ok">Emails are sent from <b>${esc(S.drive.send_account || "the school's Gmail")}</b>. Automatic emails are checked every 15 minutes; each student gets each one at most once. Lead follow-ups and the welcome email only go to students who sign up or pay <b>after</b> you switch them on. ${onCount ? `${onCount} ${onCount === 1 ? "is" : "are"} on.` : "All are off."}</div>`
      : `<div class="tpl-note"><b>Gmail sending isn't allowed yet.</b> ${isAdmin() ? `On the <button class="linkish-ink" type="button" data-page="drive">Google Cloud</button> page, click <b>Allow sending from Gmail</b>.` : "Ask an admin to allow sending on the Google Cloud page."} Until then, switching an email on saves your choice, and you can copy emails into Gmail. ${onCount ? `${onCount} ${onCount === 1 ? "is" : "are"} switched on.` : ""}</div>`}
    <div class="tpl-acts"><button class="primary" type="button" id="tpl-compose">Compose email</button>${edit ? `<button class="ghost" type="button" id="tpl-new">New template</button>` : ""}</div>
    <section class="ov-sec"><div class="ov-head"><h2>Automatic emails</h2>${edit ? `<button class="ghost" type="button" id="tpl-new-auto2">+ Add automatic email</button>` : ""}</div><div class="tpl-list">
      ${autos.map(t => { const a = t.auto_key ? AUTO_EMAILS[t.auto_key] : { when: ruleText(t.auto_rule) }; return `<div class="tpl-row">
        <div class="tpl-main"><b>${esc(t.name)}</b>${t.auto_key ? "" : ` <span class="flag wl">Added</span>`}<span class="small-note">${esc(a.when)}${a.days ? ` · <label>send <input type="number" min="0" max="60" class="tpl-days" data-tdays="${t.id}" value="${t.auto_days ?? ""}"${edit ? "" : " disabled"}> days before</label>` : ""}</span>
          <span class="tpl-subj">${esc(t.subject)}</span></div>
        <div class="tpl-side"><button type="button" class="switch" role="switch" aria-checked="${!!t.auto_on}" data-tauto="${t.id}"${edit ? "" : " disabled"}><span></span>${t.auto_on ? "On" : "Off"}</button>
          <button class="ghost" type="button" data-topen="${t.id}">${edit ? "Edit" : "View"}</button></div></div>`; }).join("")}
    </div></section>
    <section class="ov-sec"><h2>Student profile emails</h2>
      <p class="small-note">Sent with the buttons in a student's profile. Staff see the email filled in for that student before sending.</p>
      <div class="tpl-list">${PROFILE_EMAILS.map(([k, l]) => { const t = tplByKey(k); if (!t) return "";
        const blank = !String(t.body_html || "").replace(/<[^>]+>/g, "").trim();
        return `<div class="tpl-row"><div class="tpl-main"><b>${esc(l)}</b><span class="tpl-subj">${esc(t.subject || "(no subject yet)")}</span>${blank ? `<span class="small-note warn-inline">Not written yet</span>` : ""}</div>
          <div class="tpl-side"><button class="ghost" type="button" data-topen="${t.id}">${edit ? (blank ? "Write it" : "Edit") : "View"}</button></div></div>`; }).join("")}</div>
      ${letterPdfBox()}
      <div class="onb"><label for="onb-link"><b>Onboarding link</b> <span class="small-note">Used as {onboarding_link} in the Packet</span></label>
        <div class="onb-row"><input id="onb-link" type="url" placeholder="https://…" value="${esc((S.settings.onboarding_link && S.settings.onboarding_link.url) || "")}"${isAdmin() ? "" : " disabled"}>
        ${isAdmin() ? `<button class="ghost" type="button" id="onb-save">Save link</button>` : `<span class="small-note">Only admins can change it.</span>`}</div></div>
      ${classroomListHtml()}
    </section>
    <section class="ov-sec"><h2>Saved templates</h2>
      ${custom.length ? `<div class="tpl-list">${custom.map(t => `<div class="tpl-row"><div class="tpl-main"><b>${esc(t.name)}</b><span class="tpl-subj">${esc(t.subject || "(no subject)")}</span>
        <span class="small-note">${(t.attachments || []).length ? (t.attachments.length + " attachment" + (t.attachments.length === 1 ? "" : "s") + " · ") : ""}Edited ${esc(fmtDate(String(t.updated_at).slice(0, 10)))}${t.updated_by ? " by " + esc(t.updated_by) : ""}</span></div>
        <div class="tpl-side"><button class="ghost" type="button" data-tuse="${t.id}">Use</button><button class="ghost" type="button" data-topen="${t.id}">${edit ? "Edit" : "View"}</button></div></div>`).join("")}</div>`
        : `<p class="small-note">No saved templates yet.${edit ? " Click <b>New template</b> to write one you can reuse." : ""}</p>`}
    </section></div>`;
  $("tpl-compose").onclick = () => composeTo([]);
  if ($("tpl-new")) $("tpl-new").onclick = () => openTemplate(null);
  ["tpl-new-auto", "tpl-new-auto2"].forEach(b => { if ($(b)) $(b).onclick = () => openTemplate(null, { auto: true }); });
  if ($("onb-save")) $("onb-save").onclick = async () => {
    const url = $("onb-link").value.trim();
    if (url && !/^https?:\/\/\S+$/i.test(url)) { shake($("onb-link")); toast("Enter the full link, starting with https://"); return; }
    const value = { url, by: S.me.email, at: new Date().toISOString() };
    const { error } = await sb.from("settings").upsert({ key: "onboarding_link", value });
    if (error) { toast(errText(error)); return; }
    S.settings.onboarding_link = value; toast(url ? "Onboarding link saved. The Packet will use it." : "Onboarding link cleared.");
  };
  wireLetterPdfBox();
  w.querySelectorAll("[data-crsave]").forEach(b => b.onclick = async () => {
    const row = b.closest(".cr-row"), [cohort_id, site_id, schedule] = b.dataset.crsave.split("|");
    b.disabled = true;
    try {
      await saveClassroom({ cohort_id: +cohort_id, site_id: +site_id, schedule }, row.querySelector("[data-crlink]").value, row.querySelector("[data-crcode]").value);
      toast("Classroom saved for this class.");
      // Update the front of the card (links set count) without re-rendering, so the card stays flipped.
      const card = b.closest(".cr-card"), rows = [...card.querySelectorAll(".cr-row")], set = rows.filter(x => x.querySelector("[data-crlink]").value.trim()).length;
      const badge = card.querySelector(".cr-badge"); badge.className = "cr-badge " + (set === rows.length ? "ok" : set ? "part" : "none");
      badge.textContent = set === rows.length ? "All links set" : `${set} of ${rows.length} links set`;
    }
    catch (e) { toast(e.message); shake(b); }
    b.disabled = false;
  });
  w.querySelectorAll("[data-crflip]").forEach(b => b.onclick = () => {
    const card = w.querySelector(`[data-crcard="${b.dataset.crflip}"]`), on = !card.classList.contains("flipped");
    card.classList.toggle("flipped", on);
    card.querySelector(".cr-back").setAttribute("aria-hidden", String(!on)); card.querySelector(".cr-front").setAttribute("aria-hidden", String(on));
    card.querySelector(".cr-front").tabIndex = on ? -1 : 0;
    if (on) setTimeout(() => { const i = card.querySelector(".cr-back input"); if (i && !i.disabled) i.focus({ preventScroll: true }); }, 350);
    else card.querySelector(".cr-front").focus({ preventScroll: true });
  });
  w.querySelectorAll("[data-topen]").forEach(b => b.onclick = () => openTemplate(+b.dataset.topen));
  w.querySelectorAll("[data-tuse]").forEach(b => b.onclick = () => { const t = list.find(x => x.id === +b.dataset.tuse); openComposer({ title: "New email", subject: t.subject, html: t.body_html, atts: t.attachments, pickTemplate: true, templateId: t.id }); });
  w.querySelectorAll("[data-tauto]").forEach(b => b.onclick = async () => {
    const t = list.find(x => x.id === +b.dataset.tauto), on = !t.auto_on;
    const { error } = await sb.from("email_templates").update({ auto_on: on }).eq("id", t.id);
    if (error) { toast(errText(error)); return; }
    t.auto_on = on; renderTemplates(); toast(`${t.name}: automatic email ${on ? (S.drive && S.drive.can_send ? "on. It goes to students who qualify from now on." : "on (it starts once Gmail sending is allowed)") : "off"}`);
  });
  w.querySelectorAll("[data-tdays]").forEach(i => i.onchange = async () => {
    const t = list.find(x => x.id === +i.dataset.tdays), v = i.value === "" ? null : Math.max(0, Math.min(60, Math.round(+i.value)));
    const { error } = await sb.from("email_templates").update({ auto_days: v }).eq("id", t.id);
    if (error) { toast(errText(error)); return; } t.auto_days = v; toast(`${t.name}: ${v ?? "no"} days before the start date`);
  });
}
function openTemplate(id, opts) {
  const t = id ? (S.templates || []).find(x => x.id === id) : { name: "", subject: "", body_html: "", attachments: [], auto_rule: opts && opts.auto ? { ...RULE_DEFAULT } : null }; if (!t) return;
  const edit = can("templates", 2), auto = t.auto_key ? AUTO_EMAILS[t.auto_key] : null, rule = !t.auto_key && t.auto_rule ? { ...RULE_DEFAULT, ...t.auto_rule } : null;
  $("layer").innerHTML = `<div class="scrim" data-close="1"></div>
  <div class="drawer mail wide" role="dialog" aria-modal="true" aria-labelledby="dh-title">
    <div class="dh"><div><h2 id="dh-title">${id ? esc(t.name) : rule ? "New automatic email" : "New template"}</h2><p>${auto ? "Automatic email · " + esc(auto.when) : rule ? "Automatic email · " + esc(ruleText(rule)) : "Saved template for composing"}</p></div><button class="x" type="button" data-close="1" aria-label="Close">×</button></div>
    <form class="db" id="tf" autocomplete="off">
      ${rule ? `<section><h3>When it's sent and who gets it</h3><div class="fg rule">
        <div class="f"><label for="r-days">Days</label><input id="r-days" type="number" min="0" max="365" value="${esc(rule.days)}"></div>
        ${sel("r-event", "After or before", rule.event, RULE_EVENTS)}
        ${sel("r-aud", "Send to", rule.audience, RULE_AUDIENCE)}
        ${sel("r-prog", "Program", rule.program, [["", "Both CNA programs"]].concat(PROGRAMS))}
      </div><div class="checks" style="margin-top:10px">${chk("r-missing", "Only students still missing requirements (283B, Live Scan, TB test, physical, onboarding letter, valid ID)", rule.missing_only)}</div>
      <p class="small-note" id="r-sum"></p>
      <p class="small-note">Checked every 15 minutes; each student gets this email at most once. Start-date and end-date emails go out on that exact day. Sign-up and payment emails only go to students who sign up or pay after you switch this email on. Withdrawn and dropped students are skipped. New automatic emails start <b>off</b>: switch them on in the list when ready.</p></section>` : ""}
      <section><div class="fg">
      ${field("t-name", "Template name", t.name, "text", "w")}${field("t-subject", "Subject", t.subject, "text", "w")}</div>
      <div class="f w" style="margin-top:10px"><label>Message</label>${editorHtml("t-ed", t.body_html, t.attachments)}</div>
      <p class="small-note">Use <b>Insert field</b> to add details that are filled in for each student, such as {first_name} or {start_date}. Paste images straight into the message, or use Image. Attachments are stored with the template.</p></section>
      <section><h3>Preview <small>with a sample student</small></h3><div class="tpl-preview" id="t-prev"></div></section>
    </form>
    <div class="df">${edit ? `<button class="primary" type="button" id="t-save">Save template</button>` : ""}<button class="ghost" type="button" data-close="1">${edit ? "Cancel" : "Close"}</button>
      ${edit && id && !t.auto_key ? `<button class="danger" type="button" id="t-del">Delete template</button>` : ""}<span class="err" id="save-err" hidden></span></div>
  </div>`;
  const ed = wireEditor("t-ed", t.attachments || []);
  const readRule = () => ({ event: $("r-event").value, days: Math.max(0, Math.min(365, Math.round(num($("r-days").value)))), audience: $("r-aud").value, program: $("r-prog").value, missing_only: $("r-missing").checked });
  if (rule) { const sum = () => { $("r-sum").innerHTML = "<b>Sends:</b> " + esc(ruleText(readRule())); }; sum(); ["r-days", "r-event", "r-aud", "r-prog", "r-missing"].forEach(i => { $(i).addEventListener("input", sum); $(i).addEventListener("change", sum); }); }
  if (!edit) $("tf").querySelectorAll("input,textarea,select,button,[contenteditable]").forEach(x => { x.disabled = true; if (x.isContentEditable) x.contentEditable = "false"; });
  const sample = S.students.find(s => s.email && s.cohort_id) || S.students[0] || null;
  const preview = () => { $("t-prev").innerHTML = `<p class="tpl-subj"><b>${esc(fillEmail($("t-subject").value, sample))}</b></p>${clean(fillEmail(ed.html(), sample, true))}`; };
  preview(); $("tf").addEventListener("input", preview); $("t-ed").addEventListener("keyup", preview);
  $("tf").addEventListener("submit", e => e.preventDefault());
  if ($("t-save")) $("t-save").onclick = async () => {
    const row = { name: $("t-name").value.trim(), subject: $("t-subject").value.trim(), body_html: ed.html(), attachments: ed.atts() };
    if (rule) row.auto_rule = readRule();
    const er = $("save-err"); if (!row.name) { er.hidden = false; er.textContent = "Give the template a name."; shake($("t-save")); return; }
    if (rule && !row.subject) { er.hidden = false; er.textContent = "Automatic emails need a subject."; shake($("t-save")); return; }
    $("t-save").disabled = true;
    const q = id ? sb.from("email_templates").update(row).eq("id", id).select().single() : sb.from("email_templates").insert(row).select().single();
    const { data, error } = await q;
    if (error) { $("t-save").disabled = false; er.hidden = false; er.textContent = errText(error); return; }
    S.templates = S.templates || []; upsertLocal(S.templates, data); closeDrawer(); renderTemplates(); toast(`Saved "${data.name}"`);
  };
  if ($("t-del")) $("t-del").onclick = () => {
    $("t-del").outerHTML = `<span class="confirm" id="confirm">Delete "${esc(t.name)}"? <button type="button" id="del-yes">Delete</button><button type="button" class="no" id="del-no">Keep</button></span>`;
    $("del-no").onclick = () => openTemplate(id);
    $("del-yes").onclick = async () => { const { error } = await sb.from("email_templates").delete().eq("id", id); if (error) { const er = $("save-err"); er.hidden = false; er.textContent = errText(error); return; }
      removeLocal(S.templates, id); closeDrawer(); renderTemplates(); toast(`Deleted "${t.name}"`); };
  };
}

/* ---------------- Export Student File: the students ticked on any list ---------------- */
const yn = b => b ? "Yes" : "No";
const STUDENT_COLS = [
  ["Student", [["Student ID", s => s.student_code], ["Last name", s => s.last_name], ["First name", s => s.first_name], ["Email", s => s.email], ["Phone", s => s.phone], ["Address", s => s.address],
    ["Date of birth", s => s.date_of_birth], ["Gender", s => s.gender], ["Emergency contact", s => s.emergency_name], ["Emergency phone", s => s.emergency_phone], ["English assessment", s => s.english_score]]],
  ["Enrollment", [["Program", s => lab(PROGRAMS, s.program)], ["Pay plan", s => planName(s.pay_plan)], ["Start date", s => startOf(s)], ["End date", s => endOf(s)], ["Schedule", s => s.schedule],
    ["Clinical site", s => (siteOf(s) || {}).short_name], ["Waitlist", s => yn(s.waitlist)], ["Withdrawn", s => yn(s.withdrawn)], ["Dropped", s => yn(s.dropped)], ["Orientation", s => yn(s.orientation)], ["OASYS", s => s.oasys_status]]],
  ["Payments", STAGES.map(([k, l]) => [l + " paid", s => paidFor(s, k)]).concat([["Total paid", s => moneyOf(s).paid], ["Balance", s => moneyOf(s).balance], ["Standing", s => { const a = assess(s); return a.text + (a.why ? " (" + a.why + ")" : ""); }]])],
  ["Requirements", REQS.map(([k, l]) => [l, s => yn(s[k])]).concat([["Minor waiver", s => yn(s.waiver_minor)], ["Covid vaccination (American River)", s => isSac(s) ? yn(s.covid_vaccine) : ""]])],
  ["Attendance and exams", [...ATT, ...EXAMS].map(([k, l]) => [l, s => yn(s[k])]).concat([["Course evaluation", s => yn(s.evaluation)]])],
  ["Follow-up emails", FOLLOWUPS.map(([k, l]) => [l + " sent", s => s[k] ? String(s[k]).slice(0, 10) : ""])],
  ["Notes", [["Notes", s => s.notes], ["Notes by", s => s.notes_by]]]
];
const EXPORT_DEFAULT = ["Student", "Enrollment", "Payments"];
function exportCols() {
  const x = S.exportSet; if (!x) return [];
  if (x.kind === "students") return STUDENT_COLS.flatMap(([g, cols]) => cols.map(([l, f]) => ({ g, l, f })));
  const cfg = OTHER[x.cfgKey], rows = (OT.rows[cfg.table] || []).filter(r => x.keys.includes("r" + r.id));
  const known = cfg.card.flatMap(([g, f]) => f.map(([k, l]) => ({ g, l: l, k })));
  const extra = [...new Set(rows.flatMap(r => Object.keys(r.data)))].filter(k => !known.some(c => c.k === k)).map(k => ({ g: "Other answers", l: k.length > 60 ? k.slice(0, 57) + "..." : k, k }));
  return known.concat(extra).map(c => ({ g: c.g, l: c.l, f: r => r.data[c.k] }));
}
function exportRows() {
  const x = S.exportSet; if (!x) return [];
  if (x.kind === "students") return x.keys.map(k => S.students.find(s => s.id === k)).filter(Boolean);
  const cfg = OTHER[x.cfgKey]; return x.keys.map(k => (OT.rows[cfg.table] || []).find(r => "r" + r.id === k)).filter(Boolean);
}
/* ---------------- Class Configuration ----------------
   Admins set up classes: CNA start dates (end dates, facilities with Weekday/Weekend and seats, open/closed),
   official RNA/HHA/BLS/CEU class dates, and the clinical facilities themselves. Everyone else who can see students can look. */
const CC_TABS = [["hybrid", "CNA Hybrid"], ["in_person", "CNA In-Person"], ["rna", "RNA"], ["hha", "HHA"], ["bls", "BLS"], ["ceu", "CEU"], ["sites", "Facilities"]];
const AVAIL = [["off", "Not used"], ["weekday", "Weekday"], ["weekend", "Weekend"], ["both", "Weekday + Weekend"]];
const SITE_KINDS = [["clinical", "Clinical facility"], ["in_person", "In-Person campus"], ["waitlist", "Waitlist (pending site)"]];
S.cc = { tab: "hybrid", past: false };
const ccEdit = () => isAdmin();
const ccRefresh = () => { if (S.page === "classes") renderClasses(); else render(); };
function ccStudents(cid) { return S.students.filter(s => s.cohort_id === cid && !s.withdrawn && !s.dropped); }
function ccSignups(k, day) { const cfg = OTHER[k], rows = oRows(k); return rows ? rows.filter(r => cfg.dateOf(r) === day).length : null; }
function renderClasses() {
  const w = $("wrap"), t = S.cc.tab, edit = ccEdit();
  const tabs = `<div class="cc-tabs" role="tablist" aria-label="Class type">${CC_TABS.map(([k, l]) => `<button type="button" role="tab" data-cctab="${k}" aria-selected="${t === k}">${esc(l)}</button>`).join("")}</div>`;
  const head = (title, note, addLabel, addAttr) => `<div class="cc-head"><div><h2>${esc(title)}</h2><p class="small-note">${note}</p></div>
    <div class="cc-acts">${t !== "sites" ? `<label class="chk cc-past"><input type="checkbox" id="cc-past"${S.cc.past ? " checked" : ""}> Show past</label>` : ""}${edit ? `<button class="primary" type="button" ${addAttr}>${esc(addLabel)}</button>` : ""}</div></div>`;
  let body = "";
  if (t === "hybrid" || t === "in_person") {
    const list = S.cohorts.filter(c => c.program === t && (S.cc.past || cohortEnd(c, "weekend") >= ISO_TODAY || c.weekday_end >= ISO_TODAY)).sort((a, b) => a.start_date.localeCompare(b.start_date));
    const regUrl = "https://register.calacenursingacademy.com/cna/" + (t === "in_person" ? "?program=in_person" : "");
    const pend = (S.calChanges || []).filter(ch => ch.program === t);
    const calBox = `<div class="cc-cal${pend.length ? " warn" : ""}"><div class="cc-cal-h"><span>${icon("calendar")}<span><b>Dates come from the official calendar</b><small>${esc(calSyncLine())}${S.settings.official_calendar ? "" : " Choose the calendar Sheet on the Google Cloud page."}</small></span></span>
        ${edit && S.settings.official_calendar ? `<button class="ghost" type="button" id="cc-calsync">Sync now</button>` : ""}</div>
      ${pend.map(ch => `<div class="cc-chg"><p><b>${ch.kind === "move_start" ? `The calendar moved ${esc(fmtDate(ch.from_start))} to ${esc(fmtDate(ch.to_start))}` : `${esc(fmtDate(ch.from_start))} is no longer on the calendar`}</b>
          <small>${ch.students} ${ch.students === 1 ? "student is" : "students are"} on this start date. ${ch.kind === "move_start" ? "Applying moves them with it and uses the calendar's end dates and class days." : "Applying closes sign-ups and archives it; the students keep it so you can move them."}</small></p>
          ${edit ? `<span class="cc-chg-acts"><button class="primary" type="button" data-calres="${ch.id}" data-act="apply">${ch.kind === "move_start" ? "Move it" : "Close and archive"}</button><button class="ghost" type="button" data-calres="${ch.id}" data-act="dismiss">Keep as is</button></span>` : ""}</div>`).join("")}</div>`;
    body = `<div class="cc-reg"><span>${icon("link")}<span><b>${esc(lab(CC_TABS, t))} Registration page</b><small>${esc(regUrl)}</small></span></span>
      <span class="cc-reg-acts"><button class="ghost" type="button" data-ccreg="${esc(regUrl)}">Copy link</button><a class="ghost btnlink" href="${esc(regUrl)}" target="_blank" rel="noopener">Open</a></span></div>` + calBox
      + head(lab(CC_TABS, t) + " start dates",`Start and end dates, ${t === "hybrid" ? "which clinical facilities each class uses (Weekday / Weekend) and their seats" : "seats"}, and whether sign-ups are open.${edit ? "" : " Only admins can change these."}`, "+ Add start date", 'data-ccadd="cohort"')
      + (list.length ? `<div class="cc-list">${list.map(c => {
        const sites = S.cohortSites.filter(cs => cs.cohort_id === c.id && cs.availability !== "off"), n = ccStudents(c.id).length, past = cohortEnd(c, "weekend") < ISO_TODAY;
        return `<button type="button" class="cc-card${c.archived ? " arch" : ""}" data-cccohort="${c.id}">
          <span class="cc-date"><b>${esc(fmtDate(c.start_date))}</b><small>${t === "hybrid" ? `Weekday ends ${esc(c.weekday_end ? fmtDate(c.weekday_end, false) : "—")} · Weekend ends ${esc(c.weekend_end ? fmtDate(c.weekend_end, false) : "—")}` : `Ends ${esc(c.weekday_end ? fmtDate(c.weekday_end) : "—")}`}</small></span>
          <span class="cc-tags">${c.archived ? `<span class="cc-tag mute">Archived</span>` : past ? `<span class="cc-tag mute">Finished</span>` : c.open ? `<span class="cc-tag ok">Open${c.closes_on ? " until " + esc(fmtDate(c.closes_on, false)) : ""}</span>` : `<span class="cc-tag red">Closed</span>`}
            ${t === "hybrid" ? `<span class="cc-tag">${sites.length} ${sites.length === 1 ? "facility" : "facilities"}</span>` : c.seats ? `<span class="cc-tag">${c.seats} seats</span>` : ""}
            <span class="cc-tag">${n} ${n === 1 ? "student" : "students"}</span></span>
          ${t === "hybrid" && sites.length ? `<span class="cc-sites">${sites.map(cs => { const x = S.sites.find(y => y.id === cs.site_id); return x ? `<i>${esc(x.short_name || x.name)} · ${esc(cs.availability === "both" ? "Wkday + Wkend" : lab(AVAIL, cs.availability))}${cs.seats ? " · " + cs.seats : ""}</i>` : ""; }).join("")}</span>` : ""}
        </button>`; }).join("")}</div>` : `<div class="empty"><h3>No start dates${S.cc.past ? "" : " coming up"}</h3><p>${edit ? "Click <b>+ Add start date</b> to add one." : "Ask an admin to add one."}</p></div>`);
  } else if (t === "sites") {
    const list = S.sites.slice().sort((a, b) => (b.active !== false) - (a.active !== false) || (a.sort_order || 0) - (b.sort_order || 0) || a.name.localeCompare(b.name));
    body = head("Facilities", `Clinical facilities, the In-Person campus and the waitlist group. Switch one off to hide it from new classes; students already placed there keep it.${edit ? "" : " Only admins can change these."}`, "+ Add facility", 'data-ccadd="site"')
      + `<div class="cc-list">${list.map(x => { const n = S.students.filter(s => s.site_id === x.id && !s.withdrawn && !s.dropped && !pastEnd(s)).length;
        return `<button type="button" class="cc-card${x.active === false ? " arch" : ""}" data-ccsite="${x.id}">
          <span class="cc-date"><b>${esc(x.name)}</b><small>${esc(x.address || [x.short_name !== x.name ? x.short_name : "", x.city].filter(Boolean).join(" · ") || "—")}</small></span>
          <span class="cc-tags"><span class="cc-tag">${esc(lab(SITE_KINDS, x.kind))}</span>${x.kind === "clinical" ? `<span class="cc-tag">${esc(lab(AVAIL, x.schedules))}</span>` : ""}
            ${x.active === false ? `<span class="cc-tag mute">Off</span>` : `<span class="cc-tag ok">Active</span>`}<span class="cc-tag">${n} current ${n === 1 ? "student" : "students"}</span></span></button>`; }).join("")}</div>`;
  } else {
    const cfg = OTHER[t]; if (!OT.rows[cfg.table]) loadOtherTable(cfg.table);
    const list = (S.progClasses || []).filter(c => c.program === t && (S.cc.past || (c.end_day || c.day) >= ISO_TODAY)).sort((a, b) => a.day.localeCompare(b.day) || String(a.start_time || "").localeCompare(String(b.start_time || "")));
    if (t === "ceu") body = ceuBox();
    if (t === "bls") body = `<div class="cc-reg"><span>${icon("link")}<span><b>BLS Registration page</b><small>${esc(BLS_URL)}</small></span></span><span class="cc-reg-acts"><button class="ghost" type="button" data-ccreg="${esc(BLS_URL)}">Copy link</button><a class="ghost btnlink" href="${esc(BLS_URL)}" target="_blank" rel="noopener">Open</a></span></div>`;
    if (t === "hha") body = `<div class="cc-reg"><span>${icon("link")}<span><b>HHA Registration page</b><small>${esc(HHA_URL)}</small></span></span><span class="cc-reg-acts"><button class="ghost" type="button" data-ccreg="${esc(HHA_URL)}">Copy link</button><a class="ghost btnlink" href="${esc(HHA_URL)}" target="_blank" rel="noopener">Open</a></span></div>`;
    if (t === "rna") body = `<div class="cc-reg"><span>${icon("link")}<span><b>RNA Registration page</b><small>${esc(RNA_URL)}</small></span></span><span class="cc-reg-acts"><button class="ghost" type="button" data-ccreg="${esc(RNA_URL)}">Copy link</button><a class="ghost btnlink" href="${esc(RNA_URL)}" target="_blank" rel="noopener">Open</a></span></div>`;
    body += head(`${cfg.label} classes`, t === "ceu" ? `The dates and topics students can pick on the CEU Registration page (cancelled ones are hidden there). Sign-ups are the people registered for each topic.${edit ? "" : " Only admins can change these."}` : `The official ${cfg.label} class dates. The ${cfg.label} page's date filter lists them, and they show on the Schedule. Sign-ups still come from the forms; the count is sign-ups whose date matches.${edit ? "" : " Only admins can change these."}`, "+ Add class", 'data-ccadd="class"')
      + (list.length ? `<div class="cc-list">${list.map(c => { const n = t === "ceu" ? ceuCount(c.id) : ccSignups(t, c.day), site = c.site_id ? S.sites.find(x => x.id === c.site_id) : null;
        return `<button type="button" class="cc-card${c.archived ? " arch" : ""}" data-ccclass="${c.id}">
          <span class="cc-date"><b>${esc(fmtDate(c.day))}${c.end_day && c.end_day !== c.day ? " – " + esc(fmtDate(c.end_day)) : ""}</b><small>${esc([c.title, timeRange(c), site ? site.short_name || site.name : c.location, c.instructor].filter(Boolean).join(" · "))}</small></span>
          <span class="cc-tags">${c.archived ? `<span class="cc-tag mute">Cancelled</span>` : (c.end_day || c.day) < ISO_TODAY ? `<span class="cc-tag mute">Finished</span>` : `<span class="cc-tag ok">Scheduled</span>`}
            ${c.seats ? `<span class="cc-tag">${c.seats} seats</span>` : ""}${n != null ? `<span class="cc-tag">${n} ${n === 1 ? "sign-up" : "sign-ups"}</span>` : ""}</span></button>`; }).join("")}</div>`
        : `<div class="empty"><h3>No ${cfg.label} classes${S.cc.past ? "" : " coming up"}</h3><p>${edit ? "Click <b>+ Add class</b> to add the next one." : "Ask an admin to add one."}</p></div>`);
  }
  w.innerHTML = `<div class="cc">${tabs}${body}</div>`;
  w.querySelectorAll("[data-cctab]").forEach(b => b.onclick = () => { S.cc.tab = b.dataset.cctab; renderClasses(); });
  if ($("cc-past")) $("cc-past").onchange = e => { S.cc.past = e.target.checked; renderClasses(); };
  if ($("cc-calsync")) $("cc-calsync").onclick = () => calendarSync($("cc-calsync"));
  w.querySelectorAll("[data-calres]").forEach(b => b.onclick = async () => {
    const act = b.dataset.act;
    if (act === "apply" && b.dataset.sure !== "1") { b.dataset.sure = "1"; b.textContent = "Sure? " + b.textContent; return; }
    w.querySelectorAll("[data-calres]").forEach(x => x.disabled = true);
    try { await calendarCall("resolve", { id: +b.dataset.calres, action: act }); await reloadClassSetup(); toast(act === "apply" ? "Done. The start date now matches the official calendar." : "Kept as is. The calendar won't ask about this again."); }
    catch (e) { toast(e.message); }
    renderClasses();
  });
  w.querySelectorAll("[data-ccreg]").forEach(b => b.onclick = async () => { try { await navigator.clipboard.writeText(b.dataset.ccreg); toast("Registration link copied"); } catch (e) { toast("Couldn't copy the link."); } });
  w.querySelectorAll("[data-ccadd]").forEach(b => b.onclick = () => b.dataset.ccadd === "cohort" ? openCohort(null) : b.dataset.ccadd === "site" ? openSite(null) : openProgClass(null));
  w.querySelectorAll("[data-cccohort]").forEach(b => b.onclick = () => openCohort(+b.dataset.cccohort));
  w.querySelectorAll("[data-ccsite]").forEach(b => b.onclick = () => openSite(+b.dataset.ccsite));
  w.querySelectorAll("[data-ccclass]").forEach(b => b.onclick = () => openProgClass(+b.dataset.ccclass));
  if (t === "ceu") wireCeuBox();
}
/* CEU: the public registration page, the instructors' check-in page and its PIN. */
const BLS_URL = "https://register.calacenursingacademy.com/bls/";
const HHA_URL = "https://register.calacenursingacademy.com/hha/";
const RNA_URL = "https://register.calacenursingacademy.com/rna/";
const CEU_URL = "https://register.calacenursingacademy.com/ceu/", CEU_INFO_URL = "https://portal.calacenursingacademy.com/ceu/", CEU_CHECKIN_URL = "https://portal.calacenursingacademy.com/ceu/checkin/";
function ceuCount(id) { const rows = OT.rows.ceu_registrations; return rows ? rows.filter(r => (r.class_ids || []).includes(id) && !(r.data || {}).Cancelled).length : null; }
function ceuBox() {
  const link = (label, url) => `<div class="cc-reg"><span>${icon("link")}<span><b>${esc(label)}</b><small>${esc(url)}</small></span></span>
    <span class="cc-reg-acts"><button class="ghost" type="button" data-ccreg="${esc(url)}">Copy link</button><a class="ghost btnlink" href="${esc(url)}" target="_blank" rel="noopener">Open</a></span></div>`;
  return link("CEU page (requirements, schedule, topics)", CEU_INFO_URL) + link("CEU Registration page", CEU_URL) + link("Instructor check-in page (phone)", CEU_CHECKIN_URL)
    + `<div class="cc-cal"><div class="cc-cal-h"><span>${icon("shield")}<span><b>Check-in PIN</b><small id="ceu-pinstat">Checking…</small></span></span></div>
      ${isAdmin() ? `<div class="cc-pin"><input type="password" id="ceu-pin" placeholder="New PIN (4+ characters)" autocomplete="new-password" aria-label="New check-in PIN"><button class="ghost" type="button" id="ceu-pinset">Set PIN</button>
        <button class="ghost" type="button" id="ceu-pull" title="Copies sign-ups the old Apps Script form added to Project1">Bring in old-form sign-ups</button></div>
        <p class="small-note">Instructors enter this PIN and their name on the check-in page. Setting a new PIN signs every instructor out. Each topic is 3 units unless you set Units on the class; sign-ups are the people registered for that topic.</p>` : ""}</div>`;
}
async function wireCeuBox() {
  try { const { data } = await sb.rpc("ceu_pin_is_set"); if ($("ceu-pinstat")) $("ceu-pinstat").textContent = data ? "Set. Share it only with instructors." : "Not set yet: instructors can't sign in until an admin sets it."; }
  catch (e) { if ($("ceu-pinstat")) $("ceu-pinstat").textContent = "Couldn't check."; }
  if ($("ceu-pinset")) $("ceu-pinset").onclick = async () => {
    const v = $("ceu-pin").value.trim(); if (v.length < 4) { toast("Use at least 4 characters."); return; }
    const { error } = await sb.rpc("set_ceu_pin", { p_pin: v });
    if (error) { toast(errText(error)); return; }
    $("ceu-pin").value = ""; toast("Check-in PIN saved."); $("ceu-pinstat").textContent = "Set. Share it only with instructors.";
  };
  if ($("ceu-pull")) $("ceu-pull").onclick = async () => {
    const b = $("ceu-pull"); b.disabled = true; b.textContent = "Bringing in…";
    try { const { data } = await sb.auth.getSession();
      const r = await fetch(CFG.supabaseUrl + "/functions/v1/ceu/pull-old", { method: "POST", headers: { "Content-Type": "application/json", Authorization: "Bearer " + data.session.access_token, apikey: CFG.supabaseKey }, body: "{}" });
      const j = await r.json().catch(() => ({})); if (!r.ok) throw new Error(j.error || "Couldn't bring them in (" + r.status + ").");
      toast(`${j.added} new sign-up${j.added === 1 ? "" : "s"} brought in${j.updated ? `, ${j.updated} check-in${j.updated === 1 ? "" : "s"} copied` : ""}.`);
      delete OT.rows.ceu_registrations; loadOtherTable("ceu_registrations");
    } catch (e) { toast(e.message); }
    b.disabled = false; b.textContent = "Bring in old-form sign-ups";
  };
}
function ccDrawer(title, sub, form, acts) {
  $("layer").innerHTML = `<div class="scrim" data-close="1"></div>
  <div class="drawer" role="dialog" aria-modal="true" aria-labelledby="dh-title">
    <div class="dh"><div><h2 id="dh-title">${esc(title)}</h2>${sub ? `<p>${esc(sub)}</p>` : ""}</div><button class="x" type="button" data-close="1" aria-label="Close">×</button></div>
    <form class="db" id="ccf" autocomplete="off">${form}</form>
    <div class="df">${acts}<span class="err" id="save-err" hidden></span></div></div>`;
  $("ccf").addEventListener("submit", e => e.preventDefault());
  if (!ccEdit()) $("ccf").querySelectorAll("input,select,textarea").forEach(x => x.disabled = true);
  const err = $("save-err");
  return { fail: (msg, btn) => { err.hidden = false; err.textContent = msg; shake(btn); }, ok: () => { err.hidden = true; } };
}
const ccActs = (isNew, extra) => ccEdit() ? `<button class="primary" type="button" id="cc-save">${isNew ? "Add" : "Save changes"}</button><button class="ghost" type="button" data-close="1">Cancel</button>${extra || ""}` : `<button class="ghost" type="button" data-close="1">Close</button>`;
const dbMsg = e => /duplicate key|unique/i.test(e.message || "") ? "That start date already exists for this program." : /row-level|permission/i.test(e.message || "") ? "Only admins can change the class setup." : errText(e);

function openCohort(id) {
  const t = S.cc.tab === "in_person" ? "in_person" : "hybrid";
  const c = id ? S.cohorts.find(x => x.id === id) : { program: t, start_date: "", weekday_end: "", weekend_end: "", open: true, closes_on: "", seats: null, waitlist_seats: null, archived: false };
  if (!c) return;
  const prog = c.program, n = id ? ccStudents(id).length : 0;
  const sites = S.sites.filter(x => x.kind === "clinical" && (x.active !== false || S.cohortSites.some(cs => cs.cohort_id === id && cs.site_id === x.id && cs.availability !== "off")))
    .sort((a, b) => (a.sort_order || 0) - (b.sort_order || 0) || a.name.localeCompare(b.name));
  const csOf = sid => S.cohortSites.find(cs => cs.cohort_id === id && cs.site_id === sid) || {};
  const form = `${c.calendar_title || c.calendar_note ? `<section class="cc-calnote"><p><b>From the official calendar${c.calendar_title ? ` (${esc(c.calendar_title)})` : ""}</b></p>${c.calendar_note ? `<p class="small-note" style="white-space:pre-line">${esc(c.calendar_note)}</p>` : ""}
      <p class="small-note">The hourly sync sets these dates from the calendar, so change them in the calendar Sheet rather than here.</p></section>` : ""}
    <section><h3>Dates</h3><div class="fg">
      ${field("co-start", "Start date", c.start_date || "", "date")}
      ${field("co-wkend", prog === "hybrid" ? "Weekday class ends" : "Class ends", c.weekday_end || "", "date")}
      ${prog === "hybrid" ? field("co-weend", "Weekend class ends", c.weekend_end || "", "date") : ""}
    </div>${!id ? `<p class="small-note">Leave the end dates empty to fill them in later.</p>` : ""}</section>
    <section><h3>Sign-ups</h3><div class="fg">
      ${sel("co-open", "Taking sign-ups", c.open ? "1" : "0", [["1", "Open"], ["0", "Closed"]])}
      ${field("co-close", "Sign-ups close on (optional)", c.closes_on || "", "date")}
      ${prog === "in_person" ? field("co-seats", "Seats", c.seats ?? "", "number") : ""}
      ${field("co-wait", "Waitlist seats (optional)", c.waitlist_seats ?? "", "number")}
    </div></section>
    ${prog === "hybrid" ? `<section><h3>Clinical facilities <small>Which facilities this start date uses, and seats for each group (empty = ${seatCap()})</small></h3>
      <div class="cc-fac">${sites.map(x => { const cs = csOf(x.id); return `<div class="cc-fac-row" data-fsite="${x.id}">
        <div><b>${esc(x.short_name || x.name)}</b><small>${esc(x.city || "")}${x.active === false ? " · switched off" : ""}</small></div>
        <select aria-label="${esc(x.short_name || x.name)} schedule" data-favail>${AVAIL.map(([v, l]) => `<option value="${v}"${(cs.availability || "off") === v ? " selected" : ""}>${l}</option>`).join("")}</select>
        <input type="number" min="1" max="200" placeholder="${seatCap()}" aria-label="Seats" data-fseats value="${cs.seats ?? ""}"></div>`; }).join("")}</div></section>` : ""}
    ${id ? `<section><p class="small-note">${n} active ${n === 1 ? "student is" : "students are"} on this start date.${c.archived ? " Archived: hidden from start-date choices for new students." : ""}</p></section>` : ""}`;
  const extra = id ? `<button class="ghost" type="button" id="cc-arch">${c.archived ? "Unarchive" : "Archive"}</button>${n ? "" : `<button class="danger" type="button" id="cc-del">Delete</button>`}` : "";
  const ui = ccDrawer(id ? `${lab(PROGRAMS, prog)} · ${fmtDate(c.start_date)}` : `Add ${lab(PROGRAMS, prog)} start date`, id ? "Class dates, facilities and seats" : "", form, ccActs(!id, extra));
  if ($("cc-save")) $("cc-save").onclick = async () => {
    const b = $("cc-save"), v = k => $(k) ? $(k).value : "";
    const row = { program: prog, start_date: v("co-start"), weekday_end: v("co-wkend") || null, weekend_end: prog === "hybrid" ? v("co-weend") || null : null,
      open: v("co-open") === "1", closes_on: v("co-close") || null, waitlist_seats: v("co-wait") ? +v("co-wait") : null };
    if (prog === "in_person") row.seats = v("co-seats") ? +v("co-seats") : null;
    if (!row.start_date) return ui.fail("Choose the start date.", b);
    if ((row.weekday_end && row.weekday_end < row.start_date) || (row.weekend_end && row.weekend_end < row.start_date)) return ui.fail("An end date is before the start date.", b);
    const fac = prog === "hybrid" ? [...document.querySelectorAll(".cc-fac-row")].map(r => ({ site_id: +r.dataset.fsite, availability: r.querySelector("[data-favail]").value, seats: r.querySelector("[data-fseats]").value ? +r.querySelector("[data-fseats]").value : null })) : [];
    if (fac.some(f => f.seats != null && (f.seats < 1 || f.seats > 200))) return ui.fail("Seats should be between 1 and 200.", b);
    b.disabled = true; ui.ok();
    try {
      const q = id ? sb.from("cohorts").update(row).eq("id", id) : sb.from("cohorts").insert(row);
      const { data, error } = await q.select().single(); if (error) throw error;
      upsertLocal(S.cohorts, data);
      if (fac.length) {
        const rows = fac.filter(f => f.availability !== "off" || S.cohortSites.some(cs => cs.cohort_id === data.id && cs.site_id === f.site_id)).map(f => ({ cohort_id: data.id, ...f }));
        if (rows.length) { const r2 = await sb.from("cohort_sites").upsert(rows).select(); if (r2.error) throw r2.error;
          r2.data.forEach(cs => { const i = S.cohortSites.findIndex(x => x.cohort_id === cs.cohort_id && x.site_id === cs.site_id); if (i >= 0) S.cohortSites[i] = cs; else S.cohortSites.push(cs); }); }
      }
      closeDrawer(); ccRefresh(); renderHeader(); toast(id ? "Start date saved." : "Start date added.");
    } catch (e) { b.disabled = false; ui.fail(dbMsg(e), b); }
  };
  if ($("cc-arch")) $("cc-arch").onclick = async () => {
    const { data, error } = await sb.from("cohorts").update({ archived: !c.archived }).eq("id", id).select().single();
    if (error) return ui.fail(dbMsg(error), $("cc-arch"));
    upsertLocal(S.cohorts, data); closeDrawer(); ccRefresh(); toast(data.archived ? "Start date archived." : "Start date unarchived.");
  };
  if ($("cc-del")) $("cc-del").onclick = async () => {
    const b = $("cc-del"); if (b.dataset.sure !== "1") { b.dataset.sure = "1"; b.textContent = "Delete for good?"; return; }
    const { error } = await sb.from("cohorts").delete().eq("id", id);
    if (error) return ui.fail(/foreign key/i.test(error.message) ? "Students or schedule entries still use this start date. Archive it instead." : dbMsg(error), b);
    removeLocal(S.cohorts, id); S.cohortSites = S.cohortSites.filter(cs => cs.cohort_id !== id); closeDrawer(); ccRefresh(); toast("Start date deleted.");
  };
}

function openSite(id) {
  const x = id ? S.sites.find(s => s.id === id) : { name: "", short_name: "", city: "", kind: "clinical", schedules: "both", active: true };
  if (!x) return;
  const n = id ? S.students.filter(s => s.site_id === id).length : 0;
  const form = `<section><div class="fg">
      ${field("si-name", "Full name", x.name, "text", "w")}
      ${field("si-short", "Short name (shown in lists)", x.short_name || "")}
      ${field("si-city", "City", x.city || "")}
      ${field("si-address", "Street address (shown on the Registration page)", x.address || "", "text", "w")}
      ${sel("si-kind", "Type", x.kind, SITE_KINDS)}
      ${sel("si-sched", "Schedules offered", x.schedules || "both", AVAIL.slice(1))}
      ${sel("si-active", "Status", x.active === false ? "0" : "1", [["1", "Active"], ["0", "Switched off"]])}
    </div><p class="small-note">Short name example: "Bayside". The full name and city appear in emails and the Welcome Letter.</p></section>
    ${id ? `<section><p class="small-note">${n} ${n === 1 ? "student has" : "students have"} been placed here. Facilities with students can be switched off but not deleted.</p></section>` : ""}`;
  const extra = id && !n ? `<button class="danger" type="button" id="cc-del">Delete</button>` : "";
  const ui = ccDrawer(id ? x.name : "Add facility", id ? lab(SITE_KINDS, x.kind) : "", form, ccActs(!id, extra));
  if ($("cc-save")) $("cc-save").onclick = async () => {
    const b = $("cc-save"), row = { name: $("si-name").value.trim(), short_name: $("si-short").value.trim() || $("si-name").value.trim(), city: $("si-city").value.trim() || null, address: $("si-address").value.trim() || null,
      kind: $("si-kind").value, schedules: $("si-sched").value, active: $("si-active").value === "1" };
    if (!row.name) return ui.fail("Enter the facility's name.", b);
    if (!id) row.sort_order = S.sites.reduce((m, s) => Math.max(m, s.sort_order || 0), 0) + 1;
    b.disabled = true;
    try {
      const q = id ? sb.from("sites").update(row).eq("id", id) : sb.from("sites").insert(row);
      const { data, error } = await q.select().single(); if (error) throw error;
      upsertLocal(S.sites, data); closeDrawer(); ccRefresh(); toast(id ? "Facility saved." : "Facility added.");
    } catch (e) { b.disabled = false; ui.fail(/duplicate|unique/i.test(e.message || "") ? "A facility with that name already exists." : dbMsg(e), b); }
  };
  if ($("cc-del")) $("cc-del").onclick = async () => {
    const b = $("cc-del"); if (b.dataset.sure !== "1") { b.dataset.sure = "1"; b.textContent = "Delete for good?"; return; }
    const { error } = await sb.from("sites").delete().eq("id", id);
    if (error) return ui.fail(/foreign key/i.test(error.message) ? "Something still uses this facility. Switch it off instead." : dbMsg(error), b);
    removeLocal(S.sites, id); S.cohortSites = S.cohortSites.filter(cs => cs.site_id !== id); closeDrawer(); ccRefresh(); toast("Facility deleted.");
  };
}

function openProgClass(id) {
  const k = S.cc.tab, cfg = OTHER[k];
  const c = id ? (S.progClasses || []).find(x => x.id === id) : { program: k, title: "", day: "", end_day: "", start_time: "", end_time: "", site_id: null, location: "", instructor: "", seats: null, notes: "", archived: false };
  if (!c) return;
  const sites = S.sites.filter(x => x.active !== false && x.kind !== "waitlist");
  const insts = [...new Set((S.events || []).map(e => e.instructor).concat((S.progClasses || []).map(e => e.instructor)).filter(Boolean))].sort();
  const form = `<section><div class="fg">
      ${field("pc-title", k === "ceu" ? "Topic" : "Title (optional)", c.title || "", "text", "w")}
      ${k === "ceu" && !id ? field("pc-title2", "Second topic on the same date (optional)", "", "text", "w") : ""}
      ${k === "ceu" ? field("pc-units", "Units per topic (empty = 3)", c.units ?? "", "number") : ""}
      ${field("pc-day", "Class date", c.day || "", "date")}${field("pc-end", "Last day (if more than one day)", c.end_day || "", "date")}
      ${field("pc-start", "Starts", (c.start_time || "").slice(0, 5), "time")}${field("pc-endt", "Ends", (c.end_time || "").slice(0, 5), "time")}
      ${sel("pc-site", "Location", c.site_id || "", [["", "Other / type below"]].concat(sites.map(x => [x.id, (x.short_name || x.name) + (x.city ? ", " + x.city : "")])))}
      ${field("pc-loc", "Other location", c.location || "")}
      <div class="f"><label for="pc-inst">Instructor</label><input id="pc-inst" list="pc-insts" value="${esc(c.instructor || "")}"><datalist id="pc-insts">${insts.map(i => `<option value="${esc(i)}">`).join("")}</datalist></div>
      ${field("pc-seats", "Seats (optional)", c.seats ?? "", "number")}
      <div class="f w"><label for="pc-notes">Notes</label><textarea id="pc-notes">${esc(c.notes || "")}</textarea></div>
    </div></section>`;
  const extra = id ? `<button class="ghost" type="button" id="cc-arch">${c.archived ? "Restore" : "Cancel class"}</button><button class="danger" type="button" id="cc-del">Delete</button>` : "";
  const ui = ccDrawer(id ? `${cfg.label} · ${fmtDate(c.day)}` : `Add ${cfg.label} class`, c.title || "", form, ccActs(!id, extra).replace(">Cancel<", ">Close<"));
  if ($("cc-save")) $("cc-save").onclick = async () => {
    const b = $("cc-save"), v = x => $(x).value.trim();
    const row = { program: k, title: v("pc-title") || null, day: v("pc-day"), end_day: v("pc-end") || null, start_time: v("pc-start") || null, end_time: v("pc-endt") || null,
      site_id: v("pc-site") ? +v("pc-site") : null, location: v("pc-site") ? null : v("pc-loc") || null, instructor: v("pc-inst") || null, seats: v("pc-seats") ? +v("pc-seats") : null, notes: v("pc-notes") || null };
    if (!row.day) return ui.fail("Choose the class date.", b);
    if (k === "ceu" && !row.title) return ui.fail("Enter the CEU topic.", b);
    if (row.end_day && row.end_day < row.day) return ui.fail("The last day is before the class date.", b);
    if (row.start_time && row.end_time && row.end_time <= row.start_time) return ui.fail("The end time is before the start time.", b);
    if (k === "ceu") { row.units = $("pc-units").value ? +$("pc-units").value : null; if (row.units != null && (row.units < 1 || row.units > 12)) return ui.fail("Units should be between 1 and 12.", b); }
    const second = k === "ceu" && !id && $("pc-title2") ? $("pc-title2").value.trim() : "";
    b.disabled = true;
    try {
      const q = id ? sb.from("program_classes").update(row).eq("id", id) : sb.from("program_classes").insert(second ? [row, { ...row, title: second }] : row);
      const { data, error } = second ? await q.select() : await q.select().single(); if (error) throw error;
      S.progClasses = S.progClasses || []; (Array.isArray(data) ? data : [data]).forEach(d => upsertLocal(S.progClasses, d)); closeDrawer(); ccRefresh(); toast(id ? "Class saved." : second ? "Both topics added." : "Class added.");
    } catch (e) { b.disabled = false; ui.fail(dbMsg(e), b); }
  };
  if ($("cc-arch")) $("cc-arch").onclick = async () => {
    const { data, error } = await sb.from("program_classes").update({ archived: !c.archived }).eq("id", id).select().single();
    if (error) return ui.fail(dbMsg(error), $("cc-arch"));
    upsertLocal(S.progClasses, data); closeDrawer(); ccRefresh(); toast(data.archived ? "Class marked cancelled." : "Class restored.");
  };
  if ($("cc-del")) $("cc-del").onclick = async () => {
    const b = $("cc-del"); if (b.dataset.sure !== "1") { b.dataset.sure = "1"; b.textContent = "Delete for good?"; return; }
    const { error } = await sb.from("program_classes").delete().eq("id", id);
    if (error) return ui.fail(dbMsg(error), b);
    removeLocal(S.progClasses, id); closeDrawer(); ccRefresh(); toast("Class deleted.");
  };
}

/* ---------------- Communications ----------------
   Texts, calls, voicemails (Quo) and emails (Gmail, calace@cna.school) per student, read live through the comms function,
   plus the Communications page: a feed of new incoming activity (comm_events) with read/unread. */
const CM = { sid: null, data: null, filter: "all", q: "", open: {}, detail: {}, mail: {}, status: null, feed: "unread", fq: "", by: "", dfrom: "", dto: "" };
// Admin filters on a student's history: who sent it (staff), and a date range.
function cmFilterOk(it) {
  if (CM.by && (CM.by === "__student" ? it.direction !== "incoming" : it.by !== CM.by)) return false;
  const day = it.at ? new Date(it.at).toLocaleDateString("en-CA") : "";   // YYYY-MM-DD in local time
  if (CM.dfrom && day < CM.dfrom) return false;
  if (CM.dto && day > CM.dto) return false;
  return true;
}
async function commsCall(path, body, method) {
  const { data } = await sb.auth.getSession();
  const res = await fetch(CFG.supabaseUrl + "/functions/v1/comms/" + path, { method: method || "POST", headers: { "Content-Type": "application/json", Authorization: "Bearer " + (data.session && data.session.access_token), apikey: CFG.supabaseKey }, body: method === "GET" ? undefined : JSON.stringify(body || {}) });
  let j = {}; try { j = await res.json(); } catch (e) {}
  if (!res.ok) throw new Error(j.error || "Communications didn't answer (" + res.status + ").");
  return j;
}
async function loadComm() {
  S.comm = [];
  const { data, error } = await sb.from("comm_events").select("*").order("occurred_at", { ascending: false }).limit(400);
  S.comm = error ? [] : data; renderRail(); if (S.page === "comms" && !$("layer").innerHTML) renderComms();
}
async function commsStatus(force) { if (CM.status && !force) return CM.status; try { CM.status = await commsCall("status", null, "GET"); } catch (e) { CM.status = { error: e.message }; } return CM.status; }
const cmDay = isoTs => { const d = new Date(isoTs), t = new Date(); const same = d.toDateString() === t.toDateString(); const y = new Date(t); y.setDate(t.getDate() - 1);
  return (same ? "Today · " : d.toDateString() === y.toDateString() ? "Yesterday · " : "") + d.toLocaleDateString("en-US", { month: "long", day: "numeric", year: "numeric" }); };
const cmTime = isoTs => { const d = new Date(isoTs), t = new Date(); return d.toDateString() === t.toDateString() ? d.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" }) : d.toLocaleDateString("en-US", { month: "short", day: "numeric" }) + ", " + d.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" }); };
const cmDur = s => { s = Math.round(+s || 0); return s >= 60 ? `${Math.floor(s / 60)}m ${s % 60}s` : `${s}s`; };
const cmMissed = it => it.kind === "call" && /missed|no-answer|unanswered|abandoned/.test(it.status || "");
function cmTitle(it) {
  if (it.kind === "email") return it.direction === "incoming" ? "Incoming email" : "Sent email";
  if (it.kind === "sms") return it.direction === "incoming" ? "Incoming SMS" : "Outgoing SMS";
  if (it.kind === "voicemail") return "Voicemail";
  return cmMissed(it) ? "Missed call" : it.direction === "incoming" ? "Incoming call" : "Outgoing call";
}
const cmIcon = it => icon(it.kind === "email" ? "mail" : it.kind === "sms" ? "chat" : it.kind === "voicemail" ? "voicemail" : cmMissed(it) ? "phoneX" : it.direction === "incoming" ? "phoneIn" : "phoneOut");
const CM_FILTERS = [["all", "All", "inbox"], ["sms", "SMS", "chat"], ["calls", "Calls", "phone"], ["email", "Email", "mail"], ["voicemail", "Voicemail", "voicemail"]];
function cmMatch(it, q) { if (!q) return true; return [it.text, it.subject, it.snippet, it.from, it.by, it.summary && it.summary.points.join(" "), it.voicemail && it.voicemail.transcript].filter(Boolean).join(" ").toLowerCase().includes(q); }

function renderStuComms(refresh) {
  const box = $("comms"); if (!box || !draftId) return;
  const s = S.students.find(x => x.id === draftId); if (!s) return;
  if (CM.sid !== s.id || refresh || !CM.data) {
    const first = CM.sid !== s.id; CM.sid = s.id;
    if (first) { CM.data = null; CM.open = {}; CM.q = ""; box.innerHTML = cmShell(s) + `<div class="skel"><i></i><i></i><i></i></div>`; wireCmShell(s); }
    Promise.all([commsCall("thread", { student_id: s.id }), commsStatus()]).then(([d]) => { if (CM.sid !== s.id) return; CM.data = d; drawStuComms(s); (S.comm || []).forEach(e => { if (e.student_id === s.id && !e.read_at) e.read_at = new Date().toISOString(); }); renderRail(); })
      .catch(e => { if (CM.sid !== s.id) return; CM.data = { items: [], errors: [e.message] }; drawStuComms(s); });
    return;
  }
  drawStuComms(s);
}
function cmShell(s) {
  const st = CM.status || {}, q = st.quo || {}, g = st.gmail || {}, tel = String(s.phone || "").replace(/[^\d+]/g, "");
  return `<div class="cm-head"><h3>Communications</h3><span class="cm-src"><i class="${q.ready ? "on" : ""}"></i>Quo<i class="${g.can_read ? "on" : ""}"></i>Gmail</span></div>
    <div class="cm-acts">
      ${tel ? `<a class="cm-act main" href="tel:${esc(tel)}">${icon("phone")}<span>Call student</span></a>` : `<button class="cm-act main" type="button" disabled>${icon("phone")}<span>No phone</span></button>`}
      <button class="cm-act" type="button" data-cmgo="sms">${icon("chat")}<span>Send SMS</span></button>
      <button class="cm-act" type="button" data-cmmail="new">${icon("mail")}<span>Compose email</span></button></div>
    <div class="cm-filters" role="tablist">${CM_FILTERS.map(([k, l, ic]) => `<button type="button" role="tab" data-cmf="${k}" aria-selected="${CM.filter === k}">${icon(ic)}<span>${l}</span></button>`).join("")}</div>
    <div class="cm-search">${icon("search")}<input id="cm-q" type="search" placeholder="Search ${CM.filter === "all" ? "communications" : CM.filter === "sms" ? "texts" : CM_FILTERS.find(f => f[0] === CM.filter)[1].toLowerCase()}…" value="${esc(CM.q)}" aria-label="Search communications"></div>
    ${st.admin ? cmAdminFilters() : ""}
    <div id="cm-body"></div>`;
}
function cmAdminFilters() {
  const names = [...new Set(((CM.data && CM.data.items) || []).map(i => i.by).filter(Boolean))].sort();
  if (CM.by && CM.by !== "__student" && !names.includes(CM.by)) names.push(CM.by);
  const on = CM.by || CM.dfrom || CM.dto;
  return `<div class="cm-adf"><select id="cm-by" aria-label="Sent by"><option value="">Everyone</option>${names.map(n => `<option value="${esc(n)}"${CM.by === n ? " selected" : ""}>Sent by ${esc(n)}</option>`).join("")}<option value="__student"${CM.by === "__student" ? " selected" : ""}>From the student</option></select>
    <label>From <input id="cm-df" type="date" value="${esc(CM.dfrom)}"></label><label>To <input id="cm-dt" type="date" value="${esc(CM.dto)}"></label>${on ? `<button class="lnk" type="button" id="cm-adclr">Clear</button>` : ""}</div>`;
}
function wireCmShell(s) {
  const box = $("comms");
  box.querySelectorAll("[data-cmf]").forEach(b => b.onclick = () => { CM.filter = b.dataset.cmf; drawStuComms(s); });
  const go = box.querySelector("[data-cmgo]"); if (go) go.onclick = () => { CM.filter = "sms"; drawStuComms(s); setTimeout(() => $("cm-sms") && $("cm-sms").focus(), 30); };
  box.querySelectorAll("[data-cmmail]").forEach(b => b.onclick = () => cmCompose(s, b.dataset.cmmail === "new" ? null : b.dataset.cmmail));
  const q = $("cm-q"); if (q) q.oninput = () => { CM.q = q.value; const pos = q.selectionStart; drawStuComms(s); const n = $("cm-q"); if (n) { n.focus(); n.setSelectionRange(pos, pos); } };
  if ($("cm-by")) $("cm-by").onchange = e => { CM.by = e.target.value; drawStuComms(s); };
  if ($("cm-df")) $("cm-df").onchange = e => { CM.dfrom = e.target.value; drawStuComms(s); };
  if ($("cm-dt")) $("cm-dt").onchange = e => { CM.dto = e.target.value; drawStuComms(s); };
  if ($("cm-adclr")) $("cm-adclr").onclick = () => { CM.by = CM.dfrom = CM.dto = ""; drawStuComms(s); };
}
function drawStuComms(s) {
  const box = $("comms"); if (!box) return;
  box.innerHTML = cmShell(s); wireCmShell(s);
  const d = CM.data; if (!d) { $("cm-body").innerHTML = `<div class="skel"><i></i><i></i></div>`; return; }
  const q = CM.q.trim().toLowerCase(), all = d.items.filter(it => cmMatch(it, q) && cmFilterOk(it));
  // Quo limits how often it can be asked; say so plainly instead of its raw API message.
  const friendly = e => /rate limit/i.test(e) ? "Texts and calls couldn't load just now because Quo is busy. Close and reopen this tab in a minute." : e;
  const notes = (d.errors || []).length ? `<div class="cm-notes">${d.errors.map(e => `<p>${esc(friendly(e))}</p>`).join("")}</div>` : "";
  let body = "";
  if (CM.filter === "sms") body = cmSms(s, all.filter(i => i.kind === "sms"), d);
  else if (CM.filter === "calls") body = cmCalls(s, all.filter(i => i.kind === "call" || i.kind === "voicemail"), d);
  else if (CM.filter === "email") body = cmEmails(s, all.filter(i => i.kind === "email"));
  else if (CM.filter === "voicemail") body = cmVoicemails(all.filter(i => i.kind === "voicemail"));
  else body = cmTimeline(all);
  $("cm-body").innerHTML = notes + body;
  wireCmBody(s);
}
function cmTimeline(list) {
  if (!list.length) return `<div class="cm-empty">${icon("inbox")}<p>No texts, calls or emails with this student yet.</p></div>`;
  let day = "", out = `<div class="cm-sub"><b>Communication timeline</b><small>Newest first</small></div>`;
  list.slice(0, 120).forEach(it => {
    const dd = cmDay(it.at); if (dd !== day) { day = dd; out += `<p class="cm-day">${esc(dd)}</p>`; }
    const line = it.kind === "email" ? `<b>${esc(it.subject)}</b><small>${esc(unent(it.snippet || ""))}</small><em>Gmail${it.direction !== "incoming" && it.by ? " · Sent by " + esc(it.by) + (it.mailbox ? " (" + esc(it.mailbox) + ")" : "") : ""}${it.atts ? ` · ${it.atts} attachment${it.atts === 1 ? "" : "s"}` : ""}</em>`
      : it.kind === "sms" ? `<b>${esc(it.direction === "incoming" ? "Student → CAL ACE" : (it.by || "CAL ACE") + " → Student")}</b><small>${esc(it.text || (it.media && it.media.length ? "Photo" : ""))}</small><em>Quo${it.status ? " · " + esc(lab([["delivered", "Delivered"], ["received", "Received"], ["sent", "Sent"], ["failed", "Failed"], ["undelivered", "Not delivered"], ["queued", "Sending"]], it.status)) : ""}</em>`
      : `<b>${esc(cmMissed(it) ? "Not answered" : it.kind === "voicemail" ? "Left a voicemail" : (it.by ? (it.direction === "incoming" ? "Answered by " : "By ") + it.by : "Call") + (it.duration ? " · " + cmDur(it.duration) : ""))}</b>
         <small>${esc(it.summary ? it.summary.points.join(" ") : it.voicemail && it.voicemail.transcript ? it.voicemail.transcript : "")}</small><em>Quo${it.voicemail || it.duration > 0 ? " · Recording available" : ""}</em>`;
    out += `<button type="button" class="cm-card${cmMissed(it) ? " miss" : ""}" data-cmopen="${esc(it.id)}" data-kind="${it.kind}"><span class="cm-ic">${cmIcon(it)}</span><span class="cm-txt"><span class="cm-t">${esc(cmTitle(it))}</span>${line}</span><span class="cm-time">${esc(cmTime(it.at).replace(/^.*, /, ""))}</span></button>`;
  });
  return out;
}
function cmSms(s, list, d) {
  const msgs = list.slice().reverse(); let day = "";
  const bubbles = msgs.map(m => { const dd = cmDay(m.at), head = dd !== day ? `<p class="cm-day c">${esc(dd.replace(/^(Today|Yesterday) · /, ""))}</p>` : ""; day = dd;
    const me = m.direction === "outgoing";
    return head + `<div class="bub ${me ? "me" : ""}"><small>${esc(me ? (m.by || "CAL ACE") : s.first_name)} · ${esc(cmTime(m.at))}</small><p>${esc(m.text || "")}${(m.media || []).map(x => `<a href="${esc(x.url)}" target="_blank" rel="noopener">Attachment</a>`).join(" ")}</p>${me ? `<em>${esc(lab([["delivered", "Delivered ✓✓"], ["sent", "Sent ✓"], ["queued", "Sending…"], ["failed", "Failed"], ["undelivered", "Not delivered"]], m.status || ""))}</em>` : ""}</div>`; }).join("");
  const ready = CM.status && CM.status.quo && CM.status.quo.ready;
  return `<div class="cm-sub"><b>SMS conversation</b><small>${esc(s.first_name + " " + s.last_name)} · Quo</small></div>
    <div class="chat" id="cm-chat">${bubbles || `<p class="cm-empty">No texts yet.</p>`}</div>
    <div class="cm-compose"><textarea id="cm-sms" rows="3" maxlength="1600" placeholder="${ready ? "Write a text to " + esc(s.first_name) + "…" : "Connect Quo on the Communications page to send texts."}"${ready && d.phone ? "" : " disabled"}></textarea>
      <div class="cm-cbar"><span id="cm-count">0/1600</span><button class="primary" type="button" id="cm-send"${ready && d.phone ? "" : " disabled"}>${icon("send")} Send SMS</button></div>
      <p class="small-note cm-as">Sending as: <b>${esc((CM.status && CM.status.me && CM.status.me.name) || (S.me && S.me.name) || "you")}</b> · CAL ACE · Quo${d.quo_number ? " " + esc(d.quo_number) : ""}${d.phone ? " · To " + esc(d.phone) : ""}</p></div>`;
}
function cmCalls(s, list) {
  const calls = list, inc = calls.filter(c => c.direction === "incoming" && !cmMissed(c)).length, out = calls.filter(c => c.direction === "outgoing").length, miss = calls.filter(cmMissed).length;
  return `<div class="cm-sub"><b>Call history</b></div>
    <div class="cm-stats"><div><small>Incoming</small><b>${inc}</b></div><div><small>Outgoing</small><b>${out}</b></div><div class="miss"><small>Missed</small><b>${miss}</b></div></div>
    ${calls.length ? calls.map(c => cmCallCard(s, c)).join("") : `<p class="cm-empty">No calls with this student yet.</p>`}`;
}
function cmCallCard(s, c) {
  const open = CM.open[c.id], det = CM.detail[c.id], tel = String(s.phone || "").replace(/[^\d+]/g, "");
  const head = `<div class="cm-callh" data-cmtoggle="${esc(c.id)}"><span class="cm-ic">${cmIcon(c)}</span><span class="cm-txt"><span class="cm-t">${esc(cmTitle(c))}</span><small>${esc(cmTime(c.at))}${c.by ? " · " + esc((c.direction === "incoming" ? "Answered by " : "") + c.by) : cmMissed(c) ? " · Not answered" : ""}</small></span>
    ${c.duration ? `<b class="cm-dur">${esc(cmDur(c.duration))}</b>` : tel ? `<a class="cm-cb" href="tel:${esc(tel)}" title="Call back" aria-label="Call back">${icon("phone")}</a>` : ""}</div>`;
  if (!open) return `<div class="cm-call${cmMissed(c) ? " miss" : ""}">${head}</div>`;
  const rec = det ? (det.recordings.length ? det.recordings.map(r => `<audio controls preload="none" src="${esc(r.url)}"></audio>`).join("") : `<p class="small-note">No recording for this call.</p>`) : `<p class="small-note">Loading recording…</p>`;
  const vm = c.voicemail ? `<div class="cm-box"><p class="cm-lab">Voicemail</p>${c.voicemail.url ? `<audio controls preload="none" src="${esc(c.voicemail.url)}"></audio>` : ""}${c.voicemail.transcript ? `<p>${esc(c.voicemail.transcript)}</p>` : ""}</div>` : "";
  const sum = c.summary ? `<div class="cm-ai"><p class="cm-lab">${icon("sparkle")} AI call summary</p>${c.summary.points.map(p => `<p>${esc(p)}</p>`).join("")}
      ${c.summary.next.length ? `<p class="cm-lab" style="margin-top:10px">Action items</p><ul>${c.summary.next.map(n => `<li>${esc(n)}</li>`).join("")}</ul><button class="ghost" type="button" data-cmfollow="${esc(c.id)}">Compose follow-up email</button>` : ""}</div>` : "";
  const tr = det && det.transcript.length ? `<details class="cm-tr"><summary>View full transcript</summary>${det.transcript.map(x => `<p><b>${esc(x.who)}</b> ${esc(x.text)}</p>`).join("")}</details>` : "";
  return `<div class="cm-call open${cmMissed(c) ? " miss" : ""}">${head}${c.duration ? `<div class="cm-box"><p class="cm-lab">Call recording</p>${rec}</div>` : ""}${vm}${sum}${tr}</div>`;
}
function cmVoicemails(list) {
  return `<div class="cm-sub"><b>Voicemail</b></div>` + (list.length ? list.map(v => `<div class="cm-call open"><div class="cm-callh"><span class="cm-ic">${cmIcon(v)}</span><span class="cm-txt"><span class="cm-t">Voicemail</span><small>${esc(cmTime(v.at))}${v.voicemail && v.voicemail.duration ? " · " + esc(cmDur(v.voicemail.duration)) : ""}</small></span></div>
    <div class="cm-box">${v.voicemail && v.voicemail.url ? `<audio controls preload="none" src="${esc(v.voicemail.url)}"></audio>` : `<p class="small-note">The recording is still processing.</p>`}${v.voicemail && v.voicemail.transcript ? `<p>${esc(v.voicemail.transcript)}</p>` : ""}</div></div>`).join("") : `<p class="cm-empty">No voicemails from this student.</p>`);
}
function cmEmails(s, list) {
  return `<div class="cm-sub"><span><b>Email conversations</b><small>CAL ACE mailbox${CM.status && CM.status.gmail && CM.status.gmail.account ? " · " + esc(CM.status.gmail.account) : ""} · includes emails staff sent from their own work email</small></span><button class="cm-new" type="button" data-cmmail="new">+ Compose</button></div>`
    + (list.length ? list.map(m => { const full = CM.open[m.id] && CM.mail[m.id];
      if (!CM.open[m.id]) return `<button type="button" class="cm-card" data-cmtoggle="${esc(m.id)}"><span class="cm-ic">${icon("mail")}</span><span class="cm-txt"><b>${esc(m.subject)}</b><small>${esc(m.direction === "incoming" ? m.from : (m.by ? "Sent by " + m.by : "Sent") + (m.mailbox ? " from " + m.mailbox : "") + " to " + s.first_name)} · ${esc(cmTime(m.at))}</small><small>${esc(unent(m.snippet || ""))}</small></span>${m.atts ? `<span class="cm-time">📎 ${m.atts}</span>` : ""}</button>`;
      if (!full) return `<div class="cm-mail"><p class="small-note">Opening…</p></div>`;
      return `<div class="cm-mail"><div class="cm-mh"><span class="av" style="--av:${avColor(full.from)}">${esc(initials(full.from.replace(/<.*>/, "") || "?"))}</span><span><b>${esc(full.from.replace(/<.*>/, "").replace(/"/g, "").trim() || full.from)}</b><small>To: ${esc(full.to)}${full.cc ? " · Cc: " + esc(full.cc) : ""}</small></span><small class="cm-time">${esc(cmTime(full.date))}</small><button class="x" type="button" data-cmtoggle="${esc(m.id)}" aria-label="Close email">×</button></div>
        <h4>${esc(full.subject || "(no subject)")}</h4>
        <iframe class="cm-frame" sandbox="" referrerpolicy="no-referrer" title="Email body" srcdoc="${esc(full.html ? full.html : `<pre style="white-space:pre-wrap;font:14px/1.5 sans-serif">${esc(full.text)}</pre>`)}"></iframe>
        ${full.atts.length ? `<p class="cm-lab">${full.atts.length} attachment${full.atts.length === 1 ? "" : "s"}</p><div class="cm-atts">${full.atts.map(a => `<button type="button" class="cm-att" data-cmatt="${esc(m.id)}|${esc(a.id)}|${esc(a.name)}|${esc(a.type)}">${icon("file")}<span>${esc(a.name)}</span><small>${Math.max(1, Math.round(a.size / 1024))} KB</small></button>`).join("")}</div>` : ""}
        <div class="cm-mailacts"><button class="ghost" type="button" data-cmreply="${esc(m.id)}">↩ Reply</button><button class="ghost" type="button" data-cmreply="${esc(m.id)}" data-all="1">Reply all</button><button class="ghost" type="button" data-cmfwd="${esc(m.id)}">Forward</button></div></div>`; }).join("")
      : `<p class="cm-empty">No emails with ${esc(s.email || "this student")} yet.</p>`);
}
function wireCmBody(s) {
  const box = $("cm-body"); if (!box) return;
  box.querySelectorAll("[data-cmopen]").forEach(b => b.onclick = () => { const k = b.dataset.kind; CM.filter = k === "sms" ? "sms" : k === "email" ? "email" : k === "voicemail" ? "voicemail" : "calls"; CM.open[b.dataset.cmopen] = true; drawStuComms(s); cmLoad(s, b.dataset.cmopen, k); });
  box.querySelectorAll("[data-cmtoggle]").forEach(b => b.onclick = e => { if (e.target.closest("a")) return; const id = b.dataset.cmtoggle; CM.open[id] = !CM.open[id]; drawStuComms(s); if (CM.open[id]) cmLoad(s, id, CM.filter === "email" ? "email" : "call"); });
  box.querySelectorAll("[data-cmmail]").forEach(b => b.onclick = () => cmCompose(s, null));
  box.querySelectorAll("[data-cmfollow]").forEach(b => b.onclick = () => { const c = CM.data.items.find(i => i.id === b.dataset.cmfollow); cmCompose(s, null, { subject: "Following up on our call", html: `<p>Hi ${esc(s.first_name)},</p><p>Thank you for calling CAL ACE today. As discussed:</p><ul>${(c.summary.next || []).map(n => `<li>${esc(n)}</li>`).join("")}</ul><p>Let us know if you have any questions.</p>` }); });
  box.querySelectorAll("[data-cmreply]").forEach(b => b.onclick = () => { const m = CM.mail[b.dataset.cmreply]; if (m) cmCompose(s, null, { subject: /^re:/i.test(m.subject) ? m.subject : "Re: " + m.subject, html: `<p></p>${cmQuote(m)}`, cc: b.dataset.all ? m.cc : "" }); });
  box.querySelectorAll("[data-cmfwd]").forEach(b => b.onclick = () => { const m = CM.mail[b.dataset.cmfwd]; if (m) cmCompose(s, null, { to: "", subject: /^fwd?:/i.test(m.subject) ? m.subject : "Fwd: " + m.subject, html: `<p></p><p>---------- Forwarded message ----------<br>From: ${esc(m.from)}<br>Date: ${esc(new Date(m.date).toLocaleString())}<br>Subject: ${esc(m.subject)}<br>To: ${esc(m.to)}</p>${cmQuote(m, true)}` }); });
  box.querySelectorAll("[data-cmatt]").forEach(b => b.onclick = async () => {
    const [mid, aid, name, type] = b.dataset.cmatt.split("|"); b.disabled = true;
    try { const r = await commsCall("attachment", { message_id: mid, attachment_id: aid }); const bin = atob(r.data), u = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i);
      const url = URL.createObjectURL(new Blob([u], { type: type || "application/octet-stream" })), a = document.createElement("a"); a.href = url; a.download = name; document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(url), 4000); }
    catch (e) { toast(e.message); } b.disabled = false;
  });
  const ta = $("cm-sms"), send = $("cm-send");
  if (ta) { ta.oninput = () => { $("cm-count").textContent = ta.value.length + "/1600"; }; ta.onkeydown = e => { if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) send.click(); }; }
  if (send) send.onclick = async () => {
    const text = ta.value.trim(); if (!text) return; send.disabled = true; send.textContent = "Sending…";
    try { const r = await commsCall("sms", { student_id: s.id, text }); CM.data.items.unshift(r.item); ta.value = ""; drawStuComms(s); toast("Text sent."); }
    catch (e) { toast(e.message); send.disabled = false; send.innerHTML = icon("send") + " Send SMS"; }
  };
  const chat = $("cm-chat"); if (chat) chat.scrollTop = chat.scrollHeight;
}
async function cmLoad(s, id, kind) {
  try {
    if (kind === "email") { if (!CM.mail[id]) { CM.mail[id] = await commsCall("email", { id }); if (CM.sid === s.id && drawerTab === "comms") drawStuComms(s); } }
    else if (/^AC/.test(id) && !CM.detail[id]) { const it = (CM.data.items || []).find(i => i.id === id); if (it && (it.duration > 0)) { CM.detail[id] = await commsCall("call", { call_id: id }); if (CM.sid === s.id && drawerTab === "comms") drawStuComms(s); } }
  } catch (e) { if (kind !== "email") CM.detail[id] = { recordings: [], transcript: [], error: e.message }; else CM.open[id] = false; toast(e.message); if (CM.sid === s.id && drawerTab === "comms") drawStuComms(s); }
}
function cmQuote(m, fwd) {
  const body = m.html ? m.html.replace(/<(script|style)[\s\S]*?<\/\1>/gi, "") : `<p>${esc(m.text).replace(/\n/g, "<br>")}</p>`;
  return `${fwd ? "" : `<p>On ${esc(new Date(m.date).toLocaleString("en-US", { dateStyle: "medium", timeStyle: "short" }))}, ${esc(m.from)} wrote:</p>`}<blockquote style="margin:0 0 0 .8ex;border-left:1px solid #ccc;padding-left:1ex">${body}</blockquote>`;
}
function cmCompose(s, _id, o) {
  o = o || {};
  openComposer({ title: o.subject ? o.subject : "Email " + s.first_name + " " + s.last_name, sub: "Choose who it's from: your work email or the CAL ACE mailbox", to: o.to != null ? o.to : s.email || "", subject: o.subject || "", html: o.html || "", student: s, pickTemplate: !o.subject, cc: o.cc || "" });
}

/* The Communications page: everything new from students in one feed. */
const CM_FEED = [["unread", "Unread"], ["all", "All"], ["sms", "Texts"], ["calls", "Calls & voicemail"], ["email", "Email"]];
async function renderComms() {
  const w = $("wrap");
  if (!S.comm) { w.innerHTML = `<div class="skel"><i></i><i></i><i></i></div>`; loadComm(); return; }
  const st = await commsStatus(); if (S.page !== "comms") return;
  const q = st.quo || {}, g = st.gmail || {}, admin = isAdmin();
  const setup = !q.ready || !g.can_read ? `<section class="cm-setup"><h2>Finish connecting</h2>
      <div class="cm-step${q.key ? " done" : ""}"><b>1. Quo API key</b><p>${q.key ? "Added." : `In Quo, go to Settings → API and create a key. Then in Supabase, open <a href="https://supabase.com/dashboard/project/gtltpewsxxycrmnnhqum/functions/secrets" target="_blank" rel="noopener">Edge Functions → Secrets</a> and add <code>QUO_API_KEY</code> with that key. Don't paste it anywhere else.`}</p></div>
      <div class="cm-step${q.ready ? " done" : ""}"><b>2. Which Quo number</b><p>${q.ready ? `Texts and calls use ${esc(q.phone_number || "")}${q.name ? " (" + esc(q.name) + ")" : ""}. ${q.live ? "Live updates are on." : ""}` : q.key ? (admin ? `<span id="cm-nums">Loading the workspace's numbers…</span>` : "Ask an admin to choose the CAL ACE number.") : "After the key is added."}</p></div>
      <div class="cm-step${g.can_read ? " done" : ""}"><b>3. CAL ACE mailbox</b><p>${g.can_read ? `Reading and sending as ${esc(g.account)}.` : `On the <button type="button" class="linkish-ink" data-page="drive">Google Cloud</button> page, connect the sending account (calace@cna.school) again and allow <b>Read your email</b> as well as sending.`}</p></div></section>` : "";
  const list = S.comm.filter(e => {
    if (CM.feed === "unread" && (e.read_at || e.direction !== "incoming")) return false;
    if (CM.feed === "sms" && e.kind !== "sms") return false; if (CM.feed === "calls" && !(e.kind === "call" || e.kind === "voicemail")) return false; if (CM.feed === "email" && e.kind !== "email") return false;
    const qq = CM.fq.trim().toLowerCase(); return !qq || [e.who, e.preview, e.title, e.phone, e.email].filter(Boolean).join(" ").toLowerCase().includes(qq);
  });
  const unread = S.comm.filter(e => !e.read_at && e.direction === "incoming").length;
  w.innerHTML = `<div class="cmp">${setup}
    <div class="cmp-bar"><div class="cm-filters wrapf" role="tablist">${CM_FEED.map(([k, l]) => `<button type="button" role="tab" data-cmfeed="${k}" aria-selected="${CM.feed === k}"><span>${l}${k === "unread" && unread ? ` <i class="cm-badge">${unread}</i>` : ""}</span></button>`).join("")}</div>
      <div class="cm-search">${icon("search")}<input id="cmp-q" type="search" placeholder="Search names, numbers, messages…" value="${esc(CM.fq)}" aria-label="Search the feed"></div>
      ${unread ? `<button class="ghost" type="button" id="cmp-allread">Mark all read</button>` : ""}</div>
    ${list.length ? `<div class="cmp-list">${list.slice(0, 200).map(e => { const it = { kind: e.kind, direction: e.direction, status: e.status };
      return `<button type="button" class="cmp-row${!e.read_at && e.direction === "incoming" ? " new" : ""}${cmMissed(it) ? " miss" : ""}" data-cmev="${e.id}">
        <span class="av" style="--av:${avColor(e.who || e.phone || "?")}">${esc(initials(e.who && !/^\+/.test(e.who) ? e.who : "?"))}</span>
        <span class="cmp-main"><b>${esc(e.who || e.phone || e.email || "Unknown")}${e.student_id ? "" : ` <small class="cc-tag mute">Not in the tracker</small>`}</b>
          <small><span class="cm-k">${cmIcon(it)}${esc(e.title || cmTitle(it))}</span> ${esc(unent(e.preview || ""))}</small></span>
        <span class="cm-time">${esc(cmTime(e.occurred_at))}</span></button>`; }).join("")}</div>`
      : `<div class="empty"><h3>${CM.feed === "unread" ? "All caught up" : "Nothing here yet"}</h3><p>${q.ready || g.can_read ? "New texts, calls, voicemails and emails from students show up here as they arrive." : "Once Quo and the mailbox are connected, new activity from students shows up here."}</p></div>`}</div>`;
  w.querySelectorAll("[data-cmfeed]").forEach(b => b.onclick = () => { CM.feed = b.dataset.cmfeed; renderComms(); });
  const qi = $("cmp-q"); qi.oninput = () => { CM.fq = qi.value; const p = qi.selectionStart; renderComms().then(() => { const n = $("cmp-q"); if (n) { n.focus(); n.setSelectionRange(p, p); } }); };
  if ($("cmp-allread")) $("cmp-allread").onclick = async () => {
    const ids = S.comm.filter(e => !e.read_at && e.direction === "incoming").map(e => e.id), now = new Date().toISOString();
    const { error } = await sb.from("comm_events").update({ read_at: now, read_by: S.me.email }).in("id", ids); if (error) { toast(errText(error)); return; }
    S.comm.forEach(e => { if (ids.includes(e.id)) e.read_at = now; }); renderRail(); renderComms();
  };
  w.querySelectorAll("[data-cmev]").forEach(b => b.onclick = async () => {
    const e = S.comm.find(x => x.id === +b.dataset.cmev); if (!e) return;
    if (!e.read_at) { e.read_at = new Date().toISOString(); sb.from("comm_events").update({ read_at: e.read_at, read_by: S.me.email }).eq("id", e.id).then(() => {}); renderRail(); }
    if (e.student_id && S.students.some(x => x.id === e.student_id)) { CM.filter = e.kind === "sms" ? "sms" : e.kind === "email" ? "email" : e.kind === "voicemail" ? "voicemail" : "calls"; CM.sid = null; openDrawer(e.student_id, "comms"); }
    else { renderComms(); toast(e.phone ? `${e.phone} isn't a student in the tracker. Add them as a student or lead to keep their conversation here.` : "This sender isn't in the tracker."); }
  });
  if ($("cm-nums")) {
    try { const r = await commsCall("quo-numbers", null, "GET"); const el = $("cm-nums"); if (!el) return;
      el.innerHTML = r.numbers.length ? `<select id="cm-num" aria-label="Quo number">${r.numbers.map(n => `<option value="${esc(n.id)}">${esc((n.formatted || n.number) + (n.name ? " · " + n.name : ""))}</option>`).join("")}</select> <button class="primary" type="button" id="cm-numgo">Use this number</button>` : "No phone numbers in this Quo workspace.";
      if ($("cm-numgo")) $("cm-numgo").onclick = async () => { const b = $("cm-numgo"); b.disabled = true; b.textContent = "Connecting…";
        try { await commsCall("quo-setup", { phone_number_id: $("cm-num").value }); await commsStatus(true); toast("Quo connected. New texts and calls will show up here live."); renderComms(); } catch (x) { toast(x.message); b.disabled = false; b.textContent = "Use this number"; } };
    } catch (x) { const el = $("cm-nums"); if (el) el.textContent = x.message; }
  }
}

/* ---------------- Student Portal: the student dashboard link and announcements ---------------- */
const PORTAL_URL = "https://portal.calacenursingacademy.com/student/";
const portalEdit = () => isAdmin() || can("cna", 2);
async function renderPortal() {
  const w = $("wrap"), edit = portalEdit();
  if (!S.announcements) { w.innerHTML = `<div class="skel"><i></i><i></i></div>`; const { data, error } = await sb.from("announcements").select("*").order("pinned", { ascending: false }).order("starts_on", { ascending: false }); S.announcements = error ? [] : data; if (S.page !== "portal") return; }
  const list = S.announcements, t = ISO_TODAY;
  const status = a => a.starts_on > t ? `<span class="cc-tag">Starts ${esc(fmtDate(a.starts_on, false))}</span>` : a.ends_on && a.ends_on < t ? `<span class="cc-tag mute">Ended</span>` : `<span class="cc-tag ok">Showing</span>`;
  const who = a => a.cohort_id ? (S.cohorts.find(c => c.id === a.cohort_id) ? `${lab(PROGRAMS, S.cohorts.find(c => c.id === a.cohort_id).program)} ${fmtDate(S.cohorts.find(c => c.id === a.cohort_id).start_date)}` : "One start date") : a.program ? lab(PROGRAMS, a.program) + " students" : "All students";
  w.innerHTML = `<div class="cc">
    <div class="cc-reg"><span>${icon("link")}<span><b>Student dashboard</b><small>${esc(PORTAL_URL)}</small></span></span>
      <span class="cc-reg-acts"><button class="ghost" type="button" data-ccreg="${esc(PORTAL_URL)}">Copy link</button><a class="ghost btnlink" href="${esc(PORTAL_URL)}" target="_blank" rel="noopener">Open</a></span></div>
    <p class="small-note">Students sign in with the email they registered with: their password, or a 6-digit code by email. They see their class calendar, attendance, billing, requirements, clinical info, these announcements, their LMS (materials, quizzes and grades), Chat and school email, and can update their phone, address and emergency contact (each change shows in Logs).${S.drive && S.drive.can_send ? "" : " <b>Sign-in codes are emailed through Supabase until a Gmail sending account is connected on the Google Cloud page; connect it before inviting students.</b>"}</p>
    <div class="cc-head"><div><h2>Announcements</h2><p class="small-note">Shown on the student dashboard. Pinned ones also appear at the top of the student's Home page.</p></div>
      <div class="cc-acts">${edit ? `<button class="primary" type="button" id="an-add">+ New announcement</button>` : ""}</div></div>
    ${list.length ? `<div class="cc-list">${list.map(a => `<button type="button" class="cc-card" data-ann="${a.id}"><span class="cc-date"><b>${a.pinned ? "📌 " : ""}${esc(a.title)}</b><small>${esc((a.body || "").slice(0, 120))}${(a.body || "").length > 120 ? "…" : ""}</small></span>
      <span class="cc-tags">${status(a)}<span class="cc-tag">${esc(who(a))}</span><span class="cc-tag">${esc(fmtDate(a.starts_on))}${a.ends_on ? " – " + esc(fmtDate(a.ends_on)) : ""}</span></span></button>`).join("")}</div>`
      : `<div class="empty"><h3>No announcements yet</h3><p>${edit ? "Click <b>+ New announcement</b> to post one to students." : "Staff with CNA edit access can post announcements."}</p></div>`}
  </div>`;
  w.querySelectorAll("[data-ccreg]").forEach(b => b.onclick = async () => { try { await navigator.clipboard.writeText(b.dataset.ccreg); toast("Link copied"); } catch (e) { toast("Couldn't copy the link."); } });
  if ($("an-add")) $("an-add").onclick = () => openAnnouncement(null);
  w.querySelectorAll("[data-ann]").forEach(b => b.onclick = () => openAnnouncement(+b.dataset.ann));
}
function openAnnouncement(id) {
  const a = id ? S.announcements.find(x => x.id === id) : { title: "", body: "", program: "", cohort_id: null, pinned: false, starts_on: ISO_TODAY, ends_on: "" };
  if (!a) return;
  const cohorts = S.cohorts.filter(c => !c.archived && cohortEnd(c, "weekend") >= ISO_TODAY).sort((x, y) => x.start_date.localeCompare(y.start_date));
  const form = `<section><div class="fg">
      ${field("an-title", "Title", a.title, "text", "w")}
      <div class="f w"><label for="an-body">Message</label><textarea id="an-body" rows="6">${esc(a.body || "")}</textarea></div>
      ${sel("an-who", "Who sees it", a.cohort_id ? "c" + a.cohort_id : a.program || "", [["", "All students"], ["hybrid", "CNA Hybrid students"], ["in_person", "CNA In-Person students"]].concat(cohorts.map(c => ["c" + c.id, `${lab(PROGRAMS, c.program)} · starts ${fmtDate(c.start_date)}`])))}
      ${sel("an-pin", "Pinned", a.pinned ? "1" : "0", [["0", "No"], ["1", "Yes, show on Home"]])}
      ${field("an-start", "Show from", a.starts_on || ISO_TODAY, "date")}${field("an-end", "Show until (optional)", a.ends_on || "", "date")}
    </div></section>`;
  const ui = ccDrawer(id ? "Announcement" : "New announcement", "Shown on the student dashboard", form,
    portalEdit() ? `<button class="primary" type="button" id="cc-save">${id ? "Save changes" : "Post it"}</button><button class="ghost" type="button" data-close="1">Cancel</button>${id ? `<button class="danger" type="button" id="cc-del">Delete</button>` : ""}` : `<button class="ghost" type="button" data-close="1">Close</button>`);
  if (!portalEdit()) $("ccf").querySelectorAll("input,select,textarea").forEach(x => x.disabled = true); else $("ccf").querySelectorAll("input,select,textarea").forEach(x => x.disabled = false);
  if ($("cc-save")) $("cc-save").onclick = async () => {
    const b = $("cc-save"), whoV = $("an-who").value;
    const row = { title: $("an-title").value.trim(), body: $("an-body").value.trim() || null, program: whoV && !whoV.startsWith("c") ? whoV : null, cohort_id: whoV.startsWith("c") ? +whoV.slice(1) : null,
      pinned: $("an-pin").value === "1", starts_on: $("an-start").value || ISO_TODAY, ends_on: $("an-end").value || null };
    if (!row.title) return ui.fail("Give it a title.", b);
    if (row.ends_on && row.ends_on < row.starts_on) return ui.fail("The end date is before the start date.", b);
    if (!id) row.created_by = S.me.email;
    b.disabled = true;
    const q = id ? sb.from("announcements").update(row).eq("id", id) : sb.from("announcements").insert(row);
    const { data, error } = await q.select().single();
    if (error) { b.disabled = false; return ui.fail(/row-level|permission/i.test(error.message) ? "You need CNA edit access to post announcements." : errText(error), b); }
    upsertLocal(S.announcements, data); closeDrawer(); renderPortal(); toast(id ? "Announcement saved." : "Announcement posted. Students see it on their dashboard now.");
  };
  if ($("cc-del")) $("cc-del").onclick = async () => {
    const b = $("cc-del"); if (b.dataset.sure !== "1") { b.dataset.sure = "1"; b.textContent = "Delete for good?"; return; }
    const { error } = await sb.from("announcements").delete().eq("id", id); if (error) return ui.fail(errText(error), b);
    removeLocal(S.announcements, id); closeDrawer(); renderPortal(); toast("Announcement deleted.");
  };
}

function renderExport() {
  const w = $("wrap"), x = S.exportSet;
  if (!x || !x.keys.length) {
    w.innerHTML = `<div class="empty"><h3>Tick the students to export</h3><p>Go to any student list (CNA, Leads, RNA, HHA, BLS or CEU), tick the students you want, then click <b>Export CSV</b> in the bar at the bottom. They'll appear here, where you choose the columns and download the file.</p></div>`;
    return;
  }
  const rows = exportRows(), cols = exportCols(), groups = [...new Set(cols.map(c => c.g))];
  let pickedG; try { pickedG = JSON.parse(localStorage.getItem("calace.exportGroups." + x.kind) || "null"); } catch (e) {}
  if (!pickedG) pickedG = x.kind === "students" ? EXPORT_DEFAULT : groups;
  const names = rows.map(r => x.kind === "students" ? r.last_name + ", " + r.first_name : recName(OTHER[x.cfgKey], r));
  w.innerHTML = `<div class="ov expp">
    <section class="ov-sec"><h2>${rows.length} ${rows.length === 1 ? "student" : "students"} from ${esc(x.label)}</h2>
      <p class="exp-names">${esc(names.slice(0, 40).join(" · "))}${names.length > 40 ? ` <span class="small-note">and ${names.length - 40} more</span>` : ""}</p>
      <button class="lnk" type="button" id="exp-clear">Clear this selection</button></section>
    <section class="ov-sec"><h2>Columns</h2><div class="exp-groups">
      ${groups.map(g => { const gc = cols.filter(c => c.g === g); return `<details class="exp-g"><summary><label><input type="checkbox" data-expg="${esc(g)}"${pickedG.includes(g) ? " checked" : ""}> <b>${esc(g)}</b></label> <small>${gc.length} columns</small></summary>
        <div class="exp-cols">${gc.map(c => `<label><input type="checkbox" data-expc="${esc(g + "|" + c.l)}"${pickedG.includes(g) ? " checked" : ""}> ${esc(c.l)}</label>`).join("")}</div></details>`; }).join("")}
    </div></section>
    <section class="ov-sec exp-go">${field("exp-name", "File name", (x.label.replace(/[^\w-]+/g, "-") + "-" + ISO_TODAY).replace(/-+/g, "-"), "text")}
      <button class="primary" type="button" id="exp-dl">Download CSV</button><span class="small-note">Opens in Excel or Google Sheets.</span></section>
  </div>`;
  w.querySelectorAll("[data-expg]").forEach(cb => cb.onchange = () => { w.querySelectorAll(`[data-expc^="${CSS.escape(cb.dataset.expg)}|"]`).forEach(c => c.checked = cb.checked); });
  w.querySelectorAll("[data-expc]").forEach(cb => cb.onchange = () => { const g = cb.dataset.expc.split("|")[0], all = [...w.querySelectorAll(`[data-expc^="${CSS.escape(g)}|"]`)];
    const gb = w.querySelector(`[data-expg="${CSS.escape(g)}"]`); gb.checked = all.every(c => c.checked); gb.indeterminate = !gb.checked && all.some(c => c.checked); });
  $("exp-clear").onclick = () => { S.exportSet = null; render(); };
  $("exp-dl").onclick = () => {
    const chosen = cols.filter(c => { const b = w.querySelector(`[data-expc="${CSS.escape(c.g + "|" + c.l)}"]`); return b && b.checked; });
    if (!chosen.length) { toast("Tick at least one column."); return; }
    try { localStorage.setItem("calace.exportGroups." + x.kind, JSON.stringify(groups.filter(g => { const b = w.querySelector(`[data-expg="${CSS.escape(g)}"]`); return b && (b.checked || b.indeterminate); }))); } catch (e) {}
    downloadCsv(chosen.map(c => c.l), rows.map(r => chosen.map(c => c.f(r))), ($("exp-name").value.trim() || "students") + ".csv");
    toast(`Exported ${rows.length} ${rows.length === 1 ? "student" : "students"} with ${chosen.length} columns`);
  };
}
function downloadCsv(cols, rows, name) {
  const q = v => { v = String(v == null ? "" : v); if (/^[=+\-@]/.test(v)) v = "'" + v; return /[",\n\r]/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v; };
  const csv = [cols].concat(rows).map(r => r.map(q).join(",")).join("\r\n");
  const url = URL.createObjectURL(new Blob(["﻿" + csv], { type: "text/csv;charset=utf-8" }));
  const a = document.createElement("a"); a.href = url; a.download = name.endsWith(".csv") ? name : name + ".csv"; document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}
// Packet and Welcome Letter buttons in the student profile, with when each was last sent.
async function refreshProfileMail(s) {
  const box = $("pe-box"); if (!box) return;
  const draw = sent => {
    if (!$("pe-box") || draftId !== s.id) return;
    $("pe-box").innerHTML = PROFILE_EMAILS.map(([k, l]) => { const t = tplByKey(k), blank = !t || !String(t.body_html || "").replace(/<[^>]+>/g, "").trim(), last = sent[k];
      return `<button type="button" class="pe-btn" data-pe="${k}">${icon("mail")}<span><b>${esc(l)}</b><small>${blank ? "Not written yet" : last ? "Last sent " + esc(new Date(last).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" })) : "Not sent yet"}</small></span></button>`; }).join("");
    $("pe-box").querySelectorAll("[data-pe]").forEach(b => b.onclick = () => profileEmail(s, b.dataset.pe));
  };
  draw({});
  const { data } = await sb.from("email_sends").select("kind, sent_at").eq("student_id", s.id).eq("status", "sent").in("kind", PROFILE_EMAILS.map(x => x[0])).order("sent_at", { ascending: false });
  const sent = {}; (data || []).forEach(r => { if (!sent[r.kind]) sent[r.kind] = r.sent_at; });
  draw(sent);
}
function profileEmail(s, key) {
  const t = tplByKey(key), label = lab(PROFILE_EMAILS, key);
  const blank = !t || !String(t.body_html || "").replace(/<[^>]+>/g, "").trim();
  if (blank) {
    toast(`The ${label} isn't written yet. Write it in Tools › Email Templates.`);
    if (t && can("templates", 2)) { closeDrawer(); S.page = "templates"; render(); openTemplate(t.id); }
    return;
  }
  if (!s.email) { toast(`${s.first_name} has no email address. Add one in the profile first.`); return; }
  const noLink = /\{onboarding_link\}/.test(t.body_html) && !(S.settings.onboarding_link && S.settings.onboarding_link.url);
  const c = cohortOf(s), site = siteOf(s);
  const gaps = [!c && "start date", !s.schedule && "weekday or weekend", !site && "clinical site"].filter(Boolean);
  const letter = key === "welcome_letter";
  openComposer({ title: label, sub: `To ${s.first_name} ${s.last_name}`, to: s.email, subject: fillEmail(t.subject, s), html: fillEmail(t.body_html, s, true),
    atts: t.attachments || [], student: s, templateId: t.id, kind: key, onSent: () => openDrawer(s.id), letter,
    refill: { subject: () => fillEmail(t.subject, s), html: () => fillEmail(t.body_html, s, true) },
    notice: [noLink ? "The onboarding link isn't set yet, so that part of the email is empty. An admin can add it in Tools › Email Templates." : "",
      gaps.length ? `This student has no ${gaps.join(", ")} yet, so the email says "To be assigned" or "To be confirmed" there.` : ""].filter(Boolean).join(" ") });
}
function renderLeads() {
  const w = $("wrap");
  if (!S.loaded) { w.innerHTML = `<div class="skel" aria-label="Loading leads"><i></i><i></i><i></i><i></i></div>`; return; }
  const list = leadsFiltered();
  if (!list.length) {
    w.innerHTML = leadList().length
      ? `<div class="empty"><h3>No leads match</h3><p>Try another view or program, or clear the search.</p><button class="ghost" type="button" id="clear-filters">Clear filters</button></div>`
      : `<div class="empty"><h3>No leads right now</h3><p>Every CNA student has a payment recorded. New sign-ups without a payment will show up here.</p></div>`;
    return;
  }
  if (PHONE.matches) { w.innerHTML = `<p class="mc-count">${list.length} ${list.length === 1 ? "lead" : "leads"}</p><div class="mlist">${list.map((s, i) => leadCard(s, i)).join("")}</div>`; return; }
  const keepX = w.scrollLeft, keepY = w.scrollTop;
  w.innerHTML = `<table class="grid lgrid"><thead>
    <tr class="g"><th class="sticky"></th><th></th><th class="gs">Payment</th><th colspan="${FOLLOWUPS.length}" class="gs">Follow-up emails</th><th class="gs"></th></tr>
    <tr class="c"><th class="sticky lbl who" scope="col">${pickAll()}Students <span class="cnt">${list.length}</span></th><th class="lbl" scope="col">Next step</th>
      <th class="rot pw gs" scope="col"><div><span>Reg</span></div></th>
      ${FOLLOWUPS.map(([, l], j) => `<th class="rot${j === 0 ? " gs" : ""}" scope="col"><div><span>${esc(l.replace("Follow-up", "Email"))}</span></div></th>`).join("")}
      <th class="lbl gs" scope="col">Notes</th></tr></thead>
    <tbody>${list.map((s, i) => leadRow(s, i)).join("")}</tbody></table>
    <div class="legend"><span><i class="tk done">${CHECK}</i>Email sent (date below)</span><span>Tick a box after you send that email. Email 1 is due a day after sign-up, Email 2 three days after Email 1, Email 3 a week after Email 2.</span><span>Record the registration payment and the student moves to Paid on their CNA page.</span></div>`;
  w.scrollLeft = keepX; w.scrollTop = keepY;
  applyCrosshair();
}

/* ---------------- Business Overview ----------------
   Money collected (by the date paid), who paid, and paid/unpaid students for each current or upcoming start date. */
function payDay(p) { return p.paid_on || String(p.created_at || "").slice(0, 10); }
function payRange(k) {
  const d = new Date(TODAY), y = new Date(TODAY); y.setDate(y.getDate() - 1);
  if (k === "today") return [ISO_TODAY, ISO_TODAY];
  if (k === "yesterday") return [iso(y), iso(y)];
  if (k === "week") return [WEEK_FROM, WEEK_TO];
  if (k === "month") return [ISO_TODAY.slice(0, 7) + "-01", ISO_TODAY.slice(0, 7) + "-31"];
  const lm = new Date(d.getFullYear(), d.getMonth() - 1, 1); const ym = iso(lm).slice(0, 7);
  return [ym + "-01", ym + "-31"];
}
function paymentsIn(k) { const [a, b] = payRange(k); return S.payments.filter(p => { const d = payDay(p); return d && d >= a && d <= b; }); }
function ovTile(k, label, sub) {
  const ps = paymentsIn(k), total = ps.reduce((t, p) => t + num(p.amount), 0);
  const by = METHODS.map(([m, l]) => [l, ps.filter(p => p.method === m).reduce((t, p) => t + num(p.amount), 0)]).filter(([, v]) => v);
  const none = ps.filter(p => !p.method).reduce((t, p) => t + num(p.amount), 0); if (none) by.push(["No method", none]);
  return `<div class="ov-tile"><div class="ov-k">${esc(label)}<small>${esc(sub)}</small></div><div class="ov-v num">${money(total)}</div>
    <div class="ov-n">${ps.length} ${ps.length === 1 ? "payment" : "payments"}</div>
    ${by.length ? `<ul class="ov-by">${by.map(([l, v]) => `<li><span>${esc(l)}</span><b class="num">${money(v)}</b></li>`).join("")}</ul>` : ""}</div>`;
}
function ovBarRow(label, list, max, paid) {
  const p = list.filter(s => paid.has(s.id)).length, u = list.length - p, w = n => max ? (n / max * 100) : 0;
  const tip = `${label}: ${p} paid, ${u} unpaid, ${list.length} total`;
  return `<div class="ovb" title="${esc(tip)}"><div class="ovb-l">${esc(label)}</div>
    <div class="ovb-track" role="img" aria-label="${esc(tip)}">${p ? `<i class="ovb-paid" style="width:${w(p)}%"></i>` : ""}${u ? `<i class="ovb-unpaid" style="width:${w(u)}%"></i>` : ""}${!list.length ? `<span class="ovb-empty">No students yet</span>` : ""}</div>
    <div class="ovb-v"><b class="num">${p}</b> paid · <b class="num">${u}</b> unpaid</div></div>`;
}
/* Cohort Enrollment: each start date's groups (clinical facility x Weekday/Weekend) with PAID students only,
   because paying is what secures a student's spot at a facility. Each group is shown against the seat limit. */
function seatCap() { const v = S.settings.seat_cap; const n = num(v && typeof v === "object" ? (v.value ?? v.seats) : v); return n > 0 ? n : 13; }
function cohortEnd(c, sched) { return (sched === "weekend" && c.weekend_end) || c.weekday_end || c.weekend_end || iso(new Date(new Date(c.start_date + "T00:00:00").getTime() + 42 * 864e5)); }
function siteLabel(x) { return x ? (x.name || x.short_name) + (x.city && !(x.name || "").includes(x.city) ? " - " + x.city : "") : "No facility yet"; }
function cohortEnrollment(active, paid) {
  const cap = seatCap(), payers = active.filter(s => paid.has(s.id) && s.cohort_id);
  const ends = c => [c.weekday_end, c.weekend_end].filter(Boolean).sort().pop() || cohortEnd(c, "weekday");
  const cohorts = S.cohorts.filter(c => !c.archived || active.some(s => s.cohort_id === c.id)).sort((a, b) => a.start_date.localeCompare(b.start_date) || a.program.localeCompare(b.program));
  const siteById = id => S.sites.find(x => x.id === id) || null;
  const schedOf = (c, s) => c.program === "in_person" ? "in_person" : (s.schedule === "weekday" || s.schedule === "weekend") ? s.schedule : "none";
  const build = c => {
    // Seats belong to the class where the student does clinicals (Hybrid can be a later class); "not chosen yet" stays with theory.
    const here = payers.filter(s => s.clinical_later ? s.cohort_id === c.id : (s.clinical_cohort_id || s.cohort_id) === c.id), keys = new Map();
    const add = (siteId, sched) => { const k = siteId + "|" + sched; if (!keys.has(k)) keys.set(k, { siteId, sched }); };
    if (c.program === "in_person") S.sites.filter(x => x.kind === "in_person").forEach(x => add(x.id, "in_person"));
    else S.cohortSites.filter(cs => cs.cohort_id === c.id && cs.availability && cs.availability !== "off").forEach(cs => {
      if (cs.availability === "both" || cs.availability === "weekday") add(cs.site_id, "weekday");
      if (cs.availability === "both" || cs.availability === "weekend") add(cs.site_id, "weekend");
    });
    here.forEach(s => add(s.site_id || 0, schedOf(c, s)));
    const rows = [...keys.values()].map(g => {
      const site = siteById(g.siteId), n = here.filter(s => (s.site_id || 0) === g.siteId && schedOf(c, s) === g.sched).length;
      const kind = !site ? "none" : site.kind === "waitlist" ? "waitlist" : "group";
      const cs = S.cohortSites.find(x => x.cohort_id === c.id && x.site_id === g.siteId);
      const rowCap = (g.sched === "in_person" ? c.seats : cs && cs.seats) || cap;
      return { ...g, site, n, kind, cap: rowCap };
    }).filter(r => r.kind === "group" || r.n > 0)
      .sort((a, b) => ({ group: 0, waitlist: 1, none: 2 }[a.kind] - { group: 0, waitlist: 1, none: 2 }[b.kind]) || a.sched.localeCompare(b.sched) || siteLabel(a.site).localeCompare(siteLabel(b.site)));
    const groups = rows.filter(r => r.kind === "group");
    return { c, rows, total: here.length, groups: groups.length, full: groups.filter(r => r.n >= r.cap).length,
      waitlist: rows.filter(r => r.kind === "waitlist").reduce((t, r) => t + r.n, 0), unplaced: rows.filter(r => r.kind === "none").reduce((t, r) => t + r.n, 0), past: ends(c) < ISO_TODAY };
  };
  const all = cohorts.map(build), past = all.filter(x => x.past), now = all.filter(x => !x.past);
  const nowIds = new Set(now.map(x => x.c.id)), inNow = active.filter(s => nowIds.has(s.cohort_id));
  const paidN = inNow.filter(s => paid.has(s.id)).length, unpaidN = inNow.length - paidN;
  const pref = r => r.sched === "weekday" ? "Weekday" : r.sched === "weekend" ? "Weekend" : r.sched === "in_person" ? "In-Person" : "Not chosen";
  const badge = r => r.kind !== "group" ? `<span class="ce-b muted">${r.n} ${r.n === 1 ? "student" : "students"}</span>`
    : `<span class="ce-b ${r.n > r.cap ? "over" : r.n >= r.cap ? "full" : ""}">${r.n} / ${r.cap}${r.n > r.cap ? " · over by " + (r.n - r.cap) : r.n === r.cap ? " · full" : ""}</span>`;
  const item = x => `<details class="ce" data-ce="${x.c.id}"${(S.ovOpen || new Set()).has(x.c.id) ? " open" : ""}>
      <summary><span class="ce-date">${esc(fmtDate(x.c.start_date))}${x.c.program === "in_person" ? " <small>In-Person</small>" : ""}</span>
        <span class="ce-chip ok">${x.total} ${x.total === 1 ? "student" : "students"}</span><span class="ce-chip amb">${x.groups} ${x.groups === 1 ? "group" : "groups"}</span>
        ${x.waitlist ? `<span class="ce-chip amb">${x.waitlist} waitlist</span>` : ""}${x.full ? `<span class="ce-chip red">${x.full} full</span>` : ""}${x.unplaced ? `<span class="ce-chip red">${x.unplaced} need a facility</span>` : ""}</summary>
      ${x.rows.length ? `<table class="ce-t"><thead><tr><th>Preference</th><th>Group</th><th>Enrolled</th></tr></thead><tbody>
        ${x.rows.map(r => `<tr><td>${pref(r)}</td><td>${esc(r.kind === "waitlist" ? "Waitlist (pending clinical site)" : siteLabel(r.site))}</td><td>${badge(r)}</td></tr>`).join("")}</tbody></table>`
        : `<p class="small-note ce-empty">No facilities are open for this start date yet.</p>`}
    </details>`;
  return `<div class="ce-head"><p><b class="num">${paidN}</b> paid students (${unpaidN} unpaid sign-ups not counted) · capacity ${cap} per group unless set otherwise in Class Configuration. Click a date to expand.</p></div>
    ${past.length ? `<button type="button" class="ce-arch" data-ovarch="1" aria-pressed="${!!S.ovArch}">Archived (${past.length})</button>` : ""}
    <div class="ce-list">${S.ovArch ? past.map(item).join("") : ""}${now.map(item).join("")}</div>`;
}
function overviewHtml() {
  const range = S.ovRange || "today", paid = paidIds(), byFac = S.ovView === "site";
  // Who paid
  const recent = paymentsIn(range).slice().sort((a, b) => String(b.created_at || "").localeCompare(String(a.created_at || "")) || b.id - a.id);
  const rangeLabel = { today: "today", yesterday: "yesterday", week: "this week" }[range];
  const whoRows = recent.map(p => { const s = S.students.find(x => x.id === p.student_id);
    return `<tr><td>${s ? `<button class="doc__name" type="button" data-ovstu="${esc(s.id)}">${esc(s.first_name + " " + s.last_name)}</button>` : "Deleted student"}</td>
      <td>${esc(s ? lab(PROGRAMS, s.program) : "")}</td><td>${esc(stageName(p.stage))}</td><td class="num">${money(p.amount)}</td><td>${esc(methodName(p.method) || "—")}</td><td>${esc(fmtDate(payDay(p), false))}</td></tr>`; }).join("");
  // Students by start date: cohorts still running or upcoming, grouped by start month
  const active = S.students.filter(s => !s.withdrawn && !s.dropped);
  const ends = c => [c.weekday_end, c.weekend_end].filter(Boolean).sort().pop() || c.start_date;
  const cohorts = S.cohorts.filter(c => ends(c) >= ISO_TODAY && (!c.archived || active.some(s => s.cohort_id === c.id))).sort((a, b) => a.start_date.localeCompare(b.start_date) || a.program.localeCompare(b.program));
  const rowsFor = c => {
    const st = active.filter(s => s.cohort_id === c.id);
    if (c.program === "in_person") return [["In-Person", st]];
    const r = [["Weekday", st.filter(s => s.schedule === "weekday")], ["Weekend", st.filter(s => s.schedule === "weekend")]];
    const other = st.filter(s => s.schedule !== "weekday" && s.schedule !== "weekend"); if (other.length) r.push(["No schedule", other]);
    return r;
  };
  const all = cohorts.map(c => ({ c, rows: rowsFor(c) }));
  const max = Math.max(1, ...all.flatMap(x => x.rows.map(([, l]) => l.length)));
  const months = [...new Set(all.map(x => x.c.start_date.slice(0, 7)))];
  const monthCards = months.map(ym => {
    const items = all.filter(x => x.c.start_date.startsWith(ym)), studs = items.flatMap(x => x.rows.flatMap(([, l]) => l));
    const p = studs.filter(s => paid.has(s.id)).length;
    return `<article class="ov-month"><header><h3>${esc(monthLabel(ym))}</h3><span><b class="num">${studs.length}</b> students · <b class="num">${p}</b> paid · <b class="num">${studs.length - p}</b> unpaid</span></header>
      ${items.map(({ c, rows }) => `<div class="ov-cohort"><h4>${esc(fmtDate(c.start_date))} start <small>${esc(c.program === "in_person" ? "CNA In-Person" : "CNA Hybrid")}</small></h4>${rows.map(([l, list]) => ovBarRow(l, list, max, paid)).join("")}</div>`).join("")}
    </article>`;
  }).join("");
  return `<div class="ov">
    <section class="ov-sec"><h2>Money collected</h2>
      <div class="ov-tiles">${ovTile("today", "Today", fmtDate(ISO_TODAY, false))}${ovTile("week", "This week", fmtDate(WEEK_FROM, false) + " – " + fmtDate(WEEK_TO, false))}${ovTile("month", "This month", monthLabel(ISO_TODAY.slice(0, 7)))}${ovTile("last", "Last month", monthLabel(payRange("last")[0].slice(0, 7)))}</div>
      <p class="small-note">By the date each payment was made. Refunds recorded as negative amounts are subtracted.</p></section>
    <section class="ov-sec"><div class="ov-head"><h2>Who paid ${esc(rangeLabel)}</h2>
      <div class="tabs" role="group" aria-label="Period">${[["today", "Today"], ["yesterday", "Yesterday"], ["week", "This week"]].map(([k, l]) => `<button type="button" data-ovr="${k}" aria-pressed="${range === k}">${l}</button>`).join("")}</div></div>
      ${recent.length ? `<div class="ov-tablewrap"><table class="ledger-table ov-table"><thead><tr><th>Student</th><th>Program</th><th>Stage</th><th class="num">Amount</th><th>Method</th><th>Date</th></tr></thead><tbody>${whoRows}</tbody></table></div>`
        : `<p class="small-note">No payments recorded ${esc(rangeLabel)} yet.</p>`}</section>
    <section class="ov-sec"><div class="ov-head"><h2>${byFac ? "Cohort enrollment" : "Students by start date"}</h2>
      <div class="ov-head-r">${byFac ? "" : `<div class="ov-legend"><span><i class="ovb-paid"></i>Paid (any payment)</span><span><i class="ovb-unpaid"></i>Unpaid</span></div>`}
      <div class="tabs" role="group" aria-label="Group students">${[["date", "By start date"], ["site", "Cohort enrollment"]].map(([k, l]) => `<button type="button" data-ovview="${k}" aria-pressed="${(byFac ? "site" : "date") === k}">${l}</button>`).join("")}</div></div></div>
      ${byFac ? cohortEnrollment(active, paid) : `<p class="small-note">In-progress and upcoming start dates. Withdrawn and dropped students aren't counted. Bars share one scale.</p>
        ${monthCards ? `<div class="ov-months">${monthCards}</div>` : `<p class="small-note">No current or upcoming start dates.</p>`}`}</section>
  </div>`;
}
// The Business Overview now lives at the bottom of the Dashboard.
function wireOverview(w) {
  // Remember which start dates are expanded across live updates.
  w.querySelectorAll("details.ce").forEach(d => d.addEventListener("toggle", () => { S.ovOpen = S.ovOpen || new Set(); const id = +d.dataset.ce; if (d.open) S.ovOpen.add(id); else S.ovOpen.delete(id); }));
}

/* ---------------- Staff & permissions ---------------- */
let staffList = null, staffEditing = null;
async function loadStaff() {
  const { data, error } = await sb.from("staff").select("*").order("role").order("full_name");
  if (error) { toast(errText(error)); staffList = []; } else staffList = data;
  if (S.page === "staff") renderStaff();
}
function permsOf(m) { return m.role === "admin" ? Object.fromEntries(AREAS.map(([k]) => [k, 2]).concat([["delete", true], ["export", true], ["verify_payments", true], ["manage_promotions", true], ["approve_refunds", true]])) : { ...(ROLE_PRESETS[m.role] || {}), ...(m.permissions || {}) }; }
function accessSummary(m) {
  if (m.role === "admin") return "Everything";
  const p = permsOf(m), e = AREAS.filter(([k]) => num(p[k]) === 2).map(([, l]) => l), v = AREAS.filter(([k]) => num(p[k]) === 1).map(([, l]) => l);
  return [e.length ? "Edit: " + e.join(", ") : "", v.length ? "View: " + v.join(", ") : ""].filter(Boolean).join(" · ") || "No access";
}
function renderStaff() {
  const w = $("wrap");
  if (!staffList) { loadStaff(); w.innerHTML = `<div class="skel" aria-label="Loading staff"><i></i><i></i><i></i></div>`; return; }
  const edit = can("staff", 2);
  w.innerHTML = `<div class="ov staffp">
    ${edit ? `<section class="ov-sec"><h2>Add a staff member</h2>
      <form class="staff-add" id="staff-add" autocomplete="off">
        ${field("sa-email", "Email they sign in with", "", "email")}${field("sa-name", "Full name", "")}
        ${sel("sa-role", "Role", "office", ROLES.filter(([k]) => k !== "admin" || isAdmin()))}
        <button class="primary" type="submit" id="sa-go">Add</button><span class="err" id="sa-err" hidden></span>
      </form>
      <p class="small-note">They sign in at the tracker's address with this email and a password. After adding them, open "Change access" and set a temporary password; they choose their own at first sign-in. Their role sets their starting access, which you can change below.</p></section>` : ""}
    <section class="ov-sec"><h2>Staff <span class="cnt">${staffList.length}</span></h2>
      <div class="ov-tablewrap staff-wrap"><table class="ledger-table staff-table"><thead><tr><th>Name</th><th>Email</th><th>Role</th><th>Access</th><th>Status</th><th></th></tr></thead><tbody>
      ${staffList.map(m => `<tr class="${m.active ? "" : "off"}"><td><b>${esc(m.full_name || "—")}</b>${S.me && m.email === S.me.email ? ` <span class="flag wl">You</span>` : ""}</td><td>${esc(m.email)}</td>
        <td>${esc(lab(ROLES, m.role))}</td><td class="acc">${esc(accessSummary(m))}</td><td>${m.active ? "Active" : "Can't sign in"}</td>
        <td>${edit && (m.role !== "admin" || isAdmin()) ? `<button class="doc__name" type="button" data-staff="${esc(m.email)}">Change access</button>` : ""}</td></tr>`).join("")}
      </tbody></table></div>
      <p class="small-note">Google Cloud setup and the Project1 import are for admins only. Export CSV only hides the button; anyone who can view a page can still copy what's on it.</p></section>
    ${isAdmin() ? `<section class="ov-sec"><h2>Student dashboard master password</h2>
      <div class="cc-cal"><div class="cc-cal-h"><span>${icon("shield")}<span><b>Master password</b><small id="mp-stat">Checking…</small></span></span></div>
        <div class="cc-pin"><input type="password" id="mp-new" placeholder="New master password (10+ characters)" autocomplete="new-password" aria-label="New master password"><button class="ghost" type="button" id="mp-set">Set password</button><button class="lnk" type="button" id="mp-off" hidden>Turn off</button></div>
        <p class="small-note">Staff open any student's dashboard at <a href="https://portal.calacenursingacademy.com/student/" target="_blank" rel="noopener">the student dashboard</a> → <b>CAL ACE staff: open a student's dashboard</b>, with the student's email, their own staff email and this password. Every sign-in is logged in Logs. 3 wrong tries lock that student for 30 minutes; 10 wrong tries lock it for everyone for 30 minutes. Share it only with staff, and change it when someone leaves.</p></div></section>` : ""}
  </div>`;
  if ($("staff-add")) $("staff-add").addEventListener("submit", addStaff);
  if ($("mp-set")) wireMasterPassword();
}
async function wireMasterPassword() {
  const stat = on => { if (!$("mp-stat")) return; $("mp-stat").textContent = on ? "Set. Staff can open student dashboards with it." : "Not set: no one can use a master password."; $("mp-off").hidden = !on; };
  try { const { data } = await sb.rpc("student_master_is_set"); stat(!!data); } catch (e) { if ($("mp-stat")) $("mp-stat").textContent = "Couldn't check."; }
  $("mp-set").onclick = async () => {
    const v = $("mp-new").value; if (v.length < 10) { toast("Use at least 10 characters."); return; }
    $("mp-set").disabled = true;
    const { error } = await sb.rpc("set_student_master_password", { p_password: v });
    $("mp-set").disabled = false;
    if (error) { toast(errText(error)); return; }
    $("mp-new").value = ""; stat(true); toast("Master password saved.");
  };
  $("mp-off").onclick = async () => {
    if (!(await askConfirm({ title: "Turn off the master password?", text: "Staff won't be able to open student dashboards until an admin sets a new one.", ok: "Turn off", danger: true }))) return;
    const { error } = await sb.rpc("clear_student_master_password");
    if (error) { toast(errText(error)); return; }
    stat(false); toast("Master password turned off.");
  };
}
async function addStaff(e) {
  e.preventDefault();
  const email = $("sa-email").value.trim().toLowerCase(), name = $("sa-name").value.trim(), role = $("sa-role").value, err = $("sa-err");
  const fail = m => { err.hidden = false; err.textContent = m; shake($("sa-go")); };
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) return fail("Enter the email address they'll sign in with.");
  if (staffList.some(m => m.email === email)) return fail("That email is already on the staff list.");
  $("sa-go").disabled = true;
  const { error } = await sb.from("staff").insert({ email, full_name: name || null, role, active: true, permissions: role === "admin" ? {} : ROLE_PRESETS[role] });
  $("sa-go").disabled = false;
  if (error) return fail(errText(error));
  toast(`Added ${name || email} as ${lab(ROLES, role)}`); await loadStaff();
}
function openStaff(email) {
  const m = staffList.find(x => x.email === email); if (!m) return;
  staffEditing = email;
  const p = permsOf(m), self = S.me && S.me.email === m.email;
  const matrix = role => AREAS.map(([k, l, d]) => `<tr><th scope="row"><b>${esc(l)}</b><small>${esc(d)}</small></th>
    ${[0, 1, 2].map(v => `<td><label class="lvl"><input type="radio" name="p-${k}" value="${v}"${num(p[k]) === v ? " checked" : ""}${role === "admin" ? " disabled" : ""}><span>${["None", "View", "Edit"][v]}</span></label></td>`).join("")}</tr>`).join("");
  $("layer").innerHTML = `<div class="scrim" data-close="1"></div>
  <div class="drawer" role="dialog" aria-modal="true" aria-labelledby="dh-title">
    <div class="dh"><div><h2 id="dh-title">${esc(m.full_name || m.email)}</h2><p>${esc(m.email)}</p></div><button class="x" type="button" data-close="1" aria-label="Close">×</button></div>
    <form class="db" id="stf" autocomplete="off">
      <section><div class="fg">${field("st-name", "Full name", m.full_name || "")}
        ${sel("st-role", "Role", m.role, ROLES.filter(([k]) => k !== "admin" || isAdmin()))}</div>
        <p class="small-note" id="st-rolenote">${m.role === "admin" ? "Admins can see and change everything, including this page." : "Changing the role resets the boxes below to that role's starting access."}</p></section>
      <section><h3>Access</h3><table class="perm-table"><thead><tr><th></th><th>None</th><th>View</th><th>Edit</th></tr></thead><tbody id="st-matrix">${matrix(m.role)}</tbody></table>
        <div class="checks" style="margin-top:12px">${chk("st-delete", "Can delete students and sign-ups", !!p.delete)}${chk("st-export", "Can export CSV", !!p.export)}${chk("st-verify", "Can verify payments (confirm Zelle, cash, check)", !!p.verify_payments)}${chk("st-promo", "Can manage promotions &amp; pricing (promo codes, discounts, credits, referral credits)", !!p.manage_promotions)}${chk("st-refund", "Can approve and send refunds", !!p.approve_refunds)}</div></section>
      <section>${chk("st-active", "Can sign in (untick to turn off their access without removing them)", m.active)}${self ? `<p class="small-note">This is you. The tracker always keeps at least one active admin.</p>` : ""}</section>
      ${isAdmin() ? `<section><h3>Password</h3><p class="small-note" id="st-pwstat">Checking sign-in status…</p>
        <div class="fg">${field("st-pw", self ? "New password for you" : "Temporary password", "", "password")}</div>
        <p style="margin-top:8px"><button class="ghost" type="button" id="st-pwgo">${self ? "Change my password" : "Set temporary password"}</button>
          <button class="ghost" type="button" id="st-unlock" hidden>Unlock sign-in</button> <span class="err" id="st-pwerr" hidden></span></p>
        <p class="small-note">${self ? "You'll use the new password next time you sign in." : "Give them this password yourself (not by email). They'll be asked to choose their own the first time they sign in. Setting it also clears a lock."}</p></section>` : ""}
    </form>
    <div class="df"><button class="primary" type="button" id="st-save">Save access</button><button class="ghost" type="button" data-close="1">Cancel</button>
      ${self ? "" : `<button class="danger" type="button" id="st-del">Remove from staff</button>`}<span class="err" id="save-err" hidden></span></div>
  </div>`;
  const syncAdmin = () => { const admin = $("st-role").value === "admin"; document.querySelectorAll("#st-matrix input, #st-delete, #st-export, #st-verify, #st-promo, #st-refund").forEach(i => i.disabled = admin); };
  $("st-role").addEventListener("change", e => {
    const r = e.target.value, pre = r === "admin" ? permsOf({ role: "admin" }) : ROLE_PRESETS[r];
    AREAS.forEach(([k]) => { const i = document.querySelector(`input[name="p-${k}"][value="${num(pre[k])}"]`); if (i) i.checked = true; });
    $("st-delete").checked = !!pre.delete; $("st-export").checked = !!pre.export; $("st-verify").checked = !!pre.verify_payments; $("st-promo").checked = !!pre.manage_promotions; $("st-refund").checked = !!pre.approve_refunds;
    $("st-rolenote").textContent = r === "admin" ? "Admins can see and change everything, including this page." : "Changing the role resets the boxes below to that role's starting access.";
    syncAdmin();
  });
  syncAdmin();
  if ($("st-pwgo")) wireStaffPassword(m, self);
  $("stf").addEventListener("submit", e => e.preventDefault());
  $("st-save").onclick = saveStaff;
  if ($("st-del")) $("st-del").onclick = () => {
    $("st-del").outerHTML = `<span class="confirm" id="confirm">Remove ${esc(m.full_name || m.email)}? They won't be able to sign in. <button type="button" id="del-yes">Remove</button><button type="button" class="no" id="del-no">Keep</button></span>`;
    $("del-no").onclick = () => openStaff(email);
    $("del-yes").onclick = async () => { const { error } = await sb.from("staff").delete().eq("email", email); if (error) { const er = $("save-err"); er.hidden = false; er.textContent = errText(error); return; } closeDrawer(); toast(`Removed ${m.full_name || m.email} from staff`); loadStaff(); };
  };
}
function wireStaffPassword(m, self) {
  const stat = $("st-pwstat"), er = $("st-pwerr"), pw = $("st-pw");
  pw.autocomplete = "new-password";
  const refresh = async () => {
    try {
      const r = await staffAuth("status", null, "GET"), x = (r.staff || []).find(s => s.email === m.email) || {};
      if (!$("st-pwstat")) return;
      const bits = [x.has_password ? (x.must_change ? "Has a temporary password (must change it at sign-in)." : "Has a password.") : "No password yet — they can't sign in until you set one."];
      if (x.locked_until) bits.push(`Locked after 3 wrong passwords until ${new Date(x.locked_until).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}.`);
      else if (x.failures) bits.push(`${x.failures} wrong ${x.failures === 1 ? "try" : "tries"} recently.`);
      stat.textContent = bits.join(" "); $("st-unlock").hidden = !x.locked_until;
    } catch (e) { if ($("st-pwstat")) stat.textContent = "Couldn't check sign-in status: " + e.message; }
  };
  refresh();
  $("st-pwgo").onclick = async () => {
    er.hidden = true;
    const v = pw.value;
    if (v.length < 8) { er.hidden = false; er.textContent = "Use at least 8 characters."; return; }
    $("st-pwgo").disabled = true;
    try {
      if (self) await staffAuth("set-password", { password: v }); else await staffAuth("admin-set", { email: m.email, password: v });
      pw.value = ""; toast(self ? "Your password is changed." : `Temporary password set for ${m.full_name || m.email}.`); refresh();
    } catch (e) { er.hidden = false; er.textContent = e.message; }
    $("st-pwgo").disabled = false;
  };
  $("st-unlock").onclick = async () => {
    try { await staffAuth("admin-unlock", { email: m.email }); toast(`Unlocked ${m.full_name || m.email}.`); refresh(); }
    catch (e) { er.hidden = false; er.textContent = e.message; }
  };
}
async function saveStaff() {
  const m = staffList.find(x => x.email === staffEditing); if (!m) return;
  const role = $("st-role").value, perms = {};
  AREAS.forEach(([k]) => { const i = document.querySelector(`input[name="p-${k}"]:checked`); perms[k] = i ? +i.value : 0; });
  perms.delete = $("st-delete").checked; perms.export = $("st-export").checked; perms.verify_payments = $("st-verify").checked; perms.manage_promotions = $("st-promo").checked; perms.approve_refunds = $("st-refund").checked;
  const patch = { full_name: $("st-name").value.trim() || null, role, active: $("st-active").checked, permissions: role === "admin" ? {} : perms };
  $("st-save").disabled = true;
  const { error } = await sb.from("staff").update(patch).eq("email", m.email);
  if (error) { $("st-save").disabled = false; const er = $("save-err"); er.hidden = false; er.textContent = errText(error); return; }
  if (S.me && S.me.email === m.email) Object.assign(S.me, patch);
  closeDrawer(); toast(`Saved access for ${patch.full_name || m.email}`); await loadStaff(); render();
}

/* ---------------- Dashboard ----------------
   Standing ring and this week's payments up top, the next start dates as cards, recent payments as rows,
   and a right column with the newest students and the latest activity. Everything comes from data already loaded. */
const METHOD_TILE = { stripe: "#6E62E5", zelle: "#8A4FD8", cash: "#0D9488", terminal: "#E9A23B", check: "#E0533C" };
function smoothPath(pts) {
  if (!pts.length) return "";
  let d = `M${pts[0][0]},${pts[0][1]}`;
  for (let i = 0; i < pts.length - 1; i++) {
    const p0 = pts[i - 1] || pts[i], p1 = pts[i], p2 = pts[i + 1], p3 = pts[i + 2] || p2;
    d += ` C${p1[0] + (p2[0] - p0[0]) / 6},${p1[1] + (p2[1] - p0[1]) / 6} ${p2[0] - (p3[0] - p1[0]) / 6},${p2[1] - (p3[1] - p1[1]) / 6} ${p2[0]},${p2[1]}`;
  }
  return d;
}
function renderHome() {
  const w = $("wrap");
  if (!S.loaded) { w.innerHTML = `<div class="skel" aria-label="Loading"><i></i><i></i><i></i></div>`; return; }
  const paid = paidIds(), active = S.students.filter(s => !s.withdrawn && !s.dropped);
  // Standing ring: paid students who haven't finished
  const current = active.filter(s => paid.has(s.id) && !pastEnd(s)).map(assess);
  const good = current.filter(a => a.tone === "go" || a.tone === "ok").length, exam = current.filter(a => a.tone === "due").length, hold = current.filter(a => a.tone === "hold").length;
  const tot = Math.max(1, good + exam + hold), pct = Math.round(good / tot * 100), C = 2 * Math.PI * 52;
  const seg = (n, off, col) => `<circle cx="64" cy="64" r="52" fill="none" stroke="${col}" stroke-width="14" stroke-linecap="round" stroke-dasharray="${Math.max(0, n / tot * C - 4)} ${C}" stroke-dashoffset="${-off / tot * C}" transform="rotate(-90 64 64)"/>`;
  const ring = `<svg viewBox="0 0 128 128" class="ring" role="img" aria-label="${pct}% of paid students in good standing">
    <circle cx="64" cy="64" r="52" fill="none" stroke="var(--line-soft)" stroke-width="14"/>
    ${seg(good, 0, "var(--accent)")}${seg(exam, good, "#EDB04A")}${seg(hold, good + exam, "var(--hold)")}</svg>`;
  // Payments this week vs last week, by day paid
  const days = [...Array(7)].map((_, i) => { const d = new Date(WEEK_START); d.setDate(d.getDate() + i); return iso(d); });
  const prevDays = days.map(x => { const d = new Date(x + "T00:00:00"); d.setDate(d.getDate() - 7); return iso(d); });
  const sumOn = day => S.payments.filter(p => payDay(p) === day).reduce((t, p) => t + num(p.amount), 0);
  const cur = days.map(sumOn), prev = prevDays.map(sumOn), mx = Math.max(100, ...cur, ...prev);
  const W = 560, H = 170, X = i => 24 + i * (W - 48) / 6, Y = v => 18 + (H - 46) * (1 - v / mx);
  const curPts = cur.map((v, i) => [X(i), Y(v)]).filter((_, i) => days[i] <= ISO_TODAY), prevPts = prev.map((v, i) => [X(i), Y(v)]);
  const peak = cur.reduce((b, v, i) => days[i] <= ISO_TODAY && v > cur[b] ? i : b, 0);
  const weekTotal = cur.reduce((a, b) => a + b, 0), lastTotal = prev.reduce((a, b) => a + b, 0);
  // Compare with the same days of last week (so far this week), not all of last week; never round money in to -100%.
  const lastSoFar = prev.reduce((a, v, i) => days[i] <= ISO_TODAY ? a + v : a, 0);
  let change = lastSoFar ? Math.round((weekTotal - lastSoFar) / lastSoFar * 100) : null;
  if (change === -100 && weekTotal > 0) change = -99;
  const chart = `<svg viewBox="0 0 ${W} ${H}" class="wk" role="img" aria-label="Payments this week ${money(weekTotal)}, last week ${money(lastTotal)}">
    ${[0, .5, 1].map(f => `<line x1="12" x2="${W - 12}" y1="${18 + (H - 46) * f}" y2="${18 + (H - 46) * f}" class="wk-grid"/>`).join("")}
    <path d="${smoothPath(prevPts)}" class="wk-prev" pathLength="1"/><path d="${smoothPath(curPts)}" class="wk-cur" pathLength="1"/>
    ${cur[peak] > 0 ? `<line x1="${X(peak)}" x2="${X(peak)}" y1="${Y(cur[peak])}" y2="${H - 26}" class="wk-peak"/><circle cx="${X(peak)}" cy="${Y(cur[peak])}" r="4.5" class="wk-dot"/>
      <g transform="translate(${Math.min(W - 70, Math.max(6, X(peak) - 32))},${Math.max(0, Y(cur[peak]) - 30)})"><rect width="64" height="20" rx="6" class="wk-tag"/><text x="32" y="14" text-anchor="middle">${esc(money(cur[peak]))}</text></g>` : ""}
    ${days.map((d, i) => `<text x="${X(i)}" y="${H - 6}" text-anchor="middle" class="wk-day${d === ISO_TODAY ? " today" : ""}">${new Date(d + "T00:00:00").toLocaleDateString("en-US", { weekday: "short" })}</text>
      <rect x="${X(i) - (W - 48) / 12}" y="0" width="${(W - 48) / 6}" height="${H - 20}" class="wk-hit"><title>${new Date(d + "T00:00:00").toLocaleDateString("en-US", { weekday: "long", month: "short", day: "numeric" })}: ${money(cur[i])} this week · ${money(prev[i])} the same day last week</title></rect>`).join("")}
  </svg>`;
  // Next start dates
  const ends = c => [c.weekday_end, c.weekend_end].filter(Boolean).sort().pop() || c.start_date;
  const cohorts = S.cohorts.filter(c => !c.archived && ends(c) >= ISO_TODAY).sort((a, b) => a.start_date.localeCompare(b.start_date));
  const startCards = cohorts.slice(0, 3).map((c, i) => {
    const st = active.filter(s => s.cohort_id === c.id), p = st.filter(s => paid.has(s.id));
    const faces = p.slice(0, 3).map(s => avatar(s.first_name + " " + s.last_name, s.id)).join("");
    const started = c.start_date <= ISO_TODAY;
    return `<button type="button" class="sd${i === 0 ? " lead" : ""}" data-home="cohort" data-id="${c.id}" data-cprog="${c.program}">
      <span class="sd-ic">${icon("people")}</span>
      <span class="sd-t">${started ? "Started" : "Starts"} ${esc(fmtDate(c.start_date, false))}<small>${esc(lab(PROGRAMS, c.program))}${started ? " · in progress" : ""}</small></span>
      <span class="sd-faces">${faces}${p.length > 3 ? `<span class="av more">+${p.length - 3}</span>` : ""}${!p.length ? `<span class="sd-none">No paid students yet</span>` : ""}</span>
      <span class="sd-f">${icon("users", "sd-fi")}${p.length} paid · ${st.length - p.length} unpaid</span></button>`;
  }).join("");
  // Recent payments
  const recentPays = S.payments.filter(p => num(p.amount) > 0).slice().sort((a, b) => String(b.created_at || "").localeCompare(String(a.created_at || "")) || b.id - a.id).slice(0, 5);
  const payRows = recentPays.map(p => { const s = S.students.find(x => x.id === p.student_id);
    return `<div class="rp"><span class="rp-tile" style="--tile:${METHOD_TILE[p.method] || "#9AA7AD"}">${esc(methodCode(p.method) || "?")}</span>
      <span class="rpol-name">${s ? esc(s.first_name + " " + s.last_name) : "Deleted student"}<small>${esc(stageName(p.stage))} · ${esc(methodName(p.method) || "No method")}</small></span>
      <span class="rp-amt num">${money(p.amount)}</span><span class="rp-date">${esc(payDay(p) ? fmtDate(payDay(p), false) : "—")}</span>
      ${s ? `<button type="button" class="rp-go" data-home="pay" data-id="${esc(s.id)}" aria-label="Open ${esc(s.first_name)}'s payments">${icon("arrow")}</button>` : "<span></span>"}</div>`; }).join("");
  // Right column: newest students and latest activity
  const newest = active.slice().sort((a, b) => String(b.created_at || "").localeCompare(String(a.created_at || ""))).slice(0, 5);
  const canMail = can("templates") || can("leads", 2);
  const people = newest.map(s => { const c = cohortOf(s);
    return `<div class="rs">${avatar(s.first_name + " " + s.last_name, s.id)}<button type="button" class="rs-name" data-home="open" data-id="${esc(s.id)}">${esc(s.first_name + " " + s.last_name)}<small>${esc(lab(PROGRAMS, s.program))}${c ? " · " + esc(fmtDate(c.start_date, false)) : ""}${paid.has(s.id) ? "" : " · unpaid"}</small></button>
      ${canMail && s.email ? `<button type="button" class="rs-mail" data-home="mail" data-id="${esc(s.id)}" aria-label="Email ${esc(s.first_name)}">${icon("mail")}</button>` : ""}</div>`; }).join("");
  const acts = S.log.slice(0, 5).map(e => `<div class="ra">${avatar(e.student_name || e.user_email, e.student_id || e.student_name)}<div class="ra-b"><b>${esc(e.student_name || "School-wide")}</b><span class="ra-t">${esc(fmtTime(e.at))}</span>
      <p>${describeLog(e)}</p></div></div>`).join("");
  w.innerHTML = `<div class="home">
    <div class="home-main">
      <div class="home-top">
        <section class="hc standing"><div class="ring-wrap">${ring}<span class="ring-pct num">${current.length ? pct + "%" : "—"}</span></div>
          <div><h2>Student standing</h2><p class="hc-sub">${current.length ? `${pct}% of ${current.length} paid students are in good standing` : "No paid students in class right now"}</p>
          <ul class="ring-key"><li><i style="background:var(--accent)"></i>Cleared or ready <b class="num">${good}</b></li><li><i style="background:#EDB04A"></i>Exam hold <b class="num">${exam}</b></li><li><i style="background:var(--hold)"></i>Hold for clinicals <b class="num">${hold}</b></li></ul></div></section>
        <section class="hc pays"><div class="hc-head"><h2>Payments this week</h2><button type="button" class="hc-go" data-home="overview" aria-label="Go to the business overview">${icon("arrow")}</button></div>
          <p class="hc-sub"><b class="num">${money(weekTotal)}</b> collected${change != null ? ` · <span class="${change >= 0 ? "up" : "down"}">${change >= 0 ? "+" : ""}${change}%</span> on this time last week` : ""}</p>
          ${chart}<div class="wk-key"><span><i class="cur"></i>This week</span><span><i class="prev"></i>Last week</span></div></section>
      </div>
      <section class="home-sec"><div class="home-h"><h2>Start dates <span class="badge">${cohorts.length}</span></h2>${pageAllowed("students") ? `<button type="button" class="view-all" data-home="cna">View all ${icon("arrow")}</button>` : ""}</div>
        <div class="sd-row">${startCards || `<p class="small-note">No upcoming start dates.</p>`}</div></section>
      <section class="home-sec"><div class="home-h"><h2>Recent payments <span class="badge">${S.payments.length}</span></h2>${can("overview") ? `<button type="button" class="view-all" data-home="overview">View all ${icon("arrow")}</button>` : ""}</div>
        <div class="rp-list">${payRows || `<p class="small-note">No payments recorded yet.</p>`}</div></section>
    </div>
    <aside class="home-side">
      <div class="home-h"><div><h2>Recent students</h2><p class="hc-sub"><b>${active.length}</b> students on record across all programs</p></div>${can("cna", 2) ? `<button type="button" class="round-add" data-home="add" aria-label="Add student">${icon("plus")}</button>` : ""}</div>
      <div class="rs-list">${people || `<p class="small-note">No students yet.</p>`}</div>
      ${pageAllowed("leads") ? `<button type="button" class="more-btn" data-home="leads">View leads</button>` : ""}
      <div class="home-h" style="margin-top:22px"><h2>Latest activity</h2></div>
      <div class="ra-list">${acts || `<p class="small-note">Nothing logged yet.</p>`}</div>
      ${pageAllowed("log") ? `<button type="button" class="more-btn" data-home="log">View all activity</button>` : ""}
    </aside>
  </div>
  ${can("overview") ? `<div class="home-ov" id="home-ov"><div class="home-h"><div><h2>Business overview</h2><p class="hc-sub">CNA students and payments as of ${esc(fmtDate(ISO_TODAY))}. Updates live as staff record changes.</p></div></div>${overviewHtml()}</div>` : ""}`;
  if (can("overview")) wireOverview(w);
}
function rerenderKeepScroll() { const w = $("wrap"), y = w.scrollTop; renderMain(); w.scrollTop = y; }
function homeAction(t) {
  const a = t.dataset.home, id = t.dataset.id;
  const go = (page, extra) => { closeDrawer(); Object.assign(S, extra || {}); S.page = page; try { localStorage.setItem("calace.program", page === "students" ? S.program : page); } catch (e) {} render(); routeAnim(); };
  if (a === "cohort") return go("students", { program: t.dataset.cprog, cohort: String(id), status: "paid", sched: "", loc: "", q: "" });
  if (a === "cna") return go("students");
  if (a === "overview") { const o = $("home-ov"); if (o) o.scrollIntoView({ behavior: "smooth", block: "start" }); return; }
  if (a === "leads") return go("leads");
  if (a === "log") return go("log");
  if (a === "pay") return openDrawer(id, "pay");
  if (a === "open") return openDrawer(id);
  if (a === "add") return openDrawer(null);
  if (a === "mail") { const s = S.students.find(x => x.id === id); if (s) composeTo([{ email: s.email, student: s }]); }
}

/* ---------------- Schedule ----------------
   A month calendar of classes, clinicals and events (public.schedule_events), with CNA start and end dates shown
   automatically. Click a day for its agenda; click an entry to change or remove it. Repeating entries are one row per day. */
const SCHED_KINDS = [["theory", "Theory class", "#0D9488"], ["clinical", "Clinical", "#2E86DE"], ["orientation", "Orientation", "#8E5BD8"], ["exam", "Exam / skills test", "#E9A23B"],
  ["ceu", "CEU class", "#5B6CE0"], ["bls", "BLS class", "#E0533C"], ["event", "Event / meeting", "#D6589B"], ["other", "Other", "#8A979C"]];
const SCHED_PROGRAMS = [["", "No program"], ["hybrid", "CNA Hybrid"], ["in_person", "CNA In-Person"], ["rna", "RNA"], ["hha", "HHA"], ["bls", "BLS"], ["ceu", "CEU"]];
const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];   // indexed by getDay()
const WEEK_ORDER = [1, 2, 3, 4, 5, 6, 0];   // calendars show Monday to Sunday
const monOffset = d => (d.getDay() + 6) % 7;   // days since Monday
S.cal = { ym: ISO_TODAY.slice(0, 7), day: ISO_TODAY, site: "", inst: "", kind: "", starts: true, view: "cal", span: "week", focus: ISO_TODAY, who: "", evPast: false };
const kindColor = k => (SCHED_KINDS.find(x => x[0] === k) || SCHED_KINDS[7])[2];
function t12(t) { if (!t) return ""; const [h, m] = t.split(":").map(Number); return ((h % 12) || 12) + (m ? ":" + String(m).padStart(2, "0") : "") + (h < 12 ? " AM" : " PM"); }
function timeRange(e) { return e.start_time ? t12(e.start_time) + (e.end_time ? " – " + t12(e.end_time) : "") : "All day"; }
function calEvents(from, to, o) {   // saved entries plus CNA start/end markers, filtered (o: filters to use instead of the calendar's)
  const c = o || S.cal, list = (S.events || []).filter(e => e.day >= from && e.day <= to && (!c.site || String(e.site_id) === c.site) && (!c.inst || (e.instructor || "") === c.inst) && (!c.kind || e.kind === c.kind));
  if (c.starts && !c.site && !c.inst && (!c.kind || c.kind === "milestone")) S.cohorts.forEach(co => {
    const prog = lab(PROGRAMS, co.program);
    if (co.start_date >= from && co.start_date <= to) list.push({ id: "s" + co.id, virtual: true, kind: "milestone", day: co.start_date, title: prog + " starts", cohort_id: co.id });
    [["weekday_end", "weekday"], ["weekend_end", "weekend"]].forEach(([k, l]) => { if (co[k] && co[k] >= from && co[k] <= to) list.push({ id: "e" + co.id + k, virtual: true, kind: "milestone", day: co[k], title: `${prog} ${l} class ends`, cohort_id: co.id }); });
  });
  // Official RNA/HHA/BLS/CEU classes from Class Configuration, one entry per class day.
  const pcKind = { bls: "bls", ceu: "ceu", rna: "theory", hha: "theory" };
  // A multi-day class titled with its dates ("Dec 19, 20, 26 & 27") meets only on those days, not every day in between.
  // A day that already has a Schedule entry for the same program (with its own times and instructor) isn't shown twice.
  const own = new Set((S.events || []).filter(e => e.program).map(e => e.program + "|" + e.day));
  (S.progClasses || []).forEach(pc => {
    if (pc.archived || (c.kind && c.kind !== pcKind[pc.program]) || (c.site && String(pc.site_id) !== c.site) || (c.inst && (pc.instructor || "") !== c.inst)) return;
    const nums = (pc.end_day && pc.end_day !== pc.day && String(pc.title || "").match(/\b([1-9]|[12]\d|3[01])\b/g)) || [];
    const only = nums.length > 1 ? new Set(nums.map(Number)) : null;
    for (let d = new Date(pc.day + "T00:00:00"), last = pc.end_day || pc.day, i = 0; iso(d) <= last && i < 60; d.setDate(d.getDate() + 1), i++) {
      const day = iso(d); if (day < from || day > to) continue;
      if ((only && !only.has(d.getDate())) || own.has(pc.program + "|" + day)) continue;
      list.push({ id: "pc" + pc.id + "-" + day, pclass: pc.id, kind: pcKind[pc.program], day, start_time: pc.start_time, end_time: pc.end_time, site_id: pc.site_id, instructor: pc.instructor,
        program: pc.program, title: `${OTHER[pc.program].label} class${pc.title ? ": " + pc.title : ""}` });
    }
  });
  return list.sort((a, b) => a.day.localeCompare(b.day) || (a.virtual ? -1 : 0) - (b.virtual ? -1 : 0) || String(a.start_time || "").localeCompare(String(b.start_time || "")));
}
function evMeta(e) {
  const site = e.site_id ? S.sites.find(x => x.id === e.site_id) : null, co = e.cohort_id ? S.cohorts.find(x => x.id === e.cohort_id) : null;
  return [lab(SCHED_KINDS, e.kind) !== e.kind ? lab(SCHED_KINDS, e.kind) : "", site ? site.short_name : "", e.instructor || "", e.program ? lab(SCHED_PROGRAMS, e.program) : "", co ? "Starts " + fmtDate(co.start_date, false) : ""].filter(Boolean);
}
const CAL_VIEWS = [["cal", "Calendar"], ["inst", "Instructors"], ["events", "Events"]];
const calViewTabs = () => `<div class="cc-tabs cal-views" role="tablist" aria-label="Schedule view">${CAL_VIEWS.map(([k, l]) => `<button type="button" role="tab" data-calview="${k}" aria-selected="${S.cal.view === k}">${l}</button>`).join("")}</div>`;
function wireCalViews(w) { w.querySelectorAll("[data-calview]").forEach(b => b.onclick = () => { S.cal.view = b.dataset.calview; renderSchedule(); }); }
// Clicking an entry in any view: CNA dates jump to that day on the calendar; official classes open in Class Configuration; the rest open the editor.
function schedEntryClick(ev) {
  if (!ev) return;
  if (ev.virtual) { S.cal.view = "cal"; S.cal.day = ev.day; S.cal.ym = ev.day.slice(0, 7); renderSchedule(); }
  else if (ev.pclass) { const pc = S.progClasses.find(x => x.id === ev.pclass); if (pc) { S.cc.tab = pc.program; openProgClass(pc.id); } }
  else openEvent(ev.id);
}
const hoursOf = e => { if (!e.start_time || !e.end_time) return 0; const [a, b] = [e.start_time, e.end_time].map(t => { const [h, m] = t.split(":").map(Number); return h * 60 + m; }); return Math.max(0, b - a) / 60; };
const fmtHours = h => (Math.round(h * 10) / 10).toString().replace(/\.0$/, "") + (h === 1 ? " hr" : " hrs");

/* Instructors view: who teaches what, for one day, one week (Mon–Sun) or one month. */
function instRange() {
  const c = S.cal, f = new Date(c.focus + "T00:00:00");
  if (c.span === "day") return { from: c.focus, to: c.focus, title: f.toLocaleDateString("en-US", { weekday: "long", month: "long", day: "numeric", year: "numeric" }) };
  if (c.span === "week") { const s = new Date(f); s.setDate(f.getDate() - monOffset(f)); const e = new Date(s); e.setDate(s.getDate() + 6);
    return { from: iso(s), to: iso(e), title: `${fmtDate(iso(s), false)} – ${fmtDate(iso(e))}` }; }
  const s = new Date(f.getFullYear(), f.getMonth(), 1), e = new Date(f.getFullYear(), f.getMonth() + 1, 0);
  return { from: iso(s), to: iso(e), title: s.toLocaleDateString("en-US", { month: "long", year: "numeric" }) };
}
function renderInstSchedule() {
  const w = $("wrap"), c = S.cal, edit = can("schedule", 2), r = instRange();
  const all = calEvents(r.from, r.to, { site: c.site, inst: "", kind: "", starts: false }).filter(e => !e.virtual);
  const NONE = "No instructor assigned";
  const names = [...new Set((S.events || []).map(e => e.instructor).concat((S.progClasses || []).map(e => e.instructor)).filter(Boolean))].sort();
  const groups = new Map();
  all.forEach(e => { const k = e.instructor || NONE; if (c.who && k !== c.who) return; if (!groups.has(k)) groups.set(k, []); groups.get(k).push(e); });
  const order = [...groups.keys()].sort((a, b) => (a === NONE) - (b === NONE) || a.localeCompare(b));
  const sites = S.sites.filter(x => x.kind !== "waitlist" && x.short_name !== "Mountain View");
  const entry = e => { const site = e.site_id ? S.sites.find(x => x.id === e.site_id) : null;
    return `<button type="button" class="ag-i" style="--k:${kindColor(e.kind)}" data-ev="${esc(e.id)}"><span class="ag-time">${esc(timeRange(e))}</span><b>${esc(e.title)}</b>
      ${[lab(SCHED_KINDS, e.kind), site ? site.short_name : "", e.program ? lab(SCHED_PROGRAMS, e.program) : ""].filter(Boolean).length ? `<span class="ag-meta">${esc([lab(SCHED_KINDS, e.kind), site ? site.short_name : "", e.program ? lab(SCHED_PROGRAMS, e.program) : ""].filter(Boolean).join(" · "))}</span>` : ""}</button>`; };
  const sum = list => { const h = list.reduce((t, e) => t + hoursOf(e), 0), days = new Set(list.map(e => e.day)).size;
    return `${list.length} ${list.length === 1 ? "entry" : "entries"}${c.span !== "day" ? ` · ${days} ${days === 1 ? "day" : "days"}` : ""}${h ? " · " + fmtHours(h) : ""}`; };
  let body;
  if (!order.length) body = `<div class="empty"><h3>Nothing scheduled</h3><p>No classes or clinicals ${c.who ? "for " + esc(c.who) + " " : ""}${c.span === "day" ? "on this day" : "this " + c.span}.</p></div>`;
  else if (c.span === "week") {
    const days = [...Array(7)].map((_, i) => { const d = new Date(r.from + "T00:00:00"); d.setDate(d.getDate() + i); return iso(d); });
    body = `<div class="iw-wrap"><table class="iw"><thead><tr><th scope="col">Instructor</th>${days.map(d => `<th scope="col"${d === ISO_TODAY ? ' class="today"' : ""}>${WEEKDAYS[new Date(d + "T00:00:00").getDay()]} <span>${+d.slice(8)}</span></th>`).join("")}</tr></thead>
      <tbody>${order.map(k => { const list = groups.get(k);
        return `<tr><th scope="row"><b>${esc(k)}</b><small>${esc(sum(list))}</small></th>${days.map(d => { const de = list.filter(e => e.day === d);
          return `<td${d === ISO_TODAY ? ' class="today"' : ""}>${de.map(e => `<button type="button" class="cal-chip" style="--k:${kindColor(e.kind)}" data-ev="${esc(e.id)}" title="${esc(timeRange(e) + " · " + e.title)}"><span class="t">${esc(e.start_time ? t12(e.start_time).replace(":00", "").replace(" ", "").toLowerCase() : "")}</span>${esc(e.title)}</button>`).join("")}</td>`; }).join("")}</tr>`; }).join("")}</tbody></table></div>`;
  } else {
    body = `<div class="iv-list">${order.map(k => { const list = groups.get(k), byDay = new Map(); list.forEach(e => { if (!byDay.has(e.day)) byDay.set(e.day, []); byDay.get(e.day).push(e); });
      return `<section class="iv-card"><div class="iv-h"><div class="iv-av" aria-hidden="true">${esc(k === NONE ? "?" : k.split(/\s+/).map(p => p[0]).slice(0, 2).join("").toUpperCase())}</div><div><h3>${esc(k)}</h3><p class="small-note">${esc(sum(list))}</p></div></div>
        ${c.span === "day" ? `<div class="ag">${list.map(entry).join("")}</div>`
          : [...byDay.entries()].map(([d, de]) => `<div class="iv-day"><span class="iv-date${d === ISO_TODAY ? " today" : ""}">${esc(new Date(d + "T00:00:00").toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric" }))}</span><div class="ag">${de.map(entry).join("")}</div></div>`).join("")}
      </section>`; }).join("")}</div>`;
  }
  w.innerHTML = `<div class="cal-page">${calViewTabs()}
    <div class="cal-bar">
      <div class="cal-nav"><button type="button" class="cal-arrow" data-iv="prev" aria-label="Previous">‹</button><button type="button" class="ghost" data-iv="today">Today</button><button type="button" class="cal-arrow" data-iv="next" aria-label="Next">›</button>
        <h2>${esc(r.title)}</h2></div>
      <div class="cal-filters">
        <div class="seg-mini" role="group" aria-label="Range">${[["day", "Daily"], ["week", "Weekly"], ["month", "Monthly"]].map(([k, l]) => `<button type="button" data-ivspan="${k}" aria-pressed="${c.span === k}">${l}</button>`).join("")}</div>
        <select class="sel" id="iv-who" aria-label="Instructor"><option value="">All instructors</option>${names.map(n => `<option${n === c.who ? " selected" : ""}>${esc(n)}</option>`).join("")}<option${c.who === NONE ? " selected" : ""}>${NONE}</option></select>
        <select class="sel" id="iv-site" aria-label="Facility"><option value="">All facilities</option>${sites.map(x => `<option value="${x.id}"${String(x.id) === c.site ? " selected" : ""}>${esc(x.short_name)}</option>`).join("")}</select>
        ${edit ? `<button type="button" class="primary" data-iv="add">+ Add to schedule</button>` : ""}
      </div>
    </div>${body}</div>`;
  wireCalViews(w);
  w.querySelectorAll("[data-ivspan]").forEach(b => b.onclick = () => { c.span = b.dataset.ivspan; renderSchedule(); });
  $("iv-who").onchange = e => { c.who = e.target.value; renderSchedule(); };
  $("iv-site").onchange = e => { c.site = e.target.value; renderSchedule(); };
  w.querySelectorAll("[data-iv]").forEach(b => b.onclick = () => {
    const a = b.dataset.iv, d = new Date(c.focus + "T00:00:00"), n = a === "prev" ? -1 : 1;
    if (a === "today") c.focus = ISO_TODAY;
    else if (a === "add") return openEvent(null, { day: c.span === "day" ? c.focus : ISO_TODAY });
    else { if (c.span === "day") d.setDate(d.getDate() + n); else if (c.span === "week") d.setDate(d.getDate() + 7 * n); else d.setMonth(d.getMonth() + n, 1); c.focus = iso(d); }
    renderSchedule();
  });
  w.querySelectorAll("[data-ev]").forEach(b => b.onclick = () => schedEntryClick(all.find(x => String(x.id) === b.dataset.ev)));
}

/* Events view: only "Event / meeting" entries, upcoming first, grouped by month. */
function renderEventsView() {
  const w = $("wrap"), c = S.cal, edit = can("schedule", 2);
  const list = (S.events || []).filter(e => e.kind === "event" && (c.evPast || e.day >= ISO_TODAY))
    .sort((a, b) => (c.evPast ? b.day.localeCompare(a.day) : a.day.localeCompare(b.day)) || String(a.start_time || "").localeCompare(String(b.start_time || "")));
  const months = new Map(); list.forEach(e => { const k = e.day.slice(0, 7); if (!months.has(k)) months.set(k, []); months.get(k).push(e); });
  const card = e => { const d = new Date(e.day + "T00:00:00"), meta = evMeta(e).filter(x => x !== lab(SCHED_KINDS, "event"));
    return `<button type="button" class="evc${e.day < ISO_TODAY ? " past" : ""}" data-ev="${e.id}">
      <span class="evc-d"><small>${esc(d.toLocaleDateString("en-US", { month: "short" }))}</small><b>${d.getDate()}</b><small>${WEEKDAYS[d.getDay()]}</small></span>
      <span class="evc-b"><b>${esc(e.title)}</b><span class="ag-time">${esc(timeRange(e))}${e.day === ISO_TODAY ? " · Today" : ""}</span>
        ${meta.length ? `<span class="ag-meta">${esc(meta.join(" · "))}</span>` : ""}${e.notes ? `<span class="ag-notes">${esc(e.notes)}</span>` : ""}</span><span class="pill off evc-tag">Event</span></button>`; };
  w.innerHTML = `<div class="cal-page">${calViewTabs()}
    <div class="cal-bar"><div class="cal-nav"><h2 style="margin:0">${c.evPast ? "All events" : "Upcoming events"}</h2></div>
      <div class="cal-filters"><label class="cal-tog"><input type="checkbox" id="ev-past"${c.evPast ? " checked" : ""}> Include past events</label>
        ${edit ? `<button type="button" class="primary" id="ev-add">+ Add event</button>` : ""}</div></div>
    ${list.length ? [...months.entries()].map(([ym, es]) => `<section class="evm"><h3>${esc(monthLabel(ym))} <small>${es.length} ${es.length === 1 ? "event" : "events"}</small></h3><div class="evm-list">${es.map(card).join("")}</div></section>`).join("")
      : `<div class="empty"><h3>No ${c.evPast ? "" : "upcoming "}events</h3><p>${edit ? "Click <b>+ Add event</b> for a meeting, ceremony or other event. Entries with the type <b>Event / meeting</b> show here." : "Entries with the type Event / meeting show here."}</p></div>`}
  </div>`;
  wireCalViews(w);
  $("ev-past").onchange = e => { c.evPast = e.target.checked; renderSchedule(); };
  if ($("ev-add")) $("ev-add").onclick = () => openEvent(null, { day: ISO_TODAY, kind: "event" });
  w.querySelectorAll("[data-ev]").forEach(b => b.onclick = () => openEvent(+b.dataset.ev));
}

function renderSchedule() {
  if (S.cal.view === "inst") return renderInstSchedule();
  if (S.cal.view === "events") return renderEventsView();
  const w = $("wrap"), c = S.cal, edit = can("schedule", 2);
  const [y, m] = c.ym.split("-").map(Number), first = new Date(y, m - 1, 1), start = new Date(first); start.setDate(1 - monOffset(first));
  const cells = [...Array(42)].map((_, i) => { const d = new Date(start); d.setDate(start.getDate() + i); return iso(d); });
  const evs = calEvents(cells[0], cells[41]), byDay = d => evs.filter(e => e.day === d);
  const insts = [...new Set((S.events || []).map(e => e.instructor).filter(Boolean))].sort();
  const sites = S.sites.filter(x => x.kind !== "waitlist" && x.short_name !== "Mountain View");
  const dayList = byDay(c.day);
  const chip = e => `<button type="button" class="cal-chip${e.virtual ? " ms" : ""}" style="--k:${e.virtual ? "var(--accent-ink)" : kindColor(e.kind)}" data-ev="${e.id}" title="${esc(timeRange(e) + " · " + e.title + (evMeta(e).length ? " · " + evMeta(e).join(" · ") : ""))}">
    ${e.virtual ? "" : `<span class="t">${esc(e.start_time ? t12(e.start_time).replace(":00", "").replace(" ", "").toLowerCase() : "")}</span>`}${esc(e.title)}</button>`;
  w.innerHTML = `<div class="cal-page">${calViewTabs()}
    <div class="cal-bar">
      <div class="cal-nav"><button type="button" class="cal-arrow" data-cal="prev" aria-label="Previous month">‹</button><button type="button" class="ghost" data-cal="today">Today</button><button type="button" class="cal-arrow" data-cal="next" aria-label="Next month">›</button>
        <h2>${esc(first.toLocaleDateString("en-US", { month: "long", year: "numeric" }))}</h2></div>
      <div class="cal-filters">
        <select class="sel" id="cal-site" aria-label="Facility"><option value="">All facilities</option>${sites.map(x => `<option value="${x.id}"${String(x.id) === c.site ? " selected" : ""}>${esc(x.short_name)}</option>`).join("")}</select>
        <select class="sel" id="cal-inst" aria-label="Instructor"><option value="">All instructors</option>${insts.map(i => `<option${i === c.inst ? " selected" : ""}>${esc(i)}</option>`).join("")}</select>
        <select class="sel" id="cal-kind" aria-label="Type"><option value="">All types</option>${SCHED_KINDS.map(([k, l]) => `<option value="${k}"${k === c.kind ? " selected" : ""}>${esc(l)}</option>`).join("")}</select>
        <label class="cal-tog"><input type="checkbox" id="cal-starts"${c.starts ? " checked" : ""}> Start and end dates</label>
        ${edit ? `<button type="button" class="primary" data-cal="add">+ Add to schedule</button>` : ""}
      </div>
    </div>
    <div class="cal-wrap">
      <div class="cal-grid" role="grid" aria-label="Calendar">
        ${WEEK_ORDER.map(i => `<div class="cal-wd" role="columnheader">${WEEKDAYS[i]}</div>`).join("")}
        ${cells.map(d => { const list = byDay(d), out = d.slice(0, 7) !== c.ym;
          return `<div class="cal-cell${out ? " out" : ""}${d === ISO_TODAY ? " today" : ""}${d === c.day ? " sel" : ""}" role="gridcell" tabindex="0" data-calday="${d}" aria-label="${esc(new Date(d + "T00:00:00").toLocaleDateString("en-US", { weekday: "long", month: "long", day: "numeric" }))}, ${list.length} ${list.length === 1 ? "entry" : "entries"}">
            <span class="cal-n">${+d.slice(8)}</span>
            <div class="cal-chips">${list.slice(0, 3).map(chip).join("")}${list.length > 3 ? `<span class="cal-more">+${list.length - 3} more</span>` : ""}</div>
            ${list.length ? `<span class="cal-dots" aria-hidden="true">${list.slice(0, 4).map(e => `<i style="background:${e.virtual ? "var(--accent-ink)" : kindColor(e.kind)}"></i>`).join("")}</span>` : ""}</div>`; }).join("")}
      </div>
      <aside class="cal-day">
        <div class="home-h"><div><h2>${esc(new Date(c.day + "T00:00:00").toLocaleDateString("en-US", { weekday: "long", month: "long", day: "numeric" }))}</h2>
          <p class="hc-sub">${dayList.length ? `${dayList.length} ${dayList.length === 1 ? "entry" : "entries"}` : "Nothing scheduled"}</p></div>
          ${edit ? `<button type="button" class="round-add" data-cal="addday" aria-label="Add to this day">${icon("plus")}</button>` : ""}</div>
        <div class="ag">${dayList.map(e => `<button type="button" class="ag-i${e.virtual ? " ms" : ""}" style="--k:${e.virtual ? "var(--accent-ink)" : kindColor(e.kind)}" data-ev="${e.id}">
          <span class="ag-time">${esc(e.virtual ? "All day" : timeRange(e))}</span><b>${esc(e.title)}</b>
          ${evMeta(e).length ? `<span class="ag-meta">${esc(evMeta(e).join(" · "))}</span>` : ""}${e.notes ? `<span class="ag-notes">${esc(e.notes)}</span>` : ""}</button>`).join("")
          || `<p class="small-note">${edit ? "Click + to add a class, clinical or event for this day." : "No classes or events this day."}</p>`}</div>
      </aside>
    </div>
    <div class="cal-key">${SCHED_KINDS.map(([, l, col]) => `<span><i style="background:${col}"></i>${esc(l)}</span>`).join("")}<span><i style="background:var(--accent-ink)"></i>CNA start or end date</span></div>
  </div>`;
  wireCalViews(w);
  const setF = (k, v) => { S.cal[k] = v; renderSchedule(); };
  $("cal-site").onchange = e => setF("site", e.target.value); $("cal-inst").onchange = e => setF("inst", e.target.value);
  $("cal-kind").onchange = e => setF("kind", e.target.value); $("cal-starts").onchange = e => setF("starts", e.target.checked);
  w.querySelectorAll("[data-cal]").forEach(b => b.onclick = () => {
    const a = b.dataset.cal, d = new Date(y, m - 1, 1);
    if (a === "prev" || a === "next") { d.setMonth(d.getMonth() + (a === "prev" ? -1 : 1)); S.cal.ym = iso(d).slice(0, 7); S.cal.day = S.cal.ym === ISO_TODAY.slice(0, 7) ? ISO_TODAY : S.cal.ym + "-01"; renderSchedule(); }
    else if (a === "today") { S.cal.ym = ISO_TODAY.slice(0, 7); S.cal.day = ISO_TODAY; renderSchedule(); }
    else if (a === "add") openEvent(null, { day: S.cal.day });
    else if (a === "addday") openEvent(null, { day: S.cal.day });
  });
  w.querySelectorAll("[data-ev]").forEach(b => b.onclick = e => { e.stopPropagation(); const id = b.dataset.ev; const ev = evs.find(x => String(x.id) === id);
    schedEntryClick(ev); });
  w.querySelectorAll("[data-calday]").forEach(cell => {
    const pick = () => { S.cal.day = cell.dataset.calday; if (S.cal.day.slice(0, 7) !== S.cal.ym) S.cal.ym = S.cal.day.slice(0, 7); renderSchedule(); };
    cell.onclick = pick; cell.ondblclick = () => { if (edit) openEvent(null, { day: cell.dataset.calday }); };
    cell.onkeydown = e => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); pick(); } };
  });
}
function openEvent(id, defaults) {
  const edit = can("schedule", 2), ev = id ? (S.events || []).find(x => x.id === id) : { title: "", kind: (defaults && defaults.kind) || "theory", day: (defaults && defaults.day) || ISO_TODAY, start_time: "09:00", end_time: "15:00" };
  if (!ev) return;
  const series = ev.series_id ? (S.events || []).filter(x => x.series_id === ev.series_id) : [];
  const insts = [...new Set((S.events || []).map(e => e.instructor).filter(Boolean).concat(S.me && S.me.full_name ? [S.me.full_name] : []))].sort();
  const sites = S.sites.filter(x => x.kind !== "waitlist" && x.short_name !== "Mountain View");
  const cohorts = S.cohorts.filter(c => !c.archived || c.id === ev.cohort_id).sort((a, b) => b.start_date.localeCompare(a.start_date));
  const dow = new Date(ev.day + "T00:00:00").getDay();
  $("layer").innerHTML = `<div class="scrim" data-close="1"></div>
  <div class="drawer" role="dialog" aria-modal="true" aria-labelledby="dh-title">
    <div class="dh"><div><h2 id="dh-title">${id ? esc(ev.title) : "Add to schedule"}</h2><p>${id ? esc(fmtDate(ev.day) + " · " + timeRange(ev)) + (series.length > 1 ? ` · repeats (${series.length} days)` : "") : "A class, clinical or event"}</p></div>
      <button class="x" type="button" data-close="1" aria-label="Close">×</button></div>
    <form class="db" id="evf" autocomplete="off"><section><div class="fg">
      ${field("ev-title", "Title", ev.title, "text", "w")}
      ${sel("ev-kind", "Type", ev.kind, SCHED_KINDS.map(([k, l]) => [k, l]))}
      ${field("ev-day", "Date", ev.day, "date")}
      ${field("ev-start", "Starts", (ev.start_time || "").slice(0, 5), "time")}${field("ev-end", "Ends", (ev.end_time || "").slice(0, 5), "time")}
      ${sel("ev-site", "Facility", ev.site_id || "", [["", "No facility"]].concat(sites.map(x => [x.id, x.short_name + (x.city ? ", " + x.city : "")])))}
      <div class="f"><label for="ev-inst">Instructor</label><input id="ev-inst" list="ev-insts" value="${esc(ev.instructor || "")}"><datalist id="ev-insts">${insts.map(i => `<option value="${esc(i)}">`).join("")}</datalist></div>
      ${sel("ev-prog", "Program", ev.program || "", SCHED_PROGRAMS)}
      ${sel("ev-co", "Start date (optional)", ev.cohort_id || "", [["", "None"]].concat(cohorts.map(co => [co.id, fmtDate(co.start_date) + " · " + lab(PROGRAMS, co.program)])))}
      <div class="f w"><label for="ev-notes">Notes</label><textarea id="ev-notes">${esc(ev.notes || "")}</textarea></div>
    </div>
    <p class="small-note">Leave both times empty for an all-day entry.</p></section>
    ${!id ? `<section><label class="chk"><input type="checkbox" id="ev-rep"> Repeats every week</label>
      <div id="ev-repbox" hidden><div class="ev-days" role="group" aria-label="Days">${WEEK_ORDER.map(i => [WEEKDAYS[i], i]).map(([d, i]) => `<label class="ev-dow"><input type="checkbox" value="${i}"${i === dow ? " checked" : ""}><span>${d}</span></label>`).join("")}</div>
      ${field("ev-until", "Until", iso(new Date(new Date(ev.day + "T00:00:00").getTime() + 41 * 864e5)), "date")}
      <p class="small-note" id="ev-repn"></p></div></section>`
      : series.length > 1 ? `<section><label class="chk"><input type="checkbox" id="ev-all"> Apply changes to all ${series.length} days in this series (each keeps its own date)</label></section>` : ""}
    </form>
    <div class="df">${edit ? `<button class="primary" type="button" id="ev-save">${id ? "Save changes" : "Add to schedule"}</button>` : ""}<button class="ghost" type="button" data-close="1">${edit ? "Cancel" : "Close"}</button>
      ${edit && id ? `<button class="danger" type="button" id="ev-del">Remove</button>` : ""}<span class="err" id="save-err" hidden></span></div>
  </div>`;
  if (!edit) $("evf").querySelectorAll("input,select,textarea").forEach(x => x.disabled = true);
  $("evf").addEventListener("submit", e => e.preventDefault());
  const repDays = () => { if (!$("ev-rep") || !$("ev-rep").checked) return [$("ev-day").value];
    const want = [...document.querySelectorAll("#ev-repbox .ev-dow input:checked")].map(i => +i.value), out = [], until = $("ev-until").value;
    for (let d = new Date($("ev-day").value + "T00:00:00"); iso(d) <= until && out.length < 200; d.setDate(d.getDate() + 1)) if (want.includes(d.getDay())) out.push(iso(d));
    return out; };
  const repNote = () => { if ($("ev-repn")) { const n = repDays().length; $("ev-repn").textContent = `${n} ${n === 1 ? "day" : "days"} will be added${n >= 200 ? " (the most at once)" : ""}.`; } };
  if ($("ev-rep")) { $("ev-rep").onchange = () => { $("ev-repbox").hidden = !$("ev-rep").checked; repNote(); }; $("ev-repbox").addEventListener("change", repNote); $("ev-day").addEventListener("change", repNote); }
  if ($("ev-save")) $("ev-save").onclick = async () => {
    const err = $("save-err"), fail = msg => { err.hidden = false; err.textContent = msg; shake($("ev-save")); };
    const row = { title: $("ev-title").value.trim(), kind: $("ev-kind").value, start_time: $("ev-start").value || null, end_time: $("ev-end").value || null,
      site_id: $("ev-site").value ? +$("ev-site").value : null, instructor: $("ev-inst").value.trim() || null, program: $("ev-prog").value || null,
      cohort_id: $("ev-co").value ? +$("ev-co").value : null, notes: $("ev-notes").value.trim() || null };
    if (!row.title) return fail("Give it a title, like \"Theory: Module 3\" or \"Clinical at Canyon Springs\".");
    if (!$("ev-day").value) return fail("Choose a date.");
    if (row.start_time && row.end_time && row.end_time <= row.start_time) return fail("The end time is before the start time.");
    $("ev-save").disabled = true;
    try {
      if (id) {
        const all = $("ev-all") && $("ev-all").checked;
        const q = all ? sb.from("schedule_events").update(row).eq("series_id", ev.series_id).select() : sb.from("schedule_events").update({ ...row, day: $("ev-day").value }).eq("id", id).select();
        const { data, error } = await q; if (error) throw error;
        data.forEach(r => upsertLocal(S.events, r)); closeDrawer(); renderSchedule(); toast(all ? `Updated ${data.length} days of "${row.title}"` : `Saved "${row.title}"`);
      } else {
        const days = repDays(); if (!days.length) return (($("ev-save").disabled = false), fail("None of the chosen weekdays fall between the date and Until."));
        const sid = days.length > 1 ? crypto.randomUUID() : null;
        const { data, error } = await sb.from("schedule_events").insert(days.map(d => ({ ...row, day: d, series_id: sid }))).select(); if (error) throw error;
        S.events = S.events || []; data.forEach(r => upsertLocal(S.events, r)); S.cal.day = days[0]; S.cal.ym = days[0].slice(0, 7);
        closeDrawer(); render(); toast(days.length > 1 ? `Added "${row.title}" on ${days.length} days` : `Added "${row.title}" on ${fmtDate(days[0])}`);
      }
    } catch (e) { $("ev-save").disabled = false; fail(errText(e)); }
  };
  if ($("ev-del")) $("ev-del").onclick = () => {
    $("ev-del").outerHTML = `<span class="confirm" id="confirm">Remove ${series.length > 1 ? "" : `"${esc(ev.title)}"`}? <button type="button" id="del-one">${series.length > 1 ? "This day" : "Remove"}</button>${series.length > 1 ? `<button type="button" id="del-all">All ${series.length} days</button>` : ""}<button type="button" class="no" id="del-no">Keep</button></span>`;
    $("del-no").onclick = () => openEvent(id);
    const gone = async all => {
      const { error } = all ? await sb.from("schedule_events").delete().eq("series_id", ev.series_id) : await sb.from("schedule_events").delete().eq("id", id);
      if (error) { const er = $("save-err"); er.hidden = false; er.textContent = errText(error); return; }
      S.events = (S.events || []).filter(x => all ? x.series_id !== ev.series_id : x.id !== id); closeDrawer(); render(); toast(all ? `Removed all ${series.length} days of "${ev.title}"` : `Removed "${ev.title}" on ${fmtDate(ev.day)}`);
    };
    $("del-one").onclick = () => gone(false); if ($("del-all")) $("del-all").onclick = () => gone(true);
  };
  setTimeout(() => $("ev-title").focus(), 50);
}

/* ---------------- Attendance ----------------
   Theory days: students check in from the Student Portal (any time that day) and get the class Zoom link.
   Clinical days: staff mark them here. A past theory or clinical day with nothing recorded counts as absent;
   staff can set anyone to present or absent, with a note. Uses the "Attendance & exams" permission. */
const ATTN = { cohort: null, track: "weekday", day: null, days: [], recs: [], key: "" };
const ATT_KINDS = { theory: "Theory", clin: "Clinical", makeup: "Make-up class", cmk: "Clinical make-up" };
function attTrackOf(s) { return s.program === "in_person" ? "in_person" : s.schedule === "weekend" ? "weekend" : "weekday"; }
function attCfg() { return { zoom_url: "", checkin: true, ...(S.settings.attendance || {}) }; }

/* ---------------- Learning Management System (Tools > LMS) ----------------
   One Program / Start date / Schedule choice shared by every academic screen (kept on ATTN and remembered
   in this browser). The LMS home shows the academic tools as cards; Attendance opens inside it. */
try { const v = JSON.parse(localStorage.getItem("calace.lms") || "null"); if (v && typeof v === "object") { ATTN.program = v.program || null; ATTN.cohort = v.cohort || null; ATTN.track = v.track || "weekday"; } } catch (e) {}
const LMS_PROGRAMS = [["hybrid", "CNA Hybrid"], ["in_person", "CNA In-Person"]];
const lmsEnds = c => [c.weekday_end, c.weekend_end].filter(Boolean).sort().pop() || c.start_date;
// Start dates for the chosen program, in the same order as Class Configuration: running and upcoming first
// (soonest first), then finished (newest first); archived ones only while students are still on them.
function lmsCohorts() {
  if (!LMS_PROGRAMS.some(([k]) => k === ATTN.program)) ATTN.program = S.program === "in_person" ? "in_person" : "hybrid";
  const mine = S.cohorts.filter(c => c.program === ATTN.program && (!c.archived || S.students.some(s => s.cohort_id === c.id && !s.dropped)));
  const upcoming = mine.filter(c => lmsEnds(c) >= ISO_TODAY).sort((a, b) => a.start_date.localeCompare(b.start_date));
  const done = mine.filter(c => lmsEnds(c) < ISO_TODAY).sort((a, b) => b.start_date.localeCompare(a.start_date));
  if (!mine.some(c => c.id === ATTN.cohort)) { const running = upcoming.filter(c => c.start_date <= ISO_TODAY); ATTN.cohort = ((running[running.length - 1]) || upcoming[0] || done[0] || {}).id || null; }
  if (ATTN.program === "in_person") ATTN.track = "in_person"; else if (ATTN.track === "in_person") ATTN.track = "weekday";
  return { mine, upcoming, done, coh: S.cohorts.find(c => c.id === ATTN.cohort) || null };
}
// Paid, active students on a start date and schedule (the people the academic tools are for),
// plus any student added to it by hand in LMS > Members.
function lmsRoster(cohortId) {
  const paid = paidIds();
  const extra = new Set((S.lmsMembers || []).filter(m => m.kind === "student" && !m.removed_at && m.cohort_id === cohortId && (!m.track || ATTN.program === "in_person" || m.track === ATTN.track)).map(m => m.student_id));
  return S.students.filter(s => !s.withdrawn && !s.dropped && ((s.cohort_id === cohortId && paid.has(s.id) && (ATTN.program === "in_person" || attTrackOf(s) === ATTN.track)) || extra.has(s.id)));
}
async function lmsMembersLoad() { const { data, error } = await sb.from("lms_members").select("*").order("added_at"); S.lmsMembers = error ? [] : data || []; S.lmsMembersMissing = !!error; }
function lmsPicker() {
  const { mine, upcoming, done } = lmsCohorts();
  const copt = c => { const n = lmsRoster(c.id).length; return `<option value="${c.id}"${c.id === ATTN.cohort ? " selected" : ""}>${esc(fmtDate(c.start_date))}${c.start_date <= ISO_TODAY && lmsEnds(c) >= ISO_TODAY ? " (in progress)" : ""} · ${n} ${n === 1 ? "student" : "students"}</option>`; };
  return `<div class="f"><label for="at-prog">Program</label><select id="at-prog">${LMS_PROGRAMS.map(([k, l]) => `<option value="${k}"${ATTN.program === k ? " selected" : ""}>${l}</option>`).join("")}</select></div>
    <div class="f"><label for="at-coh">Start date</label><select id="at-coh">${upcoming.length ? `<optgroup label="Running and upcoming">${upcoming.map(copt).join("")}</optgroup>` : ""}${done.length ? `<optgroup label="Finished">${done.map(copt).join("")}</optgroup>` : ""}${mine.length ? "" : `<option value="">No start dates</option>`}</select></div>
    ${ATTN.program === "hybrid" ? `<div class="f"><label for="at-trk">Schedule</label><select id="at-trk">${[["weekday", "Weekday"], ["weekend", "Weekend"]].map(([k, l]) => `<option value="${k}"${ATTN.track === k ? " selected" : ""}>${l}</option>`).join("")}</select></div>` : ""}`;
}
function wireLmsPicker(rerender) {
  const keep = () => { try { localStorage.setItem("calace.lms", JSON.stringify({ program: ATTN.program, cohort: ATTN.cohort, track: ATTN.track })); } catch (e) {} rerender(); };
  if ($("at-prog")) $("at-prog").onchange = e => { ATTN.program = e.target.value; ATTN.cohort = null; keep(); };
  if ($("at-coh")) $("at-coh").onchange = e => { ATTN.cohort = +e.target.value || null; keep(); };
  if ($("at-trk")) $("at-trk").onchange = e => { ATTN.track = e.target.value; keep(); };
}
// The LMS home: the shared picker and one card per academic tool. Cards for tools that aren't built yet say so.
function renderLms() {
  const w = $("wrap"); if (!w || S.page !== "lms") return;
  const { coh } = lmsCohorts(), roster = coh ? lmsRoster(coh.id) : [];
  const sched = ATTN.program === "in_person" ? "In-Person" : ATTN.track === "weekend" ? "Weekend" : "Weekday";
  const nStu = `${roster.length} ${roster.length === 1 ? "student" : "students"}`;
  const nAnn = (S.announcements || []).filter(a => (!a.ends_on || a.ends_on >= ISO_TODAY) && a.starts_on <= ISO_TODAY).length;
  // [key, title, what it holds, icon, page it opens (null = not built yet), live line]
  const cards = [
    ["materials", "Program Materials", "Modules, slides, quizzes, reviewers", "book", pageAllowed("materials") ? "materials" : null, S.materials ? `${S.materials.filter(m => !m.archived && (m.program === ATTN.program || m.program === "all")).length} materials` : ""],
    ["attendance", "Attendance", "Theory, clinicals, make-up, Zoom", "attend", pageAllowed("attendance") ? "attendance" : null, coh ? nStu : ""],
    ["members", "Members", "Students and instructors", "users", pageAllowed("members") ? "members" : null, coh ? nStu : ""],
    ["grades", "Grades", "Gradebook and attempts", "award", pageAllowed("grades") ? "grades" : null],
    ["workspace", "Academic Workspace", "Setup, schedule, CDPH records", "sliders", pageAllowed("workspace") ? "workspace" : null, "Staff only"],
    ["portal", "Announcements", "School and cohort updates, and the student dashboard link", "sparkle", pageAllowed("portal") ? "portal" : null, S.announcements ? `${nAnn} ${nAnn === 1 ? "announcement" : "announcements"} showing` : ""],
    ["chat", "Chat", "Groups, direct messages, support", "chat", pageAllowed("chat") ? "chat" : null, S.chatUnread ? `${S.chatUnread} unread` : ""],
    ["inbox", "Inbox", "School email: inbox, sent, drafts", "inbox", pageAllowed("inbox") ? "inbox" : null, S.inboxUnread ? `${S.inboxUnread} unread` : ""],
    ...(pageAllowed("library") ? [["classrooms", "Library & Classrooms", "LMS v2 preview: programs and cohort classrooms", "folder", "library", "Admins only"]] : []),
  ];
  const card = ([k, t, d, ic, page, live]) => page
    ? `<button type="button" class="lms-card" data-page="${page}" data-lms="${k}"><span class="lms-ic">${icon(ic)}</span><span class="lms-tx"><b>${esc(t)}</b><small>${esc(d)}</small>${live ? `<em>${esc(live)}</em>` : ""}</span>${icon("arrow", "ic lms-go")}</button>`
    : `<div class="lms-card off" data-lms="${k}" aria-disabled="true"><span class="lms-ic">${icon(ic)}</span><span class="lms-tx"><b>${esc(t)}</b><small>${esc(d)}</small>${live ? `<em>${esc(live)}</em>` : ""}</span><span class="pill off">Coming soon</span></div>`;
  w.innerHTML = `<div class="lms-page">
    <div class="att-bar lms-bar">${lmsPicker()}</div>
    ${coh ? `<p class="lms-now">${esc(lab(PROGRAMS, ATTN.program))} · ${esc(sched)} · started ${esc(fmtDate(coh.start_date))}${lmsEnds(coh) ? ` · ends ${esc(fmtDate(lmsEnds(coh)))}` : ""}</p>` : `<p class="lms-now">No start dates for this program yet. Add one in Class Configuration.</p>`}
    <div class="lms-grid">${cards.map(card).join("")}</div>
    <p class="lms-foot"><a class="lnk" href="${esc(PORTAL_URL)}" target="_blank" rel="noopener">Open Student Portal ›</a></p>
  </div>`;
  wireLmsPicker(renderLms);
  // Announcements live on the Student Portal page; load them once so the card can show a count.
  if (!S.announcements && pageAllowed("portal")) sb.from("announcements").select("*").order("pinned", { ascending: false }).order("starts_on", { ascending: false }).then(({ data, error }) => { if (!S.announcements) S.announcements = error ? [] : data; if (S.page === "lms") renderLms(); });
}

/* ---------------- LMS v2 · Part 1: Library and Classrooms ----------------
   Library (titled "Program"): one card per program, the template for its future classrooms. Classrooms: one per start
   date + schedule + clinical site. Cards have an admin-only ⋯ menu (Move, Edit, Copy, Archive / Restore, Trash).
   Visible to admins only until LMS v2 is released (pageAllowed). */
const LC = { programs: null, rooms: null, prog: null, missing: false, lib: "active", roomList: "active", room: null, tab: "feed", q: "", fProg: "", fMonth: "", fYear: "", members: null, sched: {} };
const LC_COLORS = [["#117361", "Teal"], ["#183b50", "Navy"], ["#265ee3", "Blue"], ["#b7791f", "Gold"], ["#6b46c1", "Purple"], ["#d63384", "Pink"], ["#b42318", "Red"], ["#64748b", "Gray"]];
const LC_TRACK = { weekday: "Weekday", weekend: "Weekend", in_person: "In-Person" };
const LC_SUB = { weekday: "Online theory + weekday clinicals", weekend: "Online theory + Saturday & Sunday clinicals", in_person: "Classroom theory + clinical training" };
const LC_TABS = [["feed", "Class Feed"], ["hub", "Learning Hub"], ["attendance", "Attendance"], ["scores", "Scores"], ["members", "Class Members"]];
const LC_MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

async function lcLoad(force) {
  if (LC.programs && LC.rooms && !force) return;
  const [p, r, m] = await Promise.all([
    sb.from("lms_programs").select("*").order("sort").order("id"),
    sb.from("lms_classrooms").select("*").order("sort").order("id"),
    sb.from("lms_members").select("*").not("classroom_id", "is", null).order("added_at")]);
  LC.missing = !!(p.error || r.error);
  LC.programs = p.data || []; LC.rooms = r.data || []; LC.members = m.error ? [] : m.data || [];
}
const lcProg = id => (LC.programs || []).find(p => p.id === id) || null;
const lcRoom = id => (LC.rooms || []).find(r => r.id === id) || null;
const lcSite = id => (S.sites || []).find(s => s.id === id) || null;
const lcSiteName = id => { const s = lcSite(id); return s ? s.name : "All clinical sites"; };
const lcWhen = r => r.start_date > ISO_TODAY ? ["upcoming", "Upcoming"] : r.end_date < ISO_TODAY ? ["finished", "Finished"] : ["ongoing", "Ongoing"];
const lcProgLabel = p => p ? (p.program === "hybrid" ? "CNA · Hybrid" : p.program === "in_person" ? "CNA · In-Person" : p.name) : "";
const lcDefaultName = (start, track) => { const d = new Date(start + "T00:00:00"); return `${LC_MONTHS[d.getMonth()]} ${d.getFullYear()} ${LC_TRACK[track]} Cohort`; };
const lcCohortEnd = (c, track) => (track === "weekend" ? c.weekend_end : c.weekday_end) || c.weekday_end || c.weekend_end || c.start_date;

// The classroom's students: paid and active on its start date, schedule and site, plus anyone added to it by hand.
function lcRoster(r) {
  const paid = paidIds(), p = lcProg(r.program_id);
  const extra = new Set((LC.members || []).filter(m => m.classroom_id === r.id && m.kind === "student" && !m.removed_at).map(m => m.student_id));
  return S.students.filter(s => !s.withdrawn && !s.dropped && ((s.cohort_id === r.cohort_id && paid.has(s.id)
    && (r.track === "in_person" ? s.program === "in_person" : (s.program !== "in_person" && attTrackOf(s) === r.track))
    && (!r.site_id || s.site_id === r.site_id) && (!p || p.program === "other" || s.program === p.program)) || extra.has(s.id)));
}
// Students who would join a classroom with these settings (the preview in Create Classroom).
function lcMatch(program, cohortId, track, siteId) {
  return lcRoster({ id: -1, program_id: null, cohort_id: cohortId, track, site_id: siteId }).filter(s => s.program === program);
}

/* ---------------- the ⋯ menu ---------------- */
function lcMenu(btn, items) {
  document.querySelectorAll(".lc-menu").forEach(m => m.remove());
  const m = document.createElement("div"); m.className = "lc-menu"; m.setAttribute("role", "menu");
  m.innerHTML = items.filter(Boolean).map((it, i) => it === "-" ? `<hr>` : `<button type="button" role="menuitem" data-i="${i}"${it.danger ? ' class="danger"' : ""}${it.off ? " disabled" : ""}>${esc(it.label)}</button>`).join("");
  document.body.appendChild(m);
  const b = btn.getBoundingClientRect(), w = m.offsetWidth;
  m.style.top = `${window.scrollY + b.bottom + 4}px`; m.style.left = `${Math.max(8, Math.min(window.scrollX + b.right - w, window.scrollX + document.documentElement.clientWidth - w - 8))}px`;
  const close = () => { m.remove(); document.removeEventListener("mousedown", out, true); document.removeEventListener("keydown", key, true); };
  const out = e => { if (!m.contains(e.target) && e.target !== btn) close(); };
  const key = e => { if (e.key === "Escape") { close(); btn.focus(); } else if (e.key === "ArrowDown" || e.key === "ArrowUp") { e.preventDefault(); const f = [...m.querySelectorAll("button:not([disabled])")], i = f.indexOf(document.activeElement); (f[(i + (e.key === "ArrowDown" ? 1 : -1) + f.length) % f.length] || f[0]).focus(); } };
  document.addEventListener("mousedown", out, true); document.addEventListener("keydown", key, true);
  m.querySelectorAll("button[data-i]").forEach(x => x.onclick = () => { close(); items.filter(Boolean)[+x.dataset.i].run(); });
  const first = m.querySelector("button:not([disabled])"); if (first) first.focus();
}
const lcDots = (attr, label) => `<button type="button" class="lc-dots" ${attr} aria-label="${esc(label)}" aria-haspopup="menu">⋯</button>`;

/* ---------------- saving ---------------- */
async function lcSave(table, id, patch, msg) {
  const { error } = await sb.from(table).update(patch).eq("id", id);
  if (error) { toast(errText(error)); return false; }
  await lcLoad(true); render(); if (msg) toast(msg); return true;
}
// Reorder a card within its own list (same status; classrooms of the same status).
async function lcMove(table, list, id, where) {
  const ids = list.map(x => x.id), i = ids.indexOf(id); if (i < 0) return;
  ids.splice(i, 1);
  const j = where === "top" ? 0 : where === "bottom" ? ids.length : where === "up" ? Math.max(0, i - 1) : Math.min(ids.length, i + 1);
  ids.splice(j, 0, id);
  const changed = ids.map((x, k) => [x, k + 1]).filter(([x, k]) => (list.find(r => r.id === x) || {}).sort !== k);
  const res = await Promise.all(changed.map(([x, k]) => sb.from(table).update({ sort: k }).eq("id", x)));
  const bad = res.find(r => r.error); if (bad) toast(errText(bad.error));
  await lcLoad(true); render();
}
function lcMoveItems(table, list, id) {
  const i = list.findIndex(x => x.id === id), last = list.length - 1;
  return [{ label: "Move up", off: i <= 0, run: () => lcMove(table, list, id, "up") }, { label: "Move down", off: i >= last, run: () => lcMove(table, list, id, "down") },
    { label: "Move to top", off: i <= 0, run: () => lcMove(table, list, id, "top") }, { label: "Move to bottom", off: i >= last, run: () => lcMove(table, list, id, "bottom") }];
}

/* ---------------- shared bits ---------------- */
function lcSubnav(active) {
  const nRooms = (LC.rooms || []).filter(r => r.status === "active").length, nArch = (LC.rooms || []).filter(r => r.status !== "active").length;
  return `<nav class="lc-subnav" aria-label="LMS v2">
    <button type="button" data-lcgo="library" aria-current="${active === "library"}">Library</button>
    <button type="button" data-lcgo="active" aria-current="${active === "active"}">Active Classrooms <small>${nRooms}</small></button>
    <button type="button" data-lcgo="archived" aria-current="${active === "archived"}">Archived Classrooms <small>${nArch}</small></button>
    <span class="lc-preview" title="Only admins see this until LMS v2 is released">Preview · admins only</span></nav>`;
}
function lcWireSubnav(w) {
  w.querySelectorAll("[data-lcgo]").forEach(b => b.onclick = () => {
    const g = b.dataset.lcgo; closeDrawer(); QZ.ed = null;
    if (g === "library") S.page = "library"; else { S.page = "classrooms"; LC.roomList = g; }
    try { localStorage.setItem("calace.program", S.page); } catch (e) {} render(); routeAnim();
  });
}
const lcMissingNote = () => `<div class="lc-empty"><b>LMS v2 isn't set up yet.</b><p>Run the Library and Classrooms SQL (migration 52) in Supabase, then reload.</p></div>`;

/* ---------------- Library ---------------- */
async function renderLibrary() {
  const w = $("wrap"); if (!w || S.page !== "library") return;
  if (!LC.programs) { w.innerHTML = `<div class="lc-page"><p class="small-note">Loading…</p></div>`; await lcLoad(); if (S.page !== "library") return; }
  const admin = isAdmin(), q = LC.q.trim().toLowerCase();
  const list = LC.programs.filter(p => p.status === LC.lib), shown = list.filter(p => !q || (p.name + " " + (p.description || "")).toLowerCase().includes(q));
  const linked = p => LC.rooms.filter(r => r.program_id === p.id && r.status !== "trash");
  const card = p => { const n = linked(p).length;
    return `<article class="lc-card lc-prog" style="--c:${esc(p.color)}">
      <div class="lc-band"><div><span class="lc-kicker">${esc(lcProgLabel(p))}</span><h3>${esc(p.name)}</h3></div>${admin ? lcDots(`data-lcpm="${p.id}"`, `Actions for ${p.name}`) : ""}</div>
      <p class="lc-desc">${esc(p.description || "")}</p>
      <p class="lc-meta">${n} ${n === 1 ? "classroom" : "classrooms"}${p.status === "trash" ? " · in Trash" : p.status === "archived" ? " · archived" : ""}</p>
      <div class="lc-foot">${p.status === "active" ? `<button type="button" class="lc-open" data-lcpo="${p.id}">Open program <span aria-hidden="true">→</span></button>` : `<span class="small-note">${p.status === "trash" ? "Restore it from the ⋯ menu." : "Archived: restore it to use it again."}</span>`}
        ${admin && p.status === "active" ? `<button type="button" class="lc-color" data-lcpc="${p.id}">Color</button>` : ""}</div></article>`; };
  w.innerHTML = `<div class="lc-page">${lcSubnav("library")}
    ${LC.missing ? lcMissingNote() : `
    <header class="lc-head"><div><span class="lc-eyebrow">Curriculum library</span><h2>Program</h2><p>Each program is the standard classroom template for its future cohorts.</p></div>
      ${admin ? `<div class="lc-actions"><button type="button" class="ghost" id="lc-newprog">+ Create Program</button><button type="button" class="primary" id="lc-newroom">+ Create Classroom</button></div>` : ""}</header>
    <div class="lc-filters"><div class="tabs" role="group" aria-label="Show">${[["active", "Programs"], ["archived", "Archived programs"], ["trash", "Trash"]].map(([k, l]) => `<button type="button" data-lclib="${k}" aria-pressed="${LC.lib === k}">${l}</button>`).join("")}</div>
      <input type="search" id="lc-q" placeholder="Search programs" value="${esc(LC.q)}" aria-label="Search programs"></div>
    <p class="lc-count"><b>${shown.length}</b> ${shown.length === 1 ? "program" : "programs"}</p>
    ${shown.length ? `<div class="lc-grid">${shown.map(card).join("")}</div>` : `<div class="lc-empty"><b>${LC.lib === "trash" ? "Trash is empty." : LC.lib === "archived" ? "No archived programs." : q ? "No programs match." : "No programs yet."}</b></div>`}`}
  </div>`;
  lcWireSubnav(w); if (LC.missing) return;
  w.querySelectorAll("[data-lclib]").forEach(b => b.onclick = () => { LC.lib = b.dataset.lclib; renderLibrary(); });
  $("lc-q").oninput = e => { LC.q = e.target.value; const pos = e.target.selectionStart; renderLibrary(); const i = $("lc-q"); i.focus(); try { i.setSelectionRange(pos, pos); } catch (x) {} };
  w.querySelectorAll("[data-lcpo]").forEach(b => b.onclick = () => { LC.prog = +b.dataset.lcpo; QZ.ed = null; S.page = "lprogram"; try { localStorage.setItem("calace.lcprog", String(LC.prog)); localStorage.setItem("calace.program", "lprogram"); } catch (e) {} render(); routeAnim(); });
  if (!admin) return;
  $("lc-newprog").onclick = () => lcProgramDrawer(null);
  $("lc-newroom").onclick = () => lcRoomDrawer(null);
  w.querySelectorAll("[data-lcpc]").forEach(b => b.onclick = () => lcColorDrawer("lms_programs", lcProg(+b.dataset.lcpc)));
  w.querySelectorAll("[data-lcpm]").forEach(b => b.onclick = () => {
    const p = lcProg(+b.dataset.lcpm), n = linked(p).length;
    if (p.status === "trash") return lcMenu(b, [{ label: "Restore from Trash", run: () => lcSave("lms_programs", p.id, { status: p.prior_status || "active", prior_status: null }, `${p.name} restored.`) }]);
    lcMenu(b, [...lcMoveItems("lms_programs", list, p.id), "-",
      { label: "Edit", run: () => lcProgramDrawer(p) },
      { label: "Copy", run: () => lcCopyProgram(p) },
      p.status === "archived" ? { label: "Restore", run: () => lcSave("lms_programs", p.id, { status: "active", prior_status: null }, `${p.name} restored.`) }
        : { label: "Archive", run: async () => { if (await askConfirm({ title: `Archive ${p.name}?`, text: `It moves to Archived programs. ${n ? `Its ${n} ${n === 1 ? "classroom keeps" : "classrooms keep"} working and keep their links.` : "You can restore it any time."}`, ok: "Archive" })) lcSave("lms_programs", p.id, { status: "archived", prior_status: "active" }, `${p.name} archived.`); } },
      { label: "Delete", danger: true, run: async () => {
        if (n) { if (await askConfirm({ title: `${p.name} has ${n} ${n === 1 ? "classroom" : "classrooms"}`, text: "A program with classrooms can't go to Trash. Archive it instead: its classrooms keep their links and records.", ok: p.status === "archived" ? "OK" : "Archive instead" }) && p.status !== "archived") lcSave("lms_programs", p.id, { status: "archived", prior_status: "active" }, `${p.name} archived.`); return; }
        if (await askConfirm({ title: `Move ${p.name} to Trash?`, text: "You can restore it from Trash.", ok: "Move to Trash", danger: true })) lcSave("lms_programs", p.id, { status: "trash", prior_status: p.status }, `${p.name} moved to Trash.`);
      } }]);
  });
}
async function lcCopyProgram(p) {
  const sort = Math.max(0, ...LC.programs.filter(x => x.status === "active").map(x => x.sort)) + 1;
  const { data, error } = await sb.from("lms_programs").insert({ name: `Copy of ${p.name}`, description: p.description, program: p.program, color: p.color, sort, copied_from: p.id }).select().single();
  if (error) return toast(errText(error));
  const cp = await sb.rpc("lms_copy_content", { p_from_program: p.id, p_from_classroom: null, p_to_program: data.id, p_to_classroom: null });
  await lcLoad(true); LC.lib = "active"; render();
  toast(cp.error ? `Copy created, but its curriculum wasn't copied: ${errText(cp.error)}` : `Copy created: Copy of ${p.name}, with ${cp.data.topics} topics, ${cp.data.resources} resources and ${cp.data.quizzes} quizzes.`);
}
function lcProgramDrawer(p) {
  const isNew = !p;
  $("layer").innerHTML = `<div class="scrim" data-close="1"></div>
  <div class="drawer" role="dialog" aria-modal="true" aria-labelledby="dh-title">
    <div class="dh"><div><h2 id="dh-title">${isNew ? "Create program" : "Edit program"}</h2><p>${isNew ? "A new card in the Library" : "The record and its links stay the same"}</p></div><button class="x" type="button" data-close="1" aria-label="Close">×</button></div>
    <form class="db" autocomplete="off"><section><div class="fg">
      ${field("lp-name", "Program name", p ? p.name : "", "text", "w")}
      <div class="f w"><label for="lp-desc">Description</label><textarea id="lp-desc" rows="3">${esc(p ? p.description || "" : "")}</textarea></div>
      ${isNew ? sel("lp-kind", "Students come from", "other", [["hybrid", "CNA Hybrid enrollment"], ["in_person", "CNA In-Person enrollment"], ["other", "No enrollment link (add students by hand)"]], "w") : ""}
    </div></section></form>
    <div class="df"><button class="primary" type="button" id="lp-save">${isNew ? "Create" : "Save"}</button><button class="ghost" type="button" data-close="1">Cancel</button><span class="err" id="save-err" hidden></span></div></div>`;
  $("lp-save").onclick = async () => {
    const fail = m => { const e = $("save-err"); e.hidden = false; e.textContent = m; };
    const name = $("lp-name").value.trim(), description = $("lp-desc").value.trim() || null; if (!name) return fail("Enter the program name.");
    if (isNew) {
      const sort = Math.max(0, ...LC.programs.filter(x => x.status === "active").map(x => x.sort)) + 1;
      const { error } = await sb.from("lms_programs").insert({ name, description, program: $("lp-kind").value, sort, color: LC_COLORS[LC.programs.length % LC_COLORS.length][0] });
      if (error) return fail(errText(error));
      closeDrawer(); await lcLoad(true); LC.lib = "active"; render(); toast(`${name} added to the Library.`);
    } else { const ok = await lcSave("lms_programs", p.id, { name, description }, "Saved."); if (ok) closeDrawer(); }
  };
  setTimeout(() => $("lp-name").focus(), 50);
}
function lcColorDrawer(table, x) {
  if (!x) return;
  const cur = x.color;
  $("layer").innerHTML = `<div class="scrim" data-close="1"></div>
  <div class="drawer" role="dialog" aria-modal="true" aria-labelledby="dh-title">
    <div class="dh"><div><h2 id="dh-title">Color</h2><p>${esc(x.name)}${table === "lms_classrooms" ? " · only this classroom" : " · only this program card"}</p></div><button class="x" type="button" data-close="1" aria-label="Close">×</button></div>
    <form class="db" autocomplete="off"><section><div class="lc-swatches" role="radiogroup" aria-label="Preset colors">
      ${LC_COLORS.map(([c, l]) => `<button type="button" class="lc-sw" role="radio" aria-checked="${c.toLowerCase() === cur.toLowerCase()}" data-c="${c}" style="--c:${c}"><span></span>${l}</button>`).join("")}</div>
      <div class="f"><label for="lk-custom">Custom color</label><input id="lk-custom" type="color" value="${esc(cur)}"></div>
      <div class="lc-card lc-sample" id="lk-sample" style="--c:${esc(cur)}"><div class="lc-band"><div><span class="lc-kicker">Preview</span><h3>${esc(x.name)}</h3></div></div></div></section></form>
    <div class="df"><button class="primary" type="button" id="lk-save">Save</button><button class="ghost" type="button" data-close="1">Cancel</button></div></div>`;
  let pick = cur;
  const show = c => { pick = c; $("lk-sample").style.setProperty("--c", c); $("lk-custom").value = c; document.querySelectorAll(".lc-sw").forEach(b => b.setAttribute("aria-checked", String(b.dataset.c.toLowerCase() === c.toLowerCase()))); };
  document.querySelectorAll(".lc-sw").forEach(b => b.onclick = () => show(b.dataset.c));
  $("lk-custom").oninput = e => show(e.target.value);
  $("lk-save").onclick = async () => { if (await lcSave(table, x.id, { color: pick }, "Color saved.")) closeDrawer(); };
}

/* ---------------- Classrooms (active / archived and Trash) ---------------- */
async function renderClassrooms() {
  const w = $("wrap"); if (!w || S.page !== "classrooms") return;
  if (!LC.rooms) { w.innerHTML = `<div class="lc-page"><p class="small-note">Loading…</p></div>`; await lcLoad(); if (S.page !== "classrooms") return; }
  const admin = isAdmin(), arch = LC.roomList !== "active", q = LC.q.trim().toLowerCase();
  if (arch && !["archived", "trash"].includes(LC.roomList)) LC.roomList = "archived";
  const list = LC.rooms.filter(r => r.status === (arch ? LC.roomList : "active"));
  const shown = list.filter(r => (!LC.fProg || String(r.program_id) === String(LC.fProg)) && (!LC.fMonth || +r.start_date.slice(5, 7) === +LC.fMonth) && (!LC.fYear || r.start_date.slice(0, 4) === LC.fYear)
    && (!q || `${r.name} ${lcSiteName(r.site_id)} ${(lcProg(r.program_id) || {}).name || ""}`.toLowerCase().includes(q)));
  const years = [...new Set(LC.rooms.map(r => r.start_date.slice(0, 4)))].sort();
  const progs = LC.programs.filter(p => p.status !== "trash" && LC.rooms.some(r => r.program_id === p.id));
  const ongoing = shown.filter(r => lcWhen(r)[0] === "ongoing").length;
  const card = r => { const p = lcProg(r.program_id), [wk, wl] = lcWhen(r);
    return `<article class="lc-card lc-room" style="--c:${esc(r.color)}">
      <div class="lc-top"><span class="lc-kicker">${esc(lcProgLabel(p))}</span><span class="lc-when ${wk}">${wl}</span>${admin ? lcDots(`data-lcrm="${r.id}"`, `Actions for ${r.name}`) : ""}</div>
      <h3>${esc(r.name)}</h3><p class="lc-desc">${esc(LC_SUB[r.track])}</p>
      <span class="lc-site">${esc(lcSiteName(r.site_id))}</span>
      <dl class="lc-dates"><div><dt>Starts</dt><dd>${esc(fmtDate(r.start_date))}</dd></div><div><dt>Ends</dt><dd>${esc(fmtDate(r.end_date))}</dd></div></dl>
      <div class="lc-foot">${r.status === "trash" ? `<span class="small-note">In Trash. Restore it from the ⋯ menu.</span>` : `<button type="button" class="lc-open" data-lcro="${r.id}">Open classroom <span aria-hidden="true">→</span></button>`}
        ${admin && r.status !== "trash" ? `<button type="button" class="lc-color" data-lcrc="${r.id}">Color</button>` : ""}</div></article>`; };
  w.innerHTML = `<div class="lc-page">${lcSubnav(arch ? "archived" : "active")}
    ${LC.missing ? lcMissingNote() : `
    <header class="lc-head"><div><span class="lc-eyebrow">Cohort classrooms</span><h2>${arch ? "Archived Classrooms" : "Active Classrooms"}</h2><p>${arch ? "Archived classrooms keep their records and links. Restore one to make it active again." : "Find a cohort by program or start date."}</p></div>
      ${admin && !arch ? `<div class="lc-actions"><button type="button" class="ghost" id="lc-portal" title="Who sees classrooms in the Student Portal">Student Portal: ${esc(lcPortalLabel())}</button><button type="button" class="primary" id="lc-newroom">+ Create Classroom</button></div>` : ""}</header>
    ${arch ? `<div class="lc-filters"><div class="tabs" role="group" aria-label="Show">${[["archived", "Archived"], ["trash", "Trash"]].map(([k, l]) => `<button type="button" data-lcrl="${k}" aria-pressed="${LC.roomList === k}">${l}</button>`).join("")}</div></div>` : ""}
    <div class="lc-filters lc-row">
      <input type="search" id="lc-q" placeholder='Try "December 2026 weekend"' value="${esc(LC.q)}" aria-label="Search classrooms">
      ${sel("lc-fp", "Program", LC.fProg, [["", "All programs"], ...progs.map(p => [String(p.id), p.name])])}
      ${sel("lc-fm", "Cohort month", LC.fMonth, [["", "All months"], ...LC_MONTHS.map((m, i) => [String(i + 1), m])])}
      ${sel("lc-fy", "Year", LC.fYear, [["", "All years"], ...years.map(y => [y, y])])}
      ${LC.q || LC.fProg || LC.fMonth || LC.fYear ? `<button type="button" class="ghost" id="lc-clear">Clear filters</button>` : ""}</div>
    <p class="lc-count"><b>${shown.length}</b> ${shown.length === 1 ? "classroom" : "classrooms"}${arch ? "" : ` · ${ongoing} ongoing`}</p>
    ${shown.length ? `<div class="lc-grid">${shown.map(card).join("")}</div>` : `<div class="lc-empty"><b>${list.length ? "No classrooms match these filters." : arch ? (LC.roomList === "trash" ? "Trash is empty." : "No archived classrooms.") : "No classrooms yet."}</b>${!list.length && !arch && admin ? `<p>Create one for each start date, schedule and clinical site. Its students are matched from enrollment.</p>` : ""}</div>`}`}
  </div>`;
  lcWireSubnav(w); if (LC.missing) return;
  w.querySelectorAll("[data-lcrl]").forEach(b => b.onclick = () => { LC.roomList = b.dataset.lcrl; renderClassrooms(); });
  $("lc-q").oninput = e => { LC.q = e.target.value; const pos = e.target.selectionStart; renderClassrooms(); const i = $("lc-q"); i.focus(); try { i.setSelectionRange(pos, pos); } catch (x) {} };
  $("lc-fp").onchange = e => { LC.fProg = e.target.value; renderClassrooms(); };
  $("lc-fm").onchange = e => { LC.fMonth = e.target.value; renderClassrooms(); };
  $("lc-fy").onchange = e => { LC.fYear = e.target.value; renderClassrooms(); };
  if ($("lc-clear")) $("lc-clear").onclick = () => { LC.q = LC.fProg = LC.fMonth = LC.fYear = ""; renderClassrooms(); };
  w.querySelectorAll("[data-lcro]").forEach(b => b.onclick = () => lcOpenRoom(+b.dataset.lcro));
  if (!admin) return;
  if ($("lc-newroom")) $("lc-newroom").onclick = () => lcRoomDrawer(null);
  if ($("lc-portal")) $("lc-portal").onclick = lcPortalDrawer;
  w.querySelectorAll("[data-lcrc]").forEach(b => b.onclick = () => lcColorDrawer("lms_classrooms", lcRoom(+b.dataset.lcrc)));
  w.querySelectorAll("[data-lcrm]").forEach(b => b.onclick = () => lcMenu(b, lcRoomMenu(lcRoom(+b.dataset.lcrm), list)));
}
/* ---- LMS v2 Part 7: release classrooms to the Student Portal (admins). settings.lms_v2 = { students, preview: [emails] } */
const lcPortal = () => { const v = (S.settings && S.settings.lms_v2) || {}; return { students: v.students === true, preview: Array.isArray(v.preview) ? v.preview : [] }; };
const lcPortalLabel = () => { const P = lcPortal(); return P.students ? "On for all students" : P.preview.length ? `Preview · ${P.preview.length}` : "Off"; };
function lcPortalDrawer() {
  const P = lcPortal(), mode = P.students ? "on" : P.preview.length ? "preview" : "off";
  const opt = (v, t, d) => `<label class="cg-opt"><input type="radio" name="lp-mode" value="${v}"${mode === v ? " checked" : ""}><span><b>${t}</b><small>${d}</small></span></label>`;
  const fail = cgDrawer("Classrooms in the Student Portal", "Who sees My Classroom: Class Feed, Learning Hub, My Clinicals and Class Members.", `
    ${opt("off", "Off", "No student sees it. Staff keep working on classrooms here.")}
    ${opt("preview", "Preview list", "Only the students below see it, to try it with real accounts first.")}
    ${opt("on", "On for all students", "Every student in an active classroom sees it.")}
    <div class="f"><label for="lp-list">Preview student emails (one per line)</label><textarea id="lp-list" rows="5">${esc(P.preview.join("\n"))}</textarea></div>
    <p class="small-note">Students only ever see their own classroom. Classmates show as first name and last initial, and only when Members is on in LMS Settings.</p>`, "Save");
  $("cg-ok").onclick = async () => {
    const b = $("cg-ok"), m = (document.querySelector('[name="lp-mode"]:checked') || {}).value || "off";
    const raw = $("lp-list").value.split(/[\s,;]+/).map(x => x.trim().toLowerCase()).filter(Boolean);
    const bad = raw.find(x => !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(x)); if (bad) return fail(`"${bad}" isn't an email.`);
    const list = [...new Set(raw)];
    if (m === "preview" && !list.length) return fail("Add at least one student email for the preview.");
    if (m === "on" && !(await askConfirm({ title: "Turn on for all students?", text: "Every student in an active classroom will see My Classroom in the Student Portal, including the Class Feed.", ok: "Turn on" }))) return;
    const value = { students: m === "on", preview: m === "off" ? [] : list };
    b.disabled = true; b.textContent = "Saving…";
    const { error } = await sb.from("settings").upsert({ key: "lms_v2", value, updated_at: new Date().toISOString() });
    if (error) return fail(errText(error), b, "Save");
    S.settings.lms_v2 = value;
    sb.from("activity_log").insert({ user_email: S.me.email, action: "Student Portal classrooms changed", details: value.students ? "On for all students" : value.preview.length ? `Preview for ${value.preview.length} student(s)` : "Off" }).then(() => {}, () => {});
    closeDrawer(); render(); toast(value.students ? "My Classroom is on for all students." : value.preview.length ? "Preview saved." : "My Classroom is off for students.");
  };
}
function lcRoomMenu(r, list) {
  const p = lcProg(r.program_id), back = r.prior_status || "active";
  const restore = async to => {
    if (p && p.status === "trash") return toast(`Restore the program "${p.name}" from Trash first.`);
    const clash = LC.rooms.find(x => x.id !== r.id && x.status !== "trash" && x.cohort_id === r.cohort_id && x.track === r.track && (x.site_id || 0) === (r.site_id || 0));
    if (clash && r.status === "trash") return toast(`"${clash.name}" already uses this start date, schedule and site.`);
    lcSave("lms_classrooms", r.id, { status: to, prior_status: null }, `${r.name} restored.`);
  };
  if (r.status === "trash") return [{ label: "Restore from Trash", run: () => restore(back) }];
  return [...(list ? lcMoveItems("lms_classrooms", list, r.id) : []), list ? "-" : null,
    { label: "Edit", run: () => lcEditRoom(r) },
    { label: "Copy", run: () => lcRoomDrawer(null, r) },
    r.status === "archived" ? { label: "Restore", run: () => restore("active") }
      : { label: "Archive", run: async () => { if (await askConfirm({ title: `Archive ${r.name}?`, text: "It moves to Archived Classrooms with its records and links. You can restore it any time.", ok: "Archive" })) { await lcSave("lms_classrooms", r.id, { status: "archived", prior_status: "active" }, `${r.name} archived.`); } } },
    { label: "Delete", danger: true, run: async () => { if (await askConfirm({ title: `Move ${r.name} to Trash?`, text: "Its students, attendance and scores aren't touched. You can restore it from Trash (Archived Classrooms › Trash).", ok: "Move to Trash", danger: true })) { await lcSave("lms_classrooms", r.id, { status: "trash", prior_status: r.status }, `${r.name} moved to Trash.`); if (S.page === "classroom") { S.page = "classrooms"; render(); } } } }];
}
function lcEditRoom(r) {
  $("layer").innerHTML = `<div class="scrim" data-close="1"></div>
  <div class="drawer" role="dialog" aria-modal="true" aria-labelledby="dh-title">
    <div class="dh"><div><h2 id="dh-title">Classroom settings</h2><p>${esc(fmtDate(r.start_date))} · ${esc(LC_TRACK[r.track])} · ${esc(lcSiteName(r.site_id))}</p></div><button class="x" type="button" data-close="1" aria-label="Close">×</button></div>
    <form class="db" autocomplete="off"><section><div class="fg">
      ${field("le-name", "Display name", r.name, "text", "w")}
      ${field("le-end", "End date", r.end_date, "date")}
    </div><p class="small-note">The start date, schedule and site decide who is in the classroom, so they don't change here. To use another start date, Copy the classroom.</p></section></form>
    <div class="df"><button class="primary" type="button" id="le-save">Save</button><button class="ghost" type="button" data-close="1">Cancel</button><span class="err" id="save-err" hidden></span></div></div>`;
  $("le-save").onclick = async () => {
    const fail = m => { const e = $("save-err"); e.hidden = false; e.textContent = m; };
    const name = $("le-name").value.trim(), end = $("le-end").value; if (!name) return fail("Enter a name.");
    if (!end || end < r.start_date) return fail("The end date must be on or after the start date.");
    if (await lcSave("lms_classrooms", r.id, { name, end_date: end }, "Saved.")) closeDrawer();
  };
  setTimeout(() => $("le-name").focus(), 50);
}
// Create Classroom (or Copy: the same form, filled from the classroom being copied, for another start date).
function lcRoomDrawer(_, from) {
  const progs = LC.programs.filter(p => p.status === "active" && p.program !== "other");
  if (!progs.length) return toast("Add a CNA program to the Library first.");
  const fp = from ? lcProg(from.program_id) : null;
  const st = { prog: (fp && fp.status === "active" ? fp : progs[0]).id, cohort: null, track: from ? from.track : "weekday", site: from ? from.site_id : null, siteSet: !!from, name: "", end: "", nameTouched: false, endTouched: false };
  const P = () => lcProg(st.prog), kindOf = () => P().program;
  const cohorts = () => S.cohorts.filter(c => c.program === kindOf() && (!c.archived || c.id === st.cohort)).sort((a, b) => (lmsEnds(a) < ISO_TODAY) - (lmsEnds(b) < ISO_TODAY) || (lmsEnds(a) < ISO_TODAY ? b.start_date.localeCompare(a.start_date) : a.start_date.localeCompare(b.start_date)));
  const sitesFor = () => { const c = S.cohorts.find(x => x.id === st.cohort), cs = (S.cohortSites || []).filter(x => x.cohort_id === st.cohort && x.availability !== "off" && (st.track === "in_person" || x.availability === "both" || x.availability === st.track));
    const ids = new Set(cs.map(x => x.site_id)), used = new Set(S.students.filter(s => s.cohort_id === st.cohort && s.site_id).map(s => s.site_id));
    return (S.sites || []).filter(s => ids.has(s.id) || used.has(s.id) || (!c && s.active)).sort((a, b) => (a.sort_order || 0) - (b.sort_order || 0) || a.name.localeCompare(b.name)); };
  const draw = () => {
    if (kindOf() === "in_person") st.track = "in_person"; else if (st.track === "in_person") st.track = "weekday";
    const cs = cohorts(); if (!cs.some(c => c.id === st.cohort)) { const up = cs.find(c => lmsEnds(c) >= ISO_TODAY && c.start_date > ((from && from.start_date) || "")) || cs[0]; st.cohort = up ? up.id : null; }
    const c = S.cohorts.find(x => x.id === st.cohort), sites = sitesFor();
    if (st.site && !sites.some(s => s.id === st.site)) st.site = null;
    if (!st.siteSet && !st.site && sites.length && kindOf() === "hybrid") st.site = sites[0].id;
    if (c && !st.endTouched) st.end = lcCohortEnd(c, st.track);
    if (c && !st.nameTouched) st.name = lcDefaultName(c.start_date, st.track);
    const match = c ? lcMatch(kindOf(), c.id, st.track, st.site) : [];
    const clash = c && LC.rooms.find(x => x.status !== "trash" && x.cohort_id === c.id && x.track === st.track && (x.site_id || 0) === (st.site || 0));
    $("lr-body").innerHTML = `<section><div class="fg">
      ${sel("lr-prog", "Program", st.prog, progs.map(p => [p.id, p.name]))}
      ${sel("lr-coh", "Start date", st.cohort || "", cs.length ? cs.map(x => [x.id, `${fmtDate(x.start_date)}${lmsEnds(x) < ISO_TODAY ? " (finished)" : x.start_date <= ISO_TODAY ? " (in progress)" : ""}`]) : [["", "No start dates for this program"]])}
      ${kindOf() === "hybrid" ? sel("lr-trk", "Schedule", st.track, [["weekday", "Weekday"], ["weekend", "Weekend"]]) : `<div class="f"><span class="lbl">Schedule</span><p class="small-note">In-Person</p></div>`}
      ${sel("lr-site", "Clinical site", st.site || "", [...sites.map(s => [s.id, s.name]), ["", "All clinical sites"]])}
      ${field("lr-end", "End date", st.end, "date")}
      ${field("lr-name", "Classroom name", st.name, "text", "w")}
    </div>${from ? `<p class="small-note">Copying <b>${esc(from.name)}</b>: the new classroom gets the same program, schedule, site and color, a fresh roster from enrollment, and no attendance or grades yet.</p>` : ""}</section>
    <section><h3 class="lc-sec">Matched students · ${match.length}</h3>
      ${clash ? `<p class="warn-note">"${esc(clash.name)}" already uses this start date, schedule and site${clash.status === "archived" ? " (archived)" : ""}.</p>` : ""}
      <p class="small-note">Paid, active students on this start date, schedule${st.site ? " and clinical site" : ""}, from enrollment. The list keeps itself up to date after the classroom is made; add exceptions in Class Members.</p>
      ${match.length ? `<ul class="lc-match">${match.sort((a, b) => a.last_name.localeCompare(b.last_name)).map(s => `<li>${esc(s.last_name + ", " + s.first_name)}${s.student_code ? ` <small>${esc(s.student_code)}</small>` : ""}</li>`).join("")}</ul>` : `<p class="small-note"><b>No students match yet.</b> You can still create it; students appear as they enroll and pay.</p>`}</section>`;
    $("lr-prog").onchange = e => { st.prog = +e.target.value; st.cohort = null; st.nameTouched = st.endTouched = false; draw(); };
    $("lr-coh").onchange = e => { st.cohort = +e.target.value || null; st.nameTouched = st.endTouched = st.siteSet = false; st.site = null; draw(); };
    if ($("lr-trk")) $("lr-trk").onchange = e => { st.track = e.target.value; st.endTouched = false; if (!st.nameTouched) st.name = ""; draw(); };
    $("lr-site").onchange = e => { st.site = +e.target.value || null; st.siteSet = true; draw(); };
    $("lr-end").oninput = e => { st.end = e.target.value; st.endTouched = true; };
    $("lr-name").oninput = e => { st.name = e.target.value; st.nameTouched = true; };
    $("lr-save").disabled = !c || !!clash;
  };
  $("layer").innerHTML = `<div class="scrim" data-close="1"></div>
  <div class="drawer" role="dialog" aria-modal="true" aria-labelledby="dh-title">
    <div class="dh"><div><h2 id="dh-title">${from ? "Copy classroom" : "Create classroom"}</h2><p>One classroom per start date, schedule and clinical site</p></div><button class="x" type="button" data-close="1" aria-label="Close">×</button></div>
    <form class="db" autocomplete="off" id="lr-body"></form>
    <div class="df"><button class="primary" type="button" id="lr-save">${from ? "Create copy" : "Create classroom"}</button><button class="ghost" type="button" data-close="1">Cancel</button><span class="err" id="save-err" hidden></span></div></div>`;
  draw();
  $("lr-save").onclick = async () => {
    const fail = m => { const e = $("save-err"); e.hidden = false; e.textContent = m; };
    const c = S.cohorts.find(x => x.id === st.cohort); if (!c) return fail("Pick a start date.");
    const name = (st.name || "").trim(); if (!name) return fail("Enter a classroom name.");
    if (!st.end || st.end < c.start_date) return fail("The end date must be on or after the start date.");
    const sort = Math.max(0, ...LC.rooms.filter(x => x.status === "active").map(x => x.sort)) + 1;
    const row = { program_id: st.prog, cohort_id: c.id, track: st.track, site_id: st.site || null, name, start_date: c.start_date, end_date: st.end, color: from ? from.color : P().color, sort, copied_from: from ? from.id : null };
    const b = $("lr-save"); b.disabled = true;
    const { data, error } = await sb.from("lms_classrooms").insert(row).select().single();
    if (error) { b.disabled = false; return fail(/lms_classrooms_unit|duplicate/i.test(error.message) ? "A classroom already uses this start date, schedule and site." : errText(error)); }
    // Its own copy of the curriculum: from the classroom being copied, or from the Library program.
    b.textContent = "Copying the curriculum…";
    const cp = await sb.rpc("lms_copy_content", from ? { p_from_program: null, p_from_classroom: from.id, p_to_program: null, p_to_classroom: data.id } : { p_from_program: st.prog, p_from_classroom: null, p_to_program: null, p_to_classroom: data.id });
    closeDrawer(); await lcLoad(true); LC.tab = "hub";
    toast(`${name} created with ${lcRoster(data).length} students${cp.error ? `. The curriculum wasn't copied (${errText(cp.error)}); use "Copy the program's curriculum" in its Learning Hub.` : ` and ${cp.data.topics} topics, ${cp.data.resources} resources and ${cp.data.quizzes} quizzes.`}`);
    lcOpenRoom(data.id);
  };
}

/* ---------------- Class Feed (LMS v2 part 3) ----------------
   Posts, announcements (pin to the top), comments and threaded replies for one classroom.
   Comments take emoji, a sticker or GIF (built-in set in assets/feed/), photos and @mentions of classmates.
   Files live in the private "materials" bucket under lms/feed/c<classroom>/. Removing keeps the entry as "removed". */
const FD = { room: null, rows: null, missing: false, drafts: {}, open: new Set(), urls: {}, urlsAt: 0 };
const FEED_MEDIA = {
  sticker: [["great-job", "Great job"], ["you-got-this", "You got this"], ["nice-work", "Nice work"], ["high-five", "High five"], ["study-time", "Study time"], ["well-done", "Well done"]],
  gif: [["thank-you", "Thank you"], ["lets-go", "Let's go!"], ["congrats", "Congrats!"], ["good-luck", "Good luck"], ["nice", "Nice!"], ["wow", "Wow!"]] };
const FEED_EMOJI = [["😀", "Smile"], ["😂", "Laugh"], ["😊", "Happy"], ["❤️", "Heart"], ["👍", "Thumbs up"], ["👏", "Clap"], ["🙌", "Celebrate"], ["🎉", "Party"],
  ["🙏", "Thank you"], ["✅", "Check"], ["💡", "Idea"], ["💪", "Strong"], ["🩺", "Stethoscope"], ["📚", "Books"], ["🤔", "Thinking"], ["👀", "Eyes"]];
const FD_IMG = /^image\/(png|jpe?g|webp|gif)$/i;
const fdMediaSrc = m => { const [k, s] = String(m || "").split(":"); return FEED_MEDIA[k] && FEED_MEDIA[k].some(x => x[0] === s) ? `assets/feed/${k}-${s}.${k === "gif" ? "gif" : "png"}` : ""; };
const fdMediaName = m => { const [k, s] = String(m || "").split(":"); return ((FEED_MEDIA[k] || []).find(x => x[0] === s) || [0, ""])[1]; };
const fdSize = n => !n ? "" : n >= 1048576 ? (n / 1048576).toFixed(1) + " MB" : Math.max(1, Math.round(n / 1024)) + " KB";
const fdInitials = s => String(s || "?").replace(/@.*/, "").split(/[\s._-]+/).filter(Boolean).map(w => w[0]).slice(0, 2).join("").toUpperCase() || "?";
const fdNames = r => [...new Set(lcRoster(r).map(s => `${s.first_name} ${s.last_name}`.trim()).filter(Boolean))];
const fdLinkLabel = u => { try { const h = new URL(u).hostname.replace(/^www\./, ""); return /(^|\.)youtu\.?be/.test(h) ? "YouTube" : /^(drive|docs)\.google\./.test(h) ? "Google Drive" : h; } catch (e) { return u; } };
function fdWhen(s) {
  const d = new Date(s), now = new Date(), m = (now - d) / 6e4;
  if (m < 1) return "Just now"; if (m < 60) return `${Math.floor(m)} min ago`;
  if (d.toDateString() === now.toDateString()) return `Today ${fmtTime(s)}`;
  return d.toLocaleString("en-US", { month: "short", day: "numeric", ...(d.getFullYear() !== now.getFullYear() ? { year: "numeric" } : {}), hour: "numeric", minute: "2-digit" });
}
// Basic formatting: **bold**, *italic*, __underline__, "- " bullet lines, web links and @mentions of classmates.
function fdFormat(text, names) {
  const inline = s => esc(s).replace(/\*\*([^*\n]+)\*\*/g, "<strong>$1</strong>").replace(/__([^_\n]+)__/g, "<u>$1</u>").replace(/\*([^*\n]+)\*/g, "<em>$1</em>")
    .replace(/https?:\/\/[^\s<]+[^\s<.,;:!?)\]]/g, u => `<a href="${u}" target="_blank" rel="noopener noreferrer">${u}</a>`);
  const out = []; let list = [];
  for (const line of String(text || "").split("\n")) {
    if (/^- /.test(line)) { list.push(`<li>${inline(line.slice(2))}</li>`); continue; }
    if (list.length) { out.push(`<ul>${list.join("")}</ul>`); list = []; }
    if (line.trim()) out.push(`<p>${inline(line)}</p>`);
  }
  if (list.length) out.push(`<ul>${list.join("")}</ul>`);
  let html = out.join("");
  const ns = (names || []).map(esc).sort((a, b) => b.length - a.length);
  if (ns.length && html.includes("@")) html = html.replace(new RegExp("@(?:" + ns.map(n => n.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|") + ")(?![\\p{L}\\p{M}0-9])", "gu"), m => `<span class="fd-at">${m}</span>`);
  return html;
}
async function fdLoad(r, force) {
  if (!force && FD.room === r.id && FD.rows) return;
  const { data, error } = await sb.from("lms_feed").select("*").eq("classroom_id", r.id).order("created_at").order("id");
  FD.missing = !!error; FD.rows = data || [];
  if (FD.room !== r.id) { FD.drafts = {}; FD.open = new Set(); }
  FD.room = r.id;
}
// Photos are private: fill in one-hour links after drawing.
async function fdSign(t) {
  if (Date.now() - FD.urlsAt > 50 * 6e4) { FD.urls = {}; FD.urlsAt = Date.now(); }
  const imgs = [...t.querySelectorAll("img[data-fdpath]")], need = [...new Set(imgs.map(i => i.dataset.fdpath).filter(p => !FD.urls[p]))];
  if (need.length) { const { data } = await sb.storage.from("materials").createSignedUrls(need, 3600); (data || []).forEach(x => { if (x.signedUrl && x.path) FD.urls[x.path] = x.signedUrl; }); }
  imgs.forEach(i => { const u = FD.urls[i.dataset.fdpath]; if (u && i.src !== u) i.src = u; });
}
async function fdOpenFile(path) {
  const win = window.open("", "_blank");
  const { data, error } = await sb.storage.from("materials").createSignedUrl(path, 3600);
  if (error || !data) { if (win) win.close(); return toast(errText(error || new Error("Couldn't open the file."))); }
  if (win) win.location = data.signedUrl; else window.open(data.signedUrl, "_blank", "noopener");
}
async function fdUpload(r, files) {
  const done = [];
  try {
    for (const f of files) {
      const path = `lms/feed/c${r.id}/${Date.now()}-${Math.random().toString(36).slice(2, 7)}-${f.name.replace(/[^\w.\-]+/g, "_").slice(-60)}`;
      const up = await sb.storage.from("materials").upload(path, f, { contentType: f.type || "application/octet-stream" }); if (up.error) throw up.error;
      done.push({ path, name: f.name, size: f.size, type: f.type || "" });
    }
    return done;
  } catch (e) { if (done.length) await sb.storage.from("materials").remove(done.map(x => x.path)); throw e; }
}
function fdAttach(x) {
  const links = (x.links || []).filter(u => /^https?:\/\//i.test(u)), files = x.files || [], media = fdMediaSrc(x.media);
  const pics = files.filter(f => FD_IMG.test(f.type || "")), docs = files.filter(f => !FD_IMG.test(f.type || ""));
  if (!links.length && !files.length && !media) return "";
  return `${media ? `<img class="fd-media" src="${media}" alt="${esc(fdMediaName(x.media))}" width="148" height="82">` : ""}
    ${pics.length ? `<div class="fd-pics">${pics.map(f => `<button type="button" class="fd-pic" data-fdfile="${esc(f.path)}" aria-label="Open photo ${esc(f.name)}"><img data-fdpath="${esc(f.path)}" alt="${esc(f.name)}"></button>`).join("")}</div>` : ""}
    ${links.length || docs.length ? `<ul class="fd-files">${links.map(u => { const l = fdLinkLabel(u);
      return `<li><a href="${esc(u)}" target="_blank" rel="noopener noreferrer" title="${esc(u)}">${icon(l === "YouTube" ? "play" : l === "Google Drive" ? "folder" : "link")}<span>${esc(l)}</span><small>${esc(u.replace(/^https?:\/\/(www\.)?/i, "").slice(0, 48))}</small></a></li>`; }).join("")}
      ${docs.map(f => `<li><button type="button" data-fdfile="${esc(f.path)}">${icon("file")}<span>${esc(f.name)}</span><small>${fdSize(f.size)}</small></button></li>`).join("")}</ul>` : ""}`;
}
function fdComposer(postId, replyTo) {
  const k = `${postId}:${replyTo || 0}`, d = FD.drafts[k] || (FD.drafts[k] = { text: "", files: [], media: null, err: "" });
  const label = replyTo ? "Write a reply" : "Add a class comment";
  return `<form class="fd-comp" data-fdk="${k}" novalidate><span class="fd-av" aria-hidden="true">${esc(fdInitials(S.me.full_name || S.me.email))}</span>
    <div class="fd-ed"><textarea rows="1" aria-label="${label}" placeholder="${label}… Type @ to mention">${esc(d.text)}</textarea>
      <ul class="fd-atl" role="listbox" aria-label="Mention a classmate" hidden></ul>
      <div class="fd-tools" role="group" aria-label="Add to your ${replyTo ? "reply" : "comment"}">
        <button type="button" data-fdpick="emoji" aria-label="Emoji" title="Emoji" aria-expanded="false">☺</button>
        <button type="button" data-fdpick="sticker" aria-label="Stickers" title="Stickers" aria-expanded="false">✦</button>
        <button type="button" data-fdpick="gif" aria-label="GIFs" title="GIFs" aria-expanded="false"><span class="fd-gif">GIF</span></button>
        <button type="button" class="fd-cam" data-fdcam aria-label="Add photo" title="Add photo">${icon("camera")}</button>
        <input type="file" accept="image/png,image/jpeg,image/webp,image/gif" multiple hidden></div>
      <div class="fd-picker" hidden></div>
      ${d.media || d.files.length ? `<div class="fd-pend">${d.media ? `<span><img src="${fdMediaSrc(d.media)}" alt="${esc(fdMediaName(d.media))}"><button type="button" class="lnk" data-fdunmedia>Remove</button></span>` : ""}${d.files.map((f, i) => `<span><img src="${f.preview}" alt="${esc(f.file.name)}"><button type="button" class="lnk" data-fdunfile="${i}">Remove</button></span>`).join("")}</div>` : ""}
      ${d.err ? `<p class="err" role="alert">${esc(d.err)}</p>` : ""}
    </div><button type="submit" class="primary fd-send">${replyTo ? "Reply" : "Send"}</button></form>`;
}
function fdPicker(panel, kind, q) {
  const list = kind === "emoji" ? FEED_EMOJI.map(([e, l]) => `<button type="button" class="fd-emo" data-fdemo="${e}" aria-label="${l}" title="${l}">${e}</button>`)
    : FEED_MEDIA[kind].filter(([, n]) => n.toLowerCase().includes(String(q || "").trim().toLowerCase())).map(([s, n]) => `<button type="button" class="fd-mc" data-fdmedia="${kind}:${s}" aria-label="${esc(n)}" title="${esc(n)}"><img src="${fdMediaSrc(kind + ":" + s)}" alt="" width="74" height="41"></button>`);
  return list.join("") || `<p class="small-note">No ${kind === "gif" ? "GIFs" : "stickers"} match.</p>`;
}
async function fdRender(t, r) {
  if (FD.room !== r.id || !FD.rows) { t.innerHTML = `<p class="small-note">Loading…</p>`; await fdLoad(r); if (!t.isConnected) return; }
  if (FD.missing) { t.innerHTML = `<div class="lc-empty"><b>The Class Feed isn't set up yet.</b><p>Run the Class Feed SQL (migration 54) in Supabase, then reload.</p></div>`; return; }
  const ed = can("training", 2), names = fdNames(r), again = () => { if (t.isConnected) fdRender(t, r); };
  const posts = FD.rows.filter(x => !x.post_id).sort((a, b) => (b.pinned - a.pinned) || String(b.created_at).localeCompare(String(a.created_at)));
  const kids = id => FD.rows.filter(x => x.post_id === id);
  const av = x => `<span class="fd-av${x.author_kind === "student" ? " stu" : ""}" aria-hidden="true">${esc(fdInitials(x.author_name || x.author_email))}</span>`;
  const gone = x => `${x.post_id ? "Comment" : x.kind === "announcement" ? "Announcement" : "Post"} removed${x.removed_by && x.removed_by !== x.author_email ? " by a moderator" : ""}`;
  const dots = x => ed ? lcDots(`data-fdm="${x.id}"`, `${x.post_id ? "Comment" : "Post"} actions`) : "";
  const comment = (post, c) => c.removed_at ? `<div class="fd-c fd-gone"><small>${gone(c)}</small>${dots(c)}</div>`
    : `<div class="fd-c">${av(c)}<div class="fd-cb"><div class="fd-ch"><span><b>${esc(c.author_name || c.author_email)}</b>${c.author_kind === "student" ? ` <span class="pill">Student</span>` : ""} <small>${esc(fdWhen(c.created_at))}${c.edited_at ? " · Edited" : ""}</small></span>${dots(c)}</div>
      ${c.body ? `<div class="fd-body">${fdFormat(c.body, names)}</div>` : ""}${fdAttach(c)}
      ${ed && !post.removed_at ? `<button type="button" class="lnk fd-rep" data-fdreply="${c.id}" aria-expanded="${FD.open.has(c.id)}">${FD.open.has(c.id) ? "Cancel reply" : "Reply"}</button>` : ""}
      ${ed && !post.removed_at && FD.open.has(c.id) ? fdComposer(post.id, c.id) : ""}</div></div>`;
  const branch = (post, c) => { const ch = kids(post.id).filter(y => y.reply_to === c.id); return comment(post, c) + (ch.length ? `<div class="fd-kids">${ch.map(y => branch(post, y)).join("")}</div>` : ""); };
  const card = x => { const cs = kids(x.id), live = cs.filter(c => !c.removed_at).length;
    return `<article class="fd-post${x.kind === "announcement" ? " ann" : ""}${x.pinned ? " pin" : ""}">
      <div class="fd-head">${av(x)}<div class="fd-who"><span><b>${esc(x.author_name || x.author_email)}</b>${x.author_kind === "student" ? ` <span class="pill">Student</span>` : ""}${x.kind === "announcement" ? ` <span class="pill go">Announcement</span>` : ""}${x.pinned ? ` <span class="pill ok">Pinned</span>` : ""}</span>
        <small>${esc(fdWhen(x.created_at))}${x.edited_at ? " · Edited" : ""}</small></div>${dots(x)}</div>
      ${x.removed_at ? `<p class="small-note fd-gone">${gone(x)}</p>` : `<div class="fd-body">${fdFormat(x.body, names)}</div>${fdAttach(x)}`}
      <div class="fd-thread">${live ? `<p class="fd-count">${live} ${live === 1 ? "comment" : "comments"}</p>` : ""}
        ${cs.filter(c => !c.reply_to).map(c => branch(x, c)).join("")}
        ${ed && !x.removed_at ? fdComposer(x.id, null) : ""}</div></article>`; };
  t.innerHTML = `<div class="fd">
    <div class="lh-bar"><h3>Class Feed</h3><div class="lc-actions">${ed ? `<button type="button" class="ghost" id="fd-new">+ Create Post</button><button type="button" class="primary" id="fd-ann">+ Announcement</button>` : ""}</div></div>
    <p class="small-note">Only this classroom's students and staff with Attendance &amp; exams access see this feed. Students join in once LMS v2 is released; the Student Portal's Announcements page stays separate.</p>
    ${posts.length ? posts.map(card).join("") : `<div class="lc-empty"><b>No posts yet.</b><p>${ed ? "Share a welcome announcement or the first post with this classroom." : "Posts and announcements for this classroom show here."}</p></div>`}</div>`;
  fdSign(t);
  t.querySelectorAll("[data-fdfile]").forEach(b => b.onclick = () => fdOpenFile(b.dataset.fdfile));
  if (!ed) return;
  $("fd-new").onclick = () => fdPostDrawer(r, "post", null, again);
  $("fd-ann").onclick = () => fdPostDrawer(r, "announcement", null, again);
  t.querySelectorAll("[data-fdm]").forEach(b => b.onclick = () => lcMenu(b, fdMenu(r, FD.rows.find(x => x.id === +b.dataset.fdm), again)));
  t.querySelectorAll("[data-fdreply]").forEach(b => b.onclick = () => { const id = +b.dataset.fdreply; FD.open.has(id) ? FD.open.delete(id) : FD.open.add(id); again();
    if (FD.open.has(id)) setTimeout(() => { const f = t.querySelector(`form[data-fdk$=":${id}"] textarea`); if (f) f.focus(); }, 0); });
  t.querySelectorAll("form.fd-comp").forEach(f => fdWireComposer(f, r, names, again));
}
function fdWireComposer(f, r, names, again) {
  const k = f.dataset.fdk, [postId, replyTo] = k.split(":").map(Number), d = FD.drafts[k];
  const ta = f.querySelector("textarea"), atl = f.querySelector(".fd-atl"), panel = f.querySelector(".fd-picker"), pick = f.querySelector('input[type="file"]');
  const grow = () => { ta.style.height = "auto"; ta.style.height = Math.min(220, ta.scrollHeight) + "px"; }; grow();
  const tok = () => { const end = ta.selectionStart == null ? ta.value.length : ta.selectionStart, m = /(?:^|\s)@([\p{L}\p{M}0-9'’-]*(?: [\p{L}\p{M}0-9'’-]*)?)$/u.exec(ta.value.slice(0, end)); return m ? { start: end - m[1].length - 1, end, q: m[1].toLowerCase() } : null; };
  const mention = () => { const x = tok(), hits = x ? names.filter(n => n.toLowerCase().includes(x.q)).slice(0, 8) : [];
    atl.hidden = !hits.length; atl.innerHTML = hits.map(n => `<li><button type="button" data-fdname="${esc(n)}">@${esc(n)}</button></li>`).join("");
    atl.querySelectorAll("[data-fdname]").forEach(b => { b.onmousedown = e => e.preventDefault(); b.onclick = () => { const y = tok(); if (!y) return; ta.setRangeText("@" + b.dataset.fdname + " ", y.start, y.end, "end"); d.text = ta.value; atl.hidden = true; ta.focus(); }; }); };
  ta.oninput = () => { d.text = ta.value; d.err = ""; grow(); mention(); };
  ta.onclick = mention;
  ta.onkeydown = e => { if (e.key === "Escape" && !atl.hidden) { e.preventDefault(); atl.hidden = true; } else if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) { e.preventDefault(); f.requestSubmit(); } };
  f.querySelectorAll("[data-fdpick]").forEach(b => b.onclick = () => {
    const kind = b.dataset.fdpick, same = !panel.hidden && panel.dataset.kind === kind;
    f.querySelectorAll("[data-fdpick]").forEach(y => y.setAttribute("aria-expanded", String(!same && y === b)));
    panel.hidden = same; if (same) return; panel.dataset.kind = kind;
    panel.innerHTML = `<div class="fd-ph"><b>${{ emoji: "Emoji", sticker: "Stickers", gif: "GIFs" }[kind]}</b><button type="button" class="x" aria-label="Close picker">×</button></div>
      ${kind === "gif" ? `<input type="search" class="fd-gs" aria-label="Search GIFs" placeholder="Search GIFs">` : ""}<div class="fd-pc">${fdPicker(panel, kind, "")}</div>`;
    const wire = () => {
      panel.querySelectorAll("[data-fdemo]").forEach(e => e.onclick = () => { const s = ta.selectionStart == null ? ta.value.length : ta.selectionStart; ta.setRangeText(e.dataset.fdemo, s, ta.selectionEnd == null ? s : ta.selectionEnd, "end"); d.text = ta.value; ta.focus(); });
      panel.querySelectorAll("[data-fdmedia]").forEach(e => e.onclick = () => { d.media = e.dataset.fdmedia; d.err = ""; again(); });
    };
    panel.querySelector(".x").onclick = () => { panel.hidden = true; b.setAttribute("aria-expanded", "false"); b.focus(); };
    const gs = panel.querySelector(".fd-gs"); if (gs) { gs.oninput = () => { panel.querySelector(".fd-pc").innerHTML = fdPicker(panel, kind, gs.value); wire(); }; gs.focus(); }
    wire();
  });
  f.querySelector("[data-fdcam]").onclick = () => pick.click();
  pick.onchange = () => {
    const files = [...pick.files]; pick.value = ""; if (!files.length) return;
    if (files.some(x => !FD_IMG.test(x.type) || x.size > 10485760) || files.length + d.files.length > 4) { d.err = "Add up to 4 photos (JPG, PNG, WebP or GIF), 10 MB each."; return again(); }
    files.forEach(x => d.files.push({ file: x, preview: URL.createObjectURL(x) })); d.err = ""; again();
  };
  const un = f.querySelector("[data-fdunmedia]"); if (un) un.onclick = () => { d.media = null; again(); };
  f.querySelectorAll("[data-fdunfile]").forEach(b => b.onclick = () => { const [x] = d.files.splice(+b.dataset.fdunfile, 1); if (x) URL.revokeObjectURL(x.preview); again(); });
  f.onsubmit = async e => {
    e.preventDefault();
    const body = ta.value.trim(), btn = f.querySelector(".fd-send");
    if (!body && !d.files.length && !d.media) { d.err = "Write something, or add a photo, sticker or GIF."; return again(); }
    btn.disabled = true; btn.textContent = "Sending…";
    let up = [];
    try {
      up = await fdUpload(r, d.files.map(x => x.file));
      const { error } = await sb.from("lms_feed").insert({ classroom_id: r.id, post_id: postId, reply_to: replyTo || null, kind: "comment", body, files: up, media: d.media });
      if (error) throw error;
      d.files.forEach(x => URL.revokeObjectURL(x.preview)); delete FD.drafts[k]; if (replyTo) FD.open.delete(replyTo);
      await fdLoad(r, true); again();
    } catch (err) { if (up.length) await sb.storage.from("materials").remove(up.map(x => x.path)); d.text = ta.value; d.err = errText(err); again(); }
  };
}
function fdMenu(r, x, again) {
  const mine = String(x.author_email || "").toLowerCase() === String(S.me.email || "").toLowerCase(), what = x.post_id ? "comment" : x.kind === "announcement" ? "announcement" : "post";
  const save = async (patch, msg) => { const { error } = await sb.from("lms_feed").update(patch).eq("id", x.id); if (error) return toast(errText(error)); await fdLoad(r, true); again(); toast(msg); };
  if (x.removed_at) return [{ label: "Restore", run: () => save({ removed_at: null }, "Restored.") }];
  const items = [];
  if (x.kind === "announcement") items.push({ label: x.pinned ? "Unpin" : "Pin to the top", run: () => save({ pinned: !x.pinned }, x.pinned ? "Unpinned." : "Pinned to the top.") });
  if (mine) items.push({ label: "Edit", run: () => x.post_id ? fdEditComment(r, x, again) : fdPostDrawer(r, x.kind, x, again) });
  if (items.length) items.push("-");
  items.push({ label: mine ? `Delete ${what}` : `Remove ${what} (moderate)`, danger: true, run: async () => {
    if (!(await askConfirm({ title: mine ? `Delete this ${what}?` : `Remove ${x.author_name || "this person"}'s ${what}?`, text: `It shows as "${what} removed"${x.post_id ? "" : " and takes no new comments"}. Replies stay. Staff can restore it from its ⋯ menu.`, ok: mine ? "Delete" : "Remove", danger: true }))) return;
    save({ removed_at: new Date().toISOString() }, "Removed."); } });
  return items;
}
async function fdEditComment(r, x, again) {
  const v = await askText({ title: "Edit comment", label: "Comment", value: x.body, rows: 4, ok: "Save", required: !(x.media || (x.files || []).length), need: "Write something." });
  if (v == null || v === x.body) return;
  const { error } = await sb.from("lms_feed").update({ body: v }).eq("id", x.id); if (error) return toast(errText(error));
  await fdLoad(r, true); again(); toast("Saved.");
}
function fdPostDrawer(r, kind, x, again) {
  const ann = kind === "announcement", what = ann ? "announcement" : "post";
  const st = { links: x ? [...(x.links || [])] : [], keep: x ? [...(x.files || [])] : [], add: [] };
  $("layer").innerHTML = `<div class="scrim" data-close="1"></div>
  <div class="drawer" role="dialog" aria-modal="true" aria-labelledby="dh-title">
    <div class="dh"><div><h2 id="dh-title">${x ? `Edit ${what}` : ann ? "New announcement" : "Create post"}</h2><p>${esc(r.name)} · everyone in this classroom</p></div><button class="x" type="button" data-close="1" aria-label="Close">×</button></div>
    <form class="db" autocomplete="off"><section><div class="fg">
      <div class="f w"><label for="fd-msg">Message</label>
        <div class="fd-fmt" role="group" aria-label="Text formatting">${[["bold", "<b>B</b>", "Bold"], ["italic", "<i>I</i>", "Italic"], ["underline", "<u>U</u>", "Underline"], ["list", "•", "Bullet list"], ["clear", "T̸", "Clear formatting"]]
          .map(([k, h, l]) => `<button type="button" data-fdfmt="${k}" title="${l}" aria-label="${l}">${h}</button>`).join("")}</div>
        <textarea id="fd-msg" rows="7" placeholder="Write your ${what}…">${esc(x ? x.body : "")}</textarea></div>
      <div class="f w"><span class="lbl">Attach</span><div class="fd-attach">
        <button type="button" class="ghost" data-fdsrc="Google Drive">${icon("folder")} Google Drive</button>
        <button type="button" class="ghost" data-fdsrc="YouTube">${icon("play")} YouTube</button>
        <button type="button" class="ghost" data-fdsrc="Web">${icon("link")} Link</button>
        <button type="button" class="ghost" id="fd-upb">${icon("upload")} Upload file</button><input type="file" id="fd-up" multiple hidden></div></div>
      <div class="f w" id="fd-urlf" hidden><label for="fd-url" id="fd-urll">Link</label><div class="fd-urlrow"><input id="fd-url" type="url" placeholder="https://"><button type="button" class="ghost" id="fd-urladd">Add</button></div></div>
      <ul class="fd-att w" id="fd-att"></ul>
      ${ann && !x ? `<label class="fd-chk w"><input type="checkbox" id="fd-pin"> Pin to the top of the feed</label>` : ""}
      <details class="fd-pvw w"><summary>Preview</summary><div id="fd-pv" class="fd-body"></div></details>
    </div></section></form>
    <div class="df"><button class="primary" type="button" id="fd-save">${x ? "Save" : ann ? "Post announcement" : "Post"}</button><button class="ghost" type="button" data-close="1">Cancel</button><span class="err" id="save-err" hidden></span></div></div>`;
  const msg = $("fd-msg"), names = fdNames(r), pv = () => { $("fd-pv").innerHTML = fdFormat(msg.value, names) || `<p class="small-note">Nothing to preview yet.</p>`; };
  const att = () => { $("fd-att").innerHTML = [...st.links.map((u, i) => `<li>${icon("link")}<span>${esc(fdLinkLabel(u))} · ${esc(u)}</span><button type="button" class="lnk" data-fdx="l${i}">Remove</button></li>`),
      ...st.keep.map((f, i) => `<li>${icon("file")}<span>${esc(f.name)} <small>${fdSize(f.size)}</small></span><button type="button" class="lnk" data-fdx="k${i}">Remove</button></li>`),
      ...st.add.map((f, i) => `<li>${icon("upload")}<span>${esc(f.name)} <small>${fdSize(f.size)} · uploads when you post</small></span><button type="button" class="lnk" data-fdx="a${i}">Remove</button></li>`)].join("");
    $("fd-att").querySelectorAll("[data-fdx]").forEach(b => b.onclick = () => { const w = b.dataset.fdx[0], i = +b.dataset.fdx.slice(1); (w === "l" ? st.links : w === "k" ? st.keep : st.add).splice(i, 1); att(); }); };
  const addUrl = () => { const u = $("fd-url").value.trim(); if (!u) return true;
    if (!/^https?:\/\/\S+$/i.test(u)) { const e = $("save-err"); e.hidden = false; e.textContent = "Links start with https://"; return false; }
    if (st.links.length >= 10) { const e = $("save-err"); e.hidden = false; e.textContent = "Up to 10 links."; return false; }
    st.links.push(u); $("fd-url").value = ""; $("fd-urlf").hidden = true; $("save-err").hidden = true; att(); return true; };
  msg.oninput = pv; pv(); att();
  document.querySelectorAll("[data-fdfmt]").forEach(b => { b.onmousedown = e => e.preventDefault(); b.onclick = () => {
    const k = b.dataset.fdfmt, s = msg.selectionStart, en = msg.selectionEnd, mk = { bold: "**", italic: "*", underline: "__" }[k];
    if (k === "clear") { const all = s === en, part = all ? msg.value : msg.value.slice(s, en), v = part.replace(/\*\*([^*]+)\*\*/g, "$1").replace(/__([^_]+)__/g, "$1").replace(/\*([^*]+)\*/g, "$1").replace(/^- /gm, ""); msg.setRangeText(v, all ? 0 : s, all ? msg.value.length : en, "select"); }
    else if (k === "list") msg.setRangeText((msg.value.slice(s, en) || "List item").split("\n").map(l => "- " + l).join("\n"), s, en, "select");
    else msg.setRangeText(`${mk}${msg.value.slice(s, en) || "text"}${mk}`, s, en, "select");
    msg.focus(); pv(); }; });
  document.querySelectorAll("[data-fdsrc]").forEach(b => b.onclick = () => { const s = b.dataset.fdsrc; $("fd-urlf").hidden = false; $("fd-urll").textContent = s === "Web" ? "Link" : `${s} link`;
    $("fd-url").placeholder = s === "Google Drive" ? "https://drive.google.com/…" : s === "YouTube" ? "https://www.youtube.com/…" : "https://"; $("fd-url").focus(); });
  $("fd-urladd").onclick = addUrl;
  $("fd-url").onkeydown = e => { if (e.key === "Enter") { e.preventDefault(); addUrl(); } };
  $("fd-upb").onclick = () => $("fd-up").click();
  $("fd-up").onchange = () => { const fs = [...$("fd-up").files]; $("fd-up").value = ""; const e = $("save-err");
    if (fs.some(f => f.size > 26214400)) { e.hidden = false; e.textContent = "Files can be up to 25 MB. Share bigger ones from Google Drive as a link."; return; }
    if (st.keep.length + st.add.length + fs.length > 10) { e.hidden = false; e.textContent = "Up to 10 files."; return; }
    e.hidden = true; st.add.push(...fs); att(); };
  $("fd-save").onclick = async () => {
    const b = $("fd-save"), fail = m => { const e = $("save-err"); e.hidden = false; e.textContent = m; b.disabled = false; b.textContent = x ? "Save" : ann ? "Post announcement" : "Post"; };
    if (!addUrl()) return;
    const body = msg.value.trim();
    if (!body && !st.links.length && !st.keep.length && !st.add.length) return fail("Write a message or attach something.");
    b.disabled = true; b.textContent = "Saving…";
    let up = [];
    try {
      up = await fdUpload(r, st.add);
      const row = { body, links: st.links, files: [...st.keep, ...up] };
      const { error } = x ? await sb.from("lms_feed").update(row).eq("id", x.id) : await sb.from("lms_feed").insert({ ...row, classroom_id: r.id, kind, pinned: !!($("fd-pin") && $("fd-pin").checked) });
      if (error) throw error;
      if (x) { const old = (x.files || []).filter(f => !st.keep.some(k => k.path === f.path)).map(f => f.path); if (old.length) await sb.storage.from("materials").remove(old); }
      closeDrawer(); await fdLoad(r, true); again(); toast(x ? "Saved." : ann ? "Announcement posted." : "Posted.");
    } catch (e) { if (up.length) await sb.storage.from("materials").remove(up.map(f => f.path)); fail(errText(e)); }
  };
  setTimeout(() => msg.focus(), 50);
}

/* ---------------- LMS v2 · Part 4: Clinical groups and facilities ----------------
   The classroom's Attendance tab: Theory (the existing attendance page), Clinicals and Make-up. A classroom has clinical
   groups; each group has a facility, an instructor and a shift. Students are assigned to a group from a date (a transfer
   adds a new assignment, so history stays). Each date's attendance keeps that day's facility and instructor.
   Admins manage facilities, groups, facility changes and assignments; Attendance & exams edit records dates and attendance. */
const CG = { room: null, fac: [], groups: [], moves: [], assign: [], sess: [], att: [], sheets: [], sheetDay: null, missing: false, gid: null, sub: "clin" };
const CG_NEED = 100;   // clinical hours a student needs
const CG_ST = { present: ["✓", "Present"], partial: ["½", "Partial"], absent: ["A", "Absent"], excused: ["E", "Excused"], pending: ["P", "Pending"] };

async function cgLoad(r, force) {
  if (CG.room === r.id && !force) return;
  const [f, g, a] = await Promise.all([
    sb.from("lms_facilities").select("*").order("name"),
    sb.from("lms_clinical_groups").select("*").eq("classroom_id", r.id).order("sort").order("id"),
    sb.from("lms_clinical_assign").select("*").eq("classroom_id", r.id).order("effective")]);
  CG.missing = !!(f.error || g.error || a.error);
  CG.fac = f.data || []; CG.groups = g.data || []; CG.assign = a.data || [];
  const ids = CG.groups.map(x => x.id);
  if (ids.length) {
    const [m, s] = await Promise.all([
      sb.from("lms_clinical_moves").select("*").in("group_id", ids).order("effective"),
      sb.from("lms_clinical_sessions").select("*").in("group_id", ids).order("day").order("shift_start")]);
    CG.moves = m.data || []; CG.sess = s.data || [];
    const sids = CG.sess.map(x => x.id);
    CG.att = []; CG.sheets = [];
    for (let i = 0; i < sids.length; i += 200) {
      const [a, h] = await Promise.all([sb.from("lms_clinical_att").select("*").in("session_id", sids.slice(i, i + 200)),
        sb.from("lms_clinical_sheets").select("*").in("session_id", sids.slice(i, i + 200)).order("uploaded_at")]);
      CG.att.push(...(a.data || [])); CG.sheets.push(...(h.data || []));
    }
  } else { CG.moves = []; CG.sess = []; CG.att = []; CG.sheets = []; }
  CG.room = r.id;
  if (!CG.groups.some(x => x.id === CG.gid)) CG.gid = CG.groups.length ? CG.groups[0].id : null;
}
const cgFac = id => CG.fac.find(f => f.id === id) || null;
const cgT = t => { if (!t) return ""; const [H, M] = t.split(":").map(Number); return `${H % 12 || 12}:${String(M).padStart(2, "0")} ${H < 12 ? "AM" : "PM"}`; };
const cgShift = x => `${cgT(x.shift_start)} – ${cgT(x.shift_end)}`;
const cgHrs = n => { const v = Math.round(num(n) * 100) / 100; return String(v); };
const cgGroupName = g => { const i = CG.groups.indexOf(g), f = cgFac(cgFacIdAt(g, ISO_TODAY)); return `Group ${i + 1} · ${f ? f.name : "Facility"}`; };
function cgFacIdAt(g, day) { let id = g.facility_id; CG.moves.filter(m => m.group_id === g.id && m.effective <= day).forEach(m => { id = m.facility_id; }); return id; }
function cgGroupAt(sid, day) { let gid = null; CG.assign.filter(a => a.student_id === sid && a.effective <= day).forEach(a => { gid = a.group_id; }); return gid; }
const cgRec = (sid, sess) => CG.att.find(a => a.session_id === sess.id && a.student_id === sid) || null;
// Is this student due at this date? Group dates: in the group that day and not moved elsewhere. Individual dates: theirs only.
const cgDue = (sid, sess) => sess.student_id ? sess.student_id === sid
  : cgGroupAt(sid, sess.day) === sess.group_id && !CG.sess.some(o => o.replaces === sess.id && o.student_id === sid);
function cgStatus(sid, sess) {
  if (!cgDue(sid, sess)) return "none";
  const a = cgRec(sid, sess); if (a) return a.status;
  return sess.day < ISO_TODAY ? "pending" : sess.day === ISO_TODAY ? "today" : "future";
}
const cgEarned = sid => CG.att.filter(a => a.student_id === sid).reduce((t, a) => t + num(a.credited_hours), 0);
const cgPerson = s => `${s.last_name}, ${s.first_name}`;

async function cgRender(t, r) {
  if (CG.room !== r.id) t.innerHTML = `<p class="small-note">Loading…</p>`;
  await cgLoad(r);
  if (S.page !== "classroom" || LC.tab !== "attendance" || LC.room !== r.id) return;
  const admin = isAdmin(), edit = can("training", 2), roster = lcRoster(r);
  const sub = `<div class="seg-mini cg-sub" role="group" aria-label="Attendance type">${[["theory", "Theory"], ["clin", "Clinicals"], ["makeup", "Make-up"]]
    .map(([k, l]) => `<button type="button" data-cgsub="${k}" aria-pressed="${CG.sub === k}">${l}</button>`).join("")}</div>`;
  const wire = () => t.querySelectorAll("[data-cgsub]").forEach(b => b.onclick = () => { CG.sub = b.dataset.cgsub; cgRender(t, r); });
  if (CG.missing) { t.innerHTML = `${sub}<p class="warn-note">Run the clinical groups SQL (migration 55) in Supabase to turn this on.</p>`; return wire(); }
  if (CG.sub === "theory") {
    t.innerHTML = `${sub}<div class="lc-empty"><b>Theory attendance</b><p>Theory attendance for ${esc(fmtDate(r.start_date))} · ${esc(LC_TRACK[r.track])} is on the Attendance page (Zoom sync, check-ins and verification).</p>
      ${pageAllowed("attendance") ? `<button type="button" class="ghost" id="cg-theory">Open theory attendance</button>` : ""}</div>`;
    wire(); if ($("cg-theory")) $("cg-theory").onclick = () => lcUseRoom(r, "attendance"); return;
  }
  const g = CG.groups.find(x => x.id === CG.gid) || null;
  const bar = `<div class="cg-bar">${sub}
    ${CG.groups.length ? `<div class="f cg-pick"><label for="cg-g">Clinical group</label><select id="cg-g">${CG.groups.map(x => `<option value="${x.id}"${x.id === CG.gid ? " selected" : ""}>${esc(cgGroupName(x))}${x.instructor ? " · " + esc(x.instructor) : ""}</option>`).join("")}</select></div>` : ""}
    <span class="cg-sp"></span>
    ${admin ? `<button type="button" class="ghost" id="cg-fac">Facilities</button><button type="button" class="primary" id="cg-add">+ Add clinical group</button>` : ""}</div>`;
  if (!g) {
    t.innerHTML = `${bar}<div class="lc-empty"><b>No clinical groups yet</b><p>${admin ? "Add a group for each facility and instructor, then assign students to it." : "An admin sets up the clinical groups for this classroom."}</p></div>`;
    wire(); if (admin) { $("cg-fac").onclick = () => cgFacilities(r, t); $("cg-add").onclick = () => cgGroupDrawer(r, t, null); }
    return;
  }
  const mk = CG.sub === "makeup";
  const cols = CG.sess.filter(x => x.group_id === g.id && x.makeup === mk);
  const ids = new Set(CG.assign.filter(a => a.group_id === g.id).map(a => a.student_id));
  CG.sess.filter(x => x.group_id === g.id && x.student_id).forEach(x => ids.add(x.student_id));
  const people = S.students.filter(s => ids.has(s.id)).sort((a, b) => a.last_name.localeCompare(b.last_name) || a.first_name.localeCompare(b.first_name));
  const fNow = cgFac(cgFacIdAt(g, ISO_TODAY)), next = CG.moves.filter(m => m.group_id === g.id && m.effective > ISO_TODAY);
  const now = people.filter(s => cgGroupAt(s.id, ISO_TODAY > r.start_date ? ISO_TODAY : r.start_date) === g.id).length;
  const pend = people.reduce((n, s) => n + cols.filter(c => cgStatus(s.id, c) === "pending").length, 0);
  const unassigned = roster.filter(s => !CG.assign.some(a => a.student_id === s.id)).length;
  const md = d => { const x = new Date(d + "T00:00:00"); return `${x.toLocaleDateString("en-US", { weekday: "short" })}<br>${x.getMonth() + 1}/${x.getDate()}`; };
  const colName = c => { const who = c.student_id ? S.students.find(s => s.id === c.student_id) : null; return who ? `${who.first_name} only` : ""; };
  const cell = (s, c) => {
    const st = cgStatus(s.id, c), a = cgRec(s.id, c);
    if (st === "none") return `<td class="cg-c none" title="Not scheduled with this group on this date">—</td>`;
    const [sym, lab] = CG_ST[st] || [st === "today" ? "•" : "", st === "today" ? "Today" : "Upcoming"];
    const tip = [fmtDate(c.day), lab, a ? `${cgHrs(a.credited_hours)} h` : "", a && a.note ? a.note : ""].filter(Boolean).join(" · ");
    return `<td class="cg-c ${st}${a && a.note ? " noted" : ""}" title="${esc(tip)}"${edit ? ` data-cgc="${esc(s.id)}|${c.id}" tabindex="0" role="button" aria-label="${esc(s.first_name + " " + s.last_name + ": " + tip)}"` : ""}>${sym}</td>`;
  };
  t.innerHTML = `${bar}
    <section class="cg-head">
      <div class="cg-hd"><div><h3>${esc(fNow ? fNow.name : "Facility")}</h3>
        <p class="cg-addr">${esc(fNow ? fNow.address : "")}${fNow && fNow.phone ? ` · ${esc(fNow.phone)}` : ""}</p>
        <p class="cg-meta">${esc(g.instructor || "Instructor to be added")} · ${esc(cgShift(g))} · ${cgHrs(g.hours)} h per shift${g.phone ? ` · ${esc(g.phone)}` : ""}</p>
        ${next.map(m => `<p class="cg-next">${icon("calendar")} Moves to <b>${esc((cgFac(m.facility_id) || {}).name || "another facility")}</b> from ${esc(fmtDate(m.effective))}</p>`).join("")}</div>
        ${edit ? lcDots('id="cg-more"', "Clinical group actions") : ""}</div>
      <div class="cg-chips"><span>${now} ${now === 1 ? "student" : "students"}</span><span>${cols.length} ${mk ? "make-up" : "clinical"} ${cols.length === 1 ? "date" : "dates"}</span>${pend ? `<span class="warn">${pend} pending</span>` : ""}${admin && unassigned ? `<span class="warn">${unassigned} in this classroom not in a group yet</span>` : ""}</div>
    </section>
    ${!people.length ? `<div class="lc-empty"><b>No students in this group yet</b><p>${admin ? "Use ⋯ › Import from schedule sheet, or Assign or transfer students." : "An admin assigns students to clinical groups."}</p></div>`
    : !cols.length ? `<div class="lc-empty"><b>No ${mk ? "make-up" : "clinical"} dates yet</b><p>${edit ? `Use ⋯ › ${mk ? "Individual date adjustment to add a make-up date" : "Manage clinical dates"}.` : "Staff add the dates."}</p></div>`
    : `<div class="cg-wrap"><table class="cg-tbl"><thead><tr><th class="cg-n" scope="col">Student</th>
        ${cols.map(c => { const sh = CG.sheets.filter(x => x.session_id === c.id), ok = sh.length && sh.every(x => x.checked_at);
          return `<th scope="col" class="${c.day === ISO_TODAY ? "today" : ""}${c.student_id ? " solo" : ""}${sh.length ? " has-sheet" : ""}" title="${esc(fmtDate(c.day) + " · " + cgShift(c) + " · " + cgHrs(c.hours) + " h · " + (c.instructor || g.instructor || "") + (c.student_id ? " · " + colName(c) : "") + (sh.length ? ` · signed sheet on file${ok ? ", checked" : ""}` : "") + " · open the sign-in sheet")}"><button type="button" class="cg-dh" data-cgday="${c.id}">${md(c.day)}${c.student_id ? `<small>${esc(colName(c))}</small>` : ""}${sh.length ? `<i class="cg-sh${ok ? " ok" : ""}" aria-label="Signed sheet on file">${icon("file")}</i>` : ""}</button></th>`; }).join("")}
        <th scope="col" class="cg-h">Hours</th></tr></thead>
      <tbody>${people.map(s => { const h = cgEarned(s.id), gNow = cgGroupAt(s.id, ISO_TODAY > r.start_date ? ISO_TODAY : r.start_date), moved = gNow && gNow !== g.id ? CG.groups.find(x => x.id === gNow) : null;
        return `<tr><th scope="row" class="cg-n"><span>${esc(cgPerson(s))}</span>${moved ? `<small>Now in ${esc(cgGroupName(moved))}</small>` : s.student_code ? `<small>${esc(s.student_code)}</small>` : ""}</th>
        ${cols.map(c => cell(s, c)).join("")}<td class="cg-h${h >= CG_NEED ? " done" : ""}"><b>${cgHrs(h)}</b>/${CG_NEED}</td></tr>`; }).join("")}</tbody></table></div>
      <p class="cg-key">${Object.values(CG_ST).map(([s, l]) => `<span><b>${s}</b> ${l}</span>`).join("")}<span><b>—</b> Not scheduled</span> · Hours count every clinical date in this classroom.</p>`}`;
  wire();
  $("cg-g").onchange = e => { CG.gid = +e.target.value; cgRender(t, r); };
  if (admin) { $("cg-fac").onclick = () => cgFacilities(r, t); $("cg-add").onclick = () => cgGroupDrawer(r, t, null); }
  if (edit) $("cg-more").onclick = e => lcMenu(e.currentTarget, [
    { label: "Manage clinical dates", run: () => cgDatesDrawer(r, t, g) },
    { label: "Individual date adjustment", run: () => cgSoloDrawer(r, t, g) },
    admin && "-",
    admin && { label: "Import from schedule sheet", run: () => cgImportDrawer(r, t, g) },
    admin && { label: "Assign or transfer students", run: () => cgAssignDrawer(r, t, g) },
    admin && { label: "Schedule facility change", run: () => cgMoveDrawer(r, t, g) },
    admin && { label: "Edit group settings", run: () => cgGroupDrawer(r, t, g) },
    "-",
    { label: "Daily sign-in sheets", run: () => cgSheetsDrawer(r, t, g) },
    admin && !CG.sess.some(x => x.group_id === g.id) && !CG.assign.some(a => a.group_id === g.id) && "-",
    admin && !CG.sess.some(x => x.group_id === g.id) && !CG.assign.some(a => a.group_id === g.id) && { label: "Delete group", danger: true, run: async () => {
      if (!await askConfirm({ title: "Delete this clinical group?", text: `${cgGroupName(g)} has no dates or students, so nothing else changes.`, ok: "Delete", danger: true })) return;
      const { error } = await sb.from("lms_clinical_groups").delete().eq("id", g.id); if (error) return toast(errText(error));
      await cgLoad(r, true); cgRender(t, r); toast("Group deleted."); } }]);
  t.querySelectorAll("[data-cgday]").forEach(b => b.onclick = () => cgSheetsDrawer(r, t, g, +b.dataset.cgday));
  t.querySelectorAll("[data-cgc]").forEach(c => { const go = () => { const [sid, id] = c.dataset.cgc.split("|"); cgRecordDrawer(r, t, g, S.students.find(s => s.id === sid), CG.sess.find(x => x.id === +id)); };
    c.onclick = go; c.onkeydown = e => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); go(); } }; });
}

/* drawer shell shared by the clinical drawers */
function cgDrawer(title, sub, body, okLabel) {
  $("layer").innerHTML = `<div class="scrim" data-close="1"></div>
  <div class="drawer" role="dialog" aria-modal="true" aria-labelledby="dh-title">
    <div class="dh"><div><h2 id="dh-title">${esc(title)}</h2>${sub ? `<p>${esc(sub)}</p>` : ""}</div><button class="x" type="button" data-close="1" aria-label="Close">×</button></div>
    <form class="db" autocomplete="off" onsubmit="return false">${body}</form>
    <div class="df">${okLabel ? `<button class="primary" type="button" id="cg-ok">${esc(okLabel)}</button>` : ""}<button class="ghost" type="button" data-close="1">${okLabel ? "Cancel" : "Close"}</button><span class="err" id="save-err" hidden></span></div></div>`;
  const fail = (m, b, l) => { const e = $("save-err"); e.hidden = !m; e.textContent = m || ""; if (b) { b.disabled = false; b.textContent = l; } };
  return fail;
}
const cgShiftMins = (a, b) => { const [h1, m1] = a.split(":").map(Number), [h2, m2] = b.split(":").map(Number); return h2 * 60 + m2 - h1 * 60 - m1; };
const cgCheckShift = (a, b, h) => !a || !b ? "Enter the shift's start and end." : cgShiftMins(a, b) <= 0 ? "The shift ends after it starts." : !(h > 0) ? "Hours must be more than 0." : h * 60 > cgShiftMins(a, b) ? "Hours can't be more than the shift's length." : "";

/* facility directory */
function cgFacilities(r, t, editId) {
  const x = editId === "new" ? { name: "", address: "", phone: "", active: true } : editId ? cgFac(editId) : null;
  const list = CG.fac.map(f => `<li class="cg-fl${f.active ? "" : " off"}"><div><b>${esc(f.name)}</b>${f.active ? "" : ` <span class="pill off">Inactive</span>`}<small>${esc(f.address)}${f.phone ? ` · ${esc(f.phone)}` : ""}</small></div><button type="button" class="lnk" data-cgfe="${f.id}">Edit</button></li>`).join("");
  const form = x ? `<section><h3>${editId === "new" ? "Add facility" : "Edit facility"}</h3><div class="fg">
      ${field("cf-name", "Facility name", x.name, "text", "w")}${field("cf-addr", "Full address", x.address, "text", "w")}${field("cf-phone", "Scheduling phone", x.phone || "", "tel")}
      ${editId !== "new" ? `<label class="fd-chk"><input type="checkbox" id="cf-act"${x.active ? " checked" : ""}> Active (shown when adding groups)</label>` : ""}</div></section>` : "";
  const fail = cgDrawer("Clinical facilities", "The directory every classroom uses", `${form}<section><h3>Directory <small>${CG.fac.length}</small></h3>${x ? "" : `<button type="button" class="ghost" id="cf-new">+ Add facility</button>`}<ul class="cg-flist">${list || `<li class="small-note">No facilities yet.</li>`}</ul></section>`, x ? "Save facility" : "");
  document.querySelectorAll("[data-cgfe]").forEach(b => b.onclick = () => cgFacilities(r, t, +b.dataset.cgfe));
  if ($("cf-new")) $("cf-new").onclick = () => cgFacilities(r, t, "new");
  if (x) $("cg-ok").onclick = async () => {
    const b = $("cg-ok"), row = { name: $("cf-name").value.trim(), address: $("cf-addr").value.trim(), phone: $("cf-phone").value.trim() || null };
    if (!row.name || !row.address) return fail("Enter the facility name and full address.");
    if ($("cf-act")) row.active = $("cf-act").checked;
    b.disabled = true; b.textContent = "Saving…";
    const { error } = editId === "new" ? await sb.from("lms_facilities").insert(row) : await sb.from("lms_facilities").update(row).eq("id", x.id);
    if (error) return fail(/duplicate/i.test(error.message) ? "That facility is already in the directory." : errText(error), b, "Save facility");
    await cgLoad(r, true); cgRender(t, r); cgFacilities(r, t); toast("Facility saved.");
  };
  setTimeout(() => { const f = $("cf-name"); if (f) f.focus(); }, 50);
}

/* add or edit a group */
function cgGroupDrawer(r, t, g) {
  const has = g && CG.sess.some(x => x.group_id === g.id);
  const facs = CG.fac.filter(f => f.active || (g && f.id === g.facility_id));
  if (!facs.length) { toast("Add a facility first."); return cgFacilities(r, t, "new"); }
  const x = g || { facility_id: facs[0].id, instructor: "", shift_start: "07:00", shift_end: "15:30", hours: 8, phone: "" };
  const fail = cgDrawer(g ? "Edit group settings" : "Add clinical group", r.name, `<section><div class="fg">
      ${sel("cg-f", "Facility", x.facility_id, facs.map(f => [f.id, f.name]), "w")}
      ${has ? `<p class="small-note w">This group has dates, so its facility is set. Use ⋯ › Schedule facility change instead.</p>` : ""}
      ${field("cg-i", "Clinical instructor", x.instructor, "text", "w")}
      ${field("cg-s", "Shift starts", (x.shift_start || "").slice(0, 5), "time")}${field("cg-e", "Shift ends", (x.shift_end || "").slice(0, 5), "time")}
      ${field("cg-h", "Hours per shift", cgHrs(x.hours), "number")}${field("cg-p", "Instructor phone", x.phone || "", "tel")}
      <p class="small-note w">Hours per shift are what a full day counts toward the ${CG_NEED} clinical hours (usually the shift minus the meal break).</p></div></section>`, g ? "Save" : "Add group");
  if (has) $("cg-f").disabled = true;
  $("cg-h").step = "0.25"; $("cg-h").min = "0.25";
  $("cg-ok").onclick = async () => {
    const b = $("cg-ok"), lbl = b.textContent, row = { instructor: $("cg-i").value.trim(), shift_start: $("cg-s").value, shift_end: $("cg-e").value, hours: num($("cg-h").value), phone: $("cg-p").value.trim() || null };
    const bad = cgCheckShift(row.shift_start, row.shift_end, row.hours); if (bad) return fail(bad);
    if (!has) row.facility_id = +$("cg-f").value;
    b.disabled = true; b.textContent = "Saving…";
    const res = g ? await sb.from("lms_clinical_groups").update(row).eq("id", g.id).select().single()
      : await sb.from("lms_clinical_groups").insert({ ...row, classroom_id: r.id, sort: CG.groups.length + 1 }).select().single();
    if (res.error) return fail(errText(res.error), b, lbl);
    CG.gid = res.data.id; closeDrawer(); await cgLoad(r, true); cgRender(t, r); toast(g ? "Group saved." : "Group added.");
  };
}

/* the group's clinical dates */
function cgDatesDrawer(r, t, g) {
  const rows = CG.sess.filter(x => x.group_id === g.id && !x.student_id);
  const used = x => CG.att.some(a => a.session_id === x.id) || CG.sess.some(o => o.replaces === x.id) || CG.sheets.some(h => h.session_id === x.id);
  const fail = cgDrawer("Manage clinical dates", cgGroupName(g), `<section><h3>Add a date</h3><div class="fg">
      ${field("cd-d", "Date", "", "date")}${field("cd-h", "Hours", cgHrs(g.hours), "number")}
      ${field("cd-s", "Shift starts", g.shift_start.slice(0, 5), "time")}${field("cd-e", "Shift ends", g.shift_end.slice(0, 5), "time")}
      ${field("cd-i", "Instructor (if not the group's)", "", "text", "w")}
      <label class="fd-chk w"><input type="checkbox" id="cd-mk"> Make-up date for the whole group</label>
      <div class="w"><button type="button" class="ghost" id="cd-add">Add date</button> <button type="button" class="ghost" id="cd-sched">Add the Program Schedule's clinical days</button></div></div></section>
    <section><h3>Dates <small>${rows.length}</small></h3><ul class="cg-dl">${rows.map(x => `<li><span><b>${esc(fmtDate(x.day))}</b> ${esc(cgShift(x))} · ${cgHrs(x.hours)} h${x.instructor ? ` · ${esc(x.instructor)}` : ""}${x.makeup ? ` <span class="pill">Make-up</span>` : ""}</span>
      ${used(x) ? `<small>${CG.att.some(a => a.session_id === x.id) ? "Has attendance" : "Has a signed sheet"}</small>` : `<button type="button" class="lnk" data-cdx="${x.id}">Remove</button>`}</li>`).join("") || `<li class="small-note">No dates yet.</li>`}</ul></section>`, "");
  $("cd-h").step = "0.25";
  const again = async m => { await cgLoad(r, true); cgRender(t, r); cgDatesDrawer(r, t, CG.groups.find(x => x.id === g.id)); if (m) toast(m); };
  $("cd-add").onclick = async () => {
    const row = { group_id: g.id, day: $("cd-d").value, shift_start: $("cd-s").value, shift_end: $("cd-e").value, hours: num($("cd-h").value), makeup: $("cd-mk").checked, instructor: $("cd-i").value.trim() || null };
    if (!row.day) return fail("Pick a date.");
    const bad = cgCheckShift(row.shift_start, row.shift_end, row.hours); if (bad) return fail(bad);
    const { error } = await sb.from("lms_clinical_sessions").insert(row);
    if (error) return fail(/duplicate/i.test(error.message) ? "That date and start time is already on the list." : errText(error));
    again("Date added.");
  };
  $("cd-sched").onclick = async () => {
    const b = $("cd-sched"); b.disabled = true;
    const { data, error } = await sb.from("class_days").select("day, kind").eq("cohort_id", r.cohort_id).eq("track", r.track).in("kind", ["clin", "cmk"]).order("day");
    b.disabled = false; if (error) return fail(errText(error));
    const have = new Set(rows.map(x => x.day + "|" + x.shift_start.slice(0, 5)));
    const add = (data || []).filter(d => !have.has(d.day + "|" + g.shift_start.slice(0, 5)))
      .map(d => ({ group_id: g.id, day: d.day, shift_start: g.shift_start, shift_end: g.shift_end, hours: g.hours, makeup: d.kind === "cmk" }));
    if (!add.length) return fail((data || []).length ? "All of the Program Schedule's clinical days are already here." : "The Program Schedule has no clinical days for this start date and schedule yet.");
    if (!await askConfirm({ title: `Add ${add.length} clinical ${add.length === 1 ? "date" : "dates"}?`, text: `From the Program Schedule for ${fmtDate(r.start_date)} · ${LC_TRACK[r.track]}, ${cgShift(g)}, ${cgHrs(g.hours)} h each.`, ok: "Add dates" })) return;
    const { error: e2 } = await sb.from("lms_clinical_sessions").insert(add);
    if (e2) return fail(errText(e2));
    again(`${add.length} ${add.length === 1 ? "date" : "dates"} added.`);
  };
  document.querySelectorAll("[data-cdx]").forEach(b => b.onclick = async () => {
    const { error } = await sb.from("lms_clinical_sessions").delete().eq("id", +b.dataset.cdx);
    if (error) return fail(errText(error)); again("Date removed.");
  });
}

/* one student's moved date or make-up date */
function cgSoloDrawer(r, t, g) {
  const ppl = S.students.filter(s => CG.assign.some(a => a.group_id === g.id && a.student_id === s.id)).sort((a, b) => cgPerson(a).localeCompare(cgPerson(b)));
  if (!ppl.length) return toast("Assign students to this group first.");
  const groupDates = CG.sess.filter(x => x.group_id === g.id && !x.student_id);
  const mine = CG.sess.filter(x => x.group_id === g.id && x.student_id);
  const fail = cgDrawer("Individual date adjustment", cgGroupName(g), `<section><div class="fg">
      ${sel("cs-st", "Student", ppl[0].id, ppl.map(s => [s.id, cgPerson(s)]), "w")}
      ${sel("cs-rep", "This replaces", "", [["", "Nothing (an extra make-up date)"], ...groupDates.map(x => [x.id, `${fmtDate(x.day)} · ${cgShift(x)}`])], "w")}
      ${field("cs-d", "New date", "", "date")}${field("cs-h", "Hours", cgHrs(g.hours), "number")}
      ${field("cs-s", "Shift starts", g.shift_start.slice(0, 5), "time")}${field("cs-e", "Shift ends", g.shift_end.slice(0, 5), "time")}
      <label class="fd-chk w"><input type="checkbox" id="cs-mk" checked> Show under Make-up</label>
      <p class="small-note w">A replaced date shows "—" for this student; the new date counts instead.</p></div></section>
    <section><h3>Individual dates <small>${mine.length}</small></h3><ul class="cg-dl">${mine.map(x => { const s = S.students.find(y => y.id === x.student_id), o = CG.sess.find(y => y.id === x.replaces), used = CG.att.some(a => a.session_id === x.id);
      return `<li><span><b>${esc(s ? cgPerson(s) : "Student")}</b> ${esc(fmtDate(x.day))} · ${esc(cgShift(x))}${o ? ` · replaces ${esc(fmtDate(o.day))}` : " · extra"}</span>${used ? `<small>Has attendance</small>` : `<button type="button" class="lnk" data-csx="${x.id}">Remove</button>`}</li>`; }).join("") || `<li class="small-note">None yet.</li>`}</ul></section>`, "Add date");
  $("cs-h").step = "0.25";
  $("cs-rep").onchange = () => { $("cs-mk").checked = !$("cs-rep").value; };
  const again = async m => { await cgLoad(r, true); cgRender(t, r); cgSoloDrawer(r, t, CG.groups.find(x => x.id === g.id)); if (m) toast(m); };
  $("cg-ok").onclick = async () => {
    const b = $("cg-ok"), row = { group_id: g.id, student_id: $("cs-st").value, replaces: +$("cs-rep").value || null, day: $("cs-d").value, shift_start: $("cs-s").value, shift_end: $("cs-e").value, hours: num($("cs-h").value), makeup: $("cs-mk").checked };
    if (!row.day) return fail("Pick the new date.");
    const bad = cgCheckShift(row.shift_start, row.shift_end, row.hours); if (bad) return fail(bad);
    b.disabled = true; b.textContent = "Saving…";
    const { error } = await sb.from("lms_clinical_sessions").insert(row);
    if (error) return fail(errText(error), b, "Add date");
    again("Date added.");
  };
  document.querySelectorAll("[data-csx]").forEach(b => b.onclick = async () => {
    const { error } = await sb.from("lms_clinical_sessions").delete().eq("id", +b.dataset.csx);
    if (error) return fail(errText(error)); again("Date removed.");
  });
}

/* assign or transfer students into this group from a date */
function cgAssignDrawer(r, t, g) {
  const roster = lcRoster(r).sort((a, b) => cgPerson(a).localeCompare(cgPerson(b)));
  const first = !CG.assign.length, def = first || ISO_TODAY < r.start_date ? r.start_date : ISO_TODAY;
  const cur = s => { const id = cgGroupAt(s.id, "9999-12-31"); return id ? CG.groups.find(x => x.id === id) : null; };
  const hist = CG.assign.filter(a => a.group_id === g.id).slice().reverse();
  const fail = cgDrawer("Assign or transfer students", `Into ${cgGroupName(g)}`, `<section><div class="fg">
      ${field("ca-d", "Effective from", def, "date")}
      <p class="small-note w">Dates before this stay with the student's earlier group. Attendance already recorded on or after it blocks a transfer.</p></div>
      <div class="cg-ck"><label class="fd-chk"><input type="checkbox" id="ca-all"> Select everyone not in a group yet</label>
      ${roster.map(s => { const c = cur(s); return `<label class="fd-chk${c && c.id === g.id ? " off" : ""}"><input type="checkbox" data-cas="${esc(s.id)}"${c && c.id === g.id ? " disabled" : ""}> ${esc(cgPerson(s))} <small>${c ? (c.id === g.id ? "already here" : esc(cgGroupName(c))) : "not in a group"}</small></label>`; }).join("") || `<p class="small-note">No students in this classroom yet.</p>`}</div></section>
    <section><h3>Assignment history <small>${hist.length}</small></h3><ul class="cg-dl">${hist.map(a => { const s = S.students.find(y => y.id === a.student_id);
      return `<li><span><b>${esc(s ? cgPerson(s) : "Student")}</b> from ${esc(fmtDate(a.effective))}</span><button type="button" class="lnk" data-cax="${a.id}">Remove</button></li>`; }).join("") || `<li class="small-note">None yet.</li>`}</ul></section>`, "Assign");
  $("ca-all").onchange = e => document.querySelectorAll("[data-cas]").forEach(c => { if (!c.disabled && !cur(S.students.find(s => s.id === c.dataset.cas))) c.checked = e.target.checked; });
  const again = async m => { await cgLoad(r, true); cgRender(t, r); cgAssignDrawer(r, t, CG.groups.find(x => x.id === g.id)); if (m) toast(m); };
  $("cg-ok").onclick = async () => {
    const b = $("cg-ok"), day = $("ca-d").value, ids = [...document.querySelectorAll("[data-cas]:checked")].map(c => c.dataset.cas);
    if (!day) return fail("Pick the effective date."); if (!ids.length) return fail("Tick at least one student.");
    b.disabled = true; b.textContent = "Saving…";
    const { error } = await sb.from("lms_clinical_assign").insert(ids.map(id => ({ classroom_id: r.id, student_id: id, group_id: g.id, effective: day })));
    if (error) return fail(/duplicate/i.test(error.message) ? "A student already has an assignment starting that day. Remove it first or pick another date." : errText(error), b, "Assign");
    again(`${ids.length} ${ids.length === 1 ? "student" : "students"} assigned.`);
  };
  document.querySelectorAll("[data-cax]").forEach(b => b.onclick = async () => {
    if (!await askConfirm({ title: "Remove this assignment?", text: "The student goes back to their earlier group from that date (or to no group).", ok: "Remove", danger: true })) return;
    const { error } = await sb.from("lms_clinical_assign").delete().eq("id", +b.dataset.cax);
    if (error) return toast(errText(error)); again("Assignment removed.");
  });
}

/* move the group to another facility from a date */
function cgMoveDrawer(r, t, g) {
  const facs = CG.fac.filter(f => f.active), list = CG.moves.filter(m => m.group_id === g.id);
  const fail = cgDrawer("Schedule facility change", cgGroupName(g), `<section><div class="fg">
      ${sel("cm-f", "New facility", "", facs.map(f => [f.id, f.name]), "w")}${field("cm-d", "Effective from", ISO_TODAY, "date")}
      <p class="small-note w">Dates before this keep the current facility. Recorded attendance always keeps the facility of its day.</p></div></section>
    <section><h3>Scheduled changes <small>${list.length}</small></h3><ul class="cg-dl">${list.map(m => `<li><span><b>${esc((cgFac(m.facility_id) || {}).name || "Facility")}</b> from ${esc(fmtDate(m.effective))}</span><button type="button" class="lnk" data-cmx="${m.id}">Cancel</button></li>`).join("") || `<li class="small-note">None.</li>`}</ul></section>`, "Schedule change");
  const again = async m => { await cgLoad(r, true); cgRender(t, r); cgMoveDrawer(r, t, CG.groups.find(x => x.id === g.id)); if (m) toast(m); };
  $("cg-ok").onclick = async () => {
    const b = $("cg-ok"), row = { group_id: g.id, facility_id: +$("cm-f").value, effective: $("cm-d").value };
    if (!row.effective) return fail("Pick the effective date.");
    if (row.facility_id === cgFacIdAt(g, row.effective)) return fail("The group is already at that facility on that date.");
    b.disabled = true; b.textContent = "Saving…";
    const { error } = await sb.from("lms_clinical_moves").insert(row);
    if (error) return fail(/duplicate/i.test(error.message) ? "There's already a change on that date. Cancel it first." : errText(error), b, "Schedule change");
    again("Facility change scheduled.");
  };
  document.querySelectorAll("[data-cmx]").forEach(b => b.onclick = async () => {
    const { error } = await sb.from("lms_clinical_moves").delete().eq("id", +b.dataset.cmx);
    if (error) return fail(errText(error)); again("Facility change cancelled.");
  });
}

/* one student's record on one date */
function cgRecordDrawer(r, t, g, s, c) {
  if (!s || !c) return;
  const a = cgRec(s.id, c), st0 = a ? a.status : "pending", f = a ? cgFac(a.facility_id) : cgFac(cgFacIdAt(g, c.day));
  const fail = cgDrawer(`${s.first_name} ${s.last_name}`, `${fmtDate(c.day)} · ${cgShift(c)} · ${f ? f.name : ""}${a && a.instructor ? " · " + a.instructor : (c.instructor || g.instructor) ? " · " + (c.instructor || g.instructor) : ""}`, `<section><div class="fg">
      <div class="f w"><span class="lbl">Status</span><div class="cg-rad" role="radiogroup">${["pending", "present", "partial", "absent", "excused"].map(k => `<label><input type="radio" name="cr-st" value="${k}"${k === st0 ? " checked" : ""}> ${CG_ST[k][1]}</label>`).join("")}</div></div>
      ${field("cr-h", `Credited hours (up to ${cgHrs(c.hours)})`, a ? cgHrs(a.credited_hours) : cgHrs(c.hours), "number")}
      <div class="f w"><label for="cr-n">Note</label><textarea id="cr-n" rows="3" placeholder="Optional, e.g. left at 12:00 for an appointment">${esc(a && a.note ? a.note : "")}</textarea></div>
      ${a ? `<p class="small-note w">Last marked by ${esc(a.marked_by)} on ${esc(new Date(a.marked_at).toLocaleString("en-US", { dateStyle: "medium", timeStyle: "short" }))}.</p>` : c.day > ISO_TODAY ? `<p class="small-note w">This date hasn't happened yet.</p>` : ""}</div></section>`, "Save");
  const h = $("cr-h"); h.step = "0.25"; h.min = "0"; h.max = String(c.hours);
  const sync = () => { const k = document.querySelector("[name=cr-st]:checked").value;
    h.disabled = k !== "partial"; if (k === "present") h.value = cgHrs(c.hours); else if (k !== "partial") h.value = "0"; else if (!(num(h.value) > 0) || num(h.value) >= num(c.hours)) h.value = ""; };
  document.querySelectorAll("[name=cr-st]").forEach(x => x.onchange = sync); sync();
  $("cg-ok").onclick = async () => {
    const b = $("cg-ok"), k = document.querySelector("[name=cr-st]:checked").value, hrs = num(h.value), note = $("cr-n").value.trim() || null;
    if (k === "partial" && !(hrs > 0 && hrs < num(c.hours))) return fail(`Partial hours are more than 0 and less than ${cgHrs(c.hours)}.`);
    b.disabled = true; b.textContent = "Saving…";
    const res = k === "pending" ? (a ? await sb.from("lms_clinical_att").delete().eq("id", a.id) : { error: null })
      : a ? await sb.from("lms_clinical_att").update({ status: k, credited_hours: hrs, note }).eq("id", a.id)
      : await sb.from("lms_clinical_att").insert({ session_id: c.id, student_id: s.id, status: k, credited_hours: hrs, note });
    if (res.error) return fail(errText(res.error), b, "Save");
    closeDrawer(); await cgLoad(r, true); cgRender(t, r); toast("Saved.");
  };
}

/* ---------------- LMS v2 · Part 6: daily sign-in sheets ----------------
   For one clinical date: print a dated sign-in sheet (that day's facility, instructor, shift and students), upload the
   signed copy (private "materials" bucket, lms/clinical/c<room>/s<date>/...), mark it checked once the attendance in
   the tracker matches it, and record everyone on it as Present in one step. */
const cgSheetPeople = c => S.students.filter(s => cgDue(s.id, c)).sort((a, b) => cgPerson(a).localeCompare(cgPerson(b)));
const CG_SHEET_TYPES = "application/pdf,image/jpeg,image/png,image/webp,image/heic,image/heif";

function cgPrintSheet(r, g, c) {
  const win = window.open("", "_blank");
  if (!win) return toast("Allow pop-ups for this site to open the printable sheet.");
  const f = cgFac(cgFacIdAt(g, c.day)), ppl = cgSheetPeople(c), ins = c.instructor || g.instructor || "";
  const day = new Date(c.day + "T00:00:00").toLocaleDateString("en-US", { weekday: "long", month: "long", day: "numeric", year: "numeric" });
  const blank = Math.max(4, 14 - ppl.length);
  const row = (n, s) => `<tr><td class="n">${n}</td><td class="nm">${s ? esc(cgPerson(s)) : ""}</td><td>${s && s.student_code ? esc(s.student_code) : ""}</td><td></td><td></td><td></td><td></td></tr>`;
  win.document.write(`<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Clinical sign-in · ${esc(fmtDate(c.day))} · ${esc(f ? f.name : "")}</title>
  <style>@page{size:letter landscape;margin:12mm}*{box-sizing:border-box}body{font:13px/1.35 system-ui,-apple-system,"Segoe UI",sans-serif;color:#132836;margin:0;padding:18px}
  header{display:flex;justify-content:space-between;align-items:flex-start;gap:16px;border-bottom:3px solid #117361;padding-bottom:10px;margin-bottom:12px}
  h1{font-size:20px;margin:0 0 2px}.k{color:#117361;font-weight:800;letter-spacing:.06em;text-transform:uppercase;font-size:11px}
  .meta{display:grid;grid-template-columns:repeat(3,auto);gap:4px 22px;margin:0 0 12px}.meta b{display:block;font-size:11px;color:#5b6b78;text-transform:uppercase;letter-spacing:.04em}
  table{border-collapse:collapse;width:100%}th,td{border:1px solid #8a99a6;padding:6px 8px;text-align:left}th{background:#e6f3ef;font-size:11px;text-transform:uppercase;letter-spacing:.03em}
  td{height:34px}td.n{width:34px;text-align:center;color:#5b6b78}td.nm{width:24%;font-weight:600}
  .foot{display:grid;grid-template-columns:2fr 1fr 1fr;gap:24px;margin-top:22px}.foot div{border-top:1px solid #132836;padding-top:4px;font-size:11px;color:#5b6b78}
  .note{font-size:11px;color:#5b6b78;margin-top:10px}.bar{margin-bottom:12px}.bar button{font:inherit;padding:8px 14px;border-radius:8px;border:0;background:#117361;color:#fff;font-weight:700;cursor:pointer}
  @media print{.bar{display:none}body{padding:0}}</style></head><body>
  <div class="bar"><button onclick="window.print()">Print</button></div>
  <header><div><span class="k">CAL ACE Nursing Academy</span><h1>Clinical Sign-In Sheet</h1><div>${esc(r.name)}</div></div>
    <div style="text-align:right"><b style="font-size:16px">${esc(day)}</b><div>${esc(cgShift(c))} · ${cgHrs(c.hours)} clinical hours${c.makeup ? " · Make-up" : ""}</div></div></header>
  <div class="meta"><div><b>Facility</b>${esc(f ? f.name : "")}</div><div><b>Address</b>${esc(f ? f.address : "")}</div><div><b>Clinical instructor</b>${esc(ins)}</div></div>
  <table><thead><tr><th>#</th><th>Student</th><th>Student ID</th><th>Time in</th><th>Signature</th><th>Time out</th><th>Signature</th></tr></thead>
  <tbody>${ppl.map((s, i) => row(i + 1, s)).join("")}${Array.from({ length: blank }, (_, i) => row(ppl.length + i + 1, null)).join("")}</tbody></table>
  <p class="note">Students sign in on arrival and out when they leave. Write in anyone not listed (for example a make-up). Late arrivals and early departures: write the actual time.</p>
  <div class="foot"><div>Clinical instructor signature</div><div>Printed name</div><div>Date</div></div>
  <p class="note">Office use · Entered in the tracker by ________________ on ____________</p>
  </body></html>`);
  win.document.close();
}

function cgSheetsDrawer(r, t, g, sid) {
  const dates = CG.sess.filter(x => x.group_id === g.id).sort((a, b) => a.day.localeCompare(b.day) || a.shift_start.localeCompare(b.shift_start));
  if (!dates.length) return toast("Add clinical dates first (⋯ › Manage clinical dates).");
  const c = dates.find(x => x.id === sid) || dates.find(x => x.id === CG.sheetDay) || dates.find(x => x.day === ISO_TODAY) || dates.slice().reverse().find(x => x.day <= ISO_TODAY) || dates[0];
  CG.sheetDay = c.id;
  const edit = can("training", 2), f = cgFac(cgFacIdAt(g, c.day)), ins = c.instructor || g.instructor, ppl = cgSheetPeople(c);
  const files = CG.sheets.filter(x => x.session_id === c.id), done = ppl.filter(s => cgRec(s.id, c)).length;
  const who = x => { const s = x.student_id ? S.students.find(y => y.id === x.student_id) : null; return s ? ` · ${s.first_name} only` : x.makeup ? " · Make-up" : ""; };
  const when = ts => new Date(ts).toLocaleString("en-US", { dateStyle: "medium", timeStyle: "short" });
  const fail = cgDrawer("Daily sign-in sheets", cgGroupName(g), `<section><div class="fg">
      ${sel("csh-day", "Clinical date", c.id, dates.map(x => [x.id, `${fmtDate(x.day)} · ${cgShift(x)}${who(x)}${CG.sheets.some(h => h.session_id === x.id) ? " · signed sheet on file" : ""}`]), "w")}
      <div class="cg-sinfo w"><p><b>${esc(f ? f.name : "Facility")}</b> · ${esc(f ? f.address : "")}</p>
        <p>${esc(ins || "Instructor to be added")} · ${esc(cgShift(c))} · ${cgHrs(c.hours)} h · ${ppl.length} ${ppl.length === 1 ? "student" : "students"}</p></div>
      <div class="w"><button type="button" class="ghost" id="csh-print">${icon("file")} Print sign-in sheet</button></div></div></section>
    <section><h3>Signed copy <small>${files.length}</small></h3>
      <ul class="cg-dl">${files.map(h => `<li class="cg-shf"><span><b>${esc(h.name)}</b> <small>${fdSize(h.size)} · uploaded ${esc(when(h.uploaded_at))}</small>
        ${h.checked_at ? `<small class="ok">Checked by ${esc(h.checked_by)} · ${esc(when(h.checked_at))}</small>` : `<small>Not checked yet</small>`}</span>
        <span class="cg-acts"><button type="button" class="lnk" data-csho="${esc(h.path)}">Open</button>${edit ? `<button type="button" class="lnk" data-cshc="${h.id}">${h.checked_at ? "Uncheck" : "Mark checked"}</button><button type="button" class="lnk" data-cshx="${h.id}">Remove</button>` : ""}</span></li>`).join("") || `<li class="small-note">No signed copy yet.</li>`}</ul>
      ${edit ? `<div class="cg-up"><button type="button" class="ghost" id="csh-upb">${icon("upload")} Upload signed copy</button><input type="file" id="csh-up" accept="${CG_SHEET_TYPES}" multiple hidden><small>PDF or photo, up to 25 MB each. Add one file per page if needed.</small></div>` : ""}</section>
    <section><h3>Attendance for this date</h3><p class="small-note">${done} of ${ppl.length} recorded. Click a student's cell in the grid to set Absent, Partial or Excused, or to change hours.</p>
      ${edit && c.day <= ISO_TODAY && done < ppl.length ? `<button type="button" class="ghost" id="csh-all">Mark the other ${ppl.length - done} as Present (${cgHrs(c.hours)} h)</button>` : ""}
      ${c.day > ISO_TODAY ? `<p class="small-note">This date hasn't happened yet.</p>` : ""}</section>`, "");
  const again = async m => { await cgLoad(r, true); cgRender(t, r); const g2 = CG.groups.find(x => x.id === g.id); if (g2) cgSheetsDrawer(r, t, g2, c.id); if (m) toast(m); };
  $("csh-day").onchange = e => cgSheetsDrawer(r, t, g, +e.target.value);
  $("csh-print").onclick = () => cgPrintSheet(r, g, c);
  document.querySelectorAll("[data-csho]").forEach(b => b.onclick = () => fdOpenFile(b.dataset.csho));
  document.querySelectorAll("[data-cshc]").forEach(b => b.onclick = async () => { const h = files.find(x => x.id === +b.dataset.cshc);
    const { error } = await sb.from("lms_clinical_sheets").update({ checked_at: h.checked_at ? null : new Date().toISOString() }).eq("id", h.id);
    if (error) return fail(errText(error)); again(h.checked_at ? "Marked not checked." : "Marked checked."); });
  document.querySelectorAll("[data-cshx]").forEach(b => b.onclick = async () => { const h = files.find(x => x.id === +b.dataset.cshx);
    if (!await askConfirm({ title: "Remove this signed copy?", text: `${h.name} is deleted from storage. Attendance already recorded stays.`, ok: "Remove", danger: true })) return;
    const { error } = await sb.from("lms_clinical_sheets").delete().eq("id", h.id); if (error) return fail(errText(error));
    await sb.storage.from("materials").remove([h.path]); again("Signed copy removed."); });
  if ($("csh-upb")) { $("csh-upb").onclick = () => $("csh-up").click();
    $("csh-up").onchange = async () => { const fs = [...$("csh-up").files]; $("csh-up").value = ""; if (!fs.length) return;
      if (fs.some(x => x.size > 26214400)) return fail("Files can be up to 25 MB.");
      if (fs.some(x => x.type && !CG_SHEET_TYPES.split(",").includes(x.type))) return fail("Upload a PDF or a photo (JPG, PNG, WebP or HEIC).");
      const b = $("csh-upb"); b.disabled = true; b.textContent = "Uploading…"; let n = 0;
      for (const x of fs) {
        const path = `lms/clinical/c${r.id}/s${c.id}/${Date.now()}-${Math.random().toString(36).slice(2, 7)}-${x.name.replace(/[^\w.\-]+/g, "_").slice(-60)}`;
        const up = await sb.storage.from("materials").upload(path, x, { contentType: x.type || "application/octet-stream" });
        if (up.error) { b.disabled = false; b.textContent = "Upload signed copy"; return fail(errText(up.error)); }
        const { error } = await sb.from("lms_clinical_sheets").insert({ session_id: c.id, path, name: x.name, size: x.size, mime: x.type || null });
        if (error) { await sb.storage.from("materials").remove([path]); b.disabled = false; b.textContent = "Upload signed copy"; return fail(errText(error)); }
        n++;
      }
      again(n === 1 ? "Signed copy uploaded." : `${n} files uploaded.`); }; }
  if ($("csh-all")) $("csh-all").onclick = async () => {
    const left = ppl.filter(s => !cgRec(s.id, c));
    if (!await askConfirm({ title: `Mark ${left.length} as Present?`, text: `${fmtDate(c.day)}: everyone on this date without a record gets Present with ${cgHrs(c.hours)} hours. Change anyone who was late, left early or was absent in the grid afterwards.`, ok: "Mark Present" })) return;
    const { error } = await sb.from("lms_clinical_att").insert(left.map(s => ({ session_id: c.id, student_id: s.id, status: "present", credited_hours: c.hours })));
    if (error) return fail(errText(error)); again(`${left.length} marked Present.`);
  };
}

/* ---------------- LMS v2 · Part 5: import a clinical schedule sheet ----------------
   Staff copy a group's sheet (the "Clinical Schedule" tab, and optionally the "Attendance" tab) and paste it here.
   Schedule blocks are: a row of dates, then weekday, place, shift and instructor rows, then one row per student
   (first names). A "Make Up" place, or a date with only a few names, becomes individual dates for those students.
   Attendance: "P" is Present for the date's hours; a blank stays Pending (only staff mark Absent). Nothing is
   saved until the check is clean enough and staff press Import; existing dates and records are reused, never doubled. */
function cgTSV(text) {
  const rows = []; let row = [], cell = "", q = false; const s = String(text || "").replace(/\r\n?/g, "\n");
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (q) { if (ch === '"') { if (s[i + 1] === '"') { cell += '"'; i++; } else q = false; } else cell += ch; continue; }
    if (ch === '"' && cell === "") q = true;
    else if (ch === "\t") { row.push(cell); cell = ""; }
    else if (ch === "\n") { row.push(cell); rows.push(row); row = []; cell = ""; }
    else cell += ch;
  }
  if (cell || row.length) { row.push(cell); rows.push(row); }
  return rows.map(r => r.map(c => c.trim()));
}
function cgAddDays(iso, n) { const d = new Date(iso + "T00:00:00"); d.setDate(d.getDate() + n); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; }
// "November 23" / "Nov 23, 2026" → ISO; the year comes from the classroom (a date long before its start is next year).
function cgSheetDate(s, start) {
  const m = /^([A-Za-z]{3,})\.?\s+(\d{1,2})(?:,?\s*(\d{4}))?$/.exec(String(s || "").trim()); if (!m) return null;
  const mi = LC_MONTHS.findIndex(x => x.toLowerCase().startsWith(m[1].toLowerCase().slice(0, 3))); if (mi < 0 || +m[2] < 1 || +m[2] > 31) return null;
  const iso = y => `${y}-${String(mi + 1).padStart(2, "0")}-${String(+m[2]).padStart(2, "0")}`;
  let y = m[3] ? +m[3] : +start.slice(0, 4); if (!m[3] && iso(y) < cgAddDays(start, -60)) y++;
  return iso(y);
}
function cgSlashDate(s, start) {
  const m = /^(\d{1,2})\/(\d{1,2})(?:\/(\d{2,4}))?$/.exec(String(s || "").trim()); if (!m) return null;
  const iso = y => `${y}-${String(+m[1]).padStart(2, "0")}-${String(+m[2]).padStart(2, "0")}`;
  let y = m[3] ? (m[3].length === 2 ? 2000 + +m[3] : +m[3]) : +start.slice(0, 4); if (!m[3] && iso(y) < cgAddDays(start, -60)) y++;
  return iso(y);
}
// "7am - 3:30pm" → ["07:00", "15:30", 8]: hours are the shift minus a 30-minute meal break when it runs over 6 hours.
function cgSheetShift(s) {
  const m = /(\d{1,2})(?::(\d{2}))?\s*(am|pm|a|p)?\s*(?:-|–|—|to)\s*(\d{1,2})(?::(\d{2}))?\s*(am|pm|a|p)/i.exec(String(s || "")); if (!m) return null;
  const h24 = (h, ap) => { h = +h % 12; return /^p/i.test(ap) ? h + 12 : h; };
  const eH = h24(m[4], m[6]), sH = m[3] ? h24(m[1], m[3]) : (+m[1] >= 6 && +m[1] < 12 ? +m[1] : h24(m[1], m[6]));
  const a = sH * 60 + +(m[2] || 0), b = eH * 60 + +(m[5] || 0); if (b <= a) return null;
  const hm = x => `${String(Math.floor(x / 60)).padStart(2, "0")}:${String(x % 60).padStart(2, "0")}`;
  let h = (b - a) / 60; if (h > 6) h -= 0.5;
  return [hm(a), hm(b), Math.floor(h * 4) / 4];
}
const cgNorm = s => String(s || "").toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/[^a-z ]/g, " ").replace(/\s+/g, " ").trim();
const cgCode = s => String(s || "").toLowerCase().replace(/[^a-z0-9]/g, "");
const CG_WD = /^(mon|tue|wed|thu|fri|sat|sun)/i;
function cgParseSchedule(rows, start) {
  const cols = [], isDateRow = r => r.slice(1).some(c => cgSheetDate(c, start));
  for (let i = 0; i < rows.length; i++) {
    const r = rows[i]; if (!isDateRow(r)) continue;
    let k = i + 1; const take = test => { const x = rows[k]; if (x && !isDateRow(x) && test(x)) { k++; return x; } return []; };
    const wk = take(x => x.slice(1).some(c => CG_WD.test(c)));
    const sh0 = rows.slice(k, k + 3).findIndex(x => x.slice(1).some(c => cgSheetShift(c)));
    const pl = sh0 > 0 ? rows[k] : []; if (sh0 > 0) k++;
    const sh = take(x => x.slice(1).some(c => cgSheetShift(c)));
    const ins = take(x => !/^\d+$/.test(x[0] || "") && x.slice(1).some(Boolean) && !x.slice(1).some(c => cgSheetDate(c, start)));
    const names = []; for (; k < rows.length; k++) { const x = rows[k]; if (!x.some(Boolean) || isDateRow(x)) break; names.push(x); }
    r.forEach((c, j) => { const day = j > 0 && cgSheetDate(c, start); if (!day) return;
      const list = [...new Set(names.map(x => (x[j] || "").replace(/\s+/g, " ").trim()).filter(n => n && !/^\d+$/.test(n)))];
      cols.push({ day, place: pl[j] || "", shiftText: sh[j] || "", shift: cgSheetShift(sh[j] || ""), instructor: (ins[j] || "").trim(), names: list, makeup: /make\s*-?\s*up/i.test(pl[j] || "") || /make\s*-?\s*up/i.test(wk[j] || "") }); });
    i = k - 1;
  }
  return cols;
}
function cgParseAtt(rows, start) {
  const h = rows.findIndex(r => /student\s*id/i.test(r[0] || "")); if (h < 0) return [];
  const dates = rows[h].map((c, j) => j >= 3 ? cgSlashDate(c, start) : null);
  return rows.slice(h + 1).filter(r => (r[0] || r[1]) && !/^(dropped|withdrawn)/i.test(r[0] || ""))
    .map(r => ({ code: r[0] || "", last: r[1] || "", first: r[2] || "", marks: dates.map((d, j) => d ? [d, (r[j] || "").trim()] : null).filter(Boolean) }));
}
function cgFindByName(name, pool) {
  const n = cgNorm(name); if (!n) return [];
  let m = pool.filter(s => cgNorm(s.first_name) === n); if (m.length) return m;
  m = pool.filter(s => cgNorm(`${s.first_name} ${s.last_name}`) === n || cgNorm(`${s.first_name} ${s.last_name}`).startsWith(n + " ") || n === cgNorm(`${s.first_name} ${(s.last_name || "").slice(0, 1)}`)); if (m.length) return m;
  const t = n.split(" ")[0]; return pool.filter(s => cgNorm(s.first_name).split(" ")[0] === t);
}
function cgMatchFac(label) {
  const n = cgNorm(label).replace(/ /g, ""); if (!n || /makeup/.test(n)) return null;
  const m = CG.fac.filter(f => { const x = cgNorm(f.name).replace(/ /g, ""); return x.startsWith(n) || n.startsWith(x); });
  return m.length === 1 ? m[0] : null;
}

function cgImportDrawer(r, t, g) {
  const st = { sched: "", att: "", cols: null, att2: null, pick: {}, names: [] };
  const draw = () => {
    const fail = cgDrawer("Import from schedule sheet", cgGroupName(g), `<section><div class="fg">
        <div class="f w"><label for="ci-s">Clinical Schedule tab</label><textarea id="ci-s" rows="5" placeholder="In the sheet, open the Clinical Schedule tab, press Ctrl+A then Ctrl+C, and paste here.">${esc(st.sched)}</textarea></div>
        <div class="f w"><label for="ci-a">Attendance tab (optional)</label><textarea id="ci-a" rows="4" placeholder="Same for the Attendance tab, to bring in Student IDs and the P marks.">${esc(st.att)}</textarea></div>
        <div class="w"><button type="button" class="ghost" id="ci-chk">Check</button></div>
        <p class="small-note w">Nothing is saved until you press Import. Hours per date are the shift minus a 30-minute meal break when it runs over 6 hours. A blank attendance cell stays Pending.</p></div></section>
      <div id="ci-out"></div>`, st.cols ? "Import" : "");
    $("ci-chk").onclick = () => { st.sched = $("ci-s").value; st.att = $("ci-a").value; check(fail); };
    if (st.cols) { show(fail); $("cg-ok").onclick = () => run(fail); }
    return fail;
  };
  const check = fail => {
    const cols = cgParseSchedule(cgTSV(st.sched), r.start_date);
    if (!cols.length) { st.cols = null; return draw()("No dates found. Paste the whole Clinical Schedule tab (Ctrl+A, Ctrl+C)."); }
    st.cols = cols; st.att2 = st.att.trim() ? cgParseAtt(cgTSV(st.att), r.start_date) : [];
    const roster = lcRoster(r), all = S.students.filter(s => !s.withdrawn && !s.dropped);
    const coded = st.att2.map(p => S.students.find(s => s.student_code && cgCode(s.student_code) === cgCode(p.code))).filter(Boolean);
    const pool = coded.length ? [...new Set([...coded, ...roster])] : roster;
    st.names = [...new Set(cols.flatMap(c => c.names))].sort((a, b) => a.localeCompare(b));
    st.pick = {}; st.cand = {};
    st.names.forEach(n => { let m = cgFindByName(n, coded.length ? coded : pool); if (m.length !== 1) m = cgFindByName(n, pool); let out = false;
      if (!m.length) { m = cgFindByName(n, all); out = true; }
      st.cand[n] = { list: m, out }; st.pick[n] = m.length === 1 && !out ? m[0].id : ""; });
    st.coded = coded; draw();
  };
  const plan = () => {
    const reg = st.cols.filter(c => !c.makeup && c.names.length), maxN = Math.max(0, ...reg.map(c => c.names.length));
    const groupCols = reg.filter(c => c.names.length >= Math.max(2, maxN / 2)), soloCols = st.cols.filter(c => c.names.length && !groupCols.includes(c));
    const idOf = n => st.pick[n] || null, P = { assign: [], other: [], gsess: [], reuse: 0, moves: [], solo: [], soloReuse: 0, att: [], attHave: 0, attNoDate: 0, warn: [], skipped: st.names.filter(n => !st.pick[n]) };
    const first = groupCols.length ? groupCols.map(c => c.day).sort()[0] : r.start_date;
    const members = [...new Set(groupCols.flatMap(c => c.names.map(idOf)).filter(Boolean))];
    members.forEach(id => { const cur = cgGroupAt(id, first > r.start_date ? first : r.start_date);
      if (cur === g.id) return; if (cur || CG.assign.some(a => a.student_id === id)) P.other.push(id); else P.assign.push(id); });
    const shiftOf = c => c.shift || [g.shift_start.slice(0, 5), g.shift_end.slice(0, 5), num(g.hours)];
    if (st.cols.some(c => c.names.length && !c.shift)) P.warn.push(`${st.cols.filter(c => c.names.length && !c.shift).length} date(s) had no readable shift, so they use the group's ${cgShift(g)}.`);
    groupCols.forEach(c => { const [a, b, h] = shiftOf(c);
      const ex = CG.sess.find(x => x.group_id === g.id && !x.student_id && x.day === c.day && x.shift_start.slice(0, 5) === a);
      if (ex) { P.reuse++; c.sid = ex.id; return; }
      P.gsess.push({ c, row: { group_id: g.id, day: c.day, shift_start: a, shift_end: b, hours: h, makeup: false, instructor: c.instructor || null } }); });
    // facility changes along the group's dates
    let movesAt = CG.moves.filter(m => m.group_id === g.id).map(m => [m.effective, m.facility_id]);
    const facAt = d => { let f = g.facility_id; movesAt.filter(([e]) => e <= d).sort().forEach(([, id]) => { f = id; }); return f; };
    const unknown = new Set();
    groupCols.slice().sort((a, b) => a.day.localeCompare(b.day)).forEach(c => { const f = cgMatchFac(c.place);
      if (!f) { if (c.place && !/make/i.test(c.place)) unknown.add(c.place); return; }
      if (f.id !== facAt(c.day)) { P.moves.push({ group_id: g.id, facility_id: f.id, effective: c.day }); movesAt.push([c.day, f.id]); } });
    if (unknown.size) P.warn.push(`Not in the facility directory: ${[...unknown].join(", ")}. Those dates keep the group's facility; add the facility under Facilities and check again to schedule the change.`);
    soloCols.forEach(c => { const [a, b, h] = shiftOf(c); c.names.map(idOf).filter(Boolean).forEach(id => {
      const ex = CG.sess.find(x => x.group_id === g.id && x.student_id === id && x.day === c.day);
      if (ex) { P.soloReuse++; return; }
      P.solo.push({ group_id: g.id, student_id: id, day: c.day, shift_start: a, shift_end: b, hours: h, makeup: true, instructor: c.instructor || null }); }); });
    // attendance marks (by Student ID)
    st.att2.forEach(p => { const s = S.students.find(x => x.student_code && cgCode(x.student_code) === cgCode(p.code)); if (!s) return;
      p.marks.forEach(([d, v]) => { const k = /^(p|present|✓|x)$/i.test(v) ? "present" : /^(a|absent)$/i.test(v) ? "absent" : /^(e|excused)$/i.test(v) ? "excused" : ""; if (!k || d > ISO_TODAY) return;
        const on = st.cols.some(c => c.day === d && c.names.length); if (!on) return;
        P.att.push({ sid: s.id, day: d, status: k }); }); });
    return P;
  };
  const who = id => { const s = S.students.find(x => x.id === id); return s ? cgPerson(s) : "Student"; };
  const show = fail => {
    const P = plan(), days = [...new Set(st.cols.map(c => c.day))].sort(), ins = [...new Set(st.cols.map(c => c.instructor).filter(Boolean))];
    const rows = st.names.map(n => { const c = st.cand[n], opts = c.list.length ? c.list : S.students.filter(s => !s.withdrawn && !s.dropped).sort((a, b) => cgPerson(a).localeCompare(cgPerson(b)));
      const bad = !st.pick[n];
      return `<li class="${bad ? "bad" : ""}"><span><b>${esc(n)}</b>${c.out && c.list.length ? ` <small>not in this classroom</small>` : !c.list.length ? ` <small>no match</small>` : c.list.length > 1 ? ` <small>${c.list.length} matches</small>` : ""}</span>
        <select data-cin="${esc(n)}" aria-label="Student for ${esc(n)}"><option value="">Skip</option>${opts.map(s => `<option value="${esc(s.id)}"${s.id === st.pick[n] ? " selected" : ""}>${esc(cgPerson(s))}${s.student_code ? " · " + esc(s.student_code) : ""}</option>`).join("")}</select></li>`; }).join("");
    $("ci-out").innerHTML = `<section><h3>What the sheet has</h3><p class="small-note">${st.cols.length} dates from ${esc(fmtDate(days[0]))} to ${esc(fmtDate(days[days.length - 1]))} · ${st.cols.filter(c => c.makeup).length} make-up · instructors ${esc(ins.join(", ") || "not listed")}${st.att2.length ? ` · Attendance tab: ${st.att2.length} students, ${st.coded.length} matched by Student ID` : ""}</p></section>
      <section><h3>Students <small>${st.names.length - P.skipped.length} of ${st.names.length} matched</small></h3><ul class="cg-dl ci-names">${rows}</ul></section>
      <section><h3>Import will</h3><ul class="ci-plan">
        ${P.assign.length ? `<li>Put ${P.assign.length} ${P.assign.length === 1 ? "student" : "students"} in this group from ${esc(fmtDate(r.start_date))}</li>` : ""}
        <li>Add ${P.gsess.length} group ${P.gsess.length === 1 ? "date" : "dates"}${P.reuse ? ` (${P.reuse} already here)` : ""}</li>
        ${P.moves.map(m => `<li>Schedule a facility change to ${esc((cgFac(m.facility_id) || {}).name)} from ${esc(fmtDate(m.effective))}</li>`).join("")}
        ${P.solo.length || P.soloReuse ? `<li>Add ${P.solo.length} individual make-up ${P.solo.length === 1 ? "date" : "dates"}${P.soloReuse ? ` (${P.soloReuse} already here)` : ""}</li>` : ""}
        ${st.att2.length ? `<li>Record ${P.att.length} attendance ${P.att.length === 1 ? "mark" : "marks"} from the Attendance tab (records already there are kept)</li>` : ""}
        ${P.other.length ? `<li class="warn">${P.other.length} listed ${P.other.length === 1 ? "student is" : "students are"} in another group here (${esc(P.other.map(who).join(", "))}). Use Assign or transfer for them.</li>` : ""}
        ${P.skipped.length ? `<li class="warn">Skip ${P.skipped.length} ${P.skipped.length === 1 ? "name" : "names"}: ${esc(P.skipped.join(", "))}</li>` : ""}
        ${P.warn.map(w => `<li class="warn">${esc(w)}</li>`).join("")}</ul></section>`;
    document.querySelectorAll("[data-cin]").forEach(x => x.onchange = () => { st.pick[x.dataset.cin] = x.value; show(fail); });
    st.P = P;
  };
  const run = async fail => {
    const P = plan(), b = $("cg-ok"); b.disabled = true; b.textContent = "Importing…"; fail("");
    try {
      if (P.assign.length) { const { error } = await sb.from("lms_clinical_assign").insert(P.assign.map(id => ({ classroom_id: r.id, student_id: id, group_id: g.id, effective: r.start_date }))); if (error) throw error; }
      if (P.gsess.length) { const { error } = await sb.from("lms_clinical_sessions").insert(P.gsess.map(x => x.row)); if (error) throw error; }
      for (const m of P.moves) { const { error } = await sb.from("lms_clinical_moves").insert(m); if (error) throw error; }
      if (P.solo.length) { const { error } = await sb.from("lms_clinical_sessions").insert(P.solo); if (error) throw error; }
      await cgLoad(r, true);
      let added = 0, kept = 0, none = 0, bad = 0; const rows = [];
      P.att.forEach(a => { const s = CG.sess.find(x => x.group_id === g.id && x.day === a.day && (x.student_id ? x.student_id === a.sid : cgDue(a.sid, x)));
        if (!s) { none++; return; } if (cgRec(a.sid, s)) { kept++; return; }
        rows.push({ session_id: s.id, student_id: a.sid, status: a.status, credited_hours: a.status === "present" ? s.hours : 0, note: "Imported from the schedule sheet" }); });
      for (let i = 0; i < rows.length; i += 100) {
        const part = rows.slice(i, i + 100), { error } = await sb.from("lms_clinical_att").insert(part);
        if (!error) { added += part.length; continue; }
        for (const x of part) { const { error: e } = await sb.from("lms_clinical_att").insert(x); if (e) bad++; else added++; }
      }
      closeDrawer(); await cgLoad(r, true); cgRender(t, r);
      toast(`Imported. ${P.gsess.length + P.solo.length} dates added${P.att.length ? `, ${added} attendance marks recorded` : ""}${kept ? `, ${kept} kept` : ""}${none + bad ? `, ${none + bad} marks had no matching date` : ""}.`);
    } catch (e) { await cgLoad(r, true); cgRender(t, r); fail(errText(e), b, "Import"); }
  };
  draw();
}

/* ---------------- one classroom ---------------- */
function lcOpenRoom(id) { LC.room = id; S.page = "classroom"; try { localStorage.setItem("calace.lcroom", String(id)); localStorage.setItem("calace.program", "classroom"); } catch (e) {} render(); routeAnim(); }
// Point the existing LMS tools (Attendance, Grades, Program Materials) at this classroom's start date and schedule.
function lcUseRoom(r, page) {
  ATTN.program = r.track === "in_person" ? "in_person" : "hybrid"; ATTN.cohort = r.cohort_id; ATTN.track = r.track;
  try { localStorage.setItem("calace.lms", JSON.stringify({ program: ATTN.program, cohort: ATTN.cohort, track: ATTN.track })); localStorage.setItem("calace.program", page); } catch (e) {}
  S.page = page; render(); routeAnim();
}
async function renderClassroom() {
  const w = $("wrap"); if (!w || S.page !== "classroom") return;
  if (!LC.rooms) { w.innerHTML = `<div class="lc-page"><p class="small-note">Loading…</p></div>`; await lcLoad(); if (S.page !== "classroom") return; }
  if (!LC.room) { try { LC.room = +localStorage.getItem("calace.lcroom") || null; } catch (e) {} }
  const r = lcRoom(LC.room);
  if (!r || LC.missing) { S.page = "classrooms"; return render(); }
  const p = lcProg(r.program_id), admin = isAdmin(), roster = lcRoster(r), [wk, wl] = lcWhen(r);
  if (!LC_TABS.some(([k]) => k === LC.tab)) LC.tab = "feed";
  w.innerHTML = `<div class="lc-page">${lcSubnav(r.status === "active" ? "active" : "archived")}
    <button type="button" class="lnk lc-back" id="lc-back">← ${r.status === "active" ? "Active Classrooms" : "Archived Classrooms"}</button>
    <header class="lc-hero" style="--c:${esc(r.color)}"><div>
      <span class="lc-kicker">${esc(lcProgLabel(p))} · <span class="lc-when ${wk}">${wl}</span>${r.status !== "active" ? ` · ${r.status === "trash" ? "In Trash" : "Archived"}` : ""}</span>
      <h2>${esc(r.name)}</h2><span class="lc-site">${esc(lcSiteName(r.site_id))}</span>
      <p>${esc(p ? p.name : "")} · ${esc(LC_TRACK[r.track])} · ${esc(fmtDate(r.start_date))} – ${esc(fmtDate(r.end_date))} · ${roster.length} ${roster.length === 1 ? "student" : "students"}</p></div>
      ${admin ? `<div class="lc-actions"><button type="button" class="ghost" id="lc-set">Classroom settings</button><button type="button" class="ghost" id="lc-col">Customize color</button>${lcDots('id="lc-more"', "More actions")}</div>` : ""}</header>
    <div class="tabs lc-tabs" role="tablist" aria-label="Classroom">${LC_TABS.map(([k, l]) => `<button type="button" role="tab" data-lctab="${k}" aria-selected="${LC.tab === k}" aria-pressed="${LC.tab === k}">${l}</button>`).join("")}</div>
    <div id="lc-tab" class="lc-tabbody" style="--c:${esc(((S.page === "lprogram" ? lcProg(LC.prog) : lcRoom(LC.room)) || {}).color || "#117361")}"></div></div>`;
  lcWireSubnav(w);
  $("lc-back").onclick = () => { QZ.ed = null; S.page = "classrooms"; LC.roomList = r.status === "active" ? "active" : r.status; render(); routeAnim(); };
  w.querySelectorAll("[data-lctab]").forEach(b => b.onclick = () => { LC.tab = b.dataset.lctab; QZ.ed = null; renderClassroom(); });
  if (admin) { $("lc-set").onclick = () => lcEditRoom(r); $("lc-col").onclick = () => lcColorDrawer("lms_classrooms", r); $("lc-more").onclick = e => lcMenu(e.currentTarget, lcRoomMenu(r, null)); }
  const t = $("lc-tab");
  if (LC.tab === "members") return lcMembersTab(t, r, roster);
  if (LC.tab === "hub") return lhRender(t, { classroom_id: r.id }, () => { if (S.page === "classroom") renderClassroom(); });
  if (LC.tab === "feed") return fdRender(t, r);
  if (LC.tab === "attendance") return cgRender(t, r);
  if (LC.tab === "scores") return lcScores(t, r, roster);
}

/* ---------------- Scores (LMS v2 Part 8) ----------------
   The classroom's Complete Gradebook, from the classroom's own quizzes (a quiz copied from the program also counts the
   attempts made on the program quiz). Same rules as Grades: 79% passes, the official score is the higher of the first two
   attempts (or the first later passing one), overall = the average of the module quizzes, shown to 2 decimals, never rounded up.
   It reuses the Grades cells, attempt drawer (score corrections, voids, a student's own deadline) and deadlines drawer. */
const LG = { show: "all", sel: new Set(), quizzes: [], room: null };
async function lgLoad(r, roster) {
  const ids = roster.map(s => s.id);
  const [q, a, d, p] = await Promise.all([
    sb.from("quizzes").select("*").eq("classroom_id", r.id).eq("archived", false).order("id"),
    ids.length ? sb.from("quiz_attempts").select(GR_COLS).in("student_id", ids) : Promise.resolve({ data: [] }),
    sb.from("quiz_deadlines").select("*"),
    sb.from("program_schedules").select("published").eq("cohort_id", r.cohort_id).eq("track", r.track).maybeSingle()]);
  if (LG.room !== r.id) { LG.sel.clear(); LG.show = "all"; }
  LG.quizzes = q.data || []; LG.room = r.id; GR.key = "room:" + r.id;
  GR.data = { roster, atts: a.data || [], dls: (d.data || []).filter(x => x.cohort_id === r.cohort_id || ids.includes(x.student_id)), items: (p.data && p.data.published) || [], missing: !!(a.error || q.error) };
}
// One row per student: each module quiz, the final, overall and where they stand.
function lgRows(r, roster) {
  const pickQ = f => { const c = LG.quizzes.filter(f); return c.find(q => q.status === "published") || c[0] || null; };
  const mods = MODULES.map((_, i) => pickQ(q => !q.is_final && q.module === i + 1)), fin = pickQ(q => q.is_final);
  const live = q => q && q.status === "published";
  const rows = roster.slice().sort((a, b) => a.last_name.localeCompare(b.last_name) || a.first_name.localeCompare(b.first_name)).map(s => {
    const cells = mods.map(q => live(q) ? grCell(s, q) : null), f = live(fin) ? grCell(s, fin) : null, all = cells.filter(Boolean).concat(f ? [f] : []);
    const graded = cells.filter(c => c && c.off), avg = graded.length ? graded.reduce((t, c) => t + c.score, 0) / graded.length : null;
    return { s, cells, f, avg, n: graded.length, offered: cells.filter(Boolean).length,
      passedAll: all.length > 0 && all.every(c => c.pass) && cells.filter(Boolean).length === 17,
      failed: all.some(c => c.off && !c.pass), missing: all.some(c => c.missing), pending: all.some(c => !c.off && !c.missing), late: all.some(c => c.late) };
  });
  return { mods, fin, rows };
}
const LG_SHOW = [["all", "All students"], ["failed", "Needs retake"], ["missing", "Past due"], ["pending", "Not taken yet"], ["passed", "Passed"], ["late", "Late"]];
async function lcScores(t, r, roster, fresh) {
  const edit = can("training", 2);
  GR.ctx = { r, reload: async () => { await lgLoad(r, lcRoster(r)); if (S.page === "classroom" && LC.tab === "scores" && $("lc-tab")) lcScores($("lc-tab"), r, lcRoster(r), true); } };
  if (!fresh && (LG.room !== r.id || GR.key !== "room:" + r.id || !GR.data)) {
    t.innerHTML = `<p class="small-note">Loading…</p>`; await lgLoad(r, roster);
    if (S.page !== "classroom" || LC.tab !== "scores" || LC.room !== r.id) return;
  }
  const G = GR.data, { mods, fin, rows } = lgRows(r, roster);
  const pick = rows.filter(x => LG.show === "all" || x[LG.show] || (LG.show === "passed" && x.passedAll));
  const cell = (c, s, q) => !q ? `<td class="gr-c na" title="No quiz for this module yet">·</td>` : !c ? `<td class="gr-c na" title="${esc(q.title)}: not published">·</td>`
    : `<td class="gr-c ${c.off ? (c.pass ? "pass" : "fail") : c.missing ? "miss" : c.open ? "open" : ""}" data-grc="${esc(s.id)}|${q.id}" tabindex="0" role="button" title="${esc(`${q.title}: ${c.off ? qzPct(c.score) + (c.pass ? " passed" : " not passed") : c.missing ? "past due, was due " + qzWhen(c.due) : c.open ? "in progress" : c.due ? "due " + qzWhen(c.due) : "no deadline yet"}${c.atts.length ? ` · ${c.atts.filter(a => a.status === "submitted").length} attempt(s)` : ""}`)}">${c.off ? qzTrunc(c.score) + (c.late ? "<sup>L</sup>" : "") : c.missing ? "Past due" : c.open ? "…" : ""}</td>`;
  const colAvg = get => { const v = rows.map(get).filter(x => x != null); return v.length ? qzPct(v.reduce((a, b) => a + b, 0) / v.length) : "–"; };
  const status = x => x.passedAll ? `<span class="pill ok">Passed</span>` : x.failed ? `<span class="pill hold">Needs retake</span>` : x.missing ? `<span class="pill due">Past due</span>` : `<span class="pill off">In progress</span>`;
  const nLive = mods.filter(q => q && q.status === "published").length + (fin && fin.status === "published" ? 1 : 0);
  t.innerHTML = `<div class="gr-page lg-page">
    ${G.missing ? `<p class="warn-note">Run the Part 8 SQL in Supabase to load scores.</p>` : ""}
    <div class="gr-stats">${[["Students", rows.length], ["Passed", rows.filter(x => x.passedAll).length], ["Needs retake", rows.filter(x => x.failed).length], ["Past due", rows.filter(x => x.missing).length]].map(([l, n]) => `<div class="gr-stat"><small>${l}</small><b>${n}</b></div>`).join("")}</div>
    <div class="mat-tools"><div class="tabs" role="group" aria-label="Show">${LG_SHOW.map(([k, l]) => `<button type="button" data-lgshow="${k}" aria-pressed="${LG.show === k}">${l}</button>`).join("")}</div>
      ${edit ? `<button class="primary" type="button" id="lg-remind"${pick.length ? "" : " disabled"}>Send reminders${LG.sel.size ? ` (${LG.sel.size})` : ""}</button>` : ""}<button class="ghost" type="button" id="lg-dl"${nLive ? "" : ` disabled title="Publish a quiz in this classroom first"`}>Deadlines</button><button class="ghost" type="button" id="lg-csv"${rows.length ? "" : " disabled"}>Export grades</button></div>
    ${!LG.quizzes.length ? `<div class="lc-empty"><b>No quizzes in this classroom yet</b><p>Add module quizzes in the Learning Hub. Once a quiz is published, its scores show here.</p></div>`
      : !nLive ? `<p class="small-note">This classroom's quizzes are still drafts. Publish them in the Learning Hub and their scores show here.</p>` : ""}
    ${nLive && !G.items.length ? `<p class="small-note">No published Program Schedule for this start date, so quizzes have no automatic deadlines. Set them with Deadlines.</p>` : ""}
    <div class="ov-tablewrap gr-scroll"><table class="gr-grid"><thead><tr><th class="gr-name">${edit ? `<input type="checkbox" id="lg-all" aria-label="Tick everyone shown"${pick.length && pick.every(x => LG.sel.has(x.s.id)) ? " checked" : ""}> ` : ""}Student</th>${mods.map((q, i) => `<th title="${esc(q ? q.title + (q.status === "published" ? "" : " (draft)") : "Module " + (i + 1) + ": no quiz yet")}">M${i + 1}</th>`).join("")}<th title="${esc(fin ? fin.title : "No final exam yet")}">Final</th><th>Overall</th><th>Status</th></tr></thead>
      <tbody>${pick.map(x => `<tr><td class="gr-name">${edit ? `<input type="checkbox" data-lgsel="${esc(x.s.id)}" aria-label="Tick ${esc(x.s.first_name)}"${LG.sel.has(x.s.id) ? " checked" : ""}> ` : ""}<button class="doc__name" type="button" data-lgstu="${esc(x.s.id)}" title="See ${esc(x.s.first_name)}'s scores">${esc(x.s.last_name + ", " + x.s.first_name)}</button></td>${x.cells.map((c, i) => cell(c, x.s, mods[i])).join("")}${cell(x.f, x.s, fin)}<td class="gr-avg">${x.avg == null ? "–" : qzPct(x.avg)}<small>${x.n}/17</small></td><td>${status(x)}</td></tr>`).join("")
        || `<tr><td colspan="21" class="small-note">${rows.length ? "No students match." : "No students in this classroom yet."}</td></tr>`}</tbody>
      ${rows.length ? `<tfoot><tr><td class="gr-name">Class average</td>${mods.map((_, i) => `<td>${colAvg(x => x.cells[i] && x.cells[i].off ? x.cells[i].score : null)}</td>`).join("")}<td>${colAvg(x => x.f && x.f.off ? x.f.score : null)}</td><td>${colAvg(x => x.avg)}</td><td></td></tr></tfoot>` : ""}</table></div>
    <p class="small-note">Passing is ${QZ_PASS}% (2 decimals, never rounded up). Overall is the average of the module quizzes taken so far. <sup>L</sup> = submitted after the deadline. Click a score for every attempt, to correct a score or set a student's own deadline; click a name for that student's scores.</p></div>`;
  t.querySelectorAll("[data-lgshow]").forEach(b => b.onclick = () => { LG.show = b.dataset.lgshow; lcScores(t, r, roster, true); });
  t.querySelectorAll("[data-grc]").forEach(td => { const go = () => { const [sid, qid] = td.dataset.grc.split("|"); grAttempts(G.roster.find(s => String(s.id) === sid), LG.quizzes.find(q => q.id === +qid)); }; td.onclick = go; td.onkeydown = e => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); go(); } }; });
  t.querySelectorAll("[data-lgstu]").forEach(b => b.onclick = () => lgStudent(r, rows.find(x => x.s.id === b.dataset.lgstu), mods, fin));
  $("lg-dl").onclick = () => grDeadlines(mods.concat([fin]).filter(q => q && q.status === "published"), edit);
  $("lg-csv").onclick = () => {
    const head = ["Student ID", "Last name", "First name"].concat(mods.map((_, i) => "M" + (i + 1)), ["Final", "Overall", "Quizzes graded", "Status"]);
    const lines = rows.map(x => [x.s.student_code || "", x.s.last_name, x.s.first_name].concat(x.cells.map(c => c && c.off ? qzTrunc(c.score) : c && c.missing ? "Past due" : ""), [x.f && x.f.off ? qzTrunc(x.f.score) : "", x.avg == null ? "" : qzTrunc(x.avg), x.n, x.passedAll ? "Passed" : x.failed ? "Needs retake" : x.missing ? "Past due" : "In progress"]));
    const csv = [head].concat(lines).map(l => l.map(v => /[",\n]/.test(String(v)) ? `"${String(v).replace(/"/g, '""')}"` : v).join(",")).join("\r\n");
    const a = document.createElement("a"); a.href = URL.createObjectURL(new Blob([csv], { type: "text/csv" })); a.download = `Grades ${r.name}.csv`; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  };
  if (!edit) return;
  t.querySelectorAll("[data-lgsel]").forEach(c => c.onchange = () => { if (c.checked) LG.sel.add(c.dataset.lgsel); else LG.sel.delete(c.dataset.lgsel); lcScores(t, r, roster, true); });
  if ($("lg-all")) $("lg-all").onchange = e => { pick.forEach(x => e.target.checked ? LG.sel.add(x.s.id) : LG.sel.delete(x.s.id)); lcScores(t, r, roster, true); };
  $("lg-remind").onclick = () => lgRemind(r, G.roster.filter(s => LG.sel.has(s.id)), pick.map(x => x.s));
}
// One student's scores: every quiz with the official score, attempts, deadline and status, plus the overall grade.
function lgStudent(r, x, mods, fin) {
  if (!x) return;
  const s = x.s, edit = can("training", 2), list = mods.map((q, i) => [q, x.cells[i], "Module " + (i + 1)]).concat(fin ? [[fin, x.f, "Final exam"]] : []).filter(([q]) => q);
  const st = c => !c ? `<span class="pill off">Not published</span>` : c.off ? `<span class="pill ${c.pass ? "ok" : "hold"}">${c.pass ? "Passed" : "Needs retake"}</span>` : c.missing ? `<span class="pill due">Past due</span>` : c.open ? `<span class="pill go">In progress</span>` : `<span class="pill off">Not taken yet</span>`;
  $("layer").innerHTML = `<div class="scrim" data-close="1"></div>
  <div class="drawer" role="dialog" aria-modal="true" aria-labelledby="dh-title">
    <div class="dh"><div><h2 id="dh-title">${esc(s.first_name + " " + s.last_name)}</h2><p>${esc(r.name)} · overall ${x.avg == null ? "–" : qzPct(x.avg)} (${x.n} of 17 module quizzes)${x.f && x.f.off ? ` · final ${qzPct(x.f.score)}` : ""}</p></div><button class="x" type="button" data-close="1" aria-label="Close">×</button></div>
    <div class="db"><section><table class="ws-tpls lg-stu"><thead><tr><th>Quiz</th><th>Official</th><th>Attempts</th><th>Due</th><th>Status</th></tr></thead><tbody>
      ${list.map(([q, c, l]) => `<tr${c ? ` data-lgq="${q.id}" tabindex="0" role="button" class="lg-row"` : ""}><td><b>${esc(l)}</b><br><small>${esc(q.title)}</small></td><td>${c && c.off ? `<b>${qzPct(c.score)}</b>${c.late ? ` <span class="pill due">Late</span>` : ""}` : "–"}</td>
        <td>${c ? c.atts.filter(a => a.status === "submitted").length : "–"}</td><td>${c && c.due ? esc(qzWhen(c.due)) : "–"}</td><td>${st(c)}</td></tr>`).join("") || `<tr><td colspan="5" class="small-note">No quizzes in this classroom yet.</td></tr>`}</tbody></table>
      <p class="small-note">Click a quiz for every attempt, to correct a score or give ${esc(s.first_name)} their own deadline.</p></section></div>
    <div class="df">${edit ? `<button class="primary" type="button" id="lg-one">Remind ${esc(s.first_name)}</button>` : ""}<button class="ghost" type="button" id="lg-rec">Open student record</button><button class="ghost" type="button" data-close="1">Close</button></div></div>`;
  document.querySelectorAll("[data-lgq]").forEach(tr => { const go = () => grAttempts(s, LG.quizzes.find(q => q.id === +tr.dataset.lgq)); tr.onclick = go; tr.onkeydown = e => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); go(); } }; });
  $("lg-rec").onclick = () => openDrawer(s.id, "profile");
  if ($("lg-one")) $("lg-one").onclick = () => lgRemind(r, [s], [s]);
}
// Reminders by email and/or text. Step 1 writes the message; step 2 shows who gets what (each student only sees their own
// quizzes) before anything is sent.
function lgRemind(r, ticked, shown) {
  const one = shown.length === 1, to = () => one ? shown : ($("lr-to") && $("lr-to").value === "shown" ? shown : ticked.length ? ticked : shown);
  const view = LG_SHOW.find(([k]) => k === LG.show);
  $("layer").innerHTML = `<div class="scrim" data-close="1"></div>
  <div class="drawer" role="dialog" aria-modal="true" aria-labelledby="dh-title">
    <div class="dh"><div><h2 id="dh-title">Send quiz reminders</h2><p>${esc(r.name)}</p></div><button class="x" type="button" data-close="1" aria-label="Close">×</button></div>
    <form class="db" autocomplete="off" id="lr-form"><section><div class="fg">
      ${one ? `<div class="f w"><span class="lbl">To</span><p class="small-note">${esc(shown[0].first_name + " " + shown[0].last_name)}</p></div>`
        : ticked.length && ticked.length !== shown.length ? sel("lr-to", "To", "ticked", [["ticked", `Ticked students (${ticked.length})`], ["shown", `Everyone shown: ${view ? view[1] : "All students"} (${shown.length})`]], "w")
        : `<div class="f w"><span class="lbl">To</span><p class="small-note">${shown.length} ${shown.length === 1 ? "student" : "students"}${view && view[0] !== "all" ? ` · ${esc(view[1])}` : ""}</p></div>`}
      ${sel("lr-ch", "Send by", "email", [["email", "Email"], ["sms", "Text message"], ["both", "Email and text"]], "w")}
      <div id="lr-subj-f" class="f w"><label for="lr-subj">Subject</label><input id="lr-subj" value="Your CAL ACE quizzes"></div>
      <div class="f w"><label for="lr-msg">Message <small>({first_name} becomes each student's first name)</small></label><textarea id="lr-msg" rows="4">This is a friendly reminder to keep up with your module quizzes in the Student Portal. You need ${QZ_PASS}% to pass, and you can retake a quiz if you need to.</textarea></div>
      <label class="chk f w"><input type="checkbox" id="lr-sum" checked> Add each student's own quiz summary (what's due, past due or needs a retake)</label>
    </div><p class="small-note">Every message goes to one student and mentions only their own quizzes and scores. Email comes from the Gmail account connected on the Google Cloud page; texts come from the CAL ACE Quo number. Both are recorded in the Logs.</p></section>
    <section id="lr-prev" hidden></section></form>
    <div class="df"><button class="primary" type="button" id="lr-go">Preview</button><button class="ghost" type="button" id="lr-back" hidden>Edit message</button><button class="ghost" type="button" data-close="1">Cancel</button><span class="err" id="save-err" hidden></span></div></div>`;
  const er = $("save-err"), fail = m => { er.hidden = false; er.textContent = m; };
  const body = () => ({ student_ids: to().map(s => s.id), channel: $("lr-ch").value, subject: $("lr-subj").value, message: $("lr-msg").value, summary: $("lr-sum").checked, classroom_id: r.id });
  $("lr-ch").onchange = () => { $("lr-subj-f").hidden = $("lr-ch").value === "sms"; };
  let ready = null;
  const edit = () => { ready = null; $("lr-prev").hidden = true; $("lr-form").querySelector("section").hidden = false; $("lr-go").textContent = "Preview"; $("lr-back").hidden = true; er.hidden = true; };
  $("lr-back").onclick = edit;
  $("lr-go").onclick = async () => {
    const b = $("lr-go"); er.hidden = true;
    if (!ready) {
      if (!to().length) return fail("No students to send to.");
      b.disabled = true; b.textContent = "Checking…";
      try {
        const q = body(), p = await lmsCall("remind", { ...q, preview: true }), ch = q.channel, kind = { failed: "needs retake", missing: "past due", upcoming: "due", open: "open" };
        const reach = x => [ch !== "sms" ? (x.email ? "Email" : `<span class="err-t">no email</span>`) : "", ch !== "email" ? (x.text ? "Text" : `<span class="err-t">no mobile number</span>`) : ""].filter(Boolean).join(" · ");
        const n = p.list.filter(x => (ch === "sms" ? x.text : ch === "email" ? x.email : x.email || x.text)).length;
        $("lr-prev").innerHTML = `<h3>${n} of ${p.list.length} ${p.list.length === 1 ? "student" : "students"} can be reached</h3>
          ${p.skipped ? `<p class="small-note">${p.skipped} not included: withdrawn, dropped or not enrolled in a program with quizzes.</p>` : ""}
          <table class="ws-tpls"><thead><tr><th>Student</th><th>Gets</th><th>About</th></tr></thead><tbody>${p.list.map(x => `<tr><td>${esc(x.name)}</td><td>${reach(x)}</td><td>${x.todo.length ? x.todo.slice(0, 4).map(i => `${esc(i.quiz)}: ${esc(kind[i.state] || i.state)}${i.score != null ? " (" + qzPct(i.score) + ")" : ""}`).join("<br>") + (x.todo.length > 4 ? `<br><small>and ${x.todo.length - 4} more</small>` : "") : `<small>${x.quizzes === 0 ? "No quizzes posted yet" : "All passed so far"}</small>`}</td></tr>`).join("")}</tbody></table>
          ${p.sample ? `<h3>What ${esc(p.list[0].name.split(", ").reverse().join(" "))} gets</h3>${p.sample.email ? `<p class="lr-lbl"><b>Email:</b> ${esc(p.sample.subject)}</p><pre class="lr-sample">${esc(p.sample.email)}</pre>` : ""}${p.sample.text ? `<p class="lr-lbl"><b>Text message</b></p><pre class="lr-sample">${esc(p.sample.text)}</pre>` : ""}${!p.sample.email && !p.sample.text && p.sample.summary ? `<pre class="lr-sample">${esc(p.sample.summary)}</pre>` : ""}` : ""}`;
        $("lr-form").querySelector("section").hidden = true; $("lr-prev").hidden = false; $("lr-back").hidden = false;
        ready = { q, n }; b.disabled = !n; b.textContent = n ? `Send to ${n}` : "No one to send to";
      } catch (e) { b.disabled = false; b.textContent = "Preview"; fail(e.message); }
      return;
    }
    if (!(await askConfirm({ title: `Send to ${ready.n} ${ready.n === 1 ? "student" : "students"}?`, text: ready.q.channel === "email" ? "The emails go out now." : "These go out now. Texts can't be unsent.", ok: "Send" }))) return;
    b.disabled = true; b.textContent = "Sending…";
    try {
      const res = await lmsCall("remind", ready.q);
      closeDrawer(); LG.sel.clear(); if (GR.ctx) GR.ctx.reload();
      toast(`${res.sent} ${res.sent === 1 ? "student" : "students"} reminded.${res.failed.length ? ` ${res.failed.length} not sent: ${res.failed.slice(0, 2).join("; ")}${res.failed.length > 2 ? "…" : ""}` : ""}`);
    } catch (e) { b.disabled = false; b.textContent = `Send to ${ready.n}`; fail(e.message); }
  };
  setTimeout(() => $("lr-msg").focus(), 50);
}
async function lcMembersTab(t, r, roster) {
  const admin = isAdmin(), key = `${r.cohort_id}|${r.track}`;
  if (LC.sched[key] === undefined) {
    t.innerHTML = `<p class="small-note">Loading…</p>`;
    const { data } = await sb.from("program_schedules").select("published").eq("cohort_id", r.cohort_id).eq("track", r.track).maybeSingle();
    LC.sched[key] = [...new Set(((data && data.published) || []).map(i => i.instructor).filter(Boolean))];
    if (S.page !== "classroom" || LC.tab !== "members") return;
  }
  const mine = (LC.members || []).filter(m => m.classroom_id === r.id);
  const added = mine.filter(m => m.kind === "student" && !m.removed_at), insts = mine.filter(m => m.kind === "instructor" && !m.removed_at);
  const sorted = roster.slice().sort((a, b) => a.last_name.localeCompare(b.last_name) || a.first_name.localeCompare(b.first_name));
  t.innerHTML = `<div class="ws-card"><div class="ws-check-h"><div><h3>Instructors · ${LC.sched[key].length + insts.length}</h3><p class="small-note">From this start date's published Program Schedule, plus anyone added to this classroom.</p></div>${admin ? `<button class="ghost" type="button" id="lm-addi">+ Add Instructor</button>` : ""}</div>
      <ul class="mem-list">${LC.sched[key].map(n => `<li><span class="mem-av">${esc(n.slice(0, 1))}</span><span><b>${esc(n)}</b><small>On the Program Schedule</small></span><span class="pill ok">From schedule</span></li>`).join("")}
        ${insts.map(m => `<li><span class="mem-av">${esc(m.name.slice(0, 1))}</span><span><b>${esc(m.name)}</b><small>${m.email ? esc(m.email) + " · " : ""}added by ${esc(m.added_by)}: ${esc(m.reason)}</small></span><span class="pill go">Added by hand</span>${admin ? `<button class="lnk danger" type="button" data-lmrm="${m.id}">Remove</button>` : ""}</li>`).join("")}</ul>
      ${LC.sched[key].length + insts.length ? "" : `<p class="small-note">No instructors yet.</p>`}</div>
    <div class="ws-card"><div class="ws-check-h"><div><h3>Students · ${sorted.length}</h3><p class="small-note">Paid, active students on this start date, schedule and site, kept in step with enrollment. A student added by hand also shows in the gradebook.</p></div>${admin ? `<button class="ghost" type="button" id="lm-adds">+ Add Student</button>` : ""}</div>
      ${sorted.length ? `<table class="ws-tpls mem-tbl"><thead><tr><th>Student</th><th>Student ID</th><th>Email</th><th>Clinical site</th><th></th></tr></thead><tbody>${sorted.map(s => { const m = added.find(x => x.student_id === s.id);
        return `<tr><td><button class="doc__name" type="button" data-bstu="${esc(s.id)}">${esc(s.last_name + ", " + s.first_name)}</button>${m ? ` <span class="pill go" title="${esc("Added by " + m.added_by + ": " + m.reason)}">Added by hand</span>` : ""}</td><td>${esc(s.student_code || "")}</td><td>${s.email ? `<a href="mailto:${esc(s.email)}">${esc(s.email)}</a>` : ""}</td><td>${esc((siteOf(s) || {}).name || "")}</td>
          <td>${m && admin ? `<button class="lnk danger" type="button" data-lmrm="${m.id}">Remove</button>` : ""}</td></tr>`; }).join("")}</tbody></table>` : `<p class="small-note">No students yet. They appear as they enroll and pay, or add one by hand.</p>`}</div>`;
  if (!admin) return;
  t.querySelectorAll("[data-lmrm]").forEach(b => b.onclick = async () => {
    const m = LC.members.find(x => x.id === +b.dataset.lmrm);
    const why = await askText({ title: "Remove from this classroom?", text: m.kind === "student" ? "They stop showing in this classroom. Their scores and attendance are kept." : "They stop showing as an instructor here.", ok: "Remove", danger: true }); if (!why) return;
    const { error } = await sb.from("lms_members").update({ removed_at: new Date().toISOString(), removed_reason: why }).eq("id", m.id); if (error) return toast(errText(error));
    await lcLoad(true); S.lmsMembers = null; renderClassroom(); toast("Removed. It's in the log.");
  });
  $("lm-addi").onclick = () => lcMemberDrawer(r, "instructor", roster);
  $("lm-adds").onclick = () => lcMemberDrawer(r, "student", roster);
}
function lcMemberDrawer(r, kind, roster) {
  const isS = kind === "student", inRoster = new Set(roster.map(s => s.id));
  const pool = S.students.filter(s => !inRoster.has(s.id) && !s.withdrawn && !s.dropped).sort((a, b) => a.last_name.localeCompare(b.last_name) || a.first_name.localeCompare(b.first_name));
  const names = [...new Set((S.events || []).map(e => e.instructor).concat(LC.sched[`${r.cohort_id}|${r.track}`] || []).filter(Boolean))].sort();
  $("layer").innerHTML = `<div class="scrim" data-close="1"></div>
  <div class="drawer" role="dialog" aria-modal="true" aria-labelledby="dh-title">
    <div class="dh"><div><h2 id="dh-title">Add ${isS ? "a student" : "an instructor"}</h2><p>${esc(r.name)} · ${esc(lcSiteName(r.site_id))}</p></div><button class="x" type="button" data-close="1" aria-label="Close">×</button></div>
    <form class="db" autocomplete="off"><section><div class="fg">
      ${isS ? `<div class="f w"><label for="mm-q">Find the student</label><input id="mm-q" type="search" placeholder="Type a name"><select id="mm-s" size="8" class="mem-pick">${pool.slice(0, 600).map(s => `<option value="${esc(s.id)}">${esc(s.last_name + ", " + s.first_name)}${s.cohort_id ? " · " + esc(fmtDate((S.cohorts.find(c => c.id === s.cohort_id) || {}).start_date || "")) : ""}</option>`).join("")}</select></div>`
        : `<div class="f"><label for="mm-name">Name</label><input id="mm-name" list="mm-names"><datalist id="mm-names">${names.map(n => `<option value="${esc(n)}">`).join("")}</datalist></div>${field("mm-email", "Email (optional)", "", "email")}`}
      <div class="f w"><label for="mm-why">Reason (kept in the log)</label><input id="mm-why" placeholder="${isS ? "For example: transferred from the Oct 6 start date" : "For example: covering clinicals this week"}"></div>
    </div></section></form>
    <div class="df"><button class="primary" type="button" id="mm-save">Add</button><button class="ghost" type="button" data-close="1">Cancel</button><span class="err" id="save-err" hidden></span></div></div>`;
  if (isS) $("mm-q").oninput = () => { const q = $("mm-q").value.toLowerCase(); [...$("mm-s").options].forEach(o => o.hidden = !!q && !o.textContent.toLowerCase().includes(q)); };
  $("mm-save").onclick = async () => {
    const fail = m => { const e = $("save-err"); e.hidden = false; e.textContent = m; };
    const why = $("mm-why").value.trim(); if (!why) return fail("Add the reason.");
    const row = { cohort_id: r.cohort_id, track: r.track === "in_person" ? null : r.track, classroom_id: r.id, kind, reason: why };
    if (isS) { row.student_id = $("mm-s").value; if (!row.student_id) return fail("Pick the student."); }
    else { row.name = $("mm-name").value.trim(); row.email = $("mm-email").value.trim() || null; if (!row.name) return fail("Enter the instructor's name."); }
    const { error } = await sb.from("lms_members").insert(row); if (error) return fail(errText(error));
    closeDrawer(); await lcLoad(true); S.lmsMembers = null; renderClassroom(); toast(`${isS ? "Student" : "Instructor"} added. It's in the log.`);
  };
  setTimeout(() => (isS ? $("mm-q") : $("mm-name")).focus(), 50);
}

// A Library program's own page: its Learning Hub, the template every new classroom copies.
async function renderLProgram() {
  const w = $("wrap"); if (!w || S.page !== "lprogram") return;
  if (!LC.programs) { w.innerHTML = `<div class="lc-page"><p class="small-note">Loading…</p></div>`; await lcLoad(); if (S.page !== "lprogram") return; }
  if (!LC.prog) { try { LC.prog = +localStorage.getItem("calace.lcprog") || null; } catch (e) {} }
  const p = lcProg(LC.prog); if (!p || LC.missing) { S.page = "library"; return render(); }
  const n = LC.rooms.filter(r => r.program_id === p.id && r.status !== "trash").length;
  w.innerHTML = `<div class="lc-page">${lcSubnav("library")}
    <button type="button" class="lnk lc-back" id="lc-back">← Library</button>
    <header class="lc-hero" style="--c:${esc(p.color)}"><div><span class="lc-kicker">${esc(lcProgLabel(p))} · Library program</span><h2>${esc(p.name)}</h2>
      <p>${esc(p.description || "")}${p.description ? " · " : ""}${n} ${n === 1 ? "classroom" : "classrooms"}. New classrooms copy this curriculum; changes here don't reach classrooms that already exist.</p></div>
      ${isAdmin() ? `<div class="lc-actions"><button type="button" class="ghost" id="lc-pedit">Edit program</button><button type="button" class="ghost" id="lc-pcol">Color</button></div>` : ""}</header>
    <div id="lc-tab" class="lc-tabbody" style="--c:${esc(((S.page === "lprogram" ? lcProg(LC.prog) : lcRoom(LC.room)) || {}).color || "#117361")}"></div></div>`;
  lcWireSubnav(w);
  $("lc-back").onclick = () => { QZ.ed = null; S.page = "library"; render(); routeAnim(); };
  if ($("lc-pedit")) { $("lc-pedit").onclick = () => lcProgramDrawer(p); $("lc-pcol").onclick = () => lcColorDrawer("lms_programs", p); }
  lhRender($("lc-tab"), { program_id: p.id }, () => { if (S.page === "lprogram") renderLProgram(); });
}
/* ---------------- LMS v2 · Part 2: the Learning Hub ----------------
   The same hub serves a Library program (the template) and a classroom (its own independent copy).
   Topics (modules) expand to show compact resource cards. Topic ⋯: Rename, Add learning resource, Move up/down, Delete
   (when empty). Resource ⋯: Edit, Delete, Copy link, Move up/down. Quizzes are resources too and open the quiz builder.
   Preview as Student shows only what students would see (published, or scheduled and already showing). */
const LH = { key: "", owner: null, topics: [], res: [], quizzes: [], qn: {}, open: new Set(), preview: false, missing: false };
const LH_KINDS = { slides: ["Presentation", "laptop", "#c2410c"], reading: ["Learning material", "book", "#117361"], video: ["Video", "play", "#b42318"], lesson: ["Lesson", "sparkle", "#6b46c1"],
  link: ["Web link", "link", "#265ee3"], file: ["File", "file", "#475569"], quiz: ["Assessment", "award", "#183b50"] };
const lhKeyOf = o => o.classroom_id ? `c${o.classroom_id}` : `p${o.program_id}`;
const lhLive = x => x.status === "published" || (x.status === "scheduled" && x.publish_at && new Date(x.publish_at) <= new Date());
const lhOwnerQ = (q, o) => o.classroom_id ? q.eq("classroom_id", o.classroom_id) : q.eq("program_id", o.program_id);
async function lhLoad(owner, force) {
  const key = lhKeyOf(owner); if (!force && LH.key === key) return;
  const qq = owner.classroom_id ? sb.from("quizzes").select("*").eq("classroom_id", owner.classroom_id) : sb.from("quizzes").select("*").eq("lms_program_id", owner.program_id);
  const [t, r, q] = await Promise.all([lhOwnerQ(sb.from("lms_topics").select("*"), owner).order("sort").order("id"), lhOwnerQ(sb.from("lms_resources").select("*"), owner).order("sort").order("id"), qq]);
  LH.missing = !!(t.error || r.error); LH.topics = t.data || []; LH.res = r.data || []; LH.quizzes = q.data || [];
  const ids = LH.quizzes.map(x => x.id); LH.qn = {};
  if (ids.length) { const { data } = await sb.from("quiz_questions").select("quiz_id, points").in("quiz_id", ids); (data || []).forEach(x => { const c = LH.qn[x.quiz_id] || (LH.qn[x.quiz_id] = { n: 0, pts: 0 }); c.n++; c.pts += num(x.points); }); }
  if (LH.key !== key) { LH.open = new Set(); LH.preview = false; }
  LH.key = key; LH.owner = owner;
}
const lhOwnerRow = o => o.classroom_id ? { classroom_id: o.classroom_id } : { program_id: o.program_id };
const lhProgramKind = o => { const p = o.classroom_id ? lcProg((lcRoom(o.classroom_id) || {}).program_id) : lcProg(o.program_id); return p && p.program !== "other" ? p.program : "hybrid"; };
// Re-number a list's sort after moving one item.
async function lhReorder(table, list, id, dir) {
  const ids = list.map(x => x.id), i = ids.indexOf(id), j = i + dir; if (i < 0 || j < 0 || j >= ids.length) return;
  [ids[i], ids[j]] = [ids[j], ids[i]];
  const res = await Promise.all(ids.map((x, k) => (list.find(r => r.id === x) || {}).sort === k + 1 ? null : sb.from(table).update({ sort: k + 1 }).eq("id", x)).filter(Boolean));
  const bad = res.find(r => r && r.error); if (bad) toast(errText(bad.error));
}
async function lhOpenRes(x, again) {
  if (x.kind === "quiz") return lhQuiz(x.quiz_id, null, again);
  if (x.url && !x.file_path) { window.open(x.url, "_blank", "noopener"); return; }
  const win = window.open("", "_blank");
  const { data, error } = await sb.storage.from("materials").createSignedUrl(x.file_path, 3600);
  if (error || !data) { if (win) win.close(); toast(errText(error || new Error("Couldn't open the file."))); return; }
  if (win) win.location = data.signedUrl; else window.open(data.signedUrl, "_blank", "noopener");
}
async function lhCopyLink(x) {
  let link = x.url, note = "Link copied.";
  if (x.file_path && !x.url) { const { data, error } = await sb.storage.from("materials").createSignedUrl(x.file_path, 3600); if (error || !data) return toast(errText(error || new Error("Couldn't make a link."))); link = data.signedUrl; note = "Link copied. A file link works for 1 hour."; }
  try { await navigator.clipboard.writeText(link); toast(note); } catch (e) { await askText({ title: "Copy this link", text: "Your browser didn't allow copying. Select the link and copy it.", value: link, rows: 2, ok: "Done", required: false }); }
}
// The hub itself, drawn into `t`. again() re-draws the page it lives on.
async function lhRender(t, owner, again) {
  if (LH.key !== lhKeyOf(owner)) { t.innerHTML = `<p class="small-note">Loading…</p>`; await lhLoad(owner); }
  if (QZ.ed && QZ.ed.ctx && QZ.ed.ctx.key === lhKeyOf(owner)) return qzEditor(t, can("training", 2));
  const ed = can("training", 2) && !LH.preview, pv = LH.preview;
  if (LH.missing) { t.innerHTML = `<div class="lc-empty"><b>The Learning Hub isn't set up yet.</b><p>Run the Learning Hub SQL (migration 53) in Supabase, then reload.</p></div>`; return; }
  const topics = LH.topics, room = owner.classroom_id ? lcRoom(owner.classroom_id) : null;
  const shownRes = tp => LH.res.filter(x => x.topic_id === tp.id && (!pv || (lhLive(x) && (x.kind !== "quiz" || ((LH.quizzes.find(q => q.id === x.quiz_id) || {}).status === "published")))));
  const stat = x => { if (x.kind === "quiz") { const q = LH.quizzes.find(z => z.id === x.quiz_id) || {}; return q.status === "published" ? ["✓ Published", "ok"] : ["Draft", "due"]; }
    return x.status === "draft" ? ["Draft", "due"] : x.status === "scheduled" && !lhLive(x) ? [`Shows ${new Date(x.publish_at).toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })}`, "go"] : ["✓ Published", "ok"]; };
  const sub = x => { if (x.kind === "quiz") { const c = LH.qn[x.quiz_id] || { n: 0, pts: 0 }; return `Assessment · ${c.n} ${c.n === 1 ? "question" : "questions"} · ${+c.pts.toFixed(2)} pts`; } return LH_KINDS[x.kind][0] + (x.file_name ? ` · ${x.file_name}` : x.url ? ` · ${matHost(x.url)}` : ""); };
  const card = x => { const [l, ic, c] = LH_KINDS[x.kind] || LH_KINDS.link, [st, sc] = stat(x);
    return `<div class="lh-res" style="--k:${c}"><button type="button" class="lh-open" data-lhopen="${x.id}"><span class="lh-ic">${icon(ic)}</span><span class="lh-tx"><b>${esc(x.title)}</b><small>${esc(sub(x))}</small>${pv ? "" : `<em class="pill ${sc}">${esc(st)}</em>`}</span></button>${ed ? lcDots(`data-lhrm="${x.id}"`, `Actions for ${x.title}`) : ""}</div>`; };
  const topic = (tp, i) => { const list = shownRes(tp), open = LH.open.has(tp.id), n = list.length;
    return `<section class="lh-topic${open ? " open" : ""}"><div class="lh-th"><button type="button" class="lh-tog" data-lhtog="${tp.id}" aria-expanded="${open}">
        <span class="lh-num">${tp.module ? String(tp.module).padStart(2, "0") : icon(tp.title === "Final Examination" ? "award" : "folder")}</span>
        <span class="lh-tt">${tp.module ? `<small>Module ${String(tp.module).padStart(2, "0")}</small>` : ""}<b>${esc(tp.title)}</b><small>${n} learning ${n === 1 ? "resource" : "resources"}</small></span><span class="lh-chev" aria-hidden="true">▾</span></button>
        ${ed ? lcDots(`data-lhtm="${tp.id}"`, `Actions for ${tp.title}`) : ""}</div>
      ${open ? `<div class="lh-body">${n ? `<div class="lh-grid">${list.map(card).join("")}</div>` : `<p class="small-note">${pv ? "Nothing here for students yet." : "No learning resources yet."}</p>`}
        ${ed ? `<button type="button" class="lh-add" data-lhadd="${tp.id}">＋ Add learning resource</button>` : ""}</div>` : ""}</section>`; };
  const vis = pv ? topics.filter(tp => shownRes(tp).length) : topics;
  t.innerHTML = `<div class="lh">
    <div class="lh-bar"><h3>Learning Hub</h3><div class="lc-actions">
      ${ed ? `<button type="button" class="primary" id="lh-addc" aria-haspopup="menu">+ Add Content ▾</button><button type="button" class="ghost" id="lh-addq">+ Add Quiz</button>` : ""}
      ${can("training", 2) ? `<button type="button" class="ghost" id="lh-pv" aria-pressed="${pv}">${pv ? "Exit student preview" : "Preview as Student"}</button>` : ""}
      ${topics.length ? `<button type="button" class="lnk" id="lh-all">${LH.open.size >= topics.length ? "Collapse all" : "Expand all"}</button>` : ""}</div></div>
    ${pv ? `<p class="lh-pvnote">Previewing as a student: only published resources and quizzes show, without staff menus.</p>` : ""}
    ${vis.length ? vis.map(topic).join("") : `<div class="lc-empty"><b>${pv ? "Students wouldn't see anything yet." : "No topics yet."}</b>${!pv && room ? `<p>Copy the Library program's modules, resources and quizzes into this classroom, or add topics one by one.</p>${ed ? `<button type="button" class="ghost" id="lh-fill">Copy the program's curriculum</button>` : ""}` : !pv ? `<p>Add a topic or module with + Add Content.</p>` : ""}</div>`}
  </div>`;
  t.querySelectorAll("[data-lhtog]").forEach(b => b.onclick = () => { const id = +b.dataset.lhtog; LH.open.has(id) ? LH.open.delete(id) : LH.open.add(id); lhRender(t, owner, again); });
  if ($("lh-all")) $("lh-all").onclick = () => { if (LH.open.size >= topics.length) LH.open.clear(); else topics.forEach(tp => LH.open.add(tp.id)); lhRender(t, owner, again); };
  if ($("lh-pv")) $("lh-pv").onclick = () => { LH.preview = !LH.preview; if (LH.preview) topics.forEach(tp => LH.open.add(tp.id)); lhRender(t, owner, again); };
  t.querySelectorAll("[data-lhopen]").forEach(b => b.onclick = () => lhOpenRes(LH.res.find(x => x.id === +b.dataset.lhopen), again));
  const reload = async msg => { await lhLoad(owner, true); again(); if (msg) toast(msg); };
  if ($("lh-fill")) $("lh-fill").onclick = async () => {
    if (!(await askConfirm({ title: "Copy the program's curriculum?", text: `Every topic, resource and quiz from ${esc((lcProg(room.program_id) || {}).name || "the program")} is copied into this classroom. The copy is this classroom's own: later edits don't change the Library.`, ok: "Copy" }))) return;
    const { data, error } = await sb.rpc("lms_copy_content", { p_from_program: room.program_id, p_from_classroom: null, p_to_program: null, p_to_classroom: room.id });
    if (error) return toast(errText(error)); await reload(`Copied ${data.topics} topics, ${data.resources} resources and ${data.quizzes} quizzes.`);
  };
  if (!ed) return;
  $("lh-addc").onclick = e => lcMenu(e.currentTarget, [{ label: "Topic or module", run: () => lhTopicDrawer(owner, null, reload) }, { label: "Learning resource", off: !topics.length, run: () => lhResDrawer(owner, null, topics[0].id, reload) }, { label: "Quiz", off: !topics.length, run: () => lhQuiz(null, topics.find(x => x.module) || topics[0], again) }]);
  $("lh-addq").onclick = () => topics.length ? lhQuiz(null, topics.find(x => x.module && !LH.quizzes.some(q => !q.archived && !q.is_final && q.module === x.module)) || topics[0], again) : toast("Add a topic first.");
  t.querySelectorAll("[data-lhadd]").forEach(b => b.onclick = () => lhResDrawer(owner, null, +b.dataset.lhadd, reload));
  t.querySelectorAll("[data-lhtm]").forEach(b => b.onclick = () => {
    const tp = topics.find(x => x.id === +b.dataset.lhtm), i = topics.indexOf(tp), n = LH.res.filter(x => x.topic_id === tp.id).length;
    lcMenu(b, [{ label: "Rename topic", run: async () => { const v = await askText({ title: "Rename topic", label: "Topic name", value: tp.title, rows: 1, ok: "Save", need: "Enter a name." }); if (!v) return; const { error } = await sb.from("lms_topics").update({ title: v }).eq("id", tp.id); if (error) return toast(errText(error)); reload("Renamed."); } },
      { label: "Edit module number", run: () => lhTopicDrawer(owner, tp, reload) },
      { label: "Add learning resource", run: () => lhResDrawer(owner, null, tp.id, reload) },
      { label: "Move up", off: i <= 0, run: async () => { await lhReorder("lms_topics", topics, tp.id, -1); reload(); } },
      { label: "Move down", off: i >= topics.length - 1, run: async () => { await lhReorder("lms_topics", topics, tp.id, 1); reload(); } }, "-",
      { label: n ? `Delete topic (move its ${n} ${n === 1 ? "resource" : "resources"} first)` : "Delete topic", danger: true, off: !!n, run: async () => { if (!(await askConfirm({ title: `Delete ${tp.title}?`, text: "The empty topic is removed.", ok: "Delete", danger: true }))) return; const { error } = await sb.from("lms_topics").delete().eq("id", tp.id); if (error) return toast(errText(error)); reload("Topic deleted."); } }]);
  });
  t.querySelectorAll("[data-lhrm]").forEach(b => b.onclick = () => {
    const x = LH.res.find(r => r.id === +b.dataset.lhrm), sib = LH.res.filter(r => r.topic_id === x.topic_id), i = sib.indexOf(x);
    lcMenu(b, [{ label: x.kind === "quiz" ? "Edit quiz" : "Edit", run: () => x.kind === "quiz" ? lhQuiz(x.quiz_id, null, again) : lhResDrawer(owner, x, x.topic_id, reload) },
      { label: "Copy link", off: x.kind === "quiz", run: () => lhCopyLink(x) },
      { label: "Move up", off: i <= 0, run: async () => { await lhReorder("lms_resources", sib, x.id, -1); reload(); } },
      { label: "Move down", off: i >= sib.length - 1, run: async () => { await lhReorder("lms_resources", sib, x.id, 1); reload(); } }, "-",
      { label: "Delete", danger: true, run: () => lhDelete(x, reload) }]);
  });
}
async function lhDelete(x, reload) {
  if (x.kind === "quiz") {
    const q = LH.quizzes.find(z => z.id === x.quiz_id) || {};
    const { count } = await sb.from("quiz_attempts").select("id", { count: "exact", head: true }).eq("quiz_id", x.quiz_id);
    if (count) {
      if (!(await askConfirm({ title: `Retire ${q.title || x.title}?`, text: `Students have taken it ${count} ${count === 1 ? "time" : "times"}. It's kept with their scores but leaves the Learning Hub.`, ok: "Retire quiz", danger: true }))) return;
      const a = await sb.from("quizzes").update({ archived: true, status: "draft" }).eq("id", x.quiz_id); if (a.error) return toast(errText(a.error));
      const b = await sb.from("lms_resources").delete().eq("id", x.id); if (b.error) return toast(errText(b.error));
    } else {
      if (!(await askConfirm({ title: `Delete ${q.title || x.title}?`, text: "The quiz and its questions are deleted. No student has taken it.", ok: "Delete", danger: true }))) return;
      const { error } = await sb.from("quizzes").delete().eq("id", x.quiz_id); if (error) return toast(errText(error));   // its card goes with it
    }
    return reload("Done.");
  }
  if (!(await askConfirm({ title: `Delete ${x.title}?`, text: "It's removed from this Learning Hub only. Other classrooms and the Library keep their own copies.", ok: "Delete", danger: true }))) return;
  const { error } = await sb.from("lms_resources").delete().eq("id", x.id); if (error) return toast(errText(error));
  if (x.file_path) {   // remove the file only when nothing else uses it
    const [a, b] = await Promise.all([sb.from("lms_resources").select("id", { count: "exact", head: true }).eq("file_path", x.file_path), sb.from("materials").select("id", { count: "exact", head: true }).eq("file_path", x.file_path)]);
    if (!a.count && !b.count) await sb.storage.from("materials").remove([x.file_path]);
  }
  reload("Deleted.");
}
function lhTopicDrawer(owner, tp, reload) {
  $("layer").innerHTML = `<div class="scrim" data-close="1"></div>
  <div class="drawer" role="dialog" aria-modal="true" aria-labelledby="dh-title">
    <div class="dh"><div><h2 id="dh-title">${tp ? "Edit topic" : "Add a topic or module"}</h2><p>Topics hold this Learning Hub's resources and quizzes</p></div><button class="x" type="button" data-close="1" aria-label="Close">×</button></div>
    <form class="db" autocomplete="off"><section><div class="fg">
      ${field("lt-title", "Topic name", tp ? tp.title : "", "text", "w")}
      ${field("lt-mod", "Module number (optional, 1 to 99)", tp && tp.module ? tp.module : "", "number")}
    </div><p class="small-note">A module number links the topic's quiz to that module in the gradebook (modules 1 to 17 make up the overall grade).</p></section></form>
    <div class="df"><button class="primary" type="button" id="lt-save">${tp ? "Save" : "Add topic"}</button><button class="ghost" type="button" data-close="1">Cancel</button><span class="err" id="save-err" hidden></span></div></div>`;
  $("lt-save").onclick = async () => {
    const fail = m => { const e = $("save-err"); e.hidden = false; e.textContent = m; };
    const title = $("lt-title").value.trim(), mv = $("lt-mod").value.trim(), module = mv ? Math.round(+mv) : null;
    if (!title) return fail("Enter the topic name."); if (mv && !(module >= 1 && module <= 99)) return fail("The module number must be 1 to 99.");
    if (module && LH.topics.some(x => x.module === module && (!tp || x.id !== tp.id))) return fail(`Module ${module} is already used here.`);
    const { error } = tp ? await sb.from("lms_topics").update({ title, module }).eq("id", tp.id)
      : await sb.from("lms_topics").insert({ ...lhOwnerRow(owner), title, module, sort: Math.max(0, ...LH.topics.map(x => x.sort)) + 1 });
    if (error) return fail(errText(error));
    closeDrawer(); reload(tp ? "Saved." : "Topic added.");
  };
  setTimeout(() => $("lt-title").focus(), 50);
}
function lhResDrawer(owner, x, topicId, reload) {
  const isNew = !x, kinds = Object.entries(LH_KINDS).filter(([k]) => k !== "quiz" && k !== "file");
  const st = { up: !!(x && x.file_path) };
  const pt = d => d ? new Date(d).toLocaleString("sv-SE", { timeZone: "America/Los_Angeles" }).slice(0, 16).replace(" ", "T") : "";
  $("layer").innerHTML = `<div class="scrim" data-close="1"></div>
  <div class="drawer" role="dialog" aria-modal="true" aria-labelledby="dh-title">
    <div class="dh"><div><h2 id="dh-title">${isNew ? "Add learning resource" : "Edit learning resource"}</h2><p>${esc((LH.topics.find(t => t.id === topicId) || {}).title || "")}</p></div><button class="x" type="button" data-close="1" aria-label="Close">×</button></div>
    <form class="db" autocomplete="off"><section><div class="fg">
      ${field("lr2-title", "Title", x ? x.title : "", "text", "w")}
      ${sel("lr2-kind", "Type", x ? (x.kind === "file" ? "reading" : x.kind) : "slides", kinds.map(([k, v]) => [k, v[0]]))}
      ${sel("lr2-topic", "Topic", topicId, LH.topics.map(t => [t.id, (t.module ? `Module ${t.module}: ` : "") + t.title]))}
      <div class="f w"><span class="lbl">Where it is</span><div class="tabs" role="group"><button type="button" data-src="link" aria-pressed="${!st.up}">Link (Google Drive, YouTube, web)</button><button type="button" data-src="file" aria-pressed="${st.up}">Upload a file</button></div></div>
      <div class="f w" id="lr2-urlf"${st.up ? " hidden" : ""}><label for="lr2-url">Link</label><input id="lr2-url" type="url" placeholder="https://" value="${esc(x && x.url || "")}"></div>
      <div class="f w" id="lr2-filef"${st.up ? "" : " hidden"}><label for="lr2-file">File (up to 25 MB)${x && x.file_name ? ` <small>now: ${esc(x.file_name)}</small>` : ""}</label><input id="lr2-file" type="file"></div>
      <div class="f w"><label for="lr2-desc">Description (optional)</label><textarea id="lr2-desc" rows="2">${esc(x && x.description || "")}</textarea></div>
      ${sel("lr2-st", "Students see it", x ? x.status : "draft", [["draft", "Not yet (draft)"], ["published", "Now (published)"], ["scheduled", "From a date and time"]])}
      <div class="f" id="lr2-atf"${x && x.status === "scheduled" ? "" : " hidden"}><label for="lr2-at">Show from (Pacific)</label><input id="lr2-at" type="datetime-local" value="${esc(pt(x && x.publish_at))}"></div>
    </div></section></form>
    <div class="df"><button class="primary" type="button" id="lr2-save">${isNew ? "Add" : "Save"}</button><button class="ghost" type="button" data-close="1">Cancel</button><span class="err" id="save-err" hidden></span></div></div>`;
  document.querySelectorAll("[data-src]").forEach(b => b.onclick = () => { st.up = b.dataset.src === "file"; document.querySelectorAll("[data-src]").forEach(y => y.setAttribute("aria-pressed", String(y === b))); $("lr2-urlf").hidden = st.up; $("lr2-filef").hidden = !st.up; });
  $("lr2-st").onchange = e => { $("lr2-atf").hidden = e.target.value !== "scheduled"; };
  $("lr2-save").onclick = async () => {
    const fail = m => { const e = $("save-err"); e.hidden = false; e.textContent = m; b.disabled = false; b.textContent = isNew ? "Add" : "Save"; };
    const b = $("lr2-save"), title = $("lr2-title").value.trim(), status = $("lr2-st").value, file = $("lr2-file").files[0];
    if (!title) return fail("Enter a title.");
    const row = { title, kind: $("lr2-kind").value, topic_id: +$("lr2-topic").value, description: $("lr2-desc").value.trim() || null, status, publish_at: null };
    if (status === "scheduled") { const v = $("lr2-at").value; if (!v) return fail("Pick when students start seeing it."); row.publish_at = ptISO(v.slice(0, 10), v.slice(11, 16)); }
    let oldPath = null;
    if (st.up) {
      if (!file && !(x && x.file_path)) return fail("Choose a file.");
      if (file && file.size > 26214400) return fail("That file is over 25 MB. Share it from Google Drive as a link instead.");
    } else { const u = $("lr2-url").value.trim(); if (!/^https?:\/\/\S+$/i.test(u)) return fail("Enter a link that starts with https://"); row.url = u; row.file_path = row.file_name = row.file_size = null; if (x && x.file_path) oldPath = x.file_path; }
    b.disabled = true; b.textContent = "Saving…";
    try {
      if (st.up && file) {
        const path = `lms/${lhKeyOf(owner)}/${Date.now()}-${file.name.replace(/[^\w.\-]+/g, "_").slice(-80)}`;
        const up = await sb.storage.from("materials").upload(path, file, { contentType: file.type || "application/octet-stream" }); if (up.error) throw up.error;
        if (x && x.file_path) oldPath = x.file_path; Object.assign(row, { file_path: path, file_name: file.name, file_size: file.size, url: null });
      }
      if (isNew) row.sort = Math.max(0, ...LH.res.filter(r => r.topic_id === row.topic_id).map(r => r.sort)) + 1;
      else if (row.topic_id !== x.topic_id) row.sort = Math.max(0, ...LH.res.filter(r => r.topic_id === row.topic_id).map(r => r.sort)) + 1;
      const { error } = isNew ? await sb.from("lms_resources").insert({ ...lhOwnerRow(owner), ...row }) : await sb.from("lms_resources").update(row).eq("id", x.id);
      if (error) { if (row.file_path && (!x || row.file_path !== x.file_path)) await sb.storage.from("materials").remove([row.file_path]); throw error; }
      if (oldPath) { const [a, c] = await Promise.all([sb.from("lms_resources").select("id", { count: "exact", head: true }).eq("file_path", oldPath), sb.from("materials").select("id", { count: "exact", head: true }).eq("file_path", oldPath)]); if (!a.count && !c.count) await sb.storage.from("materials").remove([oldPath]); }
      LH.open.add(row.topic_id); closeDrawer(); reload(isNew ? "Added." : "Saved.");
    } catch (e) { fail(errText(e)); }
  };
  setTimeout(() => $("lr2-title").focus(), 50);
}
// Open the quiz builder for a v2 quiz (or a new one in a topic).
async function lhQuiz(id, topic, again) {
  const owner = LH.owner, key = lhKeyOf(owner);
  const ctx = { key, owner, program: lhProgramKind(owner), back: "Back to the Learning Hub", redraw: again,
    topics: LH.topics, close: () => { QZ.ed = null; again(); },
    saved: async (qid, qz, isNew, topicId) => {
      if (isNew) { const sort = Math.max(0, ...LH.res.filter(r => r.topic_id === topicId).map(r => r.sort)) + 1;
        const { error } = await sb.from("lms_resources").insert({ ...lhOwnerRow(owner), topic_id: topicId, kind: "quiz", quiz_id: qid, title: qz.title, status: qz.status === "published" ? "published" : "draft", sort }); if (error) throw error; }
      else { const { error } = await sb.from("lms_resources").update({ title: qz.title, status: qz.status === "published" ? "published" : "draft", ...(topicId ? { topic_id: topicId } : {}) }).eq("quiz_id", qid); if (error) throw error; }
      LH.open.add(topicId); await lhLoad(owner, true);
    } };
  if (id) {
    const qz = LH.quizzes.find(x => x.id === id); const { data, error } = await sb.from("quiz_questions").select("*").eq("quiz_id", id).order("seq").order("id");
    if (error) return toast(errText(error));
    const r = LH.res.find(x => x.quiz_id === id);
    QZ.ed = { quiz: { ...qz }, topic_id: r ? r.topic_id : null, qs: (data || []).map(x => ({ id: x.id, prompt: x.prompt, choices: [...x.choices], answer: x.answer, points: num(x.points) || 1, feedback: x.feedback || "" })), removed: [], ctx };
  } else {
    const mod = topic && topic.module, fin = !mod && /final/i.test((topic && topic.title) || "");
    QZ.ed = { quiz: { program: ctx.program, module: mod || null, is_final: fin, title: fin ? "Final Examination" : mod ? `Module ${mod} Quiz: ${topic.title}` : `${(topic && topic.title) || "New"} Quiz`, instructions: "", time_limit_min: null, shuffle: true, show_answers: "after_due", status: "draft" }, topic_id: topic ? topic.id : null, qs: [], removed: [], ctx };
  }
  window.scrollTo({ top: 0 }); again();
}

/* ---------------- Academic Workspace (LMS, staff only) ----------------
   Curriculum templates: reusable approved lists of curriculum items numbered by instructional day per kind
   (theory day 1…, clinical day 1…). A start date's Program Schedule applies a template to that start date's
   class days from Class Configuration; staff edit items and instructors, check it, then publish it for students.
   Uses the "Attendance & exams" (training) permission: view to see, edit to change. */
const WS = { tab: "setup", kind: "theory", tpls: null, titems: [], tplOpen: null, sc: null, missing: false };
const WS_HRS = { theory: 60, clin: 100 };
const WS_FORMATS = [["any", "Any schedule"], ["weekday", "Weekday"], ["weekend", "Weekend"], ["in_person", "In-Person"]];
const WS_STATUS = { draft: ["Draft", "due"], approved: ["Approved", "ok"], archived: ["Archived", "off"] };
const wsKind = k => k === "clin" ? "Clinical" : "Theory";
const wsHrs = n => (Math.round(num(n) * 100) / 100).toLocaleString("en-US");
const wsDaysOf = kind => ATTN.days.filter(d => d.kind === kind).map(d => d.day);
// The most hours one class day can hold: the session length (CDPH 276B: theory 4 hours, 9am-1pm or 5pm-9pm;
// weekday clinicals 8 hours, 7am-3:30pm; weekend clinicals 12 hours, 7am-7:30pm). In-person: the program hours
// spread over its days, rounded up to a whole hour.
const WS_DAY_MAX = { theory: { weekday: 4, weekend: 4 }, clin: { weekday: 8, weekend: 12 } };
const wsCap = kind => { const n = wsDaysOf(kind).length; if (!n) return 0; return (WS_DAY_MAX[kind] || {})[ATTN.track] || Math.ceil(WS_HRS[kind] / n); };
const wsSort = (a, b) => a.kind.localeCompare(b.kind) || String(a.day || a.day_no).localeCompare(String(b.day || b.day_no), undefined, { numeric: true }) || a.seq - b.seq || a.id - b.id;
const wsDirty = r => !!r && (!r.published_at || new Date(r.updated_at) - new Date(r.published_at) > 1500);
async function wsLoadTemplates() {
  const [t, i] = await Promise.all([sb.from("curriculum_templates").select("*").order("name").order("version"), sb.from("curriculum_items").select("*")]);
  WS.missing = !!(t.error || i.error); WS.tpls = t.data || []; WS.titems = i.data || [];
}
async function wsLoadSchedule(force) {
  const key = `${ATTN.cohort}|${ATTN.track}`; if (!force && WS.sc && WS.sc.key === key) return WS.sc;
  const { data: row, error } = await sb.from("program_schedules").select("*").eq("cohort_id", ATTN.cohort).eq("track", ATTN.track).maybeSingle();
  if (error) WS.missing = true;
  const { data: items } = row ? await sb.from("program_schedule_items").select("*").eq("schedule_id", row.id) : { data: [] };
  WS.sc = { key, row: row || null, items: (items || []).sort(wsSort) }; return WS.sc;
}
// Problems to fix before publishing (errors) and things worth a look (warnings).
function wsCheck(items) {
  const errors = [], warns = [], days = { theory: new Set(wsDaysOf("theory")), clin: new Set(wsDaysOf("clin")) };
  ["theory", "clin"].forEach(k => {
    const mine = items.filter(i => i.kind === k), sum = mine.reduce((a, i) => a + num(i.hours), 0), cap = wsCap(k);
    if (k === "theory" && mine.length && Math.abs(sum - WS_HRS.theory) > 0.01) errors.push(`Theory items add up to ${wsHrs(sum)} hours; the program needs ${WS_HRS.theory}.`);
    if (k === "clin" && mine.length && Math.abs(sum - WS_HRS.clin) > 0.01) warns.push(`Clinical items add up to ${wsHrs(sum)} hours; the program needs ${WS_HRS.clin}.`);
    const byDay = new Map(); mine.forEach(i => byDay.set(i.day, (byDay.get(i.day) || 0) + num(i.hours)));
    byDay.forEach((h, d) => {
      if (!days[k].has(d)) errors.push(`${fmtDate(d)} isn't a ${wsKind(k).toLowerCase()} day in Class Configuration any more. Move or remove its items.`);
      else if (cap && h > cap + 0.01) errors.push(`${fmtDate(d)}: ${wsHrs(h)} ${wsKind(k).toLowerCase()} hours planned; the day has ${wsHrs(cap)}.`);
    });
    if (k === "theory" && mine.length) { const empty = [...days.theory].filter(d => !byDay.has(d)); if (empty.length) warns.push(`${empty.length} theory ${empty.length === 1 ? "day has" : "days have"} nothing planned: ${empty.slice(0, 4).map(d => fmtDate(d, false)).join(", ")}${empty.length > 4 ? "…" : ""}.`); }
  });
  if (!items.some(i => i.kind === "theory")) errors.push("No theory items yet. Apply a template or add items.");
  const noInst = items.filter(i => !i.instructor).length; if (noInst) warns.push(`${noInst} ${noInst === 1 ? "item has" : "items have"} no instructor.`);
  return { errors, warns };
}
async function renderWorkspace() {
  const w = $("wrap"); if (!w || S.page !== "workspace") return;
  const { coh } = lmsCohorts(), edit = can("training", 2);
  if (!WS.tpls) { w.innerHTML = `<div class="ws-page"><p class="small-note">Loading…</p></div>`; await wsLoadTemplates(); if (S.page !== "workspace") return; }
  await loadAttDays(); const sc = coh ? await wsLoadSchedule() : null; if (S.page !== "workspace") return;
  const tabs = [["setup", "Setup"], ["schedule", "Program Schedule"], ["records", "Student Records"], ["templates", "Curriculum Templates"], ["settings", "Settings"]];
  if (WS.tab === "records" && coh) { if (!RC.data || RC.key !== `${ATTN.cohort}|${ATTN.track}`) w.innerHTML = `<div class="ws-page"><p class="small-note">Loading…</p></div>`; await rcLoad(); if (S.page !== "workspace") return; }
  const body = WS.tab === "settings" ? lmsSettingsView(edit) : WS.tab === "templates" ? (WS.tplOpen ? wsTemplateView(edit) : wsTemplateList(edit)) : !coh ? `<div class="empty bill-empty"><h3>No start date</h3><p>Pick a program with start dates, or add one in Class Configuration.</p></div>`
    : WS.tab === "schedule" ? wsScheduleView(sc, edit) : WS.tab === "records" ? rcView(edit) : wsSetupView(sc, edit);
  w.innerHTML = `<div class="ws-page">
    ${WS.missing ? `<p class="warn-note">Run the Academic Workspace SQL in Supabase to turn on templates and schedules.</p>` : ""}
    ${WS.tab === "templates" || WS.tab === "settings" ? "" : `<div class="att-bar lms-bar">${lmsPicker()}</div>`}
    <div class="tabs ws-tabs" role="group" aria-label="Academic Workspace">${tabs.map(([k, l]) => `<button type="button" data-wstab="${k}" aria-pressed="${WS.tab === k}">${l}</button>`).join("")}</div>
    ${body}</div>`;
  wireLmsPicker(renderWorkspace);
  w.querySelectorAll("[data-wstab]").forEach(b => b.onclick = () => { WS.tab = b.dataset.wstab; WS.tplOpen = null; if (WS.tab === "records") RC.key = ""; renderWorkspace(); });
  w.querySelectorAll("[data-wskind]").forEach(b => b.onclick = () => { WS.kind = b.dataset.wskind; renderWorkspace(); });
  if (WS.tab === "settings") return wireLmsSettings(edit);
  if (WS.tab === "records") return coh ? wireRecords(w, edit) : undefined;
  wireWorkspace(w, sc, edit);
}
// Setup: the start date's checklist.
function wsSetupView(sc, edit) {
  const nT = wsDaysOf("theory").length, nC = wsDaysOf("clin").length, row = sc.row, items = sc.items;
  const chk = items.length ? wsCheck(items) : null, pub = !!row && row.version > 0;
  const steps = [
    [nT > 0, "Import cohort calendar", nT ? `${nT} theory and ${nC} clinical days from Class Configuration.` : "This start date has no class days yet.", nT ? "" : `<button class="ghost" type="button" data-page="classes">Open Class Configuration</button>`],
    [items.length > 0, "Apply curriculum template", row && row.template_name ? `${row.template_name} · ${items.length} items` : items.length ? `${items.length} items` : "No template applied yet.", `<button class="ghost" type="button" data-wsgo="schedule">${items.length ? "Open schedule" : "Choose a template"}</button>`],
    [!!chk && !chk.errors.length, "Review program schedule", !chk ? "Apply a template first." : chk.errors.length ? `${chk.errors.length} ${chk.errors.length === 1 ? "problem" : "problems"} to fix.` : chk.warns.length ? `No problems. ${chk.warns.length} ${chk.warns.length === 1 ? "thing" : "things"} worth a look.` : "No problems found.", items.length ? `<button class="ghost" type="button" data-wsgo="schedule">Review</button>` : ""],
    [null, "Configure quiz deadlines", "Comes with Quizzes and Gradebook.", ""],
    [!!(pub && !wsDirty(row)), "Publish to LMS", pub ? `Version ${row.version} published ${fmtDate(String(row.published_at).slice(0, 10))}${row.published_by ? " by " + row.published_by : ""}${wsDirty(row) ? ". There are changes since then." : "."}` : "Not published yet. Students can't see it.", edit && chk && !chk.errors.length && wsDirty(row) ? `<button class="primary" type="button" id="ws-pub">Publish</button>` : ""],
  ];
  const counted = steps.filter(s => s[0] !== null), done = counted.filter(s => s[0]).length;
  return `<div class="ws-card"><div class="ws-check-h"><div><h3>Cohort setup</h3><p class="small-note">Academic preparation for this start date and schedule.</p></div><b>${done} of ${counted.length}</b></div>
    <div class="ws-prog"><i style="width:${Math.round(done / counted.length * 100)}%"></i></div>
    <ol class="ws-steps">${steps.map(([ok, t, d, act]) => `<li class="${ok === null ? "later" : ok ? "done" : ""}"><span class="ws-dot" aria-hidden="true">${ok ? CHECK : ""}</span><span class="ws-st"><b>${esc(t)}</b><small>${esc(d)}</small></span>${ok === null ? `<span class="pill off">Later</span>` : `<span class="pill ${ok ? "ok" : "off"}">${ok ? "Done" : "Pending"}</span>`}${act}</li>`).join("")}</ol></div>`;
}
// The day blocks shared by the schedule and the template editor.
function wsDayBlock(title, sub, items, cap, add, edit, attr) {
  const sum = items.reduce((a, i) => a + num(i.hours), 0), over = cap && sum > cap + 0.01;
  return `<section class="ws-day"><header><span><b>${esc(title)}</b>${sub ? ` <small>${sub}</small>` : ""}</span>
      <span class="ws-hrs${over ? " over" : cap && Math.abs(sum - cap) < 0.01 ? " full" : ""}">${wsHrs(sum)}${cap ? ` of ${wsHrs(cap)}` : ""} hours</span>
      ${edit ? `<button class="lnk" type="button" ${add}>+ Add item</button>` : ""}</header>
    ${items.length ? `<table class="ws-items"><tbody>${items.map(i => `<tr ${attr}="${i.id}"${edit ? ` tabindex="0" role="button"` : ""}><td class="ws-m">${i.module ? "M" + i.module : ""}</td><td class="ws-code">${esc(i.item_code || "")}</td><td class="ws-topic">${esc(i.topic)}</td><td class="ws-h">${wsHrs(i.hours)} h</td>${i.instructor !== undefined ? `<td class="ws-inst">${esc(i.instructor || "")}</td>` : ""}</tr>`).join("")}</tbody></table>` : `<p class="small-note ws-none">Nothing planned.</p>`}</section>`;
}
function wsKindTabs(nT, nC) {
  return `<div class="tabs ws-kinds" role="group" aria-label="Class type">${[["theory", `Theory · ${nT}`], ["clin", `Clinicals · ${nC}`]].map(([k, l]) => `<button type="button" data-wskind="${k}" aria-pressed="${WS.kind === k}">${l}</button>`).join("")}</div>`;
}
// Program Schedule for the chosen start date and schedule.
function wsScheduleView(sc, edit) {
  const row = sc.row, items = sc.items, prog = ATTN.program;
  const ok = (WS.tpls || []).filter(t => t.status === "approved" && t.program === prog && (t.format === "any" || t.format === ATTN.track));
  const tplPick = (id, label) => ok.length ? `<div class="ws-apply"><select id="${id}" aria-label="Template">${ok.map(t => `<option value="${t.id}"${row && row.template_id === t.id ? " selected" : ""}>${esc(t.name)} · v${t.version}</option>`).join("")}</select><button class="${row ? "ghost" : "primary"}" type="button" id="${id}-go">${label}</button></div>`
    : `<p class="small-note">No approved template for ${esc(lab(PROGRAMS, prog))} yet. Make one under Curriculum Templates and approve it.</p>`;
  if (!row) return `<div class="ws-card"><h3>No Program Schedule yet</h3><p class="small-note">Apply an approved curriculum template: each item goes on the matching class day (theory day 3 → the 3rd theory day of this start date).</p>
    ${edit ? tplPick("ws-tpl", "Apply template") + `<p class="small-note">Or <button class="lnk" type="button" id="ws-empty">start with an empty schedule</button>.</p>` : `<p class="small-note">Ask someone with edit access to set it up.</p>`}</div>`;
  const chk = wsCheck(items), pub = row.version > 0, dirty = wsDirty(row);
  const status = !pub ? `<span class="pill due">Draft · not published</span>` : dirty ? `<span class="pill due">Version ${row.version} published · changes not published</span>` : `<span class="pill ok">Version ${row.version} published</span>`;
  const days = ATTN.days.filter(d => d.kind === WS.kind).map(d => d.day), extra = [...new Set(items.filter(i => i.kind === WS.kind && !days.includes(i.day)).map(i => i.day))];
  const hybridTheory = WS.kind === "theory" && prog === "hybrid";
  const blocks = days.concat(extra).sort().map(d => { const n = days.indexOf(d) + 1, x = new Date(d + "T00:00:00");
    return wsDayBlock(n ? `${wsKind(WS.kind)} day ${n}` : "Not a class day", `${x.toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric", year: "numeric" })}${hybridTheory ? " · AM 9–1 or PM 5–9 (one full session)" : ""}`,
      items.filter(i => i.kind === WS.kind && i.day === d), n ? wsCap(WS.kind) : 0, `data-wsadd="${d}"`, edit, "data-wsi"); }).join("");
  return `<div class="ws-card ws-head"><div class="ws-head-l">${status}<small>${row.template_name ? "From " + esc(row.template_name) : "No template"}${row.updated_by ? ` · last change by ${esc(row.updated_by)}` : ""}</small></div>
      <div class="ws-acts"><button class="ghost" type="button" id="ws-print">Preview / print</button>${edit && !chk.errors.length && dirty ? `<button class="primary" type="button" id="ws-pub">${pub ? "Publish changes" : "Publish"}</button>` : ""}</div></div>
    ${chk.errors.length || chk.warns.length ? `<div class="ws-checks">${chk.errors.map(e => `<p class="ws-err">${esc(e)}</p>`).join("")}${chk.warns.map(e => `<p class="ws-warn">${esc(e)}</p>`).join("")}</div>` : `<p class="ws-good">No problems found.</p>`}
    ${wsKindTabs(items.filter(i => i.kind === "theory").length, items.filter(i => i.kind === "clin").length)}
    ${blocks || `<p class="small-note">This start date has no ${wsKind(WS.kind).toLowerCase()} days.</p>`}
    ${edit ? `<details class="ws-reapply"><summary>Re-apply a template</summary><p class="small-note">Replaces every item on this schedule, including instructors.</p>${tplPick("ws-retpl", "Re-apply")}</details>` : ""}`;
}
function wsTemplateList(edit) {
  const tot = (t, k) => { const it = WS.titems.filter(i => i.template_id === t.id && i.kind === k); return `${wsHrs(it.reduce((a, i) => a + num(i.hours), 0))} h · ${new Set(it.map(i => i.day_no)).size} days`; };
  const list = (WS.tpls || []).slice().sort((a, b) => (a.status === "archived") - (b.status === "archived") || a.name.localeCompare(b.name) || b.version - a.version);
  return `<div class="ws-card"><div class="ws-check-h"><div><h3>Curriculum Templates</h3><p class="small-note">Reusable, approved curriculum: items by theory day and clinical day. Approved templates are locked; make a new version to change one.</p></div>
      ${edit ? `<button class="primary" type="button" id="ws-newtpl">+ New template</button>` : ""}</div>
    ${list.length ? `<table class="ws-tpls tpl-list"><thead><tr><th>Template</th><th>Program</th><th>Schedule</th><th>Status</th><th>Theory</th><th>Clinical</th></tr></thead><tbody>${list.map(t => `<tr data-wstpl="${t.id}" tabindex="0" role="button"><td><b>${esc(t.name)}</b> <small>v${t.version}</small></td><td>${esc(lab(PROGRAMS, t.program))}</td><td>${esc(lab(WS_FORMATS, t.format))}</td><td><span class="pill ${WS_STATUS[t.status][1]}">${WS_STATUS[t.status][0]}</span></td><td>${tot(t, "theory")}</td><td>${tot(t, "clin")}</td></tr>`).join("")}</tbody></table>`
      : `<p class="small-note">No templates yet.${edit ? " Make one, then add its items by hand or paste them from a spreadsheet." : ""}</p>`}</div>`;
}
function wsTemplateView(edit) {
  const t = (WS.tpls || []).find(x => x.id === WS.tplOpen); if (!t) { WS.tplOpen = null; return wsTemplateList(edit); }
  const items = WS.titems.filter(i => i.template_id === t.id).sort(wsSort), draft = t.status === "draft", ed = edit && draft;
  const mine = items.filter(i => i.kind === WS.kind), maxDay = mine.reduce((a, i) => Math.max(a, i.day_no), 0);
  const sum = k => items.filter(i => i.kind === k).reduce((a, i) => a + num(i.hours), 0), nd = k => new Set(items.filter(i => i.kind === k).map(i => i.day_no)).size;
  const blocks = Array.from({ length: maxDay }, (_, n) => wsDayBlock(`${wsKind(WS.kind)} day ${n + 1}`, "", mine.filter(i => i.day_no === n + 1), 0, `data-wstadd="${n + 1}"`, ed, "data-wsti")).join("");
  return `<div class="ws-card ws-head"><div class="ws-head-l"><button class="lnk" type="button" id="ws-back">‹ All templates</button>
      <h3>${esc(t.name)} <small>v${t.version}</small> <span class="pill ${WS_STATUS[t.status][1]}">${WS_STATUS[t.status][0]}</span></h3>
      <small>${esc(lab(PROGRAMS, t.program))} · ${esc(lab(WS_FORMATS, t.format))} · Theory ${wsHrs(sum("theory"))} of ${WS_HRS.theory} hours over ${nd("theory")} days · Clinical ${wsHrs(sum("clin"))} hours over ${nd("clin")} days${t.approved_by ? ` · approved by ${esc(t.approved_by)}` : ""}</small>${t.notes ? `<p class="small-note">${esc(t.notes)}</p>` : ""}</div>
      ${edit ? `<div class="ws-acts">${draft ? `<button class="ghost" type="button" id="ws-import">Paste rows</button><button class="ghost" type="button" id="ws-tedit">Edit details</button><button class="primary" type="button" id="ws-approve">Approve</button>` : `<button class="ghost" type="button" id="ws-newver">Make a new version</button>`}
        <button class="ghost" type="button" id="ws-dup">Duplicate</button>${t.status === "approved" ? `<button class="ghost" type="button" id="ws-archive">Archive</button>` : ""}${draft ? `<button class="danger" type="button" id="ws-tdel">Delete</button>` : ""}</div>` : ""}</div>
    ${!draft ? `<p class="small-note">${t.status === "approved" ? "Approved and locked." : "Archived."} To change it, make a new version.</p>` : ""}
    ${wsKindTabs(nd("theory"), nd("clin"))}
    ${blocks || `<p class="small-note">No ${wsKind(WS.kind).toLowerCase()} items yet.</p>`}
    ${ed ? `<button class="ghost ws-addday" type="button" data-wstadd="${maxDay + 1}">+ Add ${wsKind(WS.kind).toLowerCase()} day ${maxDay + 1}</button>` : ""}`;
}
function wireWorkspace(w, sc, edit) {
  const busy = async (b, fn) => { if (b) b.disabled = true; try { await fn(); } catch (e) { toast(errText(e)); } if (b && b.isConnected) b.disabled = false; };
  const again = async (tpls) => { if (tpls) await wsLoadTemplates(); else await wsLoadSchedule(true); renderWorkspace(); };
  w.querySelectorAll("[data-wsgo]").forEach(b => b.onclick = () => { WS.tab = b.dataset.wsgo; renderWorkspace(); });
  w.querySelectorAll("[data-wstpl]").forEach(r => { const go = () => { WS.tplOpen = +r.dataset.wstpl; WS.kind = "theory"; renderWorkspace(); }; r.onclick = go; r.onkeydown = e => { if (e.key === "Enter") go(); }; });
  if ($("ws-back")) $("ws-back").onclick = () => { WS.tplOpen = null; renderWorkspace(); };
  if ($("ws-print")) $("ws-print").onclick = () => wsPrint(sc);
  if (!edit) return;
  // Schedule: apply / re-apply a template, start empty, publish, add and edit items.
  const apply = async (sel, replace) => { const t = WS.tpls.find(x => x.id === +$(sel).value); if (!t) return;
    if (replace && !(await askConfirm({ title: "Re-apply template?", text: `Every item on this schedule is replaced with ${t.name} v${t.version}, including instructors.`, ok: "Replace items", danger: true }))) return;
    await busy($(sel + "-go"), async () => { const r = await wsApply(t, sc); await again(); toast(r); }); };
  if ($("ws-tpl-go")) $("ws-tpl-go").onclick = () => apply("ws-tpl", false);
  if ($("ws-retpl-go")) $("ws-retpl-go").onclick = () => apply("ws-retpl", true);
  if ($("ws-empty")) $("ws-empty").onclick = () => busy($("ws-empty"), async () => { const { error } = await sb.from("program_schedules").insert({ cohort_id: ATTN.cohort, track: ATTN.track }); if (error) throw error; await again(); });
  if ($("ws-pub")) $("ws-pub").onclick = async () => {
    const row = sc.row, items = sc.items;
    if (!(await askConfirm({ title: row.version ? "Publish changes?" : "Publish schedule?", text: `Students on this start date and schedule will see version ${row.version + 1} in their LMS.`, ok: "Publish" }))) return;
    await busy($("ws-pub"), async () => {
      const snap = items.map(({ kind, day, seq, module, item_code, topic, hours, instructor }) => ({ kind, day, seq, module, item_code, topic, hours: num(hours), instructor }));
      const { error } = await sb.from("program_schedules").update({ version: row.version + 1, published: snap }).eq("id", row.id); if (error) throw error;
      await again(); toast(`Version ${row.version + 1} published. Students can see it now.`); });
  };
  w.querySelectorAll("[data-wsadd]").forEach(b => b.onclick = () => wsItemDrawer({ kind: WS.kind, day: b.dataset.wsadd, hours: "" }, sc));
  w.querySelectorAll("[data-wsi]").forEach(r => { const go = () => wsItemDrawer(sc.items.find(i => i.id === +r.dataset.wsi), sc); r.onclick = go; r.onkeydown = e => { if (e.key === "Enter") go(); }; });
  // Templates: new, edit, approve, version, duplicate, archive, delete, paste rows, items.
  const t = (WS.tpls || []).find(x => x.id === WS.tplOpen);
  if ($("ws-newtpl")) $("ws-newtpl").onclick = () => wsTemplateDrawer(null);
  if ($("ws-tedit")) $("ws-tedit").onclick = () => wsTemplateDrawer(t);
  if ($("ws-import")) $("ws-import").onclick = () => wsImportDrawer(t);
  if ($("ws-approve")) $("ws-approve").onclick = async () => {
    const th = WS.titems.filter(i => i.template_id === t.id && i.kind === "theory").reduce((a, i) => a + num(i.hours), 0);
    if (!(await askConfirm({ title: `Approve ${t.name}?`, text: `${Math.abs(th - WS_HRS.theory) > 0.01 ? `Its theory items add up to ${wsHrs(th)} hours, not ${WS_HRS.theory}. ` : ""}Approved templates are locked and can be applied to start dates.`, ok: "Approve" }))) return;
    await busy($("ws-approve"), async () => { const { error } = await sb.from("curriculum_templates").update({ status: "approved" }).eq("id", t.id); if (error) throw error; await again(true); toast("Template approved."); });
  };
  if ($("ws-archive")) $("ws-archive").onclick = () => busy($("ws-archive"), async () => { const { error } = await sb.from("curriculum_templates").update({ status: "archived" }).eq("id", t.id); if (error) throw error; await again(true); toast("Template archived."); });
  const copy = async (asVersion) => {
    const { data, error } = await sb.from("curriculum_templates").insert({ name: asVersion ? t.name : t.name + " (copy)", program: t.program, format: t.format, notes: t.notes, version: asVersion ? Math.max(...WS.tpls.filter(x => x.name === t.name).map(x => x.version)) + 1 : 1 }).select().single(); if (error) throw error;
    const rows = WS.titems.filter(i => i.template_id === t.id).map(({ kind, day_no, seq, module, item_code, topic, hours }) => ({ template_id: data.id, kind, day_no, seq, module, item_code, topic, hours }));
    for (let i = 0; i < rows.length; i += 500) { const r = await sb.from("curriculum_items").insert(rows.slice(i, i + 500)); if (r.error) throw r.error; }
    WS.tplOpen = data.id; await again(true); toast(asVersion ? `Version ${data.version} made as a draft. Edit it, then approve it.` : "Copied as a new draft.");
  };
  if ($("ws-newver")) $("ws-newver").onclick = () => busy($("ws-newver"), () => copy(true));
  if ($("ws-dup")) $("ws-dup").onclick = () => busy($("ws-dup"), () => copy(false));
  if ($("ws-tdel")) $("ws-tdel").onclick = async () => {
    if (!(await askConfirm({ title: `Delete ${t.name}?`, text: "The draft and all its items are deleted. Schedules already made from it keep their items.", ok: "Delete", danger: true }))) return;
    await busy($("ws-tdel"), async () => { const { error } = await sb.from("curriculum_templates").delete().eq("id", t.id); if (error) throw error; WS.tplOpen = null; await again(true); toast("Template deleted."); });
  };
  if (t && t.status === "draft") {
    w.querySelectorAll("[data-wstadd]").forEach(b => b.onclick = () => wsItemDrawer({ kind: WS.kind, day_no: +b.dataset.wstadd, template_id: t.id, hours: "" }, null));
    w.querySelectorAll("[data-wsti]").forEach(r => { const go = () => wsItemDrawer(WS.titems.find(i => i.id === +r.dataset.wsti), null); r.onclick = go; r.onkeydown = e => { if (e.key === "Enter") go(); }; });
  }
}
// Place a template's items on this start date's class days (theory day n → the nth theory day).
async function wsApply(t, sc) {
  const days = { theory: wsDaysOf("theory"), clin: wsDaysOf("clin") }, src = WS.titems.filter(i => i.template_id === t.id);
  const rows = [], skipped = []; src.forEach(i => { const d = days[i.kind][i.day_no - 1]; if (d) rows.push({ kind: i.kind, day: d, seq: i.seq, module: i.module, item_code: i.item_code, topic: i.topic, hours: i.hours }); else skipped.push(i); });
  let row = sc.row; const name = `${t.name} v${t.version}`;
  if (!row) { const r = await sb.from("program_schedules").insert({ cohort_id: ATTN.cohort, track: ATTN.track, template_id: t.id, template_name: name }).select().single(); if (r.error) throw r.error; row = r.data; }
  else { const r = await sb.from("program_schedules").update({ template_id: t.id, template_name: name }).eq("id", row.id); if (r.error) throw r.error; const d = await sb.from("program_schedule_items").delete().eq("schedule_id", row.id); if (d.error) throw d.error; }
  for (let i = 0; i < rows.length; i += 500) { const r = await sb.from("program_schedule_items").insert(rows.slice(i, i + 500).map(x => ({ ...x, schedule_id: row.id }))); if (r.error) throw r.error; }
  const lost = [...new Set(skipped.map(i => `${wsKind(i.kind).toLowerCase()} day ${i.day_no}`))];
  return `${name} applied: ${rows.length} items placed.${lost.length ? ` ${skipped.length} not placed because this start date has no ${lost.slice(0, 3).join(", ")}${lost.length > 3 ? "…" : ""}.` : ""}`;
}
// Add or change one item: a template item (by day number) or a schedule item (by date, with instructor).
function wsItemDrawer(it, sc) {
  const isTpl = !sc, id = it && it.id, kind = it.kind;
  const dayOpts = isTpl ? null : ATTN.days.filter(d => d.kind === kind).map((d, n) => [d.day, `${wsKind(kind)} day ${n + 1} · ${fmtDate(d.day)}`]);
  if (!isTpl && it.day && !dayOpts.some(o => o[0] === it.day)) dayOpts.unshift([it.day, fmtDate(it.day) + " (not a class day)"]);
  const insts = [...new Set(((sc && sc.items) || []).map(i => i.instructor).concat((S.events || []).map(e => e.instructor)).filter(Boolean))].sort();
  $("layer").innerHTML = `<div class="scrim" data-close="1"></div>
  <div class="drawer" role="dialog" aria-modal="true" aria-labelledby="dh-title">
    <div class="dh"><div><h2 id="dh-title">${id ? "Change item" : "Add item"}</h2><p>${esc(wsKind(kind))}${isTpl ? ` day ${it.day_no}` : it.day ? " · " + esc(fmtDate(it.day)) : ""}</p></div><button class="x" type="button" data-close="1" aria-label="Close">×</button></div>
    <form class="db" id="wsif" autocomplete="off"><section><div class="fg">
      ${isTpl ? field("wi-day", `${wsKind(kind)} day number`, it.day_no, "number") : sel("wi-day", "Class day", it.day, dayOpts)}
      ${field("wi-mod", "Module (1–17)", it.module || "", "number")}
      ${field("wi-code", "Curriculum item (e.g. 13(A1))", it.item_code || "")}
      ${field("wi-hrs", "Hours", it.hours === "" ? "" : wsHrs(it.hours), "number")}
      <div class="f w"><label for="wi-topic">Topic</label><textarea id="wi-topic" rows="3">${esc(it.topic || "")}</textarea></div>
      ${isTpl ? "" : `<div class="f w"><label for="wi-inst">Instructor</label><input id="wi-inst" list="wi-insts" value="${esc(it.instructor || "")}"><datalist id="wi-insts">${insts.map(i => `<option value="${esc(i)}">`).join("")}</datalist></div>`}
      ${field("wi-seq", "Order within the day", it.seq || 0, "number")}
    </div></section></form>
    <div class="df"><button class="primary" type="button" id="wi-save">${id ? "Save changes" : "Add item"}</button><button class="ghost" type="button" data-close="1">Cancel</button>
      ${id ? `<button class="danger" type="button" id="wi-del">Remove</button>` : ""}<span class="err" id="save-err" hidden></span></div></div>`;
  const fail = m => { const e = $("save-err"); e.hidden = false; e.textContent = m; };
  $("wi-hrs").step = "0.25"; $("wi-hrs").min = "0";
  const done = async () => { closeDrawer(); if (isTpl) await wsLoadTemplates(); else await wsLoadSchedule(true); renderWorkspace(); };
  $("wi-save").onclick = async () => {
    const topic = $("wi-topic").value.trim(), hours = num($("wi-hrs").value), mod = $("wi-mod").value ? +$("wi-mod").value : null;
    if (!topic) return fail("Enter the topic."); if (!(hours >= 0) || $("wi-hrs").value === "") return fail("Enter the hours (0 is fine for a non-credit item).");
    if (mod !== null && !(mod >= 1 && mod <= 99)) return fail("Module should be a number like 1 to 17.");
    const row = { kind, topic, hours, module: mod, item_code: $("wi-code").value.trim() || null, seq: +$("wi-seq").value || 0 };
    if (isTpl) { row.day_no = +$("wi-day").value; if (!(row.day_no >= 1)) return fail("Day number starts at 1."); row.template_id = it.template_id; }
    else { row.day = $("wi-day").value; row.instructor = $("wi-inst").value.trim() || null; row.schedule_id = sc.row.id; }
    const tbl = isTpl ? "curriculum_items" : "program_schedule_items";
    $("wi-save").disabled = true;
    const { error } = id ? await sb.from(tbl).update(row).eq("id", id) : await sb.from(tbl).insert(row);
    if (error) { $("wi-save").disabled = false; return fail(errText(error)); }
    await done(); toast(id ? "Item saved." : "Item added.");
  };
  if ($("wi-del")) $("wi-del").onclick = async () => {
    const { error } = await sb.from(isTpl ? "curriculum_items" : "program_schedule_items").delete().eq("id", id);
    if (error) return fail(errText(error)); await done(); toast("Item removed.");
  };
  setTimeout(() => $("wi-topic").focus(), 50);
}
function wsTemplateDrawer(t) {
  const others = (WS.tpls || []).filter(x => x.status !== "archived");
  $("layer").innerHTML = `<div class="scrim" data-close="1"></div>
  <div class="drawer" role="dialog" aria-modal="true" aria-labelledby="dh-title">
    <div class="dh"><div><h2 id="dh-title">${t ? "Template details" : "New curriculum template"}</h2><p>${t ? esc(t.name) + " v" + t.version : "A reusable list of curriculum items by instructional day"}</p></div><button class="x" type="button" data-close="1" aria-label="Close">×</button></div>
    <form class="db" id="wstf" autocomplete="off"><section><div class="fg">
      ${field("wt-name", "Name", t ? t.name : "", "text", "w")}
      ${sel("wt-prog", "Program", t ? t.program : ATTN.program || "hybrid", LMS_PROGRAMS)}
      ${sel("wt-fmt", "Schedule", t ? t.format : "any", WS_FORMATS)}
      ${t ? "" : sel("wt-from", "Start from", "", [["", "Empty"]].concat(others.map(x => [x.id, `Copy of ${x.name} v${x.version}`])), "w")}
      <div class="f w"><label for="wt-notes">Notes <small>(for example: approval reference)</small></label><textarea id="wt-notes" rows="3">${esc(t ? t.notes || "" : "")}</textarea></div>
    </div></section></form>
    <div class="df"><button class="primary" type="button" id="wt-save">${t ? "Save" : "Create template"}</button><button class="ghost" type="button" data-close="1">Cancel</button><span class="err" id="save-err" hidden></span></div></div>`;
  const fail = m => { const e = $("save-err"); e.hidden = false; e.textContent = m; };
  $("wt-save").onclick = async () => {
    const row = { name: $("wt-name").value.trim(), program: $("wt-prog").value, format: $("wt-fmt").value, notes: $("wt-notes").value.trim() || null };
    if (!row.name) return fail("Give the template a name, e.g. CNA Hybrid Weekday.");
    $("wt-save").disabled = true;
    try {
      if (t) { const { error } = await sb.from("curriculum_templates").update(row).eq("id", t.id); if (error) throw error; }
      else {
        const { data, error } = await sb.from("curriculum_templates").insert(row).select().single(); if (error) throw error;
        const from = $("wt-from").value ? +$("wt-from").value : null;
        if (from) { const rows = WS.titems.filter(i => i.template_id === from).map(({ kind, day_no, seq, module, item_code, topic, hours }) => ({ template_id: data.id, kind, day_no, seq, module, item_code, topic, hours }));
          for (let i = 0; i < rows.length; i += 500) { const r = await sb.from("curriculum_items").insert(rows.slice(i, i + 500)); if (r.error) throw r.error; } }
        WS.tplOpen = data.id; WS.kind = "theory";
      }
      closeDrawer(); await wsLoadTemplates(); renderWorkspace(); toast(t ? "Template saved." : "Template created. Add its items next.");
    } catch (e) { $("wt-save").disabled = false; fail(errText(e)); }
  };
  setTimeout(() => $("wt-name").focus(), 50);
}
// Paste rows copied from a spreadsheet: Kind, Day, Module, Item, Topic, Hours (tab- or comma-separated).
function wsParseRows(text) {
  const out = [], bad = [];
  text.split(/\r?\n/).map(l => l.trim()).filter(Boolean).forEach((l, n) => {
    let c = l.includes("\t") ? l.split("\t").map(x => x.trim()) : l.split(",").map(x => x.trim());
    if (!l.includes("\t") && c.length > 6) c = c.slice(0, 4).concat([c.slice(4, -1).join(", "), c[c.length - 1]]);
    const k = (c[0] || "").toLowerCase(), kind = /^(t|theory)$/.test(k) ? "theory" : /^(c|clin|clinical|clinicals)$/.test(k) ? "clin" : null;
    if (n === 0 && !kind && /kind|type/i.test(c[0])) return;   // a header row
    const day_no = parseInt(c[1], 10), module = c[2] ? parseInt(c[2], 10) : null, hours = Number(c[5]);
    if (!kind || !(day_no >= 1) || (c[2] && !(module >= 1)) || !c[4] || !(hours >= 0) || c[5] === "") { bad.push(n + 1); return; }
    out.push({ kind, day_no, module, item_code: c[3] || null, topic: c[4], hours, seq: n });
  });
  return { out, bad };
}
function wsImportDrawer(t) {
  $("layer").innerHTML = `<div class="scrim" data-close="1"></div>
  <div class="drawer" role="dialog" aria-modal="true" aria-labelledby="dh-title">
    <div class="dh"><div><h2 id="dh-title">Paste rows</h2><p>${esc(t.name)} v${t.version}</p></div><button class="x" type="button" data-close="1" aria-label="Close">×</button></div>
    <form class="db" autocomplete="off"><section>
      <p class="small-note">Copy rows from a spreadsheet with these columns, in this order: <b>Kind</b> (Theory or Clinical), <b>Day</b> number, <b>Module</b>, <b>Item</b> code, <b>Topic</b>, <b>Hours</b>. A header row is skipped.</p>
      <div class="f w"><label for="wp-rows">Rows</label><textarea id="wp-rows" rows="12" placeholder="Theory&#9;1&#9;1&#9;1(A)&#9;Introduction to the CNA role&#9;0.5"></textarea></div>
      <p class="small-note" id="wp-sum"></p></section></form>
    <div class="df"><button class="primary" type="button" id="wp-save" disabled>Add items</button><button class="ghost" type="button" data-close="1">Cancel</button><span class="err" id="save-err" hidden></span></div></div>`;
  const upd = () => { const { out, bad } = wsParseRows($("wp-rows").value); $("wp-save").disabled = !out.length || bad.length > 0;
    $("wp-sum").textContent = !out.length && !bad.length ? "" : `${out.length} ${out.length === 1 ? "row" : "rows"} ready (${wsHrs(out.reduce((a, r) => a + r.hours, 0))} hours).${bad.length ? ` Fix line ${bad.slice(0, 5).join(", ")}${bad.length > 5 ? "…" : ""}: each line needs a kind, a day number, a topic and hours.` : ""}`; };
  $("wp-rows").oninput = upd;
  $("wp-save").onclick = async () => {
    const { out } = wsParseRows($("wp-rows").value); $("wp-save").disabled = true;
    try { for (let i = 0; i < out.length; i += 500) { const r = await sb.from("curriculum_items").insert(out.slice(i, i + 500).map(x => ({ ...x, template_id: t.id }))); if (r.error) throw r.error; }
      closeDrawer(); await wsLoadTemplates(); renderWorkspace(); toast(`${out.length} items added.`); }
    catch (e) { $("wp-save").disabled = false; const er = $("save-err"); er.hidden = false; er.textContent = errText(e); }
  };
  setTimeout(() => $("wp-rows").focus(), 50);
}
// A printable Program Schedule (the browser's Print → Save as PDF makes the PDF).
function wsPrint(sc) {
  const coh = S.cohorts.find(c => c.id === ATTN.cohort), row = sc.row, sched = ATTN.program === "in_person" ? "In-Person" : ATTN.track === "weekend" ? "Weekend" : "Weekday";
  const days = ATTN.days.filter(d => d.kind === "theory" || d.kind === "clin");
  const idx = d => days.filter(x => x.kind === d.kind && x.day <= d.day).length;
  const byDay = [...new Set(sc.items.map(i => i.kind + "|" + i.day))].map(k => { const [kind, day] = k.split("|"); return { kind, day }; }).sort((a, b) => a.day.localeCompare(b.day) || a.kind.localeCompare(b.kind));
  const tot = k => wsHrs(sc.items.filter(i => i.kind === k).reduce((a, i) => a + num(i.hours), 0));
  const html = `<!doctype html><html><head><meta charset="utf-8"><title>Program Schedule · ${esc(lab(PROGRAMS, ATTN.program))} ${esc(coh ? fmtDate(coh.start_date) : "")}</title>
  <style>body{font:12px/1.45 Mulish,Segoe UI,Arial,sans-serif;color:#101D30;margin:28px}h1{font-size:20px;margin:0;color:#19335D}h2{font-size:14px;margin:18px 0 6px;color:#0B7C72}
  .meta{color:#5E718D;margin:4px 0 14px}.draft{display:inline-block;border:1px solid #B45309;color:#B45309;border-radius:999px;padding:1px 8px;font-weight:700;font-size:11px}
  table{width:100%;border-collapse:collapse}th,td{border-bottom:1px solid #E0E8F2;padding:5px 6px;text-align:left;vertical-align:top}th{background:#EFF4F9;font-size:11px;text-transform:uppercase;letter-spacing:.04em;color:#5E718D}
  td.h{text-align:right;white-space:nowrap}tr.day td{background:#E2F4F1;font-weight:700;color:#19335D}.foot{margin-top:14px;color:#5E718D}@media print{.noprint{display:none}body{margin:12mm}}</style></head><body>
  <p class="noprint"><button onclick="print()">Print or save as PDF</button></p>
  <h1>CAL ACE Nursing Academy · Program Schedule</h1>
  <p class="meta">${esc(lab(PROGRAMS, ATTN.program))} · ${esc(sched)} · Start date ${esc(coh ? fmtDate(coh.start_date) : "")} · ${row.version ? `Version ${row.version}` : ""}${wsDirty(row) ? ` <span class="draft">${row.version ? "Includes unpublished changes" : "Draft"}</span>` : ""}</p>
  <table><thead><tr><th>Day</th><th>Module</th><th>Item</th><th>Topic</th><th>Instructor</th><th style="text-align:right">Hours</th></tr></thead><tbody>
  ${byDay.map(({ kind, day }) => { const its = sc.items.filter(i => i.kind === kind && i.day === day), x = new Date(day + "T00:00:00");
    return `<tr class="day"><td colspan="5">${esc(wsKind(kind))} day ${idx({ kind, day })} · ${esc(x.toLocaleDateString("en-US", { weekday: "long", month: "long", day: "numeric", year: "numeric" }))}${kind === "theory" && ATTN.program === "hybrid" ? " · AM 9:00–1:00 or PM 5:00–9:00 PT" : ""}</td><td class="h">${wsHrs(its.reduce((a, i) => a + num(i.hours), 0))}</td></tr>`
      + its.map(i => `<tr><td></td><td>${i.module ? "Module " + i.module : ""}</td><td>${esc(i.item_code || "")}</td><td>${esc(i.topic)}</td><td>${esc(i.instructor || "")}</td><td class="h">${wsHrs(i.hours)}</td></tr>`).join(""); }).join("")}
  </tbody></table><p class="foot">Theory ${tot("theory")} hours · Clinical ${tot("clin")} hours${row.template_name ? ` · From ${esc(row.template_name)}` : ""} · Printed ${esc(fmtDate(ISO_TODAY))}</p></body></html>`;
  const win = window.open("", "_blank"); if (!win) { toast("Allow pop-ups for the tracker to preview the schedule."); return; }
  win.document.open(); win.document.write(html); win.document.close();
}

/* ---------------- E276C Student Records (LMS > Academic Workspace > Student Records) ----------------
   The CDPH 276C Individual Student Record, worked out from:
   - the published Program Schedule: which topics were taught on which theory day, their hours and instructor (initials);
   - theory attendance: a present make-up covers the earliest missed theory day before it; Zoom days count once verified;
   - the official quiz scores (Test Scores column) and the overall grade (Final Grade: the average of the 17 module quizzes).
   Ready = every theory hour attended, all 17 module quizzes and the final exam passed. Generate saves a copy of the form
   (Pending signature); an instructor e-signs it and it locks (migration 49). Printed on images of the official form.
   The tracker never stores Social Security numbers, so that box is left for writing by hand. */
const RC = { show: "all", sel: new Set(), key: "", data: null, list: [], missing: false };
const RC_SUBS = { 1: "ABCDE", 2: "ABCD", 3: "ABCDE", 4: "ABCDE", 5: "ABCD", 6: "ABC", 7: "ABC", 8: "ABCDEFGHI", 9: "ABCDEFG", 10: "ABCDEFGH", 11: "ABC", 12: "ABC", 13: ["A1", "A2", "B", "C", "D", "E", "F"], 14: "ABCDEFG", 15: "ABCDE", 16: "ABCDEF", 17: "A" };
const rcSubs = m => [...(RC_SUBS[m] || "")];
const RC_ST = { incomplete: ["Incomplete", "off"], ready: ["Ready", "go"], pending: ["Pending signature", "due"], final: ["Finalized", "ok"] };
// The lettered rows of the form a schedule item covers: "1–5" → A–E, "4" → D, "B–F" → B–F, "A.1" → A1 (module 13).
function rcLetters(mod, code) {
  const c = String(code || "").replace(/\s/g, "").replace(/[–—]/g, "-").toUpperCase(), subs = rcSubs(mod);
  if (mod === 13 && /^A\.?[12]$/.test(c)) return ["A" + c.slice(-1)];
  const L = x => /^\d+$/.test(x) ? String.fromCharCode(64 + +x) : /^[A-Z]$/.test(x) ? x : null, out = [];
  c.split(",").forEach(part => { const [a, b] = part.split("-"), x = L(a || ""), y = b ? L(b) : x; if (!x || !y) return; for (let k = x.charCodeAt(0); k <= y.charCodeAt(0); k++) out.push(String.fromCharCode(k)); });
  return out.filter(l => subs.includes(l));
}
// An instructor's initials from the name typed in the schedule ("Maria L. Santos, RN" → "MS").
const rcIni = n => { const w = String(n || "").split(",")[0].replace(/\b(RN|LVN|BSN|MSN|DSD|CNA|NP)\b\.?/gi, "").split(/[\s.]+/).filter(Boolean); return w.length ? (w[0][0] + (w.length > 1 ? w[w.length - 1][0] : "")).toUpperCase() : ""; };
// The same value written the same way whatever order Postgres keeps the keys in (to see if a saved record still matches).
const rcStable = v => Array.isArray(v) ? "[" + v.map(rcStable).join(",") + "]" : v && typeof v === "object" ? "{" + Object.keys(v).sort().map(k => JSON.stringify(k) + ":" + rcStable(v[k])).join(",") + "}" : JSON.stringify(v === undefined ? null : v);
async function rcLoad(force) {
  const key = `${ATTN.cohort}|${ATTN.track}`; if (!force && RC.key === key && RC.data) return;
  if (!S.lmsMembers) await lmsMembersLoad();
  if (!S.quizzes) await matLoad();
  await loadAttRecs();
  const roster = lmsRoster(ATTN.cohort).sort((a, b) => a.last_name.localeCompare(b.last_name) || a.first_name.localeCompare(b.first_name)), ids = roster.map(s => s.id);
  const [rec, att, sc] = await Promise.all([
    sb.from("e276c_records").select("*").eq("cohort_id", ATTN.cohort).eq("track", ATTN.track),
    ids.length ? pagedRows(() => sb.from("quiz_attempts").select("id, quiz_id, student_id, attempt_no, score, adjusted_score, status").in("student_id", ids).order("id")) : Promise.resolve({ data: [] }),
    sb.from("program_schedules").select("published, version").eq("cohort_id", ATTN.cohort).eq("track", ATTN.track).maybeSingle()]);
  if (RC.key !== key) RC.sel.clear();
  RC.key = key; RC.missing = !!rec.error;
  RC.data = { roster, recs: rec.data || [], atts: att.data || [], items: ((sc.data && sc.data.published) || []).filter(i => i.kind === "theory") };
}
// Everything one student's E276C says, and what still stops it from being Ready.
function rcCompute(s) {
  const D = RC.data, coh = S.cohorts.find(c => c.id === ATTN.cohort), prog = ATTN.program, issues = [];
  const ok = r => r.source !== "zoom" || !!r.verified_at;
  const mine = ATTN.recs.filter(r => r.student_id === s.id && r.status === "present");
  // The day each theory day's topics were completed: that day, or the make-up that covered it.
  const done = {}, missed = [], unver = new Set();
  ATTN.days.filter(d => d.kind === "theory").forEach(({ day }) => { const r = mine.find(x => x.day === day && x.kind === "theory"); if (r && ok(r)) done[day] = day; else { if (r) unver.add(day); missed.push(day); } });
  mine.filter(r => r.kind === "makeup").sort((a, b) => a.day.localeCompare(b.day)).forEach(r => {
    if (!ok(r)) { if (missed.some(d => d < r.day)) unver.add(r.day); return; }
    const i = missed.findIndex(d => d < r.day); if (i >= 0) { unver.delete(missed[i]); done[missed[i]] = r.day; missed.splice(i, 1); }
  });
  const rows = {}, mods = {}; let need = 0, got = 0; const noInst = new Set();
  D.items.forEach(it => {
    const h = num(it.hours), m = +it.module || 0, when = done[it.day]; need += h;
    const M = m ? (mods[m] = mods[m] || { need: 0, got: 0, d: "", i: "" }) : null; if (M) M.need += h;
    if (!when) return;
    got += h; if (!M) return; M.got += h;
    const ini = rcIni(it.instructor); if (!ini) noInst.add(it.day);
    if (when >= M.d) { M.d = when; M.i = ini; }
    rcLetters(m, it.item_code).forEach(l => { const o = rows[m + l]; if (!o || when >= o.d) rows[m + l] = { d: when, i: ini }; });
  });
  const score = q => { if (!q || q.status !== "published") return null; const off = qzOfficial(D.atts.filter(a => a.student_id === s.id && a.quiz_id === q.id && a.status !== "voided")); return off ? qzTrunc(qzEff(off)) : null; };
  const mq = MODULES.map((_, i) => score(qzFind(prog, i + 1, false))), passed = mq.filter(x => x != null && x >= QZ_PASS).length;
  const fq = qzFind(prog, null, true), fs = score(fq), overall = mq.every(x => x != null) ? qzTrunc(mq.reduce((a, b) => a + b, 0) / 17) : null;
  MODULES.forEach((_, i) => { const m = i + 1, M = mods[m], full = !!M && M.got > 0 && M.got >= M.need - 0.001;
    rows["m" + m] = { h: M && M.got ? M.got : null, d: full ? M.d : "", i: full ? M.i : "", t: mq[i] }; });
  const completion = mine.filter(ok).map(r => r.day).sort().pop() || "";
  if (!D.items.length) issues.push("No published Program Schedule for this start date. Publish it in Program Schedule.");
  else if (got < need - 0.001) { const gone = missed.filter(d => d <= ISO_TODAY && !unver.has(d));
    issues.push(`${wsHrs(got)} of ${wsHrs(need)} theory hours attended${gone.length ? ` (missed: ${gone.slice(0, 3).map(d => fmtDate(d, false)).join(", ")}${gone.length > 3 ? "…" : ""})` : ""}.`); }
  if (unver.size) issues.push(`${unver.size} Zoom ${unver.size === 1 ? "day isn't" : "days aren't"} verified yet (Attendance > Verify Attendance).`);
  if (passed < 17) issues.push(`${passed} of 17 module quizzes passed.`);
  if (!fq || fq.status !== "published") issues.push("There's no published final exam yet.");
  else if (fs == null || fs < QZ_PASS) issues.push(fs == null ? "Final exam not taken yet." : `Final exam not passed (${qzPct(fs)}).`);
  if (noInst.size) issues.push(`${noInst.size} theory ${noInst.size === 1 ? "day has" : "days have"} topics with no instructor in the Program Schedule, so there are no initials.`);
  const data = { form: "CDPH 276C (11/18)", name: `${s.first_name} ${s.last_name}`.trim(), start: coh ? coh.start_date : "", completion, final_grade: overall, final_exam: fs, hours: got, program: prog, track: ATTN.track, rows };
  return { s, data, issues, got, need, passed, fs, overall, ready: !issues.length };
}
function rcList() {
  const D = RC.data;
  return D.roster.map(s => { const c = rcCompute(s), rec = D.recs.find(r => r.student_id === s.id) || null;
    return { ...c, rec, st: rec ? rec.status : c.ready ? "ready" : "incomplete", changed: !!rec && rcStable(rec.data) !== rcStable(c.data) }; });
}
function rcView(edit) {
  if (RC.missing) return `<p class="warn-note">Run the Student Records SQL (E276C) in Supabase to turn this on.</p>`;
  const list = RC.list = rcList(), n = k => list.filter(c => c.st === k).length;
  const pick = list.filter(c => RC.show === "all" || c.st === RC.show), tick = list.filter(c => RC.sel.has(c.s.id));
  const nReady = n("ready") + list.filter(c => c.st === "pending" && c.changed && c.ready).length, nSign = (tick.length ? tick : list).filter(c => c.st === "pending" && !c.changed).length;
  const nPrint = (tick.length ? tick : pick).filter(c => c.rec).length, nRemind = (tick.length ? tick : pick).filter(c => c.st === "incomplete").length;
  return `<div class="gr-stats rc-stats">${[["Incomplete", n("incomplete")], ["Ready", n("ready")], ["Pending signature", n("pending")], ["Finalized", n("final")]].map(([l, x]) => `<div class="gr-stat"><small>${l}</small><b>${x}</b></div>`).join("")}</div>
    <div class="mat-tools"><div class="tabs" role="group" aria-label="Show">${[["all", `All · ${list.length}`], ...Object.entries(RC_ST).map(([k, [l]]) => [k, l])].map(([k, l]) => `<button type="button" data-rcshow="${k}" aria-pressed="${RC.show === k}">${l}</button>`).join("")}</div>
      ${edit ? `<button class="primary" type="button" id="rc-gen"${nReady ? "" : " disabled"}>Generate all ready E276C${nReady ? ` (${nReady})` : ""}</button>
        <button class="ghost" type="button" id="rc-sign"${nSign ? "" : " disabled"}>Sign${tick.length ? " ticked" : ""}${nSign ? ` (${nSign})` : ""}</button>
        <button class="ghost" type="button" id="rc-remind"${nRemind ? "" : " disabled"}>Send reminders${nRemind ? ` (${nRemind})` : ""}</button>` : ""}
      <button class="ghost" type="button" id="rc-print"${nPrint ? "" : " disabled"}>Print${nPrint ? ` (${nPrint})` : ""}</button></div>
    <div class="ov-tablewrap gr-scroll"><table class="gr-grid rc-grid"><thead><tr><th class="gr-name">${edit ? `<input type="checkbox" id="rc-all" aria-label="Tick everyone shown"${pick.length && pick.every(c => RC.sel.has(c.s.id)) ? " checked" : ""}> ` : ""}Student</th><th>Theory hours</th><th>Module quizzes</th><th>Final exam</th><th>Final grade</th><th>Record status</th></tr></thead>
      <tbody>${pick.map(c => `<tr><td class="gr-name">${edit ? `<input type="checkbox" data-rcsel="${esc(c.s.id)}" aria-label="Tick ${esc(c.s.first_name)}"${RC.sel.has(c.s.id) ? " checked" : ""}> ` : ""}<button class="doc__name" type="button" data-rcopen="${esc(c.s.id)}">${esc(c.s.last_name + ", " + c.s.first_name)}</button></td>
        <td class="${c.got >= c.need - 0.001 && c.need ? "pass" : ""}">${wsHrs(c.got)} / ${wsHrs(c.need || WS_HRS.theory)}</td><td class="${c.passed === 17 ? "pass" : ""}">${c.passed} / 17</td>
        <td class="${c.fs != null ? (c.fs >= QZ_PASS ? "pass" : "fail") : ""}">${qzPct(c.fs)}</td><td>${qzPct(c.overall)}</td>
        <td><span class="pill ${RC_ST[c.st][1]}">${RC_ST[c.st][0]}</span>${c.changed ? ` <span class="pill hold" title="Attendance or grades changed after this record was ${c.st === "final" ? "signed" : "generated"}">Changed</span>` : ""}</td></tr>`).join("")
        || `<tr><td colspan="6" class="small-note">${list.length ? "No students match." : "No paid students on this start date and schedule."}</td></tr>`}</tbody></table></div>
    <p class="small-note">Click a name to review the record. Theory hours come from the published Program Schedule and attendance (a make-up covers the earliest missed day; Zoom days count once verified). Test scores are the official quiz scores; Final Grade is the average of the 17 module quizzes. Records are drafts until an instructor signs them. The Social Security number box is left blank to fill in by hand.</p>`;
}
function wireRecords(w, edit) {
  const list = RC.list, again = async msg => { await rcLoad(true); if (msg) toast(msg); renderWorkspace(); };
  const tick = () => list.filter(c => RC.sel.has(c.s.id)), pick = () => list.filter(c => RC.show === "all" || c.st === RC.show), scope = () => tick().length ? tick() : list;
  w.querySelectorAll("[data-rcshow]").forEach(b => b.onclick = () => { RC.show = b.dataset.rcshow; renderWorkspace(); });
  w.querySelectorAll("[data-rcsel]").forEach(x => x.onchange = () => { x.checked ? RC.sel.add(x.dataset.rcsel) : RC.sel.delete(x.dataset.rcsel); renderWorkspace(); });
  if ($("rc-all")) $("rc-all").onchange = e => { pick().forEach(c => e.target.checked ? RC.sel.add(c.s.id) : RC.sel.delete(c.s.id)); renderWorkspace(); };
  w.querySelectorAll("[data-rcopen]").forEach(b => b.onclick = () => rcDrawer(list.find(c => c.s.id === b.dataset.rcopen), edit));
  if ($("rc-gen")) $("rc-gen").onclick = async () => {
    const go = list.filter(c => c.ready && (c.st === "ready" || (c.st === "pending" && c.changed)));
    if (!go.length || !(await askConfirm({ title: `Generate ${go.length} E276C ${go.length === 1 ? "record" : "records"}?`, text: "Each record is saved as it is now and waits for an instructor's signature. Nothing is final until it's signed.", ok: "Generate" }))) return;
    const r = await rcSave(go); again(`${r.done} ${r.done === 1 ? "record" : "records"} ready to sign.${r.err ? " " + r.err : ""}`);
  };
  if ($("rc-sign")) $("rc-sign").onclick = async () => { const n = await rcSign(scope().filter(c => c.st === "pending" && !c.changed)); if (n !== null) again(`${n} ${n === 1 ? "record" : "records"} signed and locked.`); };
  if ($("rc-remind")) $("rc-remind").onclick = () => { const inc = (tick().length ? tick() : pick()).filter(c => c.st === "incomplete").map(c => c.s); remindDrawer(inc, inc); };
  if ($("rc-print")) $("rc-print").onclick = () => rcPrint((tick().length ? tick() : pick()).filter(c => c.rec).map(c => c.rec));
}
async function rcSave(cs) {
  const rows = cs.map(c => ({ student_id: c.s.id, cohort_id: ATTN.cohort, track: ATTN.track, data: c.data }));
  const { error } = await sb.from("e276c_records").upsert(rows, { onConflict: "student_id,cohort_id" });
  return error ? { done: 0, err: errText(error) } : { done: rows.length };
}
// Instructor e-signature: the typed name, date and time go on every page and the record locks.
async function rcSign(cs) {
  if (!cs.length) return null;
  const name = await askText({ title: cs.length === 1 ? `Sign ${cs[0].s.first_name} ${cs[0].s.last_name}'s E276C?` : `Sign ${cs.length} E276C records?`,
    text: `By signing you confirm, as the instructor, that you reviewed the dates, hours, initials and scores${cs.length === 1 ? "" : " on each record"} and that they're correct.\nYour name, today's date and the time go on every page, and the record locks. Only an admin can unlock it, with a reason.`,
    label: "Type your full name to sign", value: (S.me && S.me.full_name) || "", rows: 1, ok: "Sign", need: "Type your full name to sign." });
  if (!name) return null;
  let n = 0; const bad = [];
  for (const c of cs) { const { error } = await sb.rpc("e276c_sign", { p_id: c.rec.id, p_name: name }); if (error) bad.push(`${c.s.first_name} ${c.s.last_name}: ${errText(error)}`); else n++; }
  if (bad.length) toast(`${bad.length} not signed: ${bad.slice(0, 2).join("; ")}`);
  return n;
}
function rcDrawer(c, edit) {
  if (!c) return;
  const r = c.rec, view = r ? r.data : c.data, st = RC_ST[c.st];   // a saved record shows what was saved
  const when = x => x ? fmtDate(x) : "–";
  const signedAt = r && r.signed_at ? new Date(r.signed_at).toLocaleString("en-US", { timeZone: "America/Los_Angeles", month: "short", day: "numeric", year: "numeric", hour: "numeric", minute: "2-digit" }) + " PT" : "";
  $("layer").innerHTML = `<div class="scrim" data-close="1"></div>
  <div class="drawer" role="dialog" aria-modal="true" aria-labelledby="dh-title">
    <div class="dh"><div><h2 id="dh-title">E276C · ${esc(c.s.first_name + " " + c.s.last_name)}</h2><p><span class="pill ${st[1]}">${st[0]}</span>${r && r.status === "final" ? ` Signed by ${esc(r.signer_name)} · ${esc(signedAt)}` : r ? ` Generated ${esc(fmtDate(String(r.generated_at).slice(0, 10)))} by ${esc(r.generated_by)}` : ""}</p></div><button class="x" type="button" data-close="1" aria-label="Close">×</button></div>
    <div class="db">
      ${c.issues.length ? `<section><h3>${c.st === "incomplete" ? "Not ready yet" : "Not ready any more"}</h3><ul class="rc-issues">${c.issues.map(t => `<li>${esc(t)}</li>`).join("")}</ul></section>` : ""}
      ${c.changed ? `<p class="warn-note">Attendance or grades changed after this record was ${r.status === "final" ? "signed. The signed record below is what's on file; an admin can unlock it to update it" : "generated. Regenerate it before signing"}.</p>` : ""}
      <section><div class="rc-sum">${[["Start date", when(view.start)], ["Completion date", when(view.completion)], ["Theory hours", wsHrs(view.hours)], ["Final exam", qzPct(view.final_exam)], ["Final grade", qzPct(view.final_grade)]].map(([l, v]) => `<div><small>${l}</small><b>${esc(v)}</b></div>`).join("")}</div></section>
      <section><table class="ledger-table rc-mods"><thead><tr><th>Module</th><th>Hours</th><th>Completed</th><th>Initials</th><th>Test score</th></tr></thead><tbody>
        ${MODULES.map((t, i) => { const x = view.rows["m" + (i + 1)] || {}, subs = rcSubs(i + 1).map(l => view.rows[(i + 1) + l]).filter(Boolean);
          return `<tr><td>${i + 1}. ${esc(t)}<small class="rc-sub">${subs.length}/${rcSubs(i + 1).length} topics dated</small></td><td>${x.h != null ? wsHrs(x.h) : "–"}</td><td>${x.d ? esc(fmtDate(x.d, false)) : "–"}</td><td>${esc(x.i || "–")}</td><td class="${x.t != null ? (x.t >= QZ_PASS ? "pass" : "fail") : ""}">${qzPct(x.t)}</td></tr>`; }).join("")}
      </tbody></table></section>
      ${r && (r.history || []).length ? `<section><h3>History</h3><ul class="rc-issues">${r.history.map(h => `<li>Signed by ${esc(h.signer_name)} ${esc(fmtDate(String(h.signed_at).slice(0, 10)))}; unlocked by ${esc(h.unlocked_by)} ${esc(fmtDate(String(h.unlocked_at).slice(0, 10)))}: ${esc(h.reason)}</li>`).join("")}</ul></section>` : ""}
      <p class="err" id="save-err" hidden></p>
    </div>
    <div class="df">
      <button class="ghost" type="button" id="rc-prev">${r ? "Print or save as PDF" : "Preview the form"}</button>
      ${edit && c.ready && (!r || (r.status === "pending" && c.changed)) ? `<button class="${r ? "ghost" : "primary"}" type="button" id="rc-one-gen">${r ? "Regenerate" : "Generate E276C"}</button>` : ""}
      ${edit && r && r.status === "pending" && !c.ready ? `<button class="ghost" type="button" id="rc-one-del">Remove draft</button>` : ""}
      ${edit && r && r.status === "pending" && !c.changed ? `<button class="primary" type="button" id="rc-one-sign">Sign</button>` : ""}
      ${isAdmin() && r && r.status === "final" ? `<button class="ghost" type="button" id="rc-one-unlock">Unlock</button>` : ""}
    </div></div>`;
  const again = async msg => { closeDrawer(); await rcLoad(true); toast(msg); renderWorkspace(); };
  const fail = e => { const er = $("save-err"); er.hidden = false; er.textContent = errText(e); };
  $("rc-prev").onclick = () => rcPrint([r || { status: "preview", data: c.data }]);
  if ($("rc-one-gen")) $("rc-one-gen").onclick = async () => { const x = await rcSave([c]); x.err ? fail(x.err) : again("Saved. It's waiting for an instructor's signature."); };
  if ($("rc-one-del")) $("rc-one-del").onclick = async () => { if (!(await askConfirm({ title: "Remove this draft?", text: "The record isn't ready any more. You can generate it again once it is.", ok: "Remove" }))) return; const { error } = await sb.from("e276c_records").delete().eq("id", r.id); error ? fail(error) : again("Draft removed."); };
  if ($("rc-one-sign")) $("rc-one-sign").onclick = async () => { const n = await rcSign([c]); if (n) again("Signed and locked."); };
  if ($("rc-one-unlock")) $("rc-one-unlock").onclick = async () => {
    const why = await askText({ title: "Unlock this signed E276C?", text: "It goes back to Pending signature and has to be signed again. The old signature and your reason are kept in its history.", label: "Reason", ok: "Unlock" });
    if (!why) return; const { error } = await sb.rpc("e276c_unlock", { p_id: r.id, p_reason: why }); error ? fail(error) : again("Unlocked. Regenerate it if needed, then sign it again.");
  };
}
// Print on the official form. Positions are in pixels of the 2125 x 2750 page images (250 per inch).
const rcK = m => ["m" + m, ...rcSubs(m).map(l => m + l)];
const RC_PAGES = [
  { y: [1184, 1275, 1364, 1451, 1539, 1626, 1714, 1803, 1892, 1979, 2066, 2162], k: [...rcK(1), ...rcK(2)], x: [85, 249, 420, 593, 1853, 2055] },
  { y: [402, 492, 581, 668, 755, 842, 929, 1026, 1115, 1202, 1289, 1376, 1464, 1552, 1641, 1729, 1816, 1903, 1991, 2080, 2167, 2255, 2344, 2432, 2519, 2607], k: [3, 4, 5, 6, 7].flatMap(rcK), x: [85, 250, 421, 593, 1853, 2055], top: [194, 287], tx: [80, 860, 1852, 2055] },
  { y: [397, 487, 576, 663, 750, 837, 924, 1011, 1099, 1186, 1273, 1361, 1450, 1576, 1663, 1750, 1837, 1924, 2019, 2108, 2197, 2284, 2371, 2459, 2545], k: [...rcK(8), ...rcK(9), "m10", ..."ABCDE".split("").map(l => "10" + l)], x: [85, 250, 420, 593, 1852, 2055], top: [189, 281], tx: [80, 860, 1852, 2055] },
  { y: [391, 478, 566, 654, 739, 826, 913, 997, 1083, 1169, 1256, 1341, 1426, 1513, 1600, 1851, 1987, 2123, 2227, 2332, 2435, 2540], k: ["", "10F", "10G", "10H", ...rcK(11), ...rcK(12), "m13", "", ...rcSubs(13).map(l => "13" + l)], x: [75, 261, 432, 603, 1841, 2055], top: [189, 279], tx: [75, 849, 1841, 2055] },
  { y: [402, 492, 581, 668, 755, 843, 930, 1016, 1104, 1193, 1281, 1369, 1456, 1543, 1630, 1719, 1808, 1895, 1982, 2069, 2156, 2243, 2332, 2421], k: [14, 15, 16, 17].flatMap(rcK), x: [75, 261, 432, 603, 1841, 2055], top: [194, 287], tx: [75, 849, 1841, 2055] }];
function rcPrint(recs) {
  if (!recs.length) return;
  const base = new URL("assets/forms/", location.href).href;
  const md = x => { if (!x) return ""; const [y, m, d] = x.split("-"); return `${m}/${d}/${y}`; }, mdy = x => { const v = md(x); return v ? v.slice(0, 6) + v.slice(8) : ""; };
  const box = (x0, y0, x1, y1, t, cls = "") => t == null || t === "" ? "" : `<span class="${cls}" style="left:${(x0 / 21.25).toFixed(3)}%;top:${(y0 / 27.5).toFixed(3)}%;width:${((x1 - x0) / 21.25).toFixed(3)}%;height:${((y1 - y0) / 27.5).toFixed(3)}%">${esc(t)}</span>`;
  const val = (x0, y0, x1, y1, t, cls = "v") => box(x0, y0 + (y1 - y0) * 0.42, x1, y1, t, cls);
  const pages = recs.map(r => {
    const D = r.data, fin = r.status === "final", sig = fin ? `/s/ ${r.signer_name}` : "", name = fin ? r.signer_name : "";
    const sday = fin ? new Intl.DateTimeFormat("en-CA", { timeZone: "America/Los_Angeles" }).format(new Date(r.signed_at)) : "";
    const pct = x => x == null ? "" : qzTrunc(x) + "%";
    return RC_PAGES.map((P, pi) => {
      let h = pi === 0
        ? val(80, 434, 859, 531, D.name) + val(1476, 434, 1759, 531, md(D.start)) + val(1759, 434, 2060, 531, md(D.completion))
          + val(80, 531, 859, 624, sig, "v sig") + val(859, 531, 1476, 624, name) + val(1476, 531, 1759, 624, md(sday)) + val(1759, 531, 2060, 624, pct(D.final_grade))
        : val(P.tx[0], P.top[0], P.tx[1], P.top[1], D.name) + val(P.tx[1], P.top[0], P.tx[2], P.top[1], sig, "v sig") + val(P.tx[2], P.top[0], P.tx[3], P.top[1], md(sday));
      P.k.forEach((k, i) => { const v = k && D.rows[k]; if (!v) return; const y0 = P.y[i], y1 = P.y[i + 1], x = P.x;
        h += box(x[0], y0, x[1], y1, v.h != null ? wsHrs(v.h) : "") + box(x[1], y0, x[2], y1, mdy(v.d)) + box(x[2], y0, x[3], y1, v.i) + box(x[4], y0, x[5], y1, pct(v.t)); });
      return `<div class="pg"><img src="${base}276c-${pi + 1}.png" alt="">${fin ? "" : `<div class="wm">${r.status === "preview" ? "PREVIEW" : "DRAFT"} · NOT SIGNED</div>`}${h}</div>`;
    }).join("");
  }).join("");
  const one = recs.length === 1 ? recs[0].data.name : `${recs.length} students`;
  const html = `<!doctype html><html><head><meta charset="utf-8"><title>E276C · ${esc(one)}</title><style>
  @page{size:letter;margin:0}*{box-sizing:border-box}body{margin:0;background:#8a94a3;font-family:Arial,Helvetica,sans-serif}
  .bar{position:sticky;top:0;z-index:2;background:#fff;padding:10px 14px;font:13px "Segoe UI",Arial,sans-serif;box-shadow:0 1px 4px rgba(0,0,0,.2)}
  .pg{position:relative;width:8.5in;height:11in;margin:14px auto;background:#fff;overflow:hidden;break-after:page}.pg:last-child{break-after:auto}
  .pg img{position:absolute;left:0;top:0;width:100%;height:100%}
  .pg span{position:absolute;display:flex;align-items:center;justify-content:center;font-size:10pt;color:#111;white-space:nowrap;overflow:hidden}
  .pg span.v{justify-content:flex-start;padding-left:.08in;font-size:11pt}.pg span.sig{font-family:"Segoe Script","Lucida Handwriting","Brush Script MT",cursive;font-size:12pt;color:#0b2a6b}
  .wm{position:absolute;left:-10%;right:-10%;top:46%;text-align:center;transform:rotate(-32deg);font:700 54pt Arial,sans-serif;color:rgba(190,20,20,.16);pointer-events:none}
  @media print{body{background:#fff}.bar{display:none}.pg{margin:0}}</style></head><body>
  <div class="bar"><button onclick="print()">Print or save as PDF</button> CDPH 276C · ${esc(one)} · Print at 100% (Actual size) on letter paper.${recs.some(r => r.status !== "final") ? " Unsigned records print as drafts." : ""}</div>${pages}</body></html>`;
  const win = window.open("", "_blank"); if (!win) { toast("Allow pop-ups for the tracker to open the E276C."); return; }
  win.document.open(); win.document.write(html); win.document.close();
}

/* ---------------- Program Materials (LMS) ----------------
   Links (Google Drive, Slides, YouTube, any page) and uploaded files, by section and module, for a whole program,
   chosen start dates or chosen students. Draft, published, or scheduled. Reviewers are practice only (never graded).
   Uses the "Attendance & exams" (training) permission: view to see, edit to change. */
ICONS.play = '<circle cx="12" cy="12" r="9"/><path d="M10 8.5v7l6-3.5z"/>';
const MAT = { q: "", show: "all", open: new Set(["sec:module"]), missing: false };
const MODULES = ["Introduction", "Patient Rights", "Interpersonal Skills", "Prevention and Management of Catastrophe and Unusual Occurrences", "Body Mechanics", "Medical and Surgical Asepsis", "Weights and Measures", "Patient Care Skills", "Patient Care Procedures", "Vital Signs", "Nutrition", "Emergency Procedures", "Long-Term Care Patient", "Rehabilitative Nursing", "Observation and Charting", "Death and Dying", "Abuse"];
const MAT_SECTIONS = [["live", "Live Classes & Zoom"], ["general", "General Program Resources"], ["module", "Modules 1–17"], ["reviewers", "Reviewers"], ["final", "Final Examination"], ["additional", "Additional Resources"]];
const MAT_KINDS = [["slides", "Presentation slides"], ["reading", "Reading material"], ["video", "Video"], ["link", "Link"], ["file", "File"]];
const MAT_ICON = { slides: "laptop", reading: "book", video: "play", link: "link", file: "file" };
const MAT_MAX = 25 * 1024 * 1024;
const matLive = m => !m.archived && (m.status === "published" || (m.status === "scheduled" && new Date(m.publish_at) <= new Date()));
const matWhen = iso => new Date(iso).toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
const matStatus = m => m.status === "draft" ? ["Draft", "due"] : m.status === "scheduled" && !matLive(m) ? [`Shows ${matWhen(m.publish_at)}`, "go"] : ["Published", "ok"];
const matHost = u => { try { const h = new URL(u).hostname.replace(/^www\./, ""); return /youtube\.com|youtu\.be/.test(h) ? "YouTube" : /docs\.google\.com/.test(h) ? (/\/presentation\//.test(u) ? "Google Slides" : /\/document\//.test(u) ? "Google Docs" : /\/spreadsheets\//.test(u) ? "Google Sheets" : "Google Docs") : /drive\.google\.com/.test(h) ? "Google Drive" : /zoom\.us/.test(h) ? "Zoom" : h; } catch (e) { return ""; } };
const matSize = b => b >= 1048576 ? (b / 1048576).toFixed(1) + " MB" : Math.max(1, Math.round(b / 1024)) + " KB";
// Can students on this start date see it? (whole program, this start date, or any of its students)
const matSees = (m, cohortId) => m.audience === "program" || (m.audience === "cohorts" && (m.cohort_ids || []).includes(cohortId))
  || (m.audience === "students" && S.students.some(s => s.cohort_id === cohortId && (m.student_ids || []).includes(s.id)));
const matAudience = m => m.audience === "program" ? (m.program === "all" ? "All programs" : "Whole program") : m.audience === "cohorts" ? `${(m.cohort_ids || []).length} ${(m.cohort_ids || []).length === 1 ? "start date" : "start dates"}` : `${(m.student_ids || []).length} ${(m.student_ids || []).length === 1 ? "student" : "students"}`;
async function matLoad() {
  const [m, q, n] = await Promise.all([sb.from("materials").select("*").order("sort").order("id"), sb.from("quizzes").select("*").is("classroom_id", null).is("lms_program_id", null).order("id"), sb.from("quiz_questions").select("id, quiz_id")]);
  MAT.missing = !!m.error; S.materials = m.data || [];
  QZ.missing = !!q.error; S.quizzes = q.data || []; QZ.counts = {}; (n.data || []).forEach(x => { QZ.counts[x.quiz_id] = (QZ.counts[x.quiz_id] || 0) + 1; });
}
async function matOpen(m) {
  if (m.url && !m.file_path) { window.open(m.url, "_blank", "noopener"); return; }
  const win = window.open("", "_blank");   // open first so the pop-up isn't blocked while the link is made
  const { data, error } = await sb.storage.from("materials").createSignedUrl(m.file_path, 3600);
  if (error || !data) { if (win) win.close(); toast(errText(error || new Error("Couldn't open the file."))); return; }
  if (win) win.location = data.signedUrl; else window.open(data.signedUrl, "_blank", "noopener");
}
async function renderMaterials() {
  const w = $("wrap"); if (!w || S.page !== "materials") return;
  const { coh } = lmsCohorts(), edit = can("training", 2), prog = ATTN.program;
  if (!S.materials) { w.innerHTML = `<div class="mat-page"><p class="small-note">Loading…</p></div>`; await matLoad(); if (S.page !== "materials") return; }
  if (QZ.ed) return qzEditor(w, edit);
  // The module's quiz (or the final exam) as a line at the top of its section.
  const qzLine = (mod, fin) => { const qz = qzFind(prog, mod, fin), n = qz ? QZ.counts[qz.id] || 0 : 0;
    if (!qz) return edit ? `<div class="qz-line none">${icon("file")}<span>No ${fin ? "final exam" : "module quiz"} yet.</span><button class="lnk" type="button" data-qznew="${fin ? "final" : mod}">+ Create ${fin ? "final exam" : "module quiz"}</button></div>` : "";
    return `<div class="qz-line">${icon("file")}<span><b>${esc(qz.title)}</b><small>${fin ? "Final exam" : "Module quiz"} · ${n} ${n === 1 ? "question" : "questions"}${qz.time_limit_min ? ` · ${qz.time_limit_min} min` : ""}${qz.program === "all" ? " · all programs" : ""}</small></span>
      <span class="pill ${qz.status === "published" ? "ok" : "due"}">${qz.status === "published" ? "Published" : "Draft"}</span><button class="ghost mat-open" type="button" data-qzedit="${qz.id}">${edit ? "Edit quiz" : "View quiz"}</button></div>`; };
  const q = MAT.q.trim().toLowerCase();
  const mine = S.materials.filter(m => !m.archived && (m.program === prog || m.program === "all"));
  const list = mine.filter(m => !q || [m.title, m.description, m.topic, m.file_name, m.url].some(x => String(x || "").toLowerCase().includes(q)))
    .filter(m => MAT.show === "all" || (MAT.show === "live" ? matLive(m) : MAT.show === "draft" ? !matLive(m) : !!coh && matLive(m) && matSees(m, coh.id)));
  const kOrder = k => MAT_KINDS.findIndex(x => x[0] === k);
  const sorted = a => a.slice().sort((x, y) => (x.module || 0) - (y.module || 0) || String(x.topic || "").localeCompare(String(y.topic || "")) || kOrder(x.kind) - kOrder(y.kind) || x.sort - y.sort || x.id - y.id);
  const row = m => { const [st, tone] = matStatus(m);
    return `<li class="mat-row" data-mat="${m.id}"${edit ? ` tabindex="0" role="button"` : ""}><span class="mat-ic">${icon(MAT_ICON[m.kind] || "link")}</span>
      <span class="mat-tx"><b>${esc(m.title)}</b><small>${esc(lab(MAT_KINDS, m.kind))} · ${m.file_path ? esc((m.file_name || "File") + (m.file_size ? " · " + matSize(m.file_size) : "")) : esc(matHost(m.url))} · ${esc(matAudience(m))}${m.program === "all" ? "" : ""}</small>${m.description ? `<small class="mat-desc">${esc(m.description)}</small>` : ""}</span>
      <span class="pill ${tone}">${esc(st)}</span><button class="ghost mat-open" type="button" data-matopen="${m.id}">Open</button></li>`; };
  const items = arr => arr.length ? `<ul class="mat-list">${sorted(arr).map(row).join("")}</ul>` : "";
  const add = (sec, mod) => edit ? `<button class="lnk mat-add" type="button" data-matadd="${sec}"${mod ? ` data-matmod="${mod}"` : ""}>+ Add${mod ? ` to module ${mod}` : ""}</button>` : "";
  const det = (key, head, body, n) => `<details class="mat-sec" data-open="${key}"${MAT.open.has(key) || q ? " open" : ""}><summary><span>${head}</span><span class="mat-n">${n}</span></summary><div class="mat-body">${body}</div></details>`;
  const zoom = attCfg().zoom_url;
  const secs = MAT_SECTIONS.map(([k, label]) => {
    const inSec = list.filter(m => m.section === k);
    if (k === "module") {
      const mods = MODULES.map((name, i) => { const n = i + 1, arr = inSec.filter(m => m.module === n), topics = [...new Set(arr.map(m => m.topic).filter(Boolean))];
        if (q && !arr.length) return "";
        const body = (topics.length ? [null].concat(topics).map(tp => { const sub = arr.filter(m => (m.topic || null) === tp); return sub.length ? `${tp ? `<p class="mat-topic">${esc(tp)}</p>` : ""}${items(sub)}` : ""; }).join("") : items(arr)) || `<p class="small-note">Nothing here yet.</p>`;
        return det("mod:" + n, `<b>Module ${n}</b> ${esc(name)}`, qzLine(n, false) + body + add("module", n), arr.length); }).join("");
      return det("sec:module", `<b>${label}</b>`, mods || `<p class="small-note">No matches.</p>`, inSec.length);
    }
    const lead = k === "live" ? `<p class="mat-zoom">${icon("link")} Class Zoom link: ${zoom ? `<a href="${esc(zoom)}" target="_blank" rel="noopener">${esc(zoom)}</a>` : "not set"} <button class="lnk" type="button" data-page="attendance">Change it on Attendance</button></p>`
      : k === "reviewers" ? `<p class="small-note">Practice only. Reviewers are never graded and don't count toward grades or the E276C.</p>`
      : k === "final" ? qzLine(null, true) : "";
    return det("sec:" + k, `<b>${label}</b>`, lead + (items(inSec) || `<p class="small-note">Nothing here yet.</p>`) + add(k), inSec.length);
  }).join("");
  const nLive = mine.filter(matLive).length, nDraft = mine.length - nLive;
  w.innerHTML = `<div class="mat-page">
    ${MAT.missing ? `<p class="warn-note">Run the Program Materials SQL in Supabase to turn on materials.</p>` : ""}
    <div class="att-bar lms-bar">${lmsPicker()}</div>
    <div class="mat-tools">${edit ? `<button class="primary" type="button" id="mat-new">+ Add material</button>` : ""}
      <input type="search" id="mat-q" placeholder="Search materials" value="${esc(MAT.q)}" aria-label="Search materials">
      <div class="tabs" role="group" aria-label="Show">${[["all", `All · ${mine.length}`], ["live", `Published · ${nLive}`], ["draft", `Not published · ${nDraft}`], ["sees", "What this start date sees"]].map(([k, l]) => `<button type="button" data-matshow="${k}" aria-pressed="${MAT.show === k}">${l}</button>`).join("")}</div></div>
    ${secs}</div>`;
  wireLmsPicker(renderMaterials);
  w.querySelectorAll("details.mat-sec").forEach(d => d.addEventListener("toggle", () => { if (d.open) MAT.open.add(d.dataset.open); else MAT.open.delete(d.dataset.open); }));
  w.querySelectorAll("[data-matshow]").forEach(b => b.onclick = () => { MAT.show = b.dataset.matshow; renderMaterials(); });
  $("mat-q").oninput = e => { MAT.q = e.target.value; clearTimeout(MAT.t); MAT.t = setTimeout(() => { renderMaterials().then(() => { const i = $("mat-q"); if (i) { i.focus(); i.setSelectionRange(i.value.length, i.value.length); } }); }, 250); };
  w.querySelectorAll("[data-matopen]").forEach(b => b.onclick = e => { e.stopPropagation(); matOpen(S.materials.find(m => m.id === +b.dataset.matopen)); });
  w.querySelectorAll("[data-qzedit]").forEach(b => b.onclick = () => qzOpen(+b.dataset.qzedit));
  if (!edit) return;
  w.querySelectorAll("[data-qznew]").forEach(b => b.onclick = () => qzOpen(null, b.dataset.qznew === "final" ? { is_final: true } : { module: +b.dataset.qznew }));
  if ($("mat-new")) $("mat-new").onclick = () => matDrawer(null, { section: "module", module: 1 });
  w.querySelectorAll("[data-matadd]").forEach(b => b.onclick = () => matDrawer(null, { section: b.dataset.matadd, module: b.dataset.matmod ? +b.dataset.matmod : null }));
  w.querySelectorAll("[data-mat]").forEach(r => { const go = () => matDrawer(S.materials.find(m => m.id === +r.dataset.mat)); r.onclick = go; r.onkeydown = e => { if (e.key === "Enter" && e.target === r) go(); }; });
}
function matDrawer(m, d) {
  const isNew = !m; m = m || { section: d.section, module: d.module, kind: d.section === "reviewers" ? "reading" : "slides", title: "", program: ATTN.program, audience: "program", cohort_ids: [], student_ids: [], status: "draft", sort: 0 };
  const prog = m.program === "all" ? ATTN.program : m.program;
  const cohorts = S.cohorts.filter(c => c.program === prog && (!c.archived || (m.cohort_ids || []).includes(c.id))).sort((a, b) => b.start_date.localeCompare(a.start_date));
  const { coh } = lmsCohorts();
  const studs = S.students.filter(s => (m.student_ids || []).includes(s.id) || (coh && s.cohort_id === coh.id && !s.withdrawn && !s.dropped)).sort((a, b) => a.last_name.localeCompare(b.last_name));
  const topics = [...new Set((S.materials || []).filter(x => x.module === m.module && x.topic).map(x => x.topic))];
  const dtLocal = iso => { const x = new Date(iso); x.setMinutes(x.getMinutes() - x.getTimezoneOffset()); return x.toISOString().slice(0, 16); };
  const src = m.file_path ? "file" : "link";
  $("layer").innerHTML = `<div class="scrim" data-close="1"></div>
  <div class="drawer" role="dialog" aria-modal="true" aria-labelledby="dh-title">
    <div class="dh"><div><h2 id="dh-title">${isNew ? "Add material" : "Change material"}</h2><p>${isNew ? "A link or a file students open from their LMS" : esc(m.title)}</p></div><button class="x" type="button" data-close="1" aria-label="Close">×</button></div>
    <form class="db" id="matf" autocomplete="off"><section><div class="fg">
      ${field("mt-title", "Title", m.title, "text", "w")}
      ${sel("mt-sec", "Section", m.section, MAT_SECTIONS)}
      ${sel("mt-mod", "Module", m.module || 1, MODULES.map((n, i) => [i + 1, `${i + 1}. ${n}`]))}
      <div class="f" id="mt-topicf"><label for="mt-topic">Topic <small>(optional, groups items in the module)</small></label><input id="mt-topic" list="mt-topics" value="${esc(m.topic || "")}"><datalist id="mt-topics">${topics.map(t => `<option value="${esc(t)}">`).join("")}</datalist></div>
      ${sel("mt-kind", "Type", m.kind, MAT_KINDS)}
      <div class="f w"><span class="lbl">Where it is</span><div class="seg-mini mat-src" role="radiogroup"><label><input type="radio" name="mt-src" value="link"${src === "link" ? " checked" : ""}> A link</label><label><input type="radio" name="mt-src" value="file"${src === "file" ? " checked" : ""}> Upload a file</label></div></div>
      <div class="f w" id="mt-linkf"><label for="mt-url">Link <small>(Google Drive, Slides, YouTube or any page; set Drive files to "Anyone with the link")</small></label><input id="mt-url" type="url" placeholder="https://" value="${esc(m.url || "")}"></div>
      <div class="f w" id="mt-filef"><label for="mt-file">File <small>(up to 25 MB; for longer videos use YouTube or Drive)</small></label>${m.file_path ? `<p class="small-note">Now: ${esc(m.file_name || "file")}${m.file_size ? " · " + matSize(m.file_size) : ""}. Choose a file to replace it.</p>` : ""}<input id="mt-file" type="file"></div>
      <div class="f w"><label for="mt-desc">Description <small>(optional, students see it)</small></label><textarea id="mt-desc" rows="2">${esc(m.description || "")}</textarea></div>
      ${sel("mt-prog", "Program", m.program, LMS_PROGRAMS.concat([["all", "All programs"]]))}
      ${sel("mt-aud", "Who sees it", m.audience, [["program", "Everyone in the program"], ["cohorts", "Chosen start dates"], ["students", "Chosen students"]])}
      <div class="f w" id="mt-cohf"><span class="lbl">Start dates</span><div class="mat-checks">${cohorts.map(c => `<label><input type="checkbox" name="mt-coh" value="${c.id}"${(m.cohort_ids || []).includes(c.id) ? " checked" : ""}> ${esc(fmtDate(c.start_date))}</label>`).join("") || `<p class="small-note">No start dates.</p>`}</div></div>
      <div class="f w" id="mt-stuf"><span class="lbl">Students <small>(on ${coh ? esc(fmtDate(coh.start_date)) : "the chosen start date"}; pick another start date at the top of the page to see others)</small></span><div class="mat-checks">${studs.map(s => `<label><input type="checkbox" name="mt-stu" value="${esc(s.id)}"${(m.student_ids || []).includes(s.id) ? " checked" : ""}> ${esc(s.last_name + ", " + s.first_name)}</label>`).join("") || `<p class="small-note">No students on this start date.</p>`}</div></div>
      ${sel("mt-status", "Status", m.status, [["draft", "Draft: only staff see it"], ["published", "Published: students see it now"], ["scheduled", "Scheduled: students see it from a date"]])}
      <div class="f" id="mt-whenf"><label for="mt-when">Show from</label><input id="mt-when" type="datetime-local" value="${m.publish_at ? dtLocal(m.publish_at) : ""}"></div>
      ${field("mt-sort", "Order (lower first)", m.sort || 0, "number")}
    </div></section></form>
    <div class="df"><button class="primary" type="button" id="mt-save">${isNew ? "Add material" : "Save changes"}</button><button class="ghost" type="button" data-close="1">Cancel</button>
      ${!isNew && m.program !== "all" ? `<button class="ghost" type="button" id="mt-copy">Copy to ${esc(lab(LMS_PROGRAMS, m.program === "hybrid" ? "in_person" : "hybrid"))}</button>` : ""}
      ${!isNew ? `<button class="danger" type="button" id="mt-del">Remove</button>` : ""}<span class="err" id="save-err" hidden></span></div></div>`;
  const fail = msg => { const e = $("save-err"); e.hidden = false; e.textContent = msg; };
  const srcVal = () => (document.querySelector('input[name="mt-src"]:checked') || {}).value;
  const sync = () => { const s = $("mt-sec").value; $("mt-mod").closest(".f").hidden = s !== "module"; $("mt-topicf").hidden = s !== "module";
    $("mt-linkf").hidden = srcVal() !== "link"; $("mt-filef").hidden = srcVal() !== "file";
    $("mt-cohf").hidden = $("mt-aud").value !== "cohorts"; $("mt-stuf").hidden = $("mt-aud").value !== "students"; $("mt-whenf").hidden = $("mt-status").value !== "scheduled"; };
  ["mt-sec", "mt-aud", "mt-status"].forEach(id => $(id).onchange = sync); document.querySelectorAll('input[name="mt-src"]').forEach(r => r.onchange = sync); sync();
  $("mt-file").onchange = () => { const f = $("mt-file").files[0]; if (f && !$("mt-title").value.trim()) $("mt-title").value = f.name.replace(/\.[^.]+$/, ""); if (f && /^video\//.test(f.type)) $("mt-kind").value = "video"; else if (f && /\.(pptx?|key)$/i.test(f.name)) $("mt-kind").value = "slides"; else if (f && /\.(pdf|docx?|txt)$/i.test(f.name) && $("mt-kind").value === "slides") $("mt-kind").value = "reading"; };
  const done = async msg => { closeDrawer(); await matLoad(); renderMaterials(); toast(msg); };
  $("mt-save").onclick = async () => {
    const row = { title: $("mt-title").value.trim(), section: $("mt-sec").value, kind: $("mt-kind").value, description: $("mt-desc").value.trim() || null, program: $("mt-prog").value,
      audience: $("mt-aud").value, status: $("mt-status").value, sort: +$("mt-sort").value || 0 };
    row.module = row.section === "module" ? +$("mt-mod").value : null; row.topic = row.section === "module" ? ($("mt-topic").value.trim() || null) : null;
    row.cohort_ids = row.audience === "cohorts" ? [...document.querySelectorAll('input[name="mt-coh"]:checked')].map(x => +x.value) : [];
    row.student_ids = row.audience === "students" ? [...document.querySelectorAll('input[name="mt-stu"]:checked')].map(x => x.value) : [];
    row.publish_at = row.status === "scheduled" ? ($("mt-when").value ? new Date($("mt-when").value).toISOString() : null) : null;
    if (!row.title) return fail("Give it a title students will recognize.");
    if (row.audience === "cohorts" && !row.cohort_ids.length) return fail("Tick at least one start date.");
    if (row.audience === "students" && !row.student_ids.length) return fail("Tick at least one student.");
    if (row.status === "scheduled" && !row.publish_at) return fail("Choose when students start seeing it.");
    const file = srcVal() === "file" ? $("mt-file").files[0] : null;
    if (srcVal() === "link") { const u = $("mt-url").value.trim(); if (!/^https?:\/\/\S+$/i.test(u)) return fail("Paste the full link, starting with https://"); row.url = u; row.file_path = null; row.file_name = null; row.file_size = null; }
    else if (!file && !m.file_path) return fail("Choose a file to upload.");
    if (file && file.size > MAT_MAX) return fail(`That file is ${matSize(file.size)}. Files can be up to 25 MB; put longer videos on YouTube or Drive and add the link.`);
    $("mt-save").disabled = true; $("mt-save").textContent = file ? "Uploading…" : "Saving…";
    const oldPath = m.file_path;
    try {
      if (file) {
        const path = `${row.program}/${crypto.randomUUID()}-${file.name.replace(/[^\w.\-]+/g, "_").slice(-80)}`;
        const up = await sb.storage.from("materials").upload(path, file, { contentType: file.type || "application/octet-stream" }); if (up.error) throw up.error;
        Object.assign(row, { file_path: path, file_name: file.name, file_size: file.size, url: null });
      }
      const { error } = isNew ? await sb.from("materials").insert(row) : await sb.from("materials").update(row).eq("id", m.id);
      if (error) { if (file) await sb.storage.from("materials").remove([row.file_path]); throw error; }
      if (oldPath && oldPath !== row.file_path) await sb.storage.from("materials").remove([oldPath]);
      await done(isNew ? (row.status === "draft" ? "Added as a draft. Publish it when it's ready." : row.status === "scheduled" ? `Added. Students see it from ${matWhen(row.publish_at)}.` : "Added. Students can see it.") : "Saved.");
    } catch (e) { $("mt-save").disabled = false; $("mt-save").textContent = isNew ? "Add material" : "Save changes"; fail(errText(e)); }
  };
  if ($("mt-copy")) $("mt-copy").onclick = async () => {
    const to = m.program === "hybrid" ? "in_person" : "hybrid";
    const { id, created_at, updated_at, created_by, updated_by, ...rest } = m;
    const { error } = await sb.from("materials").insert({ ...rest, program: to, status: "draft", publish_at: null, audience: "program", cohort_ids: [], student_ids: [] });
    if (error) return fail(errText(error)); await done(`Copied to ${lab(LMS_PROGRAMS, to)} as a draft.`);
  };
  if ($("mt-del")) $("mt-del").onclick = async () => {
    if (!(await askConfirm({ title: `Remove ${m.title}?`, text: "Students stop seeing it right away." + (m.file_path ? " The uploaded file is deleted." : ""), ok: "Remove", danger: true }))) return;
    const { error } = await sb.from("materials").update({ archived: true }).eq("id", m.id); if (error) return fail(errText(error));
    if (m.file_path && !(S.materials || []).some(x => x.id !== m.id && x.file_path === m.file_path)) await sb.storage.from("materials").remove([m.file_path]);
    await done("Removed.");
  };
  setTimeout(() => $("mt-title").focus(), 50);
}

/* ---------------- Quizzes and Grades (LMS) ----------------
   One multiple-choice quiz per module (1-17) per program, plus a final exam, built in Program Materials.
   Students take them in the Student Portal (the student function grades them; answer keys never reach students).
   Scores are kept unrounded and shown to 2 decimals without rounding up (97.88%, 78.5%); 79% passes.
   Official score: the higher of the first two attempts; if both fail, the first later passing attempt.
   Overall grade: the average of the 17 module quizzes (the final exam is pass/fail on its own).
   Deadline: 5 PM Pacific the day after the module's last theory day on the published Program Schedule
   (final: the day after the last theory day), unless staff set another for the start date or the student. */
const QZ = { ed: null, counts: {}, missing: false };
const QZ_PASS = 79;
const QZ_SHOW = [["after_due", "Score now, answers after the deadline"], ["never", "Score only"], ["now", "Score and answers right away"]];
const qzFind = (prog, mod, fin) => { const ok = q => !q.archived && (fin ? q.is_final : !q.is_final && q.module === mod); return (S.quizzes || []).find(q => ok(q) && q.program === prog) || (S.quizzes || []).find(q => ok(q) && q.program === "all"); };
const qzEff = a => a.adjusted_score != null ? num(a.adjusted_score) : num(a.score);
const qzTrunc = x => Math.floor(num(x) * 100 + 1e-6) / 100;   // 2 decimals, never rounded up
const qzPct = x => x == null ? "–" : qzTrunc(x) + "%";
// The official attempt: best of the first two; if both fail, the first later passing one.
function qzOfficial(atts) {
  const s = atts.filter(a => a.status === "submitted").sort((a, b) => a.attempt_no - b.attempt_no);
  if (!s.length) return null;
  const best = s.slice(0, 2).reduce((m, a) => qzEff(a) > qzEff(m) ? a : m);
  return qzEff(best) >= QZ_PASS ? best : (s.slice(2).find(a => qzEff(a) >= QZ_PASS) || best);
}
const qzAddDays = (d, n) => { const [y, m, dd] = d.split("-").map(Number); return new Date(Date.UTC(y, m - 1, dd + n)).toISOString().slice(0, 10); };
// LMS settings (LMS > Academic Workspace > Settings): quiz deadline time and day, reminders, member visibility.
const lmsCfg = () => { const v = (S.settings && S.settings.lms) || {}; return { deadline_time: v.deadline_time || "17:00", deadline_days: v.deadline_days == null ? 1 : +v.deadline_days, show_members: v.show_members !== false, reminders: { enabled: false, before_hours: 48, overdue: true, failed: true, repeat_days: 3, ...(v.reminders || {}) } }; };
// A date and time in Pacific time as an ISO timestamp (handles daylight saving).
function ptISO(day, hm) {
  const [y, m, d] = day.split("-").map(Number), [H, M] = hm.split(":").map(Number), want = Date.UTC(y, m - 1, d, H, M);
  const fmt = new Intl.DateTimeFormat("en-US", { timeZone: "America/Los_Angeles", hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" });
  let t = want; for (let i = 0; i < 2; i++) { const p = Object.fromEntries(fmt.formatToParts(new Date(t)).map(x => [x.type, x.value])); t += want - Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour, +p.minute); }
  return new Date(t).toISOString();
}
// When a quiz is due for a student: their own deadline, else the start date's, else the schedule's.
function qzDue(qz, items, dls, cohortId, track, studentId) {
  const ov = dls.find(o => o.quiz_id === qz.id && studentId && o.student_id === studentId) || dls.find(o => o.quiz_id === qz.id && !o.student_id && o.cohort_id === cohortId && (!o.track || o.track === track));
  if (ov) return ov.due_at;
  const th = (items || []).filter(i => i.kind === "theory" && (qz.is_final || i.module === qz.module)).map(i => i.day).sort();
  const L = lmsCfg(); return th.length ? ptISO(qzAddDays(th[th.length - 1], L.deadline_days), L.deadline_time) : null;
}
const qzWhen = iso => iso ? new Date(iso).toLocaleString("en-US", { month: "short", day: "numeric", year: "numeric", hour: "numeric", minute: "2-digit" }) : "No deadline";

// ---- Quiz editor (inside Program Materials)
async function qzOpen(id, d) {
  if (id) {
    const qz = S.quizzes.find(x => x.id === id); const { data, error } = await sb.from("quiz_questions").select("*").eq("quiz_id", id).order("seq").order("id");
    if (error) { toast(errText(error)); return; }
    QZ.ed = { quiz: { ...qz }, qs: (data || []).map(x => ({ id: x.id, prompt: x.prompt, choices: [...x.choices], answer: x.answer, points: num(x.points) || 1, feedback: x.feedback || "" })), removed: [] };
  } else {
    const mod = d.module, name = mod ? MODULES[mod - 1] : "";
    QZ.ed = { quiz: { program: ATTN.program, module: mod || null, is_final: !!d.is_final, title: d.is_final ? "Final Examination" : `Module ${mod} Quiz: ${name}`, instructions: "", time_limit_min: null, shuffle: true, show_answers: "after_due", status: "draft" }, qs: [], removed: [] };
  }
  window.scrollTo({ top: 0 }); renderMaterials();
}
// The quiz builder. Used by Program Materials (the current LMS) and by the LMS v2 Learning Hub (QZ.ed.ctx is set:
// the quiz belongs to a Library program or a classroom and sits in one of its topics).
// Each question: the question, 2 to 8 answers, the correct one, points (default 1) and optional feedback.
// Changing questions never changes past attempts: each attempt keeps a snapshot of what the student saw.
function qzEditor(w, edit) {
  const E = QZ.ed, qz = E.quiz, X = E.ctx || null, dis = edit ? "" : " disabled";
  const letter = j => String.fromCharCode(65 + j);
  const totalPts = E.qs.reduce((t, q) => t + (num(q.points) > 0 ? num(q.points) : 1), 0);
  const topicOpts = X ? X.topics.map(t => [t.id, (t.module ? `Module ${t.module}: ` : "") + t.title]) : [];
  w.innerHTML = `<div class="mat-page qz-page">
    ${QZ.missing ? `<p class="warn-note">Run the Quizzes SQL in Supabase to turn on quizzes.</p>` : ""}
    <button class="lnk" type="button" id="qz-back">‹ ${X ? esc(X.back) : "Back to Program Materials"}</button>
    <div class="ws-card"><h3>${qz.id ? "Edit" : "New"} ${qz.is_final ? "final exam" : qz.module ? `module ${qz.module} quiz` : "quiz"}</h3>
      <div class="fg qz-set">
        ${field("qz-title", "Title", qz.title, "text", "w")}
        ${X ? sel("qz-topic", "Topic", E.topic_id || "", topicOpts) + sel("qz-type", "Counts as", qz.is_final ? "final" : "module", [["module", "Module quiz (the topic's module number)"], ["final", "Final exam"]]) : sel("qz-prog", "Program", qz.program, LMS_PROGRAMS.concat([["all", "All programs"]]))}
        ${field("qz-time", "Time limit in minutes (blank = none)", qz.time_limit_min || "", "number")}
        ${sel("qz-show", "After a student submits", qz.show_answers, QZ_SHOW)}
        ${sel("qz-status", "Status", qz.status, [["draft", "Draft: students can't see it"], ["published", "Published: students can take it"]])}
        <div class="f"><span class="lbl">Order</span><label class="chk"><input type="checkbox" id="qz-shuffle"${qz.shuffle ? " checked" : ""}${dis}> Shuffle questions and answers for each attempt</label></div>
        <div class="f w"><label for="qz-instr">Instructions <small>(optional, shown before the quiz starts)</small></label><textarea id="qz-instr" rows="2"${dis}>${esc(qz.instructions || "")}</textarea></div>
      </div>
      <p class="small-note">Passing is ${QZ_PASS}%. Scores show to 2 decimals and are never rounded up. ${qz.is_final ? "The final exam is pass/fail on its own." : "Module quizzes make up the overall grade."} Students can retake as often as they need; the official score is the higher of the first two attempts, or the first later passing attempt if both fail. Editing questions never changes past scores or attempts.</p></div>
    <div class="ws-check-h qz-qhead"><h3>Questions · ${E.qs.length} <small class="qz-tot">· ${+totalPts.toFixed(2)} ${totalPts === 1 ? "point" : "points"} total</small></h3>${edit ? `<div class="ws-acts"><button class="ghost" type="button" id="qz-paste">Import Questions</button><button class="ghost" type="button" id="qz-add">+ Add question</button></div>` : ""}</div>
    ${E.qs.map((q, i) => `<div class="qz-q" data-qi="${i}"><div class="qz-qh"><b>Question ${i + 1}</b>${edit ? `<span><button class="lnk" type="button" data-qmove="${i}:-1"${i ? "" : " disabled"} aria-label="Move up">↑</button><button class="lnk" type="button" data-qmove="${i}:1"${i < E.qs.length - 1 ? "" : " disabled"} aria-label="Move down">↓</button><button class="lnk danger" type="button" data-qdel="${i}">Remove</button></span>` : ""}</div>
      <textarea class="qz-prompt" data-qp="${i}" rows="2" placeholder="Type the question"${dis}>${esc(q.prompt)}</textarea>
      <ol class="qz-ch">${q.choices.map((c, j) => `<li><label class="qz-ok" title="Correct answer"><input type="radio" name="qa-${i}" value="${j}"${q.answer === j ? " checked" : ""}${dis}><span>${letter(j)}</span></label><input type="text" data-qc="${i}:${j}" value="${esc(c)}" placeholder="Answer ${letter(j)}"${dis}>${edit && q.choices.length > 2 ? `<button class="lnk" type="button" data-qcdel="${i}:${j}" aria-label="Remove answer ${letter(j)}">×</button>` : ""}</li>`).join("")}</ol>
      ${edit && q.choices.length < 8 ? `<button class="lnk" type="button" data-qcadd="${i}">+ Add answer</button>` : ""}<small class="qz-hint">Pick the correct answer with the circle on its left.</small>
      <div class="qz-extra"><label>Points <input type="number" min="0.25" step="0.25" data-qpt="${i}" value="${esc(q.points == null ? 1 : q.points)}"${dis}></label><label class="qz-fb">Feedback <small>(optional, shown with the answers)</small><input type="text" data-qfb="${i}" value="${esc(q.feedback || "")}" placeholder="Why this answer is right"${dis}></label></div></div>`).join("") || `<p class="small-note">No questions yet. Add them one by one, or import them from a CSV file or pasted rows.</p>`}
    ${edit ? `<div class="qz-foot"><button class="primary" type="button" id="qz-save">Save quiz</button><button class="ghost" type="button" id="qz-cancel">Cancel</button>${qz.id ? `<button class="danger" type="button" id="qz-del">Delete quiz</button>` : ""}<span class="err" id="qz-err" hidden></span></div>` : ""}</div>`;
  const close = () => { if (X) X.close(); else { QZ.ed = null; renderMaterials(); } };
  $("qz-back").onclick = close;
  if (!edit) { w.querySelectorAll("input,select,textarea").forEach(x => x.disabled = true); return; }
  $("qz-cancel").onclick = close;
  // Typing keeps the draft in memory; adding, removing or moving re-draws.
  const grab = () => { qz.title = $("qz-title").value; if (X) { E.topic_id = +$("qz-topic").value || null; const t = X.topics.find(x => x.id === E.topic_id); qz.is_final = $("qz-type").value === "final"; qz.module = qz.is_final ? null : (t && t.module) || null; } else qz.program = $("qz-prog").value;
    qz.time_limit_min = +$("qz-time").value > 0 ? Math.round(+$("qz-time").value) : null; qz.show_answers = $("qz-show").value; qz.status = $("qz-status").value; qz.shuffle = $("qz-shuffle").checked; qz.instructions = $("qz-instr").value; };
  w.querySelectorAll("[data-qp]").forEach(t => t.oninput = () => { E.qs[+t.dataset.qp].prompt = t.value; });
  w.querySelectorAll("[data-qc]").forEach(t => t.oninput = () => { const [i, j] = t.dataset.qc.split(":").map(Number); E.qs[i].choices[j] = t.value; });
  w.querySelectorAll("[data-qpt]").forEach(t => t.oninput = () => { E.qs[+t.dataset.qpt].points = t.value; const tot = E.qs.reduce((s, q) => s + (num(q.points) > 0 ? num(q.points) : 1), 0); const el = w.querySelector(".qz-tot"); if (el) el.textContent = `· ${+tot.toFixed(2)} ${tot === 1 ? "point" : "points"} total`; });
  w.querySelectorAll("[data-qfb]").forEach(t => t.oninput = () => { E.qs[+t.dataset.qfb].feedback = t.value; });
  w.querySelectorAll(".qz-ch input[type=radio]").forEach(r => r.onchange = () => { E.qs[+r.name.slice(3)].answer = +r.value; });
  const redraw = () => { grab(); qzEditor(w, edit); };
  if (X) { $("qz-topic").onchange = redraw; $("qz-type").onchange = redraw; }
  $("qz-add").onclick = () => { E.qs.push({ prompt: "", choices: ["", "", "", ""], answer: -1, points: 1, feedback: "" }); redraw(); setTimeout(() => { const t = w.querySelector(`[data-qp="${E.qs.length - 1}"]`); if (t) { t.focus(); t.scrollIntoView({ block: "center" }); } }, 30); };
  w.querySelectorAll("[data-qdel]").forEach(b => b.onclick = () => { const [q] = E.qs.splice(+b.dataset.qdel, 1); if (q.id) E.removed.push(q.id); redraw(); });
  w.querySelectorAll("[data-qmove]").forEach(b => b.onclick = () => { const [i, dir] = b.dataset.qmove.split(":").map(Number); const [q] = E.qs.splice(i, 1); E.qs.splice(i + dir, 0, q); redraw(); });
  w.querySelectorAll("[data-qcadd]").forEach(b => b.onclick = () => { E.qs[+b.dataset.qcadd].choices.push(""); redraw(); });
  w.querySelectorAll("[data-qcdel]").forEach(b => b.onclick = () => { const [i, j] = b.dataset.qcdel.split(":").map(Number), q = E.qs[i]; q.choices.splice(j, 1); if (q.answer === j) q.answer = -1; else if (q.answer > j) q.answer--; redraw(); });
  $("qz-paste").onclick = () => { grab(); qzPasteDrawer(() => qzEditor(w, edit)); };
  const fail = m => { const e = $("qz-err"); e.hidden = false; e.textContent = m; };
  $("qz-save").onclick = async () => {
    grab();
    if (!qz.title.trim()) return fail("Give the quiz a title.");
    if (X && !E.topic_id) return fail("Pick the topic it belongs to.");
    if (X && !qz.is_final && !qz.module) return fail("This topic has no module number. Give the topic a module number (topic ⋯ › Edit module number), or make this the final exam.");
    const rows = [];
    for (let i = 0; i < E.qs.length; i++) {
      const q = E.qs[i], keep = q.choices.map((c, j) => [String(c).trim(), j]).filter(([c]) => c), pts = q.points === "" || q.points == null ? 1 : num(q.points);
      if (!String(q.prompt).trim()) return fail(`Question ${i + 1} has no question text.`);
      if (keep.length < 2) return fail(`Question ${i + 1} needs at least 2 answers.`);
      const ans = keep.findIndex(([, j]) => j === q.answer); if (ans < 0) return fail(`Pick the correct answer for question ${i + 1}.`);
      if (!(pts > 0)) return fail(`Question ${i + 1}: points must be more than 0.`);
      rows.push({ id: q.id, seq: i + 1, prompt: String(q.prompt).trim(), choices: keep.map(([c]) => c), answer: ans, points: Math.round(pts * 100) / 100, feedback: String(q.feedback || "").trim() || null });
    }
    if (qz.status === "published" && !rows.length) return fail("Add at least one question before publishing.");
    $("qz-save").disabled = true; $("qz-save").textContent = "Saving…";
    try {
      const meta = { program: X ? X.program : qz.program, module: qz.is_final ? null : qz.module, is_final: qz.is_final, title: qz.title.trim(), instructions: (qz.instructions || "").trim() || null, time_limit_min: qz.time_limit_min, shuffle: qz.shuffle, show_answers: qz.show_answers, status: qz.status };
      if (X) Object.assign(meta, X.owner.classroom_id ? { classroom_id: X.owner.classroom_id } : { lms_program_id: X.owner.program_id });
      let id = qz.id; const isNew = !id;
      if (id) { const { error } = await sb.from("quizzes").update(meta).eq("id", id); if (error) throw error; }
      else { const { data, error } = await sb.from("quizzes").insert(meta).select().single(); if (error) throw error; id = data.id; }
      if (E.removed.length) { const { error } = await sb.from("quiz_questions").delete().in("id", E.removed); if (error) throw error; }
      for (const r of rows.filter(r => r.id)) { const { id: qid, ...rest } = r; const { error } = await sb.from("quiz_questions").update(rest).eq("id", qid); if (error) throw error; }
      const fresh = rows.filter(r => !r.id).map(({ id: _, ...rest }) => ({ ...rest, quiz_id: id }));
      for (let i = 0; i < fresh.length; i += 500) { const { error } = await sb.from("quiz_questions").insert(fresh.slice(i, i + 500)); if (error) throw error; }
      if (X) { await X.saved(id, meta, isNew, E.topic_id); QZ.ed = null; X.redraw(); }
      else { QZ.ed = null; await matLoad(); renderMaterials(); }
      toast(qz.status === "published" ? "Quiz saved and published." : "Quiz saved as a draft.");
    } catch (e) { $("qz-save").disabled = false; $("qz-save").textContent = "Save quiz"; fail(/quizzes_one/.test(e.message || "") ? (qz.is_final ? "There's already a final exam here. Edit that one instead." : "There's already a quiz for that module here. Edit that one instead.") : errText(e)); }
  };
  if ($("qz-del")) $("qz-del").onclick = async () => {
    const { count } = await sb.from("quiz_attempts").select("id", { count: "exact", head: true }).eq("quiz_id", qz.id);
    if (count) {
      if (!(await askConfirm({ title: `Retire ${qz.title}?`, text: `Students have taken it ${count} ${count === 1 ? "time" : "times"}, so it's kept with their scores but hidden. You can then make a new quiz for this ${qz.is_final ? "final" : "module"}.`, ok: "Retire quiz", danger: true }))) return;
      const { error } = await sb.from("quizzes").update({ archived: true, status: "draft" }).eq("id", qz.id); if (error) return fail(errText(error));
      if (X) await sb.from("lms_resources").delete().eq("quiz_id", qz.id);
    } else {
      if (!(await askConfirm({ title: `Delete ${qz.title}?`, text: "The quiz and its questions are deleted. No student has taken it.", ok: "Delete", danger: true }))) return;
      const { error } = await sb.from("quizzes").delete().eq("id", qz.id); if (error) return fail(errText(error));
    }
    if (X) { await lhLoad(X.owner, true); QZ.ed = null; X.redraw(); } else { QZ.ed = null; await matLoad(); renderMaterials(); }
    toast("Done.");
  };
}
// Rows from a CSV file or pasted from Excel / Google Sheets. With a header row, columns are found by name
// (Question, A/B/C/D or Choice 1…, Correct, Points, Feedback). Without one: Question, four answers, Correct, then
// optional Points and Feedback; older pastes (Question, 2 to 8 answers, Correct last) still work.
// Correct is a letter (A, B, C…) or the exact answer text. Returns the good rows and an error per bad line.
function qzParseRows(text) {
  const rows = [], bad = [];
  const split = l => { if (l.includes("\t")) return l.split("\t").map(x => x.trim());
    const out = []; let cur = "", q = false; for (let i = 0; i < l.length; i++) { const ch = l[i]; if (q) { if (ch === '"' && l[i + 1] === '"') { cur += '"'; i++; } else if (ch === '"') q = false; else cur += ch; } else if (ch === '"') q = true; else if (ch === ",") { out.push(cur.trim()); cur = ""; } else cur += ch; } out.push(cur.trim()); return out; };
  const lines = text.replace(/^﻿/, "").split(/\r?\n/);
  let map = null;
  const keyOf = (key, choices) => /^[A-Ha-h]$/.test(key || "") ? key.toUpperCase().charCodeAt(0) - 65 : choices.findIndex(x => x.toLowerCase() === String(key || "").toLowerCase());
  lines.forEach((l, n) => {
    if (!l.trim()) return;
    const c = split(l);
    if (!rows.length && !bad.length && !map && /^(question|prompt|questions)$/i.test(c[0])) {   // header row: map the columns by name
      const h = c.map(x => x.toLowerCase().trim());
      map = { q: 0, ch: h.map((x, i) => /^(([a-h])|choice ?\d|answer ?[a-h1-8]|option ?[a-h1-8])$/.test(x) ? i : -1).filter(i => i > 0), key: h.findIndex(x => /^(correct|correct answer|answer key|key)$/.test(x)), pts: h.findIndex(x => /^points?$/.test(x)), fb: h.findIndex(x => /^(feedback|explanation)$/.test(x)) };
      if (map.key < 0 || map.ch.length < 2) map = null;
      return;
    }
    let prompt, choices, key, pts = "", fb = "";
    if (map) { prompt = c[map.q]; choices = map.ch.map(i => c[i] || "").filter(Boolean); key = c[map.key]; pts = map.pts >= 0 ? c[map.pts] || "" : ""; fb = map.fb >= 0 ? c[map.fb] || "" : ""; }
    else {
      const t = c.slice(); while (t.length && t[t.length - 1] === "") t.pop();
      const four = t.length >= 6 && t.length <= 8 && keyOf(t[5], t.slice(1, 5)) >= 0;
      if (four) { prompt = t[0]; choices = t.slice(1, 5).filter(Boolean); key = t[5]; pts = t[6] || ""; fb = t[7] || ""; }
      else { prompt = t[0]; choices = t.slice(1, -1).filter(Boolean); key = t[t.length - 1]; }
    }
    const ans = keyOf(key, choices), p = pts === "" ? 1 : Number(pts);
    const why = !prompt ? "no question" : choices.length < 2 ? "needs at least 2 answers" : choices.length > 8 ? "more than 8 answers" : !(ans >= 0 && ans < choices.length) ? `the correct answer "${key || ""}" isn't one of its answers` : !(p > 0) ? `points "${pts}" isn't a number above 0` : "";
    if (why) { bad.push({ line: n + 1, why }); return; }
    rows.push({ prompt, choices, answer: ans, points: p, feedback: fb });
  });
  return { rows, bad };
}
function qzPasteDrawer(back) {
  const done = back || renderMaterials;
  $("layer").innerHTML = `<div class="scrim" data-close="1"></div>
  <div class="drawer" role="dialog" aria-modal="true" aria-labelledby="dh-title">
    <div class="dh"><div><h2 id="dh-title">Import questions</h2><p>${esc(QZ.ed.quiz.title)}</p></div><button class="x" type="button" data-close="1" aria-label="Close">×</button></div>
    <form class="db" autocomplete="off"><section>
      <p class="small-note">Upload a CSV file or paste rows from Excel or Google Sheets. Columns: <b>Question</b>, <b>A</b>, <b>B</b>, <b>C</b>, <b>D</b>, <b>Correct</b> (a letter or the answer's exact text), then optional <b>Points</b> (1 if blank) and <b>Feedback</b>. A header row with those names is read by name.</p>
      <div class="f w"><label for="qp-file">CSV file</label><input id="qp-file" type="file" accept=".csv,.tsv,.txt,text/csv,text/plain"></div>
      <div class="f w"><label for="qp-rows">Or paste rows</label><textarea id="qp-rows" rows="10" placeholder="Question,A,B,C,D,Correct,Points,Feedback&#10;Which is a sign of distress?,Calm breathing,Chest pain,Steady pulse,Warm skin,B,1,Chest pain needs a nurse right away"></textarea></div>
      <div id="qp-sum" aria-live="polite"></div></section></form>
    <div class="df"><button class="primary" type="button" id="qp-add" disabled>Add questions</button><button class="ghost" type="button" data-close="1">Cancel</button></div></div>`;
  const upd = () => { const { rows, bad } = qzParseRows($("qp-rows").value); $("qp-add").disabled = !rows.length || bad.length > 0;
    $("qp-add").textContent = rows.length ? `Add ${rows.length} ${rows.length === 1 ? "question" : "questions"}` : "Add questions";
    $("qp-sum").innerHTML = !rows.length && !bad.length ? "" : `<p class="small-note"><b>${rows.length}</b> ${rows.length === 1 ? "question" : "questions"} ready${rows.length ? ` · ${+rows.reduce((t, r) => t + r.points, 0).toFixed(2)} points` : ""}.</p>${bad.length ? `<div class="warn-note"><b>Fix ${bad.length} ${bad.length === 1 ? "row" : "rows"} before adding:</b><ul class="qp-bad">${bad.slice(0, 12).map(b => `<li>Line ${b.line}: ${esc(b.why)}</li>`).join("")}${bad.length > 12 ? `<li>…and ${bad.length - 12} more</li>` : ""}</ul></div>` : ""}`; };
  $("qp-rows").oninput = upd;
  $("qp-file").onchange = async e => { const f = e.target.files[0]; if (!f) return; if (f.size > 2097152) return toast("That file is over 2 MB."); $("qp-rows").value = await f.text(); upd(); };
  $("qp-add").onclick = () => { const { rows } = qzParseRows($("qp-rows").value); QZ.ed.qs.push(...rows); closeDrawer(); done(); toast(`${rows.length} questions added. Save the quiz to keep them.`); };
  setTimeout(() => $("qp-rows").focus(), 50);
}


// ---- Gradebook
const GR = { show: "all", key: "", data: null, sel: new Set(), ctx: null };   // ctx: { r, reload } while a classroom's Scores tab uses it
const qzSrc = q => [q.id].concat(q.copied_from ? [q.copied_from] : []);   // a classroom quiz also counts attempts on the program quiz it was copied from
const GR_COLS = "id, quiz_id, student_id, attempt_no, started_at, submitted_at, due_at, late, correct, total, points_earned, points_total, score, adjusted_score, adjusted_reason, adjusted_by, adjusted_at, status";
async function grLoad(force) {
  if (!S.lmsMembers) await lmsMembersLoad();
  const key = `${ATTN.cohort}|${ATTN.track}`; if (!force && GR.key === key && GR.data) return;
  const roster = ATTN.cohort ? lmsRoster(ATTN.cohort).sort((a, b) => a.last_name.localeCompare(b.last_name) || a.first_name.localeCompare(b.first_name)) : [], ids = roster.map(s => s.id);
  const [a, d, p] = await Promise.all([
    ids.length ? sb.from("quiz_attempts").select(GR_COLS).in("student_id", ids) : Promise.resolve({ data: [] }),
    sb.from("quiz_deadlines").select("*"),
    ATTN.cohort ? sb.from("program_schedules").select("published").eq("cohort_id", ATTN.cohort).eq("track", ATTN.track).maybeSingle() : Promise.resolve({ data: null })]);
  GR.key = key; GR.data = { roster, atts: a.data || [], dls: (d.data || []).filter(x => x.cohort_id === ATTN.cohort || ids.includes(x.student_id)), items: (p.data && p.data.published) || [], missing: !!a.error };
}
// Everything the gradebook shows for one student and quiz.
function grCell(s, qz) {
  const G = GR.data, atts = G.atts.filter(a => a.student_id === s.id && qzSrc(qz).includes(a.quiz_id) && a.status !== "voided");
  const off = qzOfficial(atts), due = qzDue(qz, G.items, G.dls, s.cohort_id, attTrackOf(s), s.id), over = !!due && new Date(due) < new Date();
  return { atts, off, due, score: off ? qzEff(off) : null, pass: !!off && qzEff(off) >= QZ_PASS, missing: !off && over, open: atts.some(a => a.status === "in_progress"), late: !!off && off.late };
}
async function renderGrades(force) {
  const w = $("wrap"); if (!w || S.page !== "grades") return;
  GR.ctx = null;
  const { coh } = lmsCohorts(), edit = can("training", 2), prog = ATTN.program;
  if (!S.materials) { w.innerHTML = `<div class="gr-page"><p class="small-note">Loading…</p></div>`; await matLoad(); }
  await grLoad(force); if (S.page !== "grades") return;
  const G = GR.data, mods = MODULES.map((_, i) => qzFind(prog, i + 1, false)), fin = qzFind(prog, null, true);
  const rows = G.roster.map(s => { const cells = mods.map(q => q && q.status === "published" ? grCell(s, q) : null), f = fin && fin.status === "published" ? grCell(s, fin) : null;
    const graded = cells.filter(c => c && c.off), avg = graded.length ? graded.reduce((t, c) => t + c.score, 0) / graded.length : null, offered = cells.filter(Boolean);
    const all = offered.concat(f ? [f] : []);
    return { s, cells, f, avg, n: graded.length, passedAll: all.length > 0 && all.every(c => c.pass) && offered.length === 17,
      failed: all.some(c => c.off && !c.pass), missing: all.some(c => c.missing), late: all.some(c => c.late) }; });
  const pick = rows.filter(r => GR.show === "all" || (GR.show === "passed" ? r.passedAll : GR.show === "failed" ? r.failed : GR.show === "missing" ? r.missing : r.late));
  const cell = (c, s, q) => !q ? `<td class="gr-c na" title="No quiz yet">·</td>` : !c ? `<td class="gr-c na" title="Not published">·</td>`
    : `<td class="gr-c ${c.off ? (c.pass ? "pass" : "fail") : c.missing ? "miss" : c.open ? "open" : ""}" data-grc="${esc(s.id)}|${q.id}" tabindex="0" role="button" title="${esc(`${q.title}: ${c.off ? qzPct(c.score) + (c.pass ? " passed" : " not passed") : c.missing ? "missing, was due " + qzWhen(c.due) : c.open ? "in progress" : c.due ? "due " + qzWhen(c.due) : "no deadline yet"}${c.atts.length ? ` · ${c.atts.filter(a => a.status === "submitted").length} attempt(s)` : ""}`)}">${c.off ? qzTrunc(c.score) + (c.late ? "<sup>L</sup>" : "") : c.missing ? "Missing" : c.open ? "…" : ""}</td>`;
  const colAvg = getter => { const v = rows.map(getter).filter(x => x != null); return v.length ? qzPct(v.reduce((a, b) => a + b, 0) / v.length) : "–"; };
  const nPass = rows.filter(r => r.passedAll).length, nFail = rows.filter(r => r.failed).length;
  const status = r => r.passedAll ? `<span class="pill ok">Passed</span>` : r.failed ? `<span class="pill hold">Not passed</span>` : r.missing ? `<span class="pill due">Missing work</span>` : `<span class="pill off">In progress</span>`;
  w.innerHTML = `<div class="gr-page">
    ${QZ.missing || G.missing ? `<p class="warn-note">Run the Quizzes SQL in Supabase to turn on quizzes and grades.</p>` : ""}
    <div class="att-bar lms-bar">${lmsPicker()}</div>
    <div class="gr-stats">${[["Students", rows.length], ["Passed", nPass], ["Not passed", nFail], ["Incomplete", rows.length - nPass]].map(([l, n]) => `<div class="gr-stat"><small>${l}</small><b>${n}</b></div>`).join("")}</div>
    <div class="mat-tools"><div class="tabs" role="group" aria-label="Show">${[["all", "All students"], ["passed", "Passed"], ["failed", "Not passed"], ["missing", "Missing"], ["late", "Late"]].map(([k, l]) => `<button type="button" data-grshow="${k}" aria-pressed="${GR.show === k}">${l}</button>`).join("")}</div>
      ${edit ? `<button class="primary" type="button" id="gr-remind">Send reminders${GR.sel.size ? ` (${GR.sel.size})` : ""}</button>` : ""}<button class="ghost" type="button" id="gr-dl">Deadlines</button><button class="ghost" type="button" id="gr-csv">Export grades</button></div>
    ${!mods.some(Boolean) && !fin ? `<div class="empty bill-empty"><h3>No quizzes yet</h3><p>Make module quizzes in Program Materials; their scores show here.</p><button class="primary" type="button" data-page="materials">Open Program Materials</button></div>` : ""}
    ${!G.items.length && coh ? `<p class="small-note">No published Program Schedule for this start date, so quizzes have no automatic deadlines. Publish it in Academic Workspace, or set deadlines here.</p>` : ""}
    <div class="ov-tablewrap gr-scroll"><table class="gr-grid"><thead><tr><th class="gr-name">${edit ? `<input type="checkbox" id="gr-all" aria-label="Tick everyone shown"${pick.length && pick.every(r => GR.sel.has(r.s.id)) ? " checked" : ""}> ` : ""}Student</th>${mods.map((q, i) => `<th title="${esc(q ? q.title : "Module " + (i + 1) + ": no quiz yet")}">M${i + 1}</th>`).join("")}<th title="${esc(fin ? fin.title : "No final exam yet")}">Final</th><th>Overall</th><th>Status</th></tr></thead>
      <tbody>${pick.map(r => `<tr><td class="gr-name">${edit ? `<input type="checkbox" data-grsel="${esc(r.s.id)}" aria-label="Tick ${esc(r.s.first_name)}"${GR.sel.has(r.s.id) ? " checked" : ""}> ` : ""}<button class="doc__name" type="button" data-bstu="${esc(r.s.id)}">${esc(r.s.last_name + ", " + r.s.first_name)}</button></td>${r.cells.map((c, i) => cell(c, r.s, mods[i])).join("")}${cell(r.f, r.s, fin)}<td class="gr-avg">${r.avg == null ? "–" : qzPct(r.avg)}<small>${r.n}/17</small></td><td>${status(r)}</td></tr>`).join("")
        || `<tr><td colspan="21" class="small-note">${rows.length ? "No students match." : "No paid students on this start date and schedule."}</td></tr>`}</tbody>
      ${rows.length ? `<tfoot><tr><td class="gr-name">Class average</td>${mods.map((_, i) => `<td>${colAvg(r => r.cells[i] && r.cells[i].off ? r.cells[i].score : null)}</td>`).join("")}<td>${colAvg(r => r.f && r.f.off ? r.f.score : null)}</td><td>${colAvg(r => r.avg)}</td><td></td></tr></tfoot>` : ""}</table></div>
    <p class="small-note">Passing is ${QZ_PASS}% (shown to 2 decimals, never rounded up). Overall is the average of the module quizzes taken so far. <sup>L</sup> = submitted after the deadline. Click a score for every attempt.</p></div>`;
  wireLmsPicker(() => renderGrades());
  w.querySelectorAll("[data-grshow]").forEach(b => b.onclick = () => { GR.show = b.dataset.grshow; renderGrades(); });
  w.querySelectorAll("[data-grc]").forEach(td => { const go = () => { const [sid, qid] = td.dataset.grc.split("|"); grAttempts(G.roster.find(s => String(s.id) === sid), S.quizzes.find(q => q.id === +qid)); }; td.onclick = go; td.onkeydown = e => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); go(); } }; });
  $("gr-dl").onclick = () => grDeadlines(mods.concat([fin]).filter(Boolean), edit);
  if (edit) {
    w.querySelectorAll("[data-grsel]").forEach(c => c.onchange = () => { if (c.checked) GR.sel.add(c.dataset.grsel); else GR.sel.delete(c.dataset.grsel); renderGrades(); });
    $("gr-all").onchange = e => { pick.forEach(r => e.target.checked ? GR.sel.add(r.s.id) : GR.sel.delete(r.s.id)); renderGrades(); };
    $("gr-remind").onclick = () => remindDrawer(G.roster.filter(s => GR.sel.has(s.id)), pick.map(r => r.s));
  }
  $("gr-csv").onclick = () => {
    const head = ["Student ID", "Last name", "First name"].concat(mods.map((_, i) => "M" + (i + 1)), ["Final", "Overall", "Quizzes graded", "Status"]);
    const lines = rows.map(r => [r.s.student_code || "", r.s.last_name, r.s.first_name].concat(r.cells.map(c => c && c.off ? qzTrunc(c.score) : c && c.missing ? "Missing" : ""), [r.f && r.f.off ? qzTrunc(r.f.score) : "", r.avg == null ? "" : qzTrunc(r.avg), r.n, r.passedAll ? "Passed" : r.failed ? "Not passed" : r.missing ? "Missing work" : "In progress"]));
    const csv = [head].concat(lines).map(l => l.map(v => /[",\n]/.test(String(v)) ? `"${String(v).replace(/"/g, '""')}"` : v).join(",")).join("\r\n");
    const a = document.createElement("a"); a.href = URL.createObjectURL(new Blob([csv], { type: "text/csv" })); a.download = `Grades ${lab(PROGRAMS, prog)} ${coh ? coh.start_date : ""} ${ATTN.track}.csv`; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  };
}
// Every attempt for one student and quiz, with corrections and a deadline just for them.
function grAttempts(s, qz) {
  const edit = can("training", 2), c = grCell(s, qz), all = GR.data.atts.filter(a => a.student_id === s.id && qzSrc(qz).includes(a.quiz_id)).sort((a, b) => a.attempt_no - b.attempt_no);
  const own = GR.data.dls.find(o => o.quiz_id === qz.id && o.student_id === s.id);
  const dtLocal = iso => { const x = new Date(iso); x.setMinutes(x.getMinutes() - x.getTimezoneOffset()); return x.toISOString().slice(0, 16); };
  $("layer").innerHTML = `<div class="scrim" data-close="1"></div>
  <div class="drawer" role="dialog" aria-modal="true" aria-labelledby="dh-title">
    <div class="dh"><div><h2 id="dh-title">${esc(s.first_name + " " + s.last_name)}</h2><p>${esc(qz.title)} · ${c.off ? `official ${qzPct(c.score)} ${c.pass ? "(passed)" : "(not passed)"}` : "no score yet"} · due ${esc(qzWhen(c.due))}</p></div><button class="x" type="button" data-close="1" aria-label="Close">×</button></div>
    <div class="db"><section><h3>Attempts</h3>
      ${all.length ? `<table class="ws-tpls gr-att"><thead><tr><th>#</th><th>Submitted</th><th>Score</th><th></th></tr></thead><tbody>${all.map(a => `<tr class="${a.status === "voided" ? "void" : ""}"><td>${a.attempt_no}${c.off && c.off.id === a.id ? ` <span class="pill ok">Official</span>` : ""}</td>
        <td>${a.status === "in_progress" ? `Started ${esc(qzWhen(a.started_at))}` : esc(qzWhen(a.submitted_at))}${a.late ? ` <span class="pill due">Late</span>` : ""}${a.status === "voided" ? ` <span class="pill off">Voided</span>` : ""}</td>
        <td>${a.status === "submitted" || a.status === "voided" ? `<b>${qzPct(qzEff(a))}</b> <small>${a.correct}/${a.total}${a.points_total != null && num(a.points_total) !== num(a.total) ? ` · ${num(a.points_earned)}/${num(a.points_total)} pts` : ""}</small>${a.adjusted_score != null ? `<br><small>Corrected from ${qzPct(a.score)} by ${esc(a.adjusted_by || "")}: ${esc(a.adjusted_reason || "")}</small>` : a.status === "voided" && a.adjusted_reason ? `<br><small>${esc(a.adjusted_reason)}</small>` : ""}` : "In progress"}</td>
        <td>${edit && a.status === "submitted" ? `<button class="lnk" type="button" data-grfix="${a.id}">Correct</button> <button class="lnk danger" type="button" data-grvoid="${a.id}">Void</button>` : ""}</td></tr>`).join("")}</tbody></table>` : `<p class="small-note">No attempts yet.</p>`}
      <div id="gr-fixbox" hidden class="fg"><div class="f"><label for="gr-fix">New score (%)</label><input id="gr-fix" type="number" min="0" max="100" step="0.01"></div><div class="f w"><label for="gr-why">Reason (kept in the log)</label><input id="gr-why"></div><div class="f"><button class="primary" type="button" id="gr-fixsave">Save correction</button></div></div></section>
    <section><h3>Deadline for ${esc(s.first_name)}</h3><p class="small-note">${own ? `Extended to ${esc(qzWhen(own.due_at))}${own.reason ? ": " + esc(own.reason) : ""}.` : `Same as the start date: ${esc(qzWhen(c.due))}.`} Students can always retake; a deadline only marks work as late or missing.</p>
      ${edit ? `<div class="fg"><div class="f"><label for="gr-due">New deadline</label><input id="gr-due" type="datetime-local" value="${own ? dtLocal(own.due_at) : c.due ? dtLocal(c.due) : ""}"></div><div class="f w"><label for="gr-duewhy">Reason</label><input id="gr-duewhy" value="${esc(own ? own.reason || "" : "")}"></div>
        <div class="f"><button class="ghost" type="button" id="gr-duesave">Save deadline</button>${own ? ` <button class="lnk" type="button" id="gr-dueclear">Use the start date's</button>` : ""}</div></div>` : ""}</section></div>
    <div class="df">${edit ? `<button class="ghost" type="button" id="gr-one">${GR.ctx ? "Remind" : "Email"} ${esc(s.first_name)}${GR.ctx ? "" : " a reminder"}</button>` : ""}<button class="ghost" type="button" data-close="1">Close</button><span class="err" id="save-err" hidden></span></div></div>`;
  const fail = m => { const e = $("save-err"); e.hidden = false; e.textContent = m; };
  const done = async msg => { if (GR.ctx) await GR.ctx.reload(); else { await grLoad(true); renderGrades(); } grAttempts(s, qz); toast(msg); };
  let fixId = null;
  if ($("gr-one")) $("gr-one").onclick = () => GR.ctx ? lgRemind(GR.ctx.r, [s], [s]) : remindDrawer([s], [s]);
  document.querySelectorAll("[data-grfix]").forEach(b => b.onclick = () => { fixId = +b.dataset.grfix; const a = all.find(x => x.id === fixId); $("gr-fixbox").hidden = false; $("gr-fix").value = qzTrunc(qzEff(a)); $("gr-why").value = ""; $("gr-fix").focus(); });
  if ($("gr-fixsave")) $("gr-fixsave").onclick = async () => {
    const v = Number($("gr-fix").value), why = $("gr-why").value.trim();
    if (!($("gr-fix").value !== "" && v >= 0 && v <= 100)) return fail("Enter a score from 0 to 100.");
    if (!why) return fail("Add the reason for the correction.");
    const { error } = await sb.from("quiz_attempts").update({ adjusted_score: v, adjusted_reason: why }).eq("id", fixId); if (error) return fail(errText(error));
    await done("Score corrected. It's in the log.");
  };
  document.querySelectorAll("[data-grvoid]").forEach(b => b.onclick = async () => {
    const why = await askText({ title: "Void this attempt?", text: "It stops counting toward the official score. It stays in the history.", ok: "Void attempt", danger: true }); if (!why) return;
    const { error } = await sb.from("quiz_attempts").update({ status: "voided", adjusted_reason: why }).eq("id", +b.dataset.grvoid); if (error) return fail(errText(error));
    await done("Attempt voided.");
  });
  if ($("gr-duesave")) $("gr-duesave").onclick = async () => {
    if (!$("gr-due").value) return fail("Choose the new deadline.");
    await sb.from("quiz_deadlines").delete().eq("quiz_id", qz.id).eq("student_id", s.id);
    const { error } = await sb.from("quiz_deadlines").insert({ quiz_id: qz.id, student_id: s.id, cohort_id: s.cohort_id, due_at: new Date($("gr-due").value).toISOString(), reason: $("gr-duewhy").value.trim() || null });
    if (error) return fail(errText(error)); await done("Deadline saved for " + s.first_name + ".");
  };
  if ($("gr-dueclear")) $("gr-dueclear").onclick = async () => { const { error } = await sb.from("quiz_deadlines").delete().eq("quiz_id", qz.id).eq("student_id", s.id); if (error) return fail(errText(error)); await done("Back to the start date's deadline."); };
}
// Deadlines for the whole start date: the schedule's, or another one.
function grDeadlines(quizzes, edit) {
  const G = GR.data, R = GR.ctx && GR.ctx.r, cid = R ? R.cohort_id : ATTN.cohort, trk = R ? R.track : ATTN.track, coh = S.cohorts.find(c => c.id === cid);
  const dtLocal = iso => { const x = new Date(iso); x.setMinutes(x.getMinutes() - x.getTimezoneOffset()); return x.toISOString().slice(0, 16); };
  const base = q => qzDue(q, G.items, [], cid, trk, null), own = q => G.dls.find(o => o.quiz_id === q.id && !o.student_id && o.cohort_id === cid && (!o.track || o.track === trk));
  $("layer").innerHTML = `<div class="scrim" data-close="1"></div>
  <div class="drawer" role="dialog" aria-modal="true" aria-labelledby="dh-title">
    <div class="dh"><div><h2 id="dh-title">Quiz deadlines</h2><p>${R ? esc(R.name) : `${coh ? esc(fmtDate(coh.start_date)) : ""} · ${esc(ATTN.program === "in_person" ? "In-Person" : ATTN.track === "weekend" ? "Weekend" : "Weekday")}`}</p></div><button class="x" type="button" data-close="1" aria-label="Close">×</button></div>
    <div class="db"><section><p class="small-note">By default a quiz is due at ${esc(lmsDeadlineText())} after its module's last theory day on the published Program Schedule (the final exam: the day after the last theory day). Set another date to change it for everyone on this start date and schedule. Students can still retake after a deadline.</p>
      <table class="ws-tpls"><thead><tr><th>Quiz</th><th>From the schedule</th><th>Deadline</th></tr></thead><tbody>${quizzes.map(q => `<tr><td>${esc(q.is_final ? "Final" : "M" + q.module)} <small>${esc(q.title)}</small></td><td>${esc(qzWhen(base(q)))}</td>
        <td><input type="datetime-local" data-gdl="${q.id}" value="${own(q) ? dtLocal(own(q).due_at) : ""}"${edit ? "" : " disabled"}></td></tr>`).join("")}</tbody></table></section></div>
    <div class="df">${edit ? `<button class="primary" type="button" id="gdl-save">Save deadlines</button>` : ""}<button class="ghost" type="button" data-close="1">${edit ? "Cancel" : "Close"}</button><span class="err" id="save-err" hidden></span></div></div>`;
  if (!edit) return;
  $("gdl-save").onclick = async () => {
    $("gdl-save").disabled = true;
    try {
      for (const inp of document.querySelectorAll("[data-gdl]")) {
        const q = quizzes.find(x => x.id === +inp.dataset.gdl), o = own(q), v = inp.value ? new Date(inp.value).toISOString() : null;
        if (o && (!v || new Date(o.due_at).getTime() !== new Date(v).getTime())) { const { error } = await sb.from("quiz_deadlines").delete().eq("id", o.id); if (error) throw error; }
        if (v && (!o || new Date(o.due_at).getTime() !== new Date(v).getTime())) { const { error } = await sb.from("quiz_deadlines").insert({ quiz_id: q.id, cohort_id: cid, track: trk, due_at: v }); if (error) throw error; }
      }
      closeDrawer(); if (GR.ctx) await GR.ctx.reload(); else { await grLoad(true); renderGrades(); } toast("Deadlines saved.");
    } catch (e) { $("gdl-save").disabled = false; const er = $("save-err"); er.hidden = false; er.textContent = errText(e); }
  };
}

/* ---------------- Reminders, Members and LMS Settings (LMS Part 5) ---------------- */
async function lmsCall(path, body) {
  const { data } = await sb.auth.getSession();
  const res = await fetch(CFG.supabaseUrl + "/functions/v1/lms/" + path, { method: "POST", headers: { "Content-Type": "application/json", Authorization: "Bearer " + (data.session && data.session.access_token), apikey: CFG.supabaseKey }, body: JSON.stringify(body || {}) });
  let j = {}; try { j = await res.json(); } catch (e) {}
  if (!res.ok) throw new Error(j.error || "The LMS helper didn't answer (" + res.status + ").");
  return j;
}
const lmsDeadlineText = () => { const L = lmsCfg(), [h, m] = L.deadline_time.split(":").map(Number);
  return `${(h % 12) || 12}:${String(m).padStart(2, "0")} ${h < 12 ? "AM" : "PM"} Pacific, ${L.deadline_days === 0 ? "the same day" : L.deadline_days === 1 ? "the day" : L.deadline_days + " days"}`; };
// Email quiz reminders now: to the ticked students, or everyone shown. Each student gets only their own quiz summary.
function remindDrawer(ticked, shown) {
  const pickN = ticked.length ? "ticked" : "shown", list = () => ($("rm-to") && $("rm-to").value === "shown" ? shown : ticked.length ? ticked : shown);
  $("layer").innerHTML = `<div class="scrim" data-close="1"></div>
  <div class="drawer" role="dialog" aria-modal="true" aria-labelledby="dh-title">
    <div class="dh"><div><h2 id="dh-title">Send quiz reminders</h2><p>By email from the CAL ACE mailbox</p></div><button class="x" type="button" data-close="1" aria-label="Close">×</button></div>
    <form class="db" autocomplete="off"><section><div class="fg">
      ${ticked.length && ticked.length !== shown.length ? sel("rm-to", "To", pickN, [["ticked", `Ticked students (${ticked.length})`], ["shown", `Everyone shown (${shown.length})`]], "w") : `<div class="f w"><span class="lbl">To</span><p class="small-note">${shown.length === 1 ? esc(shown[0].first_name + " " + shown[0].last_name) : `${shown.length} students`}</p></div>`}
      ${field("rm-subj", "Subject", "Your CAL ACE quizzes", "text", "w")}
      <div class="f w"><label for="rm-msg">Message <small>({first_name} becomes each student's first name)</small></label><textarea id="rm-msg" rows="5">This is a friendly reminder to keep up with your module quizzes in the Student Portal. You need ${QZ_PASS}% to pass, and you can retake a quiz if you need to.</textarea></div>
      <label class="chk f w"><input type="checkbox" id="rm-sum" checked> Add each student's own quiz summary (what's due, past due or needs a retake, with a link)</label>
    </div><p class="small-note">Every email goes to one student and mentions only their own quizzes and scores. It's sent from the Gmail account connected on the Google Cloud page and recorded in the Logs.</p></section></form>
    <div class="df"><button class="primary" type="button" id="rm-send">Send</button><button class="ghost" type="button" data-close="1">Cancel</button><span class="err" id="save-err" hidden></span></div></div>`;
  $("rm-send").onclick = async () => {
    const to = list(), b = $("rm-send"), er = $("save-err");
    if (!to.length) { er.hidden = false; er.textContent = "No students to send to."; return; }
    if (!(await askConfirm({ title: `Email ${to.length} ${to.length === 1 ? "student" : "students"}?`, text: `"${$("rm-subj").value.trim()}" goes out now.`, ok: "Send" }))) return;
    b.disabled = true; b.textContent = "Sending…";
    try {
      const r = await lmsCall("remind", { student_ids: to.map(s => s.id), subject: $("rm-subj").value, message: $("rm-msg").value, summary: $("rm-sum").checked });
      closeDrawer(); GR.sel.clear(); if (S.page === "grades") renderGrades();
      toast(`${r.sent} ${r.sent === 1 ? "reminder" : "reminders"} sent.${r.failed.length ? ` ${r.failed.length} not sent: ${r.failed.slice(0, 2).join("; ")}${r.failed.length > 2 ? "…" : ""}` : ""}`);
    } catch (e) { b.disabled = false; b.textContent = "Send"; er.hidden = false; er.textContent = e.message; }
  };
  setTimeout(() => $("rm-subj").focus(), 50);
}

// ---- Members: students from enrollment (plus exceptions added by hand) and instructors from the Program Schedule.
async function renderMembers() {
  const w = $("wrap"); if (!w || S.page !== "members") return;
  const { coh } = lmsCohorts(), edit = can("training", 2);
  if (!S.lmsMembers) { w.innerHTML = `<div class="mem-page"><p class="small-note">Loading…</p></div>`; await lmsMembersLoad(); if (S.page !== "members") return; }
  const key = `${ATTN.cohort}|${ATTN.track}`;
  if (coh && S.memSched !== key) { const { data } = await sb.from("program_schedules").select("published").eq("cohort_id", ATTN.cohort).eq("track", ATTN.track).maybeSingle(); S.memInst = ((data && data.published) || []).map(i => i.instructor).filter(Boolean); S.memSched = key; if (S.page !== "members") return; }
  const mine = (S.lmsMembers || []).filter(m => m.cohort_id === ATTN.cohort && (!m.track || ATTN.program === "in_person" || m.track === ATTN.track));
  const added = mine.filter(m => m.kind === "student" && !m.removed_at), insts = mine.filter(m => m.kind === "instructor" && !m.removed_at), gone = mine.filter(m => m.removed_at);
  const roster = coh ? lmsRoster(coh.id).sort((a, b) => a.last_name.localeCompare(b.last_name) || a.first_name.localeCompare(b.first_name)) : [];
  const left = coh ? S.students.filter(s => s.cohort_id === coh.id && (s.withdrawn || s.dropped) && (ATTN.program === "in_person" || attTrackOf(s) === ATTN.track)) : [];
  const schedInst = [...new Set(S.memInst || [])].map(n => [n, (S.memInst || []).filter(x => x === n).length]);
  const siteName = s => { const x = siteOf(s); return x ? (x.short_name || x.name) : ""; };
  w.innerHTML = `<div class="mem-page">
    ${S.lmsMembersMissing ? `<p class="warn-note">Run the Members SQL in Supabase to add members by hand.</p>` : ""}
    <div class="att-bar lms-bar">${lmsPicker()}</div>
    <div class="ws-card"><div class="ws-check-h"><div><h3>Instructors · ${schedInst.length + insts.length}</h3><p class="small-note">From the instructors on this start date's published Program Schedule, plus any added here.</p></div>${edit && coh ? `<button class="ghost" type="button" id="mem-addi">+ Add instructor</button>` : ""}</div>
      <ul class="mem-list">${schedInst.map(([n, c]) => `<li><span class="mem-av">${esc(n.slice(0, 1))}</span><span><b>${esc(n)}</b><small>${c} ${c === 1 ? "item" : "items"} on the schedule</small></span><span class="pill ok">From schedule</span></li>`).join("")}
        ${insts.map(m => `<li><span class="mem-av">${esc(m.name.slice(0, 1))}</span><span><b>${esc(m.name)}</b><small>${m.email ? esc(m.email) + " · " : ""}added by ${esc(m.added_by)}: ${esc(m.reason)}</small></span><span class="pill go">Added by hand</span>${edit ? `<button class="lnk danger" type="button" data-memrm="${m.id}">Remove</button>` : ""}</li>`).join("")}</ul>
      ${schedInst.length + insts.length ? "" : `<p class="small-note">No instructors yet. Add them to the Program Schedule items, or add one here.</p>`}</div>
    <div class="ws-card"><div class="ws-check-h"><div><h3>Students · ${roster.length}</h3><p class="small-note">Everyone paid and active on this start date and schedule, kept in step with enrollment. Add an exception by hand (for example a transfer still being paid) with a reason.</p></div>${edit && coh ? `<button class="ghost" type="button" id="mem-adds">+ Add student</button>` : ""}</div>
      ${roster.length ? `<table class="ws-tpls mem-tbl"><thead><tr><th>Student</th><th>Student ID</th><th>Email</th><th>Clinical facility</th><th></th></tr></thead><tbody>${roster.map(s => { const m = added.find(x => x.student_id === s.id);
        return `<tr><td><button class="doc__name" type="button" data-bstu="${esc(s.id)}">${esc(s.last_name + ", " + s.first_name)}</button>${m ? ` <span class="pill go" title="${esc("Added by " + m.added_by + ": " + m.reason)}">Added by hand</span>` : ""}</td><td>${esc(s.student_code || "")}</td><td>${s.email ? `<a href="mailto:${esc(s.email)}">${esc(s.email)}</a>` : ""}</td><td>${esc(siteName(s))}</td>
          <td>${m && edit ? `<button class="lnk danger" type="button" data-memrm="${m.id}">Remove</button>` : ""}</td></tr>`; }).join("")}</tbody></table>` : `<p class="small-note">No students on this start date and schedule yet.</p>`}</div>
    ${left.length || gone.length ? `<div class="ws-card"><h3>No longer here</h3><p class="small-note">Kept for the record. Their scores and attendance aren't deleted.</p>
      <ul class="mem-list">${left.map(s => `<li><span class="mem-av off">${esc(s.first_name.slice(0, 1))}</span><span><b>${esc(s.last_name + ", " + s.first_name)}</b><small>${s.dropped ? "Dropped" : "Withdrawn"}</small></span><span class="pill off">${s.dropped ? "Dropped" : "Withdrawn"}</span></li>`).join("")}
        ${gone.map(m => { const s = m.student_id && S.students.find(x => x.id === m.student_id); return `<li><span class="mem-av off">${esc(((s ? s.first_name : m.name) || "?").slice(0, 1))}</span><span><b>${esc(s ? s.last_name + ", " + s.first_name : m.name)}</b><small>${m.kind === "student" ? "Student" : "Instructor"} removed ${esc(fmtDate(String(m.removed_at).slice(0, 10)))} by ${esc(m.removed_by || "")}${m.removed_reason ? ": " + esc(m.removed_reason) : ""}</small></span><span class="pill off">Removed</span></li>`; }).join("")}</ul></div>` : ""}
  </div>`;
  wireLmsPicker(renderMembers);
  if (!edit) return;
  const done = async msg => { closeDrawer(); await lmsMembersLoad(); renderMembers(); toast(msg); };
  w.querySelectorAll("[data-memrm]").forEach(b => b.onclick = async () => {
    const m = S.lmsMembers.find(x => x.id === +b.dataset.memrm);
    const why = await askText({ title: "Remove from this start date?", text: m.kind === "student" ? "They stop showing in this start date's LMS lists. Their scores and attendance are kept." : "They stop showing as an instructor here.", ok: "Remove", danger: true }); if (!why) return;
    const { error } = await sb.from("lms_members").update({ removed_at: new Date().toISOString(), removed_reason: why }).eq("id", m.id); if (error) return toast(errText(error));
    await done("Removed. It's in the log.");
  });
  if ($("mem-addi")) $("mem-addi").onclick = () => memDrawer("instructor");
  if ($("mem-adds")) $("mem-adds").onclick = () => memDrawer("student");
  async function memDrawer(kind) {
    const isS = kind === "student", inRoster = new Set(roster.map(s => s.id));
    const pool = S.students.filter(s => !inRoster.has(s.id) && !s.withdrawn && !s.dropped).sort((a, b) => a.last_name.localeCompare(b.last_name));
    const names = [...new Set((S.events || []).map(e => e.instructor).concat(S.memInst || []).filter(Boolean))].sort();
    $("layer").innerHTML = `<div class="scrim" data-close="1"></div>
    <div class="drawer" role="dialog" aria-modal="true" aria-labelledby="dh-title">
      <div class="dh"><div><h2 id="dh-title">Add ${isS ? "a student" : "an instructor"}</h2><p>${esc(lab(PROGRAMS, ATTN.program))} · ${esc(fmtDate(coh.start_date))}${ATTN.program === "hybrid" ? " · " + esc(ATTN.track === "weekend" ? "Weekend" : "Weekday") : ""}</p></div><button class="x" type="button" data-close="1" aria-label="Close">×</button></div>
      <form class="db" autocomplete="off"><section><div class="fg">
        ${isS ? `<div class="f w"><label for="mm-q">Find the student</label><input id="mm-q" type="search" placeholder="Type a name"><select id="mm-s" size="8" class="mem-pick">${pool.slice(0, 400).map(s => `<option value="${esc(s.id)}">${esc(s.last_name + ", " + s.first_name)}${s.cohort_id ? " · " + esc(fmtDate((S.cohorts.find(c => c.id === s.cohort_id) || {}).start_date || "")) : ""}</option>`).join("")}</select></div>`
          : `<div class="f"><label for="mm-name">Name</label><input id="mm-name" list="mm-names"><datalist id="mm-names">${names.map(n => `<option value="${esc(n)}">`).join("")}</datalist></div>${field("mm-email", "Email (optional)", "", "email")}`}
        <div class="f w"><label for="mm-why">Reason (kept in the log)</label><input id="mm-why" placeholder="${isS ? "For example: transferred from the Oct 6 start date" : "For example: covering clinicals at Sample Hospital"}"></div>
      </div></section></form>
      <div class="df"><button class="primary" type="button" id="mm-save">Add</button><button class="ghost" type="button" data-close="1">Cancel</button><span class="err" id="save-err" hidden></span></div></div>`;
    if (isS) $("mm-q").oninput = () => { const q = $("mm-q").value.toLowerCase(); [...$("mm-s").options].forEach(o => o.hidden = !!q && !o.textContent.toLowerCase().includes(q)); };
    $("mm-save").onclick = async () => {
      const fail = m => { const e = $("save-err"); e.hidden = false; e.textContent = m; };
      const why = $("mm-why").value.trim(); if (!why) return fail("Add the reason.");
      const row = { cohort_id: ATTN.cohort, track: ATTN.program === "in_person" ? null : ATTN.track, kind, reason: why };
      if (isS) { row.student_id = $("mm-s").value; if (!row.student_id) return fail("Pick the student."); }
      else { row.name = $("mm-name").value.trim(); row.email = $("mm-email").value.trim() || null; if (!row.name) return fail("Enter the instructor's name."); }
      const { error } = await sb.from("lms_members").insert(row); if (error) return fail(errText(error));
      await done(`${isS ? "Student" : "Instructor"} added. It's in the log.`);
    };
    setTimeout(() => (isS ? $("mm-q") : $("mm-name")).focus(), 50);
  }
}

// ---- LMS Settings (Academic Workspace > Settings)
function lmsSettingsView(edit) {
  const L = lmsCfg(), R = L.reminders, dis = edit ? "" : " disabled";
  return `<div class="ws-card"><h3>Quiz deadlines</h3>
      <div class="fg"><div class="f"><label for="ls-time">Due at (Pacific time)</label><input id="ls-time" type="time" value="${esc(L.deadline_time)}"${dis}></div>
        <div class="f"><label for="ls-days">Days after the module's last theory day</label><input id="ls-days" type="number" min="0" max="14" value="${L.deadline_days}"${dis}></div></div>
      <p class="small-note">Now: ${esc(lmsDeadlineText())} after the module's last theory day on the published Program Schedule. Changing it moves deadlines that haven't been set by hand. Students can always retake after a deadline.</p></div>
    <div class="ws-card"><h3>Grading</h3><p class="small-note">Passing is ${QZ_PASS}%. Scores show to 2 decimals and are never rounded up (97.88%, 78.5%). The official score is the higher of the first two attempts; if both fail, the first later passing attempt. The overall grade is the average of the 17 module quizzes; the final exam is pass/fail on its own. These follow CAL ACE policy and aren't changed here.</p></div>
    <div class="ws-card"><h3>Automatic quiz reminders</h3>
      <label class="chk"><input type="checkbox" id="ls-on"${R.enabled ? " checked" : ""}${dis}> Send automatic reminders every morning (8 AM Pacific)</label>
      <div class="fg"><div class="f"><label for="ls-before">Before a deadline (hours; 0 = don't)</label><input id="ls-before" type="number" min="0" max="168" value="${+R.before_hours || 0}"${dis}></div>
        <div class="f"><label for="ls-repeat">Repeat missed and failed reminders every (days)</label><input id="ls-repeat" type="number" min="1" max="30" value="${+R.repeat_days || 3}"${dis}></div></div>
      <label class="chk"><input type="checkbox" id="ls-over"${R.overdue ? " checked" : ""}${dis}> After a missed deadline</label>
      <label class="chk"><input type="checkbox" id="ls-fail"${R.failed ? " checked" : ""}${dis}> When the official score isn't passing yet</label>
      <p class="small-note">Each student gets one email with only their own quizzes, from the Gmail account connected on the Google Cloud page. Reminders stop once a quiz is passed.</p>
      ${edit ? `<button class="ghost" type="button" id="ls-preview">See who would get one today</button>` : ""}</div>
    <div class="ws-card"><h3>Members</h3><label class="chk"><input type="checkbox" id="ls-mem"${L.show_members ? " checked" : ""}${dis}> Students can see their classmates (first name and last initial) and instructors in the Student Portal</label></div>
    ${edit ? `<div class="qz-foot"><button class="primary" type="button" id="ls-save">Save settings</button><span class="err" id="save-err" hidden></span></div>` : ""}`;
}
function wireLmsSettings(edit) {
  if (!edit) return;
  $("ls-save").onclick = async () => {
    const er = $("save-err"), t = $("ls-time").value, d = +$("ls-days").value;
    if (!/^\d{2}:\d{2}$/.test(t)) { er.hidden = false; er.textContent = "Choose the time quizzes are due."; return; }
    if (!(d >= 0 && d <= 14)) { er.hidden = false; er.textContent = "Days after should be 0 to 14."; return; }
    const value = { ...((S.settings && S.settings.lms) || {}), deadline_time: t, deadline_days: d, show_members: $("ls-mem").checked,
      reminders: { enabled: $("ls-on").checked, before_hours: Math.max(0, +$("ls-before").value || 0), overdue: $("ls-over").checked, failed: $("ls-fail").checked, repeat_days: Math.max(1, +$("ls-repeat").value || 3) } };
    $("ls-save").disabled = true;
    const { error } = await sb.from("settings").upsert({ key: "lms", value, updated_at: new Date().toISOString() });
    $("ls-save").disabled = false;
    if (error) { er.hidden = false; er.textContent = errText(error); return; }
    S.settings.lms = value; GR.key = ""; renderWorkspace(); toast("LMS settings saved.");
  };
  $("ls-preview").onclick = async () => {
    const b = $("ls-preview"); b.disabled = true; b.textContent = "Checking…";
    try { const r = await lmsCall("run", { send: false }); b.disabled = false; b.textContent = "See who would get one today"; remindPreview(r); }
    catch (e) { b.disabled = false; b.textContent = "See who would get one today"; toast(e.message); }
  };
}
function remindPreview(r) {
  const kind = { before: "due soon", overdue: "past due", failed: "not passed" };
  $("layer").innerHTML = `<div class="scrim" data-close="1"></div>
  <div class="drawer" role="dialog" aria-modal="true" aria-labelledby="dh-title">
    <div class="dh"><div><h2 id="dh-title">Today's automatic reminders</h2><p>${r.total} ${r.total === 1 ? "student" : "students"}${r.enabled ? "" : " · automatic reminders are off"}</p></div><button class="x" type="button" data-close="1" aria-label="Close">×</button></div>
    <div class="db"><section>${r.preview.length ? `<table class="ws-tpls"><thead><tr><th>Student</th><th>About</th></tr></thead><tbody>${r.preview.map(p => `<tr><td>${esc(p.name)}</td><td>${p.items.map(i => `${esc(i.quiz)}: ${kind[i.kind]}${i.score != null ? " (" + qzPct(i.score) + ")" : ""}`).join("<br>")}</td></tr>`).join("")}</tbody></table>` : `<p class="small-note">No one needs a reminder right now.</p>`}
      <p class="small-note">${r.enabled ? "These go out automatically tomorrow morning if nothing changes." : "Turn on automatic reminders and save to send these every morning."}</p></section></div>
    <div class="df">${r.total ? `<button class="primary" type="button" id="rp-send">Send these now</button>` : ""}<button class="ghost" type="button" data-close="1">Close</button><span class="err" id="save-err" hidden></span></div></div>`;
  if ($("rp-send")) $("rp-send").onclick = async () => {
    if (!(await askConfirm({ title: `Email ${r.total} ${r.total === 1 ? "student" : "students"} now?`, text: "Each gets one reminder about their own quizzes.", ok: "Send now" }))) return;
    const b = $("rp-send"); b.disabled = true; b.textContent = "Sending…";
    try { const x = await lmsCall("run", { send: true }); closeDrawer(); toast(`${x.sent} sent${x.failed ? `, ${x.failed} failed` : ""}.`); }
    catch (e) { b.disabled = false; b.textContent = "Send these now"; const er = $("save-err"); er.hidden = false; er.textContent = e.message; }
  };
}
async function loadAttDays() {
  const key = `${ATTN.cohort}|${ATTN.track}`; if (ATTN.key === key) return; ATTN.key = key; ATTN.days = [];
  if (!ATTN.cohort) return;
  const { data } = await sb.from("class_days").select("day, kind, label").eq("cohort_id", ATTN.cohort).eq("track", ATTN.track).in("kind", Object.keys(ATT_KINDS)).order("day");
  ATTN.days = data || [];
  if (!ATTN.days.some(d => d.day === ATTN.day)) { const past = ATTN.days.filter(d => d.day <= ISO_TODAY); ATTN.day = (ATTN.days.find(d => d.day === ISO_TODAY) || past[past.length - 1] || ATTN.days[0] || {}).day || null; }
}
async function loadAttRecs() {
  if (!ATTN.cohort) { ATTN.recs = []; return; }
  const { data, error } = await pagedRows(() => sb.from("attendance").select("*").eq("cohort_id", ATTN.cohort).eq("track", ATTN.track).order("id"));   // 34 students x 31 days passes 1,000
  ATTN.recs = data || []; ATTN.missing = !!error;
}
// The attendance sheet: one block per clinical facility, students down the side, class days across the top
// (like the Google Sheets the office used). Click a cell to mark Present / Absent and add a note.
async function renderAttendance() {
  const w = $("wrap"); if (!w || S.page !== "attendance") return;
  // Same start dates as Class Configuration and the student list: one program at a time, running and upcoming first
  // (soonest first), then finished ones (newest first); archived dates only if students are still on them.
  const { coh } = lmsCohorts();
  // Only paid students (any confirmed payment, like the student list's "Paid" filter), grouped by clinical facility.
  const paid = paidIds();
  const siteName = s => { const x = siteOf(s); return x ? (x.short_name || x.name) : ""; };
  if (!w.querySelector(".att-sheet")) w.innerHTML = `<div class="att-page"><p class="small-note">Loading…</p></div>`;
  await loadAttDays(); await loadAttRecs();
  if (S.page !== "attendance") return;
  const edit = can("training", 2), cfg = attCfg();
  // Theory | Clinicals (| Make-up when the calendar has make-up days).
  const grpOf = k => k === "theory" ? "theory" : k === "clin" ? "clin" : "makeup";
  // CNA Hybrid also gets the Zoom tabs: Sync Zoom, Review Exceptions, Verify Attendance.
  const kindTabs = [["theory", "Theory"], ["clin", "Clinicals"], ["makeup", "Make-up"]].filter(([g]) => g !== "makeup" || ATTN.days.some(d => grpOf(d.kind) === "makeup"))
    .concat(ATTN.program === "hybrid" ? [["zoom", "Sync Zoom"], ["review", "Review Exceptions"], ["verify", "Verify Attendance"]] : []);
  const ZK = ["zoom", "review", "verify"].includes(ATTN.kind) && ATTN.program === "hybrid";
  if (!ATTN.kind) { const td = ATTN.days.find(d => d.day === ISO_TODAY); ATTN.kind = td ? grpOf(td.kind) : "theory"; }
  if (!kindTabs.some(([g]) => g === ATTN.kind)) ATTN.kind = "theory";
  const cols = ATTN.days.filter(d => grpOf(d.kind) === ATTN.kind);
  const roster = S.students.filter(s => s.cohort_id === ATTN.cohort && attTrackOf(s) === ATTN.track && !s.dropped && !s.withdrawn && paid.has(s.id))
    .sort((a, b) => (!siteName(a)) - (!siteName(b)) || siteName(a).localeCompare(siteName(b)) || a.last_name.localeCompare(b.last_name) || a.first_name.localeCompare(b.first_name));
  const groups = []; roster.forEach(s => { const k = siteName(s) || "No clinical facility yet", g = groups[groups.length - 1]; if (g && g.name === k) g.list.push(s); else groups.push({ name: k, site: siteOf(s), list: [s] }); });
  const rec = (s, d) => ATTN.recs.find(r => r.student_id === s.id && r.day === d.day && r.kind === d.kind);
  const statusOf = (s, d) => { const r = rec(s, d); return r ? r.status : d.day < ISO_TODAY && (d.kind === "theory" || d.kind === "clin") ? "absent" : d.day === ISO_TODAY ? "open" : "none"; };
  const sched = ATTN.program === "in_person" ? "In-Person" : ATTN.track === "weekend" ? "Weekend" : "Weekday";
  const month = coh ? new Date(coh.start_date + "T00:00:00").toLocaleDateString("en-US", { month: "long", year: "numeric" }) : "";
  const banner = ATTN.kind === "clin" ? "Clinical Attendance" : ATTN.kind === "makeup" ? "Make-up Attendance" : "Theory Attendance";
  const md = d => { const x = new Date(d + "T00:00:00"); return `${x.getMonth() + 1}/${x.getDate()}`; };
  const cell = (s, d) => {
    const r = rec(s, d), st = statusOf(s, d), tip = [fmtDate(d.day), ATT_KINDS[d.kind], st === "present" ? "Present" : st === "absent" ? (r ? "Absent" : "Absent (no check-in)") : st === "open" ? "Today: not checked in yet" : "", r && r.source === "student" && r.checked_in_at ? "Checked in " + new Date(r.checked_in_at).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" }) : "", r && r.note ? "Note: " + r.note : "", r ? "By " + (r.source === "student" ? "student check-in" : r.source === "zoom" ? `Zoom: ${r.minutes || 0} min${r.session ? " in the " + (r.session === "am" ? "morning" : "evening") + " session" : ""}${(r.flags || []).length ? " (" + r.flags.map(f => ATT_FLAGS[f] || f).join(", ") + ")" : ""}` : r.marked_by) : "", r && r.verified_at ? "Verified by " + r.verified_by : r && r.source === "zoom" ? "Not verified yet" : ""].filter(Boolean).join(" · ");
    return `<td class="att-c ${st}${r ? "" : " auto"}${r && r.source === "zoom" && !r.verified_at ? " unverified" : ""}${d.day === ISO_TODAY ? " today" : ""}${r && r.note ? " noted" : ""}" title="${esc(tip)}"${edit ? ` data-atc="${esc(s.id)}|${d.day}|${d.kind}" tabindex="0" role="button" aria-label="${esc(s.first_name + " " + s.last_name + ": " + tip)}"` : ""}>${st === "present" ? "✓" : st === "absent" ? "A" : ""}</td>`;
  };
  const total = s => { const due = cols.filter(d => d.day <= ISO_TODAY && (d.kind === "theory" || d.kind === "clin")); return `${due.filter(d => statusOf(s, d) === "present").length}/${due.length}`; };
  w.innerHTML = `<div class="att-page">
    ${ATTN.missing ? `<p class="warn-note">Run the attendance SQL in Supabase to turn attendance on.</p>` : ""}
    <div class="att-bar">
      ${lmsPicker()}
      <div class="f att-zoom"><label for="at-zoom">Class Zoom link <small>(students see it after checking in)</small></label><div class="att-zoomrow"><input id="at-zoom" type="url" placeholder="https://zoom.us/j/…" value="${esc(cfg.zoom_url || "")}"${edit ? "" : " disabled"}>${edit ? `<button class="ghost" type="button" id="at-zsave">Save</button>` : ""}</div></div>
    </div>
    ${ATTN.days.length ? `<div class="att-pick"><div class="tabs" role="group" aria-label="Class type">${kindTabs.map(([g, l]) => `<button type="button" data-atkind="${g}" aria-pressed="${ATTN.kind === g}">${l}</button>`).join("")}</div>
        ${ZK ? "" : `<span class="att-legend"><i class="att-c present">✓</i> Present <i class="att-c absent">A</i> Absent <i class="att-c absent auto">A</i> No check-in <i class="att-c present unverified">✓</i> From Zoom, not verified <i class="att-c today"></i> Today${edit ? " · Click a cell to change it" : ""}</span>`}</div>`
      : `<div class="empty bill-empty"><h3>No class days</h3><p>This start date has no theory or clinical days for this schedule in the class calendar.</p></div>`}
    ${ZK ? `<div id="att-zk" class="att-zk"><p class="small-note">Loading…</p></div>` : cols.length && groups.length ? groups.map(g => `<div class="att-sheet">
      <div class="ov-tablewrap att-scroll"><table class="att-grid" style="width:max(100%, ${400 + cols.length * 58 + 72}px)"><colgroup><col class="w-id"><col class="w-ln"><col class="w-fn">${cols.map(() => `<col class="w-d">`).join("")}<col class="w-tot"></colgroup>
        <thead>
          <tr><th class="att-title" colspan="3">${esc(month)} - ${esc(g.name === "No clinical facility yet" ? "" : g.name + " ")}${esc(sched)}</th><th class="att-banner" colspan="${cols.length + 1}">${banner}</th></tr>
          <tr><th class="att-site" colspan="3">Clinical Site: ${esc(g.site ? (g.site.name || g.site.short_name) : "Not assigned yet")}</th><th class="att-banner-sub" colspan="${cols.length + 1}">${g.list.length} ${g.list.length === 1 ? "student" : "students"}</th></tr>
          <tr class="att-cols"><th class="c-id">Student ID</th><th class="c-ln">Last Name</th><th class="c-fn">First Name</th>${cols.map(d => `<th class="att-d${d.day === ISO_TODAY ? " today" : ""}" title="${esc(fmtDate(d.day) + " · " + ATT_KINDS[d.kind] + (d.label ? " · " + d.label : ""))}"${edit && d.day <= ISO_TODAY ? ` data-atcol="${d.day}|${d.kind}" role="button" tabindex="0"` : ""}>${md(d.day)}</th>`).join("")}<th class="att-tot">Present</th></tr>
        </thead>
        <tbody>${g.list.map(s => `<tr><td class="c-id">${esc(s.student_code || "")}</td><td class="c-ln"><button class="doc__name" type="button" data-bstu="${esc(s.id)}">${esc(s.last_name)}</button></td><td class="c-fn">${esc(s.first_name)}</td>${cols.map(d => cell(s, d)).join("")}<td class="att-tot">${total(s)}</td></tr>`).join("")}</tbody>
      </table></div></div>`).join("")
      : cols.length ? `<div class="empty bill-empty"><h3>No paid students</h3><p>No paid students on this start date and schedule yet.</p></div>` : ATTN.days.length ? `<p class="small-note">No ${esc(kindTabs.find(([g]) => g === ATTN.kind)[1].toLowerCase())} days on this schedule.</p>` : ""}
    ${edit && cols.length && groups.length ? `<p class="small-note">Theory: students check in from the Student Portal; a past class with no check-in shows A. Clinicals: click a cell, or click a date to mark everyone on it. Hover a cell for who marked it and any note.</p>` : ""}
  </div>`;
  wireAttendance(roster);
  if (ZK) return attZoom(ATTN.kind, edit);
  const t = w.querySelector(".att-d.today"); if (t) w.querySelectorAll(".att-scroll").forEach(sc => { const x = sc.querySelector(".att-d.today"); if (x) sc.scrollLeft = Math.max(0, x.offsetLeft - sc.clientWidth / 2); });
}
/* ---- Zoom attendance (CNA Hybrid theory): Sync Zoom, Review Exceptions, Verify Attendance ----
   The zoom edge function makes the AM/PM meetings, gives each student a personal join link, pulls Zoom's reports
   every night and works out each class day: a full session (3 h 45 min of a 4-hour session) is 4 hours; partial
   sessions and attendees Zoom couldn't match come here for review. Instructors verify Zoom attendance. */
const ATT_FLAGS = { late: "joined late", left_early: "left early", reconnected: "reconnected", partial: "not a full session", no_zoom: "not in the Zoom report" };
async function zoomCall(path, body) {
  const { data } = await sb.auth.getSession();
  const res = await fetch(CFG.supabaseUrl + "/functions/v1/zoom/" + path, { method: "POST", headers: { "Content-Type": "application/json", Authorization: "Bearer " + (data.session && data.session.access_token), apikey: CFG.supabaseKey }, body: JSON.stringify(body || {}) });
  let j = {}; try { j = await res.json(); } catch (e) {}
  if (!res.ok) throw new Error(j.error || "The Zoom helper didn't answer (" + res.status + ").");
  return j;
}
const zoomCfg = () => ({ enabled: false, host_email: "", full_minutes: 225, late_minutes: 10, ...((S.settings && S.settings.zoom) || {}) });
async function attZoom(tab, edit) {
  const box = $("att-zk"); if (!box) return;
  const [mt, reg, pr] = await Promise.all([
    sb.from("zoom_meetings").select("*").eq("cohort_id", ATTN.cohort).eq("track", ATTN.track).eq("status", "active"),
    sb.from("zoom_registrants").select("meeting_id, student_id"),
    sb.from("zoom_participation").select("*").eq("ignored", false).is("student_id", null)]);
  if (S.page !== "attendance" || !$("att-zk")) return;
  if (mt.error) { box.innerHTML = `<p class="warn-note">Run the Zoom attendance SQL in Supabase to turn this on.</p>`; return; }
  const meetings = mt.data || [], roster = lmsRoster(ATTN.cohort), Z = zoomCfg(), mins = m => `${Math.floor(m / 60)} h ${Math.round(m % 60)} min`;
  const name = id => { const s = S.students.find(x => x.id === id); return s ? `${s.last_name}, ${s.first_name}` : "Unknown"; };
  const done = async msg => { await loadAttRecs(); toast(msg); renderAttendance(); };
  if (tab === "zoom") {
    const regs = (reg.data || []).filter(r => meetings.some(m => m.id === r.meeting_id));
    box.innerHTML = `<div class="ws-card"><div class="ws-check-h"><div><h3>Zoom connection</h3><p class="small-note">Zoom attendance is <b>${Z.enabled ? "on" : "off"}</b>. When it's on and a start date has meetings, students join with the blue Join Zoom buttons and their hours come from Zoom's reports instead of check-in. A full session is ${mins(Z.full_minutes)} of the 4 hours; AM and PM time never combine.</p></div>
        <button class="ghost" type="button" id="zk-test">Test connection</button></div><div id="zk-conn"></div>
        ${edit ? `<div class="fg"><label class="chk f w"><input type="checkbox" id="zk-on"${Z.enabled ? " checked" : ""}> Use Zoom for CNA Hybrid theory attendance</label>
          <div class="f"><label for="zk-host">Zoom user who hosts the classes</label><input id="zk-host" type="email" list="zk-hosts" value="${esc(Z.host_email)}" placeholder="instructor@…"><datalist id="zk-hosts"></datalist></div>
          <div class="f"><button class="primary" type="button" id="zk-save">Save</button></div></div>` : ""}</div>
      <div class="ws-card"><div class="ws-check-h"><div><h3>Meetings for this start date</h3><p class="small-note">One recurring meeting for the morning session (9:00 AM - 1:00 PM) and one for the evening (5:00 PM - 9:00 PM), on this start date's theory and make-up days. Each student gets a personal link, so Zoom's report knows who they are.</p></div></div>
        ${meetings.length ? `<table class="ws-tpls"><thead><tr><th>Session</th><th>Zoom meeting</th><th>Class days</th><th>Personal links</th><th>Last synced</th></tr></thead><tbody>${["am", "pm"].map(sess => { const m = meetings.find(x => x.session === sess); if (!m) return `<tr><td>${sess === "am" ? "Morning" : "Evening"}</td><td colspan="4" class="small-note">Not made yet</td></tr>`;
          const n = regs.filter(r => r.meeting_id === m.id).length; return `<tr><td>${sess === "am" ? "Morning" : "Evening"}</td><td>${esc(m.zoom_id)}<br><small>host ${esc(m.host_email || "")}</small></td><td>${(m.occurrences || []).length}</td><td>${n} of ${roster.length}${n < roster.length ? ` <span class="pill due">${roster.length - n} missing</span>` : ""}</td><td>${m.last_synced_at ? esc(new Date(m.last_synced_at).toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })) : "Never"}</td></tr>`; }).join("")}</tbody></table>`
          : `<p class="small-note">No Zoom meetings for this start date and schedule yet.</p>`}
        ${edit ? `<div class="ws-acts zk-acts">${meetings.length < 2 ? `<button class="primary" type="button" id="zk-make">Create Zoom meetings</button>` : ""}${meetings.length ? `<button class="ghost" type="button" id="zk-reg">Update links and class days</button><button class="ghost" type="button" id="zk-sync">Sync Zoom now</button>` : ""}</div>` : ""}
        <p class="small-note">Zoom is synced every night after the evening session. Sync now pulls every past class day of this start date.</p></div>`;
    const busy = async (b, fn) => { const t = b.textContent; b.disabled = true; b.textContent = "Working…"; try { await fn(); } catch (e) { toast(e.message); } if (b.isConnected) { b.disabled = false; b.textContent = t; } };
    $("zk-test").onclick = () => busy($("zk-test"), async () => {
      const r = await zoomCall("test"), c = $("zk-conn");
      c.innerHTML = r.connected ? `<p class="ws-good">Connected to Zoom. ${r.reports ? "Meeting reports are available." : `<b>Meeting reports aren't available</b> (${esc(r.reportProblem || "")}). They need a Pro or higher plan and the report scopes on the app.`}</p>`
        : `<p class="ws-err">Not connected: ${esc(r.problem || "")}</p>`;
      if (r.users && $("zk-hosts")) $("zk-hosts").innerHTML = r.users.map(u => `<option value="${esc(u.email)}">${esc(u.name)}${u.licensed ? "" : " (basic, 40-minute limit)"}</option>`).join("");
    });
    if (!edit) return;
    $("zk-save").onclick = () => busy($("zk-save"), async () => {
      const value = { ...Z, enabled: $("zk-on").checked, host_email: $("zk-host").value.trim() };
      const { error } = await sb.from("settings").upsert({ key: "zoom", value, updated_at: new Date().toISOString() }); if (error) throw error;
      S.settings.zoom = value; toast("Zoom settings saved."); renderAttendance();
    });
    if ($("zk-make")) $("zk-make").onclick = async () => {
      const host = $("zk-host").value.trim() || Z.host_email; if (!host) { toast("Enter the Zoom user who hosts the classes first."); return; }
      if (!(await askConfirm({ title: "Create the Zoom meetings?", text: `Two recurring meetings (morning and evening) are made in Zoom under ${host} for this start date's theory and make-up days, and every student gets a personal link.`, ok: "Create meetings" }))) return;
      busy($("zk-make"), async () => { const r = await zoomCall("create", { cohort_id: ATTN.cohort, track: ATTN.track, host_email: host }); await done(`Meetings ready. ${r.registered} personal links made${r.failed.length ? `; ${r.failed.length} couldn't be made (${r.failed.slice(0, 2).join("; ")})` : ""}.`); });
    };
    if ($("zk-reg")) $("zk-reg").onclick = () => busy($("zk-reg"), async () => { const r = await zoomCall("register", { cohort_id: ATTN.cohort, track: ATTN.track }); await done(`${r.registered} new personal links${r.days_added ? `; ${r.days_added} missing class ${r.days_added === 1 ? "day" : "days"} added` : ""}${r.days_removed ? `; ${r.days_removed} non-class ${r.days_removed === 1 ? "day" : "days"} removed` : ""}${r.failed.length ? `; ${r.failed.length} couldn't be made (${r.failed.slice(0, 2).join("; ")})` : ""}.`); });
    if ($("zk-sync")) $("zk-sync").onclick = () => busy($("zk-sync"), async () => { const r = await zoomCall("sync", { cohort_id: ATTN.cohort, track: ATTN.track }); await done(`Zoom synced: ${r.updated} attendance days updated.${r.errors.length ? " Problems: " + r.errors.join("; ") : ""}`); });
    return;
  }
  const zrecs = ATTN.recs.filter(r => r.source === "zoom");
  if (tab === "review") {
    const unm = (pr.data || []).filter(p => meetings.some(m => m.id === p.meeting_id));
    const people = new Map(); unm.forEach(p => { const k = `${p.day}|${p.session}|${(p.email || p.name || "").toLowerCase()}`; if (!people.has(k)) people.set(k, { ...p, rows: [] }); people.get(k).rows.push(p); });
    const partial = zrecs.filter(r => (r.flags || []).includes("partial") && !r.verified_at).sort((a, b) => a.day.localeCompare(b.day));
    const nozoom = zrecs.filter(r => (r.flags || []).includes("no_zoom") && !r.verified_at).sort((a, b) => a.day.localeCompare(b.day));
    const opts = `<option value="">Match to…</option>` + roster.slice().sort((a, b) => a.last_name.localeCompare(b.last_name)).map(s => `<option value="${esc(s.id)}">${esc(s.last_name + ", " + s.first_name)}</option>`).join("");
    const segMin = p => Math.round((Date.parse(p.leave_time) - Date.parse(p.join_time)) / 60000);
    const partRow = r => `<tr><td>${esc(fmtDate(r.day))}</td><td>${esc(name(r.student_id))}</td><td>${r.detail ? `AM ${mins(r.detail.am_minutes || 0)} · PM ${mins(r.detail.pm_minutes || 0)}` : esc(r.note || "")}</td>
      <td>${edit ? `<button class="lnk" type="button" data-zkpres="${r.id}">Count as present</button> <button class="lnk" type="button" data-zkabs="${r.id}">Keep absent</button>` : ""}</td></tr>`;
    box.innerHTML = `<div class="ws-card"><h3>Zoom attendees we couldn't match · ${people.size}</h3><p class="small-note">Someone joined without their personal link (or with another email). Match them to a student and their time counts; ignore anyone who isn't a student (an instructor or a guest). Display names alone are never matched.</p>
        ${people.size ? `<table class="ws-tpls"><thead><tr><th>Day</th><th>Zoom name</th><th>Email</th><th>Time</th><th></th></tr></thead><tbody>${[...people.entries()].map(([k, p]) => `<tr><td>${esc(fmtDate(p.day))} ${p.session === "am" ? "AM" : "PM"}</td><td>${esc(p.name || "")}</td><td>${esc(p.email || "")}</td><td>${p.rows.reduce((a, x) => a + segMin(x), 0)} min</td>
          <td>${edit ? `<select data-zkmatch="${esc(k)}" aria-label="Match ${esc(p.name || "")}">${opts}</select> <button class="lnk" type="button" data-zkign="${esc(k)}">Ignore</button>` : ""}</td></tr>`).join("")}</tbody></table>` : `<p class="ws-good">Everyone in the Zoom reports is matched.</p>`}</div>
      <div class="ws-card"><h3>Partial sessions · ${partial.length}</h3><p class="small-note">Zoom shows time in class but not one full session (AM and PM time don't combine). Decide each one; it's logged.</p>
        ${partial.length ? `<table class="ws-tpls"><thead><tr><th>Day</th><th>Student</th><th>Zoom time</th><th></th></tr></thead><tbody>${partial.map(partRow).join("")}</tbody></table>` : `<p class="ws-good">No partial sessions to review.</p>`}</div>
      <div class="ws-card"><h3>Not in the Zoom reports · ${nozoom.length}</h3><p class="small-note">Marked absent because Zoom has no time for them that day. If they attended some other way (a make-up, a phone call-in), count them as present with a note.</p>
        ${nozoom.length ? `<table class="ws-tpls"><thead><tr><th>Day</th><th>Student</th><th>Zoom time</th><th></th></tr></thead><tbody>${nozoom.map(partRow).join("")}</tbody></table>` : `<p class="ws-good">Nothing to review.</p>`}</div>`;
    if (!edit) return;
    box.querySelectorAll("[data-zkmatch]").forEach(sl => sl.onchange = async () => {
      if (!sl.value) return; const p = people.get(sl.dataset.zkmatch), ids = p.rows.map(x => x.id);
      const { error } = await sb.from("zoom_participation").update({ student_id: sl.value, matched_by: "manual" }).in("id", ids); if (error) return toast(errText(error));
      try { await zoomCall("recompute", { cohort_id: ATTN.cohort, track: ATTN.track, day: p.day }); } catch (e) { toast(e.message); }
      await done(`Matched to ${name(sl.value)}. ${fmtDate(p.day)} was worked out again.`);
    });
    box.querySelectorAll("[data-zkign]").forEach(b => b.onclick = async () => {
      const p = people.get(b.dataset.zkign); const { error } = await sb.from("zoom_participation").update({ ignored: true }).in("id", p.rows.map(x => x.id)); if (error) return toast(errText(error));
      await done("Ignored.");
    });
    const decide = async (id, present) => {
      const r = ATTN.recs.find(x => x.id === id), why = await askText({ title: present ? "Count as present?" : "Keep as absent?", text: `${name(r.student_id)}, ${fmtDate(r.day)}. Add the reason (kept with the record).`, ok: present ? "Count as present" : "Keep absent" }); if (!why) return;
      const { error } = await sb.from("attendance").update({ status: present ? "present" : "absent", source: "staff", marked_by: S.me.email, credited_hours: present ? 4 : 0, note: why, verified_by: S.me.email, verified_at: new Date().toISOString() }).eq("id", id);
      if (error) return toast(errText(error)); await done(present ? "Counted as present and verified." : "Kept as absent and verified.");
    };
    box.querySelectorAll("[data-zkpres]").forEach(b => b.onclick = () => decide(+b.dataset.zkpres, true));
    box.querySelectorAll("[data-zkabs]").forEach(b => b.onclick = () => decide(+b.dataset.zkabs, false));
    return;
  }
  // Verify Attendance: Zoom-based days waiting for an instructor's OK.
  const todo = zrecs.filter(r => !r.verified_at).sort((a, b) => a.day.localeCompare(b.day) || name(a.student_id).localeCompare(name(b.student_id)));
  const nDone = zrecs.length - todo.length;
  box.innerHTML = `<div class="ws-card"><div class="ws-check-h"><div><h3>Waiting for verification · ${todo.length}</h3><p class="small-note">Zoom shows connection time, not engagement. Check each day against what you saw in class, then verify it. Verified days are what the official records (E276C) use. ${nDone} already verified.</p></div>
      ${edit && todo.length ? `<div class="ws-acts"><button class="primary" type="button" id="zv-sel">Verify ticked</button></div>` : ""}</div>
    ${todo.length ? `<table class="ws-tpls zv-tbl"><thead><tr>${edit ? `<th><input type="checkbox" id="zv-all" aria-label="Tick all"></th>` : ""}<th>Day</th><th>Student</th><th>Result</th><th>Zoom</th><th>Flags</th></tr></thead><tbody>${todo.map(r => `<tr>${edit ? `<td><input type="checkbox" data-zv="${r.id}"></td>` : ""}<td>${esc(fmtDate(r.day))}</td><td>${esc(name(r.student_id))}</td>
      <td><span class="pill ${r.status === "present" ? "ok" : "hold"}">${r.status === "present" ? "Present · 4 h" : "Absent"}</span></td><td>${r.session ? (r.session === "am" ? "AM " : "PM ") : ""}${mins(r.minutes || 0)}</td><td>${(r.flags || []).map(f => `<span class="pill ${f === "partial" || f === "no_zoom" ? "hold" : "due"}">${esc(ATT_FLAGS[f] || f)}</span>`).join(" ")}</td></tr>`).join("")}</tbody></table>`
      : `<p class="ws-good">Nothing waiting. Every Zoom-based day is verified.</p>`}
    <p class="small-note">To change a result instead, use the Theory tab (click the cell) or Review Exceptions.</p></div>`;
  if (!edit || !todo.length) return;
  $("zv-all").onchange = e => box.querySelectorAll("[data-zv]").forEach(c => c.checked = e.target.checked);
  $("zv-sel").onclick = async () => {
    const ids = [...box.querySelectorAll("[data-zv]:checked")].map(c => +c.dataset.zv); if (!ids.length) { toast("Tick the days to verify."); return; }
    if (!(await askConfirm({ title: `Verify ${ids.length} ${ids.length === 1 ? "day" : "days"}?`, text: "You confirm these match what happened in class. It's logged with your name.", ok: "Verify" }))) return;
    const { error } = await sb.from("attendance").update({ verified_by: S.me.email, verified_at: new Date().toISOString() }).in("id", ids); if (error) return toast(errText(error));
    await done(`${ids.length} verified.`);
  };
}
async function saveAtt(s, d, patch) {
  const prev = ATTN.recs.find(r => r.student_id === s.id && r.day === d.day && r.kind === d.kind);
  const row = { student_id: s.id, cohort_id: ATTN.cohort, track: ATTN.track, day: d.day, kind: d.kind, status: patch.status || (prev && prev.status) || "present", note: patch.note !== undefined ? (patch.note || null) : (prev && prev.note) || null,
    source: patch.status && (!prev || prev.status !== patch.status) ? "staff" : (prev && prev.source) || "staff", marked_by: patch.status && (!prev || prev.status !== patch.status) ? S.me.email : (prev && prev.marked_by) || S.me.email };
  const { data, error } = await sb.from("attendance").upsert(row, { onConflict: "student_id,day,kind" }).select().single();
  if (error) throw error; upsertLocal(ATTN.recs, data); return data;
}
// Small editor for one cell: Present / Absent and a note.
function attCellEditor(td) {
  document.querySelectorAll(".att-pop").forEach(p => p.remove());
  const [sid, day, kind] = td.dataset.atc.split("|"), s = S.students.find(x => x.id === sid), d = { day, kind };
  const r = ATTN.recs.find(x => x.student_id === sid && x.day === day && x.kind === kind);
  const pop = document.createElement("div"); pop.className = "att-pop"; pop.setAttribute("role", "dialog"); pop.setAttribute("aria-label", "Attendance for " + s.first_name);
  pop.innerHTML = `<b>${esc(s.first_name + " " + s.last_name)}</b><small>${esc(fmtDate(day) + " · " + ATT_KINDS[kind])}</small>
    <div class="att-seg" role="radiogroup" aria-label="Attendance"><button type="button" role="radio" data-p="present" aria-checked="${!!(r && r.status === "present")}">Present</button><button type="button" role="radio" data-p="absent" aria-checked="${!!(r && r.status === "absent")}">Absent</button></div>
    <input class="att-note" placeholder="Note (optional)" value="${esc((r && r.note) || "")}" aria-label="Note">
    <div class="att-pop-acts"><button class="primary sm" type="button" data-p="save">Save</button><button class="ghost sm" type="button" data-p="x">Cancel</button></div>`;
  document.body.appendChild(pop);
  // Below the cell, or above it when there isn't room (the last rows of a group), so Save is always on screen.
  const rc = td.getBoundingClientRect(), vh = document.documentElement.clientHeight, h = pop.offsetHeight;
  const below = rc.bottom + 6 + h <= vh - 8 || rc.top - 6 - h < 8;
  pop.style.top = (window.scrollY + (below ? Math.min(rc.bottom + 6, Math.max(8, vh - h - 8)) : rc.top - 6 - h)) + "px"; pop.style.left = Math.max(8, Math.min(window.scrollX + rc.left - 80, window.scrollX + document.documentElement.clientWidth - pop.offsetWidth - 8)) + "px";
  let status = r ? r.status : null;
  pop.querySelectorAll('[data-p="present"],[data-p="absent"]').forEach(b => b.onclick = () => { status = b.dataset.p; pop.querySelectorAll(".att-seg button").forEach(x => x.setAttribute("aria-checked", x === b)); });
  const close = () => { pop.remove(); document.removeEventListener("mousedown", out, true); td.focus(); };
  const out = e => { if (!pop.contains(e.target)) close(); };
  setTimeout(() => document.addEventListener("mousedown", out, true), 0);
  pop.querySelector('[data-p="x"]').onclick = close;
  pop.addEventListener("keydown", e => { if (e.key === "Escape") close(); });
  pop.querySelector('[data-p="save"]').onclick = async () => {
    if (!status) { toast("Choose Present or Absent."); return; }
    try { await saveAtt(s, d, { status, note: pop.querySelector(".att-note").value.trim() }); close(); renderAttendance(); } catch (e) { toast(errText(e)); }
  };
  (pop.querySelector('[aria-checked="true"]') || pop.querySelector('[data-p="present"]')).focus();
}
function wireAttendance(roster) {
  const w = $("wrap");
  wireLmsPicker(renderAttendance);
  w.querySelectorAll("[data-atkind]").forEach(b => b.onclick = () => { if (ATTN.kind === b.dataset.atkind) return; ATTN.kind = b.dataset.atkind; renderAttendance(); });
  w.querySelectorAll("[data-bstu]").forEach(b => b.onclick = () => openDrawer(b.dataset.bstu, "profile"));
  if ($("at-zsave")) $("at-zsave").onclick = async () => {
    const url = $("at-zoom").value.trim();
    if (url && !/^https:\/\/[^\s]+$/.test(url)) { toast("Paste the full Zoom link, starting with https://"); return; }
    const value = { ...attCfg(), zoom_url: url };
    const { error } = await sb.from("settings").upsert({ key: "attendance", value, updated_at: new Date().toISOString() });
    if (error) { toast(errText(error)); return; }
    S.settings.attendance = value; toast(url ? "Zoom link saved. Students see it after they check in." : "Zoom link removed.");
  };
  w.querySelectorAll("[data-atc]").forEach(td => { td.onclick = () => attCellEditor(td); td.onkeydown = e => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); attCellEditor(td); } }; });
  // Click a date: mark everyone in that column who has nothing recorded yet as present (handy for clinical days).
  w.querySelectorAll("[data-atcol]").forEach(th => { const go = async () => {
    const [day, kind] = th.dataset.atcol.split("|"), d = { day, kind };
    const list = roster.filter(s => !s.withdrawn && !ATTN.recs.some(r => r.student_id === s.id && r.day === day && r.kind === kind));
    if (!list.length) { toast("Everyone on " + fmtDate(day) + " is already marked."); return; }
    if (!(await askConfirm({ title: "Mark present", text: `Mark ${list.length} ${list.length === 1 ? "student" : "students"} with nothing recorded on ${fmtDate(day)} as present?`, ok: "Mark present" }))) return;
    try { for (const s of list) await saveAtt(s, d, { status: "present" }); toast(`${list.length} marked present on ${fmtDate(day)}.`); } catch (e) { toast(errText(e)); }
    renderAttendance();
  }; th.onclick = go; th.onkeydown = e => { if (e.key === "Enter") go(); }; });
}

/* ---------------- Billing & Payments ----------------
   One shared ledger: the payments table. Only confirmed payments count toward what a student has paid (S.payments);
   S.payAll also holds payments waiting for verification, rejected ones, returned checks and reversals.
   Installment amounts come from the student's pay plan (Settings → Programs & Pricing); due dates from the plan's rules,
   or the student's own dates when staff edited their schedule (students.pay_due). */
const PAY_STATUS = [["pending", "Pending verification"], ["confirmed", "Confirmed"], ["rejected", "Rejected"], ["returned", "Returned"], ["reversed", "Reversed"]];
const PAY_TONE = { pending: "due", confirmed: "ok", rejected: "hold", returned: "hold", reversed: "off" };
const INST_NAMES = { registration: "Registration", reg_balance: "Registration balance", first_partial: "First installment", final: "Final installment", charges: "Additional charges" };
const DUE_RULES = [["enrollment", "On enrollment"], ["start", "Class start"], ["start+7", "1 week after class start"], ["start+14", "Day 15 (2 weeks after start)"], ["start+21", "3 weeks after start"], ["end-7", "1 week before the last day"], ["end", "Last clinical day"]];
const ACCT = { paid: ["ok", "Paid in full"], overdue: ["hold", "Overdue"], current: ["go", "Current"], unpaid: ["due", "Not paid yet"], closed: ["off", "Withdrawn"], none: ["off", "No plan"] };
const INST_TONE = { paid: ["ok", "Paid"], pending: ["due", "Verifying"], overdue: ["hold", "Overdue"], partial: ["go", "Partly paid"], upcoming: ["off", "Upcoming"] };
const BILL = { tab: "payments", view: "accounts", q: "", who: "enrolled", per: "month", editSched: false };

function syncPays() { S.payments = (S.payAll || []).filter(p => (p.status || "confirmed") === "confirmed"); }
function billCfg() { return S.settings.billing || {}; }
function money2(n) { return (num(n) < 0 ? "−$" : "$") + Math.abs(num(n)).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 }); }
function planName(k) { const p = (S.settings.pay_plans || {})[k]; return (p && p.label) || PLAN_NAMES[k] || k || "No plan"; }
function planOptions() { return Object.entries(S.settings.pay_plans || {}).map(([k, v]) => [k, (v && v.label) || PLAN_NAMES[k] || k]); }
function addDays(d, n) { const x = new Date(d + "T00:00:00"); x.setDate(x.getDate() + n); return iso(x); }
function studentEnd(s) { const c = cohortOf(s); return s.end_date || (c ? cohortEnd(c, s.schedule) : null); }
function dueOf(s, k) {
  const own = (s.pay_due || {})[k]; if (own) return own;
  const rule = String((billCfg().due || {})[k] || "start"), c = cohortOf(s);
  if (rule === "enrollment") return String(s.created_at || "").slice(0, 10) || null;
  const m = rule.match(/^(start|end)([+-]\d+)?$/); if (!m) return null;
  const base = m[1] === "start" ? (c && c.start_date) : studentEnd(s); if (!base) return null;
  return m[2] ? addDays(base, +m[2]) : base;
}
// Installments from the plan, plus one "Additional charges" line for fees and add-ons. Discounts and credits come off the
// remaining installments, last one first, then off the charges; anything left over is a credit on the account.
// The same rule runs on the server (supabase/functions/billing: account).
function schedOf(s) {
  const pl = plan(s), ad = adjOf(s);
  const base = STAGES.filter(([k]) => num(pl[k]) > 0).map(([k]) => ({ k, label: INST_NAMES[k] || lab(STAGES, k), amount: num(pl[k]), due: dueOf(s, k), own: !!(s.pay_due || {})[k] && !((s.pay_due || {})._auto || []).includes(k) }));
  if (ad.charges > 0) base.push({ k: "charges", label: INST_NAMES.charges, amount: r2(ad.charges), due: ad.list.filter(a => a.kind === "charge").map(a => a.due_date || String(a.created_at || "").slice(0, 10)).sort()[0] || null, own: false });
  let cut = Math.round((ad.discounts + ad.credits) * 100);
  [...base.filter(r => r.k !== "charges").reverse(), ...base.filter(r => r.k === "charges")].forEach(r => {
    if (cut <= 0) return; const room = Math.max(0, Math.round(r.amount * 100) - Math.round(paidFor(s, r.k) * 100)), take = Math.min(cut, room);
    if (take > 0) { r.cut = take / 100; r.amount = (Math.round(r.amount * 100) - take) / 100; cut -= take; }
  });
  return base.map(r => {
    const paid = paidFor(s, r.k), open = Math.max(0, r2(r.amount - paid));
    const pending = S.payAll.filter(p => p.student_id === s.id && p.stage === r.k && p.status === "pending").reduce((t, p) => t + num(p.amount), 0);
    const status = open <= 0 ? "paid" : pending >= open ? "pending" : r.due && r.due < ISO_TODAY ? "overdue" : paid > 0 ? "partial" : "upcoming";
    return { ...r, cut: r.cut || 0, paid, pending, open, status };
  });
}
function acctOf(s) {
  const sch = schedOf(s), m = moneyOf(s), next = sch.find(x => x.open > 0) || null;
  const overdue = sch.filter(x => x.status === "overdue").reduce((t, x) => t + x.open, 0);
  const pending = S.payAll.filter(p => p.student_id === s.id && p.status === "pending").reduce((t, p) => t + num(p.amount), 0);
  const status = s.withdrawn || s.dropped ? "closed" : !m.tuition && !m.charges ? "none" : m.balance <= 0 ? "paid" : overdue > 0 ? "overdue" : m.paid > 0 ? "current" : "unpaid";
  return { sch, tuition: m.tuition, charges: m.charges, reductions: m.reductions, total: m.due, credit: m.credit, paid: m.paid, balance: m.balance, pending, next, overdue, status };
}
function billStudents(who) {
  const touched = new Set(S.payAll.map(p => p.student_id));
  return S.students.filter(s => who === "all" ? true : who === "out" ? (s.withdrawn || s.dropped)
    : who === "unpaid" ? !(s.withdrawn || s.dropped) && !touched.has(s.id) : !(s.withdrawn || s.dropped) && touched.has(s.id));
}
function payStudent(p) { return S.students.find(x => x.id === p.student_id) || null; }
function payDesc(p) { return p.description || INST_NAMES[p.stage] || stageName(p.stage); }
function perRange(k) {
  if (k === "all") return ["0000-01-01", "9999-12-31"];
  if (k === "year") return [ISO_TODAY.slice(0, 4) + "-01-01", ISO_TODAY.slice(0, 4) + "-12-31"];
  return payRange(k === "last" ? "lastmonth" : "month");
}
function billMatch(s, q) { if (!q) return true; const c = cohortOf(s); return [s.first_name + " " + s.last_name, s.last_name + ", " + s.first_name, s.student_code, s.email, lab(PROGRAMS, s.program), c && fmtDate(c.start_date)].filter(Boolean).join(" ").toLowerCase().includes(q); }

function renderBilling() {
  const w = $("wrap"); if (!w || S.page !== "billing") return;
  const tabs = [["payments", "Payments"], ["invoices", "Invoices"], ["receipts", "Receipts"], ["promotions", "Promotions"], ["settings", "Settings"]];
  const body = BILL.tab === "payments" ? billPayments() : BILL.tab === "settings" ? billSettings() : BILL.tab === "promotions" ? billPromos() : billDocsTab(BILL.tab);
  w.innerHTML = `<div class="bill-page"><div class="bill-tabs" role="tablist" aria-label="Billing sections">${tabs.map(([k, l]) => `<button type="button" role="tab" data-btab="${k}" aria-selected="${BILL.tab === k}">${l}</button>`).join("")}</div>${body}</div>`;
  wireBilling();
}
function billLater(tab) {
  return `<div class="empty bill-empty"><h3>${tab === "invoices" ? "Invoices" : "Official Receipts"} come next</h3><p>${tab === "invoices" ? "Numbered invoices with the CAL ACE letterhead, sent by email or text, are part 2 of Billing & Payments." : "Official Receipts and Statements of Account, issued automatically once a payment is confirmed, are part 2 of Billing & Payments."} Payments recorded now will appear on them.</p></div>`;
}
function billPayments() {
  const enrolled = billStudents("enrolled"), accts = enrolled.map(acctOf);
  const [a, b] = perRange(BILL.per);
  const collected = S.payments.filter(p => { const d = payDay(p); return d && d >= a && d <= b; }).reduce((t, p) => t + num(p.amount), 0);
  const outstanding = accts.reduce((t, x) => t + x.balance, 0), overdue = accts.reduce((t, x) => t + x.overdue, 0), overdueN = accts.filter(x => x.overdue > 0).length;
  const pendingN = S.payAll.filter(p => p.status === "pending").length, refundsN = (S.refunds || []).filter(r => ["pending_review", "pending_approval", "approved", "failed"].includes(r.status)).length;
  const views = [["accounts", "Student Accounts"], ["transactions", "Transactions"], ["pending", "Pending Verification", pendingN], ["unmatched", "Unmatched Transactions", (S.unmatched || []).filter(u => u.status === "open").length], ["refunds", "Refunds", refundsN]];
  const edit = can("payments", 2);
  return `<div class="bill-cards">
      <div class="bill-card"><span>Total collected <select id="b-per" aria-label="Period">${[["month", "This month"], ["last", "Last month"], ["year", "This year"], ["all", "All time"]].map(([k, l]) => `<option value="${k}"${BILL.per === k ? " selected" : ""}>${l}</option>`).join("")}</select></span><b class="num">${money2(collected)}</b><small>Confirmed payments only</small></div>
      <div class="bill-card"><span>Outstanding balance</span><b class="num">${money2(outstanding)}</b><small>${enrolled.length} enrolled ${enrolled.length === 1 ? "student" : "students"}</small></div>
      <div class="bill-card${overdue > 0 ? " warn" : ""}"><span>Overdue payments</span><b class="num">${money2(overdue)}</b><small>${overdueN ? overdueN + (overdueN === 1 ? " student is" : " students are") + " past a due date" : "Nothing past due"}</small></div></div>
    <div class="bill-bar"><div class="bill-views" role="tablist">${views.map(([k, l, n]) => `<button type="button" role="tab" data-bview="${k}" aria-selected="${BILL.view === k}">${l}${n ? ` <i class="cm-badge">${n}</i>` : ""}</button>`).join("")}</div>
      ${edit ? `<span class="bill-btns"><button class="ghost" type="button" id="b-term">Charge on terminal</button><button class="ghost" type="button" id="b-request">Request Payment</button><button class="primary" type="button" id="b-record">${icon("plus")} Record Payment</button></span>` : ""}</div>
    <div class="bill-tools"><div class="cm-search">${icon("search")}<input id="b-q" type="search" placeholder="Search student, Student ID, program or start date" value="${esc(BILL.q)}" aria-label="Search billing"></div>
      ${BILL.view === "accounts" ? `<select id="b-who" aria-label="Which students">${[["enrolled", "Enrolled students"], ["unpaid", "Sign-ups with no payment"], ["out", "Withdrawn or dropped"], ["all", "Everyone"]].map(([k, l]) => `<option value="${k}"${BILL.who === k ? " selected" : ""}>${l}</option>`).join("")}</select>` : ""}</div>
    <div class="ov-tablewrap bill-wrap">${BILL.view === "accounts" ? billAccounts() : BILL.view === "unmatched" ? unmatchedView() : BILL.view === "refunds" ? refundsView() : billTxns(BILL.view)}</div>`;
}
function billAccounts() {
  const q = BILL.q.trim().toLowerCase();
  const rows = billStudents(BILL.who).filter(s => billMatch(s, q)).map(s => ({ s, a: acctOf(s), c: cohortOf(s) }))
    .sort((x, y) => ({ overdue: 0, unpaid: 1, current: 2, paid: 3, none: 4, closed: 5 }[x.a.status] - { overdue: 0, unpaid: 1, current: 2, paid: 3, none: 4, closed: 5 }[y.a.status]) || String(x.a.next && x.a.next.due || "9").localeCompare(String(y.a.next && y.a.next.due || "9")) || x.s.last_name.localeCompare(y.s.last_name));
  if (!rows.length) return `<div class="empty bill-empty"><h3>No students here</h3><p>${q ? "Nothing matches your search." : "No students in this group yet."}</p></div>`;
  const shown = rows.slice(0, 300);
  return `<table class="ledger-table bill-table"><thead><tr><th>Student</th><th>Program</th><th>Start</th><th class="num">Tuition</th><th class="num">Paid</th><th class="num">Balance</th><th>Next installment</th><th>Due</th><th>Status</th></tr></thead><tbody>
    ${shown.map(({ s, a, c }) => `<tr class="bill-row" data-bstu="${esc(s.id)}" tabindex="0"><td><b>${esc(s.last_name + ", " + s.first_name)}</b><small>${esc(s.student_code || "")}</small></td><td>${esc(lab(PROGRAMS, s.program))}</td><td>${esc(c ? fmtDate(c.start_date, false) : "—")}</td>
      <td class="num">${money2(a.tuition)}</td><td class="num">${money2(a.paid)}${a.pending ? `<small class="pend">+${money2(a.pending)} verifying</small>` : ""}</td><td class="num"><b>${money2(a.balance)}</b></td>
      <td>${a.next ? `${esc(a.next.label)} <span class="muted">${money2(a.next.open)}</span>` : "—"}</td><td>${a.next && a.next.due ? `<span class="${a.next.status === "overdue" ? "red" : ""}">${esc(fmtDate(a.next.due, false))}</span>` : "—"}</td>
      <td><span class="pill ${ACCT[a.status][0]}">${ACCT[a.status][1]}</span></td></tr>`).join("")}</tbody></table>
    ${rows.length > shown.length ? `<p class="small-note">Showing the first ${shown.length} of ${rows.length}. Search to narrow it down.</p>` : ""}`;
}
function billTxns(view) {
  const q = BILL.q.trim().toLowerCase(), verify = canFlag("verify_payments") && can("payments", 2);
  let list = S.payAll.slice();
  if (view === "pending") list = list.filter(p => p.status === "pending");
  if (view === "refunds") list = list.filter(p => num(p.amount) < 0 || ["returned", "reversed"].includes(p.status));
  list = list.filter(p => { const s = payStudent(p); return !q || (s && billMatch(s, q)) || [p.reference, p.note, payDesc(p), methodName(p.method)].filter(Boolean).join(" ").toLowerCase().includes(q); })
    .sort((x, y) => String(payDay(y)).localeCompare(String(payDay(x))) || y.id - x.id);
  if (!list.length) return `<div class="empty bill-empty"><h3>${view === "pending" ? "Nothing waiting for verification" : view === "refunds" ? "No refunds yet" : "No payments found"}</h3><p>${view === "pending" ? "Zelle, cash and check payments recorded by staff who can't verify show up here until someone confirms the money arrived." : view === "refunds" ? "Refunds (negative payments), returned checks and reversed payments show up here. The refund workflow is part 5." : "Nothing matches your search."}</p></div>`;
  const shown = list.slice(0, 400);
  return `<table class="ledger-table bill-table"><thead><tr><th>Paid on</th><th>Student</th><th>Description</th><th class="num">Amount</th><th>Method</th><th>Reference</th><th>Status</th><th>Recorded / verified</th>${view === "pending" && verify ? "<th></th>" : ""}</tr></thead><tbody>
    ${shown.map(p => { const s = payStudent(p), st = p.status || "confirmed";
      return `<tr><td>${esc(fmtDate(payDay(p)))}</td><td>${s ? `<button class="doc__name" type="button" data-bstu="${esc(s.id)}">${esc(s.last_name + ", " + s.first_name)}</button>` : "Deleted student"}</td>
      <td>${esc(payDesc(p))}${p.note ? `<small>${esc(p.note)}</small>` : ""}${p.status_note ? `<small class="red">${esc(p.status_note)}</small>` : ""}</td><td class="num">${money2(p.amount)}</td><td>${esc(methodName(p.method) || "—")}</td>
      <td>${esc(p.reference || "")}${p.proof_url ? ` <a href="${esc(p.proof_url)}" target="_blank" rel="noopener">Proof</a>` : ""}</td>
      <td>${verify && view !== "pending" && st !== "pending" && p.method !== "stripe" ? `<select class="bill-st" data-pst="${p.id}" aria-label="Payment status">${PAY_STATUS.filter(([k]) => k !== "pending").map(([k, l]) => `<option value="${k}"${st === k ? " selected" : ""}>${l}</option>`).join("")}</select>` : `<span class="pill ${PAY_TONE[st]}">${esc(lab(PAY_STATUS, st))}</span>`}</td>
      <td><small>${esc(p.created_by || p.source || "")}${p.verified_by && p.verified_by !== p.created_by ? `<br>Verified by ${esc(p.verified_by)}` : ""}</small></td>
      ${view === "pending" && verify ? `<td class="bill-acts"><button class="primary sm" type="button" data-pok="${p.id}">Confirm</button><button class="ghost sm" type="button" data-pno="${p.id}">Reject</button></td>` : ""}</tr>`; }).join("")}</tbody></table>
    ${list.length > shown.length ? `<p class="small-note">Showing the newest ${shown.length} of ${list.length}. Search to narrow it down.</p>` : ""}`;
}
async function setPayStatus(id, status, note) {
  const p = S.payAll.find(x => x.id === id); if (!p) return;
  const patch = { status, status_note: note || null, verified_by: S.me.email, verified_at: new Date().toISOString() };
  S.localTouch[p.student_id] = Date.now();
  const { data, error } = await sb.from("payments").update(patch).eq("id", id).select().single();
  if (error) throw error;
  upsertLocal(S.payAll, data); syncPays(); render(); refreshLedger(); refreshBillTab();
  if (status === "confirmed") issueReceipt(data, true).then(() => { if (S.page === "billing" && !$("layer").innerHTML) renderBilling(); refreshBillTab(); });
  return data;
}
function wireBilling() {
  const w = $("wrap");
  w.querySelectorAll("[data-btab]").forEach(b => b.onclick = () => { BILL.tab = b.dataset.btab; renderBilling(); });
  w.querySelectorAll("[data-bview]").forEach(b => b.onclick = () => { BILL.view = b.dataset.bview; renderBilling(); });
  w.querySelectorAll("[data-bstu]").forEach(r => { const go = () => openDrawer(r.dataset.bstu, "billing"); r.onclick = e => { if (!e.target.closest("select,a")) go(); }; if (r.tagName === "TR") r.onkeydown = e => { if (e.key === "Enter") go(); }; });
  if ($("b-per")) $("b-per").onchange = e => { BILL.per = e.target.value; renderBilling(); };
  if ($("b-who")) $("b-who").onchange = e => { BILL.who = e.target.value; renderBilling(); };
  const q = $("b-q"); if (q) q.oninput = () => { BILL.q = q.value; const pos = q.selectionStart; renderBilling(); const n = $("b-q"); if (n) { n.focus(); n.setSelectionRange(pos, pos); } };
  if ($("b-record")) $("b-record").onclick = () => openRecordPay(null);
  if ($("b-inv")) $("b-inv").onclick = () => openInvoiceDrawer(null);
  if ($("b-request")) $("b-request").onclick = () => openRequestDrawer(null);
  wireDocActs(w);
  w.querySelectorAll("[data-pok]").forEach(b => b.onclick = async () => { b.disabled = true; try { const p = await setPayStatus(+b.dataset.pok, "confirmed"); const s = payStudent(p); toast(`Confirmed ${money2(p.amount)}${s ? " for " + s.first_name + " " + s.last_name : ""}. It now counts toward their balance.`); } catch (e) { b.disabled = false; toast(errText(e)); } });
  w.querySelectorAll("[data-pno]").forEach(b => b.onclick = async () => { const why = await askText({ title: "Reject this payment?", text: "It won't count toward the balance.", placeholder: "For example: funds not received", ok: "Reject payment", danger: true, need: "Add a reason to reject a payment." }); if (why === null) return; try { await setPayStatus(+b.dataset.pno, "rejected", why); toast("Payment rejected. It doesn't count toward the balance."); } catch (e) { toast(errText(e)); } });
  w.querySelectorAll("[data-pst]").forEach(sl => sl.onchange = async () => {
    const id = +sl.dataset.pst, p = S.payAll.find(x => x.id === id), to = sl.value;
    let note = null;
    if (to !== "confirmed") { note = await askText({ title: `Mark as ${lab(PAY_STATUS, to).toLowerCase()}?`, text: `This ${money2(p.amount)} payment will be marked ${lab(PAY_STATUS, to).toLowerCase()}.`, placeholder: "For example: check returned by the bank", ok: "Change status", need: "Add a reason to change a payment's status." }); if (note === null) { sl.value = p.status; return; } }
    try { await setPayStatus(id, to, note && note.trim()); toast(`Payment marked ${lab(PAY_STATUS, to).toLowerCase()}.`); } catch (e) { sl.value = p.status; toast(errText(e)); }
  });
  if (BILL.tab === "settings") wireBillSettings();
  if (BILL.tab === "promotions") wirePromos(w);
  if ($("rf-new")) $("rf-new").onclick = () => openRefund(null, null);
  if ($("b-term")) $("b-term").onclick = () => openTerminal(null);
  if (BILL.view === "unmatched" && BILL.tab === "payments") wireUnmatched(w);
  wireRefundLinks(w);
}

/* Record Payment: Zelle, cash, check, terminal (manual) or Stripe paid outside the tracker. Staff who can verify confirm it
   straight away; everyone else saves it as Pending Verification. Proof goes to the "Payment receipts" Drive folder. */
function recordPayForm(s, inline) {
  const cfg = billCfg(), verify = canFlag("verify_payments"), sch = s ? schedOf(s) : [], next = sch.find(x => x.open > 0);
  const stageOpts = (s ? sch.map(x => [x.k, `${x.label} (${money2(x.open)} open)`]) : STAGES.map(([k]) => [k, INST_NAMES[k]]));
  const methods = METHODS.filter(([m]) => (cfg.methods || {})[m] !== false && m !== "stripe").concat([["stripe", "Stripe (paid outside the tracker)"]]);
  return `<div class="rp-form${inline ? " inline" : ""}" id="rp">
    ${s ? `<p class="rp-who"><b>${esc(s.first_name + " " + s.last_name)}</b> · Balance ${money2(acctOf(s).balance)}</p>` : `<div class="f w"><label for="rp-stu">Student</label><input id="rp-stu" list="rp-list" placeholder="Start typing a name or Student ID" autocomplete="off"><datalist id="rp-list">${S.students.filter(x => !x.withdrawn && !x.dropped).slice().sort((a, b) => a.last_name.localeCompare(b.last_name)).map(x => `<option value="${esc(x.last_name + ", " + x.first_name + (x.student_code ? " · " + x.student_code : ""))}">`).join("")}</datalist></div>`}
    <div class="fg">
      ${sel("rp-method", "Method", "zelle", methods.map(([v, l]) => [v, l]))}
      ${sel("rp-stage", "Installment", next ? next.k : (stageOpts[0] || [""])[0], stageOpts)}
      ${field("rp-desc", "Description", next ? next.label : "", "text", "w")}
      ${field("rp-amt", "Amount received", next ? next.open : "", "number")}
      ${field("rp-date", "Actual payment date", ISO_TODAY, "date")}
      ${field("rp-ref", "Transaction reference or check number", "", "text", "w")}
      <div class="f w"><label for="rp-proof">Proof of payment <small>(screenshot or photo, optional)</small></label><input id="rp-proof" type="file" accept="application/pdf,image/*"></div>
      <div class="f w"><label for="rp-note">Internal notes</label><input id="rp-note" type="text"></div>
    </div>
    <p class="small-note" id="rp-hint"></p>
    ${verify ? `<label class="chk rp-ok"><input type="checkbox" id="rp-verified"> I checked that the money was received (confirm now)</label>` : `<p class="small-note">You can record this payment; someone who can verify payments confirms it before it counts toward the balance.</p>`}
    <div class="actions"><button class="primary" type="button" id="rp-save">${verify ? "Save payment" : "Save for verification"}</button>${inline ? `<button class="ghost" type="button" id="rp-cancel">Cancel</button>` : ""}<span class="err" id="rp-err" hidden></span></div></div>`;
}
function wireRecordPay(s0, done) {
  const cfg = billCfg(), verify = canFlag("verify_payments");
  const who = () => s0 || (() => { const v = ($("rp-stu").value || "").trim().toLowerCase(); return S.students.find(x => (x.last_name + ", " + x.first_name + (x.student_code ? " · " + x.student_code : "")).toLowerCase() === v) || null; })();
  const hint = () => { const m = $("rp-method").value;
    $("rp-hint").textContent = m === "zelle" ? `School Zelle: ${cfg.zelle_email || "payment@calacenursingacademy.com"}. Match the amount and the student's name in the memo before confirming.` : m === "check" ? `Enter the check number. Checks are payable to ${cfg.check_payee || "CAL ACE Nursing Academy"}.` : m === "cash" ? "Count the cash and give the student a receipt." : m === "terminal" ? "For a card payment taken on the office terminal. Enter the terminal's transaction or approval number." : "For a Stripe payment that didn't come through automatically. Enter the Stripe payment ID.";
    if ($("rp-verified")) { const auto = m === "stripe"; $("rp-verified").checked = auto || $("rp-verified").checked; } };
  const fillStage = () => { const s = who(); if (!s) return; const x = schedOf(s).find(y => y.k === $("rp-stage").value); if (x) { $("rp-amt").value = x.open || ""; $("rp-desc").value = x.label; } };
  $("rp-method").onchange = hint; $("rp-stage").onchange = fillStage; hint();
  if ($("rp-stu")) $("rp-stu").onchange = () => { const s = who(); if (!s) return; const sch = schedOf(s), nx = sch.find(y => y.open > 0);
    $("rp-stage").innerHTML = sch.map(x => `<option value="${x.k}"${nx && nx.k === x.k ? " selected" : ""}>${esc(x.label)} (${money2(x.open)} open)</option>`).join(""); fillStage(); };
  if ($("rp-cancel")) $("rp-cancel").onclick = () => done(null);
  $("rp-save").onclick = async () => {
    const err = $("rp-err"), fail = m => { err.hidden = false; err.textContent = m; shake($("rp-save")); };
    const s = who(); if (!s) return fail("Choose the student from the list.");
    const amt = Math.round(num($("rp-amt").value) * 100) / 100, method = $("rp-method").value, ref = $("rp-ref").value.trim();
    if (!(amt > 0)) return fail("Enter the amount received.");
    if (!$("rp-date").value || $("rp-date").value > ISO_TODAY) return fail("Enter the date the payment was actually made (not in the future).");
    if ((method === "check" || method === "zelle") && !ref) return fail(method === "check" ? "Enter the check number." : "Enter the Zelle confirmation or reference number.");
    const a = acctOf(s); if (amt > a.balance + 0.005 && !(await askConfirm({ title: "More than the balance", text: `${money2(amt)} is more than ${s.first_name}'s balance of ${money2(a.balance)}. Record it anyway?`, ok: "Record anyway" }))) return;
    const dupe = S.payAll.find(p => p.student_id === s.id && ref && p.reference === ref && p.status !== "rejected");
    if (dupe) return fail(`A payment with reference ${ref} is already recorded for ${s.first_name} (${money2(dupe.amount)} on ${fmtDate(payDay(dupe))}).`);
    const b = $("rp-save"); b.disabled = true; b.textContent = "Saving…"; err.hidden = true;
    try {
      let proof = {};
      const f = $("rp-proof").files[0];
      if (f) {
        if (f.size > DOC_MAX_BYTES) throw new Error("The proof file can be up to 10 MB.");
        b.textContent = "Uploading proof…";
        const fd = new FormData(); fd.append("student_id", s.id); fd.append("kind", "receipt"); fd.append("file", f);
        const out = await (await driveCall("upload", { method: "POST", body: fd })).json();
        proof = { proof_url: out.file.url, proof_file_id: out.file.drive_file_id }; upsertLocal(S.files, out.file);
      }
      const confirmed = verify && ($("rp-verified") ? $("rp-verified").checked : false);
      const row = { student_id: s.id, stage: $("rp-stage").value, amount: amt, method, paid_on: $("rp-date").value, reference: ref || null, description: $("rp-desc").value.trim() || null,
        note: $("rp-note").value.trim() || null, source: "manual", status: confirmed ? "confirmed" : "pending", ...proof };
      const [saved] = await addPayments([row]);
      if (saved.status === "confirmed") { maybePromo(s, saved.stage, amt); issueReceipt(saved, true).then(r => { if (r) toast(`Recorded ${money2(amt)} for ${s.first_name} ${s.last_name}. Official Receipt ${r.number} issued${docCfg().auto_email && s.email ? " and emailed" : ""}.`); refreshBillTab(); }); }
      toast(saved.status === "confirmed" ? `Recorded and confirmed ${money2(amt)} for ${s.first_name} ${s.last_name}.` : `Saved ${money2(amt)} for ${s.first_name} ${s.last_name}. It's waiting in Pending Verification.`);
      done(saved);
    } catch (e) { b.disabled = false; b.textContent = verify ? "Save payment" : "Save for verification"; fail(errText(e)); }
  };
}
function openRecordPay(s) {
  $("layer").innerHTML = `<div class="scrim" data-close="1"></div>
  <div class="drawer" role="dialog" aria-modal="true" aria-labelledby="dh-title">
    <div class="dh"><div><h2 id="dh-title">Record Payment</h2><p>Zelle, cash, check or a terminal payment. Card details are never entered here.</p></div><button class="x" type="button" data-close="1" aria-label="Close">×</button></div>
    <div class="db">${recordPayForm(s, false)}</div></div>`;
  wireRecordPay(s, saved => { if (saved) closeDrawer(); });
  setTimeout(() => ($("rp-stu") || $("rp-amt")).focus(), 50);
}

/* The Billing tab on a student's card. */
function refreshBillTab() {
  const box = $("billtab"); if (!box || !draftId || box.hidden) return;
  const s = S.students.find(x => x.id === draftId); if (!s) return;
  const a = acctOf(s), edit = can("payments", 2), rows = S.payAll.filter(p => p.student_id === s.id).sort((x, y) => String(payDay(y)).localeCompare(String(payDay(x))) || y.id - x.id);
  box.innerHTML = `<section><div class="bill-sum">
      <div><small>Tuition</small><b>${money2(a.tuition)}</b></div>${a.charges ? `<div><small>Charges</small><b>${money2(a.charges)}</b></div>` : ""}${a.reductions ? `<div><small>Discounts &amp; credits</small><b>−${money2(a.reductions)}</b></div>` : ""}<div><small>Paid</small><b>${money2(a.paid)}</b></div>${a.credit ? `<div><small>Credit on account</small><b>${money2(a.credit)}</b></div>` : ""}
      ${a.pending ? `<div><small>Verifying</small><b>${money2(a.pending)}</b></div>` : ""}<div><small>Balance</small><b>${money2(a.balance)}</b></div>
      <div><small>Status</small><span class="pill ${ACCT[a.status][0]}">${ACCT[a.status][1]}</span></div></div>
      <p class="small-note">Plan: <b>${esc(planName(s.pay_plan))}</b>${a.next ? ` · Next: ${esc(a.next.label)} ${money2(a.next.open)}${a.next.due ? " due " + fmtDate(a.next.due) : ""}` : ""}</p></section>
    <section><h3>Payment schedule ${edit ? `<button class="lnk" type="button" id="bt-edit">${BILL.editSched ? "Done" : "Edit Payment Schedule"}</button>` : ""}</h3>
      <table class="ledger-table"><thead><tr><th>Installment</th><th class="num">Amount</th><th>Due date</th><th class="num">Paid</th><th>Status</th></tr></thead><tbody>
      ${a.sch.map(x => `<tr><td>${esc(x.label)}</td><td class="num">${money2(x.amount)}${x.cut ? `<small class="muted">${money2(x.amount + x.cut)} − ${money2(x.cut)} discounts/credits</small>` : ""}</td>
        <td>${BILL.editSched ? `<input type="date" class="bt-due" data-k="${x.k}" value="${esc(x.due || "")}">${x.own ? ` <button class="lnk" type="button" data-btreset="${x.k}">Use plan date</button>` : ""}` : `${esc(x.due ? fmtDate(x.due) : "—")}${x.own ? ' <small class="muted">changed</small>' : ""}`}</td>
        <td class="num">${money2(x.paid)}</td><td><span class="pill ${INST_TONE[x.status][0]}">${INST_TONE[x.status][1]}</span></td></tr>`).join("") || `<tr><td colspan="5">This plan has no installments. Choose a pay plan on the Profile tab.</td></tr>`}</tbody></table>
      ${BILL.editSched ? `<p class="small-note">Changing a date here only affects ${esc(s.first_name)}. The plan's default dates and amounts stay the same.</p>` : ""}</section>
    ${benefitsSection(s)}
    ${refundSection(s)}
    ${edit ? `<section id="bt-rec" class="bt-acts"><button class="primary" type="button" id="bt-record">${icon("plus")} Record Payment</button><button class="ghost" type="button" id="bt-req">Request Payment</button><button class="ghost" type="button" id="bt-inv">Create Invoice</button><button class="ghost" type="button" id="bt-term">Charge on terminal</button><button class="ghost" type="button" id="bt-soa">Statement of Account</button></section>` : ""}
    ${(S.requests || []).some(r => r.student_id === s.id) ? `<section><h3>Payment links</h3>${requestsTable(S.requests.filter(r => r.student_id === s.id).sort((x, y) => y.id - x.id))}</section>` : ""}
    <section><h3>Invoices, receipts &amp; statements</h3>${docsTable(S.docs.filter(d => d.student_id === s.id).sort((x, y) => y.id - x.id), { kind: true, student: false, empty: "No documents yet", emptyText: "Receipts are issued when payments are confirmed." })}</section>
    <section><h3>Payment history</h3>${rows.length ? `<table class="ledger-table"><thead><tr><th>Paid on</th><th>Description</th><th class="num">Amount</th><th>Method</th><th>Reference</th><th>Status</th></tr></thead><tbody>
      ${rows.map(p => `<tr><td>${esc(fmtDate(payDay(p)))}</td><td>${esc(payDesc(p))}${p.status_note ? `<small class="red">${esc(p.status_note)}</small>` : ""}</td><td class="num">${money2(p.amount)}</td><td>${esc(methodName(p.method) || "—")}</td>
        <td>${esc(p.reference || "")}${p.proof_url ? ` <a href="${esc(p.proof_url)}" target="_blank" rel="noopener">Proof</a>` : ""}${(() => { const r = S.docs.find(d => d.kind === "receipt" && d.payment_id === p.id && d.status !== "void"); return r ? ` <button class="lnk" type="button" data-dview="${r.id}">${esc(r.number)}</button>` : edit && !S.docsMissing && (p.status || "confirmed") === "confirmed" && num(p.amount) > 0 ? ` <button class="lnk" type="button" data-issue="${p.id}">Issue receipt</button>` : ""; })()}</td><td><span class="pill ${PAY_TONE[p.status || "confirmed"]}">${esc(lab(PAY_STATUS, p.status || "confirmed"))}</span></td></tr>`).join("")}</tbody></table>` : `<p class="small-note">No payments yet.</p>`}</section>`;
  if ($("bt-edit")) $("bt-edit").onclick = () => { BILL.editSched = !BILL.editSched; refreshBillTab(); };
  box.querySelectorAll(".bt-due").forEach(i => i.onchange = async () => {
    const pay_due = { ...(s.pay_due || {}) }; if (i.value) pay_due[i.dataset.k] = i.value; else delete pay_due[i.dataset.k];
    if (pay_due._auto) { pay_due._auto = pay_due._auto.filter(x => x !== i.dataset.k); if (!pay_due._auto.length) delete pay_due._auto; }   // typed by hand: no longer the automatic clinical Sunday
    try { await updateStudent(s.id, { pay_due }); refreshBillTab(); toast(`${INST_NAMES[i.dataset.k]} for ${s.first_name} is now due ${fmtDate(i.value)}.`); } catch (e) { toast(errText(e)); }
  });
  box.querySelectorAll("[data-btreset]").forEach(b => b.onclick = async () => { const pay_due = { ...(s.pay_due || {}) }; delete pay_due[b.dataset.btreset]; try { await updateStudent(s.id, { pay_due }); refreshBillTab(); } catch (e) { toast(errText(e)); } });
  if ($("bt-record")) $("bt-record").onclick = () => { $("bt-rec").innerHTML = recordPayForm(s, true); wireRecordPay(s, () => refreshBillTab()); $("rp-amt").focus(); };
  if ($("bt-inv")) $("bt-inv").onclick = () => { $("bt-rec").innerHTML = openInvoiceForm(s, true); wireInvoiceForm(s, () => refreshBillTab()); };
  if ($("bt-soa")) $("bt-soa").onclick = () => issueStatement(s);
  if ($("bt-term")) $("bt-term").onclick = () => openTerminal(s);
  if ($("bt-req")) $("bt-req").onclick = () => { $("bt-rec").innerHTML = requestForm(s, true); wireRequestForm(s, () => refreshBillTab()); };
  wireDocActs(box); wireRequests(box); wireBenefits(s, box); wireRefundSection(s, box);
}

/* ---------------- Promotions & Benefits, Bring a Friend (Billing part 4) ----------------
   One promo code can carry several benefits: a fixed or percentage discount, a fee waiver, a special payment arrangement
   (e.g. $50 upfront on the Promo $50 plan: a partial payment, not a discount), promo inclusions tracked item by item,
   an optional discounted add-on (BLS $45 instead of $90) and a referral credit. Money benefits become billing_adjustments
   rows; tuition, the plan's amounts and other students' prices never change. */
const BEN_TYPES = [["discount", "Fixed discount"], ["percent", "Percentage discount"], ["waiver", "Fee waiver"], ["upfront", "Special payment arrangement"], ["inclusion", "Promo inclusion"], ["addon", "Optional discounted add-on"], ["referral", "Referral credit"]];
const ITEM_ST = [["pending", "Pending"], ["provided", "Provided"], ["claimed", "Claimed"], ["not_applicable", "Not applicable"]];
const ADDON_ST = [["not_selected", "Not selected"], ["selected", "Selected"], ["declined", "Declined (valid BLS accepted)"]];
const REF_ST = { pending: ["due", "Pending"], qualified: ["go", "Qualified"], redeemed: ["ok", "Credits applied"], void: ["off", "Cancelled"] };
const ADJ_KIND = { charge: "Charge", discount: "Discount", credit: "Credit" };
S.promos = []; S.stuPromos = []; S.adjust = []; S.referrals = [];
async function loadBenefits() {
  const [a, b, c, d, e, g] = await Promise.all([sb.from("promotions").select("*").order("id"), sb.from("student_promotions").select("*").order("id"), sb.from("billing_adjustments").select("*").order("id"), sb.from("referrals").select("*").order("id"), sb.from("refunds").select("*").order("id"), sb.from("unmatched_transactions").select("*").order("id")]);
  S.unmatched = g.data || []; S.unmatchedMissing = !!g.error;
  S.refunds = e.data || []; S.refundsMissing = !!e.error;
  S.benefitsMissing = !!(a.error || b.error || c.error || d.error);
  S.promos = a.data || []; S.stuPromos = b.data || []; S.adjust = c.data || []; S.referrals = d.data || [];
  render(); if (S.page === "billing" && !$("layer").innerHTML) renderBilling(); refreshBillTab();
}
function benefitChange(key, p) {
  if (p.eventType === "DELETE") removeLocal(S[key], p.old.id); else upsertLocal(S[key], p.new);
  render(); if (S.page === "billing" && !$("layer").innerHTML) renderBilling(); refreshBillTab();
}
function meName() { return (S.me && (S.me.full_name || S.me.email)) || "Staff"; }
function canPromo() { return canFlag("manage_promotions") && can("payments", 2); }
function stuName(id) { const s = S.students.find(x => x.id === id); return s ? `${s.first_name} ${s.last_name}` : "Deleted student"; }
function completedProgram(s) { return !!(s && !s.withdrawn && !s.dropped && s.theory_attendance && s.clinical_attendance && s.quizzes && s.final_exam && s.skills_checklist); }
function promoState(p) { if (!p.active) return ["off", "Off"]; if (p.starts_on && ISO_TODAY < p.starts_on) return ["due", "Scheduled"]; if (p.ends_on && ISO_TODAY > p.ends_on) return ["off", "Ended"]; return ["ok", "Active"]; }
function promoUses(p) { return S.stuPromos.filter(x => x.promotion_id === p.id && x.status === "applied").length; }
function benefitText(b) {
  return b.type === "discount" ? `${money2(b.amount)} off${b.label ? " · " + b.label : ""}` : b.type === "percent" ? `${num(b.pct)}% off tuition${b.label ? " · " + b.label : ""}`
    : b.type === "waiver" ? `${b.fee || "Fee"} waived` : b.type === "upfront" ? (b.label || `${money2(b.amount)} upfront`) + (b.plan ? ` (${planName(b.plan)} plan)` : "")
    : b.type === "addon" ? `Optional ${b.label}: ${money2(b.amount)} instead of ${money2(b.regular)}` : b.type === "referral" ? (b.label || `Referral credit ${money2(b.amount)}`) : b.label;
}
// Why a code can't be applied to this student (empty = fine). Hard stops are marked hard.
function promoIssues(p, s) {
  const out = [];
  if (S.stuPromos.some(x => x.student_id === s.id && x.promotion_id === p.id && x.status === "applied")) out.push({ hard: true, t: `${p.code} is already applied to ${s.first_name}.` });
  if (!p.active) out.push({ t: "This code is turned off." });
  if (p.starts_on && ISO_TODAY < p.starts_on) out.push({ t: `This code starts ${fmtDate(p.starts_on)}.` });
  if (p.ends_on && ISO_TODAY > p.ends_on) out.push({ t: `This code ended ${fmtDate(p.ends_on)}.` });
  if ((p.programs || []).length && !p.programs.includes(s.program)) out.push({ t: `This code isn't for the ${lab(PROGRAMS, s.program)} program.` });
  if (p.max_uses && promoUses(p) >= p.max_uses) out.push({ t: `All ${p.max_uses} uses of this code are taken.` });
  const other = S.stuPromos.filter(x => x.student_id === s.id && x.status === "applied" && x.promotion_id !== p.id);
  if (other.length && (!p.stackable || other.some(o => !(o.data || {}).stackable))) out.push({ t: `It can't be combined with ${other.map(o => o.code).join(", ")}.` });
  return out;
}
async function addAdjust(row) {
  const { data, error } = await sb.from("billing_adjustments").insert(row).select().single();
  if (error) throw /duplicate/i.test(error.message) ? new Error("That was already added to this student.") : error;
  upsertLocal(S.adjust, data); return data;
}
async function voidAdjust(a, why) {
  const { data, error } = await sb.from("billing_adjustments").update({ status: "void", voided_by: S.me.email, voided_at: new Date().toISOString(), void_reason: why }).eq("id", a.id).select().single();
  if (error) throw error; upsertLocal(S.adjust, data); return data;
}
async function applyPromo(s, code) {
  const p = S.promos.find(x => x.code === String(code || "").trim().toUpperCase());
  if (!p) throw new Error(`There's no promo code "${String(code || "").trim()}". Check the spelling, or create it under Billing & Payments → Promotions.`);
  const issues = promoIssues(p, s), hard = issues.find(i => i.hard);
  if (hard) throw new Error(hard.t);
  let note = null;
  if (issues.length) {
    if (!canPromo()) throw new Error(issues.map(i => i.t).join(" ") + " Ask someone who can manage promotions to override it.");
    note = await askText({ title: `Apply ${p.code} anyway?`, text: issues.map(i => i.t).join("\n") + "\nThe reason goes in the log.", ok: "Apply anyway", need: "Add a reason to apply the code anyway." });
    if (note === null) return null;
  }
  const items = (p.benefits || []).filter(b => b.type === "inclusion" || b.type === "addon").map(b => ({ id: b.id, type: b.type, label: b.label, amount: num(b.amount), regular: num(b.regular), status: b.type === "addon" ? "not_selected" : "pending", date: null, by: null }));
  const snap = { name: p.name, code: p.code, stackable: p.stackable, starts_on: p.starts_on, ends_on: p.ends_on, benefits: p.benefits || [] };
  const { data: sp, error } = await sb.from("student_promotions").insert({ student_id: s.id, promotion_id: p.id, code: p.code, data: snap, items, note: note && note.trim() }).select().single();
  if (error) throw /duplicate/i.test(error.message) ? new Error(`${p.code} is already applied to ${s.first_name}.`) : error;
  upsertLocal(S.stuPromos, sp);
  const tuition = moneyOf(s).tuition, done = [];
  for (const b of p.benefits || []) {
    if (b.type === "discount" && num(b.amount) > 0) { await addAdjust({ student_id: s.id, kind: "discount", label: `${p.code}: ${b.label || "Discount"}`, amount: r2(num(b.amount)), ref: `promo:${sp.id}:${b.id}` }); done.push(money2(b.amount) + " off"); }
    if (b.type === "percent" && num(b.pct) > 0 && tuition > 0) { const amt = r2(tuition * num(b.pct) / 100); await addAdjust({ student_id: s.id, kind: "discount", label: `${p.code}: ${num(b.pct)}% off tuition`, amount: amt, ref: `promo:${sp.id}:${b.id}` }); done.push(money2(amt) + " off"); }
    if (b.type === "upfront" && b.plan && (S.settings.pay_plans || {})[b.plan] && s.pay_plan !== b.plan) { await updateStudent(s.id, { pay_plan: b.plan }); done.push(`plan changed to ${planName(b.plan)}`); }
  }
  return { sp, done };
}
async function removePromo(sp) {
  const why = await askText({ title: `Remove ${sp.code}?`, text: `Remove ${sp.code} from ${stuName(sp.student_id)}? Its discounts and add-on charges are removed too.`, ok: "Remove code", danger: true, need: "Add a reason to remove a promo code." });
  if (why === null) return;
  const { data, error } = await sb.from("student_promotions").update({ status: "removed", removed_by: S.me.email, removed_at: new Date().toISOString(), note: why.trim() }).eq("id", sp.id).select().single();
  if (error) throw error; upsertLocal(S.stuPromos, data);
  for (const a of S.adjust.filter(x => x.status === "active" && String(x.ref || "").startsWith(`promo:${sp.id}:`))) await voidAdjust(a, `${sp.code} removed: ${why.trim()}`);
  toast(`${sp.code} removed. If the payment plan was changed for this promo, change it back on the Profile tab.`); render(); refreshBillTab();
}
async function setPromoItem(sp, id, status) {
  const items = (sp.items || []).map(i => i.id === id ? { ...i, status, date: ISO_TODAY, by: meName() } : i), it = items.find(i => i.id === id);
  const { data, error } = await sb.from("student_promotions").update({ items }).eq("id", sp.id).select().single();
  if (error) throw error; upsertLocal(S.stuPromos, data);
  if (it.type === "addon") {
    const ref = `promo:${sp.id}:${id}`, have = S.adjust.find(a => a.status === "active" && a.student_id === sp.student_id && a.ref === ref);
    if (status === "selected" && !have) await addAdjust({ student_id: sp.student_id, kind: "charge", label: `${it.label} (${sp.code} price, regular ${money2(it.regular)})`, amount: r2(it.amount), ref });
    if (status !== "selected" && have) await voidAdjust(have, status === "declined" ? "Declined: valid BLS accepted (no replacement credit)" : "Add-on not selected");
  }
}
function waiverFor(s, feeName) {
  const sp = S.stuPromos.find(x => x.student_id === s.id && x.status === "applied" && ((x.data || {}).benefits || []).some(b => b.type === "waiver" && String(b.fee || "").toLowerCase() === String(feeName).toLowerCase()));
  return sp ? sp.code : null;
}
function canQualify(r) { return completedProgram(S.students.find(x => x.id === r.referrer_id)) && completedProgram(S.students.find(x => x.id === r.referred_id)); }
async function setReferral(r, patch) {
  const { data, error } = await sb.from("referrals").update(patch).eq("id", r.id).select().single();
  if (error) throw error; upsertLocal(S.referrals, data); return data;
}
async function redeemReferral(r) {
  for (const [sid, other] of [[r.referrer_id, r.referred_id], [r.referred_id, r.referrer_id]]) {
    if (!S.adjust.some(a => a.status === "active" && a.student_id === sid && a.ref === `referral:${r.id}`))
      await addAdjust({ student_id: sid, kind: "credit", label: `Bring a Friend credit (with ${stuName(other)})`, amount: r2(num(r.amount)), ref: `referral:${r.id}` });
  }
  await setReferral(r, { status: "redeemed", redeemed_by: S.me.email, redeemed_at: new Date().toISOString() });
  const paidUp = [r.referrer_id, r.referred_id].map(id => S.students.find(x => x.id === id)).filter(s => s && moneyOf(s).credit > 0);
  toast(`Applied ${money2(r.amount)} to each student.${paidUp.length ? ` ${paidUp.map(s => s.first_name).join(" and ")} already paid in full, so it's kept as a credit on account for an approved settlement.` : ""}`);
}
async function referralAct(id, act) {
  const r = S.referrals.find(x => x.id === id); if (!r) return;
  if (act === "qualify") {
    if (!canQualify(r)) { const why = await askText({ title: "Qualify anyway?", text: "Both students haven't completed the program yet (attendance, quizzes, final exam and skills checklist).", ok: "Qualify anyway" }); if (!why) return; await setReferral(r, { status: "qualified", qualified_by: S.me.email, qualified_at: new Date().toISOString(), note: why.trim() }); }
    else await setReferral(r, { status: "qualified", qualified_by: S.me.email, qualified_at: new Date().toISOString() });
    toast("Referral qualified. Apply the credits when you're ready.");
  } else if (act === "redeem") { if (await askConfirm({ title: "Apply referral credits", text: `Apply a ${money2(r.amount)} credit to ${stuName(r.referrer_id)} and to ${stuName(r.referred_id)}?`, ok: "Apply credits" })) await redeemReferral(r); }
  else if (act === "void") { const why = await askText({ title: "Cancel this referral?", placeholder: "For example: linked by mistake", ok: "Cancel referral", cancel: "Keep it", danger: true }); if (!why) return; await setReferral(r, { status: "void", note: why.trim() }); toast("Referral cancelled."); }
  render(); if (S.page === "billing" && !$("layer").innerHTML) renderBilling(); refreshBillTab();
}
function refTable(list, opts = {}) {
  if (!list.length) return `<p class="small-note">${opts.empty || "No referrals yet."}</p>`;
  const flag = canPromo(), edit = can("payments", 2);
  return `<table class="ledger-table bill-table"><thead><tr><th>Referred by</th><th>Friend</th><th>Linked</th><th>Program completed</th><th class="num">Credit each</th><th>Status</th><th></th></tr></thead><tbody>
    ${list.map(r => { const a = S.students.find(x => x.id === r.referrer_id), b = S.students.find(x => x.id === r.referred_id), st = REF_ST[r.status] || REF_ST.pending;
      return `<tr><td>${a ? `<button class="doc__name" type="button" data-bstu="${esc(a.id)}">${esc(a.last_name + ", " + a.first_name)}</button>` : "Deleted student"}</td><td>${b ? `<button class="doc__name" type="button" data-bstu="${esc(b.id)}">${esc(b.last_name + ", " + b.first_name)}</button>` : "Deleted student"}</td>
        <td>${esc(fmtDate(String(r.linked_at).slice(0, 10)))}<small>${esc(r.linked_by || "")}</small></td><td>${completedProgram(a) ? "Referrer ✓" : "Referrer –"} · ${completedProgram(b) ? "Friend ✓" : "Friend –"}</td>
        <td class="num">${money2(r.amount)}</td><td><span class="pill ${st[0]}">${st[1]}</span>${r.note ? `<small>${esc(r.note)}</small>` : ""}</td>
        <td class="bill-acts">${r.status === "pending" && flag ? `<button class="${canQualify(r) ? "primary" : "ghost"} sm" type="button" data-refact="qualify" data-ref="${r.id}">Qualify</button>` : ""}${r.status === "qualified" && flag ? `<button class="primary sm" type="button" data-refact="redeem" data-ref="${r.id}">Apply credits</button>` : ""}${["pending", "qualified"].includes(r.status) && edit ? `<button class="lnk red" type="button" data-refact="void" data-ref="${r.id}">Cancel</button>` : ""}</td></tr>`; }).join("")}</tbody></table>`;
}
function wireRefs(box) { box.querySelectorAll("[data-refact]").forEach(b => b.onclick = async () => { b.disabled = true; try { await referralAct(+b.dataset.ref, b.dataset.refact); } catch (e) { toast(errText(e)); } b.disabled = false; }); }

// Billing & Payments → Promotions: the promo codes and every Bring a Friend referral.
function billPromos() {
  if (S.benefitsMissing) return `<div class="empty bill-empty"><h3>Run the part 4 SQL</h3><p>Promotions, add-ons and referral credits need the database change for Billing part 4 (Supabase → SQL Editor).</p></div>`;
  const flag = canPromo(), refs = S.referrals.filter(r => r.status !== "void").sort((x, y) => ({ qualified: 0, pending: 1, redeemed: 2 }[x.status] - { qualified: 0, pending: 1, redeemed: 2 }[y.status]) || y.id - x.id);
  const ready = refs.filter(r => r.status === "pending" && canQualify(r)).length;
  return `<section class="ov-sec bill-set"><div class="bn-head"><h2>Promotions &amp; Benefits</h2>${flag ? `<button class="primary" type="button" id="pr-new">${icon("plus")} New Promotion</button>` : ""}</div>
    ${!flag ? `<p class="small-note">Staff who can edit payments apply codes on a student's Billing tab. Creating or changing promotions needs "Can manage promotions &amp; pricing".</p>` : ""}
    ${S.promos.length ? `<table class="ledger-table bill-table"><thead><tr><th>Code</th><th>Valid</th><th>Programs</th><th>Benefits</th><th class="num">Used</th><th>Status</th><th></th></tr></thead><tbody>
      ${S.promos.slice().sort((a, b) => String(b.starts_on || "").localeCompare(String(a.starts_on || ""))).map(p => { const st = promoState(p);
        return `<tr><td><b>${esc(p.code)}</b><small>${esc(p.name)}</small></td><td>${p.starts_on || p.ends_on ? `${esc(p.starts_on ? fmtDate(p.starts_on, false) : "Any time")} – ${esc(p.ends_on ? fmtDate(p.ends_on) : "no end")}` : "Any time"}</td>
          <td>${(p.programs || []).length ? p.programs.map(k => esc(lab(PROGRAMS, k))).join(", ") : "All"}</td><td class="bn-list">${(p.benefits || []).map(b => `<span>${esc(benefitText(b))}</span>`).join("")}</td>
          <td class="num">${promoUses(p)}${p.max_uses ? " / " + p.max_uses : ""}</td><td><span class="pill ${st[0]}">${st[1]}</span>${p.stackable ? "<small>Can be combined</small>" : ""}</td>
          <td>${flag ? `<button class="lnk" type="button" data-pedit="${p.id}">Edit</button>` : ""}</td></tr>`; }).join("")}</tbody></table>` : `<div class="empty bill-empty"><h3>No promotions yet</h3><p>Create a promo code with its benefits, dates and eligible programs.</p></div>`}
  </section>
  <section class="ov-sec bill-set"><div class="bn-head"><h2>Bring a Friend</h2><span class="small-note">${money2(billCfg().referral_amount || 50)} credit each for the referrer and the friend, only after both complete the program.${ready ? ` <b>${ready} ready to qualify.</b>` : ""}</span></div>
    <p class="small-note">Link a referral on the friend's Billing tab ("Referred by"). Credits already earned by a student who paid in full stay as a credit on account for an approved settlement.</p>
    ${refTable(refs, { empty: "No referrals linked yet." })}</section>`;
}
function wirePromos(w) {
  if ($("pr-new")) $("pr-new").onclick = () => openPromoDrawer(null);
  w.querySelectorAll("[data-pedit]").forEach(b => b.onclick = () => openPromoDrawer(+b.dataset.pedit));
  wireRefs(w);
}
function benRow(b, i) {
  const fees = (billCfg().fees || []).map(f => f.name).filter(Boolean), plans = planOptions();
  return `<div class="bn-row" data-bi="${i}"><select class="bn-type" aria-label="Benefit type">${BEN_TYPES.map(([k, l]) => `<option value="${k}"${b.type === k ? " selected" : ""}>${l}</option>`).join("")}</select>
    <input class="bn-label" placeholder="${b.type === "inclusion" ? "What's included (e.g. BP kit and stethoscope)" : b.type === "addon" ? "Add-on (e.g. BLS)" : "Description (optional)"}" value="${esc(b.label || "")}" aria-label="Description">
    ${["discount", "upfront", "addon", "referral"].includes(b.type) ? `<label class="bn-num">${b.type === "addon" ? "Promo price" : b.type === "upfront" ? "Upfront" : "Amount"} $<input class="bn-amt" type="number" step="0.01" min="0" value="${esc(num(b.amount) || "")}"></label>` : ""}
    ${b.type === "addon" ? `<label class="bn-num">Regular $<input class="bn-reg" type="number" step="0.01" min="0" value="${esc(num(b.regular) || "")}"></label>` : ""}
    ${b.type === "percent" ? `<label class="bn-num">Percent <input class="bn-pct" type="number" step="0.5" min="0" max="100" value="${esc(num(b.pct) || "")}">%</label>` : ""}
    ${b.type === "waiver" ? `<select class="bn-fee" aria-label="Fee waived">${fees.map(f => `<option${f === b.fee ? " selected" : ""}>${esc(f)}</option>`).join("")}</select>` : ""}
    ${b.type === "upfront" ? `<select class="bn-plan" aria-label="Payment plan"><option value="">Keep the student's plan</option>${plans.map(([k, l]) => `<option value="${esc(k)}"${b.plan === k ? " selected" : ""}>Move to ${esc(l)}</option>`).join("")}</select>` : ""}
    <button class="lnk red" type="button" data-bnrm="${i}">Remove</button></div>`;
}
function openPromoDrawer(id) {
  const p0 = S.promos.find(x => x.id === id) || { code: "", name: "", description: "", programs: [], stackable: false, active: true, benefits: [] };
  let bens = (p0.benefits || []).map(b => ({ ...b }));
  const draw = () => {
    $("layer").innerHTML = `<div class="scrim" data-close="1"></div>
    <div class="drawer" role="dialog" aria-modal="true" aria-labelledby="dh-title">
      <div class="dh"><div><h2 id="dh-title">${id ? "Edit " + esc(p0.code) : "Create Promotion"}</h2><p>Benefits only apply to students the code is applied to. Default pricing and past payments never change.</p></div><button class="x" type="button" data-close="1" aria-label="Close">×</button></div>
      <div class="db"><div class="fg">${field("pr-code", "Promo code (capitals, no spaces)", p0.code)}${field("pr-name", "Name", p0.name, "text", "w")}
        ${field("pr-from", "Valid from", p0.starts_on || "", "date")}${field("pr-to", "Valid until", p0.ends_on || "", "date")}
        <div class="f"><label for="pr-max">Limit (number of students)</label><input id="pr-max" type="number" min="1" step="1" placeholder="No limit" value="${esc(p0.max_uses || "")}"></div>
        <div class="f w"><label for="pr-desc">Terms shown to staff</label><input id="pr-desc" type="text" value="${esc(p0.description || "")}"></div></div>
        <div class="checks">${PROGRAMS.map(([k, l]) => `<label class="chk"><input type="checkbox" class="pr-prog" value="${k}"${!(p0.programs || []).length || p0.programs.includes(k) ? " checked" : ""}>${esc(l)}</label>`).join("")}
          <label class="chk"><input type="checkbox" id="pr-stack"${p0.stackable ? " checked" : ""}>Can be combined with other codes</label><label class="chk"><input type="checkbox" id="pr-active"${p0.active !== false ? " checked" : ""}>Active</label></div>
        <h3>Benefits</h3><div id="pr-bens">${bens.map(benRow).join("") || `<p class="small-note">No benefits yet.</p>`}</div>
        <button class="ghost" type="button" id="pr-add">${icon("plus")} Add Another Benefit</button>
        <p class="small-note">An upfront amount is a partial payment, not a discount: tuition stays the same and the remaining installments are adjusted by the plan. A fee waiver applies when staff add that fee to the student. A discounted add-on is charged only when the student selects it.</p>
        <div class="actions"><button class="primary" type="button" id="pr-save">Save Promotion</button><span class="err" id="pr-err" hidden></span></div></div></div>`;
    const read = () => { bens = [...document.querySelectorAll(".bn-row")].map((d, i) => { const q = c => d.querySelector(c), b = { id: (bens[i] && bens[i].id) || Math.random().toString(36).slice(2, 8), type: q(".bn-type").value, label: q(".bn-label").value.trim() };
      if (q(".bn-amt")) b.amount = r2(num(q(".bn-amt").value)); if (q(".bn-reg")) b.regular = r2(num(q(".bn-reg").value)); if (q(".bn-pct")) b.pct = num(q(".bn-pct").value);
      if (q(".bn-fee")) b.fee = q(".bn-fee").value; if (q(".bn-plan")) b.plan = q(".bn-plan").value || null; return b; }); };
    document.querySelectorAll(".bn-type").forEach(sl => sl.onchange = () => { read(); draw(); });
    document.querySelectorAll("[data-bnrm]").forEach(b => b.onclick = () => { read(); bens.splice(+b.dataset.bnrm, 1); draw(); });
    $("pr-add").onclick = () => { read(); bens.push({ type: "inclusion", label: "" }); draw(); };
    $("pr-save").onclick = async () => {
      read(); const err = $("pr-err"), fail = m => { err.hidden = false; err.textContent = m; shake($("pr-save")); };
      const code = $("pr-code").value.trim().toUpperCase(), progs = [...document.querySelectorAll(".pr-prog:checked")].map(i => i.value);
      if (!/^[A-Z0-9_-]{3,30}$/.test(code)) return fail("The code needs 3 to 30 letters or numbers, no spaces.");
      if (!$("pr-name").value.trim()) return fail("Give the promotion a name.");
      if ($("pr-from").value && $("pr-to").value && $("pr-to").value < $("pr-from").value) return fail("The end date is before the start date.");
      if (!progs.length) return fail("Choose at least one program.");
      if (!bens.length) return fail("Add at least one benefit.");
      const bad = bens.find(b => (["discount", "upfront", "addon", "referral"].includes(b.type) && !(b.amount > 0)) || (b.type === "percent" && !(b.pct > 0 && b.pct <= 100)) || (["inclusion", "addon"].includes(b.type) && !b.label) || (b.type === "addon" && !(b.regular > 0)));
      if (bad) return fail(`Finish the "${lab(BEN_TYPES, bad.type)}" benefit: it needs ${bad.type === "percent" ? "a percentage" : ["inclusion"].includes(bad.type) ? "a description" : bad.type === "addon" ? "a name, promo price and regular price" : "an amount"}.`);
      if (S.promos.some(x => x.code === code && x.id !== id)) return fail(`${code} already exists.`);
      const row = { code, name: $("pr-name").value.trim(), description: $("pr-desc").value.trim() || null, starts_on: $("pr-from").value || null, ends_on: $("pr-to").value || null,
        programs: progs.length === PROGRAMS.length ? [] : progs, max_uses: num($("pr-max").value) > 0 ? Math.floor(num($("pr-max").value)) : null, stackable: $("pr-stack").checked, active: $("pr-active").checked, benefits: bens };
      $("pr-save").disabled = true;
      const q = id ? sb.from("promotions").update({ ...row, updated_by: S.me.email, updated_at: new Date().toISOString() }).eq("id", id) : sb.from("promotions").insert(row);
      const { data, error } = await q.select().single(); $("pr-save").disabled = false;
      if (error) return fail(errText(error));
      upsertLocal(S.promos, data); closeDrawer(); renderBilling(); toast(`${code} saved.${id && promoUses(data) ? " Students it was already applied to keep the benefits they got." : ""}`);
    };
  };
  draw();
}

// The Promotions & benefits section on a student's Billing tab.
function benefitsSection(s) {
  if (S.benefitsMissing) return "";
  const edit = can("payments", 2), flag = canPromo(), a = acctOf(s);
  const sps = S.stuPromos.filter(x => x.student_id === s.id && x.status === "applied"), adj = S.adjust.filter(x => x.student_id === s.id).sort((x, y) => y.id - x.id);
  const refs = S.referrals.filter(r => (r.referrer_id === s.id || r.referred_id === s.id) && r.status !== "void"), by = refs.find(r => r.referred_id === s.id);
  return `<section id="bn-sec"><h3>Promotions &amp; benefits</h3>
    ${sps.map(sp => `<div class="bn-card"><div class="bn-head"><b>${esc(sp.code)}</b><span class="muted">${esc((sp.data || {}).name || "")} · applied ${esc(fmtDate(String(sp.applied_at).slice(0, 10)))} by ${esc(sp.applied_by)}</span>${edit ? `<button class="lnk red" type="button" data-sprm="${sp.id}">Remove</button>` : ""}</div>
      ${(sp.items || []).length ? `<table class="ledger-table"><tbody>${sp.items.map(i => `<tr><td>${esc(i.label)}${i.type === "addon" ? ` <small>${money2(i.amount)} instead of ${money2(i.regular)}</small>` : ""}</td>
        <td>${edit ? `<select class="bn-item" data-sp="${sp.id}" data-item="${esc(i.id)}" aria-label="${esc(i.label)} status">${(i.type === "addon" ? ADDON_ST : ITEM_ST).map(([k, l]) => `<option value="${k}"${i.status === k ? " selected" : ""}>${l}</option>`).join("")}</select>` : esc(lab(i.type === "addon" ? ADDON_ST : ITEM_ST, i.status))}</td>
        <td><small>${i.date ? esc(fmtDate(i.date)) + " · " + esc(i.by || "") : ""}</small></td></tr>`).join("")}</tbody></table>` : ""}
      ${((sp.data || {}).benefits || []).filter(b => ["discount", "percent", "upfront", "waiver", "referral"].includes(b.type)).map(b => `<p class="small-note">${esc(benefitText(b))}</p>`).join("")}</div>`).join("")}
    ${edit ? `<div class="bn-apply"><input id="bn-code" list="bn-codes" placeholder="Promo code" aria-label="Promo code" autocomplete="off"><datalist id="bn-codes">${S.promos.filter(p => promoState(p)[1] === "Active").map(p => `<option value="${esc(p.code)}">${esc(p.name)}</option>`).join("")}</datalist><button class="ghost" type="button" id="bn-apply">Apply code</button></div>` : ""}
    <h3>Charges, discounts &amp; credits <small>On top of tuition (${money2(a.tuition)}). They change only ${esc(s.first_name)}'s balance.</small></h3>
    ${adj.length ? `<table class="ledger-table"><thead><tr><th>Type</th><th>Description</th><th class="num">Amount</th><th>Added</th><th></th></tr></thead><tbody>${adj.map(x => `<tr class="${x.status === "void" ? "bn-void" : ""}"><td>${ADJ_KIND[x.kind]}</td><td>${esc(x.label)}${x.note ? `<small>${esc(x.note)}</small>` : ""}${x.status === "void" ? `<small>Removed by ${esc(x.voided_by || "")}${x.void_reason ? ": " + esc(x.void_reason) : ""}</small>` : ""}</td>
      <td class="num">${x.kind === "charge" ? "" : "−"}${money2(x.amount)}</td><td><small>${esc(fmtDate(String(x.created_at).slice(0, 10)))} · ${esc(x.created_by)}</small></td>
      <td>${x.status === "active" && edit && (x.kind === "charge" || String(x.ref || "").startsWith("promo:") || flag) && !String(x.ref || "").startsWith("promo:") ? `<button class="lnk red" type="button" data-adjrm="${x.id}">Remove</button>` : ""}</td></tr>`).join("")}</tbody></table>` : `<p class="small-note">None.</p>`}
    ${a.credit > 0 ? `<p class="warn-note">${esc(s.first_name)} has a ${money2(a.credit)} credit on account. It's kept for an approved settlement (refunds are part 5); it isn't paid out automatically.</p>` : ""}
    ${edit ? `<div class="bt-acts" id="bn-acts"><button class="ghost" type="button" id="bn-fee">Add fee</button>${flag ? `<button class="ghost" type="button" id="bn-disc">Add discount or credit</button>` : ""}</div>` : ""}
    <h3>Bring a Friend</h3>
    ${by ? "" : edit ? `<div class="bn-apply"><input id="bn-ref" list="bn-refs" placeholder="Referred by (name or Student ID)" aria-label="Referred by" autocomplete="off"><datalist id="bn-refs">${S.students.filter(x => x.id !== s.id && !x.dropped).slice().sort((p, q) => p.last_name.localeCompare(q.last_name)).map(x => `<option value="${esc(x.last_name + ", " + x.first_name + (x.student_code ? " · " + x.student_code : ""))}">`).join("")}</datalist><button class="ghost" type="button" id="bn-link">Link referral</button></div>` : ""}
    ${refTable(refs, { empty: `${esc(s.first_name)} hasn't referred anyone and wasn't referred.` })}</section>`;
}
function wireBenefits(s, box) {
  const sec = box.querySelector("#bn-sec"); if (!sec) return;
  const again = () => { render(); refreshBillTab(); };
  const run = async (btn, fn) => { if (btn) btn.disabled = true; try { await fn(); } catch (e) { toast(errText(e)); } if (btn) btn.disabled = false; again(); };
  if ($("bn-apply")) $("bn-apply").onclick = () => run($("bn-apply"), async () => { const out = await applyPromo(s, $("bn-code").value); if (out) toast(`${out.sp.code} applied to ${s.first_name}${out.done.length ? ": " + out.done.join(", ") : ""}. Track the inclusions below.`); });
  sec.querySelectorAll("[data-sprm]").forEach(b => b.onclick = () => run(b, () => removePromo(S.stuPromos.find(x => x.id === +b.dataset.sprm))));
  sec.querySelectorAll(".bn-item").forEach(sl => sl.onchange = () => run(null, async () => { await setPromoItem(S.stuPromos.find(x => x.id === +sl.dataset.sp), sl.dataset.item, sl.value); toast("Benefit updated."); }));
  sec.querySelectorAll("[data-adjrm]").forEach(b => b.onclick = async () => { const x = S.adjust.find(y => y.id === +b.dataset.adjrm), why = await askText({ title: "Remove this line?", text: `Remove "${x.label}" (${money2(x.amount)})? It stays in the history.`, ok: "Remove", danger: true }); if (!why) return; run(b, async () => { await voidAdjust(x, why.trim()); toast("Removed. It stays in the history."); }); });
  if ($("bn-link")) $("bn-link").onclick = () => run($("bn-link"), async () => {
    const v = $("bn-ref").value.trim().toLowerCase(), who = S.students.find(x => (x.last_name + ", " + x.first_name + (x.student_code ? " · " + x.student_code : "")).toLowerCase() === v);
    if (!who) throw new Error("Choose the student who referred them from the list.");
    if (S.referrals.some(r => r.status !== "void" && r.referrer_id === s.id && r.referred_id === who.id)) throw new Error(`${s.first_name} already referred ${who.first_name}; two students can't refer each other.`);
    const { data, error } = await sb.from("referrals").insert({ referrer_id: who.id, referred_id: s.id, amount: num(billCfg().referral_amount) || 50 }).select().single();
    if (error) throw /duplicate/i.test(error.message) ? new Error(`${s.first_name} is already linked to a referral.`) : error;
    upsertLocal(S.referrals, data); toast(`Linked: ${who.first_name} ${who.last_name} referred ${s.first_name}. Credits are earned when both complete the program.`);
  });
  const form = html => { $("bn-acts").innerHTML = `<div class="rp-form inline">${html}</div>`; };
  if ($("bn-fee")) $("bn-fee").onclick = () => {
    const fees = (billCfg().fees || []).filter(f => f.name);
    form(`<div class="fg">${sel("bf-fee", "Fee", fees[0] ? fees[0].name : "", fees.map(f => [f.name, `${f.name} (${money2(f.amount)}${f.per === "hour" ? " per hour" : ""})`]).concat([["__other", "Other"]]))}
      <div class="f"><label for="bf-qty">Hours / quantity</label><input id="bf-qty" type="number" min="1" step="0.5" value="1"></div>${field("bf-amt", "Amount", fees[0] ? fees[0].amount : "", "number")}${field("bf-label", "Description", fees[0] ? fees[0].name : "", "text", "w")}${field("bf-due", "Due date", ISO_TODAY, "date")}</div>
      <p class="small-note" id="bf-hint"></p><div class="actions"><button class="primary" type="button" id="bf-save">Add charge</button><button class="ghost" type="button" id="bf-x">Cancel</button><span class="err" id="bf-err" hidden></span></div>`);
    const calc = () => { const f = fees.find(x => x.name === $("bf-fee").value), q = num($("bf-qty").value) || 1, w = f && waiverFor(s, f.name);
      if (f) { $("bf-amt").value = r2(num(f.amount) * q); $("bf-label").value = f.per === "hour" ? `${f.name}: ${q} hour${q === 1 ? "" : "s"} × ${money2(f.amount)}` : q > 1 ? `${f.name} × ${q}` : f.name; }
      $("bf-hint").textContent = w ? `${f.name} is waived for ${s.first_name} by ${w}. Saving records it as waived ($0).` : ""; };
    $("bf-fee").onchange = calc; $("bf-qty").oninput = calc; calc();
    $("bf-x").onclick = () => refreshBillTab();
    $("bf-save").onclick = () => run($("bf-save"), async () => {
      const f = fees.find(x => x.name === $("bf-fee").value), w = f && waiverFor(s, f.name), amt = r2(num($("bf-amt").value)), label = $("bf-label").value.trim();
      if (!label) throw new Error("Describe the charge.");
      if (w) { await sb.from("activity_log").insert({ user_email: S.me.email, action: "Fee waived", student_id: s.id, student_name: `${s.last_name}, ${s.first_name}`, details: `${label} · waived by ${w}` }); toast(`${label} waived by ${w}. Nothing was charged.`); return; }
      if (!(amt > 0)) throw new Error("Enter the amount.");
      await addAdjust({ student_id: s.id, kind: "charge", label, amount: amt, due_date: $("bf-due").value || null }); toast(`Added ${money2(amt)}: ${label}.`);
    });
  };
  if ($("bn-disc")) $("bn-disc").onclick = () => {
    form(`<div class="fg">${sel("bd-kind", "Type", "discount", [["discount", "Discount"], ["credit", "Credit"]])}${field("bd-amt", "Amount", "", "number")}${field("bd-label", "Description", "", "text", "w")}${field("bd-why", "Reason (required, goes in the log)", "", "text", "w")}</div>
      <p class="small-note">Only changes ${esc(s.first_name)}'s balance. Default pricing and past receipts don't change.</p><div class="actions"><button class="primary" type="button" id="bd-save">Add</button><button class="ghost" type="button" id="bd-x">Cancel</button></div>`);
    $("bd-x").onclick = () => refreshBillTab();
    $("bd-save").onclick = () => run($("bd-save"), async () => {
      const amt = r2(num($("bd-amt").value)), label = $("bd-label").value.trim(), why = $("bd-why").value.trim(), kind = $("bd-kind").value;
      if (!(amt > 0)) throw new Error("Enter the amount."); if (!label) throw new Error("Describe it."); if (!why) throw new Error("Add the reason.");
      await addAdjust({ student_id: s.id, kind, label, amount: amt, note: why, ref: `manual:${Date.now()}` }); toast(`${ADJ_KIND[kind]} of ${money2(amt)} added for ${s.first_name}.`);
    });
  };
  wireRefs(sec); sec.querySelectorAll("[data-bstu]").forEach(b => b.onclick = () => { if (b.dataset.bstu !== s.id) openDrawer(b.dataset.bstu, "billing"); });
}

/* ---------------- Refunds & withdrawal settlements (Billing part 5) ----------------
   One calculation for staff and the Student Portal (CalaceDocs.refundCalc in billdocs.js). A refund is calculated and
   submitted by staff (or requested by the student for review), approved by someone who can approve refunds, then paid out:
   back to the original card through Stripe, or as a recorded Zelle / cash / check disbursement. A negative settlement is
   reviewed and kept as a balance owed (never charged automatically). Original receipts are never changed. */
const RF_KINDS = [["withdrawal", "Prorated withdrawal"], ["full", "Full refund of a payment"], ["partial", "Partial refund"], ["custom", "Custom refund"], ["duplicate", "Duplicate payment"], ["overpayment", "Overpayment"]];
const RF_ST = { draft: ["off", "Draft"], pending_review: ["due", "Pending review"], pending_approval: ["due", "Pending approval"], approved: ["due", "Approved, not sent yet"], processing: ["go", "Processing"],
  refunded: ["ok", "Refunded"], balance_due: ["hold", "Settlement balance due"], settled: ["ok", "Settled"], rejected: ["off", "Rejected"], failed: ["hold", "Failed"], cancelled: ["off", "Cancelled"] };
const RF_SUP = [["none", "Didn't get supplies"], ["returned", "Returned in good condition"], ["used", "Used or damaged"]];
const RF_OPEN = ["draft", "pending_review", "pending_approval", "approved", "processing", "failed"];
S.refunds = [];
function refundPolicy() { return { name: "Standard CNA Refund Policy", hours: 160, rate: 11.24, registration: 200, supplies: 174, estimator: true, custom: true, ...(billCfg().refund || {}) }; }
function canApproveRefund() { return canFlag("approve_refunds") && can("payments", 2); }
function payTotals(s) { const ok = S.payments.filter(p => p.student_id === s.id); return { paid: r2(ok.filter(p => num(p.amount) > 0).reduce((t, p) => t + num(p.amount), 0)), prior: r2(-ok.filter(p => num(p.amount) < 0).reduce((t, p) => t + num(p.amount), 0)) }; }
function rfAmount(r) { return num(r.approved_amount != null ? r.approved_amount : r.calculated); }
function rfMoney(r) { const a = rfAmount(r); return a < 0 ? `${money2(-a)} owed` : money2(a); }
function cardPi(p) { const m = String((p && (p.stripe_event_id || p.reference)) || "").match(/pi_[A-Za-z0-9]+/); return m ? m[0] : null; }
function refundTable(list, opts = {}) {
  if (!list.length) return `<p class="small-note">${opts.empty || "No refunds yet."}</p>`;
  return `<table class="ledger-table bill-table"><thead><tr>${opts.student === false ? "" : "<th>Student</th>"}<th>Type</th><th class="num">Amount</th><th>Status</th><th>Started</th><th></th></tr></thead><tbody>
    ${list.map(r => { const s = S.students.find(x => x.id === r.student_id), st = RF_ST[r.status] || RF_ST.draft;
      return `<tr>${opts.student === false ? "" : `<td>${s ? `<button class="doc__name" type="button" data-bstu="${esc(s.id)}">${esc(s.last_name + ", " + s.first_name)}</button>` : "Deleted student"}</td>`}
        <td>${esc(lab(RF_KINDS, r.kind))}${r.source === "student" ? "<small>Requested by the student</small>" : ""}</td><td class="num">${rfMoney(r)}</td><td><span class="pill ${st[0]}">${st[1]}</span></td>
        <td>${esc(fmtDate(String(r.created_at).slice(0, 10)))}<small>${esc(r.created_by || "")}</small></td><td><button class="lnk" type="button" data-rf="${r.id}">${RF_OPEN.includes(r.status) || r.status === "balance_due" ? "Review" : "View"}</button></td></tr>`; }).join("")}</tbody></table>`;
}
function wireRefundLinks(box) { box.querySelectorAll("[data-rf]").forEach(b => b.onclick = () => openRefund(+b.dataset.rf)); }
function refundsView() {
  const q = BILL.q.trim().toLowerCase();
  const list = S.refunds.filter(r => { const s = S.students.find(x => x.id === r.student_id); return !q || (s && billMatch(s, q)); })
    .sort((a, b) => (RF_OPEN.includes(b.status) || b.status === "balance_due") - (RF_OPEN.includes(a.status) || a.status === "balance_due") || b.id - a.id);
  return `<div class="bn-head" style="padding:12px 4px 0"><h3 style="margin:0">Refund requests</h3>${can("payments", 2) ? `<button class="primary" type="button" id="rf-new">${icon("plus")} New Refund</button>` : ""}</div>
    ${S.refundsMissing ? `<p class="warn-note">Run the part 5 SQL to turn on refunds.</p>` : refundTable(list, { empty: "No refund requests yet. Start one here or from a student's Billing tab. Students can also ask for a review from the Student Portal." })}
    <h3 style="margin:18px 4px 6px">Refund, returned and reversed transactions</h3>${billTxns("refunds")}`;
}
function refundSection(s) {
  if (S.refundsMissing) return "";
  const list = S.refunds.filter(r => r.student_id === s.id).sort((a, b) => b.id - a.id);
  return `<section id="rf-sec"><h3>Refunds ${can("payments", 2) ? `<button class="lnk" type="button" id="rf-start">Process Refund</button>` : ""}</h3>${refundTable(list, { student: false, empty: "No refunds." })}</section>`;
}
function wireRefundSection(s, box) { if (box.querySelector("#rf-start")) box.querySelector("#rf-start").onclick = () => openRefund(null, s); const sec = box.querySelector("#rf-sec"); if (sec) wireRefundLinks(sec); }

// The refund drawer: calculator, approval and payout.
function openRefund(id, s0) {
  const r0 = id ? S.refunds.find(x => x.id === id) : null;
  let s = r0 ? S.students.find(x => x.id === r0.student_id) : s0 || null;
  const pol = r0 && r0.policy && r0.policy.rate ? { ...refundPolicy(), ...r0.policy } : refundPolicy();
  const c = cohortOf(s || {}) || {};
  const f = r0 ? { kind: r0.kind, hours: num(r0.hours), wd: r0.withdrawal_date || ISO_TODAY, after: !!r0.after_day1, sup: r0.supplies || "none", pay: r0.payment_id || "", amt: num(r0.calculated), approved: r0.approved_amount != null ? num(r0.approved_amount) : null, reason: r0.adjustment_reason || "", note: r0.note || "" }
    : { kind: "withdrawal", hours: num(s && s.verified_hours), wd: ISO_TODAY, after: !!(c.start_date && ISO_TODAY > c.start_date), sup: "none", pay: "", amt: 0, approved: null, reason: "", note: "" };
  const editable = !r0 || ["draft", "pending_review", "pending_approval", "failed"].includes(r0.status), approver = canApproveRefund();
  const calc = () => {
    if (!s) return null;
    const t = payTotals(s);
    if (f.kind === "withdrawal") { const x = window.CalaceDocs.refundCalc(pol, { paid: t.paid, prior: t.prior, hours: f.hours, afterDay1: f.after, supplies: f.sup }); return { ...x, calculated: x.due }; }
    return { paid: t.paid, prior: t.prior, calculated: r2(f.amt) };
  };
  const pays = () => s ? S.payments.filter(p => p.student_id === s.id && num(p.amount) > 0).sort((a, b) => String(payDay(b)).localeCompare(String(payDay(a)))) : [];
  const leftOn = p => r2(num(p.amount) - S.payments.filter(x => x.student_id === p.student_id && num(x.amount) < 0 && String(x.note || "").includes(cardPi(p) || `#pay${p.id}`)).reduce((t, x) => t - num(x.amount), 0));
  const draw = () => {
    const r = r0 && S.refunds.find(x => x.id === r0.id) || r0, x = calc(), st = r ? RF_ST[r.status] : null;
    const appr = f.approved != null ? f.approved : x ? x.calculated : 0;
    const docs = r ? S.docs.filter(d => d.refund_id === r.id) : [];
    $("layer").innerHTML = `<div class="scrim" data-close="1"></div>
    <div class="drawer" role="dialog" aria-modal="true" aria-labelledby="dh-title">
      <div class="dh"><div><h2 id="dh-title">${r ? esc(lab(RF_KINDS, r.kind)) : "Process Refund"}${s ? " · " + esc(s.first_name + " " + s.last_name) : ""}</h2><p>${st ? `<span class="pill ${st[0]}">${st[1]}</span> ` : ""}${esc(pol.name)}: ${pol.hours} hours, ${money2(pol.rate)}/hour, registration ${money2(pol.registration)} after Day 1, book &amp; uniform ${money2(pol.supplies)} only if used or damaged.</p></div><button class="x" type="button" data-close="1" aria-label="Close">×</button></div>
      <div class="db">
      ${!s ? `<div class="f w"><label for="rf-stu">Student</label><input id="rf-stu" list="rf-list" placeholder="Start typing a name or Student ID" autocomplete="off"><datalist id="rf-list">${S.students.slice().sort((a, b) => a.last_name.localeCompare(b.last_name)).map(y => `<option value="${esc(y.last_name + ", " + y.first_name + (y.student_code ? " · " + y.student_code : ""))}">`).join("")}</datalist></div>` : `
      ${r && r.source === "student" ? `<p class="warn-note">Requested by the student from the Student Portal${r.student_note ? `: "${esc(r.student_note)}"` : ""}. Check the hours and supplies before submitting it for approval. The request didn't withdraw them or change their account.</p>` : ""}
      <div class="fg">${editable ? sel("rf-kind", "Refund type", f.kind, RF_KINDS) : ""}
        ${f.kind === "withdrawal" ? `${editable ? `<div class="f"><label for="rf-hours">Hours completed <small>(theory + clinical, out of ${pol.hours})</small></label><input id="rf-hours" type="number" min="0" step="0.5" value="${esc(f.hours)}"></div>
          ${field("rf-wd", "Withdrawal date", f.wd, "date")}
          ${sel("rf-after", `Withdrawal ${c.start_date ? "(Day 1 is " + fmtDate(c.start_date) + ")" : ""}`, f.after ? "1" : "0", [["0", "On or before Day 1 (full-refund window)"], ["1", "After Day 1"]])}
          ${sel("rf-sup", "Book & uniform", f.sup, RF_SUP)}` : ""}`
        : editable ? `<div class="f w"><label for="rf-pay">Original transaction</label><select id="rf-pay"><option value="">Choose the payment</option>${pays().map(p => `<option value="${p.id}"${String(f.pay) === String(p.id) ? " selected" : ""}>${esc(fmtDate(payDay(p)))} · ${esc(payDesc(p))} · ${money2(p.amount)} · ${esc(methodName(p.method))}${p.reference ? " · " + esc(p.reference) : ""}</option>`).join("")}</select></div>
          ${field("rf-amt", "Refund amount", f.amt || "", "number")}` : ""}
      </div>
      ${f.kind === "withdrawal" && editable ? `<label class="chk"><input type="checkbox" id="rf-savehours"${s.verified_hours == null || num(s.verified_hours) !== f.hours ? " checked" : ""}> Save ${f.hours} hours as ${esc(s.first_name)}'s verified hours (the Student Portal estimator uses them)</label>` : ""}
      <div class="rf-calc">
        <div><span>Confirmed payments</span><b>${money2(x.paid)}</b></div>
        ${x.prior ? `<div><span>Earlier refunds</span><b>−${money2(x.prior)}</b></div>` : ""}
        ${f.kind === "withdrawal" ? `<div><span>Training <small>${x.hours} hrs × ${money2(x.rate)}</small></span><b class="red">−${money2(x.training)}</b></div>
          <div><span>Registration fee <small>${f.after ? "After Day 1" : "On or before Day 1: not deducted"}</small></span><b class="${x.registration ? "red" : ""}">${x.registration ? "−" : ""}${money2(x.registration)}</b></div>
          <div><span>Book &amp; uniform <small>${esc(lab(RF_SUP, f.sup))}</small></span><b class="${x.supplies ? "red" : ""}">${x.supplies ? "−" : ""}${money2(x.supplies)}</b></div>
          <div><span>Total deductions</span><b>${money2(x.deductions)}</b></div>` : ""}
        <div class="rf-total ${x.calculated < 0 ? "owe" : ""}"><span>${x.calculated < 0 ? "Estimated balance owed" : x.calculated > 0 ? "Calculated refund" : "No refund or balance due"}${x.complete ? " <small>Completed the program (160+ hours)</small>" : ""}</span><b>${money2(Math.abs(x.calculated))}</b></div>
      </div>
      ${editable ? `<div class="fg">${pol.custom !== false || f.kind !== "withdrawal" ? `<div class="f"><label for="rf-appr">Approved settlement <small>(negative = balance owed)</small></label><input id="rf-appr" type="number" step="0.01" value="${esc(appr)}"></div>
        ${field("rf-reason", "Reason for the difference" + (Math.abs(appr - x.calculated) > 0.004 ? " (required)" : ""), f.reason, "text", "w")}` : ""}
        ${field("rf-note", "Internal notes", f.note, "text", "w")}</div>
        ${Math.abs(appr - x.calculated) > 0.004 ? `<p class="small-note">Adjustment ${money2(appr - x.calculated)}: original ${money2(x.calculated)}, approved ${money2(appr)}.</p>` : ""}
        <div class="actions"><button class="primary" type="button" id="rf-submit">Submit for approval</button><button class="ghost" type="button" id="rf-draft">Save draft</button>
          ${r ? `<button class="lnk red" type="button" id="rf-cancel">Cancel refund</button>` : ""}${r && approver ? `<button class="ghost" type="button" id="rf-reject">Reject</button>` : ""}<span class="err" id="rf-err" hidden></span></div>
        ${r && r.status === "pending_approval" && approver ? `<div class="rf-approve"><p><b>Approve ${money2(rfAmount(r))}${rfAmount(r) < 0 ? " balance owed" : ""}</b> as submitted by ${esc(r.created_by)}${r.adjustment_reason ? ` (adjusted: ${esc(r.adjustment_reason)})` : ""}.</p><button class="primary" type="button" id="rf-approve">Approve</button></div>` : ""}
        ${r && r.status === "pending_approval" && !approver ? `<p class="small-note">Waiting for someone who can approve refunds.</p>` : ""}`
      : rfSummary(r, x)}
      ${r && r.status === "approved" && approver ? rfPayout(r) : ""}
      ${r && r.status === "approved" && !approver ? `<p class="small-note">Approved by ${esc(r.approved_by || "")}. Someone who can approve refunds sends the money.</p>` : ""}
      ${r && r.status === "balance_due" && approver ? `<div class="actions"><button class="primary" type="button" id="rf-settled">Mark settled</button><span class="small-note">Once the student has paid the balance or it was otherwise resolved. Use Create Invoice on their Billing tab for a settlement invoice.</span></div>` : ""}
      ${docs.length ? `<h3>Documents</h3>${docsTable(docs, { kind: true, student: false })}` : ""}`}
      </div></div>`;
    wire(r);
  };
  const read = () => {
    if ($("rf-kind")) f.kind = $("rf-kind").value;
    if ($("rf-hours")) f.hours = Math.max(0, num($("rf-hours").value));
    if ($("rf-wd")) { const before = f.wd; f.wd = $("rf-wd").value || ISO_TODAY; if (before !== f.wd && c.start_date) f.after = f.wd > c.start_date; else if ($("rf-after")) f.after = $("rf-after").value === "1"; }
    if ($("rf-sup")) f.sup = $("rf-sup").value;
    if ($("rf-pay")) f.pay = $("rf-pay").value;
    if ($("rf-amt")) f.amt = r2(num($("rf-amt").value));
    if ($("rf-appr")) f.approved = $("rf-appr").value === "" ? null : r2(num($("rf-appr").value));
    if ($("rf-reason")) f.reason = $("rf-reason").value.trim();
    if ($("rf-note")) f.note = $("rf-note").value.trim();
  };
  const wire = r => {
    wireDocActs($("layer"));
    if ($("rf-stu")) $("rf-stu").onchange = () => { const v = $("rf-stu").value.trim().toLowerCase(), y = S.students.find(z => (z.last_name + ", " + z.first_name + (z.student_code ? " · " + z.student_code : "")).toLowerCase() === v); if (y) { closeDrawer(); openRefund(null, y); } };
    $("layer").querySelectorAll("#rf-kind, #rf-hours, #rf-wd, #rf-after, #rf-sup, #rf-pay, #rf-amt, #rf-appr").forEach(i => i.onchange = () => {
      const kindWas = f.kind, apprWas = f.approved, calcWas = calc() && calc().calculated; read();
      if (i.id === "rf-pay" && f.kind === "full") { const p = S.payments.find(y => String(y.id) === f.pay); if (p) f.amt = leftOn(p); }
      if (i.id !== "rf-appr" && (apprWas == null || Math.abs(apprWas - calcWas) < 0.005)) f.approved = null;   // follow the calculation until someone overrides it
      if (kindWas !== f.kind) { f.approved = null; f.amt = 0; } draw(); });
    const err = m => { const e = $("rf-err"); if (e) { e.hidden = false; e.textContent = m; } else toast(m); };
    const save = async status => {
      read(); const x = calc(), appr = f.approved != null ? f.approved : x.calculated;
      if (f.kind !== "withdrawal") {
        const p = S.payments.find(y => String(y.id) === f.pay);
        if (!p) return err("Choose the original transaction.");
        if (!(f.amt > 0)) return err("Enter the refund amount.");
        if (f.amt > leftOn(p) + 0.005) return err(`That payment only has ${money2(leftOn(p))} left to refund.`);
        if (!(appr > 0)) return err("An ordinary refund must be more than $0.");
        if (["custom", "duplicate", "overpayment", "partial"].includes(f.kind) && !f.reason && !f.note) return err("Add a reason in the notes (for example: charged twice on Nov 3).");
      }
      if (appr > 0 && appr > r2(x.paid - x.prior) + 0.005) return err(`A refund can't be more than ${money2(x.paid - x.prior)} (confirmed payments less earlier refunds).`);
      if (Math.abs(appr - x.calculated) > 0.004 && !f.reason) return err("Add the reason the approved settlement differs from the calculated amount.");
      if (f.kind === "withdrawal" && f.hours > pol.hours * 2) return err("Check the hours.");
      const t = payTotals(s), row = { student_id: s.id, kind: f.kind, status, withdrawal_date: f.kind === "withdrawal" ? f.wd : null, after_day1: f.kind === "withdrawal" ? f.after : null,
        hours: f.kind === "withdrawal" ? f.hours : null, rate: f.kind === "withdrawal" ? pol.rate : null, supplies: f.kind === "withdrawal" ? f.sup : null, paid_total: t.paid, prior_refunds: t.prior,
        training_deduction: x.training || 0, registration_deduction: x.registration || 0, supplies_deduction: x.supplies || 0, calculated: x.calculated, approved_amount: appr,
        adjustment_reason: f.reason || null, payment_id: f.kind === "withdrawal" ? null : +f.pay, policy: pol, note: f.note || null };
      for (const b of ["rf-submit", "rf-draft"]) if ($(b)) $(b).disabled = true;
      try {
        const q = r ? sb.from("refunds").update(row).eq("id", r.id) : sb.from("refunds").insert(row);
        const { data, error } = await q.select().single(); if (error) throw error;
        upsertLocal(S.refunds, data);
        if (f.kind === "withdrawal" && $("rf-savehours") && $("rf-savehours").checked) await updateStudent(s.id, { verified_hours: f.hours });
        toast(status === "draft" ? "Refund saved as a draft." : `Refund submitted for approval: ${rfMoney(data)}.`);
        closeDrawer(); openRefund(data.id); refreshBillTab(); if (S.page === "billing") renderBilling();
      } catch (e) { err(errText(e)); for (const b of ["rf-submit", "rf-draft"]) if ($(b)) $(b).disabled = false; }
    };
    if ($("rf-submit")) $("rf-submit").onclick = () => save("pending_approval");
    if ($("rf-draft")) $("rf-draft").onclick = () => save(r && r.status === "pending_review" ? "pending_review" : "draft");
    const setSt = async (patch, msg) => { const { data, error } = await sb.from("refunds").update(patch).eq("id", r.id).select().single(); if (error) throw error; upsertLocal(S.refunds, data); if (msg) toast(msg); return data; };
    const act = (btn, fn) => { if (!$(btn)) return; $(btn).onclick = async () => { $(btn).disabled = true; try { await fn(); } catch (e) { toast(errText(e)); } closeDrawer(); openRefund(r.id); refreshBillTab(); render(); }; };
    act("rf-cancel", async () => { const why = await askText({ title: "Cancel this refund?", ok: "Cancel refund", cancel: "Keep it", danger: true }); if (!why) return; await setSt({ status: "cancelled", rejected_reason: why.trim() }, "Refund cancelled."); });
    act("rf-reject", async () => { const why = await askText({ title: "Reject this refund?", text: "The student isn't told automatically.", ok: "Reject refund", danger: true }); if (!why) return; await setSt({ status: "rejected", rejected_reason: why.trim() }, "Refund rejected."); });
    act("rf-approve", async () => {
      const amt = rfAmount(r);
      if (amt > 0) { await setSt({ status: "approved" }, `Approved ${money2(amt)}. Send it below.`); return; }
      if (!(await askConfirm({ title: amt < 0 ? "Approve settlement balance" : "Approve withdrawal", text: amt < 0 ? `Approve a settlement balance of ${money2(-amt)} owed by ${s.first_name}? It's added to their account for review and invoicing; nothing is charged automatically.` : `Approve this withdrawal with no refund and no balance due?`, ok: "Approve" }))) return;
      const d = await setSt({ status: amt < 0 ? "balance_due" : "settled" });
      await finalizeRefund(d, s, null);
    });
    act("rf-settled", async () => { await setSt({ status: "settled" }, "Settlement marked settled."); });
    act("rf-go", async () => {
      const method = $("rf-method").value, ref = $("rf-ref").value.trim(), date = $("rf-date").value || ISO_TODAY, amt = rfAmount(r), before = moneyOf(s);
      const orig = S.payments.find(p => p.id === r.payment_id) || S.payments.find(p => String(p.id) === ($("rf-orig") && $("rf-orig").value));
      if (method !== "stripe" && !ref) throw new Error(method === "check" ? "Enter the check number." : "Enter the transaction reference or receipt number.");
      if (!(await askConfirm({ title: `Send ${money2(amt)}?`, text: `Send ${money2(amt)} to ${s.first_name} ${s.last_name} by ${method === "stripe" ? "card refund through Stripe" : methodName(method)}? This can't be undone here.`, ok: "Send refund", danger: true }))) return;
      let d;
      if (method === "stripe") {
        const out = await billCall("refund-stripe", { refund_id: r.id, payment_id: orig && orig.id });
        upsertLocal(S.payAll, out.payment); syncPays(); upsertLocal(S.refunds, out.refund); d = out.refund;
      } else {
        if (!canFlag("verify_payments")) throw new Error("Recording a manual refund also needs \"Can verify payments\".");
        await setSt({ status: "processing", method });
        const [pay] = await addPayments([{ student_id: s.id, stage: orig ? orig.stage : "final", amount: -amt, method, paid_on: date, reference: ref, description: "Refund", note: `Refund #${r.id}${orig ? " of payment " + (cardPi(orig) || "#pay" + orig.id) : ""}`, source: "manual", status: "confirmed" }]);
        d = await setSt({ status: "refunded", method, reference: ref, refund_payment_id: pay.id });
      }
      await finalizeRefund(d, s, before, $("rf-withdraw") && $("rf-withdraw").checked);
      toast(`Refund of ${money2(amt)} recorded. The original receipts stay as they were.`);
    });
  };
  draw();
}
function rfSummary(r, x) {
  return `<div class="rf-sum">${[["Withdrawal date", r.withdrawal_date ? fmtDate(r.withdrawal_date) : ""], ["Hours completed", r.hours != null ? `${num(r.hours)} × ${money2(r.rate)}` : ""], ["Book & uniform", r.supplies ? lab(RF_SUP, r.supplies) : ""],
    ["Calculated", money2(r.calculated)], ["Approved", r.approved_amount != null ? money2(r.approved_amount) : ""], ["Adjustment reason", r.adjustment_reason || ""], ["Approved by", r.approved_by ? `${r.approved_by} · ${fmtDate(String(r.approved_at).slice(0, 10))}` : ""],
    ["Paid out", r.method ? `${methodName(r.method) || (r.method === "stripe" ? "Card refund (Stripe)" : r.method)}${r.reference ? " · " + r.reference : ""}${r.processed_at ? " · " + fmtDate(String(r.processed_at).slice(0, 10)) : ""}` : ""],
    ["Reason", r.rejected_reason || ""], ["Notes", r.note || ""]].filter(([, v]) => v).map(([k, v]) => `<div><span>${esc(k)}</span><b>${esc(v)}</b></div>`).join("")}</div>`;
}
function rfPayout(r) {
  const s = S.students.find(x => x.id === r.student_id), orig = S.payments.find(p => p.id === r.payment_id);
  // One card charge can be split over several payment lines (registration, installments): list each charge once, with its full amount.
  const charges = [];
  for (const p of S.payments.filter(p => p.student_id === r.student_id && num(p.amount) > 0 && cardPi(p))) {
    const c = charges.find(x => x.pi === cardPi(p)); if (c) c.total = r2(c.total + num(p.amount)); else charges.push({ pi: cardPi(p), id: p.id, p, total: num(p.amount) });
  }
  const canCard = !!(orig ? cardPi(orig) : charges.length);
  return `<div class="rf-approve"><h3>Send the refund: ${money2(rfAmount(r))}</h3><div class="fg">
    ${sel("rf-method", "How", canCard ? "stripe" : "zelle", (canCard ? [["stripe", "Back to the original card (Stripe)"]] : []).concat([["zelle", "Zelle (sent by the school)"], ["check", "Check"], ["cash", "Cash"]]))}
    ${!orig && charges.length ? sel("rf-orig", "Card payment to refund", charges[0].id, charges.map(c => [c.id, `${fmtDate(payDay(c.p))} · ${money2(c.total)}`])) : ""}
    ${field("rf-ref", "Reference / check number (manual)", "", "text")}${field("rf-date", "Date sent", ISO_TODAY, "date")}</div>
    ${r.kind === "withdrawal" && s && !s.withdrawn ? `<label class="chk"><input type="checkbox" id="rf-withdraw" checked> Mark ${esc(s.first_name)} as withdrawn</label>` : ""}
    <p class="small-note">Card refunds go back through Stripe to the card that paid. Zelle, check and cash refunds are recorded here after you send them. The refund can't be more than what's left of the payments.</p>
    <div class="actions"><button class="primary" type="button" id="rf-go">Send refund</button></div></div>`;
}
// After a refund is paid out, or a zero / negative settlement is approved: one settlement line so refunded tuition never becomes a
// new balance (and an approved negative settlement shows as the balance owed), then the Refund Statement or Credit Memo.
async function finalizeRefund(r, s, before, withdraw) {
  const amt = rfAmount(r), m = moneyOf(s), signedAfter = r2(m.due - m.paid);
  const target = r.kind === "withdrawal" ? Math.max(0, -amt) : Math.max(0, before ? r2(before.due - before.paid) : 0);
  for (const a of S.adjust.filter(y => y.status === "active" && y.student_id === s.id && y.ref === `refund:${r.id}`)) await voidAdjust(a, "Recalculated");
  const adj = r2(signedAfter - target);
  if (Math.abs(adj) > 0.004) await addAdjust({ student_id: s.id, kind: adj > 0 ? "credit" : "charge", amount: Math.abs(adj), ref: `refund:${r.id}`,
    label: r.kind === "withdrawal" ? (adj > 0 ? "Withdrawal settlement: remaining tuition released" : "Withdrawal settlement balance") : "Refund settlement", note: `Refund #${r.id}` });
  if (withdraw && !s.withdrawn) await updateStudent(s.id, { withdrawn: true });
  const orig = S.payAll.find(p => p.id === r.payment_id);
  const data = { refund: { kind_label: lab(RF_KINDS, r.kind), withdrawal_date: r.withdrawal_date, paid: num(r.paid_total), prior: num(r.prior_refunds), hours: num(r.hours), rate: num(r.rate),
    training: num(r.training_deduction), registration: num(r.registration_deduction), supplies: num(r.supplies_deduction), supplies_label: r.supplies ? lab(RF_SUP, r.supplies) : "", after_day1: !!r.after_day1,
    calculated: num(r.calculated), approved: amt, reason: r.adjustment_reason || "", original: orig ? `${fmtDate(payDay(orig))} · ${money2(orig.amount)} · ${methodName(orig.method)}${orig.reference ? " · " + orig.reference : ""}` : "",
    method: r.method ? (r.method === "stripe" ? "Card refund through Stripe" : methodName(r.method)) : "", date: r.processed_at ? String(r.processed_at).slice(0, 10) : amt <= 0 ? ISO_TODAY : null, reference: r.reference || "",
    approver: r.approved_by || meName(), status_label: (RF_ST[r.status] || [0, r.status])[1] } };
  try { const d = await issueDoc(r.kind === "withdrawal" ? "refund" : "credit_memo", s, { amount: Math.abs(amt), refund_id: r.id, data }); toast(`${DOC_KINDS[d.kind]} ${d.number} issued.`); }
  catch (e) { toast("The refund is saved, but the document couldn't be issued: " + errText(e)); }
}

/* ---------------- Office terminal, Unmatched Transactions, reminders (Billing part 6) ---------------- */
S.unmatched = S.unmatched || [];
function termCfg() { return { provider: "stripe", reader_id: "", location: "", auto_import: true, ...(billCfg().terminal || {}) }; }
function termReady() { const t = termCfg(); return (billCfg().methods || {}).terminal !== false && t.provider === "stripe" && !!t.reader_id; }
// Charge on the office terminal: the amount goes to the reader, the student taps or inserts the card, and the payment is
// recorded automatically (with its Official Receipt) when Stripe confirms it.
function openTerminal(s0) {
  let s = s0 || null, pi = null, timer = null;
  const stop = () => { if (timer) clearInterval(timer); timer = null; };
  const draw = (state, msg) => {
    const a = s ? acctOf(s) : null, next = a && a.next;
    $("layer").innerHTML = `<div class="scrim" data-close="1"></div>
    <div class="drawer" role="dialog" aria-modal="true" aria-labelledby="dh-title">
      <div class="dh"><div><h2 id="dh-title">Charge on office terminal</h2><p>The student pays on the card reader. Card details never touch the tracker.</p></div><button class="x" type="button" data-close="1" aria-label="Close">×</button></div>
      <div class="db">
      ${!termReady() ? `<p class="warn-note">The terminal isn't set up yet. Add the reader under Billing &amp; Payments → Settings → Office terminal. Until then, take the payment on the device and use <b>Record Payment → Office terminal</b>.</p>` : ""}
      ${state === "form" ? `
        ${s ? `<p class="rp-who"><b>${esc(s.first_name + " " + s.last_name)}</b> · Balance ${money2(a.balance)}</p>` : `<div class="f w"><label for="tm-stu">Student</label><input id="tm-stu" list="tm-list" placeholder="Start typing a name or Student ID" autocomplete="off"><datalist id="tm-list">${S.students.filter(x => !x.withdrawn && !x.dropped).slice().sort((p, q) => p.last_name.localeCompare(q.last_name)).map(x => `<option value="${esc(x.last_name + ", " + x.first_name + (x.student_code ? " · " + x.student_code : ""))}">`).join("")}</datalist></div>`}
        ${s ? `<div class="fg">${sel("tm-what", "For", next ? next.k : "custom", (a.sch.filter(x => x.open > 0).map(x => [x.k, `${x.label} (${money2(x.open)})`])).concat([["full", `Full balance (${money2(a.balance)})`], ["custom", "Other amount"]]))}
          ${field("tm-amt", "Amount", next ? next.open : a.balance || "", "number")}${field("tm-desc", "Description", next ? next.label : "Payment toward balance", "text", "w")}</div>
          <p class="small-note">Reader: <b>${esc(termCfg().reader_id || "not set")}</b>${termCfg().location ? " · " + esc(termCfg().location) : ""}</p>
          <div class="actions"><button class="primary" type="button" id="tm-send"${termReady() ? "" : " disabled"}>Send to terminal</button><span class="err" id="tm-err" hidden></span></div>` : ""}`
      : `<div class="tm-state ${state}"><b>${state === "waiting" ? "Waiting for the card…" : state === "paid" ? "Paid" : "Not completed"}</b><p>${esc(msg || "")}</p></div>
        <div class="actions">${state === "waiting" ? `<button class="ghost" type="button" id="tm-cancel">Cancel on the terminal</button>${termCfg().reader_id.startsWith("tmr_") ? `<button class="ghost" type="button" id="tm-sim">Simulate a tap (Sandbox)</button>` : ""}` : `<button class="primary" type="button" data-close="1">Done</button>${state !== "paid" ? `<button class="ghost" type="button" id="tm-again">Try again</button>` : ""}`}</div>`}
      </div></div>`;
    $("layer").querySelectorAll("[data-close]").forEach(b => b.addEventListener("click", stop));
    if ($("tm-stu")) $("tm-stu").onchange = () => { const v = $("tm-stu").value.trim().toLowerCase(), y = S.students.find(z => (z.last_name + ", " + z.first_name + (z.student_code ? " · " + z.student_code : "")).toLowerCase() === v); if (y) { s = y; draw("form"); } };
    if ($("tm-what")) $("tm-what").onchange = () => { const k = $("tm-what").value, x = a.sch.find(y => y.k === k); if (x) { $("tm-amt").value = x.open; $("tm-desc").value = x.label; } else if (k === "full") { $("tm-amt").value = a.balance; $("tm-desc").value = "Full balance"; } };
    if ($("tm-send")) $("tm-send").onclick = async () => {
      const amt = r2(num($("tm-amt").value)), err = $("tm-err"), k = $("tm-what").value;
      if (!(amt > 0)) { err.hidden = false; err.textContent = "Enter the amount."; return; }
      if (amt > a.balance + 0.005) { err.hidden = false; err.textContent = `That's more than ${s.first_name}'s balance of ${money2(a.balance)}.`; return; }
      $("tm-send").disabled = true; $("tm-send").textContent = "Sending…";
      try {
        const out = await billCall("terminal-charge", { student_id: s.id, amount: amt, description: $("tm-desc").value.trim(), stages: a.sch.some(x => x.k === k) ? [k] : [] });
        pi = out.pi; draw("waiting", `${money2(amt)} is on the reader for ${s.first_name}. Ask them to tap, insert or swipe their card.`);
        timer = setInterval(async () => {
          try { const st = await billCall("terminal-status?pi=" + pi);
            if (st.status === "succeeded") { stop(); draw("paid", `${money2(amt)} received from ${s.first_name}. It's recorded with an Official Receipt as soon as Stripe confirms it (usually a few seconds).`); }
            else if (st.status === "canceled") { stop(); draw("failed", "The payment was cancelled."); }
            else if (st.error) { stop(); draw("failed", st.error); }
          } catch (e) { /* keep waiting */ }
        }, 2500);
      } catch (e) { $("tm-send").disabled = false; $("tm-send").textContent = "Send to terminal"; err.hidden = false; err.textContent = errText(e); }
    };
    if ($("tm-cancel")) $("tm-cancel").onclick = async () => { stop(); try { await billCall("terminal-cancel", { pi }); } catch (e) {} draw("failed", "Cancelled on the terminal. Nothing was charged."); };
    if ($("tm-sim")) $("tm-sim").onclick = async () => { try { await billCall("terminal-simulate", {}); toast("Simulated a test card tap."); } catch (e) { toast(errText(e)); } };
    if ($("tm-again")) $("tm-again").onclick = () => draw("form");
  };
  draw("form");
}

// Payments → Unmatched Transactions: card payments with no student attached. Staff who can verify payments assign them.
function unmatchedView() {
  if (S.unmatchedMissing) return `<div class="empty bill-empty"><h3>Run the part 6 SQL</h3><p>Unmatched Transactions need the database change for Billing part 6.</p></div>`;
  const q = BILL.q.trim().toLowerCase(), verify = canFlag("verify_payments") && can("payments", 2), edit = can("payments", 2);
  const list = S.unmatched.filter(u => !q || [u.external_id, u.description, u.card, String(u.amount)].filter(Boolean).join(" ").toLowerCase().includes(q))
    .sort((a, b) => (a.status === "open" ? 0 : 1) - (b.status === "open" ? 0 : 1) || String(b.paid_at || b.created_at).localeCompare(String(a.paid_at || a.created_at)));
  return `<div class="bn-head" style="padding:12px 4px 0"><h3 style="margin:0">Transactions without a student</h3><span class="bill-btns">${edit ? `<button class="ghost" type="button" id="um-import">Check Stripe for new payments</button><button class="ghost" type="button" id="um-add">${icon("plus")} Add transaction</button>` : ""}</span></div>
    <div id="um-form"></div>
    ${list.length ? `<table class="ledger-table bill-table"><thead><tr><th>Transaction</th><th>Date</th><th class="num">Amount</th><th>Details</th><th>Status</th><th></th></tr></thead><tbody>
      ${list.map(u => { const s = u.student_id && S.students.find(x => x.id === u.student_id), sug = u.suggested_student_id && S.students.find(x => x.id === u.suggested_student_id);
        return `<tr><td><b>${esc(u.external_id)}</b><small>${esc(u.provider === "stripe" ? (u.raw && u.raw.terminal ? "Stripe Terminal" : "Stripe") : u.provider)}</small></td><td>${esc(fmtDate(String(u.paid_at || u.created_at).slice(0, 10)))}</td><td class="num">${money2(u.amount)}</td>
          <td>${esc(u.description || "")}${sug && u.status === "open" ? `<small>Looks like ${esc(sug.first_name + " " + sug.last_name)}</small>` : ""}${u.note ? `<small>${esc(u.note)}</small>` : ""}</td>
          <td>${u.status === "assigned" ? `<span class="pill ok">Assigned</span>${s ? `<small>${esc(s.last_name + ", " + s.first_name)}</small>` : ""}` : u.status === "ignored" ? `<span class="pill off">Ignored</span>` : `<span class="pill due">Needs a student</span>`}</td>
          <td class="bill-acts">${u.status === "open" && verify ? `<button class="primary sm" type="button" data-umassign="${u.id}">Assign</button><button class="lnk" type="button" data-umignore="${u.id}">Ignore</button>` : ""}</td></tr>`; }).join("")}</tbody></table>`
      : `<div class="empty bill-empty"><h3>No unmatched transactions</h3><p>Card payments taken directly on the terminal or in Stripe without a student land here to be assigned. Each one is imported only once.</p></div>`}
    ${!verify && list.some(u => u.status === "open") ? `<p class="small-note">Someone who can verify payments assigns these.</p>` : ""}`;
}
function wireUnmatched(w) {
  if ($("um-import")) $("um-import").onclick = async () => { const b = $("um-import"); b.disabled = true; b.textContent = "Checking…"; try { const r = await billCall("unmatched-import", {}); toast(r.added ? `${r.added} new payment${r.added === 1 ? "" : "s"} added to Unmatched Transactions.` : `Checked ${r.checked} recent card payments: nothing new.`); await loadBenefits(); } catch (e) { toast(errText(e)); b.disabled = false; b.textContent = "Check Stripe for new payments"; } };
  if ($("um-add")) $("um-add").onclick = () => {
    $("um-form").innerHTML = `<div class="rp-form inline"><div class="fg">${sel("um-prov", "Provider", termCfg().provider === "stripe" ? "other" : termCfg().provider, [["square", "Square"], ["clover", "Clover"], ["stripe", "Stripe"], ["other", "Other"]])}${field("um-id", "Transaction ID", "", "text")}${field("um-amt", "Amount", "", "number")}${field("um-date", "Date", ISO_TODAY, "date")}${field("um-desc", "Description / card", "", "text", "w")}</div>
      <div class="actions"><button class="primary" type="button" id="um-save">Add</button><button class="ghost" type="button" id="um-x">Cancel</button></div></div>`;
    $("um-x").onclick = () => renderBilling();
    $("um-save").onclick = async () => {
      const row = { provider: $("um-prov").value, external_id: $("um-id").value.trim(), amount: r2(num($("um-amt").value)), paid_at: ($("um-date").value || ISO_TODAY) + "T12:00:00Z", description: $("um-desc").value.trim() || null };
      if (!row.external_id || !(row.amount > 0)) { toast("Enter the transaction ID and amount."); return; }
      const { data, error } = await sb.from("unmatched_transactions").insert(row).select().single();
      if (error) { toast(/duplicate/i.test(error.message) ? "That transaction is already here." : errText(error)); return; }
      upsertLocal(S.unmatched, data); renderBilling(); toast("Transaction added. Assign it to a student when you know who paid.");
    };
  };
  w.querySelectorAll("[data-umignore]").forEach(b => b.onclick = async () => { const u = S.unmatched.find(x => x.id === +b.dataset.umignore), why = await askText({ title: "Ignore this transaction?", placeholder: "For example: not a student payment", ok: "Ignore" }); if (!why) return;
    const { data, error } = await sb.from("unmatched_transactions").update({ status: "ignored", note: why.trim(), assigned_by: S.me.email, assigned_at: new Date().toISOString() }).eq("id", u.id).select().single(); if (error) { toast(errText(error)); return; } upsertLocal(S.unmatched, data); renderBilling(); });
  w.querySelectorAll("[data-umassign]").forEach(b => b.onclick = () => assignUnmatched(S.unmatched.find(x => x.id === +b.dataset.umassign)));
}
function assignUnmatched(u) {
  let s = u.suggested_student_id ? S.students.find(x => x.id === u.suggested_student_id) : null;
  const draw = () => {
    const sch = s ? schedOf(s).filter(x => x.open > 0) : [];
    $("layer").innerHTML = `<div class="scrim" data-close="1"></div><div class="drawer" role="dialog" aria-modal="true" aria-labelledby="dh-title">
      <div class="dh"><div><h2 id="dh-title">Assign ${money2(u.amount)}</h2><p>${esc(u.external_id)} · ${esc(fmtDate(String(u.paid_at || u.created_at).slice(0, 10)))}${u.description ? " · " + esc(u.description) : ""}</p></div><button class="x" type="button" data-close="1" aria-label="Close">×</button></div>
      <div class="db"><div class="f w"><label for="ua-stu">Student</label><input id="ua-stu" list="ua-list" value="${s ? esc(s.last_name + ", " + s.first_name + (s.student_code ? " · " + s.student_code : "")) : ""}" placeholder="Search student name or ID" autocomplete="off"><datalist id="ua-list">${S.students.slice().sort((p, q) => p.last_name.localeCompare(q.last_name)).map(x => `<option value="${esc(x.last_name + ", " + x.first_name + (x.student_code ? " · " + x.student_code : ""))}">`).join("")}</datalist></div>
      ${s ? `<p class="rp-who">Balance ${money2(acctOf(s).balance)}</p><div class="fg">${sel("ua-stage", "Installment", (sch[0] || { k: "final" }).k, (sch.length ? sch : schedOf(s)).map(x => [x.k, `${x.label} (${money2(x.open)} open)`]))}${field("ua-desc", "Payment description", (sch[0] || {}).label || "Payment", "text", "w")}</div>
        <p class="small-note">The payment is recorded as confirmed on the transaction's date, with an Official Receipt. The same transaction can't be recorded twice.</p>
        <div class="actions"><button class="primary" type="button" id="ua-save">Assign &amp; Reconcile Payment</button><span class="err" id="ua-err" hidden></span></div>` : ""}</div></div>`;
    $("ua-stu").onchange = () => { const v = $("ua-stu").value.trim().toLowerCase(), y = S.students.find(z => (z.last_name + ", " + z.first_name + (z.student_code ? " · " + z.student_code : "")).toLowerCase() === v); if (y) { s = y; draw(); } };
    if ($("ua-save")) $("ua-save").onclick = async () => {
      const b = $("ua-save"), err = $("ua-err"); b.disabled = true;
      try {
        const terminal = u.provider !== "stripe" || (u.raw && u.raw.terminal);
        const [pay] = await addPayments([{ student_id: s.id, stage: $("ua-stage").value, amount: num(u.amount), method: terminal ? "terminal" : "stripe", paid_on: String(u.paid_at || u.created_at).slice(0, 10),
          reference: u.external_id, description: $("ua-desc").value.trim() || null, note: `Reconciled from Unmatched Transactions (${u.provider})`, source: "manual", status: "confirmed", ...(u.provider === "stripe" ? { stripe_event_id: u.external_id } : {}) }]);
        const { data, error } = await sb.from("unmatched_transactions").update({ status: "assigned", student_id: s.id, payment_id: pay.id, assigned_by: S.me.email, assigned_at: new Date().toISOString() }).eq("id", u.id).select().single();
        if (error) throw error; upsertLocal(S.unmatched, data);
        if (pay.status === "confirmed") issueReceipt(pay, true).then(r => r && toast(`Official Receipt ${r.number} issued.`));
        closeDrawer(); renderBilling(); toast(`${money2(u.amount)} assigned to ${s.first_name} ${s.last_name}.`);
      } catch (e) { b.disabled = false; err.hidden = false; err.textContent = /duplicate/i.test(String(e.message || e)) ? "This transaction is already recorded in the ledger." : errText(e); }
    };
  };
  draw();
}

// Settings → Office terminal and Permissions & Notifications.
function terminalSettings(dis) {
  const t = termCfg();
  return `<h3>Office terminal <small id="tm-status">${t.reader_id ? "Not checked yet" : "Not set up"}</small></h3>
    <div class="fg">${sel("bs-tprov", "Terminal provider", t.provider, [["stripe", "Stripe Terminal"], ["square", "Square"], ["clover", "Clover"], ["other", "Other"]])}${field("bs-treader", "Reader ID (Stripe: tmr_…)", t.reader_id || "", "text")}${field("bs-tloc", "Location", t.location || "", "text")}</div>
    <div class="checks"><label class="chk"><input type="checkbox" id="bs-timport"${t.auto_import !== false ? " checked" : ""}${dis}>Put terminal payments without a student in Unmatched Transactions (staff only)</label></div>
    ${dis ? "" : `<div class="actions"><button class="ghost" type="button" id="bs-ttest">Test connection</button></div>`}
    <p class="small-note">Stripe Terminal readers (for example the WisePOS E or S700) take payments sent from the tracker. Other providers: take the payment on the device and record it with Record Payment → Office terminal, or add it under Unmatched Transactions. Merchant surcharges stay off until they're legally and processor compliant; debit and prepaid cards are never surcharged.</p>`;
}
function remindersSettings(dis) {
  const R = { enabled: false, offsets: [-7, -3, 0, 3], email: true, sms: false, ...(billCfg().reminders || {}) };
  const offs = [[-7, "7 days before"], [-3, "3 days before"], [0, "On the due date"], [3, "3 days after"], [7, "7 days after"]];
  return `<section class="ov-sec bill-set"><h2>Permissions &amp; Notifications</h2>
    <h3>Payment reminders <small>Sent at 8:00 AM Pacific. Never for paid, verifying, withdrawn or dropped accounts, and never twice for the same installment and timing.</small></h3>
    <div class="checks"><label class="chk"><input type="checkbox" id="rm-on"${R.enabled ? " checked" : ""}${dis}><b>Send automatic payment reminders</b></label></div>
    <div class="checks">${offs.map(([o, l]) => `<label class="chk"><input type="checkbox" class="rm-off" value="${o}"${R.offsets.map(Number).includes(o) ? " checked" : ""}${dis}>${l}</label>`).join("")}</div>
    <div class="checks"><label class="chk"><input type="checkbox" id="rm-email"${R.email !== false ? " checked" : ""}${dis}>Email (from the connected Gmail account)</label><label class="chk"><input type="checkbox" id="rm-sms"${R.sms ? " checked" : ""}${dis}>Text message (Quo)</label></div>
    <div class="actions"><button class="ghost" type="button" id="rm-preview">Who gets a reminder today?</button>${isAdmin() ? `<button class="ghost" type="button" id="rm-send">Send today's reminders now</button>` : ""}</div>
    <div id="rm-out"></div>
    <h3>Who can do what</h3><div id="rm-perms"><p class="small-note">Loading…</p></div>
    <p class="small-note">Change these under <b>Staff &amp; permissions</b>. Staff with "edit" payment access view billing, request and record payments; "Can verify payments" also confirms and reconciles; "Can approve and send refunds" handles refunds; admins also adjust pricing and billing settings.</p></section>`;
}
function wirePart6Settings() {
  if ($("bs-ttest")) $("bs-ttest").onclick = async () => { const el = $("tm-status"); el.textContent = "Checking…"; el.className = "";
    try { const r = await billCall("terminal-test", {}); el.textContent = `${r.status === "online" ? "Online" : r.status || "Unknown"} · ${r.label || r.device || ""}${r.simulated ? " (simulated reader)" : ""}`; el.className = r.status === "online" ? "ok-text" : "red"; }
    catch (e) { el.textContent = errText(e); el.className = "red"; } };
  const preview = async send => {
    const out = $("rm-out"); out.innerHTML = `<p class="small-note">${send ? "Sending…" : "Checking…"}</p>`;
    try {
      const r = await billCall("reminders-run", send ? { send: true } : {});
      if (send) { out.innerHTML = `<p class="small-note">${r.sent} sent${r.failed ? `, ${r.failed} failed` : ""} today. Already-sent reminders aren't repeated.</p>`; loadReminderLog(); return; }
      out.innerHTML = r.total ? `<table class="ledger-table"><thead><tr><th>Student</th><th>Installment</th><th class="num">Amount</th><th>Due</th><th>When</th><th>How</th></tr></thead><tbody>${r.preview.map(x => `<tr><td>${esc(x.name)}</td><td>${esc(x.label)}</td><td class="num">${money2(x.amount)}</td><td>${esc(fmtDate(x.due))}</td><td>${x.offset < 0 ? -x.offset + " days before" : x.offset === 0 ? "Due today" : x.offset + " days late"}</td><td>${esc(x.channels.join(", ") || "No email or phone")}</td></tr>`).join("")}</tbody></table>${r.total > r.preview.length ? `<p class="small-note">And ${r.total - r.preview.length} more.</p>` : ""}${r.enabled ? "" : `<p class="small-note">Automatic reminders are off, so these won't go out unless you turn them on (or send them now).</p>`}`
        : `<p class="small-note">Nobody is due a reminder today (${esc(fmtDate(r.date))}).</p>`;
    } catch (e) { out.innerHTML = `<p class="red">${esc(errText(e))}</p>`; }
  };
  if ($("rm-preview")) $("rm-preview").onclick = () => preview(false);
  if ($("rm-send")) $("rm-send").onclick = async () => { if (await askConfirm({ title: "Send reminders now?", text: "Send today's payment reminders now? Students who already got this reminder won't get it again.", ok: "Send reminders" })) preview(true); };
  loadReminderLog();
  sb.from("staff").select("email, full_name, role, active, permissions").eq("active", true).order("full_name").then(({ data }) => {
    const el = $("rm-perms"); if (!el) return; if (!data) { el.innerHTML = ""; return; }
    const yes = v => v ? "✓" : "–";
    el.innerHTML = `<table class="ledger-table"><thead><tr><th>Staff</th><th>Payments</th><th>Verify &amp; reconcile</th><th>Promotions &amp; pricing</th><th>Refunds</th><th>Billing settings</th></tr></thead><tbody>${data.map(m => { const p = permsOf(m); return `<tr><td>${esc(m.full_name || m.email)}${m.role === "admin" ? " <small>Admin</small>" : ""}</td><td>${["No access", "View", "Edit"][num(p.payments)] || "No access"}</td><td>${yes(p.verify_payments)}</td><td>${yes(p.manage_promotions)}</td><td>${yes(p.approve_refunds)}</td><td>${yes(m.role === "admin")}</td></tr>`; }).join("")}</tbody></table>`;
  });
}
async function loadReminderLog() {
  const box = $("rm-out"); if (!box || box.innerHTML) return;
  const { data, error } = await sb.from("billing_reminders").select("*").order("sent_at", { ascending: false }).limit(25);
  if (error || !data || !data.length || !$("rm-out") || $("rm-out").innerHTML) return;
  $("rm-out").innerHTML = `<p class="small-note">Recent reminders</p><table class="ledger-table"><thead><tr><th>Sent</th><th>Student</th><th>Installment</th><th>How</th><th>Status</th></tr></thead><tbody>${data.map(r => { const s = S.students.find(x => x.id === r.student_id); return `<tr><td>${esc(fmtDate(String(r.sent_at).slice(0, 10)))}</td><td>${s ? esc(s.last_name + ", " + s.first_name) : ""}</td><td>${esc(INST_NAMES[r.stage] || r.stage)} · ${r.offset_days < 0 ? -r.offset_days + " days before" : r.offset_days === 0 ? "due date" : r.offset_days + " days after"}</td><td>${esc(r.channel === "sms" ? "Text" : "Email")}</td><td>${r.status === "failed" ? `<span class="red">Failed</span><small>${esc(r.detail || "")}</small>` : "Sent"}</td></tr>`; }).join("")}</tbody></table>`;
}

/* Card fees (Payment Methods). Two separate settings, both in whole cents on the server (billing Edge Function, feeCents):
   the estimated Stripe cost (admins only, default 2.9% + $0.30 for U.S. online cards), and a student surcharge that is OFF
   by default and, when on, applies only to a credit card Stripe has verified, capped at 3% and at the Stripe cost. */
const CF_SAMPLE = 50;
function cardFeeCfg(cfg) {
  const f = (cfg || billCfg()).card_fees || {}, s = f.surcharge || {}, n = (v, d) => v === null || v === undefined || v === "" || !isFinite(+v) ? d : +v;
  return { rate: n(f.rate, 2.9), fixed: n(f.fixed, 0.30), on: s.on === true, srate: n(s.rate, 2.9), sfixed: n(s.fixed, 0), cards: s.cards === "all" ? "all" : "credit" };
}
const cfStripe = (amt, f) => (Math.round(Math.round(amt * 100) * f.rate / 100) + Math.round(f.fixed * 100)) / 100;
const cfSurcharge = (amt, f) => { if (!f.on) return 0; const c = Math.round(amt * 100); return Math.max(0, Math.min(Math.floor(c * Math.min(3, f.srate) / 100) + Math.round((f.sfixed || 0) * 100), Math.floor(c * 0.03), Math.round(cfStripe(amt, f) * 100))) / 100; };
function cardFeeSettings(cfg) {
  const f = cardFeeCfg(cfg);
  return `<h3>Card fees <small>What Stripe costs CAL ACE, and any merchant fee students pay. Cash App Pay, Zelle, cash and check never have a fee.</small></h3>
    <div class="fg"><div class="f"><label for="bs-cf-rate">Stripe rate (%)</label><input id="bs-cf-rate" type="number" step="0.01" min="0" max="100" value="${esc(f.rate)}"></div>
      <div class="f"><label for="bs-cf-fixed">Stripe fixed fee ($)</label><input id="bs-cf-fixed" type="number" step="0.01" min="0" max="100" value="${esc(f.fixed.toFixed(2))}"></div></div>
    <p class="cf-sum">Estimated Stripe cost on ${money2(CF_SAMPLE)}: <b id="bs-cf-est">${money2(cfStripe(CF_SAMPLE, f))}</b> <small>(admins only; students never see this)</small></p>
    <div class="checks"><label class="chk"><input type="checkbox" id="bs-cf-on"${f.on ? " checked" : ""}>Students pay a merchant fee on card payments</label></div>
    <div class="fg"><div class="f w"><label for="bs-cf-cards">Charge the fee on</label><select id="bs-cf-cards"><option value="credit"${f.cards === "credit" ? " selected" : ""}>Credit cards only (what card network rules allow)</option><option value="all"${f.cards === "all" ? " selected" : ""}>Credit and debit cards (including prepaid)</option></select></div></div>
    <div class="fg"><div class="f"><label for="bs-cf-srate">Surcharge rate (%) <small>3% at most</small></label><input id="bs-cf-srate" type="number" step="0.01" min="0" max="3" value="${esc(f.srate)}"></div>
      <div class="f"><label for="bs-cf-sfixed">Surcharge fixed fee ($) <small>for example 0.30</small></label><input id="bs-cf-sfixed" type="number" step="0.01" min="0" max="1" value="${esc(f.sfixed.toFixed(2))}"></div></div>
    <p class="cf-sum">Student surcharge on a ${money2(CF_SAMPLE)} credit card payment: <b id="bs-cf-sest">${money2(cfSurcharge(CF_SAMPLE, f))}</b> · total <b id="bs-cf-stot">${money2(CF_SAMPLE + cfSurcharge(CF_SAMPLE, f))}</b></p>
    <p class="small-note">Keep the surcharge off until CAL ACE has confirmed the card network and California rules and approved it. When it's on, students see the fee and total before they pay, it's never counted as tuition, and it's listed separately on the Official Receipt.</p>`;
}
const readCardFees = () => ({ rate: num($("bs-cf-rate").value), fixed: Math.round(num($("bs-cf-fixed").value) * 100) / 100, surcharge: { on: $("bs-cf-on").checked, cards: $("bs-cf-cards").value === "all" ? "all" : "credit", rate: num($("bs-cf-srate").value), fixed: Math.round(num($("bs-cf-sfixed").value) * 100) / 100 } });
/* Settings: Programs & Pricing, and Payment Methods. Admins change them; everyone else can read them. */
function billSettings() {
  const cfg = billCfg(), plans = S.settings.pay_plans || {}, admin = isAdmin(), dis = admin ? "" : " disabled";
  const tuition = cfg.tuition || {}, due = cfg.due || {}, fees = cfg.fees || [], m = cfg.methods || {};
  const tuitionFor = k => num(tuition[k === "in_person" ? "in_person" : "hybrid"]);
  return `${admin ? "" : `<p class="warn-note">Only admins can change billing settings.</p>`}
  <section class="ov-sec bill-set"><h2>Programs &amp; Pricing</h2>
    <div class="fg">${PROGRAMS.map(([k, l]) => `<div class="f"><label for="bs-t-${k}">${esc(l)} tuition</label><input id="bs-t-${k}" type="number" step="0.01" value="${esc(num(tuition[k]) || "")}"${dis}></div>`).join("")}</div>
    <h3>Installment plans <small>Amounts must add up to the tuition: the plan only splits it, it never adds charges.</small></h3>
    <div class="bs-plans">${Object.entries(plans).map(([k, p]) => { const tot = STAGES.reduce((t, [sk]) => t + num(p[sk]), 0), want = tuitionFor(k);
      return `<div class="bs-plan" data-plan="${esc(k)}"><div class="f"><label>Plan name</label><input class="bs-label" value="${esc(p.label || planName(k))}"${dis}></div>
        ${STAGES.map(([sk]) => `<div class="f"><label>${esc(INST_NAMES[sk])}</label><input class="bs-amt" data-stage="${sk}" type="number" step="0.01" min="0" value="${esc(num(p[sk]) || "")}" placeholder="0"${dis}></div>`).join("")}
        <p class="bs-tot ${Math.abs(tot - want) > 0.005 ? "red" : ""}">Total ${money2(tot)}${Math.abs(tot - want) > 0.005 ? ` · tuition is ${money2(want)}` : " · matches tuition"}</p></div>`; }).join("")}</div>
    ${admin ? `<button class="ghost" type="button" id="bs-addplan">${icon("plus")} Add Payment Plan</button>` : ""}
    <h3>When each installment is due <small>Students can have their own dates (Edit Payment Schedule on their Billing tab).</small></h3>
    <div class="fg">${STAGES.map(([sk]) => sel("bs-due-" + sk, INST_NAMES[sk], due[sk] || "start", DUE_RULES)).join("")}</div>
    <h3>Additional fees <small>Program fees such as make-up hours or BLS. Charged only when staff add them.</small></h3>
    <div id="bs-fees">${fees.map((f, i) => `<div class="bs-fee" data-fee="${i}"><input class="bs-fname" value="${esc(f.name)}" aria-label="Fee name"${dis}><input class="bs-famt" type="number" step="0.01" value="${esc(f.amount)}" aria-label="Amount"${dis}><select class="bs-fper" aria-label="Charged per"${dis}><option value="each"${f.per !== "hour" ? " selected" : ""}>each</option><option value="hour"${f.per === "hour" ? " selected" : ""}>per hour</option></select>${admin ? `<button class="lnk red" type="button" data-rmfee="${i}">Remove</button>` : ""}</div>`).join("")}</div>
    ${admin ? `<button class="ghost" type="button" id="bs-addfee">${icon("plus")} Add fee</button>` : ""}
    <h3>Bring a Friend <small>Credit for the referrer and for the friend, each, once both complete the program.</small></h3><div class="fg"><div class="f"><label for="bs-ref">Credit per student</label><input id="bs-ref" type="number" step="0.01" min="0" value="${esc(num(cfg.referral_amount) || 50)}"${dis}></div></div>
  </section>
  <section class="ov-sec bill-set"><h2>Payment Methods</h2>
    <div class="checks">${[["stripe", "Stripe (online card)"], ["zelle", "Zelle"], ["cash", "Cash"], ["check", "Check"], ["terminal", "Office terminal (staff only)"]].map(([k, l]) => `<label class="chk"><input type="checkbox" id="bs-m-${k}"${m[k] !== false ? " checked" : ""}${dis}>${esc(l)}</label>`).join("")}</div>
    <div class="fg">${field("bs-zelle", "School Zelle email", cfg.zelle_email || "", "email")}${field("bs-payee", "Check payee (as verified with the bank)", cfg.check_payee || "")}${field("bs-office", "Office address for cash and check payments", cfg.office || "", "text", "w")}</div>
    <h3>Stripe (online card) <small id="bs-stripe-st">Checking…</small></h3>
    <div class="fg">${field("bs-pk", "Stripe publishable key (pk_test_… for the Sandbox, pk_live_… when live)", cfg.stripe_pk || "", "text", "w")}
      <div class="f"><label for="bs-min">Smallest custom amount a student can pay</label><input id="bs-min" type="number" step="1" min="1" value="${esc(num(cfg.min_custom) || 50)}"></div></div>
    <div class="checks"><label class="chk"><input type="checkbox" id="bs-custom"${cfg.allow_custom !== false ? " checked" : ""}>Students can pay a custom amount (not only the next installment or the full balance)</label></div>
    ${cardFeeSettings(cfg)}
    <p class="small-note">The secret key and webhook secret go only in Supabase (Edge Functions → Secrets: <code>STRIPE_SECRET_KEY</code>, <code>STRIPE_WEBHOOK_SECRET</code>). In Stripe, add a webhook endpoint for <code>payment_intent.succeeded</code> at <code>${esc(CFG.supabaseUrl)}/functions/v1/billing/webhook</code>. Test everything in the Sandbox before switching to live keys.</p>
    ${terminalSettings(dis)}
  </section>
  <section class="ov-sec bill-set"><h2>Refund Policy</h2>${(() => { const rp = refundPolicy(); return `<div class="fg">${field("rpol-name", "Policy name", rp.name, "text", "w")}${field("rpol-eff", "Effective date", rp.effective || "", "date")}${field("rpol-hours", "Program hours", rp.hours, "number")}${field("rpol-rate", "Hourly deduction", rp.rate, "number")}${field("rpol-reg", "Registration (deducted after Day 1)", rp.registration, "number")}${field("rpol-sup", "Book &amp; uniform (only if used or damaged)", rp.supplies, "number")}</div>
    <div class="checks"><label class="chk"><input type="checkbox" id="rpol-est"${rp.estimator !== false ? " checked" : ""}${dis}>Student Portal refund estimator and Request Refund Review</label><label class="chk"><input type="checkbox" id="rpol-custom"${rp.custom !== false ? " checked" : ""}${dis}>Allow a custom approved settlement (reason and approval required)</label></div>
    <p class="small-note">Each refund keeps the policy it was calculated with. Negative results are kept as an estimated balance owed and reviewed before any invoice; nothing is charged automatically.</p>`; })()}</section>
  ${remindersSettings(dis)}
  ${billDocSettings()}
  ${admin ? `<div class="bill-save"><button class="primary" type="button" id="bs-save">Save billing settings</button><span class="err" id="bs-err" hidden></span></div>` : ""}`;
}
function wireBillSettings() {
  wirePart6Settings();
  billCall("config").then(c => { const el = $("bs-stripe-st"); if (!el) return;
    const keyMode = c.server_mode, pkMode = c.publishable_key ? c.mode : null;
    el.textContent = !keyMode ? "Secret key not added in Supabase yet" : !c.publishable_key ? `Secret key added (${keyMode}). Add the publishable key below.` : keyMode !== pkMode ? `Keys don't match: secret key is ${keyMode}, publishable key is ${pkMode}` : !c.webhook ? `Keys added (${keyMode}). Add STRIPE_WEBHOOK_SECRET so payments are recorded.` : `Connected (${keyMode === "live" ? "Live" : "Sandbox"})`;
    el.className = keyMode && c.publishable_key && keyMode === pkMode && c.webhook ? "ok-text" : "red"; }).catch(() => {});
  if (!isAdmin()) { document.querySelectorAll(".bill-set input, .bill-set select").forEach(i => i.disabled = true); return; }
  const readPlans = () => { const out = {}; document.querySelectorAll(".bs-plan").forEach(d => { const p = { label: d.querySelector(".bs-label").value.trim() || d.dataset.plan }; d.querySelectorAll(".bs-amt").forEach(i => { if (num(i.value) > 0) p[i.dataset.stage] = Math.round(num(i.value) * 100) / 100; }); out[d.dataset.plan] = p; }); return out; };
  const readFees = () => [...document.querySelectorAll(".bs-fee")].map(d => ({ name: d.querySelector(".bs-fname").value.trim(), amount: num(d.querySelector(".bs-famt").value), per: d.querySelector(".bs-fper").value })).filter(f => f.name);
  const draft = () => ({ plans: readPlans(), billing: { ...billCfg(),
    tuition: Object.fromEntries(PROGRAMS.map(([k]) => [k, num($("bs-t-" + k).value)])),
    due: Object.fromEntries(STAGES.map(([sk]) => [sk, $("bs-due-" + sk).value])), fees: readFees(),
    methods: Object.fromEntries(["stripe", "zelle", "cash", "check", "terminal"].map(k => [k, $("bs-m-" + k).checked])),
    zelle_email: $("bs-zelle").value.trim(), check_payee: $("bs-payee").value.trim(), office: $("bs-office").value.trim(),
    stripe_pk: $("bs-pk").value.trim() || null, allow_custom: $("bs-custom").checked, min_custom: num($("bs-min").value) || 50, referral_amount: num($("bs-ref").value) || 50,
    card_fees: readCardFees(),
    terminal: { ...termCfg(), provider: $("bs-tprov").value, reader_id: $("bs-treader").value.trim(), location: $("bs-tloc").value.trim(), auto_import: $("bs-timport").checked },
    reminders: { ...(billCfg().reminders || {}), enabled: $("rm-on").checked, offsets: [...document.querySelectorAll(".rm-off:checked")].map(i => +i.value), email: $("rm-email").checked, sms: $("rm-sms").checked },
    refund: { ...refundPolicy(), name: $("rpol-name").value.trim() || "Standard CNA Refund Policy", effective: $("rpol-eff").value || null, hours: num($("rpol-hours").value) || 160, rate: num($("rpol-rate").value) || 11.24, registration: num($("rpol-reg").value), supplies: num($("rpol-sup").value), estimator: $("rpol-est").checked, custom: $("rpol-custom").checked },
    ...(() => { const ds = readDocSettings(); return { prefixes: ds.prefixes, docs: { ...docCfg(), school: ds.school, auto_email: ds.auto_email } }; })() } });
  const keep = () => { const d = draft(); S.settings.pay_plans = d.plans; S.settings.billing = d.billing; };
  const cfLive = () => { const r = readCardFees(), f = { rate: r.rate, fixed: r.fixed, on: r.surcharge.on, srate: r.surcharge.rate, sfixed: r.surcharge.fixed }, s = cfSurcharge(CF_SAMPLE, f);
    $("bs-cf-est").textContent = money2(cfStripe(CF_SAMPLE, f)); $("bs-cf-sest").textContent = money2(s); $("bs-cf-stot").textContent = money2(CF_SAMPLE + s); };
  ["bs-cf-rate", "bs-cf-fixed", "bs-cf-srate", "bs-cf-sfixed", "bs-cf-on"].forEach(id => { if ($(id)) $(id).oninput = $(id).onchange = cfLive; });
  wireDocSettings(keep);
  if ($("bs-addplan")) $("bs-addplan").onclick = () => { keep(); let n = 1; while (S.settings.pay_plans["plan_" + n]) n++; S.settings.pay_plans["plan_" + n] = { label: "New plan" }; BILL.dirty = true; renderBilling(); };
  if ($("bs-addfee")) $("bs-addfee").onclick = () => { keep(); S.settings.billing.fees = (S.settings.billing.fees || []).concat([{ name: "", amount: 0, per: "each" }]); BILL.dirty = true; renderBilling(); };
  document.querySelectorAll("[data-rmfee]").forEach(b => b.onclick = () => { keep(); S.settings.billing.fees.splice(+b.dataset.rmfee, 1); BILL.dirty = true; renderBilling(); });
  document.querySelectorAll(".bs-amt").forEach(i => i.oninput = () => { const d = i.closest(".bs-plan"), tot = [...d.querySelectorAll(".bs-amt")].reduce((t, x) => t + num(x.value), 0), want = num($("bs-t-" + (d.dataset.plan === "in_person" ? "in_person" : "hybrid")).value), off = Math.abs(tot - want) > 0.005, p = d.querySelector(".bs-tot"); p.className = "bs-tot" + (off ? " red" : ""); p.textContent = `Total ${money2(tot)}${off ? " · tuition is " + money2(want) : " · matches tuition"}`; });
  $("bs-save").onclick = async () => {
    const d = draft(), err = $("bs-err"), fail = m => { err.hidden = false; err.textContent = m; shake($("bs-save")); };
    const bad = Object.entries(d.plans).find(([k, p]) => Math.abs(STAGES.reduce((t, [sk]) => t + num(p[sk]), 0) - num(d.billing.tuition[k === "in_person" ? "in_person" : "hybrid"])) > 0.005);
    if (bad) return fail(`The ${bad[1].label} plan doesn't add up to the tuition. Installments only split the tuition; they can't add or remove charges.`);
    if (d.billing.zelle_email && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(d.billing.zelle_email)) return fail("Check the Zelle email.");
    if (d.billing.stripe_pk && !/^pk_(test|live)_[A-Za-z0-9]+$/.test(d.billing.stripe_pk)) return fail("The Stripe publishable key starts with pk_test_ or pk_live_. Never paste the secret key (sk_…) here.");
    const cf = d.billing.card_fees, cfOld = cardFeeCfg();
    if (!(cf.rate >= 0 && cf.rate <= 100) || $("bs-cf-rate").value === "") return fail("Enter a Stripe rate between 0 and 100%.");
    if (!(cf.fixed >= 0 && cf.fixed <= 100) || $("bs-cf-fixed").value === "") return fail("Enter a Stripe fixed fee between $0.00 and $100.00.");
    if (!(cf.surcharge.rate >= 0 && cf.surcharge.rate <= 3) || $("bs-cf-srate").value === "") return fail("The credit card surcharge can be 0% to 3%.");
    if (!(cf.surcharge.fixed >= 0 && cf.surcharge.fixed <= 1) || $("bs-cf-sfixed").value === "") return fail("The surcharge fixed fee can be $0.00 to $1.00.");
    if (cf.surcharge.on && cf.surcharge.cards === "all" && cfOld.cards !== "all" && !confirm("Charge the merchant fee on debit and prepaid cards too?\n\nVisa, Mastercard and Stripe rules allow a surcharge on credit cards only. Charging it on debit cards can lead to fines, disputes the student wins, or losing card payments. Only do this if CAL ACE has decided to accept that risk.")) return;
    if (cf.surcharge.on && !cfOld.on && !confirm(`Turn on a ${cf.surcharge.rate}% surcharge for students paying by credit card?\n\nOnly do this after CAL ACE has confirmed the card network and California rules and approved it.`)) return;
    $("bs-save").disabled = true; err.hidden = true;
    const now = new Date().toISOString();
    const { error } = await sb.from("settings").upsert([{ key: "pay_plans", value: d.plans, updated_at: now }, { key: "billing", value: d.billing, updated_at: now }]);
    $("bs-save").disabled = false;
    if (error) return fail(errText(error));
    S.settings.pay_plans = d.plans; S.settings.billing = d.billing; BILL.dirty = false;
    await sb.from("activity_log").insert({ user_email: S.me.email, action: "Billing settings changed", details: "Programs & Pricing / Payment Methods" }).then(() => {}, () => {});
    if (cf.rate !== cfOld.rate || cf.fixed !== cfOld.fixed || cf.surcharge.on !== cfOld.on || cf.surcharge.rate !== cfOld.srate || cf.surcharge.fixed !== cfOld.sfixed || cf.surcharge.cards !== cfOld.cards)
      await sb.from("activity_log").insert({ user_email: S.me.email, action: "Card fees changed", details: `Stripe cost ${cfOld.rate}% + ${money2(cfOld.fixed)} → ${cf.rate}% + ${money2(cf.fixed)}; student credit card surcharge ${cfOld.on ? cfOld.srate + "% + " + money2(cfOld.sfixed) : "off"} → ${cf.surcharge.on ? cf.surcharge.rate + "% + " + money2(cf.surcharge.fixed) : "off"}; charged on ${cfOld.cards === "all" ? "credit and debit cards" : "credit cards only"} → ${cf.surcharge.cards === "all" ? "credit and debit cards" : "credit cards only"}` }).then(() => {}, () => {});
    toast("Billing settings saved. Existing payments and each student's own dates aren't changed."); render();
  };
}

/* ---------------- Financial documents (Billing part 2) ----------------
   Invoices, Official Receipts (OR) and Statements of Account, drawn as US Letter PDFs with one shared CAL ACE header.
   Each issued document keeps a snapshot (billing_documents.data) so it always re-prints exactly as issued. */
const DOC_KINDS = { invoice: "Invoice", receipt: "Official Receipt", statement: "Statement of Account", refund: "Refund Statement", credit_memo: "Credit Memo" };
const DOC_SCHOOL = { name: "CAL ACE Nursing Academy", legal: "California Academy of Leadership & Continuing Education [CALACE], LLC",
  address: "1535 Landess Avenue, Unit 103, Milpitas, CA 95035", phone: "(408) 256-0763", email: "calace@cna.school", web: "www.calacenursingacademy.com" };
const INV_STATUS = { draft: ["off", "Draft"], unpaid: ["due", "Unpaid"], partial: ["go", "Partly paid"], paid: ["ok", "Paid"], overdue: ["hold", "Overdue"], cancelled: ["off", "Cancelled"] };
S.docs = [];
function docCfg() { return billCfg().docs || {}; }
function docSchool() { return { ...DOC_SCHOOL, ...(docCfg().school || {}) }; }
async function loadDocs() { const { data, error } = await sb.from("billing_documents").select("*").order("id"); S.docs = error ? [] : data; S.docsMissing = !!error; if (S.page === "billing" && !$("layer").innerHTML) renderBilling(); refreshBillTab(); }
function longDay2(d) { return d ? new Date(d + "T00:00:00").toLocaleDateString("en-US", { month: "long", day: "numeric", year: "numeric" }) : "—"; }
function progLong(s) { return s.program === "in_person" ? ["Certified Nursing Assistant (CNA)", "In-Person program"] : ["Certified Nursing Assistant (CNA)", "Hybrid program"]; }
// Everything a document shows about the student's account, as of now.
function acctSnap(s) {
  const a = acctOf(s), c = cohortOf(s), [prog, track] = progLong(s);
  const last = k => { const r = S.payments.filter(p => p.student_id === s.id && p.stage === k).sort((x, y) => String(payDay(y)).localeCompare(String(payDay(x)))); return r[0] ? payDay(r[0]) : null; };
  return { student: { name: `${s.first_name} ${s.last_name}`, code: s.student_code || "", email: s.email || "", program: prog, track, start: c ? c.start_date : null },
    tuition: a.tuition, charges: a.charges, credits: a.reductions, paid: a.paid, balance: a.balance, credit: a.credit,
    schedule: a.sch.map(x => ({ label: x.label, due: x.due, paid_on: x.open <= 0 ? last(x.k) : null, amount: x.amount, status: x.status === "paid" ? "Paid" : x.status === "overdue" ? "Overdue" : x.status === "pending" ? "Verifying" : x.status === "partial" ? "Partly paid" : "Due" })),
    history: S.payments.filter(p => p.student_id === s.id).sort((x, y) => String(payDay(x)).localeCompare(String(payDay(y)))).map(p => ({ date: payDay(p), label: payDesc(p), method: methodName(p.method), ref: p.reference || "", amount: num(p.amount) })),
    next: a.next ? { label: a.next.label, due: a.next.due, amount: a.next.open } : null,
    pay: { zelle: billCfg().zelle_email || "payment@calacenursingacademy.com", payee: billCfg().check_payee || "", office: billCfg().office || "", portal: PORTAL_URL },
    school: docSchool(), by: (S.me && (S.me.full_name || S.me.email)) || "CAL ACE" };
}
function invoiceStatus(d) {
  if (d.status === "cancelled" || d.status === "draft") return d.status;
  const s = S.students.find(x => x.id === d.student_id); if (!s) return "unpaid";
  const late = () => d.due_date && d.due_date < ISO_TODAY ? "overdue" : "unpaid", x = d.data || {};
  // Payment arrangement (split installment): what's been paid on that installment since the split fills the
  // earliest-due part first, whatever the method (link, Zelle, cash, check).
  if (x.split) {
    const inst = schedOf(s).find(i => i.k === x.split.stage); if (!inst) return late();
    const parts = S.docs.filter(o => o.kind === "invoice" && o.student_id === d.student_id && o.status !== "cancelled" && o.data && o.data.split && o.data.split.group === x.split.group)
      .sort((a, b) => String(a.due_date || "").localeCompare(String(b.due_date || "")) || a.id - b.id);
    const before = parts.slice(0, parts.findIndex(o => o.id === d.id)).reduce((t, o) => t + num(o.amount), 0);
    const covered = Math.min(num(d.amount), Math.max(0, num(inst.paid) - num(x.split.paid_before) - before));
    return covered >= num(d.amount) - 0.005 ? "paid" : covered > 0.005 ? "partial" : late();
  }
  // Custom amount (no installment): paid when its own payment link is paid, or staff marked it paid.
  if (x.custom) return x.marked_paid || (S.requests || []).some(r => r.invoice_id === d.id && r.status === "paid") ? "paid" : late();
  const sch = schedOf(s), ks = x.stages || [], open = sch.filter(i => ks.includes(i.k)).reduce((t, i) => t + i.open, 0);
  if (open <= 0.005) return "paid";
  if (d.due_date && d.due_date < ISO_TODAY) return "overdue";
  return open < num(d.amount) - 0.005 ? "partial" : "unpaid";
}
async function issueDoc(kind, s, extra) {
  const { data: number, error: e1 } = await sb.rpc("next_billing_number", { p_kind: kind });
  if (e1) throw e1;
  const snap = { ...acctSnap(s), ...(extra.data || {}) };
  const row = { kind, number, student_id: s.id, payment_id: extra.payment_id || null, due_date: extra.due_date || null, amount: extra.amount, status: "issued", data: snap, note: extra.note || null, ...(extra.refund_id ? { refund_id: extra.refund_id } : {}) };
  const { data, error } = await sb.from("billing_documents").insert(row).select().single();
  if (error) throw error;
  upsertLocal(S.docs, data); return data;
}
// An Official Receipt for a confirmed payment (never two for the same payment). Emailed if the setting is on.
async function issueReceipt(p, quiet) {
  if (!p || (p.status || "confirmed") !== "confirmed" || num(p.amount) <= 0) return null;
  const have = S.docs.find(d => d.kind === "receipt" && d.payment_id === p.id && d.status !== "void"); if (have) return have;
  const s = payStudent(p); if (!s) return null;
  try {
    const d = await issueDoc("receipt", s, { payment_id: p.id, amount: num(p.amount), data: { payment: { id: p.id, amount: num(p.amount), label: payDesc(p), method: p.method === "stripe" ? "Card via Stripe" : methodName(p.method) || "Payment", date: payDay(p), ref: p.reference || (p.stripe_event_id || ""), by: p.verified_by || p.created_by || "CAL ACE" } } });
    if (docCfg().auto_email && s.email) { try { await sendDoc(d, true); } catch (e) { toast("Receipt " + d.number + " was issued but couldn't be emailed: " + e.message); } }
    else if (!quiet) toast(`Official Receipt ${d.number} issued.`, null);
    return d;
  } catch (e) {
    if (/billing_documents_one_receipt|duplicate/i.test(String(e.message || e))) {   // already issued (for example by Stripe): use that one
      await loadDocs(); const have2 = S.docs.find(d => d.kind === "receipt" && d.payment_id === p.id && d.status !== "void");
      if (have2 && !quiet) toast(`Official Receipt ${have2.number} was already issued for this payment. Use Send to email it.`);
      return have2 || null;
    }
    if (!quiet) toast("Couldn't issue the receipt: " + errText(e)); return null;
  }
}

/* ---- PDF ---- */
function docPdf(d) { return window.CalaceDocs.pdf(d, docCfg()); }   // drawn by assets/billdocs.js (shared with the Student Portal)
async function openDocPdf(d, mode) {
  const win = mode === "download" ? null : window.open("", "_blank");
  if (win) win.document.write("<p style='font:14px system-ui;padding:24px'>Preparing " + esc(d.number) + "…</p>");
  try {
    const bytes = await docPdf(d), url = URL.createObjectURL(new Blob([bytes], { type: "application/pdf" }));
    if (mode === "download") { const a = document.createElement("a"); a.href = url; a.download = `${d.number} ${(d.data && d.data.student && d.data.student.name) || ""}.pdf`.trim(); document.body.appendChild(a); a.click(); a.remove(); }
    else { win.location.href = url; if (mode === "print") setTimeout(() => { try { win.print(); } catch (e) {} }, 800); }
    setTimeout(() => URL.revokeObjectURL(url), 60000);
  } catch (e) { if (win) win.close(); toast("Couldn't make the PDF: " + e.message); }
}
async function sendDoc(d, quiet) {
  const s = S.students.find(x => x.id === d.student_id); if (!s || !s.email) throw new Error("This student has no email address.");
  const bytes = await docPdf(d), what = DOC_KINDS[d.kind], first = esc(s.first_name);
  const body = d.kind === "receipt" ? `<p>Hi ${first},</p><p>Thank you for your payment of <b>${money2(d.amount)}</b>. Your Official Receipt ${esc(d.number)} is attached.</p><p>Remaining balance: <b>${money2(d.data.balance)}</b>.</p><p>CAL ACE Nursing Academy</p>`
    : d.kind === "invoice" ? `<p>Hi ${first},</p><p>Your invoice ${esc(d.number)} for <b>${money2(d.amount)}</b>${d.due_date ? ", due " + esc(longDay2(d.due_date)) : ""}, is attached.</p>${d.data.pay_url ? `<p><a href="${esc(d.data.pay_url)}" style="display:inline-block;background:#0D9488;color:#fff;padding:10px 18px;border-radius:8px;text-decoration:none;font-weight:bold">Pay ${money2(d.amount)} securely</a></p>` : ""}<p>You can pay online through your <a href="${PORTAL_URL}">Student Portal</a>, by Zelle to ${esc(d.data.pay.zelle)}, or with cash or check at the office.</p><p>CAL ACE Nursing Academy</p>`
    : d.kind === "refund" || d.kind === "credit_memo" ? `<p>Hi ${first},</p><p>Your ${what} ${esc(d.number)} is attached${num(d.amount) > 0 ? ` for <b>${money2(d.amount)}</b>` : ""}.</p><p>Questions? Reply to this email or call the office.</p><p>CAL ACE Nursing Academy</p>`
    : `<p>Hi ${first},</p><p>Your Statement of Account ${esc(d.number)} is attached. Remaining balance: <b>${money2(d.data.balance)}</b>.</p><p>CAL ACE Nursing Academy</p>`;
  await mailCall("send", { messages: [{ to: s.email, subject: `${what} ${d.number} - CAL ACE Nursing Academy`, html: body, student_id: s.id, kind: "manual", files: [{ name: `${d.number}.pdf`, data: bytesToB64(bytes) }] }] });
  const { data, error } = await sb.from("billing_documents").update({ sent_at: new Date().toISOString(), sent_to: s.email }).eq("id", d.id).select().single();
  if (!error) upsertLocal(S.docs, data);
  if (!quiet || true) toast(`${what} ${d.number} emailed to ${s.email}.`);
  if (S.page === "billing" && !$("layer").innerHTML) renderBilling(); refreshBillTab();
}
async function setDocStatus(d, status, note) {
  const { data, error } = await sb.from("billing_documents").update({ status, note: note || d.note }).eq("id", d.id).select().single();
  if (error) throw error; upsertLocal(S.docs, data); if (S.page === "billing" && !$("layer").innerHTML) renderBilling(); refreshBillTab(); return data;
}
function docActs(d) {
  const edit = can("payments", 2), dead = d.status === "void" || d.status === "cancelled";
  return `<span class="doc-acts"><button class="lnk" type="button" data-dview="${d.id}">View</button><button class="lnk" type="button" data-dprint="${d.id}">Print</button><button class="lnk" type="button" data-ddl="${d.id}">Download</button>
    ${edit && !dead ? `<button class="lnk" type="button" data-dsend="${d.id}">${d.sent_at ? "Resend" : "Send"}</button>` : ""}${edit && !dead && d.kind !== "statement" ? `<button class="lnk red" type="button" data-dvoid="${d.id}">${d.kind === "invoice" ? "Cancel" : "Void"}</button>` : ""}${edit && !dead && d.kind === "invoice" && d.data && d.data.custom && invoiceStatus(d) !== "paid" ? `<button class="lnk" type="button" data-dmark="${d.id}">Mark paid</button>` : ""}${!dead && d.data && d.data.pay_url && invoiceStatus(d) !== "paid" ? `<button class="lnk" type="button" data-dlink="${d.id}">Copy link</button>` : ""}</span>`;
}
function wireDocActs(root) {
  const find = id => S.docs.find(x => x.id === +id);
  root.querySelectorAll("[data-dview]").forEach(b => b.onclick = e => { e.stopPropagation(); openDocPdf(find(b.dataset.dview), "view"); });
  root.querySelectorAll("[data-dprint]").forEach(b => b.onclick = e => { e.stopPropagation(); openDocPdf(find(b.dataset.dprint), "print"); });
  root.querySelectorAll("[data-ddl]").forEach(b => b.onclick = e => { e.stopPropagation(); openDocPdf(find(b.dataset.ddl), "download"); });
  root.querySelectorAll("[data-dsend]").forEach(b => b.onclick = async e => { e.stopPropagation(); const d = find(b.dataset.dsend); if (d.sent_at && !(await askConfirm({ title: "Send again?", text: `${d.number} was already sent to ${d.sent_to}. Send it again?`, ok: "Send again" }))) return; b.disabled = true; try { await sendDoc(d); } catch (x) { toast(x.message); } b.disabled = false; });
  root.querySelectorAll("[data-dvoid]").forEach(b => b.onclick = async e => { e.stopPropagation(); const d = find(b.dataset.dvoid), inv = d.kind === "invoice";
    const why = await askText({ title: `${inv ? "Cancel" : "Void"} ${d.number}?`, text: `It stays on file marked ${inv ? "cancelled" : "void"}.`, ok: inv ? "Cancel invoice" : "Void receipt", cancel: "Keep it", danger: true }); if (why === null) return;
    try { await setDocStatus(d, inv ? "cancelled" : "void", why); toast(`${d.number} ${inv ? "cancelled" : "voided"}.${inv ? "" : " You can issue a new receipt for the payment."}`); } catch (x) { toast(errText(x)); } });
  root.querySelectorAll("[data-dlink]").forEach(b => b.onclick = async e => { e.stopPropagation(); const d = find(b.dataset.dlink); try { await navigator.clipboard.writeText(d.data.pay_url); toast("Payment link copied."); } catch (x) { await askText({ title: "Copy this payment link", label: "Payment link", value: d.data.pay_url, rows: 2, required: false, ok: "Done", cancel: "Close" }); } });
  // Custom-amount invoice paid by Zelle, cash or check: record the payment as usual, then mark the invoice paid.
  root.querySelectorAll("[data-dmark]").forEach(b => b.onclick = async e => { e.stopPropagation(); const d = find(b.dataset.dmark);
    if (!(await askConfirm({ title: `Mark ${d.number} paid?`, text: `Only do this after the ${money2(d.amount)} payment is recorded (Record Payment). Marking it paid doesn't record money; it closes the invoice and cancels its payment link.`, ok: "Mark paid" }))) return;
    try {
      const { data, error } = await sb.from("billing_documents").update({ data: { ...d.data, marked_paid: { by: S.me.email, at: new Date().toISOString() } } }).eq("id", d.id).select().single(); if (error) throw error; upsertLocal(S.docs, data);
      const r = (S.requests || []).find(x => x.invoice_id === d.id && x.status === "open"); if (r) { try { await billCall("cancel-request", { id: r.id }); r.status = "cancelled"; } catch (x) {} }
      await sb.from("activity_log").insert({ user_email: S.me.email, action: "Invoice marked paid", student_id: d.student_id, details: `${d.number} ${money2(d.amount)}` }).then(() => {}, () => {});
      toast(`${d.number} marked paid.`); if (S.page === "billing" && !$("layer").innerHTML) renderBilling(); refreshBillTab();
    } catch (x) { toast(errText(x)); } });
  root.querySelectorAll("[data-issue]").forEach(b => b.onclick = async e => { e.stopPropagation(); b.disabled = true; const d = await issueReceipt(S.payAll.find(p => p.id === +b.dataset.issue)); if (d) openDocPdf(d, "view"); b.disabled = false; render(); refreshBillTab(); });
}
// Create Invoice: for one or more open installments. It never adds charges, and warns when an open invoice already covers them.
function openInvoiceForm(s0, inline) {
  const html = `<div class="rp-form${inline ? " inline" : ""}" id="inv">
    ${s0 ? `<p class="rp-who"><b>${esc(s0.first_name + " " + s0.last_name)}</b> · Balance ${money2(acctOf(s0).balance)}</p>` : `<div class="f w"><label for="inv-stu">Student</label><input id="inv-stu" list="inv-list" placeholder="Start typing a name or Student ID" autocomplete="off"><datalist id="inv-list">${S.students.filter(x => !x.withdrawn && !x.dropped).slice().sort((a, b) => a.last_name.localeCompare(b.last_name)).map(x => `<option value="${esc(x.last_name + ", " + x.first_name + (x.student_code ? " · " + x.student_code : ""))}">`).join("")}</datalist></div>`}
    <div class="checks inv-mode" role="radiogroup" aria-label="Invoice type"><label class="chk"><input type="radio" name="inv-mode" value="sched" checked>Scheduled installments</label><label class="chk"><input type="radio" name="inv-mode" value="split">Split installment (payment arrangement)</label><label class="chk"><input type="radio" name="inv-mode" value="custom">Custom amount</label></div>
    <div id="inv-sched"><div id="inv-stages" class="checks"></div>
    <div class="fg">${field("inv-amt", "Amount due on this invoice", "", "number")}${field("inv-due", "Due date", "", "date")}${field("inv-note", "Note on the invoice (optional)", "", "text", "w")}</div></div>
    <div id="inv-split" hidden><div class="f w"><label for="inv-sk">Installment to split</label><select id="inv-sk"></select></div>
      <div id="inv-parts"></div><p class="small-note inv-sum"><button class="lnk" type="button" id="inv-addpart">+ Add payment</button> <span id="inv-stot"></span></p>
      <p class="small-note">Each part gets its own invoice and payment link, and every payment counts toward the same installment. Due dates can't be later than the installment's own due date.</p></div>
    <div id="inv-custom" hidden><div class="fg">${field("inv-camt", "Amount", "", "number")}${field("inv-cdue", "Due date", "", "date")}${field("inv-cdesc", "Description on the invoice", "Payment toward balance", "text", "w")}</div>
      <p class="small-note">No installment is picked. Once paid, it lowers the balance; like any payment it fills the oldest open installment first. It shows Paid when its payment link is paid, or use Mark paid after recording a Zelle, cash or check payment.</p></div>
    <div class="actions"><button class="primary" type="button" id="inv-go">Create invoice</button>${inline ? `<button class="ghost" type="button" id="inv-cancel">Cancel</button>` : ""}<span class="err" id="inv-err" hidden></span></div></div>`;
  return html;
}
// Split installment / custom amount: an invoice plus its own payment link (the link's installment is paid first).
async function invoiceWithLink(s, inv, link) {
  const d = await issueDoc("invoice", s, inv);
  try {
    const r = await billCall("request", { student_id: s.id, amount: inv.amount, description: link.description, stages: link.stages, due_date: inv.due_date, invoice_id: d.id });
    upsertLocal(S.requests, r.request);
    const { data } = await sb.from("billing_documents").update({ data: { ...d.data, pay_url: r.url, request_id: r.request.id } }).eq("id", d.id).select().single();
    if (data) { upsertLocal(S.docs, data); return data; }
  } catch (e) { toast(`Invoice ${d.number} was created, but its payment link wasn't: ${e.message}. Use Request Payment to make one.`); }
  return d;
}
function wireInvoiceForm(s0, done) {
  const who = () => s0 || (() => { const v = ($("inv-stu").value || "").trim().toLowerCase(); return S.students.find(x => (x.last_name + ", " + x.first_name + (x.student_code ? " · " + x.student_code : "")).toLowerCase() === v) || null; })();
  const draw = () => { const s = who(), box = $("inv-stages"); if (!s) { box.innerHTML = `<p class="small-note">Choose a student to see their open installments.</p>`; return; }
    const open = schedOf(s).filter(x => x.open > 0);
    box.innerHTML = open.length ? open.map((x, i) => `<label class="chk"><input type="checkbox" class="inv-k" value="${x.k}" data-open="${x.open}" data-due="${x.due || ""}"${i === 0 ? " checked" : ""}>${esc(x.label)} ${money2(x.open)}${x.due ? " · due " + fmtDate(x.due, false) : ""}</label>`).join("") : `<p class="small-note">${esc(s.first_name)} has nothing left to pay.</p>`;
    box.querySelectorAll(".inv-k").forEach(c => c.onchange = sync); sync(); };
  const sync = () => { const ks = [...document.querySelectorAll(".inv-k:checked")]; $("inv-amt").value = ks.reduce((t, c) => t + num(c.dataset.open), 0) || ""; $("inv-due").value = ks.map(c => c.dataset.due).filter(Boolean).sort()[0] || ""; };
  // ---- split installment (payment arrangement)
  const mode = () => (document.querySelector('input[name="inv-mode"]:checked') || {}).value || "sched";
  const parts = () => [...document.querySelectorAll(".inv-part")].map(r => ({ amt: Math.round(num(r.querySelector(".inv-pa").value) * 100) / 100, due: r.querySelector(".inv-pd").value }));
  const splitInst = () => { const s = who(); return s ? schedOf(s).find(x => x.k === $("inv-sk").value && x.open > 0) : null; };
  const partRow = (a, d) => `<div class="fg inv-part"><div class="f"><label>Amount</label><input type="number" class="inv-pa" step="0.01" min="0" value="${a === "" ? "" : esc(a)}"></div><div class="f"><label>Due date</label><input type="date" class="inv-pd" value="${esc(d || "")}"></div><button class="lnk red inv-px" type="button" aria-label="Remove this payment">Remove</button></div>`;
  const splitSum = () => { const x = splitInst(), t = parts().reduce((a, p) => a + p.amt, 0), off = x && Math.abs(t - x.open) > 0.005;
    $("inv-stot").innerHTML = x ? `Total <b>${money2(t)}</b>${off ? ` <span class="red">· must equal the ${money2(x.open)} left on ${esc(x.label)}</span>` : ""}` : "";
    $("inv-go").textContent = mode() === "split" ? `Create ${parts().length} invoices` : "Create invoice"; };
  const wireParts = () => { document.querySelectorAll(".inv-part input").forEach(i => i.oninput = splitSum);
    document.querySelectorAll(".inv-px").forEach(b => b.onclick = () => { if (document.querySelectorAll(".inv-part").length > 2) { b.closest(".inv-part").remove(); splitSum(); } else toast("A split needs at least 2 payments."); }); splitSum(); };
  const drawSplit = () => { const s = who(), sel = $("inv-sk"); if (!s) { sel.innerHTML = ""; $("inv-parts").innerHTML = `<p class="small-note">Choose a student first.</p>`; return; }
    const open = schedOf(s).filter(x => x.open > 0.005), keep = sel.value;
    sel.innerHTML = open.map(x => `<option value="${x.k}">${esc(x.label)} · ${money2(x.open)} left${x.due ? " · due " + fmtDate(x.due, false) : ""}</option>`).join("");
    if (open.some(x => x.k === keep)) sel.value = keep; else if (open.length) sel.value = open[open.length - 1].k;
    const x = splitInst(); if (!x) { $("inv-parts").innerHTML = `<p class="small-note">${esc(s.first_name)} has nothing left to pay.</p>`; return; }
    const half = Math.floor(x.open * 50) / 100;   // a starting point: two halves, both due on the installment's date
    $("inv-parts").innerHTML = partRow(half, x.due) + partRow(Math.round((x.open - half) * 100) / 100, x.due); wireParts(); };
  $("inv-sk").onchange = drawSplit;
  $("inv-addpart").onclick = () => { $("inv-parts").insertAdjacentHTML("beforeend", partRow("", (splitInst() || {}).due)); wireParts(); };
  document.querySelectorAll('input[name="inv-mode"]').forEach(r => r.onchange = () => { const m = mode(); $("inv-sched").hidden = m !== "sched"; $("inv-split").hidden = m !== "split"; $("inv-custom").hidden = m !== "custom"; if (m === "split") drawSplit(); else $("inv-go").textContent = "Create invoice"; });
  if ($("inv-stu")) $("inv-stu").onchange = draw; draw();
  if ($("inv-stu")) $("inv-stu").addEventListener("change", () => { if (mode() === "split") drawSplit(); });
  if ($("inv-cancel")) $("inv-cancel").onclick = () => done(null);
  const goLabel = () => mode() === "split" ? `Create ${parts().length} invoices` : "Create invoice";
  const makeSplit = async (s, fail) => {
    const x = splitInst(); if (!x) return fail("Choose the installment to split.");
    const ps = parts(); if (ps.length < 2) return fail("A split needs at least 2 payments.");
    if (ps.some(p => !(p.amt > 0))) return fail("Enter an amount for each payment."); if (ps.some(p => !p.due)) return fail("Enter a due date for each payment.");
    const t = Math.round(ps.reduce((a, p) => a + p.amt, 0) * 100) / 100; if (Math.abs(t - x.open) > 0.005) return fail(`The payments add up to ${money2(t)}. They must equal the ${money2(x.open)} left on ${x.label}.`);
    if (x.due && ps.some(p => p.due > x.due)) return fail(`Due dates can't be later than ${x.label}'s due date, ${fmtDate(x.due)}. To move it, use Edit Payment Schedule first.`);
    const dup = S.docs.find(d => d.kind === "invoice" && d.student_id === s.id && ["unpaid", "partial", "overdue"].includes(invoiceStatus(d)) && (((d.data && d.data.stages) || []).includes(x.k)));
    if (dup && !(await askConfirm({ title: "Invoice already open", text: `${dup.number} is still open for ${x.label}. Cancel it first if this arrangement replaces it. Create the split anyway?`, ok: "Create anyway" }))) return;
    const b = $("inv-go"); b.disabled = true; b.textContent = "Creating…";
    const group = `${s.id}-${x.k}-${Date.now()}`, sorted = ps.slice().sort((a, c) => a.due.localeCompare(c.due)), made = [];
    try {
      for (let i = 0; i < sorted.length; i++) {
        const p = sorted[i], label = `${x.label} · payment ${i + 1} of ${sorted.length}`;
        made.push(await invoiceWithLink(s, { amount: p.amt, due_date: p.due, note: "Payment arrangement", data: { stages: [x.k], items_label: label, split: { group, stage: x.k, part: i + 1, of: sorted.length, total: x.open, paid_before: num(x.paid) } } }, { description: label, stages: [x.k] }));
      }
      await sb.from("activity_log").insert({ user_email: S.me.email, action: "Payment arrangement created", student_id: s.id, student_name: `${s.last_name}, ${s.first_name}`, details: `${x.label} ${money2(x.open)} split into ${sorted.map(p => money2(p.amt) + " due " + fmtDate(p.due, false)).join(", ")} (${made.map(d => d.number).join(", ")})` }).then(() => {}, () => {});
      toast(`${made.length} invoices created for ${s.first_name} ${s.last_name}, each with its own payment link.`); done(made[0]);
    } catch (e) { b.disabled = false; b.textContent = goLabel(); fail(errText(e) + (made.length ? ` (${made.map(d => d.number).join(", ")} were created.)` : "")); }
  };
  const makeCustom = async (s, fail) => {
    const amt = Math.round(num($("inv-camt").value) * 100) / 100, due = $("inv-cdue").value, desc = $("inv-cdesc").value.trim() || "Payment toward balance", bal = acctOf(s).balance;
    if (!(amt > 0)) return fail("Enter the amount."); if (amt > bal + 0.005) return fail(`That's more than ${s.first_name}'s balance of ${money2(bal)}. An invoice can't add charges.`);
    if (!due) return fail("Enter the due date.");
    const b = $("inv-go"); b.disabled = true; b.textContent = "Creating…";
    try {
      const d = await invoiceWithLink(s, { amount: amt, due_date: due, note: desc, data: { stages: [], items_label: desc, custom: true } }, { description: desc, stages: [] });
      toast(`Invoice ${d.number} for ${money2(amt)} created with a payment link.`); done(d); openDocPdf(d, "view");
    } catch (e) { b.disabled = false; b.textContent = "Create invoice"; fail(errText(e)); }
  };
  $("inv-go").onclick = async () => {
    const err = $("inv-err"), fail = m => { err.hidden = false; err.textContent = m; shake($("inv-go")); };
    const s = who(); if (!s) return fail("Choose the student from the list.");
    err.hidden = true;
    if (mode() === "split") return makeSplit(s, fail);
    if (mode() === "custom") return makeCustom(s, fail);
    const ks = [...document.querySelectorAll(".inv-k:checked")].map(c => c.value); if (!ks.length) return fail("Tick at least one installment.");
    const max = schedOf(s).filter(x => ks.includes(x.k)).reduce((t, x) => t + x.open, 0), amt = Math.round(num($("inv-amt").value) * 100) / 100;
    if (!(amt > 0)) return fail("Enter the amount due."); if (amt > max + 0.005) return fail(`The ticked installments only have ${money2(max)} left. An invoice can't add charges.`);
    const dup = S.docs.find(d => d.kind === "invoice" && d.student_id === s.id && ["unpaid", "partial", "overdue"].includes(invoiceStatus(d)) && ((d.data && d.data.stages) || []).some(k => ks.includes(k)));
    if (dup && !(await askConfirm({ title: "Invoice already open", text: `${dup.number} is still open for the same installment. Create another invoice anyway?`, ok: "Create anyway" }))) return;
    const b = $("inv-go"); b.disabled = true; b.textContent = "Creating…";
    try {
      const labels = schedOf(s).filter(x => ks.includes(x.k)).map(x => x.label);
      const d = await issueDoc("invoice", s, { amount: amt, due_date: $("inv-due").value || null, note: $("inv-note").value.trim() || null, data: { stages: ks, items_label: labels.join(" + ") + ($("inv-note").value.trim() ? " · " + $("inv-note").value.trim() : "") } });
      toast(`Invoice ${d.number} created for ${s.first_name} ${s.last_name}.`); done(d); openDocPdf(d, "view");
    } catch (e) { b.disabled = false; b.textContent = "Create invoice"; fail(errText(e)); }
  };
}
function openInvoiceDrawer(s) {
  $("layer").innerHTML = `<div class="scrim" data-close="1"></div><div class="drawer" role="dialog" aria-modal="true" aria-labelledby="dh-title">
    <div class="dh"><div><h2 id="dh-title">Create Invoice</h2><p>Bills open installments. It doesn't add charges or change the student's plan.</p></div><button class="x" type="button" data-close="1" aria-label="Close">×</button></div>
    <div class="db">${openInvoiceForm(s, false)}</div></div>`;
  wireInvoiceForm(s, d => { if (d) closeDrawer(); });
}
async function issueStatement(s) {
  try { const d = await issueDoc("statement", s, { amount: acctOf(s).balance }); toast(`Statement of Account ${d.number} issued.`); openDocPdf(d, "view"); refreshBillTab(); if (S.page === "billing" && !$("layer").innerHTML) renderBilling(); }
  catch (e) { toast("Couldn't issue the statement: " + errText(e)); }
}
function docsTable(list, opts = {}) {
  if (!list.length) return `<div class="empty bill-empty"><h3>${opts.empty || "No documents yet"}</h3><p>${opts.emptyText || ""}</p></div>`;
  return `<table class="ledger-table bill-table"><thead><tr><th>Number</th>${opts.kind ? "<th>Type</th>" : ""}${opts.student === false ? "" : "<th>Student</th>"}<th>Issued</th>${opts.due ? "<th>Due</th>" : ""}<th class="num">Amount</th><th>Status</th><th>Sent</th><th></th></tr></thead><tbody>
    ${list.map(d => { const s = S.students.find(x => x.id === d.student_id), stt = d.kind === "invoice" ? invoiceStatus(d) : d.status === "void" ? "void" : "issued";
      const pill = d.kind === "invoice" ? INV_STATUS[stt] : stt === "void" ? ["hold", "Void"] : ["ok", "Issued"];
      return `<tr><td><b>${esc(d.number)}</b></td>${opts.kind ? `<td>${esc(DOC_KINDS[d.kind])}</td>` : ""}${opts.student === false ? "" : `<td>${s ? `<button class="doc__name" type="button" data-bstu="${esc(s.id)}">${esc(s.last_name + ", " + s.first_name)}</button>` : esc((d.data && d.data.student && d.data.student.name) || "—")}</td>`}
        <td>${esc(fmtDate(d.issue_date))}</td>${opts.due ? `<td>${esc(d.due_date ? fmtDate(d.due_date) : "—")}</td>` : ""}<td class="num">${money2(d.amount)}</td><td><span class="pill ${pill[0]}">${pill[1]}</span>${d.note && (d.status === "void" || d.status === "cancelled") ? `<small>${esc(d.note)}</small>` : ""}</td>
        <td>${d.sent_at ? `<small>${esc(fmtDate(d.sent_at.slice(0, 10), false))}</small>` : `<small class="muted">Not sent</small>`}</td><td>${docActs(d)}</td></tr>`; }).join("")}</tbody></table>`;
}
function billDocsTab(tab) {
  if (S.docsMissing) return `<div class="empty bill-empty"><h3>One more step</h3><p>Run the billing SQL in the Supabase SQL Editor to turn on invoices and receipts.</p></div>`;
  const q = BILL.q.trim().toLowerCase(), edit = can("payments", 2);
  const match = d => { if (!q) return true; const s = S.students.find(x => x.id === d.student_id); return d.number.toLowerCase().includes(q) || (s && billMatch(s, q)); };
  if (tab === "invoices") {
    const list = S.docs.filter(d => d.kind === "invoice" && match(d)).sort((a, b) => b.id - a.id);
    return `<div class="bill-bar"><div class="cm-search bill-q">${icon("search")}<input id="b-q" type="search" placeholder="Search invoice number or student" value="${esc(BILL.q)}" aria-label="Search invoices"></div>${edit ? `<button class="primary" type="button" id="b-inv">${icon("plus")} Create Invoice</button>` : ""}</div>
      <div class="ov-tablewrap bill-wrap">${docsTable(list, { due: true, empty: "No invoices yet", emptyText: "Create an invoice for a student's next installment or several open ones. Invoice status updates by itself as payments are confirmed." })}</div>`;
  }
  const list = S.docs.filter(d => d.kind !== "invoice" && match(d)).sort((a, b) => b.id - a.id);
  const missing = S.payments.filter(p => num(p.amount) > 0 && !S.docs.some(d => d.kind === "receipt" && d.payment_id === p.id && d.status !== "void")).sort((a, b) => String(payDay(b)).localeCompare(String(payDay(a)))).slice(0, 8);
  return `<div class="bill-bar"><div class="cm-search bill-q">${icon("search")}<input id="b-q" type="search" placeholder="Search receipt number or student" value="${esc(BILL.q)}" aria-label="Search receipts"></div></div>
    <div class="ov-tablewrap bill-wrap">${docsTable(list, { kind: true, empty: "No receipts yet", emptyText: "An Official Receipt is issued automatically when a payment is confirmed. Statements of Account are issued from a student's Billing tab." })}</div>
    ${edit && missing.length ? `<section class="ov-sec"><h2>Recent payments without a receipt</h2><p class="small-note">Payments confirmed before receipts existed, or by Stripe. Issue one when the student asks.</p>
      <table class="ledger-table bill-table"><tbody>${missing.map(p => { const s = payStudent(p); return `<tr><td>${esc(fmtDate(payDay(p)))}</td><td>${s ? esc(s.last_name + ", " + s.first_name) : "—"}</td><td>${esc(payDesc(p))}</td><td class="num">${money2(p.amount)}</td><td>${esc(methodName(p.method))}</td><td><button class="lnk" type="button" data-issue="${p.id}">Issue receipt</button></td></tr>`; }).join("")}</tbody></table></section>` : ""}`;
}
// Settings → Invoices & Receipts
function billDocSettings() {
  const c = docCfg(), sc = docSchool(), admin = isAdmin(), pre = billCfg().prefixes || {};
  return `<section class="ov-sec bill-set"><h2>Invoices &amp; Receipts</h2>
    <p class="small-note">One header is used on every invoice, receipt and statement: either the logo with the school details below, or an uploaded letterhead image instead of both.</p>
    <div class="bs-head"><div class="bs-logo">${c.letterhead_url ? `<img src="${esc(c.letterhead_url)}" alt="Letterhead">` : `<img src="${esc(c.logo_url || "assets/brand/logo.png")}" alt="Logo"><div><b>${esc(sc.name)}</b><small>${esc(sc.legal)}</small><small>${esc([sc.address, sc.phone, sc.email].join(" | "))}</small><small>${esc(sc.web)}</small></div>`}</div>
      ${admin ? `<div class="bs-head-acts"><label class="ghost file-btn">Upload logo<input type="file" id="bs-logo" accept="image/png,image/jpeg" hidden></label><label class="ghost file-btn">Upload full letterhead<input type="file" id="bs-lh" accept="image/png,image/jpeg" hidden></label>
        ${c.letterhead_url ? `<button class="lnk" type="button" id="bs-lh-rm">Use logo + details instead</button>` : c.logo_url ? `<button class="lnk" type="button" id="bs-logo-rm">Use the standard logo</button>` : ""}<button class="lnk" type="button" id="bs-sample">Preview a sample receipt</button></div>` : ""}</div>
    <div class="fg">${field("bs-s-name", "School name", sc.name)}${field("bs-s-legal", "Legal name", sc.legal, "text", "w")}${field("bs-s-address", "Address", sc.address, "text", "w")}${field("bs-s-phone", "Phone", sc.phone)}${field("bs-s-email", "Email", sc.email, "email")}${field("bs-s-web", "Website", sc.web)}</div>
    <h3>Numbering <small>Each type counts up per year, e.g. INV-2026-00001. Issued numbers never change.</small></h3>
    <div class="fg">${field("bs-p-invoice", "Invoice prefix", pre.invoice || "INV")}${field("bs-p-receipt", "Official Receipt prefix", pre.receipt || "CA")}${field("bs-p-statement", "Statement prefix", pre.statement || "SOA")}</div>
    <h3>Delivery</h3>
    <div class="checks"><label class="chk"><input type="checkbox" id="bs-auto"${c.auto_email ? " checked" : ""}>Email the Official Receipt to the student automatically when a payment is confirmed</label></div>
    <p class="small-note">Paper size: US Letter. Documents are also downloadable and printable from the Invoices and Receipts tabs and each student's Billing tab.</p></section>`;
}
function readDocSettings() {
  const v = id => ($(id) ? $(id).value.trim() : "");
  return { school: { name: v("bs-s-name"), legal: v("bs-s-legal"), address: v("bs-s-address"), phone: v("bs-s-phone"), email: v("bs-s-email"), web: v("bs-s-web") },
    prefixes: { invoice: v("bs-p-invoice").toUpperCase().replace(/[^A-Z0-9]/g, "") || "INV", receipt: v("bs-p-receipt").toUpperCase().replace(/[^A-Z0-9]/g, "") || "CA", statement: v("bs-p-statement").toUpperCase().replace(/[^A-Z0-9]/g, "") || "SOA" },
    auto_email: !!($("bs-auto") && $("bs-auto").checked) };
}
function wireDocSettings(keep) {
  const up = async (input, key) => { const f = input.files[0]; if (!f) return; if (!/^image\/(png|jpeg)$/.test(f.type)) { toast("Upload a PNG or JPG image."); return; }
    try { keep(); const a = await uploadAsset(f, "billing"); S.settings.billing.docs = { ...(S.settings.billing.docs || {}), [key]: a.url }; BILL.dirty = true; renderBilling(); toast("Header updated. Click Save billing settings to keep it."); } catch (e) { toast("Couldn't upload: " + errText(e)); } };
  if ($("bs-logo")) $("bs-logo").onchange = e => up(e.target, "logo_url");
  if ($("bs-lh")) $("bs-lh").onchange = e => up(e.target, "letterhead_url");
  if ($("bs-lh-rm")) $("bs-lh-rm").onclick = () => { keep(); delete S.settings.billing.docs.letterhead_url; BILL.dirty = true; renderBilling(); };
  if ($("bs-logo-rm")) $("bs-logo-rm").onclick = () => { keep(); delete S.settings.billing.docs.logo_url; BILL.dirty = true; renderBilling(); };
  if ($("bs-sample")) $("bs-sample").onclick = () => { keep(); const sc = docSchool();
    openDocPdf({ kind: "receipt", number: "SAMPLE-0001", issue_date: ISO_TODAY, status: "issued", amount: 800, data: { school: sc, by: "Sample", student: { name: "Jordan Sample", code: "DEMO-001", email: "jordan@example.com", program: "Certified Nursing Assistant (CNA)", track: "Hybrid program", start: "2026-11-16" },
      tuition: 1798, credits: 0, paid: 1000, balance: 798, schedule: [{ label: "Registration", due: "2026-11-16", paid_on: "2026-11-16", amount: 200, status: "Paid" }, { label: "First installment", due: "2026-11-30", paid_on: "2026-11-29", amount: 800, status: "Paid" }, { label: "Final installment", due: "2026-12-20", paid_on: null, amount: 798, status: "Due" }],
      next: { label: "Final installment", due: "2026-12-20", amount: 798 }, pay: { zelle: billCfg().zelle_email, payee: billCfg().check_payee, portal: PORTAL_URL }, payment: { amount: 800, label: "First installment", method: "Card via Stripe", date: "2026-11-29", ref: "SAMPLE-TXN", by: "Sample staff" } } }, "view"); };
}

/* ---------------- Payment requests & online card payments (Billing part 3) ----------------
   Staff send a secure payment link by email or Quo SMS (or copy it). The student enters their own card details on Stripe's
   form; the payment is recorded only when Stripe's signed webhook confirms it (billing Edge Function). */
S.requests = [];
async function billCall(path, body, method) {
  const { data } = await sb.auth.getSession();
  const res = await fetch(CFG.supabaseUrl + "/functions/v1/billing/" + path, { method: method || (body ? "POST" : "GET"), headers: { "Content-Type": "application/json", Authorization: "Bearer " + (data.session && data.session.access_token), apikey: CFG.supabaseKey }, body: body ? JSON.stringify(body) : undefined });
  let j = {}; try { j = await res.json(); } catch (e) {}
  if (!res.ok) throw new Error(j.error || "The billing helper didn't answer (" + res.status + ").");
  return j;
}
async function loadRequests() { const { data, error } = await sb.from("payment_requests").select("*").order("id"); S.requests = error ? [] : data; S.requestsMissing = !!error; refreshBillTab(); }
const REQ_TONE = { open: ["due", "Waiting for payment"], paid: ["ok", "Paid"], cancelled: ["off", "Cancelled"], expired: ["off", "Expired"] };
function reqStatus(r) { return r.status === "open" && new Date(r.expires_at) < new Date() ? "expired" : r.status; }
function reqUrl(r) { return PORTAL_URL + "pay/?t=" + r.token; }
function requestForm(s0, inline) {
  return `<div class="rp-form${inline ? " inline" : ""}" id="rq">
    ${s0 ? `<p class="rp-who"><b>${esc(s0.first_name + " " + s0.last_name)}</b> · Outstanding ${money2(acctOf(s0).balance)}</p>` : `<div class="f w"><label for="rq-stu">Student</label><input id="rq-stu" list="rq-list" placeholder="Start typing a name or Student ID" autocomplete="off"><datalist id="rq-list">${S.students.filter(x => !x.withdrawn && !x.dropped).slice().sort((a, b) => a.last_name.localeCompare(b.last_name)).map(x => `<option value="${esc(x.last_name + ", " + x.first_name + (x.student_code ? " · " + x.student_code : ""))}">`).join("")}</datalist></div>`}
    <div id="rq-stages" class="checks"></div>
    <div class="fg">${field("rq-desc", "Payment description", "", "text", "w")}${field("rq-amt", "Amount", "", "number")}${field("rq-due", "Due date", "", "date")}</div>
    <div class="checks"><label class="chk"><input type="checkbox" id="rq-email" checked>Email</label><label class="chk"><input type="checkbox" id="rq-sms"${pageAllowed("comms") ? " checked" : " disabled"}>Quo SMS</label></div>
    <p class="small-note">Secure checkout: the student enters their own card details on Stripe's page. The link works for 30 days and is checked against their balance when they pay.</p>
    <div class="actions"><button class="primary" type="button" id="rq-send">Send Payment Request</button><button class="ghost" type="button" id="rq-copy">Copy Payment Link</button>${inline ? `<button class="ghost" type="button" id="rq-cancel">Cancel</button>` : ""}<span class="err" id="rq-err" hidden></span></div></div>`;
}
function wireRequestForm(s0, done) {
  const who = () => s0 || (() => { const v = ($("rq-stu").value || "").trim().toLowerCase(); return S.students.find(x => (x.last_name + ", " + x.first_name + (x.student_code ? " · " + x.student_code : "")).toLowerCase() === v) || null; })();
  const sync = () => { const ks = [...document.querySelectorAll(".rq-k:checked")], s = who();
    $("rq-amt").value = ks.reduce((t, c) => t + num(c.dataset.open), 0) || ""; $("rq-due").value = ks.map(c => c.dataset.due).filter(Boolean).sort()[0] || "";
    $("rq-desc").value = s ? schedOf(s).filter(x => ks.some(c => c.value === x.k)).map(x => x.label).join(" + ") : ""; };
  const draw = () => { const s = who(), box = $("rq-stages"); if (!s) { box.innerHTML = `<p class="small-note">Choose a student to see what they owe.</p>`; return; }
    const open = schedOf(s).filter(x => x.open > 0);
    box.innerHTML = open.length ? open.map((x, i) => `<label class="chk"><input type="checkbox" class="rq-k" value="${x.k}" data-open="${x.open}" data-due="${x.due || ""}"${i === 0 ? " checked" : ""}>${esc(x.label)} ${money2(x.open)}${x.due ? " · due " + fmtDate(x.due, false) : ""}</label>`).join("") : `<p class="small-note">${esc(s.first_name)} has nothing left to pay.</p>`;
    box.querySelectorAll(".rq-k").forEach(c => c.onchange = sync); sync(); };
  if ($("rq-stu")) $("rq-stu").onchange = draw; draw();
  if ($("rq-cancel")) $("rq-cancel").onclick = () => done(null);
  const make = async () => {
    const err = $("rq-err"), fail = m => { err.hidden = false; err.textContent = m; return null; };
    const s = who(); if (!s) return fail("Choose the student from the list.");
    const amt = Math.round(num($("rq-amt").value) * 100) / 100, bal = acctOf(s).balance;
    if (!(amt > 0)) return fail("Enter the amount."); if (amt > bal + 0.005) return fail(`That's more than ${s.first_name}'s balance of ${money2(bal)}.`);
    err.hidden = true;
    const r = await billCall("request", { student_id: s.id, amount: amt, description: $("rq-desc").value.trim(), stages: [...document.querySelectorAll(".rq-k:checked")].map(c => c.value), due_date: $("rq-due").value || null });
    upsertLocal(S.requests, r.request); return { s, r, url: r.url, amt };
  };
  $("rq-copy").onclick = async () => { const b = $("rq-copy"); b.disabled = true; try { const x = await make(); if (x) { try { await navigator.clipboard.writeText(x.url); toast("Payment link copied. It works for 30 days."); } catch (e) { await askText({ title: "Copy this payment link", label: "Payment link", value: x.url, rows: 2, required: false, ok: "Done", cancel: "Close" }); } done(x.r.request); } } catch (e) { $("rq-err").hidden = false; $("rq-err").textContent = e.message; } b.disabled = false; };
  $("rq-send").onclick = async () => {
    const email = $("rq-email").checked, sms = $("rq-sms").checked, b = $("rq-send");
    if (!email && !sms) { $("rq-err").hidden = false; $("rq-err").textContent = "Tick Email or Quo SMS, or use Copy Payment Link."; return; }
    const s = who(); if (s && email && !s.email) { $("rq-err").hidden = false; $("rq-err").textContent = "This student has no email address. Untick Email or add one."; return; }
    if (s && sms && !s.phone) { $("rq-err").hidden = false; $("rq-err").textContent = "This student has no phone number. Untick Quo SMS or add one."; return; }
    b.disabled = true; b.textContent = "Sending…";
    try {
      const x = await make(); if (!x) { b.disabled = false; b.textContent = "Send Payment Request"; return; }
      const due = $("rq-due").value ? " Due " + longDay2($("rq-due").value) + "." : "", sent = [];
      if (email) { await mailCall("send", { messages: [{ to: x.s.email, subject: `Payment request: ${money2(x.amt)} - CAL ACE Nursing Academy`, student_id: x.s.id, kind: "manual",
        html: `<p>Hi ${esc(x.s.first_name)},</p><p>This is a payment request for <b>${esc($("rq-desc").value.trim() || "your tuition")}</b>: <b>${money2(x.amt)}</b>.${esc(due)}</p><p><a href="${esc(x.url)}" style="display:inline-block;background:#0D9488;color:#fff;padding:10px 18px;border-radius:8px;text-decoration:none;font-weight:bold">Pay ${money2(x.amt)} securely</a></p><p>You'll enter your card details on Stripe's secure page. You can also pay by Zelle to ${esc(billCfg().zelle_email || "payment@calacenursingacademy.com")} or with cash or check at the office.</p><p>CAL ACE Nursing Academy</p>` }] }); sent.push("email"); }
      if (sms) { await commsCall("sms", { student_id: x.s.id, text: `Hi ${x.s.first_name}, this is CAL ACE Nursing Academy. Your payment of ${money2(x.amt)} for ${$("rq-desc").value.trim() || "tuition"}${due ? " is due " + longDay2($("rq-due").value) : ""}. Pay securely here: ${x.url}` }); sent.push("Quo SMS"); }
      const { data } = await sb.from("payment_requests").update({ sent_via: sent.join(", "), sent_at: new Date().toISOString() }).eq("id", x.r.request.id).select().single(); if (data) upsertLocal(S.requests, data);
      toast(`Payment request for ${money2(x.amt)} sent to ${x.s.first_name} by ${sent.join(" and ")}.`); done(x.r.request);
    } catch (e) { $("rq-err").hidden = false; $("rq-err").textContent = e.message; b.disabled = false; b.textContent = "Send Payment Request"; }
  };
}
function openRequestDrawer(s) {
  $("layer").innerHTML = `<div class="scrim" data-close="1"></div><div class="drawer" role="dialog" aria-modal="true" aria-labelledby="dh-title">
    <div class="dh"><div><h2 id="dh-title">Request Payment</h2><p>Sends a secure Stripe payment link. Card details are never entered in the tracker.</p></div><button class="x" type="button" data-close="1" aria-label="Close">×</button></div>
    <div class="db">${requestForm(s, false)}</div></div>`;
  wireRequestForm(s, r => { if (r) closeDrawer(); });
}
function requestsTable(list) {
  if (!list.length) return `<p class="small-note">No payment links yet.</p>`;
  return `<table class="ledger-table"><thead><tr><th>Created</th><th>Description</th><th class="num">Amount</th><th>Status</th><th>Sent</th><th></th></tr></thead><tbody>
    ${list.map(r => { const st = reqStatus(r); return `<tr><td>${esc(fmtDate(String(r.created_at).slice(0, 10)))}</td><td>${esc(r.description)}${r.due_date ? `<small>Due ${esc(fmtDate(r.due_date))}</small>` : ""}</td><td class="num">${money2(r.amount)}</td>
      <td><span class="pill ${REQ_TONE[st][0]}">${REQ_TONE[st][1]}</span></td><td><small>${esc(r.sent_via || "Link copied")}</small></td>
      <td>${st === "open" ? `<span class="doc-acts"><button class="lnk" type="button" data-rqcopy="${r.id}">Copy link</button>${can("payments", 2) ? `<button class="lnk red" type="button" data-rqx="${r.id}">Cancel</button>` : ""}</span>` : ""}</td></tr>`; }).join("")}</tbody></table>`;
}
function wireRequests(root) {
  root.querySelectorAll("[data-rqcopy]").forEach(b => b.onclick = async () => { const r = S.requests.find(x => x.id === +b.dataset.rqcopy); try { await navigator.clipboard.writeText(reqUrl(r)); toast("Payment link copied."); } catch (e) { await askText({ title: "Copy this payment link", label: "Payment link", value: reqUrl(r), rows: 2, required: false, ok: "Done", cancel: "Close" }); } });
  root.querySelectorAll("[data-rqx]").forEach(b => b.onclick = async () => { if (!(await askConfirm({ title: "Cancel this payment link?", text: "The student won't be able to pay with it.", ok: "Cancel link", cancel: "Keep it", danger: true }))) return;
    try { await billCall("cancel-request", { id: +b.dataset.rqx }); const r = S.requests.find(x => x.id === +b.dataset.rqx); if (r) r.status = "cancelled"; refreshBillTab(); toast("Payment link cancelled."); } catch (e) { toast(e.message); } });
}

/* ---------------- Chat (LMS Part 8; the UI lives in assets/chat.js, shared with the Student Portal) ---------------- */
const BASE_TITLE = document.title;
function startChat() {
  if (!window.CalaceChat) return;
  CalaceChat.init({ sb, onUnread: n => { S.chatUnread = n; lmsBadge(); } });
}
// The LMS menu item and the tab title count unread chat messages plus unread school email.
function lmsBadge() {
  // Sidebar badge and tab title count chat only: the shared mailbox keeps a large unread backlog in Gmail, which
  // would keep the badge lit and hide new chat. Email unread shows on the LMS Inbox card and inside Inbox.
  const n = +S.chatUnread || 0;
  const ct = $("lms-ct"); if (ct) { ct.textContent = n ? (n > 99 ? "99+" : String(n)) : ""; ct.classList.toggle("warn", !!n); ct.title = n ? `${n} unread chat` : ""; }
  document.title = n ? `(${n > 99 ? "99+" : n}) ${BASE_TITLE}` : BASE_TITLE;
  if (S.page === "lms") renderLms();
}

/* ---------------- Inbox (LMS Part 9; the UI lives in assets/inbox.js, email goes through the "inbox" Edge Function) ---------------- */
async function inboxCall(path, body, method) {
  const { data } = await sb.auth.getSession();
  const res = await fetch(CFG.supabaseUrl + "/functions/v1/inbox/" + path, { method: method || "POST", headers: { "Content-Type": "application/json", Authorization: "Bearer " + (data.session && data.session.access_token), apikey: CFG.supabaseKey }, body: method === "GET" ? undefined : JSON.stringify(body || {}) });
  let j = {}; try { j = await res.json(); } catch (e) {}
  if (!res.ok) throw new Error(j.error || "Inbox didn't answer (" + res.status + ").");
  return j;
}
function startInbox() {
  if (!window.CalaceInbox) return;
  CalaceInbox.init({ call: inboxCall, onUnread: n => { S.inboxUnread = n; lmsBadge(); }, connect: p => { try { sessionStorage.setItem("calace.afterGoogle", "inbox"); } catch (e) {} connectDrive(p); }, openStudent: id => { if (S.students.some(x => x.id === id)) openDrawer(id); else toast("That student isn't in the tracker's list."); },
    isAdmin: isAdmin(), ask: askConfirm, prompt: askText }).catch(() => {});
}
function renderInbox() {
  const w = $("wrap"); if (!w || S.page !== "inbox") return;
  if (!window.CalaceInbox) { w.innerHTML = `<div class="empty"><h3>Inbox didn't load</h3><p>Reload the page and try again.</p></div>`; return; }
  if (S.inboxOn && $("inbox-host")) return;
  w.innerHTML = `<div class="inbox-page" id="inbox-host"></div>`;
  CalaceInbox.mount($("inbox-host")); S.inboxOn = true;
}
function renderChat() {
  const w = $("wrap"); if (!w || S.page !== "chat") return;
  if (!window.CalaceChat) { w.innerHTML = `<div class="empty"><h3>Chat didn't load</h3><p>Reload the page and try again.</p></div>`; return; }
  if (S.chatOn && $("chat-host")) return;   // already showing: Chat keeps itself up to date
  w.innerHTML = `<div class="chat-page" id="chat-host"></div>`;
  CalaceChat.mount($("chat-host")); S.chatOn = true;
}
function renderMain() {
  if (S.page !== "chat" && S.chatOn && window.CalaceChat) { CalaceChat.unmount(); S.chatOn = false; }
  if (S.page !== "inbox" && S.inboxOn && window.CalaceInbox) { CalaceInbox.unmount(); S.inboxOn = false; } if (S.page === "schedule") renderSchedule(); else if (S.page === "home") renderHome(); else if (S.page === "templates") renderTemplates(); else if (S.page === "export") renderExport(); else if (S.page === "classes") renderClasses(); else if (S.page === "portal") renderPortal(); else if (S.page === "comms") renderComms(); else if (S.page === "billing") renderBilling(); else if (S.page === "attendance") renderAttendance(); else if (S.page === "lms") renderLms(); else if (S.page === "workspace") renderWorkspace(); else if (S.page === "materials") renderMaterials(); else if (S.page === "grades") renderGrades(); else if (S.page === "members") renderMembers(); else if (S.page === "chat") renderChat(); else if (S.page === "inbox") renderInbox(); else if (S.page === "library") renderLibrary(); else if (S.page === "classrooms") renderClassrooms(); else if (S.page === "classroom") renderClassroom(); else if (S.page === "lprogram") renderLProgram(); else if (S.page === "staff") renderStaff(); else if (S.page === "leads") renderLeads(); else if (S.page === "log") renderLog(); else if (S.page === "drive") renderDrive(); else if (S.page === "other") renderOther(); else renderGrid(); updateSelBar(); }
function render() {
  if (S.me && !pageAllowed(S.page)) {   // a page this person can't open: go to the first one they can
    const first = ["home", "students", "schedule", "leads", "other", "overview", "log", "staff", "classes", "portal", "templates", "export"].find(pageAllowed);
    if (first) S.page = first; else { $("wrap").innerHTML = `<div class="empty"><h3>No pages to show yet</h3><p>Your account doesn't have access to any part of the tracker. Ask an admin to set your permissions.</p></div>`; renderRail(); return; }
  }
  const ctx = S.page + ":" + (S.page === "students" ? S.program : S.page === "other" ? S.other : "");
  if (ctx !== S.selCtx) { S.sel.clear(); S.selCtx = ctx; }   // ticks belong to one list
  if (S.page === "students" || S.page === "other") S.stuLast = S.page;
  renderRail(); renderHeader(); updateFiltBtn(); renderMain();
}

/* ---------------- Writes ---------------- */
let toastTimer = null;
function toast(msg, undo) {
  const L = $("toast-layer"); clearTimeout(toastTimer);
  L.innerHTML = `<div class="toast"><span></span>${undo ? '<button type="button" id="undo">Undo</button>' : ""}</div>`;
  L.querySelector("span").textContent = msg;
  if (undo) $("undo").onclick = () => { L.innerHTML = ""; undo(); };
  toastTimer = setTimeout(() => { L.innerHTML = ""; }, 6000);
}
/* In-app confirm / reason boxes (replace the browser's confirm() and prompt()) */
function askBox(o) {
  return new Promise(resolve => {
    const prev = document.activeElement, wrap = document.createElement("div");
    wrap.className = "ask-layer";
    const lines = String(o.text || "").split("\n").filter(Boolean).map(t => `<p>${esc(t)}</p>`).join("");
    wrap.innerHTML = `<div class="ask-scrim"></div><div class="ask-box" role="alertdialog" aria-modal="true" aria-labelledby="ask-t" aria-describedby="ask-d">
      <h3 id="ask-t">${esc(o.title || "Are you sure?")}</h3><div id="ask-d" class="ask-text">${lines}</div>
      ${o.input ? `<label class="ask-field"><span>${esc(o.label || "Reason")}</span><textarea rows="${o.rows || 3}" placeholder="${esc(o.placeholder || "")}">${esc(o.value || "")}</textarea></label><p class="err ask-err" hidden></p>` : ""}
      <div class="ask-actions"><button type="button" class="ghost" data-a="no">${esc(o.cancel || "Cancel")}</button><button type="button" class="primary${o.danger ? " ask-danger" : ""}" data-a="ok">${esc(o.ok || "OK")}</button></div></div>`;
    document.body.appendChild(wrap);
    const box = wrap.querySelector(".ask-box"), ta = wrap.querySelector("textarea"), err = wrap.querySelector(".ask-err");
    const done = v => { document.removeEventListener("keydown", key, true); wrap.remove(); if (prev && prev.focus) try { prev.focus(); } catch (e) {} resolve(v); };
    const ok = () => {
      if (!o.input) return done(true);
      const v = ta.value.trim();
      if (o.required !== false && !v) { err.textContent = o.need || "Add a reason to continue."; err.hidden = false; ta.focus(); return; }
      done(v);
    };
    const key = e => {
      if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); done(o.input ? null : false); }
      else if (e.key === "Enter" && (!ta || o.rows === 1 || e.ctrlKey || e.metaKey)) { e.preventDefault(); e.stopPropagation(); ok(); }
      else if (e.key === "Tab") { const f = [...box.querySelectorAll("textarea,button")]; const i = f.indexOf(document.activeElement); if (e.shiftKey && i <= 0) { e.preventDefault(); f[f.length - 1].focus(); } else if (!e.shiftKey && i === f.length - 1) { e.preventDefault(); f[0].focus(); } }
    };
    document.addEventListener("keydown", key, true);
    wrap.querySelector('[data-a="no"]').onclick = () => done(o.input ? null : false);
    wrap.querySelector(".ask-scrim").onclick = () => done(o.input ? null : false);
    wrap.querySelector('[data-a="ok"]').onclick = ok;
    if (ta) ta.oninput = () => { err.hidden = true; };
    (ta || wrap.querySelector('[data-a="ok"]')).focus();
  });
}
const askConfirm = o => askBox(typeof o === "string" ? { text: o } : o);
const askText = o => askBox({ ...(typeof o === "string" ? { text: o } : o), input: true });
async function updateStudent(id, patch) {
  S.localTouch[id] = Date.now();
  const s = S.students.find(x => x.id === id); const before = { ...s };
  Object.assign(s, patch); render();
  const { data, error } = await sb.from("students").update(patch).eq("id", id).select().single();
  if (error) { Object.assign(s, before); render(); throw error; }
  upsertLocal(S.students, data); return data;
}
async function addPayments(rows) {
  rows.forEach(r => S.localTouch[r.student_id] = Date.now());
  const { data, error } = await sb.from("payments").insert(rows).select();
  if (error) throw error;
  data.forEach(r => upsertLocal(S.payAll, r)); syncPays(); render(); refreshLedger(); refreshBillTab(); return data;
}
async function removePayments(ids) {
  const rows = S.payAll.filter(p => ids.includes(p.id));
  rows.forEach(r => S.localTouch[r.student_id] = Date.now());
  const { error } = await sb.from("payments").delete().in("id", ids);
  if (error) throw error;
  ids.forEach(id => removeLocal(S.payAll, id)); syncPays(); render(); refreshLedger(); refreshBillTab(); return rows;
}
function strip(r) { const { id, created_at, created_by, ...rest } = r; return rest; }

/* ---------------- Payment popover ---------------- */
let popCtx = null;
function closePop() { $("pop-layer").innerHTML = ""; popCtx = null; }
function openPayPop(btn, s, k) {
  closePop();
  const due = num(plan(s)[k]), paid = paidFor(s, k), name = lab(STAGES, k), full = paid >= due, lp = lastPay(s, k);
  popCtx = { id: s.id, k };
  const status = full ? `Paid ${money(paid)}${lp && lp.method ? " by " + methodName(lp.method) : ""}${lp && lp.paid_on ? " on " + fmtDate(lp.paid_on) : ""}`
    : paid > 0 ? `${money(paid)} of ${money(due)} paid. Record the rest below.` : `${money(due)} due. Choose how it was paid.`;
  $("pop-layer").innerHTML = `<div class="pop" role="dialog" aria-label="${esc(name)} payment">
    <h4>${esc(name)}, ${esc(s.first_name)} ${esc(s.last_name)}</h4>
    <p>${esc(status)}</p>
    ${full ? "" : `<div class="meths" role="group" aria-label="Payment method">${METHODS.map(([m, l, c]) => `<button type="button" data-pm="${m}">${c}<small>${l}</small></button>`).join("")}</div>
    <div class="prow"><label for="pop-amt">Amount</label><input id="pop-amt" type="number" min="1" step="1" value="${Math.max(0, due - paid)}">
      <label for="pop-date">Date</label><input id="pop-date" type="date" value="${ISO_TODAY}"></div>`}
    <div class="pfoot">${full ? `<button type="button" class="lnk red" id="pop-unpaid">Mark unpaid</button>` : "<span></span>"}<button type="button" class="lnk" id="pop-details">All payments</button></div>
  </div>`;
  const pop = $("pop-layer").firstElementChild, r = btn.getBoundingClientRect(), w = pop.offsetWidth, h = pop.offsetHeight;
  let left = Math.min(Math.max(16, r.left + r.width / 2 - w / 2), window.innerWidth - w - 16);
  let top = r.bottom + 8; if (top + h > window.innerHeight - 16) top = Math.max(16, r.top - h - 8);
  pop.style.left = left + "px"; pop.style.top = top + "px";
  (pop.querySelector("[data-pm]") || pop.querySelector("button")).focus();
}
async function popAction(t) {
  const s = S.students.find(x => x.id === popCtx.id), k = popCtx.k; if (!s) { closePop(); return; }
  const name = lab(STAGES, k), who = s.first_name + " " + s.last_name;
  if (t.dataset.pm) {
    const amt = num($("pop-amt").value), date = $("pop-date").value || ISO_TODAY;
    if (amt <= 0) { shake($("pop-amt")); $("pop-amt").focus(); return; }
    closePop();
    try {
      const rows = await addPayments([{ student_id: s.id, stage: k, amount: amt, method: t.dataset.pm, paid_on: date, source: "manual" }]);
      maybePromo(s, k, amt);
      toast(`${name} recorded for ${who}: ${money(amt)}, ${methodCode(t.dataset.pm)}-${shortDate(date)}`, () => removePayments(rows.map(r => r.id)).then(() => toast("Payment removed. Both changes are in the log.")).catch(e => toast(errText(e))));
    } catch (e) { toast(errText(e)); }
    return;
  }
  if (t.id === "pop-unpaid") {
    closePop();
    const ids = S.payments.filter(p => p.student_id === s.id && p.stage === k).map(p => p.id);
    try {
      const gone = await removePayments(ids);
      toast(`${name} marked unpaid for ${who}`, () => addPayments(gone.map(strip)).then(() => toast("Payment restored. Both changes are in the log.")).catch(e => toast(errText(e))));
    } catch (e) { toast(errText(e)); }
    return;
  }
  if (t.id === "pop-details") { const id = s.id; closePop(); openDrawer(id, "pay"); }
}
function maybePromo(s, stage, amt) {
  // Blueprint rule: a Hybrid student whose $50 registration is recorded moves to the Promo $50 plan.
  if (s.program === "hybrid" && s.pay_plan === "standard" && stage === "registration" && amt === 50) {
    updateStudent(s.id, { pay_plan: "promo_50" }).then(() => toast(`${s.first_name}'s pay plan changed to Promo $50 because the registration was $50.`)).catch(() => {});
  }
}

/* ---------------- Student card ---------------- */
let draftId = null, drawerTab = "profile";
function field(id, label, val, type = "text", cls = "") { return `<div class="f ${cls}"><label for="${id}">${label}</label><input id="${id}" type="${type}" value="${esc(val)}"></div>`; }
function sel(id, label, val, options, cls = "") { return `<div class="f ${cls}"><label for="${id}">${label}</label><select id="${id}">${options.map(o => { const [v, l] = Array.isArray(o) ? o : [o, o]; return `<option value="${esc(v)}"${String(v) === String(val ?? "") ? " selected" : ""}>${esc(l)}</option>`; }).join("")}</select></div>`; }
function chk(id, label, on) { return `<label class="chk"><input type="checkbox" id="${id}"${on ? " checked" : ""}>${esc(label)}</label>`; }
function cohortOptions(program, current) {
  return S.cohorts.filter(c => c.program === program && (!c.archived || c.id === current))
    .map(c => [c.id, fmtDate(c.start_date) + (c.open ? "" : " (closed)")]);
}
function siteOptions(program, cohortId, schedule, current) {
  let list;
  if (program === "in_person") list = S.sites.filter(x => x.kind === "in_person");
  else list = S.sites.filter(x => x.kind !== "in_person" && S.cohortSites.some(cs => cs.site_id === x.id && String(cs.cohort_id) === String(cohortId) && cs.availability !== "off" && (!schedule || cs.availability === "both" || cs.availability === schedule)));
  const cur = S.sites.find(x => String(x.id) === String(current));
  if (cur && !list.includes(cur)) list = list.concat(cur);
  return [["", list.length ? "Choose a site" : "No site open for this start date and schedule"]].concat(list.map(x => [x.id, x.short_name + (x.city ? ", " + x.city : "")]));
}
// CNA Hybrid from the January 2027 classes on: clinicals can be with a later class (finished within 1 year of the theory
// start) or chosen later. students.cohort_id stays the theory class; clinical_cohort_id / clinical_later say where clinicals are.
const FLEX_FROM = "2027-01-01";
function clinOf(s) { return s.clinical_later ? null : S.cohorts.find(c => c.id === (s.clinical_cohort_id || s.cohort_id)) || null; }
function clinSplit(s) { return s.program === "hybrid" && (s.clinical_later || (!!s.clinical_cohort_id && s.clinical_cohort_id !== s.cohort_id)); }
function clinVal(s) { return s.clinical_later ? "later" : String(s.clinical_cohort_id || s.cohort_id || ""); }
function clinOptions(theoryId, sched, current) {
  const c = S.cohorts.find(x => String(x.id) === String(theoryId));
  if (!c) return [["", "Choose a theory start date first"]];
  const limit = String(+c.start_date.slice(0, 4) + 1) + c.start_date.slice(4);
  const list = S.cohorts.filter(k => k.program === "hybrid" && k.id !== c.id && (String(k.id) === String(current) || (!k.archived && k.start_date > c.start_date && cohortEnd(k, sched) <= limit)));
  return [[c.id, `Same class (${fmtDate(c.start_date)})`]].concat(list.map(k => [k.id, `With the ${fmtDate(k.start_date)} class (ends ${fmtDate(cohortEnd(k, sched))})`]), [["later", "Not chosen yet"]]);
}
function blankStudent() {
  return { program: S.program, pay_plan: S.program === "in_person" ? "in_person" : "promo_50", first_name: "", last_name: "", schedule: "weekday" };
}
function openDrawer(id, focus) {
  const s = id ? S.students.find(x => x.id === id) : blankStudent();
  if (!s) return;
  draftId = id || null; drawerTab = focus === "history" ? "history" : focus === "comms" && pageAllowed("comms") ? "comms" : focus === "billing" && pageAllowed("billing") ? "billing" : "profile";
  const isNew = !id, a = id ? assess(s) : null, c = id ? cohortOf(s) : null;
  $("layer").innerHTML = `<div class="scrim" data-close="1"></div>
  <div class="drawer" role="dialog" aria-modal="true" aria-labelledby="dh-title">
    <div class="dh"><div><h2 id="dh-title">${isNew ? "New student" : esc(s.first_name + " " + s.last_name)}</h2>
      <p>${isNew ? "Fill in what you have now. Everything can be changed later." : `${esc(s.student_code || "No Student ID")} · ${esc(lab(PROGRAMS, s.program))}${c ? ", starts " + fmtDate(c.start_date) : ""}${clinSplit(s) ? (s.clinical_later ? ", clinicals not chosen yet" : clinOf(s) ? ", clinicals with the " + fmtDate(clinOf(s).start_date) + " class" : "") : ""} · <span class="pill ${a.tone}">${a.text}</span>`}</p></div>
      ${!isNew && s.auth_user_id && S.chatUnread !== undefined ? `<button class="ghost dh-chat" type="button" id="dh-chat" title="Open this student's support chat">Message</button>` : ""}<button class="x" type="button" data-close="1" aria-label="Close">×</button></div>
    ${isNew ? "" : `<div class="dtabs" role="tablist"><button type="button" role="tab" data-dtab="profile" aria-selected="${drawerTab === "profile"}">Profile</button><button type="button" role="tab" data-dtab="history" id="hist-tab" aria-selected="${drawerTab === "history"}">History</button>${pageAllowed("comms") ? `<button type="button" role="tab" data-dtab="comms" aria-selected="${drawerTab === "comms"}">Communications</button>` : ""}${pageAllowed("billing") ? `<button type="button" role="tab" data-dtab="billing" aria-selected="${drawerTab === "billing"}">Billing</button>` : ""}</div>`}
    <form class="db" id="sf" autocomplete="off"${drawerTab !== "profile" ? " hidden" : ""}>
      <section><h3>Student</h3><div class="fg">
        ${field("f-first", "First name", s.first_name)}${field("f-last", "Last name", s.last_name)}
        ${field("f-email", "Email (portal login)", s.email, "email", "w")}
        ${field("f-phone", "Phone", s.phone, "tel")}${field("f-dob", "Date of birth", s.date_of_birth, "date")}
        ${field("f-address", "Address", s.address, "text", "w")}
        ${sel("f-gender", "Gender", s.gender || "", ["", "Female", "Male", "Non-binary", "Prefer not to say"])}
        ${field("f-code", "Student ID", s.student_code || "")}
        ${field("f-emname", "Emergency contact", s.emergency_name)}${field("f-emphone", "Emergency phone", s.emergency_phone, "tel")}
        ${field("f-english", "English assessment (e.g. 15/15)", s.english_score || "")}
        ${sel("f-oasys", "OASYS", s.oasys_status || "", OASYS.map(o => [o, o || "Not set"]))}
        ${field("f-referral", "How they heard about CAL ACE", s.referral_source || "")}
      </div>
      ${s.guardian_name || s.guardian_phone || (s.date_of_birth && isMinor(s)) ? `<h3 style="margin-top:14px">Parent or guardian <small>Students under 18</small></h3><div class="fg">
        ${field("f-gname", "Name", s.guardian_name || "")}${field("f-grel", "Relationship", s.guardian_relationship || "")}
        ${field("f-gphone", "Phone", s.guardian_phone || "", "tel")}${field("f-gemail", "Email", s.guardian_email || "", "email")}</div>` : ""}
      ${s.signup_source ? `<p class="small-note">${esc(s.signup_source)}: signed up ${esc(fmtDate(String(s.created_at || "").slice(0, 10)))}${s.has_ssn ? ". Confirmed they have a Tax ID or SSN" : ""}${s.auth_user_id ? ". Created a student portal password" : ""}.</p>` : ""}
      </section>

      <section><h3>Enrollment</h3><div class="fg">
        ${sel("f-program", "Program", s.program, PROGRAMS)}
        ${sel("f-plan", "Pay plan", s.pay_plan, planOptions())}
        ${sel("c-cohort", s.program === "hybrid" ? "Theory start date" : "Start date", s.cohort_id || "", [["", "Choose a start date"]].concat(cohortOptions(s.program, s.cohort_id)))}
        ${sel("c-sched", "Schedule", s.schedule || "weekday", [["weekday", "Weekday"], ["weekend", "Weekend"]])}
        ${sel("c-clin", "Clinicals", clinVal(s), clinOptions(s.cohort_id, s.schedule || "weekday", s.clinical_cohort_id), "w")}
        ${sel("f-site", "Clinical site", s.site_id || "", s.clinical_later ? [["", "Not chosen yet"]] : siteOptions(s.program, (clinOf(s) || {}).id || s.cohort_id, s.schedule, s.site_id), "w")}
      </div>
      <div class="checks" style="margin-top:10px">${chk("f-orientation", "Attended orientation", s.orientation)}${chk("f-waitlist", "On the waitlist", s.waitlist)}${chk("f-withdrawn", "Withdrawn (locks portal)", s.withdrawn)}${chk("f-dropped", "Dropped (locks portal)", s.dropped)}</div></section>

      ${isNew ? "" : `<section id="sec-pay"><h3>Payments <small>Saved as soon as you add or remove one</small></h3><div id="ledger-box"></div></section>`}

      ${isNew || !(can("templates") || can("leads", 2)) ? "" : `<section id="sec-mail"><h3>Emails <small>Opens the email filled in for this student so you can check it, then send</small></h3><div class="pe-row" id="pe-box"></div></section>`}

      ${isNew ? "" : `<section id="sec-docs"><h3>Documents <small>PDF or photo, up to 10 MB. Uploading ticks the requirement.</small></h3><div id="docs-box"></div></section>`}

      ${isNew ? "" : `<section id="sec-283b"><h3>Final 283B <small>The school-signed 283B. An admin releases it to the Student Portal once the student has finished.</small></h3><div id="c283-box"></div></section>`}

      <section><h3>Requirements <small>Needed before clinicals, except skills</small></h3>
        <div class="checks">${REQS.map(([k, l]) => chk("r-" + k, l, s[k])).join("")}${chk("r-waiver_minor", "Minor waiver", s.waiver_minor)}${isSac(s) || s.covid_vaccine ? chk("r-covid_vaccine", "Covid vaccination (American River)", s.covid_vaccine) : ""}</div></section>

      <section><h3>Attendance and exams</h3>
        <div class="checks">${[...ATT, ...EXAMS].map(([k, l]) => chk("r-" + k, l, s[k])).join("")}${chk("r-evaluation", "Course evaluation", s.evaluation)}</div></section>

      <section id="sec-notes"><h3>Notes ${s.notes_by ? `<small>Last written by ${esc(s.notes_by)}</small>` : ""}</h3>
        <div class="f"><label for="f-notes">Pickups, discounts, schedule requests, anything staff should know</label><textarea id="f-notes">${esc(s.notes || "")}</textarea></div></section>
    </form>
    <div class="db" id="hist"${drawerTab === "history" ? "" : " hidden"}></div>
    <div class="db cm" id="comms"${drawerTab === "comms" ? "" : " hidden"}></div>
    <div class="db bill" id="billtab"${drawerTab === "billing" ? "" : " hidden"}></div>
    <div class="df" id="df"${drawerTab !== "profile" ? " hidden" : ""}>
      <button class="primary" type="button" id="save">${isNew ? "Add student" : "Save changes"}</button><button class="ghost" type="button" data-close="1">Cancel</button>
      ${isNew ? "" : `<button class="danger" type="button" id="del">Delete student</button>`}
      <span class="err" id="save-err" hidden></span>
    </div>
  </div>`;
  // Hybrid: the Clinicals choice (same class, a later class within 1 year, or not chosen yet) decides which sites are offered.
  const refreshClin = () => {
    const box = $("c-clin"), hy = $("f-program").value === "hybrid", cur = box.value;
    box.closest(".f").hidden = !hy;
    $("c-cohort").previousElementSibling.textContent = hy ? "Theory start date" : "Start date";
    if (!hy) return;
    const opts = clinOptions($("c-cohort").value, $("c-sched").value, cur === "later" ? null : cur);
    const keep = opts.some(([v]) => String(v) === cur) ? cur : String(opts[0][0]);
    box.innerHTML = opts.map(([v, l]) => `<option value="${esc(v)}"${String(v) === keep ? " selected" : ""}>${esc(l)}</option>`).join("");
  };
  const refreshSites = () => {
    refreshClin();
    const prog = $("f-program").value, cur = $("f-site").value, cv = prog === "hybrid" ? $("c-clin").value : "";
    const opts = cv === "later" ? [["", "Not chosen yet"]] : siteOptions(prog, cv || $("c-cohort").value, $("c-sched").value, cur);
    $("f-site").outerHTML = `<select id="f-site">${opts.map(([v, l]) => `<option value="${esc(v)}"${String(v) === String(cur) ? " selected" : ""}>${esc(l)}</option>`).join("")}</select>`;
  };
  $("c-clin").closest(".f").hidden = s.program !== "hybrid";
  $("c-clin").addEventListener("change", refreshSites);
  $("f-program").addEventListener("change", e => {
    const prog = e.target.value;
    $("c-cohort").innerHTML = [["", "Choose a start date"]].concat(cohortOptions(prog, null)).map(([v, l]) => `<option value="${esc(v)}">${esc(l)}</option>`).join("");
    if (prog === "in_person") { $("f-plan").value = "in_person"; $("c-sched").value = "weekday"; }
    else if ($("f-plan").value === "in_person") $("f-plan").value = "promo_50";
    $("f-site").value = ""; refreshSites();
  });
  $("c-cohort").addEventListener("change", refreshSites);
  $("c-sched").addEventListener("change", refreshSites);
  $("sf").addEventListener("submit", e => e.preventDefault());
  $("save").onclick = saveDraft;
  if ($("del")) $("del").onclick = askDelete;
  if ($("dh-chat")) $("dh-chat").onclick = () => { closeDrawer(); S.page = "chat"; render(); CalaceChat.openSupport(s.id); };
  refreshLedger(); refreshDocs(); renderHistory(); if (id) refreshProfileMail(s);
  if (drawerTab === "comms") { CM.sid = null; renderStuComms(); return; }
  if (drawerTab === "billing") { refreshBillTab(); return; }
  if (drawerTab === "history") { setTimeout(() => $("hist-tab").focus(), 50); return; }
  const target = focus === "pay" ? $("sec-pay") : focus === "notes" ? $("sec-notes") : null;
  if (target) { target.scrollIntoView({ block: "start" }); setTimeout(() => (focus === "notes" ? $("f-notes") : target.querySelector("select,input") || target).focus(), 50); }
  else setTimeout(() => $("f-first").focus(), 50);
}
function setDrawerTab(t) {
  drawerTab = t;
  document.querySelectorAll("[data-dtab]").forEach(b => b.setAttribute("aria-selected", b.dataset.dtab === t));
  $("sf").hidden = t !== "profile"; $("df").hidden = t !== "profile"; $("hist").hidden = t !== "history";
  if ($("comms")) $("comms").hidden = t !== "comms";
  if ($("billtab")) $("billtab").hidden = t !== "billing";
  if (t === "billing") refreshBillTab();
  renderHistory();
  if (t === "comms") renderStuComms();
}
function refreshLedger() {
  const box = $("ledger-box"); if (!box || !draftId) return;
  const s = S.students.find(x => x.id === draftId); if (!s) return;
  const pl = plan(s), rows = S.payments.filter(p => p.student_id === s.id), m = moneyOf(s);
  const stagesInPlan = STAGES.filter(([k]) => num(pl[k]) > 0);
  const keep = box.querySelector("#ap-stage") ? { stage: $("ap-stage").value, amt: $("ap-amt").value, method: $("ap-method").value, date: $("ap-date").value, note: $("ap-note").value } : null;
  box.innerHTML = `<p class="plan-line"><span>Plan: <b>${esc(planName(s.pay_plan))}</b></span>${stagesInPlan.map(([k, l]) => `<span>${l} <b>${money(paidFor(s, k))}</b> of ${money(pl[k])}</span>`).join("")}<span>Balance <b>${m.balance > 0 ? money(m.balance) : "Paid in full"}</b></span></p>
   ${rows.length ? `<table class="ledger-table"><thead><tr><th>Stage</th><th class="num">Amount</th><th>Method</th><th>Date</th><th>Note</th><th></th></tr></thead><tbody>${rows.map(p => `<tr><td>${esc(stageName(p.stage))}</td><td class="num">${money(p.amount)}</td><td>${esc(methodName(p.method) || "—")}</td><td>${esc(p.paid_on ? fmtDate(p.paid_on) : "—")}</td><td>${esc(p.note || "")}</td><td><button class="rm" type="button" data-rmpay="${p.id}" aria-label="Remove this payment">Remove</button></td></tr>`).join("")}</tbody></table>` : `<p class="small-note">No payments recorded yet.</p>`}
   <div class="addpay">
     ${sel("ap-stage", "Stage", (keep && keep.stage) || (stagesInPlan.find(([k]) => paidFor(s, k) < num(pl[k])) || stagesInPlan[0] || ["registration"])[0], stagesInPlan.map(([k, l]) => [k, l]))}
     ${field("ap-amt", "Amount", keep ? keep.amt : "", "number")}
     ${sel("ap-method", "Method", keep ? keep.method : "stripe", METHODS.map(([v, l, c]) => [v, c + ", " + l]))}
     ${field("ap-date", "Date paid", keep ? keep.date : ISO_TODAY, "date")}
     ${field("ap-note", "Note or receipt number (optional)", keep ? keep.note : "", "text", "w")}
     <div class="actions"><button class="ghost" type="button" id="ap-add">Record payment</button><span class="err" id="ap-err" hidden></span></div>
   </div>`;
  if (!keep) { const st = $("ap-stage").value; $("ap-amt").value = Math.max(0, num(pl[st]) - paidFor(s, st)) || ""; }
  $("ap-stage").onchange = () => { const st = $("ap-stage").value; $("ap-amt").value = Math.max(0, num(pl[st]) - paidFor(s, st)) || ""; };
  $("ap-add").onclick = async () => {
    const amt = num($("ap-amt").value), err = $("ap-err");
    if (amt === 0) { err.hidden = false; err.textContent = "Enter the amount received. Use a negative amount for a refund."; shake($("ap-amt")); return; }
    $("ap-add").disabled = true;
    try {
      await addPayments([{ student_id: s.id, stage: $("ap-stage").value, amount: amt, method: $("ap-method").value, paid_on: $("ap-date").value || null, note: $("ap-note").value.trim() || null, source: "manual" }]);
      maybePromo(s, $("ap-stage").value, amt);
      $("ap-note").value = ""; toast(`Recorded ${money(amt)} for ${s.first_name} ${s.last_name}`);
    } catch (e) { err.hidden = false; err.textContent = errText(e); }
    finally { const b = $("ap-add"); if (b) b.disabled = false; }
  };
  box.querySelectorAll("[data-rmpay]").forEach(b => b.onclick = async () => {
    if (b.dataset.armed !== "1") { b.dataset.armed = "1"; b.textContent = "Click again to remove"; return; }
    try { const gone = await removePayments([+b.dataset.rmpay]); toast("Payment removed", () => addPayments(gone.map(strip)).catch(e => toast(errText(e)))); }
    catch (e) { toast(errText(e)); }
  });
}
/* ---------------- Documents (stored in Google Drive through the "drive" Edge Function) ---------------- */
function fileSize(n) { n = num(n); return n >= 1048576 ? (n / 1048576).toFixed(1) + " MB" : Math.max(1, Math.round(n / 1024)) + " KB"; }
function currentDoc(studentId, kind) { const r = S.files.filter(f => f.student_id === studentId && f.kind === kind && (f.drive_file_id || f.url)); return r[r.length - 1] || null; }
async function mailCall(path, body) {   // the mail function: Gmail sending
  const { data } = await sb.auth.getSession();
  const res = await fetch(CFG.supabaseUrl + "/functions/v1/mail/" + path, { method: "POST", headers: { "Content-Type": "application/json", Authorization: "Bearer " + (data.session && data.session.access_token), apikey: CFG.supabaseKey }, body: JSON.stringify(body) });
  let j = {}; try { j = await res.json(); } catch (e) {}
  if (!res.ok) throw new Error(String(j.error || "").replace(/Google Drive page/g, "Google Cloud page") || "The email helper didn't answer (" + res.status + ").");
  return j;
}
async function driveCall(path, init = {}) {
  const { data } = await sb.auth.getSession();
  const token = data.session && data.session.access_token;
  const res = await fetch(DRIVE_FN + path, { ...init, headers: { ...(init.headers || {}), Authorization: "Bearer " + token, apikey: CFG.supabaseKey } });
  if (!res.ok) {
    let msg = "The Drive helper didn't answer (" + res.status + ").";
    try { const j = await res.json(); if (j.error) msg = String(j.error).replace(/Google Drive page/g, "Google Cloud page"); } catch (e) {}
    throw new Error(msg);
  }
  return res;
}
async function loadDriveStatus() {
  try { S.drive = await (await driveCall("status")).json(); }
  catch (e) { S.drive = { configured: false, connected: false, error: e.message }; }
  refreshDocs(); if (S.page === "drive") renderDrive(); if (S.page === "templates" && !$("layer").innerHTML) renderTemplates();
}
// Payment receipts students upload from their dashboard (every one is kept). Staff record the payment itself in Payments.
function receiptsHtml(s) {
  const list = S.files.filter(f => f.student_id === s.id && f.kind === "receipt" && (f.drive_file_id || f.url)).sort((a, b) => String(b.uploaded_at).localeCompare(String(a.uploaded_at)));
  if (!list.length) return "";
  return `<div class="doc"><div class="doc__main"><b>Payment receipts</b>${list.map(f => `<span class="doc__meta"><button type="button" class="doc__name" data-docview="${f.id}" title="Open in a new tab">${esc(f.file_name || "Receipt")}</button> uploaded ${esc(fmtDate(String(f.uploaded_at).slice(0, 10)))}${f.uploaded_by ? " by " + esc(f.uploaded_by) : ""}</span>`).join("")}
    <span class="doc__meta">Check it, then record the payment in Payments above.</span></div></div>`;
}
function driveReady() { return S.drive && S.drive.connected && S.settings.drive_access && S.settings.drive_access.granted_at; }
/* ---------------- Final 283B: staff upload the school-signed copy; an admin releases it once the student has finished ---------------- */
// Same rules as the drive function's readiness() (which checks again on Release) and the Student Portal's "Your 283B".
function ready283b(s) {
  const m = moneyOf(s), miss = CLINICAL_REQS.filter(k => !s[k]).map(k => lab(REQS, k));
  const att = !s.theory_attendance && !s.clinical_attendance ? "Theory and clinical" : !s.theory_attendance ? "Theory" : !s.clinical_attendance ? "Clinical" : "";
  const items = [["Requirements", !miss.length, miss.length ? "Missing " + miss.join(", ") : ""], ["Module quizzes", !!s.quizzes, ""], ["Final exam", !!s.final_exam, ""],
    ["Attendance", !att, att ? att + " not ticked" : ""], ["Skills checklist", !!s.skills_checklist, ""], ["Payments", m.balance <= 0.005, m.balance > 0.005 ? money(m.balance) + " balance" : ""]];
  return { items, ready: !s.withdrawn && !s.dropped && items.every(i => i[1]) };
}
function docLabel(kind) { return kind === "283b_final" ? "Final 283B" : lab(DOCS, kind); }
function refresh283b() {
  const box = $("c283-box"); if (!box || !draftId) return;
  const s = S.students.find(x => x.id === draftId); if (!s) return;
  const r = ready283b(s), f = currentDoc(s.id, "283b_final"), rel = s.cert_283b_released_at, isAdmin = S.me.role === "admin";
  const busy = docBusy[s.id + "|283b_final"] || docBusy[s.id + "|release"], canUp = can("cna", 2) && driveReady();
  const status = s.withdrawn || s.dropped ? `<p class="c283-st off">This student is ${s.withdrawn ? "withdrawn" : "dropped"}, so the 283B can't be released.</p>`
    : rel ? `<p class="c283-st ok">Released to the Student Portal on ${esc(fmtDate(String(rel).slice(0, 10)))}${s.cert_283b_released_by ? " by " + esc(s.cert_283b_released_by) : ""}. The student is emailed automatically.</p>`
    : r.ready ? `<p class="c283-st go">Finished. ${f ? "Ready to release." : "Upload the school-signed 283B, then release it."}</p>`
    : `<p class="c283-st hold">Not finished yet. Release unlocks when every item is ✓.</p>`;
  box.innerHTML = `<ul class="c283-list">${r.items.map(([l, ok, d]) => `<li class="${ok ? "ok" : "no"}"><span aria-hidden="true">${ok ? "✓" : "✗"}</span>${esc(l)}${d ? ` <small>${esc(d)}</small>` : ""}</li>`).join("")}</ul>
    <div class="doc"><div class="doc__main"><b>School-signed 283B</b>
      ${busy ? `<span class="doc__meta">${esc(busy)}</span>` : f ? `<span class="doc__meta"><button type="button" class="doc__name" data-c283view="${f.id}" title="Open in a new tab">${esc(f.file_name || "File")}</button> uploaded ${esc(fmtDate(String(f.uploaded_at).slice(0, 10)))}${f.uploaded_by ? " by " + esc(f.uploaded_by) : ""}</span>` : `<span class="doc__meta">No file yet</span>`}</div>
      <div class="doc__acts"><input type="file" id="doc-in-283b_final" accept=".pdf,image/*" hidden>
        ${busy || !can("cna", 2) ? "" : `<button type="button" class="ghost doc__btn" data-c283pick${canUp ? "" : " disabled"}>${f ? "Replace" : "Upload"}</button>${f && !rel ? `<button type="button" class="rm" data-c283rm="${f.id}">Remove</button>` : ""}`}</div></div>
    ${status}
    ${isAdmin && !(s.withdrawn || s.dropped) && !busy ? (rel ? `<button type="button" class="ghost" data-c283undo>Undo release</button>`
      : `<button type="button" class="primary" data-c283rel${r.ready && f ? "" : " disabled"}>Release to student</button>`) : !isAdmin && !rel && r.ready && f ? `<p class="small-note">Ask an admin to release it.</p>` : ""}`;
  const inp = $("doc-in-283b_final"); if (inp) inp.onchange = () => { const file = inp.files[0]; inp.value = ""; if (file) uploadDoc(s, "283b_final", file); };
  box.querySelectorAll("[data-c283pick]").forEach(b => b.onclick = () => inp.click());
  box.querySelectorAll("[data-c283view]").forEach(b => b.onclick = () => viewDoc(+b.dataset.c283view));
  box.querySelectorAll("[data-c283rm]").forEach(b => b.onclick = async () => { if (b.dataset.armed !== "1") { b.dataset.armed = "1"; b.textContent = "Click again to remove"; return; } await removeDoc(+b.dataset.c283rm); });
  box.querySelectorAll("[data-c283rel]").forEach(b => b.onclick = () => release283b(s, true));
  box.querySelectorAll("[data-c283undo]").forEach(b => b.onclick = () => { if (b.dataset.armed !== "1") { b.dataset.armed = "1"; b.textContent = "Click again to hide it from the student"; return; } release283b(s, false); });
}
async function release283b(s, on) {
  docBusy[s.id + "|release"] = on ? "Releasing…" : "Undoing the release…"; refresh283b();
  try {
    const out = await (await driveCall(on ? "release-283b" : "unrelease-283b", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ student_id: s.id }) })).json();
    s.cert_283b_released_at = out.cert_283b_released_at ?? out.released_at ?? null; s.cert_283b_released_by = out.cert_283b_released_by ?? out.released_by ?? null; S.localTouch[s.id] = Date.now();
    toast(on ? `Final 283B released to ${s.first_name} ${s.last_name}. They'll get an email within 15 minutes.` : `Final 283B hidden from ${s.first_name} ${s.last_name}'s Student Portal.`);
    render();
  } catch (e) { toast((on ? "Couldn't release the 283B: " : "Couldn't undo the release: ") + e.message); }
  finally { delete docBusy[s.id + "|release"]; refresh283b(); }
}
function refreshDocs() {
  refresh283b();
  const box = $("docs-box"); if (!box || !draftId) return;
  const s = S.students.find(x => x.id === draftId); if (!s) return;
  const ready = driveReady();
  const note = !S.drive ? `<p class="small-note">Checking the Google Cloud connection…</p>`
    : ready ? "" : `<p class="small-note warn-note">Uploads are paused until Google Cloud is set up. ${S.me.role === "admin" ? `Finish the steps on the <button type="button" class="linkish-ink" data-page="drive">Google Cloud page</button>.` : "Ask an admin to finish the Google Cloud page."}</p>`;
  const folders = S.settings.drive_folders || {};
  box.innerHTML = note + DOCS.map(([kind, label]) => {
    const f = currentDoc(s.id, kind);
    const busy = docBusy[s.id + "|" + kind];
    const hasFolder = !!(folders[kind] && folders[kind].id), ok = ready && hasFolder;
    const empty = hasFolder || !ready ? "No file yet"
      : S.me.role === "admin" ? `No Drive folder chosen yet. <button type="button" class="linkish-ink" data-page="drive">Choose one</button>` : "No Drive folder chosen yet. Ask an admin.";
    return `<div class="doc" data-doc="${kind}">
      <div class="doc__main"><b>${esc(label)}</b>
        ${busy ? `<span class="doc__meta">${esc(busy)}</span>` : f
          ? `<span class="doc__meta"><button type="button" class="doc__name" data-docview="${f.id}" title="Open in a new tab">${esc(f.file_name || "File")}</button> ${f.size_bytes ? fileSize(f.size_bytes) + ", " : ""}uploaded ${esc(fmtDate(String(f.uploaded_at).slice(0, 10)))} by ${esc(f.uploaded_by)}</span>`
          : `<span class="doc__meta">${empty}</span>`}
      </div>
      <div class="doc__acts">
        <input type="file" id="doc-in-${kind}" accept=".pdf,image/*" hidden>
        ${busy ? "" : f
          ? `<button type="button" class="ghost doc__btn" data-docpick="${kind}"${ok ? "" : " disabled"}>Replace</button><button type="button" class="rm" data-docrm="${f.id}"${ready ? "" : " disabled"}>Remove</button>`
          : `<button type="button" class="ghost doc__btn" data-docpick="${kind}"${ok ? "" : " disabled"}>Upload</button>`}
      </div>
    </div>`;
  }).join("") + receiptsHtml(s) + `<span class="err" id="doc-err" hidden></span>`;
  DOCS.forEach(([kind]) => { const inp = $("doc-in-" + kind); if (inp) inp.onchange = () => { const file = inp.files[0]; inp.value = ""; if (file) uploadDoc(s, kind, file); }; });
  box.querySelectorAll("[data-docpick]").forEach(b => b.onclick = () => $("doc-in-" + b.dataset.docpick).click());
  box.querySelectorAll("[data-docview]").forEach(b => b.onclick = () => viewDoc(+b.dataset.docview));
  box.querySelectorAll("[data-docrm]").forEach(b => b.onclick = async () => {
    if (b.dataset.armed !== "1") { b.dataset.armed = "1"; b.textContent = "Click again to remove"; return; }
    await removeDoc(+b.dataset.docrm);
  });
}
const docBusy = {};
function docError(msg) { const e = $("doc-err"); if (e) { e.hidden = false; e.textContent = msg; } toast(msg); }
function driveName(s, file) {
  const c = cohortOf(s);
  const start = c ? new Date(c.start_date + "T00:00:00").toLocaleDateString("en-US", { month: "long", day: "numeric", year: "numeric" }) : "No start date";
  const ext = (file.name.match(/\.[A-Za-z0-9]{1,5}$/) || [""])[0].toLowerCase();
  return `${s.first_name} ${s.last_name} - ${start}${ext}`;
}
async function uploadDoc(s, kind, file) {
  const label = docLabel(kind);
  if (file.size > DOC_MAX_BYTES) { docError(`${file.name} is ${fileSize(file.size)}. Files can be up to 10 MB. Try a smaller scan or photo.`); return; }
  if (file.type && !DOC_TYPES.includes(file.type)) { docError(`${file.name} isn't a PDF or photo. Upload a PDF, JPG, PNG or HEIC file.`); return; }
  const had = currentDoc(s.id, kind);
  docBusy[s.id + "|" + kind] = kind === "283b_final" ? "Saving to Google Drive…" : `Saving to Google Drive as "${driveName(s, file)}"…`; refreshDocs();
  try {
    const fd = new FormData(); fd.append("student_id", s.id); fd.append("kind", kind); fd.append("file", file);
    const out = await (await driveCall("upload", { method: "POST", body: fd })).json();
    S.files = S.files.filter(f => !(f.student_id === s.id && f.kind === kind));
    upsertLocal(S.files, out.file);
    // Mirror the database's auto-tick so the grid and card update without waiting for the live feed.
    const req = DOC_REQ[kind], ticked = req && !s[req];
    if (ticked) { S.localTouch[s.id] = Date.now(); s[req] = true; const cb = $("r-" + req); if (cb) cb.checked = true; render(); }
    toast(`${label} ${had ? "replaced" : "saved to Google Drive"} for ${s.first_name} ${s.last_name}${ticked ? `. ${lab(REQS, req)} is now ticked.` : "."}`);
  } catch (e) { docError(`Couldn't upload the ${label}: ${e.message}`); }
  finally { delete docBusy[s.id + "|" + kind]; refreshDocs(); }
}
async function viewDoc(id) {
  const f = S.files.find(x => x.id === id); if (!f) return;
  // Files carried over from Project1 are plain Drive links the tracker can't read itself: open them in Drive.
  if (!f.drive_file_id && f.url) { const w = window.open(f.url, "_blank", "noopener"); if (!w) location.assign(f.url); return; }
  const win = window.open("", "_blank");   // opened inside the click so pop-up blockers allow it
  if (win) win.document.write("<p style='font:14px system-ui;padding:24px'>Opening " + esc(f.file_name || "file") + " from Google Drive…</p>");
  try {
    const blob = await (await driveCall("file?id=" + id)).blob();
    const url = URL.createObjectURL(blob);
    if (win) { win.opener = null; win.location = url; } else location.assign(url);
    setTimeout(() => URL.revokeObjectURL(url), 60000);
  } catch (e) { if (win) win.close(); docError("Couldn't open the file: " + e.message); }
}
async function removeDoc(id) {
  const f = S.files.find(x => x.id === id); if (!f) return;
  try {
    await driveCall("remove", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ id }) });
    removeLocal(S.files, id);
    toast(`${docLabel(f.kind)} removed. It's in Google Drive's trash for 30 days.`);
  } catch (e) { docError("Couldn't remove the file: " + e.message); }
  refreshDocs();
}

/* ---------------- Google Cloud page (admins) ---------------- */
function loadScript(src) {
  return new Promise((ok, fail) => {
    if (document.querySelector(`script[src="${src}"]`)) return ok();
    const el = document.createElement("script"); el.src = src; el.async = true; el.onload = ok; el.onerror = () => fail(new Error("Couldn't load " + src)); document.head.appendChild(el);
  });
}
function renderDrive() {
  const w = $("wrap"), g = CFG.google || {}, d = S.drive, folders = S.settings.drive_folders || {}, access = S.settings.drive_access;
  const cfgReady = g.clientId && g.apiKey && g.appId;
  const step = (n, done, title, body) => `<li class="dstep${done ? " done" : ""}"><span class="dstep__n">${done ? CHECK : n}</span><div><h3>${title}</h3>${body}</div></li>`;
  const canPick = d && d.connected && cfgReady;
  const folderRows = FOLDER_KINDS.map(([k, l]) => { const f = folders[k]; return `<li><b>${esc(l)}</b> → ${f ? `<a href="https://drive.google.com/drive/folders/${esc(f.id)}" target="_blank" rel="noopener">${esc(f.name)}</a> <button class="linkish-ink" type="button" data-pickfor="${k}"${canPick ? "" : " disabled"}>Change</button>` : `<span class="warn-inline">no folder yet</span> <button class="ghost doc__btn" type="button" data-pickfor="${k}"${canPick ? "" : " disabled"}>Choose folder</button>`}</li>`; }).join("");
  const allFolders = FOLDER_KINDS.every(([k]) => folders[k] && folders[k].id);
  if (S.me.role !== "admin") { w.innerHTML = `<div class="log"><div class="log-empty"><h3>Admins only</h3><p>Ask an admin to set up Google Cloud.</p></div></div>`; return; }
  w.innerHTML = `<div class="log drive-page">
    <p class="small-note">Uploads are saved into your Drive folders and named "{Student full name} - {Start date}", for example "Ava Testa - December 7, 2026.pdf". The tracker can only see files it uploads and the folders you pick below.</p>
    <ol class="dsteps">
      ${step(1, !!(d && d.configured) && cfgReady, "Set up the Google Cloud project",
        d && d.configured && cfgReady ? `<p>Done.</p>` : `<p>${!cfgReady ? "The tracker is still missing the Google client ID, API key or project number. " : ""}${d && !d.configured ? "Supabase is still missing the GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET secrets." : ""}</p>`)}
      ${step(2, !!(d && d.connected), "Connect the account that owns the document folders",
        d && d.connected ? `<p>Connected as <b>${esc(d.account_email || "your Google account")}</b> on ${esc(fmtDate(String(d.connected_at).slice(0, 10)))}. <button class="linkish-ink" type="button" id="drive-connect">Reconnect or change the folder account</button></p>`
          : `<p>Sign in with the Google account that owns the document folders, for example <b>staff@calace.training</b>, and allow access.</p><button class="primary" type="button" id="drive-connect"${d && d.configured ? "" : " disabled"}>Connect Google Drive</button>`)}
      ${step(3, !!(access && access.granted_at) && allFolders, "Choose a folder for each document",
        `<ul class="dfolders">${folderRows}</ul>` + (access && access.granted_at ? `<p>Folder access last given by ${esc(access.by)} on ${esc(fmtDate(String(access.granted_at).slice(0, 10)))}. ${allFolders ? "" : "Choose a folder for each document marked “no folder yet”. Create it in Drive first if it doesn't exist."}</p>`
          : `<p>Google opens your Drive. Select the Live Scan, Physical Exam, Signed 283b and TB Test folders, then click <b>Select</b>.</p><button class="primary" type="button" id="drive-pick"${canPick ? "" : " disabled"}>Choose the four folders</button>`))}
      ${step(4, !!(d && d.can_send), "Connect the account emails are sent from",
        d && d.send_separate ? `<p>Emails, including automatic ones, are sent from <b>${esc(d.send_account || "the sending account")}</b> and appear in its Sent folder. Connected ${esc(fmtDate(String(d.send_connected_at).slice(0, 10)))}${d.send_connected_by ? " by " + esc(d.send_connected_by) : ""}.</p>
             ${d.can_manage_mail ? "" : `<p class="small-note"><b>Inbox needs one more permission.</b> Click <b>Change sending account</b>, sign in with the same account and tick every box Google shows, including <b>View and modify but not delete your email</b>. Then staff can mark email read, archive it and keep drafts.</p>`}
             <button class="ghost" type="button" id="drive-send">Change sending account</button> <button class="linkish-ink" type="button" id="drive-send-off">Disconnect it</button>`
        : `<p>${d && d.can_send ? `Emails are sent from the folder account <b>${esc(d.send_account)}</b> for now. ` : ""}Sign in with the Gmail account emails should come from, for example <b>calace@cna.school</b>. It can be different from the folder account. Google asks you to allow <b>Send email on your behalf</b>; if it says the app isn't verified, click <b>Advanced</b>, then <b>Go to … (unsafe)</b>.</p>
             <button class="primary" type="button" id="drive-send"${d && d.configured ? "" : " disabled"}>Connect sending account</button>`)}
    </ol>
    ${calendarSection(canPick)}
    ${importSection(canPick)}
    <span class="err" id="drive-err" hidden></span>
  </div>`;
  const ps = $("imp-pick"); if (ps) ps.onclick = pickSheet;
  if ($("cal-pick")) $("cal-pick").onclick = pickCalendar;
  if ($("cal-sync")) $("cal-sync").onclick = () => calendarSync($("cal-sync"));
  const run = $("imp-run"); if (run) run.onclick = runImport;
  const rl = $("imp-reload"); if (rl) rl.onclick = () => location.reload();
  const c = $("drive-connect"); if (c) c.onclick = () => connectDrive("drive");
  const ds = $("drive-send"); if (ds) ds.onclick = () => connectDrive("mail");   // a separate Google sign-in just for sending
  const dso = $("drive-send-off"); if (dso) dso.onclick = async () => {
    try { await driveCall("disconnect-mail", { method: "POST" }); toast("Sending account disconnected."); loadDriveStatus(); } catch (e) { driveError(e.message); }
  };
  const p = $("drive-pick"); if (p) p.onclick = () => pickFolders();
  w.querySelectorAll("[data-pickfor]").forEach(b => b.onclick = () => pickFolders(b.dataset.pickfor));
}
function driveError(msg) { const e = $("drive-err"); if (e) { e.hidden = false; e.textContent = msg; } toast(msg); }

/* ---------------- Import from Project1 (admins) ---------------- */
let importState = null;   // null | "running" | result object
function importSummary(r) {
  const n = v => Number(v || 0).toLocaleString("en-US");
  const rows = [
    ["Students", `${n(r.students)} of ${n(r.sheet_student_rows)} rows with a name (${n(r.hybrid)} Hybrid, ${n(r.in_person)} In-Person; ${n(r.active)} not withdrawn or dropped)`],
    ["Payments", `${n(r.payments)} payments, ${money(r.payments_total)} in tuition. ${n(r.payments_no_method)} have no method and ${n(r.payments_no_date)} no date in their Project1 note.`],
    ["Activity Log", `${n(r.activity_log)} of ${n(r.sheet_activity_rows)} entries`],
    ["Documents", `${n(r.files)} Drive links kept`],
    ["Emails sent", `${n(r.email_sends)} send dates`],
    ["Cohorts", `${n(r.cohorts)} (${n(r.cohorts_from_students_only)} only appear on students, added as closed or archived)`],
    ["Clinical sites", `${n(r.sites)}${(r.sites_from_students_only || []).length ? `; added from students and kept inactive: ${r.sites_from_students_only.join(", ")}` : ""}`],
    ["Check these", `${n(r.no_start_date)} students without a readable start date, ${n(r.no_site)} whose site couldn't be matched, ${n(r.duplicate_emails_cleared)} duplicate emails and ${n(r.duplicate_ids_cleared)} duplicate Student IDs cleared (each noted on the student), ${n(r.unreadable_birth_dates)} unreadable birth dates`],
    ["Other tabs", `${n(r.leads)} leads, ${n(r.rna_hha)} RNA/HHA, ${n(r.ceu)} CEU, ${n(r.bls)} BLS, ${n(r.removed_students)} removed-student emails`]
  ];
  return `<dl class="isum">${rows.map(([k, v]) => `<dt>${esc(k)}</dt><dd>${esc(v)}</dd>`).join("")}</dl>`;
}
/* ---------------- Official calendar (CAL ACE Program Calendars Sheet) ----------------
   The "calendar" Edge Function reads it every hour and keeps start dates, end dates and class days in step. */
async function calendarCall(path, body) {
  const { data } = await sb.auth.getSession();
  const res = await fetch(CFG.supabaseUrl + "/functions/v1/calendar/" + path, { method: "POST", headers: { "Content-Type": "application/json", Authorization: "Bearer " + (data.session && data.session.access_token), apikey: CFG.supabaseKey }, body: JSON.stringify(body || {}) });
  let j = {}; try { j = await res.json(); } catch (e) {}
  if (!res.ok) throw new Error(j.error || "The calendar helper didn't answer (" + res.status + ").");
  return j;
}
async function reloadClassSetup() {
  const res = await Promise.all([sb.from("cohorts").select("*").order("start_date"), sb.from("cohort_sites").select("*"), sb.from("calendar_changes").select("*").eq("status", "pending").order("id"), sb.from("settings").select("*").eq("key", "calendar_sync").maybeSingle()]);
  if (!res[0].error) S.cohorts = res[0].data; if (!res[1].error) S.cohortSites = res[1].data; if (!res[2].error) S.calChanges = res[2].data;
  if (res[3].data) S.settings.calendar_sync = res[3].data.value;
}
async function calendarSync(btn) {
  if (btn) { btn.disabled = true; btn.textContent = "Syncing…"; }
  try {
    const r = await calendarCall("sync");
    await reloadClassSetup();
    toast(r.done.length || r.waiting.length ? `Calendar synced: ${r.done.length} ${r.done.length === 1 ? "change" : "changes"} applied${r.waiting.length ? `, ${r.waiting.length} waiting for you in Class Configuration` : ""}.` : "Calendar synced. The tracker already matches it.");
  } catch (e) { toast(e.message); await reloadClassSetup().catch(() => null); }
  if (btn) { btn.disabled = false; btn.textContent = "Sync now"; }
  render();
}
function calSyncLine() {
  const cs = S.settings.calendar_sync, last = cs && cs.last;
  if (!last) return "Not synced yet.";
  const when = new Date(last.at).toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
  return last.ok ? `Last checked ${when}${last.done && last.done.length ? `: ${last.done.length} ${last.done.length === 1 ? "change" : "changes"} applied` : ", no changes"}.` : `Last check ${when} failed: ${last.error}`;
}
function calendarSection(canPick) {
  const cal = S.settings.official_calendar, cs = S.settings.calendar_sync;
  const hist = (cs && cs.history || []).slice(0, 5);
  return `<section class="imp"><h3>Official calendar</h3>
    <p>The <b>CAL ACE Program Calendars</b> Sheet is the source of truth for class dates. The tracker checks it every hour: new start dates, end dates and every class day are applied by themselves. A start date with students that moved or was removed waits in <b>Class Configuration</b> for an admin to confirm.</p>
    <p>${cal ? `Sheet: <b>${esc(cal.name)}</b> <button class="linkish-ink" type="button" id="cal-pick"${canPick ? "" : " disabled"}>Choose another</button>`
      : `<button class="ghost" type="button" id="cal-pick"${canPick ? "" : " disabled"}>Choose the official calendar Sheet</button>`}
      ${cal ? ` <button class="primary" type="button" id="cal-sync">Sync now</button>` : ""}</p>
    <p class="small-note">${cal && cal.gids ? "Read through its view link (anyone with the link can view it), so no sharing is needed. If that link is ever made private, share the Sheet with " + esc((S.drive && S.drive.account_email) || "the connected Google account") + " and choose it again." : "Read with the connected Google account. Share the Sheet with " + esc((S.drive && S.drive.account_email) || "the connected Google account") + " (Viewer is enough), then choose it here."}</p>
    <p class="small-note">${esc(calSyncLine())}</p>
    ${hist.length ? `<ul class="cal-hist">${hist.map(h => `<li><b>${esc(new Date(h.at).toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }))}</b> ${esc(h.ok ? (h.done || []).join("; ") : "Failed: " + h.error)}</li>`).join("")}</ul>` : ""}
  </section>`;
}
async function pickCalendar() {
  withPicker((token, g, P) => {
    new P.PickerBuilder().setAppId(g.appId).setOAuthToken(token).setDeveloperKey(g.apiKey)
      .addView(new P.DocsView(P.ViewId.SPREADSHEETS).setOwnedByMe(false))
      .addView(new P.DocsView(P.ViewId.SPREADSHEETS).setOwnedByMe(true))
      .setTitle("Select the CAL ACE Program Calendars Sheet")
      .setCallback(async data => {
        if (data[P.Response.ACTION] !== P.Action.PICKED) return;
        const doc = data[P.Response.DOCUMENTS][0];
        const value = { id: doc[P.Document.ID], name: doc[P.Document.NAME] || "CAL ACE Program Calendars", gids: null, by: S.me.email, at: new Date().toISOString() };
        const { error } = await sb.from("settings").upsert({ key: "official_calendar", value });
        if (error) { driveError(errText(error)); return; }
        S.settings.official_calendar = value; renderDrive();
        toast(`"${value.name}" chosen. Syncing now…`);
        calendarSync($("cal-sync"));
      }).build().setVisible(true);
  });
}
function importSection(canPick) {
  const src = S.settings.import_source, last = S.settings.last_import;
  let body;
  if (importState === "running") body = `<p class="imp-running"><i class="dot busy" aria-hidden="true"></i>Importing from ${esc(src ? src.name : "Project1")}… This can take a minute or two. Keep this tab open.</p>`;
  else if (importState && typeof importState === "object") body = `<p><b>Import finished.</b> Reload the tracker to see the students.</p>${importSummary(importState)}<button class="primary" type="button" id="imp-reload">Reload the tracker</button>`;
  else body = `
    <p>Replaces <b>everything</b> in the tracker (students, payments, documents list, cohorts, sites and the activity log) with the Project1 Sheet.
    Your Google Cloud connection and folders stay. Project1 itself is only read, never changed.</p>
    <p>${src ? `Sheet: <b>${esc(src.name)}</b> <button class="linkish-ink" type="button" id="imp-pick"${canPick ? "" : " disabled"}>Choose another</button>`
             : `<button class="ghost" type="button" id="imp-pick"${canPick ? "" : " disabled"}>Choose the Project1 Sheet</button>`}</p>
    ${src ? `<div class="imp-confirm"><label for="imp-confirm">Type <b>REPLACE</b> to confirm</label><input id="imp-confirm" type="text" autocomplete="off" spellcheck="false"><button class="danger-solid" type="button" id="imp-run">Import from Project1</button></div>` : ""}
    ${last ? `<p class="small-note">Last import: ${esc(fmtDate(String(last.at).slice(0, 10)))} by ${esc(last.by)}.</p>${importSummary(last.summary || {})}` : ""}`;
  return `<section class="imp"><h3>Import from Project1</h3>${body}</section>`;
}
/* Google's picker must run as the connected folder account (it's what the tracker uses to reach the files), not
   whichever Google account the browser happens to be signed in to. login_hint makes Google sign in as that account. */
async function withPicker(onToken) {
  const g = CFG.google || {}, acct = S.drive && S.drive.account_email;
  try {
    await loadScript("https://accounts.google.com/gsi/client");
    await loadScript("https://apis.google.com/js/api.js");
    await new Promise(r => window.gapi.load("picker", r));
  } catch (e) { driveError("Couldn't load Google's file picker. Check your connection and try again."); return; }
  if (acct) toast(`Google will ask you to use ${acct}, the account that owns the folders.`);
  const cfg = { client_id: g.clientId, scope: "https://www.googleapis.com/auth/drive.file",
    callback: resp => { if (resp.error) { driveError("Google didn't allow access: " + resp.error); return; } onToken(resp.access_token, g, window.google.picker); },
    error_callback: err => driveError("The Google sign-in was closed before it finished" + (err && err.type ? " (" + err.type + ")" : "") + ".") };
  if (acct) cfg.login_hint = acct;
  window.google.accounts.oauth2.initTokenClient(cfg).requestAccessToken(acct ? { prompt: "", login_hint: acct } : { prompt: "select_account" });
}
// Folder views: the account's own folders, folders shared with it, and shared drives.
function folderViews(P) {
  const FOLDER = "application/vnd.google-apps.folder";
  return [
    new P.DocsView(P.ViewId.FOLDERS).setIncludeFolders(true).setSelectFolderEnabled(true).setMimeTypes(FOLDER).setOwnedByMe(true),
    new P.DocsView(P.ViewId.DOCS).setIncludeFolders(true).setSelectFolderEnabled(true).setMimeTypes(FOLDER).setOwnedByMe(false),
    new P.DocsView(P.ViewId.DOCS).setIncludeFolders(true).setSelectFolderEnabled(true).setMimeTypes(FOLDER).setEnableDrives(true)
  ];
}
async function pickSheet() {
  withPicker((token, g, P) => {
    {
      new P.PickerBuilder().setAppId(g.appId).setOAuthToken(token).setDeveloperKey(g.apiKey)
        .addView(new P.DocsView(P.ViewId.SPREADSHEETS).setOwnedByMe(false))
        .addView(new P.DocsView(P.ViewId.SPREADSHEETS).setOwnedByMe(true))
        .setTitle("Select the Project1 Sheet")
        .setCallback(async data => {
          if (data[P.Response.ACTION] !== P.Action.PICKED) return;
          const doc = data[P.Response.DOCUMENTS][0];
          const value = { id: doc[P.Document.ID], name: doc[P.Document.NAME] || "Project1" };
          const { error } = await sb.from("settings").upsert({ key: "import_source", value });
          if (error) { driveError(errText(error)); return; }
          S.settings.import_source = value; renderDrive();
          toast(value.name === "Project1" ? "Project1 chosen. Type REPLACE and click Import when you're ready." : `"${value.name}" chosen. Check it's the right Sheet before importing.`);
        }).build().setVisible(true);
    }
  });
}
async function runImport() {
  const src = S.settings.import_source, inp = $("imp-confirm");
  if (!src) return;
  if (inp.value.trim() !== "REPLACE") { shake(inp); inp.focus(); driveError("Type REPLACE in capitals to confirm."); return; }
  importState = "running"; renderDrive();
  // Stop live updates while thousands of rows change; the page reloads afterwards.
  try { await sb.removeAllChannels(); } catch (e) {}
  try {
    const out = await (await driveCall("import", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ spreadsheet_id: src.id, confirm: "REPLACE" }) })).json();
    importState = out;
    try { localStorage.removeItem("calace.seenLog"); } catch (e) {}
    renderDrive(); toast("Import finished. Reload the tracker to see the students.");
  } catch (e) {
    importState = null; renderDrive(); driveError("Import didn't finish: " + e.message); subscribe();
  }
}
async function connectDrive(purpose) {
  try {
    const out = await (await driveCall("connect-url", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ return_to: location.origin + location.pathname, purpose: purpose === "mail" || purpose === "mine" ? purpose : "drive" }) })).json();
    location.assign(out.url);
  } catch (e) { if (purpose === "mine") toast(e.message); else driveError(e.message); }
}
// kind given: pick one folder for that document type. No kind: pick the original four together.
async function pickFolders(kind) {
  const g = CFG.google || {}, folders = S.settings.drive_folders || {};
  if (kind) return pickOneFolder(kind, g, folders);
  const want = DOCS.map(([k]) => folders[k] && folders[k].id).filter(Boolean);
  withPicker((token, g2, P) => {
    {
      const b = new P.PickerBuilder().setAppId(g.appId).setOAuthToken(token).setDeveloperKey(g.apiKey).enableFeature(P.Feature.SUPPORT_DRIVES);
      folderViews(P).forEach(v => b.addView(v));
      b.enableFeature(P.Feature.MULTISELECT_ENABLED).setTitle("Select the document folders")
        .setCallback(async data => {
          if (data[P.Response.ACTION] !== P.Action.PICKED) return;
          const picked = data[P.Response.DOCUMENTS].map(x => x[P.Document.ID]);
          const missing = DOCS.filter(([k]) => folders[k] && !picked.includes(folders[k].id)).map(([k]) => folders[k].name);
          if (missing.length) { driveError("These folders weren't among the ones you selected: " + missing.join(", ") + ". Select them too, or use Change next to each document to choose a different folder."); return; }
          const value = { granted_at: new Date().toISOString(), by: S.me.email };
          const { error } = await sb.from("settings").upsert({ key: "drive_access", value });
          if (error) { driveError(errText(error)); return; }
          S.settings.drive_access = value; renderDrive(); toast("Folder access given. Uploads now go to Google Drive.");
        }).build().setVisible(true);
    }
  });
  if (!want.length) driveError("No folders are set yet. Use Choose folder next to each document.");
}
async function pickOneFolder(kind, g, folders) {
  const label = lab(FOLDER_KINDS, kind);
  withPicker((token, g2, P) => {
    {
      const b = new P.PickerBuilder().setAppId(g.appId).setOAuthToken(token).setDeveloperKey(g.apiKey).enableFeature(P.Feature.SUPPORT_DRIVES);
      folderViews(P).forEach(v => b.addView(v));
      b.setTitle(`Select the folder for ${label}`)
        .setCallback(async data => {
          if (data[P.Response.ACTION] !== P.Action.PICKED) return;
          const doc = data[P.Response.DOCUMENTS][0];
          const next = { ...(S.settings.drive_folders || {}), [kind]: { id: doc[P.Document.ID], name: doc[P.Document.NAME] || label } };
          const access = S.settings.drive_access && S.settings.drive_access.granted_at ? S.settings.drive_access : { granted_at: new Date().toISOString(), by: S.me.email };
          const { error } = await sb.from("settings").upsert([{ key: "drive_folders", value: next }, { key: "drive_access", value: access }]);
          if (error) { driveError(errText(error)); return; }
          S.settings.drive_folders = next; S.settings.drive_access = access;
          renderDrive(); renderRail(); toast(`${label} uploads now go to the "${next[kind].name}" folder.`);
        }).build().setVisible(true);
    }
  });
}

async function renderHistory() {
  const h = $("hist"); if (!h || !draftId || drawerTab !== "history") return;
  const s = S.students.find(x => x.id === draftId); if (!s) return;
  const paint = () => {
    if (!$("hist") || draftId !== s.id) return;
    const list = S.log.filter(e => e.student_id === s.id);
    $("hist").innerHTML = list.length ? groupByDay(list, false)
      : `<div class="log-empty"><h3>No changes yet</h3><p>Every tick, payment and profile edit for ${esc(s.first_name)} will be listed here with who made it and when.</p></div>`;
  };
  paint();
  if (fetchedHistory.has(s.id)) return;
  fetchedHistory.add(s.id);   // older entries than the 1,000 loaded at start
  const { data } = await sb.from("activity_log").select("*").eq("student_id", s.id).order("at", { ascending: false }).limit(500);
  if (data && data.length) { data.forEach(e => { if (!S.log.some(x => x.id === e.id)) S.log.push(e); }); S.log.sort(byNewest); paint(); }
}
const fetchedHistory = new Set();
function closeDrawer() { $("layer").innerHTML = ""; draftId = null; recCtx = null; mailCtx = null; }
function readForm() {
  const v = id => $(id).value.trim(), c = id => $(id).checked, nul = x => x === "" ? null : x;
  const o = {
    first_name: v("f-first"), last_name: v("f-last"), email: nul(v("f-email").toLowerCase()), phone: nul(v("f-phone")),
    date_of_birth: nul(v("f-dob")), address: nul(v("f-address")), gender: nul(v("f-gender")), student_code: nul(v("f-code")),
    emergency_name: nul(v("f-emname")), emergency_phone: nul(v("f-emphone")), english_score: nul(v("f-english")), oasys_status: nul(v("f-oasys")),
    program: v("f-program"), pay_plan: v("f-plan"), cohort_id: v("c-cohort") ? +v("c-cohort") : null, schedule: v("c-sched"),
    site_id: v("f-site") ? +v("f-site") : null, orientation: c("f-orientation"), waitlist: c("f-waitlist"), withdrawn: c("f-withdrawn"), dropped: c("f-dropped"),
    waiver_minor: c("r-waiver_minor"), evaluation: c("r-evaluation"), notes: nul($("f-notes").value),
    ...($("f-referral") ? { referral_source: nul(v("f-referral")) } : {}),
    ...($("f-gname") ? { guardian_name: nul(v("f-gname")), guardian_relationship: nul(v("f-grel")), guardian_phone: nul(v("f-gphone")), guardian_email: nul(v("f-gemail").toLowerCase()) } : {})
  };
  [...REQS, ...ATT, ...EXAMS].forEach(([k]) => o[k] = c("r-" + k));
  if ($("r-covid_vaccine")) o.covid_vaccine = c("r-covid_vaccine");
  const co = S.cohorts.find(x => x.id === o.cohort_id);
  // Hybrid clinicals: students from before (no clinical class saved) keep "same class" as empty, so nothing changes for them.
  const prev = draftId ? S.students.find(x => x.id === draftId) : null, cv = o.program === "hybrid" && $("c-clin") ? $("c-clin").value : "";
  if (o.program !== "hybrid") { o.clinical_cohort_id = null; o.clinical_later = false; }
  else if (cv === "later") { o.clinical_cohort_id = null; o.clinical_later = true; }
  else {
    const id = cv ? +cv : o.cohort_id, oldStyle = prev ? !prev.clinical_cohort_id && !prev.clinical_later : !co || co.start_date < FLEX_FROM;
    o.clinical_later = false; o.clinical_cohort_id = id === o.cohort_id && oldStyle ? null : id;
  }
  const kc = o.clinical_later ? null : S.cohorts.find(x => x.id === (o.clinical_cohort_id || o.cohort_id));
  o.end_date = o.clinical_later && co ? String(+co.start_date.slice(0, 4) + 1) + co.start_date.slice(4)
    : kc ? (o.schedule === "weekend" && kc.weekend_end ? kc.weekend_end : kc.weekday_end) : null;
  return o;
}
async function saveDraft() {
  const err = $("save-err"), o = readForm();
  const fail = msg => { err.hidden = false; err.textContent = msg; shake($("save")); };
  if (!o.first_name || !o.last_name) return fail("Add a first and last name to save this student.");
  if (o.email && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(o.email)) return fail("That email address doesn't look right.");
  const btn = $("save"); btn.disabled = true;
  try {
    if (draftId) {
      const s = S.students.find(x => x.id === draftId);
      const patch = {};
      Object.keys(o).forEach(k => { if ((s[k] ?? null) !== (o[k] ?? null)) patch[k] = o[k]; });
      if ("notes" in patch) patch.notes_by = S.me.email;
      if (!Object.keys(patch).length) { closeDrawer(); toast("No changes to save"); return; }
      await updateStudent(draftId, patch);
      const n = Object.keys(patch).filter(k => k !== "notes_by" && k !== "end_date").length || 1;
      closeDrawer(); toast(`Saved ${n} ${n === 1 ? "change" : "changes"} for ${o.first_name} ${o.last_name}`);
    } else {
      if (o.notes) o.notes_by = S.me.email;
      const { data, error } = await sb.from("students").insert(o).select().single();
      if (error) throw error;
      upsertLocal(S.students, data);
      if (data.program !== S.program) { S.program = data.program; try { localStorage.setItem("calace.program", S.program); } catch (e) {} }
      closeDrawer(); render(); toast(`Added ${o.first_name} ${o.last_name}`);
    }
  } catch (e) { btn.disabled = false; fail(errText(e)); }
}
function askDelete() {
  const s = S.students.find(x => x.id === draftId);
  $("del").outerHTML = `<span class="confirm" id="confirm">Delete ${esc(s.first_name)} for good? Payments go too; the log keeps the history. <button type="button" id="del-yes">Delete</button><button type="button" class="no" id="del-no">Keep</button></span>`;
  $("del-no").onclick = () => { $("confirm").outerHTML = `<button class="danger" type="button" id="del">Delete student</button>`; $("del").onclick = askDelete; };
  $("del-yes").onclick = async () => {
    try {
      if (s.email) { const r = await sb.from("removed_students").upsert({ email: s.email.toLowerCase() }); if (r.error) throw r.error; }
      const { error } = await sb.from("students").delete().eq("id", s.id);
      if (error) throw error;
      removeLocal(S.students, s.id); S.payAll = S.payAll.filter(p => p.student_id !== s.id); syncPays();
      closeDrawer(); render(); toast(`Deleted ${s.first_name} ${s.last_name}`);
    } catch (e) { const er = $("save-err"); er.hidden = false; er.textContent = errText(e); }
  };
}

/* ---------------- Crosshair ---------------- */
const xh = document.createElement("style"); document.head.appendChild(xh);
let xcol = -1;
function applyCrosshair() {
  xh.textContent = xcol < 0 ? "" :
    `.grid tbody td:nth-child(${xcol}){background:var(--xcol)}
     .grid tbody tr:hover td:nth-child(${xcol}){background:var(--xhit)}
     .grid thead tr.c th:nth-child(${xcol}){box-shadow:inset 0 -3px 0 var(--navy)}
     .grid thead tr.c th:nth-child(${xcol}) span{color:var(--navy);font-weight:700}`;
}
$("wrap").addEventListener("mouseover", e => {
  const td = e.target.closest(".grid tbody td.cell, .grid thead tr.c th.rot");
  const col = td ? td.cellIndex + 1 : -1;
  if (col !== xcol) { xcol = col; applyCrosshair(); }
});
$("wrap").addEventListener("mouseleave", () => { xcol = -1; applyCrosshair(); });

/* ---------------- Events ---------------- */
document.addEventListener("click", async e => {
  if (popCtx) {
    if (e.target.closest(".pop")) { const b = e.target.closest("button"); if (b) popAction(b); return; }
    const pb = e.target.closest("[data-pay]"), tr = pb && pb.closest("[data-id]");
    const same = tr && tr.dataset.id === popCtx.id && pb.dataset.pay === popCtx.k;
    closePop(); if (same) return;
  }
  const t = e.target.closest("button,[data-close]"); if (!t || !S.me) return;
  if (t.dataset.close) { closeDrawer(); return; }
  if (t.dataset.dtab) { setDrawerTab(t.dataset.dtab); return; }
  if (t.dataset.rtab) { setRecTab(t.dataset.rtab); return; }
  if (t.dataset.page === "templates" || t.dataset.page === "export" || t.dataset.page === "classes" || t.dataset.page === "portal" || t.dataset.page === "comms" || t.dataset.page === "billing" || t.dataset.page === "attendance" || t.dataset.page === "lms" || t.dataset.page === "workspace" || t.dataset.page === "materials" || t.dataset.page === "grades" || t.dataset.page === "members" || t.dataset.page === "chat" || t.dataset.page === "inbox" || t.dataset.page === "library" || t.dataset.page === "classrooms") { closeDrawer(); S.page = t.dataset.page; try { localStorage.setItem("calace.program", S.page); } catch (err) {} render(); routeAnim(); return; }
  if (t.dataset.page === "staff") { closeDrawer(); S.page = "staff"; staffList = null; try { localStorage.setItem("calace.program", "staff"); } catch (err) {} render(); routeAnim(); return; }
  if (t.dataset.staff) { openStaff(t.dataset.staff); return; }
  if (t.dataset.page === "schedule") { closeDrawer(); S.page = "schedule"; try { localStorage.setItem("calace.program", "schedule"); } catch (err) {} render(); routeAnim(); return; }
  if (t.dataset.page === "home") { closeDrawer(); S.page = "home"; try { localStorage.setItem("calace.program", "home"); } catch (err) {} render(); routeAnim(); return; }
  if (t.dataset.home) { homeAction(t); return; }
  if (t.dataset.page === "overview") { closeDrawer(); S.page = "overview"; try { localStorage.setItem("calace.program", "overview"); } catch (err) {} render(); routeAnim(); return; }
  if (t.dataset.ovr) { S.ovRange = t.dataset.ovr; rerenderKeepScroll(); return; }
  if (t.dataset.ovarch) { S.ovArch = !S.ovArch; rerenderKeepScroll(); return; }
  if (t.dataset.ovview) { S.ovView = t.dataset.ovview; try { localStorage.setItem("calace.ovView", S.ovView); } catch (err) {} rerenderKeepScroll(); return; }
  if (t.dataset.ovstu) { openDrawer(t.dataset.ovstu, "pay"); return; }
  if (t.dataset.page === "leads") { closeDrawer(); S.page = "leads"; S.q = ""; $("q").value = ""; try { localStorage.setItem("calace.program", "leads"); } catch (err) {} render(); routeAnim(); return; }
  if (t.dataset.lview) { S.lview = (S.lview === t.dataset.lview && t.closest("#ledger")) ? "all" : t.dataset.lview; render(); routeAnim(); return; }
  if (S.page === "leads" && t.id === "clear-filters") { S.q = ""; $("q").value = ""; S.lview = "all"; S.lprog = ""; render(); return; }
  if (t.dataset.stuhub) { closeDrawer(); S.page = S.stuLast || (pageAllowed("students") ? "students" : "other"); S.q = ""; $("q").value = ""; try { localStorage.setItem("calace.program", S.page === "other" ? "o:" + S.other : S.program); } catch (err) {} render(); routeAnim(); return; }
  if (t.dataset.oprog) { closeDrawer(); S.page = "other"; S.other = t.dataset.oprog; S.q = ""; $("q").value = ""; OT.limit = 300; try { localStorage.setItem("calace.program", "o:" + S.other); } catch (err) {} render(); routeAnim(); return; }
  if (t.dataset.rview) { const cur = OT.view[S.other] || "all"; OT.view[S.other] = (cur === t.dataset.rview && t.closest("#ledger")) ? "all" : t.dataset.rview; OT.limit = 300; render(); routeAnim(); return; }
  if (t.id === "rec-more") { OT.limit += 300; renderOther(); return; }
  if (S.page === "other" && (t.id === "add-student" || t.dataset.add)) { openRecord(null); return; }
  if (S.page === "other" && t.id === "clear-filters") { S.q = ""; $("q").value = ""; OT.view[S.other] = "all"; OT.date[S.other] = ""; render(); return; }
  if (t.dataset.rtick) { if (!can("programs", 2)) { viewOnly("these sign-ups"); return; } toggleRecTick(t); return; }
  if (t.dataset.ropen) { openRecord(+t.closest("[data-rid]").dataset.rid, t.dataset.ropen === "notes" ? "notes" : null); return; }
  if (t.dataset.prog) { S.page = "students"; S.program = t.dataset.prog; S.cohort = ""; S.loc = ""; S.q = ""; $("q").value = ""; try { localStorage.setItem("calace.program", S.program); } catch (err) {} render(); routeAnim(); return; }
  if (t.dataset.page === "log") { S.page = "log"; S.q = ""; $("q").value = ""; S.logLimit = 300; render(); routeAnim(); return; }
  if (t.dataset.page === "drive") { closeDrawer(); S.page = "drive"; render(); routeAnim(); return; }
  if (t.dataset.stu) { openDrawer(t.dataset.stu, "history"); return; }
  if (t.dataset.view) { S.view = (S.view === t.dataset.view && t.closest("#ledger")) ? "all" : t.dataset.view; render(); routeAnim(); return; }
  if (t.id === "add-student" || t.dataset.add) { openDrawer(null); return; }
  if (t.id === "clear-filters") { S.lcohort = ""; S.q = ""; $("q").value = ""; S.status = "paid"; S.cohort = ""; S.sched = ""; S.loc = ""; S.view = "all"; render(); return; }
  if (t.id === "export-csv") { exportCsv(); return; }
  if (t.id === "sign-out") { await signOutHere(); return; }
  if (t.id === "log-more") { S.logLimit += 300; renderLog(); return; }
  const tr = t.closest("[data-id]"); if (!tr) return;
  const s = S.students.find(x => x.id === tr.dataset.id); if (!s) return;
  if (t.dataset.open) { openDrawer(s.id, t.dataset.open === "notes" ? "notes" : t.dataset.open === "history" ? "history" : null); return; }
  if (t.dataset.pay) { if (!can("payments", 2)) { viewOnly("payments"); return; } openPayPop(t, s, t.dataset.pay); return; }
  if (t.dataset.fu && !can("leads", 2)) { viewOnly("follow-ups"); return; }
  if (t.dataset.key && !(can("cna", 2) || (TRAINING_KEYS.includes(t.dataset.key) && can("training", 2)))) { viewOnly("this"); return; }
  if (t.dataset.fu && !s[t.dataset.fu]) { openEmail(s, t.dataset.fu); return; }   // not sent yet: preview the email first
  if (t.dataset.fu) {
    const k = t.dataset.fu, before = s[k] || null, label = (FIELD_LABELS[k] || k), who = s.first_name + " " + s.last_name;
    t.classList.add("busy");
    try {
      await updateStudent(s.id, { [k]: before ? null : new Date().toISOString() });
      toast(`${label} ${before ? "unmarked" : "marked sent"} for ${who}`, () => updateStudent(s.id, { [k]: before }).then(() => toast("Change undone. The undo is logged too.")).catch(err => toast(errText(err))));
    } catch (err) { t.classList.remove("busy"); shake(t); toast(errText(err)); }
    return;
  }
  if (t.dataset.key) {
    const k = t.dataset.key, before = !!s[k], label = t.getAttribute("aria-label"), who = s.first_name + " " + s.last_name;
    t.classList.add("busy");
    try {
      await updateStudent(s.id, { [k]: !before });
      toast(`${label} ${before ? "unticked" : "ticked off"} for ${who}`, () => updateStudent(s.id, { [k]: before }).then(() => toast("Change undone. The undo is logged too.")).catch(err => toast(errText(err))));
    } catch (err) { t.classList.remove("busy"); shake(t); toast(errText(err)); }
  }
});
document.addEventListener("keydown", e => { if (e.key !== "Escape") return; if (document.body.classList.contains("nav-open")) { setNav(false); return; } if (popCtx) { closePop(); return; } if ($("layer").innerHTML) closeDrawer(); });

/* Small screens: the sidebar slides in from the left, and the dropdown filters fold behind a button on phones. */
function setNav(open) {
  document.body.classList.toggle("nav-open", open);
  $("nav-open").setAttribute("aria-expanded", open);
  if (open) setTimeout(() => $("nav-close").focus(), 50);
}
$("nav-open").addEventListener("click", () => setNav(true));
$("nav-close").addEventListener("click", () => setNav(false));
$("nav-scrim").addEventListener("click", () => setNav(false));
document.addEventListener("click", e => { const b = e.target.closest(".rail button"); if (b && b.id !== "motion-toggle" && document.body.classList.contains("nav-open")) setNav(false); }, true);   // capture: runs before the menu redraws
$("filt-toggle").addEventListener("click", () => { const open = !document.body.classList.contains("filters-open"); document.body.classList.toggle("filters-open", open); $("filt-toggle").setAttribute("aria-expanded", open); });
function updateFiltBtn() {
  const n = S.page === "log" ? (S.logProg ? 1 : 0) : S.page === "students" ? [S.status !== "paid", S.cohort, S.sched, S.loc].filter(Boolean).length : S.page === "other" ? (OT.date[S.other] && !(oCfg().period && OT.date[S.other] === "week") ? 1 : 0) : S.page === "leads" ? [S.lprog, S.lcohort].filter(Boolean).length : 0;
  $("filt-toggle").textContent = n ? `Filters (${n})` : "Filters";
  $("filt-toggle").hidden = !(S.page === "students" || S.page === "log" || S.page === "other" || S.page === "leads");
}
document.querySelector(".filters").addEventListener("change", () => setTimeout(updateFiltBtn));
let wasPhone = PHONE.matches;
PHONE.addEventListener("change", () => { if (PHONE.matches !== wasPhone) { wasPhone = PHONE.matches; S.shownGrid = false; if (S.me) renderMain(); } });
$("wrap").addEventListener("scroll", () => { if (popCtx) closePop(); }, { passive: true });
window.addEventListener("resize", () => { if (popCtx) closePop(); });
let qT; $("q").addEventListener("input", e => { clearTimeout(qT); qT = setTimeout(() => { S.q = e.target.value; if (S.page === "other") render(); else renderMain(); }, 120); });
$("f-status").addEventListener("change", e => { S.status = e.target.value; render(); routeAnim(); });
$("f-lprog").addEventListener("change", e => { S.lprog = e.target.value; render(); routeAnim(); });
$("f-lcohort").addEventListener("change", e => { S.lcohort = e.target.value; render(); routeAnim(); });
$("f-odate").addEventListener("change", e => { OT.date[S.other] = e.target.value; OT.limit = 300; render(); routeAnim(); });
$("f-cohort").addEventListener("change", e => { S.cohort = e.target.value; renderMain(); });
$("f-sched").addEventListener("change", e => { S.sched = e.target.value; renderMain(); });
$("f-loc").addEventListener("change", e => { S.loc = e.target.value; renderMain(); });
$("f-logprog").addEventListener("change", e => { S.logProg = e.target.value; renderLog(); });

/* ---------------- CSV export ---------------- */
function exportCsv() {
  const yn = b => b ? "Yes" : "No";
  const q = v => { v = String(v == null ? "" : v); if (/^[=+\-@]/.test(v)) v = "'" + v; return /[",\n\r]/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v; };
  let cols, rows, name;
  if (S.page === "leads") {
    cols = ["Last Name", "First Name", "Email", "Phone", "Program", "Start Date", "Schedule", "Added", ...FOLLOWUPS.map(([, l]) => l + " Email Sent"), "Next Step", "Notes"];
    rows = leadsFiltered().map(s => { const nx = nextFollowup(s); return [s.last_name, s.first_name, s.email, s.phone, lab(PROGRAMS, s.program), startOf(s), s.schedule, String(s.created_at || "").slice(0, 10),
      ...FOLLOWUPS.map(([k]) => s[k] ? String(s[k]).slice(0, 10) : ""), nx ? nx.l + " due " + nx.due : "All sent", s.notes]; });
    name = `Leads-${ISO_TODAY}.csv`;
  } else if (S.page === "other") {
    const cfg = oCfg(), list = oFiltered(), known = cfg.card.flatMap(([, f]) => f.map(x => x[0]));
    cols = known.concat([...new Set(list.flatMap(r => Object.keys(r.data)))].filter(k => !known.includes(k)));
    rows = list.map(r => cols.map(k => r.data[k]));
    cols = cols.map(k => k.length > 60 ? k.slice(0, 57) + "..." : k);
    name = `${cfg.label}-${ISO_TODAY}.csv`;
  } else if (S.page === "log") {
    cols = ["Timestamp", "User", "Action", "Student", "Field", "Old", "New", "Details"];
    rows = S.log.map(e => [e.at, e.user_email, e.action, e.student_name, FIELD_LABELS[e.field] || e.field, fmtVal(e.field, e.old_value), fmtVal(e.field, e.new_value), e.details]);
    name = `calace-logs-${ISO_TODAY}.csv`;
  } else {
    cols = ["Student ID", "Last Name", "First Name", "Email", "Phone", "Program", "Pay Plan", "Start Date", "End Date", "Schedule", "Clinical Site", "Waitlist", "Withdrawn", "Dropped",
      ...STAGES.map(([, l]) => l + " Paid"), "Balance", ...REQS.map(([, l]) => l), "Minor Waiver", "Covid Vaccination (American River)", "Orientation", ...ATT.map(([, l]) => l), ...EXAMS.map(([, l]) => l), "OASYS", "English", "Standing", "Notes"];
    rows = filtered().map(s => { const a = assess(s); return [s.student_code, s.last_name, s.first_name, s.email, s.phone, lab(PROGRAMS, s.program), PLAN_NAMES[s.pay_plan], startOf(s), endOf(s), s.schedule, (siteOf(s) || {}).name, yn(s.waitlist), yn(s.withdrawn), yn(s.dropped),
      ...STAGES.map(([k]) => paidFor(s, k)), a.m.balance, ...REQS.map(([k]) => yn(s[k])), yn(s.waiver_minor), isSac(s) ? yn(s.covid_vaccine) : "", yn(s.orientation), ...ATT.map(([k]) => yn(s[k])), ...EXAMS.map(([k]) => yn(s[k])), s.oasys_status, s.english_score, a.text + (a.why ? " (" + a.why + ")" : ""), s.notes]; });
    name = `${lab(PROGRAMS, S.program).replace(/\s+/g, "-")}-${ISO_TODAY}.csv`;
  }
  const csv = [cols].concat(rows).map(r => r.map(q).join(",")).join("\r\n");
  const url = URL.createObjectURL(new Blob(["﻿" + csv], { type: "text/csv;charset=utf-8" }));
  const a = document.createElement("a"); a.href = url; a.download = name; document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
  toast(`Exported ${rows.length} rows`);
}

/* ---------------- Sign-in ---------------- */
function showGate(html) { $("app").hidden = true; $("gate").hidden = false; $("gate-body").innerHTML = html; }
// Staff sign in with email + password through the staff-auth function: 3 wrong passwords lock that email for 30 minutes.
async function staffAuth(path, body, method = "POST") {
  const { data } = await sb.auth.getSession();
  const token = (data.session && data.session.access_token) || CFG.supabaseKey;
  const res = await fetch(CFG.supabaseUrl + "/functions/v1/staff-auth/" + path, { method, headers: { "Content-Type": "application/json", Authorization: "Bearer " + token, apikey: CFG.supabaseKey }, body: method === "GET" ? undefined : JSON.stringify(body || {}) });
  let j = {}; try { j = await res.json(); } catch (e) {}
  if (res.status === 401 && path !== "login") { toast("Your session ended. Please sign in again."); setTimeout(signOutHere, 1500); throw new Error("Your session ended. Please sign in again."); }
  if (!res.ok) { const err = new Error(j.error || "Sign-in helper didn't answer (" + res.status + ")."); err.info = j; throw err; }
  if (j.session && path !== "login") await sb.auth.setSession(j.session);
  return j;
}
let mustChange = false;
function gateSignIn(msg) {
  showGate(`<h1>Sign in to the tracker</h1><p>Use your staff email and password.</p>
    <form id="gate-form"><div class="f"><label for="gate-email">Email</label><input id="gate-email" type="email" autocomplete="username" required></div>
    <div class="f"><label for="gate-pw">Password</label><input id="gate-pw" type="password" autocomplete="current-password" required></div>
    <button class="primary" type="submit" id="gate-send">Sign in</button><span class="err" id="gate-err"${msg ? "" : " hidden"}>${esc(msg || "")}</span>
    <p class="small-note" style="margin-top:12px">Forgot your password? Ask an admin to set a new one for you. After 3 wrong passwords the account locks for 30 minutes.</p></form>`);
  $("gate-form").addEventListener("submit", async e => {
    e.preventDefault();
    const email = $("gate-email").value.trim().toLowerCase(), password = $("gate-pw").value, btn = $("gate-send"), er = $("gate-err");
    btn.disabled = true; btn.textContent = "Signing in…"; er.hidden = true;
    try {
      const r = await staffAuth("login", { email, password });
      mustChange = !!r.must_change;
      const { error } = await sb.auth.setSession(r.session);
      if (error) throw error;
    } catch (x) {
      btn.disabled = false; btn.textContent = "Sign in"; er.hidden = false; er.textContent = x.message || errText(x);
      $("gate-pw").value = ""; shake(btn); $("gate-pw").focus();
    }
  });
  setTimeout(() => $("gate-email") && $("gate-email").focus(), 50);
}
// Shown after sign-in when an admin gave a temporary password, or when this staff member has never set one.
function gateSetPassword(staff, session) {
  const temp = !!staff.must_change_password || mustChange;
  showGate(`<h1>${temp ? "Choose a new password" : "Set your password"}</h1>
    <p>${temp ? "You signed in with a temporary password. Choose your own before you continue." : "The tracker now signs in with email and password instead of an emailed link. Choose a password for <b>" + esc(staff.email) + "</b>."}</p>
    <form id="gate-form"><input type="email" autocomplete="username" value="${esc(staff.email)}" hidden>
    <div class="f"><label for="gate-pw1">New password</label><input id="gate-pw1" type="password" autocomplete="new-password" minlength="8" required></div>
    <div class="f"><label for="gate-pw2">Type it again</label><input id="gate-pw2" type="password" autocomplete="new-password" minlength="8" required></div>
    <button class="primary" type="submit" id="gate-send">Save password</button> <button class="ghost" type="button" id="gate-out">Sign out</button>
    <span class="err" id="gate-err" hidden></span><p class="small-note" style="margin-top:12px">At least 8 characters.</p></form>`);
  $("gate-out").onclick = signOutHere;
  $("gate-form").addEventListener("submit", async e => {
    e.preventDefault();
    const a = $("gate-pw1").value, b = $("gate-pw2").value, btn = $("gate-send"), er = $("gate-err");
    const fail = m => { er.hidden = false; er.textContent = m; shake(btn); };
    if (a.length < 8) return fail("Use at least 8 characters.");
    if (a !== b) return fail("The two passwords don't match.");
    btn.disabled = true; btn.textContent = "Saving…";
    try { await staffAuth("set-password", { password: a }); mustChange = false; toast("Password saved. Use it next time you sign in."); start(session); }
    catch (x) { btn.disabled = false; btn.textContent = "Save password"; fail(x.message); }
  });
  setTimeout(() => $("gate-pw1") && $("gate-pw1").focus(), 50);
}
function gateNotStaff(email) {
  showGate(`<h1>You're not on the staff list yet</h1><p>You're signed in as <b>${esc(email)}</b>, but this address can't open the tracker. Ask an admin to add it, then sign in again.</p>
    <button class="ghost" type="button" id="gate-out">Sign out</button>`);
  $("gate-out").onclick = signOutHere;
}
async function start(session) {
  const email = (session.user.email || "").toLowerCase();
  // A session the server has already ended (e.g. after a password change) still reads data, so check it first.
  const chk = await sb.auth.getUser();
  if (chk.error && /session|jwt|not found|expired/i.test(chk.error.message || "")) { signOutHere(); return; }
  const { data: staff, error } = await sb.from("staff").select("*").eq("email", email).maybeSingle();
  if (error || !staff || !staff.active) { gateNotStaff(email); return; }
  if (staff.must_change_password || mustChange || !staff.password_set_at) { gateSetPassword(staff, session); return; }
  S.me = staff;
  if (appStarted) { $("gate").hidden = true; $("app").hidden = false; return; }
  appStarted = true;
  $("gate").hidden = true; $("app").hidden = false;
  $("me").textContent = staff.full_name || email; $("me-av").textContent = initials(staff.full_name || email); $("me-av").style.setProperty("--av", avColor(email));
  $("env").textContent = CFG.environment ? CFG.environment + " data" : ""; $("env").hidden = !CFG.environment;
  playIntro(); render();
  // Coming back from Google's sign-in for Drive: ?code=…&state=… (or ?error=…) on the tracker's own address.
  const qs = new URLSearchParams(location.search);
  const google = qs.get("state") && (qs.get("code") || qs.get("error")) ? { code: qs.get("code"), state: qs.get("state"), error: qs.get("error") } : null;
  if (google) { let back = ""; try { back = sessionStorage.getItem("calace.afterGoogle") || ""; sessionStorage.removeItem("calace.afterGoogle"); } catch (e) {} S.page = back === "inbox" ? "inbox" : "drive"; history.replaceState(null, "", location.pathname); }
  try {
    await loadAll(); render(); subscribe(); loadOtherCounts(); loadDocs(); loadRequests(); loadBenefits(); startChat(); startInbox();
    if (google && google.code) {
      toast("Finishing the Google Cloud connection…");
      try { const r = await (await driveCall("exchange", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ code: google.code, state: google.state }) })).json(); if (window.CalaceInbox) CalaceInbox.refresh().then(() => { if (S.page === "inbox") { S.inboxOn = false; renderInbox(); } }); toast(r.purpose === "mine" ? `Your work email ${r.account_email} is connected. Choose it in From when you send an email.` : r.purpose === "mail" ? `Emails will now be sent from ${r.account_email}.` : `Google Cloud is connected as ${r.account_email}. If this is a new account, choose the folders in step 3.`); }
      catch (e) { toast("Google Cloud didn't connect: " + e.message); }
    } else if (google) toast(google.error === "access_denied" ? "Google Cloud connection was cancelled." : "Google Cloud didn't connect: " + google.error);
    loadDriveStatus();
  }
  catch (e) { setConn("Couldn't load the roster: " + errText(e), ""); $("wrap").innerHTML = `<div class="empty"><h3>Couldn't load students</h3><p>${esc(errText(e))}</p><button class="ghost" type="button" onclick="location.reload()">Try again</button></div>`; }
}
// Local testing only: lets a developer render sample rows without signing in. Writes still need a real session.
if (location.hostname === "localhost") window.__calaceDebug = { S, OT, render, openRecord, setStaff(l) { staffList = l; }, openStaff: e => openStaff(e), welcomeLetterPdf, profileEmail, openComposer, fillEmail, renderTemplates, openDrawer, CM, drawStuComms, renderComms, setStudents(l) { S.students = l; }, show() { $("gate").hidden = true; $("app").hidden = false; } };

let started = false, appStarted = false;
sb.auth.onAuthStateChange((event, session) => {
  if (session && !started) { started = true; start(session); }
  if (!session && event === "SIGNED_OUT") { if (appStarted) { location.reload(); return; } started = false; gateSignIn(); }
});
sb.auth.getSession().then(({ data }) => {
  if (data.session) { if (!started) { started = true; start(data.session); } }
  else {
    const hash = new URLSearchParams(location.hash.slice(1));
    if (hash.get("error_description")) history.replaceState(null, "", location.pathname);
    gateSignIn("");
  }
});
})();
