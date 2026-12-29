/* Instructors and CDPH reviewers.
   - Staff & permissions: the CDPH reviewers list (admins only). Instructors are assigned in a classroom's Class Members.
   - What a CDPH reviewer sees after signing in: the Learning Management System only, to read, for
     Hybrid classes, In-Person classes or both (set per reviewer). The pages are the
     staff ones in app.js; their data comes from the reviewer_* database functions, which leave out contact details, attendance
     notes, drafts and quiz answers (migration 20261227000007_cdph_reviewers_lms.sql). Reviewers can't read any table.
   Both stay closed until an admin turns them on under New features: "Instructors" and "CDPH reviewers" are separate. */
(function () {
"use strict";
let C = null, D = { access: [], reviewers: [], missing: true };
const $ = id => document.getElementById(id);
const TRACK = { weekday: "Weekday", weekend: "Weekend", in_person: "In-Person" };
const today = () => new Intl.DateTimeFormat("en-CA", { timeZone: "America/Los_Angeles" }).format(new Date());

/* ---------------- Staff & permissions (admins) ---------------- */
async function load() {
  const { data, error } = await C.sb.rpc("roles_admin");
  D = error || !data ? { access: [], reviewers: [], missing: true } : { ...data, missing: false };
}
// An instructor's classes (assigned in a classroom's Class Members).
const key = (c, t) => `${c.id}|${t}`;
const mine = email => new Set(D.access.filter(a => a.email === email).flatMap(a => { const c = C.S.cohorts.find(x => x.id === a.cohort_id); return !c ? [] : c.program === "in_person" ? [key(c, "in_person")] : a.track ? [key(c, a.track)] : [key(c, "weekday"), key(c, "weekend")]; }));
const count = email => mine(email).size;
const summary = m => { const n = count(m.email); return n ? `Assigned classes only: ${n} ${n === 1 ? "class" : "classes"}` : "No classes assigned yet"; };
const classes = r => r.can_hybrid === false ? "In-Person classes only" : r.can_in_person === false ? "Hybrid classes only" : "Hybrid and In-Person classes";
const ended = r => !!(r.expires_on && r.expires_on < today());
function section() {
  if (D.missing) return "";
  const L = D.reviewers;
  return `<section class="ov-sec" id="rvs"><h2>CDPH reviewers <span class="cnt">${L.length}</span></h2>
    ${L.length ? `<div class="ov-tablewrap staff-wrap"><table class="ledger-table staff-table"><thead><tr><th>Name</th><th>Email</th><th>Can open</th><th>Status</th><th></th></tr></thead><tbody>
      ${L.map(r => `<tr class="${r.active && !ended(r) ? "" : "off"}"><td><b>${C.esc(r.full_name)}</b></td><td>${C.esc(r.email)}</td><td>${classes(r)}</td>
        <td>${!r.active ? "Can't sign in" : ended(r) ? `Ended ${C.esc(C.fmtDate(r.expires_on))}` : r.expires_on ? `Until ${C.esc(C.fmtDate(r.expires_on))}` : "Active"}</td><td><button class="doc__name" type="button" data-rv="${C.esc(r.email)}">Change</button></td></tr>`).join("")}</tbody></table></div>` : ""}
    <p style="margin:12px 0 0"><button class="ghost" type="button" id="rv-add">+ Add a reviewer</button></p>
    <p class="small-note">Reviewers sign in on this same page and see only the Learning Management System, to read: the Library and the classrooms you allow (Hybrid, In-Person or both), with Class Feed, Learning Hub, Attendance, Scores, Class Members and Program Schedule, plus the signed E276C records you release and the Google Classroom classes you mark for them (Student Management, Learning Management System, Google Classroom). They see student names and IDs, but no phone numbers, emails, payments, attendance notes or quiz answers.${on() ? "" : " CDPH reviewers is Off under New features, so they see \"Coming Soon\"."}</p></section>`;
}
function wire() {
  $("rv-add").onclick = () => open(null);
  document.querySelectorAll("[data-rv]").forEach(b => b.onclick = () => open(D.reviewers.find(r => r.email === b.dataset.rv)));
}
function open(r) {
  $("layer").innerHTML = `<div class="scrim" data-close="1"></div>
  <div class="drawer" role="dialog" aria-modal="true" aria-labelledby="dh-title">
    <div class="dh"><div><h2 id="dh-title">${r ? C.esc(r.full_name) : "Add a CDPH reviewer"}</h2><p>${r ? C.esc(r.email) : "Learning Management System, view only"}</p></div><button class="x" type="button" data-close="1" aria-label="Close">×</button></div>
    <form class="db" id="rvf" autocomplete="off">
      <section><div class="fg">${C.field("rv-name", "Full name", r ? r.full_name : "")}${r ? "" : C.field("rv-email", "Email they sign in with", "", "email")}
        ${C.field("rv-until", "Last day of access (optional)", r && r.expires_on ? r.expires_on : "", "date")}</div></section>
      <section><h3>Classes they can open</h3>${C.chk("rv-hy", "Hybrid classes", !r || r.can_hybrid !== false)}${C.chk("rv-ip", "In-Person classes", !r || r.can_in_person !== false)}
        <p class="small-note">This covers the classrooms, the Library, E276C records and the Google Classroom classes you mark for reviewers.</p></section>
      ${r ? `<section>${C.chk("rv-active", "Can sign in", r.active)}</section>
      <section><h3>Password</h3><p class="small-note" id="st-pwstat">Checking sign-in status…</p>
        <div class="fg">${C.field("st-pw", "Temporary password", "", "password")}</div>
        <p style="margin-top:8px"><button class="ghost" type="button" id="st-pwgo">Set temporary password</button> <button class="ghost" type="button" id="st-unlock" hidden>Unlock sign-in</button> <span class="err" id="st-pwerr" hidden></span></p>
        <p class="small-note">Give it to them yourself (not by email). They choose their own the first time they sign in.</p></section>` : `<p class="small-note">After you add them, open Change to set a temporary password.</p>`}
    </form>
    <div class="df"><button class="primary" type="button" id="rv-save">${r ? "Save" : "Add reviewer"}</button><button class="ghost" type="button" data-close="1">Cancel</button>${r ? `<button class="danger" type="button" id="rv-del">Remove</button>` : ""}<span class="err" id="save-err" hidden></span></div></div>`;
  if (r) C.wireStaffPassword(r, false);
  $("rvf").addEventListener("submit", e => e.preventDefault());
  const fail = m => { const e = $("save-err"); e.hidden = false; e.textContent = m; $("rv-save").disabled = false; };
  $("rv-save").onclick = async () => {
    const hy = $("rv-hy").checked, ip = $("rv-ip").checked;
    if (!hy && !ip) return fail(r ? "Turn on at least one kind of class. To stop their access, turn off \"Can sign in\"." : "Turn on at least one kind of class.");
    const email = r ? r.email : $("rv-email").value.trim().toLowerCase(); $("save-err").hidden = true; $("rv-save").disabled = true;
    const { error } = await C.sb.rpc("reviewer_save", { p_email: email, p_name: $("rv-name").value.trim(), p_active: r ? $("rv-active").checked : true, p_expires: $("rv-until").value || null, p_hybrid: hy, p_in_person: ip }); if (error) return fail(C.errText(error));
    C.closeDrawer(); C.toast(r ? "Saved." : "Reviewer added. Open Change to set their temporary password."); C.refreshStaff();
  };
  if ($("rv-del")) $("rv-del").onclick = async () => {
    if (!(await C.askConfirm({ title: `Remove ${r.full_name}?`, text: "They won't be able to sign in any more. Your records aren't changed.", ok: "Remove", danger: true }))) return;
    const { error } = await C.sb.rpc("reviewer_remove", { p_email: r.email }); if (error) return fail(C.errText(error));
    C.closeDrawer(); C.toast("Reviewer removed."); C.refreshStaff();
  };
}

/* ---------------- the on/off switches (New features) ---------------- */
const on = () => ((C.S.settings || {}).features || {}).reviewers === "on";
const ROWS = {
  roles: ["Instructors", "Instructors open only the classes assigned to them. Nothing changes for admins and office staff, except that the Members card leaves Class Management.", () => C.rolesOn(),
    { title: "Turn on instructor access?", text: "Instructors can open the classes assigned to them. Only do this once CAL ACE has confirmed that CDPH approved it.", ok: "Turn on" },
    { title: "Turn off instructor access?", text: "Instructors can't open any class until it's back on. Their assigned classes are kept.", ok: "Turn off" }],
  reviewers: ["CDPH reviewers", "People on the CDPH reviewers list can read the Learning Management System, for the classes you allow each of them, and nothing else here.", on,
    { title: "Turn on CDPH reviewer access?", text: "Everyone on the CDPH reviewers list can sign in and read the classrooms you allow them, including student names, attendance and scores. They can't change anything.", ok: "Turn on" },
    { title: "Turn off CDPH reviewer access?", text: "Reviewers see \"Coming Soon\" until it's back on. The list is kept.", ok: "Turn off" }] };
const switchRow = () => Object.entries(ROWS).map(([f, [name, note, now]]) => `<div class="tc-rule"><div><b>${name}</b><small>${note}</small></div>
    <div class="tabs" role="group" aria-label="${name}">${[["off", "Off"], ["on", "On"]].map(([k, l]) => `<button type="button" data-rolefeat="${f}|${k}" aria-pressed="${now() === (k === "on")}">${l}</button>`).join("")}</div></div>`).join("");
function wireSwitch() {
  document.querySelectorAll("#feat [data-rolefeat]").forEach(b => b.onclick = async () => {
    const [f, k] = b.dataset.rolefeat.split("|"), [name, , now, yes, no] = ROWS[f]; if ((k === "on") === now()) return;
    if (!(await C.askConfirm(k === "on" ? yes : no))) return;
    const { data, error } = await C.sb.rpc("set_feature", { p_key: f, p_state: k });
    if (error) C.toast(C.errText(error)); else { C.S.settings.features = data; C.toast(`${name}: ${k === "on" ? "On" : "Off"}.`); }
    C.render();
  });
}

/* ---------------- what a CDPH reviewer sees ---------------- */
const V = { records: [], rooms: {}, progs: {}, room: null, kind: "theory" };
const PAGES = ["library", "lprogram", "classrooms", "classroom", "gclassroom", "rvrecords"];
async function reviewer(me, signOut) {
  $("gate").hidden = true; $("app").hidden = true;
  let el = $("reviewer"); if (!el) { el = document.createElement("div"); el.id = "reviewer"; el.className = "rv"; document.body.insertBefore(el, $("layer")); }
  const wrap = $("wrap");
  el.innerHTML = `<header class="rv-top"><div class="rv-brand"><img src="assets/brand/emblem.png" alt="" width="44" height="44"><div><b class="sm-name">CAL ACE Nursing Academy</b><small>CDPH review</small></div></div><span class="rv-who">${C.esc(me.name)} <button type="button" class="linkish" id="rv-out">Sign out</button><small>View only${me.expires_on ? ` · access ends ${C.esc(C.fmtDate(me.expires_on))}` : ""}</small></span></header><main class="rv-main rv-lms" id="rv-main"></main>`;
  $("rv-out").onclick = signOut; $("rv-main").appendChild(wrap);
  if (!me.on) { wrap.innerHTML = `<div class="empty tc-soon">${C.icon("book")}<h3>Coming Soon</h3><p>Your review page isn't open yet. CAL ACE Nursing Academy will let you know when it's ready.</p></div>`; return; }
  wrap.innerHTML = `<p class="small-note">Loading…</p>`;
  const { data, error } = await C.sb.rpc("reviewer_lms");
  if (error || !data) { wrap.innerHTML = `<p class="warn-note">${C.esc(error ? C.errText(error) : "Couldn't load the classes. Reload the page.")}</p>`; return; }
  const S = C.S; S.me = { email: me.email, full_name: me.name, role: "reviewer", permissions: {} };
  S.sites = data.sites; S.settings = { lms: data.deadline || {} }; S.page = "gclassroom";   // the first tab, and where reviewers land
  Object.assign(C.LC, { programs: data.programs, rooms: data.rooms, members: [], roomList: "active", tab: "feed", room: null, missing: false }); V.records = data.records;
  draw();
}
// render() for reviewers: only these pages exist. The classroom and program pages wait for their data.
async function draw() {
  const S = C.S, w = $("wrap"); if (!PAGES.includes(S.page)) S.page = "gclassroom";
  const at = [S.page, C.LC.room, C.LC.prog].join("|"); if (V.at !== at) { V.at = at; $("reviewer").scrollTop = 0; }   // a new page starts at the top
  if (S.page === "rvrecords") return drawRecords(w);
  const room = S.page === "classroom", id = room ? C.LC.room : S.page === "lprogram" ? C.LC.prog : null, box = room ? V.rooms : V.progs;
  if (id && !box[id]) {
    const page = S.page; w.innerHTML = `<p class="small-note">Loading…</p>`;
    const { data, error } = await C.sb.rpc(room ? "reviewer_room" : "reviewer_program", { p_id: id });
    if (S.page !== page || (room ? C.LC.room : C.LC.prog) !== id) return;
    if (error || !data) { S.page = room ? "classrooms" : "library"; C.toast(error ? C.errText(error) : "Couldn't open it. Try again."); return draw(); }
    box[id] = data;
  }
  if (room && id) { const d = V.rooms[id]; V.room = d; S.students = d.students; C.LC.members = d.members; }
  C.pages[S.page]();
}
const data = r => V.rooms[r.id] || { students: [], roster: [], feed: [], schedule: null };
const roster = r => { const d = data(r), ids = new Set(d.roster); return d.students.filter(s => ids.has(s.id)); };
const schedule = r => data(r).schedule || [];
// Hands each classroom tab the data it would have loaded itself.
function fill(what, x) {
  if (what === "hub") {
    const h = (x.classroom_id ? V.rooms[x.classroom_id] : V.progs[x.program_id] || { hub: {} }).hub, key = C.lhKeyOf(x);
    Object.assign(C.LH, { key, owner: x, topics: h.topics || [], res: h.res || [], quizzes: h.quizzes || [], qn: Object.fromEntries((h.quizzes || []).map(q => [q.id, { n: q.n, pts: +q.pts }])), open: new Set(), preview: false, missing: false });
    return;
  }
  const d = data(x);
  if (what === "feed") Object.assign(C.FD, { room: x.id, rows: d.feed, missing: false, drafts: {}, open: new Set() });
  if (what === "clin") { const g = d.clin.groups; Object.assign(C.CG, { room: x.id, missing: false, ...d.clin }); if (!g.some(y => y.id === C.CG.gid)) C.CG.gid = g.length ? g[0].id : null; }
  if (what === "scores") {
    if (C.LG.room !== x.id) { C.LG.sel.clear(); C.LG.show = "all"; }
    C.LG.quizzes = d.hub.quizzes; C.LG.room = x.id; C.GR.key = "room:" + x.id;
    C.GR.data = { roster: roster(x), atts: d.attempts, dls: d.deadlines, items: schedule(x), missing: false };
  }
}
function scheduleTab(t, r) {
  t.innerHTML = C.wsPublishedView(schedule(r), V.kind);
  t.querySelectorAll("[data-wskind]").forEach(b => b.onclick = () => { V.kind = b.dataset.wskind; scheduleTab(t, r); });
}
// Theory attendance, one column per class day.
function theory(r) {
  const esc = C.esc, d = data(r).theory || { days: [], marks: [] }, L = roster(r), at = new Map();
  d.marks.forEach(m => { const k = m.student_id + "|" + m.day; if (!at.has(k)) at.set(k, []); at.get(k).push(m); });
  if (!L.length || !d.days.length) return `<div class="lc-empty"><b>No theory attendance yet</b><p>It shows here once class days are recorded.</p></div>`;
  const md = x => { const y = new Date(x + "T00:00:00"); return `${y.toLocaleDateString("en-US", { weekday: "short" })}<br>${y.getMonth() + 1}/${y.getDate()}`; };
  const cell = (s, day) => { const m = at.get(s.id + "|" + day); if (!m) return `<td class="cg-c" title="${esc(C.fmtDate(day))} · Not recorded"></td>`;
    const here = m.filter(x => x.status === "present").length, st = here === m.length ? ["present", "✓", "Present"] : here ? ["partial", "½", "Part of the day"] : ["absent", "A", "Absent"];
    const h = m.reduce((n, x) => n + (+x.hours || 0), 0);
    return `<td class="cg-c ${st[0]}" title="${esc([C.fmtDate(day), st[2], h ? h + " h" : ""].filter(Boolean).join(" · "))}">${st[1]}</td>`; };
  return `<div class="cg-wrap"><table class="cg-tbl"><thead><tr><th class="cg-n" scope="col">Student</th>${d.days.map(x => `<th scope="col" title="${esc(C.fmtDate(x))}">${md(x)}</th>`).join("")}<th scope="col" class="cg-h">Days</th></tr></thead>
    <tbody>${L.map(s => `<tr><th scope="row" class="cg-n"><span>${esc(s.last_name + ", " + s.first_name)}</span>${s.student_code ? `<small>${esc(s.student_code)}</small>` : ""}</th>${d.days.map(x => cell(s, x)).join("")}<td class="cg-h"><b>${d.days.filter(x => (at.get(s.id + "|" + x) || []).some(m => m.status === "present")).length}</b>/${d.days.length}</td></tr>`).join("")}</tbody></table></div>
    <p class="cg-key"><span><b>✓</b> Present</span><span><b>½</b> Part of the day</span><span><b>A</b> Absent</span><span>Blank: not recorded</span></p>`;
}
function quizInfo(q) {
  if (!q) return;
  $("layer").innerHTML = `<div class="scrim" data-close="1"></div><div class="drawer" role="dialog" aria-modal="true" aria-labelledby="dh-title">
    <div class="dh"><div><h2 id="dh-title">${C.esc(q.title)}</h2><p>${q.is_final ? "Final exam" : q.module ? `Module ${q.module} quiz` : "Quiz"}</p></div><button class="x" type="button" data-close="1" aria-label="Close">×</button></div>
    <div class="db"><section><p>${q.n} ${q.n === 1 ? "question" : "questions"} · ${+q.pts} points · ${q.time_limit_min ? `${q.time_limit_min} minutes` : "no time limit"} · 79% to pass</p><p class="small-note">The questions and answers aren't shown here, to keep the quiz secure. Ask CAL ACE Nursing Academy if you need a copy.</p></section></div>
    <div class="df"><button class="ghost" type="button" data-close="1">Close</button></div></div>`;
}
function drawRecords(w) {
  const esc = C.esc, L = V.records, name = r => `${C.lab(C.PROGRAMS, r.program)}${r.track === "in_person" ? "" : " · " + TRACK[r.track]} · ${C.fmtDate(r.start_date)}`, by = new Map();
  L.forEach(r => { const k = name(r); if (!by.has(k)) by.set(k, []); by.get(k).push(r); });
  w.innerHTML = `<div class="lc-page">${C.subnav("rvrecords")}<header class="lc-head"><div><span class="lc-eyebrow">Student records</span><h2>E276C records</h2><p>Signed Individual Student Records released for your review.</p></div></header>
    ${[...by].map(([k, l], i) => `<div class="ws-card"><div class="ws-check-h"><h3>${esc(k)}</h3><button class="ghost" type="button" data-rvall="${i}">Print all</button></div>
      <ul class="mem-list">${l.map(r => `<li><span class="mem-av">${esc(r.data.name.slice(0, 1))}</span><span><b>${esc(r.data.name)}</b><small>Signed by ${esc(r.signer_name)} · ${esc(new Date(r.signed_at).toLocaleDateString("en-US", { timeZone: "America/Los_Angeles", month: "short", day: "numeric", year: "numeric" }))} · final grade ${C.qzPct(r.data.final_grade)}</small></span><button class="ghost" type="button" data-rvrec="${r.id}">Open</button></li>`).join("")}</ul></div>`).join("")
      || `<div class="lc-empty"><b>No records released yet</b><p>Signed E276C records show here once CAL ACE Nursing Academy releases them.</p></div>`}</div>`;
  C.wireSubnav(w);
  w.querySelectorAll("[data-rvrec]").forEach(b => b.onclick = () => C.rcPrint([L.find(r => r.id === +b.dataset.rvrec)]));
  w.querySelectorAll("[data-rvall]").forEach(b => b.onclick = () => C.rcPrint([...by.values()][+b.dataset.rvall]));
}

window.CalaceRoles = { init(c) { C = c; }, load, summary, section, wire, switchRow, wireSwitch, reviewer, draw, roster, schedule, fill, scheduleTab, theory, quizInfo };
})();
