/* Time Clock (Dec 14 handoff, part 2). The page and its dialogs; every rule is checked again by the time_* database functions.
   Times are always shown and typed as California time, whatever the device is set to. */
(() => {
"use strict";
const TZ = "America/Los_Angeles";
let C = null, T = { tab: "me", period: "week", who: "", me: null, team: null, err: "", shift: null, place: "", busy: false, skew: 0 }, tick = null, poll = null;
const $ = id => document.getElementById(id);
const esc = v => C.esc(v), num = v => +v || 0;

/* ---------------- switch, dates and hours ---------------- */
const SH = () => window.CalaceShifts && CalaceShifts.usable() ? CalaceShifts : null;   // shifts.js, when that switch is on
const AV = () => window.CalaceAvail && CalaceAvail.usable() ? CalaceAvail : null;   // availability.js, when that switch is on
const own = () => C.S.page === "availability";   // the Instructor Portal has Availability as a page of its own
const here = () => C.S.page === "timeclock" || own();
const state = () => ((C.S.settings || {}).features || {}).time_clock || "off";
const usable = () => state() === "on" || (state() === "admins" && C.isAdmin());
const fmt = (o, l = "en-US") => new Intl.DateTimeFormat(l, { timeZone: TZ, ...o });
const F_DAY = fmt({ year: "numeric", month: "2-digit", day: "2-digit" }, "en-CA"), F_TIME = fmt({ hour: "numeric", minute: "2-digit" }), F_LONG = fmt({ weekday: "short", month: "short", day: "numeric" });
const F_24 = fmt({ hour: "2-digit", minute: "2-digit", hourCycle: "h23" }, "en-GB");
const day = x => F_DAY.format(new Date(x)), time = x => F_TIME.format(new Date(x)), long = x => F_LONG.format(new Date(x)), local = x => x ? day(x) + "T" + F_24.format(new Date(x)) : "";
const now = () => Date.now() + T.skew, today = () => day(now());
const plus = (d, n) => { const x = new Date(d + "T12:00:00Z"); x.setUTCDate(x.getUTCDate() + n); return x.toISOString().slice(0, 10); };
const span = e => time(e.clock_in) + " – " + (e.clock_out ? time(e.clock_out) + (day(e.clock_out) !== day(e.clock_in) ? " (" + long(e.clock_out) + ")" : "") : "now");
const hm = m => { m = Math.max(0, Math.round(m)); const h = Math.floor(m / 60); return h ? h + "h" + (m % 60 ? " " + (m % 60) + "m" : "") : m + "m"; };
const PERIODS = [["week", "This week"], ["lastweek", "Last week"], ["month", "This month"], ["lastmonth", "Last month"]];
function range() {
  const t = today(), mon = plus(t, -((new Date(t + "T12:00:00Z").getUTCDay() + 6) % 7)), first = t.slice(0, 8) + "01";
  if (T.period === "lastweek") return [plus(mon, -7), plus(mon, -1)];
  if (T.period === "month") return [first, plus(plus(first, 32).slice(0, 8) + "01", -1)];
  if (T.period === "lastmonth") return [plus(first, -1).slice(0, 8) + "01", plus(first, -1)];
  return [mon, plus(mon, 6)];
}
function worked(e) {   // minutes so far, without unpaid breaks
  const end = e.clock_out ? +new Date(e.clock_out) : now();
  const off = e.unpaid_override_min != null ? e.unpaid_override_min * 6e4 : e.breaks.filter(b => !b.paid).reduce((t, b) => t + ((b.ended_at ? +new Date(b.ended_at) : now()) - new Date(b.started_at)), 0);
  return Math.max(0, end - new Date(e.clock_in) - off) / 6e4;
}
const total = l => l.filter(e => e.clock_out && !e.voided_at).reduce((t, e) => t + num(e.worked_min), 0);

/* ---------------- loading ---------------- */
async function rpc(fn, args) { const { data, error } = await C.sb.rpc(fn, args || {}); if (error) throw new Error(C.errText(error)); return data; }
let seq = 0;
async function load(quiet) {
  if (!usable()) return;
  const n = ++seq, [p_from, p_to] = range();
  try {
    const [me, team] = await Promise.all([rpc("time_me", { p_from, p_to }), C.can("timepay") ? rpc("time_team", { p_from, p_to }) : null, SH() ? SH().loadMine() : null, AV() && (T.tab === "avail" || own()) ? AV().loadMine() : null]);
    if (n !== seq) return;
    T.me = me; T.team = team; T.err = ""; T.skew = new Date(me.now) - Date.now();
  } catch (e) { if (n !== seq) return; if (!quiet || !T.me) T.err = e.message; }
  badge(); if (!quiet || !busyTyping()) draw();
}
const busyTyping = () => !!$("layer").innerHTML || T.busy || /^(INPUT|SELECT|TEXTAREA)$/.test((document.activeElement || {}).tagName || "") && $("wrap").contains(document.activeElement);
function badge() {
  const c = $("time-ct"); if (!c) return;
  const fix = T.team && C.can("timepay", 2) ? T.team.pending.length : 0, conf = SH() ? SH().toConfirm() : 0, n = fix + conf;
  c.textContent = !usable() ? "Soon" : n ? String(n) : T.me && T.me.open ? "In" : ""; c.className = "ct" + (n && usable() ? " warn" : ""); c.title = !usable() ? "Coming soon" : [fix ? fix + " time corrections to check" : "", conf ? conf + " shifts to confirm" : ""].filter(Boolean).join(", ");
}
async function act(fn, done) {
  if (T.busy) return; T.busy = true; document.querySelectorAll("#wrap .tc button").forEach(b => b.disabled = true);
  let ok = true; T.err = "";
  try { await fn(); } catch (e) { ok = false; T.err = e.message; }
  const keep = T.err; await load(true); T.busy = false; if (keep) T.err = keep;
  draw(); if (ok && done) C.toast(done); return ok;
}
// One reading, only when the place has a map point. Nothing is followed in the background.
function position(ms) {
  return new Promise(res => {
    if (!navigator.geolocation) return res(null);
    const t = setTimeout(() => res(null), ms + 500);
    navigator.geolocation.getCurrentPosition(p => { clearTimeout(t); res({ p_lat: p.coords.latitude, p_lng: p.coords.longitude, p_acc: p.coords.accuracy }); }, () => { clearTimeout(t); res(null); }, { enableHighAccuracy: true, timeout: ms, maximumAge: 0 });
  });
}
const NOPOS = { p_lat: null, p_lng: null, p_acc: null };

/* ---------------- page ---------------- */
function render() {
  clearInterval(tick); clearInterval(poll);
  if (!C.S.loaded) { $("wrap").innerHTML = `<div class="skel" aria-label="Loading"><i></i><i></i><i></i></div>`; return; }
  if (usable()) { if (!T.me) load(); poll = setInterval(() => { if (!here()) { clearInterval(poll); clearInterval(tick); return; } if (!document.hidden) load(true); }, 60000); }
  draw();
}
function draw() {
  const w = $("wrap"); if (!w || !here()) return;
  clearInterval(tick);
  if (!usable()) {
    w.innerHTML = `<div class="empty"><span class="tc-soon">${C.icon("clock")}</span><h3>Time Clock is coming soon</h3><p>You'll clock in and out here and see your own hours. It opens once CAL ACE turns it on.</p>${C.isAdmin() ? `<button class="ghost" type="button" data-page="staff">Open Staff &amp; permissions to turn it on</button>` : ""}</div>`;
    return;
  }
  if (!T.me) { w.innerHTML = T.err ? `<div class="empty"><h3>Your time clock couldn't load</h3><p>${esc(T.err)}</p><button class="ghost" type="button" id="tc-again">Try again</button></div>` : `<div class="skel" aria-label="Loading"><i></i><i></i><i></i></div>`; if ($("tc-again")) $("tc-again").onclick = () => { T.err = ""; draw(); load(); }; return; }
  if (own() && AV()) { w.innerHTML = `<div class="tc">${AV().view()}</div>`; AV().wire(w); return; }
  const tabs = [["me", "My time"]].concat(AV() && !C.pageAllowed("availability") ? [["avail", "Availability"]] : [], T.team ? [["all", "Everyone"], ["req", "Requests" + (T.team.pending.length ? ` (${T.team.pending.length})` : "")]] : [], T.team && C.can("timepay", 2) ? [["setup", "Setup"]] : []);
  if (!tabs.some(t => t[0] === T.tab)) T.tab = "me";
  w.innerHTML = `<div class="tc">${state() === "admins" ? `<p class="small-note warn-note">Testing: only admins can see and use the Time Clock right now.</p>` : ""}
    ${tabs.length > 1 ? `<div class="tabs" role="group" aria-label="Time Clock">${tabs.map(([k, l]) => `<button type="button" data-tctab="${k}" aria-pressed="${T.tab === k}">${l}</button>`).join("")}</div>` : ""}
    ${T.err ? `<p class="tc-err" role="alert">${esc(T.err)}</p>` : ""}
    ${T.tab === "all" ? viewAll() : T.tab === "req" ? viewReq() : T.tab === "setup" ? viewSetup() : T.tab === "avail" ? AV().view() : viewMe()}</div>`;
  w.querySelectorAll("[data-tctab]").forEach(b => b.onclick = () => { T.tab = b.dataset.tctab; T.err = ""; draw(); });
  if ($("tc-period")) $("tc-period").onchange = e => { T.period = e.target.value; e.target.blur(); load(); };
  ({ all: wireAll, req: wireReq, setup: wireSetup, avail: x => AV().wire(x) }[T.tab] || wireMe)(w);
}
const periodSel = () => `<select id="tc-period" aria-label="Period">${PERIODS.map(([k, l]) => `<option value="${k}"${T.period === k ? " selected" : ""}>${l}</option>`).join("")}</select>`;
function periodText() { const [a, b] = range(); return long(a + "T12:00:00Z") + " – " + long(b + "T12:00:00Z"); }
function flags(e) {
  const f = [];
  if (e.voided_at) f.push(["off", "Removed"]);
  if (!e.clock_out && !e.voided_at) f.push(late(e) ? ["hold", "Still clocked in"] : ["ok", "Clocked in"]);
  if (e.out_by === "auto") f.push(["due", "Clocked out automatically"]);
  if (e.in_check === "outside" || e.in_check === "unknown") f.push(["due", e.in_check === "outside" ? "Started away from the place" : "Start location unknown"]);
  if (e.out_check === "outside") f.push(["due", `Ended ${num(e.out_distance_ft).toLocaleString("en-US")} ft away`]);
  if (e.source === "manual") f.push(["off", "Added by hand"]); else if (e.edited) f.push(["off", "Corrected"]);
  return f.map(([k, l]) => `<span class="pill ${k}">${esc(l)}</span>`).join(" ");
}
const late = e => !e.clock_out && (now() - new Date(e.clock_in) > 14 * 36e5 || (e.shift_end && now() - new Date(e.shift_end) > 36e5));
const HOME = "Work from home";
const where = e => [e.shift_label, e.place_name].filter(Boolean).join(" · ") || "No shift";
const brk = e => num(e.unpaid_min) ? hm(e.unpaid_min) + " unpaid break" : "";

/* ---------------- My time ---------------- */
function ready() { const early = num(T.me.cfg.early_min) * 6e4; return T.me.shifts.filter(s => new Date(s.starts) - early <= now() && new Date(s.ends) > now()); }
function viewMe() {
  const m = T.me, o = m.open, on = o && o.breaks.find(b => !b.ended_at), r = ready(), next = m.shifts.filter(s => !r.includes(s)).slice(0, 6);
  if (T.shift === null || (T.shift !== "none" && !r.some(s => s.id === T.shift))) T.shift = r.length ? r[0].id : "none";
  const sh = r.find(s => s.id === T.shift), fixed = sh && sh.place_id, can = r.length || m.cfg.unscheduled;
  if (T.place === "home" ? !m.cfg.elsewhere : T.place && !m.places.some(p => String(p.id) === T.place)) T.place = "";
  const pl = placeOf(), first = sh && sh.place_name ? sh.place_name : m.places.length ? "Choose a place" : "No place chosen";
  const clock = o ? `<section class="tc-clock ${on ? "brk" : "in"}"><p class="tc-k">${on ? `On ${on.paid ? "a paid" : "an unpaid"} break since ${esc(time(on.started_at))}` : `Clocked in since ${esc(time(o.clock_in))}${day(o.clock_in) !== today() ? ", " + esc(long(o.clock_in)) : ""}`}</p>
      <p class="tc-big num" id="tc-run" role="timer" aria-label="Time worked"></p><p class="tc-sub">${esc(where(o))}</p>
      <div class="tc-acts">${on ? `<button class="primary" type="button" id="tc-back">End break</button>` : `<button class="ghost" type="button" data-brk="0">Unpaid break</button><button class="ghost" type="button" data-brk="1">Paid break</button>`}<button class="${on ? "ghost" : "primary"}" type="button" id="tc-out">Clock out</button></div></section>`
    : !m.clock_on ? `<section class="tc-clock"><p class="tc-k">Your time clock is turned off</p><p class="tc-sub">Ask the office if you should be able to clock in.</p></section>`
    : `<section class="tc-clock"><p class="tc-k">${esc(long(now()))}</p><p class="tc-big num" id="tc-now"></p>
      ${can ? `${r.length ? `<fieldset class="tc-pick"><legend>What are you clocking in for?</legend>${r.map(s => `<label><input type="radio" name="tc-shift" value="${s.id}"${T.shift === s.id ? " checked" : ""}><span><b>${esc(s.title)}</b><small>${esc(time(s.starts))} – ${esc(time(s.ends))}${s.place_name ? " · " + esc(s.place_name) : ""}</small></span></label>`).join("")}
        ${m.cfg.unscheduled ? `<label><input type="radio" name="tc-shift" value="none"${T.shift === "none" ? " checked" : ""}><span><b>Something else</b><small>Not one of these shifts</small></span></label>` : ""}</fieldset>` : ""}
      ${fixed ? "" : `<div class="f tc-place"><label for="tc-place">Where are you working?</label><select id="tc-place"><option value="">${esc(first)}</option>${m.places.map(p => `<option value="${p.id}"${String(p.id) === T.place ? " selected" : ""}>${esc(p.name)}</option>`).join("")}${m.cfg.elsewhere ? `<option value="home"${T.place === "home" ? " selected" : ""}>${HOME}</option>` : ""}</select></div>`}
      ${pl ? `<div class="tc-at"><b>${esc(pl.name)}</b>${pl.address ? `<small>${esc(pl.address)}</small>` : ""}${pl.checked && pl.lat != null ? `<div class="tc-map" id="tc-map"></div><small>${m.cfg.geofence ? `You need to be within ${num(pl.radius_ft).toLocaleString("en-US")} ft to clock in.` : `Your distance is saved, but it won't stop you clocking in.`}</small>` : ""}</div>` : ""}
      <button class="primary tc-round" type="button" id="tc-in">${C.icon("clock")}<span>Clock in</span></button>` : `<p class="tc-sub">${m.shifts.length ? `You can clock in from ${num(m.cfg.early_min)} minutes before your next shift.` : "You have no shift on the Schedule to clock in for."}</p>`}
      <p class="small-note">Your location is read once when you clock in and once when you clock out, only at places with a map point. Only the distance is saved.</p></section>`;
  const open = m.entries.filter(e => !e.clock_out).length, pend = new Set(m.changes.filter(c => c.status === "pending").map(c => c.entry_id));
  return `${clock}
    ${SH() ? SH().mine() : next.length ? `<section class="ov-sec"><h2>Coming up</h2><div class="tc-list">${next.map(s => `<div class="tc-row"><div><b>${esc(long(s.starts))}</b><small>${esc(time(s.starts))} – ${esc(time(s.ends))}</small></div><div class="tc-mid">${esc([s.title, s.place_name].filter(Boolean).join(" · "))}</div></div>`).join("")}</div></section>` : ""}
    <section class="ov-sec"><div class="tc-head"><div><h2>My hours</h2><p class="small-note">${esc(periodText())} · <b>${hm(total(m.entries))}</b>${open ? " plus the time you're working now" : ""}</p></div>
      <div class="tc-tools">${periodSel()}<button class="ghost" type="button" id="tc-miss">Add missed time</button><button class="ghost" type="button" id="tc-csv"${m.entries.length ? "" : " disabled"}>Download</button></div></div>
      ${m.entries.length ? `<div class="tc-list">${m.entries.map(e => `<div class="tc-row"><div><b>${esc(long(e.clock_in))}</b><small>${esc(span(e))}</small></div><div class="tc-mid">${esc([where(e), brk(e)].filter(Boolean).join(" · "))}${flags(e) ? `<div class="tc-flags">${flags(e)}</div>` : ""}</div>
        <b class="num tc-h">${e.clock_out ? hm(e.worked_min) : ""}</b>${e.clock_out || late(e) ? (pend.has(e.id) ? `<span class="pill due">Fix requested</span>` : `<button class="ghost sm" type="button" data-fix="${e.id}">Ask for a fix</button>`) : ""}</div>`).join("")}</div>` : `<p class="small-note">No time recorded in this period.</p>`}</section>
    ${m.changes.length ? `<section class="ov-sec"><h2>Corrections</h2><div class="tc-list">${m.changes.map(c => `<div class="tc-row"><div><b>${esc(long(c.new_in || c.old_in || c.created_at))}</b><small>${c.new_in ? esc(time(c.new_in) + " – " + time(c.new_out)) : "Removed"}</small></div>
      <div class="tc-mid">${c.kind === "request" ? "You asked: " : "The office: "}${esc(c.reason)}${c.decision_note ? `<small>Office: ${esc(c.decision_note)}</small>` : ""}</div>${stat(c)}${c.status === "pending" ? `<button class="ghost sm" type="button" data-cancel="${c.id}">Cancel</button>` : ""}</div>`).join("")}</div></section>` : ""}`;
}
const stat = c => `<span class="pill ${c.kind === "void" ? "off" : { pending: "due", approved: "ok", declined: "hold", cancelled: "off" }[c.status]}">${c.kind === "admin" ? "Changed" : c.kind === "void" ? "Removed" : { pending: "Waiting", approved: "Approved", declined: "Declined", cancelled: "Cancelled" }[c.status]}</span>`;
// The place this clock-in would use: the shift's own place, or the one chosen.
function placeOf() {
  const sh = ready().find(s => s.id === T.shift), id = sh && sh.place_id ? sh.place_id : T.place && T.place !== "home" ? +T.place : null;
  return id ? T.me.places.find(p => p.id === id) || null : null;
}
// The page redraws every minute: the same map is put back instead of loading again.
function meMap() {
  const box = $("tc-map"), p = box && placeOf(); if (!p || !window.CalaceMap) return;
  const k = [p.id, p.lat, p.lng, p.radius_ft].join();
  if (T.map && T.map.k === k) { box.replaceWith(T.map.el); if (T.map.api) T.map.api.size(); return; }
  if (T.map && T.map.api) T.map.api.remove();
  const mine = T.map = { k, el: box, api: null }; box.setAttribute("role", "img"); box.setAttribute("aria-label", `Map of ${p.name}`);
  const off = () => { mine.el.classList.add("off"); };
  CalaceMap.make(box, { off }).then(a => { if (!a) { if (T.map === mine) T.map = null; return; } mine.api = a; a.show(p.lat, p.lng, p.radius_ft); }, () => { off(); });
}
function wireMe(w) {
  const o = T.me.open, run = () => {
    if ($("tc-run")) { const s = Math.floor(worked(o) * 60); $("tc-run").textContent = [s / 3600, s / 60 % 60, s % 60].map(x => String(Math.floor(x)).padStart(2, "0")).join(":"); }
    else if ($("tc-now")) $("tc-now").textContent = time(now()); else clearInterval(tick);
  };
  run(); tick = setInterval(run, 1000); if (SH()) SH().wireMine(w);
  w.querySelectorAll('[name="tc-shift"]').forEach(i => i.onchange = () => { T.shift = i.value === "none" ? "none" : +i.value; draw(); const n = w.querySelector('[name="tc-shift"]:checked'); if (n) n.focus(); });
  meMap();
  if ($("tc-place")) $("tc-place").onchange = e => { T.place = e.target.value; draw(); if ($("tc-place")) $("tc-place").focus(); };
  if ($("tc-in")) $("tc-in").onclick = () => {
    const sh = T.me.shifts.find(s => s.id === T.shift), home = !(sh && sh.place_id) && T.place === "home", pid = sh && sh.place_id ? sh.place_id : home || !T.place ? null : +T.place, pl = T.me.places.find(p => p.id === pid);
    if (!pid && !home && T.me.places.length && !(sh && sh.place_name)) { C.toast("Choose where you're working first."); return void ($("tc-place") && $("tc-place").focus()); }
    $("tc-in").lastElementChild.textContent = pl && pl.checked ? "Checking your location…" : "Clocking in…";
    act(async () => { const pos = pl && pl.checked ? await position(15000) : null; await rpc("time_clock_in", { p_event: sh ? sh.id : null, p_place: pid, ...(pos || NOPOS), ...(home ? { p_home: true } : {}) }); T.shift = null; }, "You're clocked in.");
  };
  if ($("tc-out")) $("tc-out").onclick = async () => {
    const note = await C.askText({ title: "Clock out?", text: `You've worked ${hm(worked(o))} so far.`, label: "Note for the office (optional)", required: false, ok: "Clock out", rows: 2 });
    if (note === null || note === undefined || note === false) return;
    const pl = T.me.places.find(p => p.id === o.place_id);
    act(async () => { const pos = pl && pl.checked ? await position(8000) : null; await rpc("time_clock_out", { ...(pos || NOPOS), p_note: String(note || "") }); }, "You're clocked out.");
  };
  w.querySelectorAll("[data-brk]").forEach(b => b.onclick = () => act(() => rpc("time_break", { p_start: true, p_paid: b.dataset.brk === "1" }), "Break started."));
  if ($("tc-back")) $("tc-back").onclick = () => act(() => rpc("time_break", { p_start: false }), "Welcome back.");
  if ($("tc-miss")) $("tc-miss").onclick = () => editor({ mode: "request" });
  if ($("tc-csv")) $("tc-csv").onclick = () => csv(T.me.entries, "my-hours");
  w.querySelectorAll("[data-fix]").forEach(b => b.onclick = () => editor({ mode: "request", e: T.me.entries.find(x => x.id === +b.dataset.fix) }));
  w.querySelectorAll("[data-cancel]").forEach(b => b.onclick = () => act(() => rpc("time_request_cancel", { p_id: +b.dataset.cancel }), "Request cancelled."));
}
function csv(list, name) {
  const [a, b] = range(), chk = { inside: "At the place", outside: "Away from the place", unknown: "Unknown", none: "Not checked" };
  C.downloadCsv(["Name", "Email", "Date", "Clock in", "Clock out", "Unpaid break (min)", "Hours", "Shift", "Place", "Location at start", "Ended by", "Corrected", "Note"],
    list.filter(e => !e.voided_at).map(e => [e.name, e.email, day(e.clock_in), time(e.clock_in), e.clock_out ? time(e.clock_out) : "", e.unpaid_min, e.clock_out ? (num(e.worked_min) / 60).toFixed(2) : "", e.shift_label, e.place_name, chk[e.in_check], { self: "Themselves", auto: "Automatic", admin: "Office" }[e.out_by] || "", e.edited || e.source === "manual" ? "Yes" : "", e.note]), `${name}-${a}-to-${b}.csv`);
}

/* ---------------- Everyone ---------------- */
function viewAll() {
  const t = T.team, edit = C.can("timepay", 2), me = C.S.me.email, list = t.entries.filter(e => !T.who || e.email === T.who), live = list.filter(e => !e.voided_at);
  const sums = [...live.reduce((m, e) => m.set(e.email, (m.get(e.email) || []).concat(e)), new Map()).values()].sort((a, b) => a[0].name.localeCompare(b[0].name));
  const names = t.people.filter(p => p.active || t.entries.some(e => e.email === p.email));
  return `<div class="bill-cards"><div class="bill-card"><span>Clocked in now</span><b class="num">${t.open.length}</b><small>${t.open.filter(late).length ? t.open.filter(late).length + " may have forgotten to clock out" : "Updates every minute"}</small></div>
      <div class="bill-card"><span>Hours</span><b class="num">${hm(total(live))}</b><small>${esc(periodText())}</small></div>
      <div class="bill-card"><span>Waiting for you</span><b class="num">${t.pending.length}</b><small>${t.pending.length === 1 ? "correction" : "corrections"} to check</small></div></div>
    ${t.open.length ? `<section class="ov-sec"><h2>Clocked in now</h2><div class="tc-list">${t.open.map(e => `<div class="tc-row"><div><b>${esc(e.name)}</b><small>Since ${esc(time(e.clock_in))}${day(e.clock_in) !== today() ? ", " + esc(long(e.clock_in)) : ""}</small></div><div class="tc-mid">${esc(where(e))}${e.breaks.some(b => !b.ended_at) ? " · on a break" : ""}${late(e) ? `<div class="tc-flags">${flags(e)}</div>` : ""}</div><b class="num tc-h">${hm(worked(e))}</b>
      ${edit && e.email !== me ? `<button class="ghost sm" type="button" data-edit="${e.id}">${late(e) ? "Set end time" : "Change"}</button>` : ""}</div>`).join("")}</div></section>` : ""}
    <section class="ov-sec"><div class="tc-head"><h2>Hours</h2><div class="tc-tools">${periodSel()}<select id="tc-who" aria-label="Person"><option value="">Everyone</option>${names.map(p => `<option value="${esc(p.email)}"${p.email === T.who ? " selected" : ""}>${esc(p.name)}</option>`).join("")}</select>
        ${edit ? `<button class="ghost" type="button" id="tc-add">Add time</button>` : ""}<button class="ghost" type="button" id="tc-csvall"${live.length ? "" : " disabled"}>Download</button></div></div>
      ${sums.length ? `<div class="ov-tablewrap bill-wrap"><table class="ledger-table bill-table"><thead><tr><th>Person</th><th class="num">Entries</th><th class="num">Unpaid breaks</th><th class="num">Hours worked</th></tr></thead><tbody>${sums.map(l => `<tr><td><button class="doc__name" type="button" data-who="${esc(l[0].email)}">${esc(l[0].name)}</button></td><td class="num">${l.length}</td><td class="num">${hm(l.reduce((s, e) => s + num(e.unpaid_min), 0))}</td><td class="num"><b>${hm(total(l))}</b>${l.some(e => !e.clock_out) ? `<small>still working</small>` : ""}</td></tr>`).join("")}</tbody></table></div>` : ""}
      ${list.length ? `<div class="ov-tablewrap bill-wrap tc-entries"><table class="ledger-table bill-table"><thead><tr><th>Person</th><th>Day</th><th>Time</th><th>Shift and place</th><th class="num">Hours</th><th></th></tr></thead><tbody>${list.map(e => `<tr class="${e.voided_at ? "tc-void" : ""}"><td><b>${esc(e.name)}</b></td><td class="nw">${esc(long(e.clock_in))}</td><td class="nw">${esc(span(e))}${brk(e) ? `<small>${esc(brk(e))}</small>` : ""}</td>
        <td>${esc(where(e))}${e.note ? `<small>“${esc(e.note)}”</small>` : ""}${flags(e) ? `<div class="tc-flags">${flags(e)}</div>` : ""}</td><td class="num nw">${e.clock_out ? hm(e.worked_min) : "—"}</td><td>${edit && !e.voided_at && e.email !== me ? `<button class="ghost sm" type="button" data-edit="${e.id}">Change</button>` : ""}</td></tr>`).join("")}</tbody></table></div>` : `<div class="empty bill-empty"><h3>No time recorded</h3><p>Nobody has hours in this period yet.</p></div>`}
      <p class="small-note">Hours are the time actually clocked, without unpaid breaks. Your own entries have to be changed by someone else.</p></section>`;
}
function wireAll(w) {
  $("tc-who").onchange = e => { T.who = e.target.value; draw(); };
  w.querySelectorAll("[data-who]").forEach(b => b.onclick = () => { T.who = T.who === b.dataset.who ? "" : b.dataset.who; draw(); });
  if ($("tc-add")) $("tc-add").onclick = () => editor({ mode: "admin" });
  $("tc-csvall").onclick = () => csv(T.team.entries.filter(e => !T.who || e.email === T.who), "staff-hours");
  w.querySelectorAll("[data-edit]").forEach(b => b.onclick = () => editor({ mode: "admin", e: T.team.entries.concat(T.team.open).find(x => x.id === +b.dataset.edit) }));
}

/* ---------------- Requests ---------------- */
const when = (a, b, u) => a ? `${esc(long(a))}, ${esc(time(a))} – ${b ? esc(time(b)) + (day(a) !== day(b) ? ` (${esc(long(b))})` : "") : "not clocked out"}${num(u) ? `, ${hm(u)} unpaid break` : ""}` : "Nothing recorded";
function viewReq() {
  const t = T.team, edit = C.can("timepay", 2), me = C.S.me.email;
  return `<section class="ov-sec"><h2>Waiting for an answer</h2>${t.pending.length ? `<div class="tc-reqs">${t.pending.map(c => `<article class="bill-card tc-req"><b>${esc(c.name)}</b><dl><dt>Recorded</dt><dd>${when(c.old_in, c.old_out, c.old_unpaid)}</dd><dt>Should be</dt><dd><b>${when(c.new_in, c.new_out, c.new_unpaid)}</b></dd><dt>Reason</dt><dd>${esc(c.reason)}</dd></dl>
      ${!edit ? "" : c.email === me ? `<small>Someone else has to answer your own request.</small>` : `<div class="tc-acts"><button class="ghost" type="button" data-no="${c.id}">Decline</button><button class="primary" type="button" data-yes="${c.id}">Approve</button></div>`}</article>`).join("")}</div>` : `<p class="small-note">No corrections are waiting.</p>`}</section>
    ${t.changes.length ? `<section class="ov-sec"><h2>History</h2><div class="ov-tablewrap bill-wrap"><table class="ledger-table bill-table"><thead><tr><th>Person</th><th>Before</th><th>After</th><th>Reason</th><th>Answer</th></tr></thead><tbody>${t.changes.slice(0, 200).map(c => `<tr><td><b>${esc(c.name)}</b></td><td>${when(c.old_in, c.old_out, c.old_unpaid)}</td><td>${c.kind === "void" ? "Removed" : when(c.new_in, c.new_out, c.new_unpaid)}</td><td>${esc(c.reason)}${c.decision_note ? `<small>${esc(c.decision_note)}</small>` : ""}</td><td>${stat(c)}<small>${esc(c.decided_by || "")}${c.decided_at ? ", " + esc(long(c.decided_at)) : ""}</small></td></tr>`).join("")}</tbody></table></div><p class="small-note">The last 90 days.</p></section>` : ""}`;
}
function wireReq(w) {
  w.querySelectorAll("[data-yes]").forEach(b => b.onclick = () => act(() => rpc("time_decide", { p_id: +b.dataset.yes, p_approve: true, p_note: null }), "Approved. The hours are updated."));
  w.querySelectorAll("[data-no]").forEach(b => b.onclick = async () => { const why = await C.askText({ title: "Decline this correction?", text: "They'll see your reason on their Time Clock page.", label: "Reason", ok: "Decline", danger: true }); if (why) act(() => rpc("time_decide", { p_id: +b.dataset.no, p_approve: false, p_note: why }), "Declined."); });
}

/* ---------------- Setup ---------------- */
const sw = (id, on, label, note) => `<div class="tc-rule"><div><b>${label}</b><small>${note}</small></div><button type="button" class="switch" role="switch" id="${id}" aria-checked="${!!on}" aria-label="${label}"><span></span>${on ? "On" : "Off"}</button></div>`;
function viewSetup() {
  const t = T.team, c = t.cfg, siteName = id => ((C.S.sites || []).find(s => s.id === id) || {}).short_name;
  return `<section class="ov-sec"><h2>Places</h2><p class="small-note">Where people can clock in. Add a map point so the clock can check they're there. Link a place to a clinical site and shifts at that site use it.</p>
      ${t.places.length ? `<div class="tc-list">${t.places.map(p => `<div class="tc-row"><div><b>${esc(p.name)}</b><small>${esc(p.address || "")}</small></div><div class="tc-mid">${p.lat == null ? `<span class="pill due">No map point: location isn't checked</span>` : `Within ${num(p.radius_ft).toLocaleString("en-US")} ft · <a href="https://www.google.com/maps?q=${p.lat},${p.lng}" target="_blank" rel="noopener">See on map</a>`}${p.site_id ? `<small>Clinical site: ${esc(siteName(p.site_id) || "")}</small>` : ""}</div>${p.active ? "" : `<span class="pill off">Not in use</span>`}<button class="ghost sm" type="button" data-place="${p.id}">Change</button></div>`).join("")}</div>` : ""}
      <p><button class="ghost" type="button" id="tc-newplace">Add a place</button></p></section>
    <section class="ov-sec"><h2>Rules</h2><div class="tc-rules">
      ${sw("tr-geofence", c.geofence, "Must be at the place to clock in", "Only for places with a map point. Phones can be wrong or tricked, so treat this as a check, not proof. Clocking out is never blocked.")}
      ${sw("tr-elsewhere", c.elsewhere, "Allow “Work from home”", "People can choose Work from home when they clock in. Their location isn't checked.")}
      ${sw("tr-unscheduled", c.unscheduled, "Allow clocking in without a shift", "For office staff and work that isn't on the Schedule.")}
      <div class="tc-rule"><div><b>Earliest clock-in for a shift</b><small>Minutes before the shift starts.</small></div><input type="number" id="tr-early" min="0" max="240" value="${num(c.early_min)}" aria-label="Minutes before the shift"></div>
      ${sw("tr-auto", c.auto_out, "Clock out automatically after a shift", "For people who forget. Only works for shifts on the Schedule, and the entry is marked.")}
      <div class="tc-rule"><div><b>Automatic clock-out time</b><small>Minutes after the shift ends.</small></div><input type="number" id="tr-mins" min="0" max="240" value="${num(c.auto_min)}" aria-label="Minutes after the shift"${c.auto_out ? "" : " disabled"}></div></div></section>
    <section class="ov-sec"><h2>People</h2><p class="small-note">Shifts on the Schedule only have a name. Choose the name each person has there, so their shifts show on their clock. Instructors need a strmera account first.</p>
      <div class="ov-tablewrap bill-wrap"><table class="ledger-table bill-table"><thead><tr><th>Person</th><th>Name on the Schedule</th><th class="num">Shifts, next 60 days</th><th>Can clock in</th></tr></thead><tbody>${t.people.filter(p => p.active).map(p => { const names = t.schedule_names.slice(); if (p.schedule_name && !names.includes(p.schedule_name)) names.push(p.schedule_name);
        return `<tr><td><b>${esc(p.name)}</b><small>${esc(C.roleName(p.role))}</small></td><td><select data-pname="${esc(p.email)}" aria-label="Schedule name for ${esc(p.name)}"><option value="">Same as their full name</option>${names.map(n => `<option${n === p.schedule_name ? " selected" : ""}>${esc(n)}</option>`).join("")}</select></td><td class="num">${p.shifts}</td>
        <td><button type="button" class="switch" role="switch" data-pon="${esc(p.email)}" aria-checked="${p.clock_on}" aria-label="${esc(p.name)} can clock in"><span></span>${p.clock_on ? "On" : "Off"}</button></td></tr>`; }).join("")}</tbody></table></div></section>`;
}
function wireSetup(w) {
  const save = patch => act(() => rpc("time_config_save", { p: { ...T.team.cfg, ...patch } }), "Rule saved.");
  [["tr-geofence", "geofence"], ["tr-elsewhere", "elsewhere"], ["tr-unscheduled", "unscheduled"], ["tr-auto", "auto_out"]].forEach(([id, k]) => $(id).onclick = () => save({ [k]: !T.team.cfg[k] }));
  [["tr-early", "early_min"], ["tr-mins", "auto_min"]].forEach(([id, k]) => $(id).onchange = e => { const v = Math.min(240, Math.max(0, Math.round(num(e.target.value)))); e.target.blur(); save({ [k]: v }); });
  const who = (email, patch) => { const p = { ...T.team.people.find(x => x.email === email), ...patch }; return act(() => rpc("time_person_save", { p_email: email, p_schedule_name: p.schedule_name || null, p_on: p.clock_on }), "Saved."); };
  w.querySelectorAll("[data-pname]").forEach(s => s.onchange = () => { s.blur(); who(s.dataset.pname, { schedule_name: s.value }); });
  w.querySelectorAll("[data-pon]").forEach(b => b.onclick = () => who(b.dataset.pon, { clock_on: b.getAttribute("aria-checked") !== "true" }));
  $("tc-newplace").onclick = () => placeEditor(null);
  w.querySelectorAll("[data-place]").forEach(b => b.onclick = () => placeEditor(T.team.places.find(p => p.id === +b.dataset.place)));
}

/* ---------------- dialogs ---------------- */
function dialog(title, sub, body, ok, extra) {
  const back = document.activeElement;
  $("layer").innerHTML = `<div class="scrim" data-close="1"></div><div class="drawer" role="dialog" aria-modal="true" aria-labelledby="dh-title"><div class="dh"><div><h2 id="dh-title">${esc(title)}</h2><p>${esc(sub || "")}</p></div><button class="x" type="button" data-close="1" aria-label="Close">×</button></div>
    <form class="db" id="tc-form" autocomplete="off">${body}</form><div class="df"><button class="primary" type="submit" form="tc-form" id="tc-ok">${esc(ok)}</button><button class="ghost" type="button" data-close="1">Cancel</button>${extra || ""}<span class="err" id="tc-ferr" role="alert" hidden></span></div></div>`;
  const first = $("tc-form").querySelector("input,select,textarea"); if (first) first.focus();
  return (fn, done, after) => {   // done: the message, or null to show what fn returns
    $("tc-ok").disabled = true; $("tc-ferr").hidden = true;
    return fn().then(r => { C.closeDrawer(); C.toast(done || r); if (back && back.isConnected) back.focus(); return (after || load)(); }).catch(e => { if (!$("tc-ferr")) return C.toast(e.message); $("tc-ferr").hidden = false; $("tc-ferr").textContent = e.message; $("tc-ok").disabled = false; });
  };
}
function editor({ mode, e }) {
  const admin = mode === "admin", out = e ? e.clock_out || (e.shift_end && new Date(e.shift_end) < now() ? e.shift_end : "") : "", people = admin && !e ? T.team.people.filter(p => p.active && p.email !== C.S.me.email) : [];
  const hist = admin && e ? T.team.changes.concat(T.team.pending).filter(c => c.entry_id === e.id) : [];
  const run = dialog(admin ? (e ? "Change time for " + e.name : "Add time") : e ? "Ask for a fix" : "Add missed time", admin ? "The old and new times are kept in the history." : "The office checks it before your hours change.",
    `<section>${admin && !e ? `<div class="fg">${C.sel("te-who", "Person", "", [["", "Choose a person"]].concat(people.map(p => [p.email, p.name])))}${C.sel("te-place", "Place", "", [["", "Not set"]].concat(T.team.places.filter(p => p.active).map(p => [p.id, p.name])))}</div>` : ""}
      <div class="fg">${C.field("te-in", "Started (California time)", e ? local(e.clock_in) : "", "datetime-local")}${C.field("te-out", "Ended (California time)", local(out), "datetime-local")}${C.field("te-brk", "Unpaid break, in minutes", e ? String(num(e.unpaid_min)) : "0", "number")}</div>
      <div class="f"><label for="te-why">${admin ? "Reason for the change" : "What happened?"}</label><textarea id="te-why" maxlength="500" placeholder="${admin ? "For example: forgot to clock out" : "For example: I forgot to clock out at 4:30 PM"}"></textarea></div></section>
    ${hist.length ? `<section><h3>Earlier changes</h3>${hist.map(c => `<p class="small-note">${when(c.old_in, c.old_out, c.old_unpaid)} → ${c.new_in ? when(c.new_in, c.new_out, c.new_unpaid) : "Removed"}. ${esc(c.reason)} ${stat(c)}</p>`).join("")}</section>` : ""}`,
    admin ? "Save time" : "Send to the office", admin && e ? `<button class="danger" type="button" id="te-del">Remove entry</button>` : "");
  $("tc-form").onsubmit = ev => {
    ev.preventDefault(); const v = id => $(id).value, a = { p_in: v("te-in"), p_out: v("te-out"), p_unpaid: Math.round(num(v("te-brk"))), p_reason: v("te-why") };
    run(() => admin ? rpc("time_admin_save", { p_entry: e ? e.id : null, p_email: e ? e.email : v("te-who"), p_place: !e && v("te-place") ? +v("te-place") : null, ...a }) : rpc("time_request", { p_entry: e ? e.id : null, ...a }), admin ? "Time saved." : "Sent to the office.");
  };
  if ($("te-del")) $("te-del").onclick = async () => { const why = await C.askText({ title: "Remove this time entry?", text: "It stops counting. A record of it is kept in the history.", label: "Reason", ok: "Remove entry", danger: true }); if (why) run(() => rpc("time_admin_void", { p_entry: e.id, p_reason: why }), "Entry removed."); };
}
function placeEditor(p) {
  const run = dialog(p ? p.name : "Add a place", "Where people can clock in.", `<section><div class="fg">${C.field("tp-name", "Name", p ? p.name : "")}${C.sel("tp-site", "Clinical site", p ? p.site_id : "", [["", "Not a clinical site"]].concat((C.S.sites || []).filter(s => s.active !== false).map(s => [s.id, s.short_name])))}</div>
      <div class="f"><label for="tp-addr">Address</label><div class="tp-find"><input type="text" id="tp-addr" value="${esc(p ? p.address || "" : "")}" placeholder="Street, city, state"><button class="ghost" type="button" id="tp-go">Find on map</button></div></div><div id="tp-hits" class="tp-hits" aria-live="polite"></div></section>
    <section><h3>Map point</h3><div class="tc-map" id="tp-canvas"></div><p class="small-note" id="tp-hint">Find the address, or click the map. Drag the pin to the right spot. The circle is where people can clock in.</p>
      <div class="fg">${C.field("tp-rad", "How close they must be, in feet", p ? p.radius_ft : 500, "number")}${C.field("tp-pos", "Position", p && p.lat != null ? p.lat + ", " + p.lng : "")}</div><input type="range" id="tp-slide" min="100" max="2000" step="50" aria-label="How close they must be, in feet">
      <p class="tc-acts"><button class="ghost" type="button" id="tp-here">Use where I am now</button><a class="lnk" id="tp-map" target="_blank" rel="noopener" hidden>See on Google Maps</a></p>
      <p class="small-note">You can also paste the position from Google Maps: right-click the building and click the two numbers. Leave the position empty to skip the location check.</p>${C.chk("tp-on", "In use", !p || p.active)}</section>`, "Save place");
  const pos = () => { const s = $("tp-pos").value.trim(); if (!s) return [null, null]; const m = s.match(/^\(?\s*(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)\s*\)?$/); return m && Math.abs(+m[1]) <= 90 && Math.abs(+m[2]) <= 180 ? [+m[1], +m[2]] : null; };
  let map = null; const ft = () => num($("tp-rad").value);
  const show = keep => { const x = pos(), a = $("tp-map"); a.hidden = !x || x[0] === null; if (!a.hidden) a.href = `https://www.google.com/maps?q=${x[0]},${x[1]}`; if (map && x) map.show(x[0], x[1], ft(), keep); };
  const put = (lat, lng, keep) => { $("tp-pos").value = lat.toFixed(6) + ", " + lng.toFixed(6); show(keep); };
  const off = () => { if ($("tp-canvas")) { $("tp-canvas").classList.add("off"); $("tp-hint").textContent = "The map can't be shown right now. You can still type or paste the position below and save."; } };
  $("tp-slide").value = ft(); show();
  if (window.CalaceMap) CalaceMap.make($("tp-canvas"), { move: (lat, lng) => { if ($("tp-pos")) put(lat, lng, true); }, off }).then(a => { map = a; if (a && $("tp-pos")) show(); }, off); else off();
  $("tp-pos").oninput = () => show();
  $("tp-rad").oninput = () => { $("tp-slide").value = ft(); show(); };
  $("tp-slide").oninput = () => { $("tp-rad").value = $("tp-slide").value; show(); };
  const find = async () => {
    const q = $("tp-addr").value.trim(), b = $("tp-go"), h = $("tp-hits"); if (!q) { h.textContent = "Type an address first."; return $("tp-addr").focus(); }
    if (b.disabled) return; b.disabled = true; b.textContent = "Searching…"; h.textContent = "";
    let l = [], bad = ""; try { l = await CalaceMap.find(q); } catch (e) { bad = e.message; }
    if (!b.isConnected) return; b.disabled = false; b.textContent = "Find on map";
    if (bad || !l.length) { h.textContent = bad || "No match. Check the address, or click the map to set the pin."; return; }
    const pick = i => { put(l[i].lat, l[i].lng); h.querySelectorAll("button").forEach((x, k) => x.setAttribute("aria-pressed", k === i)); };
    h.innerHTML = `<small>${l.length === 1 ? "Found:" : "Choose the right one:"}</small>` + l.map((x, i) => `<button type="button" aria-pressed="false" data-hit="${i}">${esc(x.name)}</button>`).join("");
    h.querySelectorAll("[data-hit]").forEach(x => x.onclick = () => pick(+x.dataset.hit)); if (l.length === 1) pick(0);
  };
  $("tp-go").onclick = find; $("tp-addr").onkeydown = e => { if (e.key === "Enter") { e.preventDefault(); find(); } };
  $("tp-here").onclick = async () => { const b = $("tp-here"); b.disabled = true; b.textContent = "Finding you…"; const x = await position(15000); if (!b.isConnected) return; b.disabled = false; b.textContent = "Use where I am now"; if (!x) return C.toast("Your location couldn't be read. Allow location for this site and try again."); put(x.p_lat, x.p_lng); C.toast(`Position found, accurate to about ${Math.round(x.p_acc * 3.28)} ft.`); };
  $("tc-form").onsubmit = ev => { ev.preventDefault(); run(async () => { const x = pos(); if (!x) throw new Error("The position should be two numbers with a comma, like 37.3688, -121.9010."); return rpc("time_place_save", { p_id: p ? p.id : null, p: { name: $("tp-name").value, site_id: $("tp-site").value || null, address: $("tp-addr").value, lat: x[0], lng: x[1], radius_ft: Math.round(ft()), active: $("tp-on").checked } }); }, "Place saved."); };
}

/* ---------------- on/off switch (Staff & permissions, admins only) ---------------- */
const STATES = [["off", "Off"], ["admins", "Admins only"], ["on", "On"]];
function switches() {
  return `<section class="ov-sec" id="feat"><h2>New features</h2><div class="tc-rules"><div class="tc-rule"><div><b>Time Clock</b><small>Staff and instructors clock in and out, and see their own hours. While it's off, the page says "Coming Soon" and nothing can be recorded.</small></div>
    <div class="tabs" role="group" aria-label="Time Clock">${STATES.map(([k, l]) => `<button type="button" data-feat="${k}" aria-pressed="${state() === k}">${l}</button>`).join("")}</div></div>${window.CalaceShifts ? CalaceShifts.switchRow() : ""}${window.CalaceAvail ? CalaceAvail.switchRow() : ""}${reqRow()}${msgRow()}${quizRow()}${window.CalaceRoles ? CalaceRoles.switchRow() : ""}</div></section>`;
}
// Requirements: the rules are in the database and the student function; the screens are in app.js and student.js.
const reqNow = () => (C.S.settings.features || {}).requirements || "off";
const reqRow = () => `<div class="tc-rule"><div><b>Requirements review</b><small>Every document a student sends waits for your approval, OASYS needs a number and a screenshot, and students can open their own files. Admins only: just students whose email belongs to an admin, so you can try it.</small></div>
    <div class="tabs" role="group" aria-label="Requirements review">${STATES.map(([k, l]) => `<button type="button" data-reqfeat="${k}" aria-pressed="${reqNow() === k}">${l}</button>`).join("")}</div></div>`;
// Look and messages: the student menu and bell, photos and files in Chat, Inbox and Chat side by side, chat and email alerts.
const msgNow = () => (C.S.settings.features || {}).messages || "off";
const msgRow = () => `<div class="tc-rule"><div><b>Look and messages</b><small>Students get the new menu and notification bell. Staff get Inbox and Chat side by side, with chat and email alerts. Everyone can send photos and files in Chat. Admins only: just admins, and students whose email belongs to an admin.</small></div>
    <div class="tabs" role="group" aria-label="Look and messages">${STATES.map(([k, l]) => `<button type="button" data-msgfeat="${k}" aria-pressed="${msgNow() === k}">${l}</button>`).join("")}</div></div>`;
// Quizzes: while off, the Student Portal shows Quizzes (and Grades) as "Coming soon" and no quiz can be started. The student function checks it.
const quizNow = () => (C.S.settings.features || {}).quizzes || "off";
const quizRow = () => `<div class="tc-rule"><div><b>Quizzes</b><small>Students take their module quizzes and the final exam in the Student Portal and see their grades. While it's off, Quizzes and Grades say "Coming soon". Admins only: just students whose email belongs to an admin, so you can try it.</small></div>
    <div class="tabs" role="group" aria-label="Quizzes">${STATES.map(([k, l]) => `<button type="button" data-quizfeat="${k}" aria-pressed="${quizNow() === k}">${l}</button>`).join("")}</div></div>`;
function wireQuizSwitch() {
  document.querySelectorAll("#feat [data-quizfeat]").forEach(b => b.onclick = async () => {
    const k = b.dataset.quizfeat; if (k === quizNow()) return;
    if (k === "on" && !(await C.askConfirm({ title: "Turn on Quizzes for all students?", text: "Students can open and take every published quiz the next time they open their dashboard. Make sure the quizzes are ready and published first.", ok: "Turn on" }))) return;
    if (k === "off" && !(await C.askConfirm({ title: "Turn off Quizzes?", text: "Quizzes and Grades go back to \"Coming soon\" in the Student Portal. Scores already recorded are kept, and a quiz someone has open can't be submitted until it's back on.", ok: "Turn off" }))) return;
    try { C.S.settings.features = await rpc("set_feature", { p_key: "quizzes", p_state: k }); C.toast("Quizzes: " + STATES.find(s => s[0] === k)[1] + "."); } catch (e) { C.toast(e.message); }
    C.render();
  });
}
function wireMsgSwitch() {
  document.querySelectorAll("#feat [data-msgfeat]").forEach(b => b.onclick = async () => {
    const k = b.dataset.msgfeat; if (k === msgNow()) return;
    if (k === "on" && !(await C.askConfirm({ title: "Turn on Look and messages for everyone?", text: "All students see the new menu and bell the next time they open their dashboard, and everyone can send photos and files in Chat. Only do this once CAL ACE has confirmed that CDPH approved it.", ok: "Turn on" }))) return;
    if (k === "off" && !(await C.askConfirm({ title: "Turn off Look and messages?", text: "The old menu and pages come back. Photos and files already sent stay saved, but nobody can open them until it's back on.", ok: "Turn off" }))) return;
    try { C.S.settings.features = await rpc("set_feature", { p_key: "messages", p_state: k }); C.toast("Look and messages: " + STATES.find(s => s[0] === k)[1] + "."); } catch (e) { C.toast(e.message); }
    C.render();
  });
}
function wireReqSwitch() {
  document.querySelectorAll("#feat [data-reqfeat]").forEach(b => b.onclick = async () => {
    const k = b.dataset.reqfeat; if (k === reqNow()) return;
    if (k === "on" && !(await C.askConfirm({ title: "Turn on Requirements review for all students?", text: "From now on, every document students upload waits for staff approval before it counts. What's already cleared stays cleared. Only do this once CAL ACE has confirmed that CDPH approved it.", ok: "Turn on" }))) return;
    if (k === "off" && !(await C.askConfirm({ title: "Turn off Requirements review?", text: "The Student Portal goes back to how it was. Files already waiting still need your approval.", ok: "Turn off" }))) return;
    try { C.S.settings.features = await rpc("set_feature", { p_key: "requirements", p_state: k }); C.toast("Requirements review: " + STATES.find(s => s[0] === k)[1] + "."); } catch (e) { C.toast(e.message); }
    C.render();
  });
}
function wireSwitches() {
  wireReqSwitch(); wireMsgSwitch(); wireQuizSwitch(); if (window.CalaceRoles) CalaceRoles.wireSwitch();
  if (window.CalaceShifts) CalaceShifts.wireSwitch(); if (window.CalaceAvail) CalaceAvail.wireSwitch();
  document.querySelectorAll("#feat [data-feat]").forEach(b => b.onclick = async () => {
    const k = b.dataset.feat; if (k === state()) return;
    if (k === "on" && !(await C.askConfirm({ title: "Turn on the Time Clock for everyone?", text: "Every staff member and instructor will be able to clock in. Only do this once CAL ACE has confirmed that CDPH approved it.", ok: "Turn on" }))) return;
    if (k === "off" && !(await C.askConfirm({ title: "Turn off the Time Clock?", text: "Nobody can clock in or out until it's back on. Hours already recorded are kept, and anyone clocked in now stays clocked in.", ok: "Turn off" }))) return;
    try { C.S.settings.features = await rpc("set_feature", { p_key: "time_clock", p_state: k }); C.toast("Time Clock: " + STATES.find(s => s[0] === k)[1] + "."); T.me = T.team = null; } catch (e) { C.toast(e.message); }
    C.render();
  });
}
document.addEventListener("visibilitychange", () => { if (!document.hidden && C && here() && usable()) load(true); });
const kit = { rpc, act, dialog, sw, usable, time, long, day, hm, now, today, plus, badge, redraw: () => { badge(); draw(); } };
window.CalaceTime = { init(c) { C = c; if (window.CalaceShifts) CalaceShifts.init(c, kit); if (window.CalaceAvail) CalaceAvail.init(c, kit); }, start() { badge(); if (usable()) load(true); }, render, badge, switches, wireSwitches };
})();
