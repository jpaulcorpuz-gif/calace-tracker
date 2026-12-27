/* Google Classroom, view only (Student Management > Learning Management System > Google Classroom). An admin connects the office
   account once; staff then see its classes here without a Google sign-in. All data comes from the "gclassroom" Edge Function.
   CDPH reviewers get the same page for the classes an admin marked for them (Hybrid or In-Person), without announcements. */
(() => {
"use strict";
let C = null, seq = 0;
const V = { st: null, list: null, more: false, course: null, data: null, tab: "announcements", arch: false, err: "", lay: null, marks: null, gr: null };   // gr: { data, err, code } of the open class, read when the Grades tab opens
const $ = id => document.getElementById(id), esc = v => C.esc(v), here = () => C.S.page === "gclassroom";
const TABS = [["announcements", "Announcements"], ["work", "Classwork"], ["materials", "Materials"], ["grades", "Grades"]];
const tabs = () => C.isReviewer() ? TABS.slice(1) : TABS;
const day = (s, time) => { const d = new Date(s); return !s || isNaN(d) ? "" : d.toLocaleString("en-US", { timeZone: "America/Los_Angeles", month: "short", day: "numeric", year: "numeric", ...(time ? { hour: "numeric", minute: "2-digit" } : {}) }); };
const ext = (url, label, cls) => url ? `<a class="${cls}" href="${esc(url)}" target="_blank" rel="noopener">${label}</a>` : "";
// Plain text from Google: escaped first, then web addresses become links.
const text = t => esc(t).replace(/https?:\/\/(?:(?!&quot;|&#39;|&lt;|&gt;)[^\s<])+/g, u => { const m = u.match(/^(.*?)([.,;:!?)]*)$/); return `<a href="${m[1]}" target="_blank" rel="noopener">${m[1]}</a>${m[2]}`; });
// Google sends the newest first, so Module 17 would come before Module 1. Numbered titles go 1, 2, 3…; the rest follow in Google's order.
const NUM = [/\bmod(?:ule)?s?[\s.#:_-]*(\d{1,2})(?!\d|\s*(?:[-–—&]|to|and|through)\s*\d)/i, /\b(?:quiz|chapter|unit|week|lesson|part|slides?|test|day|section)[\s.#:_-]*(\d{1,2})(?!\d|\s*(?:[-–—&/]|to|and|through)\s*\d)/i, /^\W*(\d{1,2})(?=[\s.):_-])(?!\s*[-–—]\s*\d)/];
const num = t => { for (const re of NUM) { const m = re.exec(t || ""); if (m) return +m[1]; } return Infinity; };
const inOrder = (list, name) => list.map((x, i) => ({ x, i, n: num(name(x)) })).sort((a, b) => a.n === b.n ? (a.n < Infinity && String(name(a.x)).localeCompare(String(name(b.x)), "en", { numeric: true })) || a.i - b.i : a.n - b.n).map(o => o.x);

async function call(path, body) {
  const { data } = await C.sb.auth.getSession(), token = data.session && data.session.access_token;
  let res;
  try { res = await fetch(C.url + path, { method: body ? "POST" : "GET", headers: { Authorization: "Bearer " + token, apikey: C.key, ...(body ? { "Content-Type": "application/json" } : {}) }, ...(body ? { body: JSON.stringify(body) } : {}) }); }
  catch (e) { throw new Error("Couldn't reach the server. Check your internet and try again."); }
  const j = await res.json().catch(() => ({}));
  if (!res.ok) throw Object.assign(new Error(j.error || `Google Classroom didn't answer (${res.status}).`), { code: j.code });
  return j;
}
/* ---- Pin, drag and move the cards. One arrangement for all staff (table google_classroom_layout); Google itself isn't changed.
   lay.pinned: pinned ids in order. lay.sort: the other ids in order. A class in neither is new and shows first, in Google's order. */
// Which classes CDPH reviewers may see: { course id: "hybrid" | "in_person" }. Admins only; the function checks it again for reviewers.
async function readMarks() {
  if (!C.isAdmin()) return null;
  const { data, error } = await C.sb.from("google_classroom_reviewer_classes").select("course_id, kind");
  return error || !data ? null : Object.fromEntries(data.map(x => [x.course_id, x.kind]));
}
async function mark(sel) {
  const id = sel.dataset.gcrv, kind = sel.value || null, c = V.list.find(x => x.id === id); sel.disabled = true;
  const { error } = await C.sb.rpc("gclassroom_reviewer_mark", { p_course: id, p_name: c.name, p_kind: kind });
  sel.disabled = false;
  if (error) { sel.value = V.marks[id] || ""; return C.toast(C.errText(error)); }
  if (kind) V.marks[id] = kind; else delete V.marks[id];
  C.toast(kind ? `CDPH reviewers with ${kind === "hybrid" ? "Hybrid" : "In-Person"} access can see this class.` : "CDPH reviewers can't see this class.");
}
const canArrange = () => !!V.lay && C.can("training", 2);
async function readLayout() {
  const { data, error } = await C.sb.from("google_classroom_layout").select("pinned, sort").eq("id", 1).maybeSingle();
  if (error) throw error;
  return data ? { pinned: data.pinned || [], sort: data.sort || [] } : null;
}
function arrange(list, lay) {
  const L = lay || { pinned: [], sort: [] }, by = new Map(list.map(c => [c.id, c])), pick = ids => ids.map(i => by.get(i)).filter(Boolean);
  const pinned = pick(L.pinned), known = new Set([...L.pinned, ...L.sort]);
  return { pinned, rest: [...list.filter(c => !known.has(c.id)), ...pick(L.sort.filter(i => !L.pinned.includes(i)))] };
}
// Where a card goes: { pin, by: -1 | 1 } one place, { pin, end: "top" | "bottom" }, or { pin, at: id, after } next to another card.
function moved(lay, id, to) {
  const shown = V.list.filter(c => c.archived === V.arch), a = arrange(shown, lay), ids = { pinned: a.pinned.map(c => c.id), rest: a.rest.map(c => c.id) };
  const key = to.pin ? "pinned" : "rest", from = ids[key].indexOf(id);
  ids.pinned = ids.pinned.filter(i => i !== id); ids.rest = ids.rest.filter(i => i !== id);
  const l = ids[key]; let n = to.end === "bottom" ? l.length : 0;
  if (to.by) n = Math.max(0, Math.min(l.length, from + to.by));
  else if (to.at) { const i = l.indexOf(to.at); n = i < 0 ? 0 : i + (to.after ? 1 : 0); }
  l.splice(n, 0, id);
  const here = new Set(shown.map(c => c.id)), away = x => x.filter(i => !here.has(i));   // the other tab's classes keep their places
  return { pinned: [...ids.pinned, ...away(lay.pinned)], sort: [...ids.rest, ...away(lay.sort)] };
}
let saving = Promise.resolve();
function move(id, to, msg) {
  V.lay = moved(V.lay, id, to); render();
  const b = document.querySelector(`[data-gcrm="${CSS.escape(id)}"]`); if (b) b.focus({ preventScroll: !to.end });
  saving = saving.then(async () => {
    try {
      const next = moved(await readLayout() || { pinned: [], sort: [] }, id, to);   // start from what other staff saved meanwhile
      const { data, error } = await C.sb.from("google_classroom_layout").update(next).eq("id", 1).select("id");
      if (error || !data || !data.length) throw error || new Error("not saved");
      C.toast(msg);
    } catch (e) { C.toast("That move wasn't saved. Check your internet and try again."); try { V.lay = await readLayout(); } catch (e2) { /* keep what's on screen */ } render(); }
  });
}
function cardMenu(btn) {
  const id = btn.dataset.gcrm, a = arrange(V.list.filter(c => c.archived === V.arch), V.lay), pin = a.pinned.some(c => c.id === id), l = pin ? a.pinned : a.rest, i = l.findIndex(c => c.id === id);
  C.menu(btn, [{ label: pin ? "Unpin" : "Pin to top", run: () => pinCard(id) }, "-",
    { label: "Move to the front", off: i === 0, run: () => move(id, { pin, end: "top" }, "Class moved.") }, { label: "Move one place earlier", off: i === 0, run: () => move(id, { pin, by: -1 }, "Class moved.") },
    { label: "Move one place later", off: i === l.length - 1, run: () => move(id, { pin, by: 1 }, "Class moved.") }, { label: "Move to the end", off: i === l.length - 1, run: () => move(id, { pin, end: "bottom" }, "Class moved.") }]);
}
function pinCard(id) { const on = V.lay.pinned.includes(id); move(id, on ? { pin: false, end: "top" } : { pin: true, end: "bottom" }, on ? "Class unpinned." : "Class pinned for all staff."); }
function wireDrag(w) {
  let id = null;
  const clear = () => w.querySelectorAll(".gcr-before,.gcr-after").forEach(x => x.classList.remove("gcr-before", "gcr-after"));
  w.querySelectorAll("[data-gcrc]").forEach(el => {
    const after = e => { const b = el.getBoundingClientRect(); return e.clientX > b.left + b.width / 2; };
    el.ondragstart = e => { id = el.dataset.gcrc; e.dataTransfer.effectAllowed = "move"; e.dataTransfer.setData("text/plain", el.querySelector("h3").textContent); el.classList.add("gcr-drag"); };
    el.ondragend = () => { id = null; clear(); el.classList.remove("gcr-drag"); };
    el.ondragover = e => { if (!id) return; e.preventDefault(); e.dataTransfer.dropEffect = "move"; clear(); if (id !== el.dataset.gcrc) el.classList.add(after(e) ? "gcr-after" : "gcr-before"); };
    el.ondrop = e => { if (!id) return; e.preventDefault(); const me = id, at = el.dataset.gcrc, side = after(e), pin = V.lay.pinned.includes(at), was = V.lay.pinned.includes(me); id = null; clear();
      if (me !== at) move(me, { pin, at, after: side }, pin === was ? "Class moved." : pin ? "Class pinned for all staff." : "Class unpinned."); };
  });
}
async function load(what) {   // what: "all" or "course"
  const n = ++seq; V.err = ""; V.gr = null;
  if (what === "all") { V.st = V.list = null; V.course = V.data = null; } else V.data = null;
  render();
  try {
    if (what === "all") { const st = await call("status"); if (n !== seq) return; V.st = st; if (st.connected) { render(); const [r, lay, marks] = await Promise.all([call("courses"), C.isReviewer() ? null : readLayout().catch(() => null), readMarks().catch(() => null)]); if (n !== seq) return; V.lay = lay; V.marks = marks; V.list = r.courses; V.more = r.more; } }
    else { const d = await call("course?id=" + encodeURIComponent(V.course)); if (n !== seq) return; V.data = d; }
  } catch (e) { if (n !== seq) return; V.err = e.message; }
  render();
  if (what === "course" && V.data && V.tab === "grades") loadGrades();
}
async function loadGrades() {
  if (V.gr) return;
  const mine = V.gr = {}; render();
  try { mine.data = await call("grades?id=" + encodeURIComponent(V.course)); } catch (e) { mine.err = e.message; mine.code = e.code; }
  if (V.gr === mine) render();
}
// Students down the side, classwork across. Average: of the graded work only, each piece counted the same.
const pts = n => String(Math.round(n * 100) / 100);
function gradesView() {
  const g = V.gr || {};
  if (g.err) return `<div class="lc-empty"><b>${g.code === "reconnect" ? "Grades need one more Google permission." : "The grades didn't load."}</b><p>${esc(g.code !== "reconnect" ? g.err : C.isAdmin() ? `Connect once more as ${C.account} and tick every Google Classroom box, so strmera can also read the students' names. It stays view only.` : "An admin has to connect Google Classroom one more time.")}</p>
    ${g.code !== "reconnect" ? `<button type="button" class="ghost" id="gcr-gagain">Try again</button>` : C.isAdmin() ? `<button type="button" class="primary" id="gcr-connect">Connect ${esc(C.account)}</button>` : ""}</div>`;
  if (!g.data) return `<p class="small-note">Loading grades…</p>`;
  const d = g.data, name = s => s.last ? `${s.last}, ${s.first}` : s.first || s.full || "No name", now = Date.now();
  if (!d.students.length || !d.work.length) return `<div class="lc-empty"><b>${d.students.length ? "No classwork in this class yet." : "No students have joined this class."}</b></div>`;
  const students = [...d.students].sort((a, b) => name(a).localeCompare(name(b), "en", { sensitivity: "base" }));
  const by = new Map(); d.work.forEach(x => by.set(x.topic, [...(by.get(x.topic) || []), x]));
  const work = inOrder([...by], t => t[0]).flatMap(([, xs]) => inOrder(xs, x => x.title));
  const cell = (s, x) => {
    const c = (d.cells[s.id] || {})[x.id], t = (cls, txt, tip) => `<td class="gr-c ${cls}" title="${esc(`${x.title}: ${tip}`)}">${txt}</td>`;
    if (!c) return t("na", "·", "not assigned to this student");
    if (c.grade != null) return t("", `${pts(c.grade)}${x.points ? `<small>/${pts(x.points)}</small>` : ""}${c.draft ? "<sup>*</sup>" : ""}`, (c.draft ? "graded, not returned to the student yet" : "graded") + (c.late ? ", handed in late" : ""));
    if (c.done) return t("open", "Turned in", "turned in, no grade in Google Classroom" + (c.late ? ", late" : ""));
    return x.due && new Date(x.due) < now ? t("miss", "Missing", "past due, not turned in") : t("open", "–", "not turned in yet");
  };
  const avg = s => { const l = work.map(x => ({ c: (d.cells[s.id] || {})[x.id], x })).filter(o => o.c && o.c.grade != null && o.x.points > 0); return `<td class="gr-c"><b>${l.length ? Math.round(l.reduce((t, o) => t + o.c.grade / o.x.points, 0) / l.length * 100) + "%" : "–"}</b><small class="gcr-of">${l.length} of ${work.length}</small></td>`; };
  return `<p class="small-note">${students.length} ${students.length === 1 ? "student" : "students"}. Average counts graded work only; the small number is how many are graded. <b>Turned in</b> means Google Classroom has no grade yet. * means the grade isn't returned to the student yet.</p>
    ${d.more ? `<p class="small-note">This is a very big class, so some grades may be left out.${C.isReviewer() ? "" : " Open it in Google Classroom for all of them."}</p>` : ""}
    <div class="ov-tablewrap gr-scroll gcr-grades"><table class="gr-grid"><thead><tr><th class="gr-name" scope="col">Student</th><th scope="col">Average</th>${work.map(x => `<th scope="col" title="${esc(x.title)}">${esc(x.title)}</th>`).join("")}</tr></thead>
    <tbody>${students.map(s => `<tr><th class="gr-name" scope="row">${esc(name(s))}</th>${avg(s)}${work.map(x => cell(s, x)).join("")}</tr>`).join("")}</tbody></table></div>`;
}

function connectBox(again) {
  if (C.isReviewer()) return `<div class="lc-empty"><b>Google Classroom isn't available right now.</b><p>Please let CAL ACE Nursing Academy know.</p></div>`;
  if (!C.isAdmin()) return `<div class="lc-empty"><b>${again ? "Google Classroom needs to be connected again." : "Google Classroom isn't connected yet."}</b><p>An admin can connect it on this page.</p></div>`;
  return `<div class="lc-empty"><b>${again ? "Connect Google Classroom again" : "Connect Google Classroom"}</b><p>Sign in once as <b>${esc(C.account)}</b> and tick every Google Classroom box. Staff can then see its classes here without signing in to Google. They can't post, grade or change anything.</p>
    <button type="button" class="primary" id="gcr-connect">Connect ${esc(C.account)}</button></div>`;
}
function item(x) {
  const meta = [x.kind, x.due ? "Due " + day(x.due, true) : "", x.points != null ? `${x.points} points` : "", x.created ? "Posted " + day(x.created) : ""].filter(Boolean).join(" · ");
  return `<article class="gcr-item">${x.title ? `<h4>${esc(x.title)}</h4>` : ""}<p class="small-note">${esc(meta)}</p>${x.text ? `<p class="gcr-text">${text(x.text)}</p>` : ""}
    ${x.files.length ? `<ul class="gcr-files">${inOrder(x.files, f => f.title).map(f => `<li>${ext(f.url, esc(f.title), "lnk") || esc(f.title)} <small>${esc(f.kind)}</small></li>`).join("")}</ul>` : ""}</article>`;
}
function items(list) {
  if (!list.length) return `<div class="lc-empty"><b>Nothing here yet.</b></div>`;
  const by = new Map(); list.forEach(x => { const k = x.topic || ""; by.set(k, [...(by.get(k) || []), x]); });
  return inOrder([...by], g => g[0]).map(([k, xs]) => `${k || by.size > 1 ? `<h3 class="gcr-topic">${esc(k || "No topic")}</h3>` : ""}${inOrder(xs, x => x.title).map(item).join("")}`).join("");
}
function courseView() {
  const c = V.list.find(x => x.id === V.course), d = V.data;
  return `<button type="button" class="ghost lc-back" id="gcr-back">‹ All classes</button>
    <header class="lc-hero" style="--c:#117361"><div><span class="lc-kicker">${c.archived ? "Archived class" : "Google Classroom"}</span><h2>${esc(c.name)}</h2>${c.section || c.room ? `<p>${esc([c.section, c.room].filter(Boolean).join(" · "))}</p>` : ""}</div>
      ${ext(c.url, "Open in Google Classroom", "lc-gc")}</header>
    <div class="tabs lc-tabs" role="group" aria-label="Show">${tabs().map(([k, l]) => `<button type="button" data-gcrt="${k}" aria-pressed="${V.tab === k}">${l}${d && d[k] ? ` <small>${d[k].length}</small>` : ""}</button>`).join("")}</div>
    ${V.tab === "grades" && d ? gradesView() : d ? `${d.more ? `<p class="small-note">This is a big class, so only the newest items are shown.${C.isReviewer() ? "" : " Open it in Google Classroom for the rest."}</p>` : ""}<div class="gcr-list">${items(d[V.tab])}</div>` : V.err ? "" : `<p class="small-note">Loading…</p>`}`;
}
function listView() {
  const shown = V.list.filter(c => c.archived === V.arch), a = arrange(shown, V.lay), edit = canArrange();
  const card = (c, pin) => `<article class="lc-card lc-room${edit ? " gcr-move" : ""}" style="--c:#117361"${edit ? ` draggable="true" data-gcrc="${esc(c.id)}"` : ""}>
      ${edit ? `<div class="gcr-tools"><button type="button" class="gcr-pin" data-gcrp="${esc(c.id)}" aria-pressed="${pin}" aria-label="${pin ? "Unpin" : "Pin"} ${esc(c.name)}" title="${pin ? "Unpin" : "Pin to top"}">📌</button><button type="button" class="lc-dots" data-gcrm="${esc(c.id)}" aria-label="Move ${esc(c.name)}" aria-haspopup="menu">⋯</button></div>` : ""}
      <h3>${esc(c.name)}</h3><p class="lc-desc">${esc([c.section, c.room].filter(Boolean).join(" · "))}</p>
      ${V.marks ? `<label class="gcr-rv">CDPH reviewers <select data-gcrv="${esc(c.id)}">${[["", "Not shown"], ["hybrid", "Hybrid"], ["in_person", "In-Person"]].map(([k, l]) => `<option value="${k}"${(V.marks[c.id] || "") === k ? " selected" : ""}>${l}</option>`).join("")}</select></label>` : ""}
      <div class="lc-foot"><button type="button" class="lc-open" data-gcro="${esc(c.id)}">View class <span aria-hidden="true">→</span></button></div></article>`;
  const grid = (l, pin) => `<div class="lc-grid">${l.map(c => card(c, pin)).join("")}</div>`;
  return `<div class="tabs lc-tabs" role="group" aria-label="Show">${[[false, "Active"], [true, "Archived"]].map(([k, l]) => `<button type="button" data-gcra="${k}" aria-pressed="${V.arch === k}">${l} <small>${V.list.filter(c => c.archived === k).length}</small></button>`).join("")}</div>
    ${V.more ? `<p class="small-note">Only the 500 newest classes are shown.</p>` : ""}
    ${edit && shown.length > 1 ? `<p class="small-note">Drag a class to move it, or use 📌 and ⋯. All staff see the same order. Google Classroom itself doesn't change.</p>` : ""}
    ${V.marks ? `<p class="small-note">To show a class to CDPH reviewers, set <b>CDPH reviewers</b> on its card to Hybrid or In-Person. They then see its classwork, materials and grades with student names, but no announcements, quiz links or answer files.</p>` : ""}
    ${shown.length ? `${a.pinned.length ? `<h3 class="gcr-topic">Pinned</h3>${grid(a.pinned, true)}${a.rest.length ? `<h3 class="gcr-topic">Other classes</h3>` : ""}` : ""}${a.rest.length ? grid(a.rest, false) : ""}`
      : `<div class="lc-empty"><b>${C.isReviewer() ? `No ${V.arch ? "archived" : "active"} classes to show here yet.` : V.arch ? "No archived classes." : "No active classes in this account."}</b></div>`}`;
}
function render() {
  const w = $("wrap"); if (!w || !here()) return;
  const ended = /connect(ed)? (it )?again|has ended/i.test(V.err);
  const body = V.st && !V.st.connected ? connectBox(false) : ended ? connectBox(true) : V.course && V.list ? courseView() : V.list ? listView() : V.err ? "" : `<p class="small-note">Loading…</p>`;
  w.innerHTML = `<div class="lc-page">${C.subnav("gclassroom")}
    <header class="lc-head"><div><span class="lc-eyebrow">View only</span><h2>Google Classroom</h2><p>${C.isReviewer() ? "Classwork, materials and grades from the school's Google Classroom. Some files open in Google and may ask you to sign in or request access." : `Classes from ${esc(C.account)}. To post, grade or edit, open Google Classroom.`}</p></div>
      <div class="lc-actions">${ext(C.isReviewer() ? "" : C.link, "Open Google Classroom", "lc-gc")}${V.st ? `<button type="button" class="ghost" id="gcr-refresh">Refresh</button>` : ""}${V.st && V.st.connected && C.isAdmin() ? `<button type="button" class="linkish-ink" id="gcr-off">Disconnect</button>` : ""}</div></header>
    ${V.err ? `<div class="gcr-err" role="alert">${esc(V.err)} ${ended ? "" : `<button type="button" class="linkish-ink" id="gcr-again">Try again</button>`}</div>` : ""}${body}</div>`;
  C.wireSubnav(w);
  const on = (id, f) => { if ($(id)) $(id).onclick = f; }, again = () => load(V.course && V.list ? "course" : "all");
  on("gcr-again", again); on("gcr-refresh", again);
  on("gcr-back", () => { seq++; V.course = V.data = V.gr = null; V.err = ""; render(); });
  on("gcr-gagain", () => { V.gr = null; loadGrades(); });
  on("gcr-connect", async () => { const b = $("gcr-connect"); b.disabled = true; try { location.assign((await call("connect-url", { return_to: location.origin + location.pathname })).url); } catch (e) { b.disabled = false; C.toast(e.message); } });
  on("gcr-off", async () => {
    if (!(await C.askConfirm({ title: "Disconnect Google Classroom?", text: "Staff won't see its classes in strmera until an admin connects it again. Nothing in Google Classroom changes.", ok: "Disconnect" }))) return;
    try { const r = await call("disconnect", {}); C.toast(r.removed && !r.revoked ? "Disconnected here. Also remove the access at myaccount.google.com/permissions." : "Google Classroom disconnected."); load("all"); } catch (e) { C.toast(e.message); }
  });
  w.querySelectorAll("[data-gcrp]").forEach(b => b.onclick = () => pinCard(b.dataset.gcrp));
  w.querySelectorAll("[data-gcrm]").forEach(b => b.onclick = () => cardMenu(b));
  w.querySelectorAll("[data-gcrv]").forEach(s => s.onchange = () => mark(s));
  wireDrag(w);
  w.querySelectorAll("[data-gcro]").forEach(b => b.onclick = () => { V.course = b.dataset.gcro; V.tab = tabs()[0][0]; load("course"); });
  w.querySelectorAll("[data-gcrt]").forEach(b => b.onclick = () => { V.tab = b.dataset.gcrt; render(); if (V.tab === "grades" && V.data) loadGrades(); });
  w.querySelectorAll("[data-gcra]").forEach(b => b.onclick = () => { V.arch = b.dataset.gcra === "true"; render(); });
}
window.CalaceGClassroom = {
  init(ctx) { C = ctx; },
  open() { if (V.list || (V.st && !V.st.connected && !V.err)) render(); else if (!V.busy) { V.busy = true; load("all").finally(() => { V.busy = false; }); } else render(); },
  async finish(g) {   // back from Google's sign-in
    if (!g.code) return C.toast(g.error === "access_denied" ? "Google Classroom connection was cancelled." : "Google Classroom didn't connect: " + g.error);
    C.toast("Finishing the Google Classroom connection…");
    try { const r = await call("exchange", { code: g.code, state: g.state }); C.toast(`Google Classroom is connected as ${r.account_email}.`); } catch (e) { C.toast("Google Classroom didn't connect: " + e.message); }
    if (here()) load("all");
  }
};
})();
