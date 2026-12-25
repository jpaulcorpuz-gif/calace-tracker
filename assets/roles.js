/* Instructors and CDPH reviewers.
   - Staff & permissions: the CDPH reviewers list (admins only). Instructors are assigned in a classroom's Class Members.
   - The read-only page a CDPH reviewer sees after signing in.
   The rules themselves are in the database (migration 20261216000005_roles.sql); this file only shows them.
   Everything stays closed until an admin turns on "Instructors & CDPH reviewers" under New features. */
(function () {
"use strict";
let C = null, D = { access: [], reviewers: [], missing: true };
const $ = id => document.getElementById(id);
const TRACK = { weekday: "Weekday", weekend: "Weekend", in_person: "In-Person" };
const ends = c => [c.weekday_end, c.weekend_end].filter(Boolean).sort().pop() || c.start_date;
const today = () => new Intl.DateTimeFormat("en-CA", { timeZone: "America/Los_Angeles" }).format(new Date());

/* ---------------- Staff & permissions (admins) ---------------- */
async function load() {
  const { data, error } = await C.sb.rpc("roles_admin");
  D = error || !data ? { access: [], reviewers: [], missing: true } : { ...data, missing: false };
}
// One tick box per start date and schedule: running and upcoming first, then finished ones from the last year (or already ticked).
const key = (c, t) => `${c.id}|${t}`;
const mine = email => new Set(D.access.filter(a => a.email === email).flatMap(a => { const c = C.S.cohorts.find(x => x.id === a.cohort_id); return !c ? [] : c.program === "in_person" ? [key(c, "in_person")] : a.track ? [key(c, a.track)] : [key(c, "weekday"), key(c, "weekend")]; }));
function picker(email) {
  const on = mine(email), now = today(), old = new Date(Date.now() - 365 * 864e5).toISOString().slice(0, 10);
  const rows = C.S.cohorts.flatMap(c => (c.program === "in_person" ? ["in_person"] : ["weekday", "weekend"]).map(t => ({ c, t, k: key(c, t), end: (t === "weekday" ? c.weekday_end : t === "weekend" ? c.weekend_end : null) || ends(c) })));
  const live = rows.filter(r => !r.c.archived && r.end >= now).sort((a, b) => a.c.start_date.localeCompare(b.c.start_date)), done = rows.filter(r => (r.end < now || r.c.archived) && (r.end >= old || on.has(r.k))).sort((a, b) => b.c.start_date.localeCompare(a.c.start_date));
  const row = r => `<label class="chk"><input type="checkbox" data-cls="${r.k}"${on.has(r.k) ? " checked" : ""}> <span>${C.esc(C.lab(C.PROGRAMS, r.c.program))}${r.t === "in_person" ? "" : " · " + TRACK[r.t]} · starts ${C.esc(C.fmtDate(r.c.start_date))}</span></label>`;
  return `<div class="rv-pick">${live.map(row).join("") || `<p class="small-note">No running or upcoming start dates.</p>`}</div>
    ${done.length ? `<details class="rv-old"${done.some(r => on.has(r.k)) ? " open" : ""}><summary>Finished start dates (${done.length})</summary><div class="rv-pick">${done.map(row).join("")}</div></details>` : ""}`;
}
const picked = () => [...document.querySelectorAll("[data-cls]:checked")].map(i => { const [id, t] = i.dataset.cls.split("|"); return { cohort_id: +id, track: t === "in_person" ? null : t }; });
async function savePicked(email) {
  const { error } = await C.sb.rpc("class_access_save", { p_email: email, p_rows: picked() });
  return error ? C.errText(error) : "";
}
const count = email => mine(email).size;
const summary = m => { const n = count(m.email); return n ? `Assigned classes only: ${n} ${n === 1 ? "class" : "classes"}` : "No classes assigned yet"; };
const ended = r => !!(r.expires_on && r.expires_on < today());
function section() {
  if (D.missing) return "";
  const L = D.reviewers;
  return `<section class="ov-sec" id="rvs"><h2>CDPH reviewers <span class="cnt">${L.length}</span></h2>
    ${L.length ? `<div class="ov-tablewrap staff-wrap"><table class="ledger-table staff-table"><thead><tr><th>Name</th><th>Email</th><th>Classes</th><th>Status</th><th></th></tr></thead><tbody>
      ${L.map(r => { const n = count(r.email); return `<tr class="${r.active && !ended(r) ? "" : "off"}"><td><b>${C.esc(r.full_name)}</b></td><td>${C.esc(r.email)}</td><td>${n ? `${n} ${n === 1 ? "class" : "classes"}` : "None yet"}</td>
        <td>${!r.active ? "Can't sign in" : ended(r) ? `Ended ${C.esc(C.fmtDate(r.expires_on))}` : r.expires_on ? `Until ${C.esc(C.fmtDate(r.expires_on))}` : "Active"}</td><td><button class="doc__name" type="button" data-rv="${C.esc(r.email)}">Change</button></td></tr>`; }).join("")}</tbody></table></div>` : ""}
    <p style="margin:12px 0 0"><button class="ghost" type="button" id="rv-add">+ Add a reviewer</button></p>
    <p class="small-note">Reviewers sign in on this same page but never see the tracker. They only read, for the classes you assign: the published Program Schedule, published materials, and the signed E276C records you release to them.${C.rolesOn() ? "" : " Until you turn it on under New features, they see \"Coming Soon\"."}</p></section>`;
}
function wire() {
  $("rv-add").onclick = () => open(null);
  document.querySelectorAll("[data-rv]").forEach(b => b.onclick = () => open(D.reviewers.find(r => r.email === b.dataset.rv)));
}
function open(r) {
  $("layer").innerHTML = `<div class="scrim" data-close="1"></div>
  <div class="drawer" role="dialog" aria-modal="true" aria-labelledby="dh-title">
    <div class="dh"><div><h2 id="dh-title">${r ? C.esc(r.full_name) : "Add a CDPH reviewer"}</h2><p>${r ? C.esc(r.email) : "Read-only access to the classes you choose"}</p></div><button class="x" type="button" data-close="1" aria-label="Close">×</button></div>
    <form class="db" id="rvf" autocomplete="off">
      <section><div class="fg">${C.field("rv-name", "Full name", r ? r.full_name : "")}${r ? "" : C.field("rv-email", "Email they sign in with", "", "email")}
        ${C.field("rv-until", "Last day of access (optional)", r && r.expires_on ? r.expires_on : "", "date")}</div></section>
      <section><h3>Assigned classes</h3>${picker(r ? r.email : "")}</section>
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
    const email = r ? r.email : $("rv-email").value.trim().toLowerCase(), rows = picked(); $("rv-save").disabled = true;
    const { error } = await C.sb.rpc("reviewer_save", { p_email: email, p_name: $("rv-name").value.trim(), p_active: r ? $("rv-active").checked : true, p_expires: $("rv-until").value || null }); if (error) return fail(C.errText(error));
    const a = await C.sb.rpc("class_access_save", { p_email: email, p_rows: rows }); if (a.error) return fail(C.errText(a.error));
    C.closeDrawer(); C.toast(r ? "Saved." : "Reviewer added. Open Change to set their temporary password."); C.refreshStaff();
  };
  if ($("rv-del")) $("rv-del").onclick = async () => {
    if (!(await C.askConfirm({ title: `Remove ${r.full_name}?`, text: "They won't be able to sign in any more. Your records aren't changed.", ok: "Remove", danger: true }))) return;
    const { error } = await C.sb.rpc("reviewer_remove", { p_email: r.email }); if (error) return fail(C.errText(error));
    C.closeDrawer(); C.toast("Reviewer removed."); C.refreshStaff();
  };
}

/* ---------------- the on/off switch (New features) ---------------- */
const switchRow = () => `<div class="tc-rule"><div><b>Instructors &amp; CDPH reviewers</b><small>Instructors open only the classes assigned to them; CDPH reviewers get a read-only page. Nothing changes for admins and office staff, except that the Members card leaves Student Management.</small></div>
    <div class="tabs" role="group" aria-label="Instructors and CDPH reviewers">${[["off", "Off"], ["on", "On"]].map(([k, l]) => `<button type="button" data-rolefeat="${k}" aria-pressed="${C.rolesOn() === (k === "on")}">${l}</button>`).join("")}</div></div>`;
function wireSwitch() {
  document.querySelectorAll("#feat [data-rolefeat]").forEach(b => b.onclick = async () => {
    const k = b.dataset.rolefeat; if ((k === "on") === C.rolesOn()) return;
    if (!(await C.askConfirm(k === "on" ? { title: "Turn on instructor and reviewer access?", text: "Instructors and CDPH reviewers can open the classes assigned to them. Only do this once CAL ACE has confirmed that CDPH approved it.", ok: "Turn on" }
      : { title: "Turn off instructor and reviewer access?", text: "Instructors and reviewers can't open any class until it's back on. Their assigned classes are kept.", ok: "Turn off" }))) return;
    const { data, error } = await C.sb.rpc("set_feature", { p_key: "roles", p_state: k });
    if (error) C.toast(C.errText(error)); else { C.S.settings.features = data; C.toast("Instructors & CDPH reviewers: " + (k === "on" ? "On." : "Off.")); }
    C.render();
  });
}

/* ---------------- a CDPH reviewer's page ---------------- */
const V = { me: null, k: "", tab: "schedule", kind: "theory", data: null, err: "" };
function reviewer(me, signOut) {
  V.me = me; V.k = me.classes.length ? `${me.classes[0].cohort_id}|${me.classes[0].track}` : "";
  $("gate").hidden = true; $("app").hidden = true;
  let el = $("reviewer"); if (!el) { el = document.createElement("div"); el.id = "reviewer"; el.className = "rv"; document.body.insertBefore(el, $("layer")); }
  el.innerHTML = `<header class="rv-top"><div><b class="sm-name">strm<span>era.</span></b><small>CAL ACE Nursing Academy · CDPH review</small></div><span class="rv-who">${C.esc(me.name)} <button type="button" class="linkish" id="rv-out">Sign out</button></span></header><main class="rv-main" id="rv-main"></main>`;
  $("rv-out").onclick = signOut;
  if (!me.on || !me.classes.length) { $("rv-main").innerHTML = `<div class="empty tc-soon">${C.icon("book")}<h3>${me.on ? "No classes assigned yet" : "Coming Soon"}</h3><p>${me.on ? "CAL ACE Nursing Academy will assign the classes for your review." : "Your review page isn't open yet. CAL ACE Nursing Academy will let you know when it's ready."}</p></div>`; return; }
  fetchClass();
}
async function fetchClass() {
  V.data = null; V.err = ""; draw(); const k = V.k, [id, t] = k.split("|");
  const { data, error } = await C.sb.rpc("reviewer_class", { p_cohort: +id, p_track: t }); if (k !== V.k) return;
  if (error) V.err = C.errText(error); else V.data = data; draw();
}
function draw() {
  const esc = C.esc, d = V.data, cls = V.me.classes, cur = cls.find(c => `${c.cohort_id}|${c.track}` === V.k), name = c => `${C.lab(C.PROGRAMS, c.program)}${c.track === "in_person" ? "" : " · " + TRACK[c.track]} · ${C.fmtDate(c.start_date)}`;
  const tabs = [["schedule", "Program Schedule"], ["materials", d ? `Materials · ${d.materials.length}` : "Materials"], ["records", d ? `E276C records · ${d.records.length}` : "E276C records"]];
  const none = (h, p) => `<div class="ws-card"><h3>${h}</h3><p class="small-note">${p}</p></div>`;
  const mat = m => `<li class="mat-row"><span class="mat-ic">${C.icon(C.MAT_ICON[m.kind] || "link")}</span><span class="mat-tx"><b>${esc(m.title)}</b><small>${esc(C.lab(C.MAT_KINDS, m.kind))} · ${esc(m.file_path ? m.file_name || "File" : C.matHost(m.url))}</small>${m.description ? `<small class="mat-desc">${esc(m.description)}</small>` : ""}</span><button class="ghost mat-open" type="button" data-rvmat="${m.id}">Open</button></li>`;
  const materials = () => { const g = new Map(); d.materials.forEach(m => { const k = m.module ? `Module ${m.module} · ${C.MODULES[m.module - 1] || ""}` : m.section === "reviewers" ? "Reviewers" : m.section === "final" ? "Final Examination" : "Program resources"; if (!g.has(k)) g.set(k, []); g.get(k).push(m); });
    return [...g].map(([k, l]) => `<section class="ws-card"><h3>${esc(k)}</h3><ul class="mat-list">${l.map(mat).join("")}</ul></section>`).join("") || none("No materials yet", "Published materials for this class show here."); };
  const records = () => d.records.length ? `<div class="ws-card"><div class="ws-check-h"><div><h3>Released E276C records</h3><p class="small-note">Signed Individual Student Records released for your review.</p></div><button class="ghost" type="button" id="rv-all">Print all</button></div>
      <ul class="mem-list">${d.records.map(r => `<li><span class="mem-av">${esc(r.data.name.slice(0, 1))}</span><span><b>${esc(r.data.name)}</b><small>Signed by ${esc(r.signer_name)} · ${esc(new Date(r.signed_at).toLocaleDateString("en-US", { timeZone: "America/Los_Angeles", month: "short", day: "numeric", year: "numeric" }))} · final grade ${C.qzPct(r.data.final_grade)}</small></span><button class="ghost" type="button" data-rvrec="${r.id}">Open</button></li>`).join("")}</ul></div>`
    : none("No records released yet", "Signed E276C records show here once CAL ACE Nursing Academy releases them.");
  $("rv-main").innerHTML = `<h1>Class review</h1><p class="rv-sub">Read only. ${V.me.expires_on ? `Your access ends ${esc(C.fmtDate(V.me.expires_on))}.` : ""}</p>
    <div class="att-bar lms-bar"><div class="f"><label for="rv-cls">Class</label><select id="rv-cls">${cls.map(c => `<option value="${c.cohort_id}|${c.track}"${c === cur ? " selected" : ""}>${esc(name(c))}</option>`).join("")}</select></div></div>
    <div class="tabs ws-tabs" role="group" aria-label="Show">${tabs.map(([k, l]) => `<button type="button" data-rvtab="${k}" aria-pressed="${V.tab === k}">${esc(l)}</button>`).join("")}</div>
    ${V.err ? `<p class="warn-note">${esc(V.err)}</p>` : !d ? `<p class="small-note">Loading…</p>` : V.tab === "schedule" ? C.wsPublishedView(d.schedule && d.schedule.items, V.kind) : V.tab === "materials" ? materials() : records()}`;
  const q = (s, f) => $("rv-main").querySelectorAll(s).forEach(f);
  $("rv-cls").onchange = e => { V.k = e.target.value; fetchClass(); };
  q("[data-rvtab]", b => b.onclick = () => { V.tab = b.dataset.rvtab; draw(); });
  q("[data-wskind]", b => b.onclick = () => { V.kind = b.dataset.wskind; draw(); });
  q("[data-rvmat]", b => b.onclick = () => C.matOpen(d.materials.find(m => m.id === +b.dataset.rvmat)));
  q("[data-rvrec]", b => b.onclick = () => C.rcPrint([d.records.find(r => r.id === +b.dataset.rvrec)]));
  if ($("rv-all")) $("rv-all").onclick = () => C.rcPrint(d.records);
}

window.CalaceRoles = { init(c) { C = c; }, load, picker, savePicked, summary, section, wire, switchRow, wireSwitch, reviewer };
})();
