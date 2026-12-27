/* Google Classroom, view only (Student Management > Learning Management System > Google Classroom). An admin connects the office
   account once; staff then see its classes here without a Google sign-in. All data comes from the "gclassroom" Edge Function. */
(() => {
"use strict";
let C = null, seq = 0;
const V = { st: null, list: null, more: false, course: null, data: null, tab: "announcements", arch: false, err: "" };
const $ = id => document.getElementById(id), esc = v => C.esc(v), here = () => C.S.page === "gclassroom";
const TABS = [["announcements", "Announcements"], ["work", "Classwork"], ["materials", "Materials"]];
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
  if (!res.ok) throw new Error(j.error || `Google Classroom didn't answer (${res.status}).`);
  return j;
}
async function load(what) {   // what: "all" or "course"
  const n = ++seq; V.err = "";
  if (what === "all") { V.st = V.list = null; V.course = V.data = null; } else V.data = null;
  render();
  try {
    if (what === "all") { const st = await call("status"); if (n !== seq) return; V.st = st; if (st.connected) { render(); const r = await call("courses"); if (n !== seq) return; V.list = r.courses; V.more = r.more; } }
    else { const d = await call("course?id=" + encodeURIComponent(V.course)); if (n !== seq) return; V.data = d; }
  } catch (e) { if (n !== seq) return; V.err = e.message; }
  render();
}

function connectBox(again) {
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
    <div class="tabs lc-tabs" role="group" aria-label="Show">${TABS.map(([k, l]) => `<button type="button" data-gcrt="${k}" aria-pressed="${V.tab === k}">${l}${d ? ` <small>${d[k].length}</small>` : ""}</button>`).join("")}</div>
    ${d ? `${d.more ? `<p class="small-note">This is a big class, so only the newest items are shown. Open it in Google Classroom for the rest.</p>` : ""}<div class="gcr-list">${items(d[V.tab])}</div>` : V.err ? "" : `<p class="small-note">Loading…</p>`}`;
}
function listView() {
  const shown = V.list.filter(c => c.archived === V.arch);
  return `<div class="tabs lc-tabs" role="group" aria-label="Show">${[[false, "Active"], [true, "Archived"]].map(([k, l]) => `<button type="button" data-gcra="${k}" aria-pressed="${V.arch === k}">${l} <small>${V.list.filter(c => c.archived === k).length}</small></button>`).join("")}</div>
    ${V.more ? `<p class="small-note">Only the 500 newest classes are shown.</p>` : ""}
    ${shown.length ? `<div class="lc-grid">${shown.map(c => `<article class="lc-card lc-room" style="--c:#117361"><h3>${esc(c.name)}</h3><p class="lc-desc">${esc([c.section, c.room].filter(Boolean).join(" · "))}</p>
      <div class="lc-foot"><button type="button" class="lc-open" data-gcro="${esc(c.id)}">View class <span aria-hidden="true">→</span></button></div></article>`).join("")}</div>`
      : `<div class="lc-empty"><b>${V.arch ? "No archived classes." : "No active classes in this account."}</b></div>`}`;
}
function render() {
  const w = $("wrap"); if (!w || !here()) return;
  const ended = /connect(ed)? (it )?again|has ended/i.test(V.err);
  const body = V.st && !V.st.connected ? connectBox(false) : ended ? connectBox(true) : V.course && V.list ? courseView() : V.list ? listView() : V.err ? "" : `<p class="small-note">Loading…</p>`;
  w.innerHTML = `<div class="lc-page">${C.subnav("gclassroom")}
    <header class="lc-head"><div><span class="lc-eyebrow">View only</span><h2>Google Classroom</h2><p>Classes from ${esc(C.account)}. To post, grade or edit, open Google Classroom.</p></div>
      <div class="lc-actions">${ext(C.link, "Open Google Classroom", "lc-gc")}${V.st ? `<button type="button" class="ghost" id="gcr-refresh">Refresh</button>` : ""}${V.st && V.st.connected && C.isAdmin() ? `<button type="button" class="linkish-ink" id="gcr-off">Disconnect</button>` : ""}</div></header>
    ${V.err ? `<div class="gcr-err" role="alert">${esc(V.err)} ${ended ? "" : `<button type="button" class="linkish-ink" id="gcr-again">Try again</button>`}</div>` : ""}${body}</div>`;
  C.wireSubnav(w);
  const on = (id, f) => { if ($(id)) $(id).onclick = f; }, again = () => load(V.course && V.list ? "course" : "all");
  on("gcr-again", again); on("gcr-refresh", again);
  on("gcr-back", () => { seq++; V.course = V.data = null; V.err = ""; render(); });
  on("gcr-connect", async () => { const b = $("gcr-connect"); b.disabled = true; try { location.assign((await call("connect-url", { return_to: location.origin + location.pathname })).url); } catch (e) { b.disabled = false; C.toast(e.message); } });
  on("gcr-off", async () => {
    if (!(await C.askConfirm({ title: "Disconnect Google Classroom?", text: "Staff won't see its classes in strmera until an admin connects it again. Nothing in Google Classroom changes.", ok: "Disconnect" }))) return;
    try { const r = await call("disconnect", {}); C.toast(r.removed && !r.revoked ? "Disconnected here. Also remove the access at myaccount.google.com/permissions." : "Google Classroom disconnected."); load("all"); } catch (e) { C.toast(e.message); }
  });
  w.querySelectorAll("[data-gcro]").forEach(b => b.onclick = () => { V.course = b.dataset.gcro; V.tab = "announcements"; load("course"); });
  w.querySelectorAll("[data-gcrt]").forEach(b => b.onclick = () => { V.tab = b.dataset.gcrt; render(); });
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
