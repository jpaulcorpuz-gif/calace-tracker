/* Availability and time off (Dec 14 handoff, part 4). Two places: the Availability tab on the Time Clock page (usual week, single days,
   time off; a page of its own for instructors) and the Time off tab on Schedule > Shifts (answer requests, see who can work), or a tab of its
   own on the Schedule when Shifts is off. Works without Shifts. Every rule is checked again by the avail_*
   database functions. Uses the Time Clock's dialog and California-time helpers. */
(() => {
"use strict";
let C = null, K = null, M = null, B = null, mErr = "", bErr = "", V = { ym: "", sel: new Set(), hide: new Set(), from: "", to: "", page: 0 }, seqM = 0, seqB = 0;
const $ = id => document.getElementById(id), esc = v => C.esc(v), many = (n, one, more) => n + " " + (n === 1 ? one : more || one + "s");
const feats = () => (C.S.settings || {}).features || {}, state = () => feats().availability || "off", SH = () => window.CalaceShifts;
const shifts = () => !!SH() && SH().usable();
const usable = () => !!C && !!K && K.usable() && (state() === "on" || (state() === "admins" && C.isAdmin()));
const office = () => usable() && C.can("schedule", 2);
const WD = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];
const noon = d => d + "T20:00:00Z", dl = d => K.long(noon(d)), dow = d => (new Date(d + "T12:00:00Z").getUTCDay() + 6) % 7;
const range = (a, b) => a === b ? dl(a) : dl(a) + " – " + dl(b), days = (a, b) => many(Math.round((new Date(b) - new Date(a)) / 864e5) + 1, "day");
const clock = t => { const [h, m] = String(t).split(":").map(Number); return `${h % 12 || 12}:${String(m).padStart(2, "0")} ${h < 12 ? "AM" : "PM"}`; };
const short = t => clock(t).replace(":00", "").replace(" ", "").toLowerCase(), hours = a => short(a.from) + "–" + short(a.to);
const ST = { requested: ["due", "Waiting for an answer"], approved: ["ok", "Approved"], declined: ["hold", "Declined"], cancelled: ["off", "Cancelled"] };
const pill = s => `<span class="pill ${ST[s][0]}">${ST[s][1]}</span>`;

/* ---------------- my availability ---------------- */
function grid() { const first = V.ym + "-01", a = K.plus(first, -dow(first)); return [...Array(42)].map((_, i) => K.plus(a, i)); }
async function loadMine() {
  if (!usable()) return; if (!V.ym) V.ym = K.today().slice(0, 7); const n = ++seqM, g = grid();
  try { const r = await K.rpc("avail_me", { p_from: g[0], p_to: g[41] }); if (n === seqM) { M = r; mErr = ""; } } catch (e) { if (n === seqM) mErr = e.message; }
}
const reload = async () => { await loadMine(); K.redraw(); };
const onDay = d => M.days[d] || (M.week ? M.week[dow(d)] : null), offOn = d => M.off.find(o => (o.status === "approved" || o.status === "requested") && d >= o.start && d <= o.end);
function view() {
  if (!V.ym) V.ym = K.today().slice(0, 7);
  if (!M) { if (!mErr) reload(); return mErr ? `<p class="tc-err" role="alert">${esc(mErr)}</p>` : `<div class="skel" aria-label="Loading"><i></i><i></i><i></i></div>`; }
  const g = grid(), t = K.today(), offers = shifts() ? SH().offers() : [], show = k => !V.hide.has(k), n = V.sel.size;
  const cell = d => {
    const a = onDay(d), o = offOn(d), sh = M.shifts.filter(s => s.day === d), op = offers.filter(s => K.day(s.starts) === d), past = d < t, sel = V.sel.has(d);
    const cls = [d.slice(0, 7) !== V.ym ? "out" : "", d === t ? "today" : "", sel ? "picked" : "", show("avail") && a && !(o && o.status === "approved") ? (a.on ? "on" : "no") : ""].filter(Boolean).join(" ");
    const said = [dl(d), o ? (o.status === "approved" ? "time off" : "time off, waiting") : "", a ? (a.on ? "available " + clock(a.from) + " to " + clock(a.to) : "not available") : "", sh.length ? many(sh.length, "shift") : "", op.length ? many(op.length, "open shift") : ""].filter(Boolean).join(", ");
    return `<button type="button" class="av-c ${cls}" data-avd="${d}" aria-pressed="${sel}" aria-label="${esc(said)}"${past ? " disabled" : ""}><b>${+d.slice(8)}</b>${show("avail") && a && a.on && !(o && o.status === "approved") ? `<span class="av-h">${esc(hours(a))}</span>` : ""}
      ${show("off") && o ? `<span class="av-m off">${o.status === "approved" ? "Time off" : "Asked"}</span>` : ""}${show("shifts") ? sh.slice(0, 2).map(s => `<span class="av-m sh" title="${esc(s.title)}">${esc(K.time(s.starts).replace(":00", "").replace(" ", "").toLowerCase())}<i> ${esc(s.title)}</i></span>`).join("") : ""}${show("open") && op.length ? `<span class="av-m op">${op.length}<i> open</i></span>` : ""}</button>`; };
  const leg = (k, l) => `<button type="button" class="av-leg ${k}" data-avleg="${k}" aria-pressed="${show(k)}"><i></i>${l}</button>`;
  const title = new Date(V.ym + "-15T12:00:00Z").toLocaleDateString("en-US", { month: "long", year: "numeric", timeZone: "UTC" });
  return `${mErr ? `<p class="tc-err" role="alert">${esc(mErr)}</p>` : ""}${M.week ? "" : `<section class="tc-rules"><div class="tc-rule"><div><b>Start with your usual week</b><small>Tell the office which days and hours you can normally work. You can change single days after that.</small></div><button class="primary" type="button" data-avweek="1">Set my usual week</button></div></section>`}
    <section class="ov-sec"><div class="tc-head"><div class="av-nav"><button type="button" class="cal-arrow" data-avnav="-1" aria-label="Previous month"${V.ym <= t.slice(0, 7) ? " disabled" : ""}>‹</button><h2>${esc(title)}</h2><button type="button" class="cal-arrow" data-avnav="1" aria-label="Next month">›</button></div>
        <div class="tc-tools">${M.week ? `<button class="ghost" type="button" data-avweek="1">My usual week</button>` : ""}<button class="ghost" type="button" data-avoff="1">Ask for time off</button></div></div>
      <div class="av-cal"><div class="av-wd" aria-hidden="true">${WD.map(d => `<span>${d.slice(0, 3)}</span>`).join("")}</div><div class="av-g">${g.map(cell).join("")}</div></div>
      <div class="av-legs" role="group" aria-label="Show on the calendar">${leg("avail", "When I can work")}${leg("shifts", "My shifts")}${leg("off", "Time off")}${shifts() ? leg("open", "Available shifts") : ""}</div>
      ${n ? `<div class="av-bar" role="region" aria-label="Selected days"><b>${many(n, "day")} selected</b><span class="av-t"><input type="time" id="av-from" value="${esc(V.from || "09:00")}" aria-label="From"> to <input type="time" id="av-to" value="${esc(V.to || "17:00")}" aria-label="To"></span>
        <button class="primary sm" type="button" data-avset="on">Available</button><button class="ghost sm" type="button" data-avset="off">Not available</button><button class="ghost sm" type="button" data-avset="reset">Usual hours</button><button class="ghost sm" type="button" data-avoff="sel">Ask for time off</button><button class="ghost sm" type="button" data-avclear="1">Clear</button></div>`
      : `<p class="small-note">Tap one or more days to set your hours, mark them not available, or ask for time off.</p>`}</section>
    <section class="ov-sec"><h2>My time off</h2>${M.off.length ? `<div class="tc-list">${M.off.slice(0, 30).map(o => `<div class="tc-row sh-row"><div><b>${esc(range(o.start, o.end))}</b><small>${days(o.start, o.end)}</small></div><div class="tc-mid">${esc(o.reason || "")}${o.note ? `<small>Office: ${esc(o.note)}</small>` : ""}</div>${pill(o.status)}<div class="tc-acts">${(o.status === "requested" || o.status === "approved") && o.end >= t ? `<button class="ghost sm" type="button" data-avcancel="${o.id}">Cancel</button>` : ""}</div></div>`).join("")}</div>` : `<p class="small-note">You haven't asked for time off.</p>`}</section>`;
}
async function act(fn, done) { let ok = true; try { await fn(); C.toast(done); } catch (e) { ok = false; C.toast(e.message); } await reload(); return ok; }
function wire(w) {
  if (!M) return; const by = (a, f) => w.querySelectorAll(`[data-${a}]`).forEach(b => b.onclick = () => f(b.dataset[a], b));
  const keep = () => { if ($("av-from")) { V.from = $("av-from").value; V.to = $("av-to").value; } };
  by("avd", d => { keep(); if (V.sel.has(d)) V.sel.delete(d); else V.sel.add(d); K.redraw(); const b = document.querySelector(`[data-avd="${d}"]`); if (b) b.focus({ preventScroll: true }); });
  by("avnav", n => { const d = new Date(V.ym + "-15T12:00:00Z"); d.setUTCMonth(d.getUTCMonth() + +n); V.ym = d.toISOString().slice(0, 7); keep(); reload(); });
  by("avleg", k => { if (V.hide.has(k)) V.hide.delete(k); else V.hide.add(k); K.redraw(); });
  by("avclear", () => { V.sel.clear(); K.redraw(); });
  by("avset", async m => { keep(); const l = [...V.sel], f = $("av-from").value, t = $("av-to").value; if (await act(() => K.rpc("avail_days_save", { p_days: l, p_mode: m, p_from: f, p_to: t }), m === "on" ? `${many(l.length, "day")} set to ${clock(f || "0:00")} – ${clock(t || "0:00")}.` : m === "off" ? `${many(l.length, "day")} marked not available.` : "Back to your usual hours.")) { V.sel.clear(); K.redraw(); } });
  by("avweek", weekBox); by("avoff", k => offBox(k === "sel" ? [...V.sel].sort() : null));
  by("avcancel", async id => { const o = M.off.find(x => x.id === +id); if (await C.askConfirm({ title: "Cancel this time off?", text: `${range(o.start, o.end)}. ${o.status === "approved" ? "The office is told you can work again." : "The office won't see this request any more."}`, ok: "Cancel time off" })) act(() => K.rpc("avail_off_cancel", { p_id: o.id }), "Time off cancelled."); });
}
function weekBox() {
  const w = M.week || WD.map((_, i) => i < 5 ? { on: true, from: "09:00", to: "17:00" } : { on: false });
  const run = K.dialog("My usual week", "The hours you can normally work. Days you change on the calendar come first.", `<section class="av-week">${WD.map((d, i) => `<div class="av-wrow"><label class="chk"><input type="checkbox" id="aw-${i}"${w[i].on ? " checked" : ""}> ${d}</label><span class="av-t"><input type="time" id="awf-${i}" value="${esc(w[i].from || "09:00")}" aria-label="${d} from"> to <input type="time" id="awt-${i}" value="${esc(w[i].to || "17:00")}" aria-label="${d} to"></span></div>`).join("")}</section>`, "Save my week");
  const show = () => WD.forEach((_, i) => { const on = $("aw-" + i).checked; $("awf-" + i).disabled = $("awt-" + i).disabled = !on; }); show(); WD.forEach((_, i) => { $("aw-" + i).onchange = show; });
  $("tc-form").onsubmit = e => { e.preventDefault(); run(() => K.rpc("avail_week_save", { p_week: WD.map((_, i) => $("aw-" + i).checked ? { on: true, from: $("awf-" + i).value, to: $("awt-" + i).value } : { on: false }) }), "Your week is saved.", reload); };
}
function groups(l) { const o = []; l.forEach(d => { const x = o[o.length - 1]; if (x && K.plus(x[1], 1) === d) x[1] = d; else o.push([d, d]); }); return o; }
function offBox(sel) {
  const t = K.today(), run = K.dialog("Ask for time off", "The office answers your request.", `<section>${sel ? `<p><b>${groups(sel).map(g => esc(range(g[0], g[1]))).join("<br>")}</b></p>` : `<div class="fg">${C.field("ao-a", "First day", "", "date")}${C.field("ao-b", "Last day", "", "date")}</div>`}
    <div class="f"><label for="ao-why">Reason (optional)</label><textarea id="ao-why" maxlength="500"></textarea></div><p class="small-note" id="ao-sh" role="status"></p><p class="small-note">Shifts you already have stay yours until the office changes them.</p></section>`, "Send to the office");
  const list = () => { if (sel) return sel; const a = $("ao-a").value, b = $("ao-b").value || a, o = []; if (!a) throw new Error("Choose the first day."); if (b < a) throw new Error("The last day is before the first day."); for (let d = a; d <= b; d = K.plus(d, 1)) { o.push(d); if (o.length > 92) throw new Error("Ask for up to 92 days at a time."); } return o; };
  if (sel) { const s = M.shifts.filter(x => sel.includes(x.day)); if (s.length) $("ao-sh").textContent = `You have ${many(s.length, "shift")} on these days.`; } else { $("ao-a").min = $("ao-b").min = t; $("ao-a").onchange = () => { if ($("ao-b").value < $("ao-a").value) $("ao-b").value = $("ao-a").value; }; }
  $("tc-form").onsubmit = e => { e.preventDefault(); run(async () => { await K.rpc("avail_off_request", { p_days: list(), p_reason: $("ao-why").value }); V.sel.clear(); return "Sent to the office."; }, null, reload); };
}

/* ---------------- the office: Schedule > Shifts > Time off ---------------- */
async function loadBoard() {
  if (!office()) return; const n = ++seqB;
  try { const r = await K.rpc("avail_board", { p_from: K.plus(K.today(), V.page * 14) }); if (n === seqB) { B = r; bErr = ""; } } catch (e) { if (n === seqB) bErr = e.message; }
}
const waiting = () => B && office() ? B.off.filter(o => o.status === "requested").length : 0;
function board() {
  if (!B) return bErr ? `<p class="tc-err" role="alert">${esc(bErr)}</p>` : `<div class="skel" aria-label="Loading"><i></i><i></i><i></i></div>`;
  const t = K.today(), req = B.off.filter(o => o.status === "requested"), ok = B.off.filter(o => o.status === "approved" && o.end_day >= t), old = B.off.filter(o => !req.includes(o) && !ok.includes(o)).reverse().slice(0, 50), ds = [...Array(14)].map((_, i) => K.plus(B.from, i));
  const shifts = o => o.shifts.length ? `<small class="av-warn">Has ${many(o.shifts.length, "shift")}: ${esc(o.shifts.slice(0, 5).map(s => `${dl(s.day)}, ${s.title}`).join("; "))}${o.shifts.length > 5 ? "…" : ""}</small>` : "";
  const row = (o, btns) => `<div class="tc-row sh-row"><div><b>${esc(range(o.start_day, o.end_day))}</b><small>${days(o.start_day, o.end_day)}</small></div><div class="tc-mid"><b>${esc(o.name)}</b>${o.reason ? `<small>“${esc(o.reason)}”</small>` : ""}${o.decision_note ? `<small>Answer: ${esc(o.decision_note)}</small>` : ""}${o.by ? `<small>${o.status === "approved" ? "Approved" : "Answered"} by ${esc(o.by)}</small>` : ""}${shifts(o)}</div>${pill(o.status)}<div class="tc-acts">${o.email === B.me && btns ? `<small>Someone else has to answer yours.</small>` : btns}</div></div>`;
  const cell = (p, x, d) => { const a = x.a, cls = x.off === "approved" ? "off" : a ? (a.on ? "on" : "no") : "", txt = x.off === "approved" ? "Off" : a ? (a.on ? hours(a) : "No") : "–";
    return `<td class="${cls}" title="${esc(`${p.name}, ${dl(d)}: ${x.off === "approved" ? "approved time off" : a ? (a.on ? clock(a.from) + " – " + clock(a.to) : "not available") : "not set"}${x.off === "requested" ? ", asked for time off" : ""}${x.shifts ? ", " + many(x.shifts, "shift") : ""}`)}">${esc(txt)}${x.off === "requested" ? `<i class="av-q">Asked</i>` : ""}${x.shifts ? `<i class="av-s">${many(x.shifts, "shift")}</i>` : ""}</td>`; };
  return `${bErr ? `<p class="tc-err" role="alert">${esc(bErr)}</p>` : ""}<section class="ov-sec"><h2>Waiting for an answer</h2>${req.length ? `<div class="tc-list">${req.map(o => row(o, `<button class="ghost sm" type="button" data-offno="${o.id}">Decline</button><button class="primary sm" type="button" data-offyes="${o.id}">Approve</button>`)).join("")}</div>` : `<p class="small-note">No time-off requests are waiting.</p>`}</section>
    ${ok.length ? `<section class="ov-sec"><h2>Approved time off</h2><div class="tc-list">${ok.map(o => row(o, `<button class="ghost sm" type="button" data-offno="${o.id}">Take back</button>`)).join("")}</div></section>` : ""}
    <section class="ov-sec"><div class="tc-head"><div><h2>Who can work</h2><p class="small-note">${esc(range(ds[0], ds[13]))}</p></div><div class="tc-tools"><button type="button" class="cal-arrow" data-avpage="-1" aria-label="Earlier"${V.page ? "" : " disabled"}>‹</button><button type="button" class="cal-arrow" data-avpage="1" aria-label="Later"${V.page >= 12 ? " disabled" : ""}>›</button></div></div>
      ${B.people.length ? `<div class="ov-tablewrap bill-wrap"><table class="av-tb"><thead><tr><th scope="col">Person</th>${ds.map(d => `<th scope="col">${esc(dl(d).split(",")[0])}<small>${esc(dl(d).split(", ")[1])}</small></th>`).join("")}</tr></thead><tbody>${B.people.map(p => `<tr><th scope="row">${esc(p.name)}${p.set ? "" : `<small>Hasn't set their hours</small>`}</th>${p.days.map((x, i) => cell(p, x, ds[i])).join("")}</tr>`).join("")}</tbody></table></div>
        <p class="small-note">A dash means they haven't said. Approved time off blocks new shifts. “No” only warns you when you assign someone.</p>` : `<p class="small-note">No instructor accounts yet, and nobody in the office has set their hours.</p>`}</section>
    ${old.length ? `<section class="ov-sec"><h2>Earlier requests</h2><div class="tc-list">${old.map(o => row(o, "")).join("")}</div><p class="small-note">The last 90 days.</p></section>` : ""}`;
}
function wireBoard(w, again) {
  const by = (a, f) => w.querySelectorAll(`[data-${a}]`).forEach(b => b.onclick = () => f(b.dataset[a], b)), find = id => B.off.find(o => o.id === +id);
  const go = async (fn, done) => { try { await fn(); C.toast(done); } catch (e) { C.toast(e.message); } await loadBoard(); again(); };
  by("offyes", async id => { const o = find(id); if (o.shifts.length && !(await C.askConfirm({ title: `Approve with ${many(o.shifts.length, "shift")} still assigned?`, text: `${o.name} stays on ${o.shifts.length === 1 ? "that shift" : "those shifts"} until you change ${o.shifts.length === 1 ? "it" : "them"} ${shifts() ? "on the Confirmations tab" : "on the Schedule"}.`, ok: "Approve" }))) return; go(() => K.rpc("avail_off_decide", { p_id: o.id, p_approve: true, p_note: null }), "Approved. They've been told."); });
  by("offno", async id => { const o = find(id), back = o.status === "approved", why = await C.askText({ title: back ? "Take back this approval?" : "Decline this time off?", text: `${o.name}, ${range(o.start_day, o.end_day)}. They get your reason in a message.`, label: "Reason", ok: back ? "Take back" : "Decline", danger: true }); if (why) go(() => K.rpc("avail_off_decide", { p_id: o.id, p_approve: false, p_note: String(why) }), back ? "Approval taken back." : "Declined."); });
  by("avpage", async n => { V.page += +n; await loadBoard(); again(); });
}

/* Without Shifts: the board as its own tab on the Schedule. */
function badge() { const c = $("sched-ct"), n = waiting(); if (c && n) { c.textContent = String(n); c.className = "ct warn"; c.title = many(n, "time-off request") + " to answer"; } else if (c) { c.className = "ct"; c.title = ""; } }
function page(tabs, wireTabs) {
  const w = $("wrap"), on = () => C.S.page === "schedule" && C.S.cal.view === "timeoff", draw = () => { if (!on()) return; w.innerHTML = `<div class="cal-page tc">${tabs()}${board()}</div>`; wireTabs(w); if (B) wireBoard(w, () => { C.rail(); draw(); }); };
  draw(); if (Date.now() - boardAt > 15000) { boardAt = Date.now(); loadBoard().then(() => { if (!$("layer").innerHTML) { C.rail(); draw(); } }); }
}
let boardAt = 0;
function start() { if (office() && !shifts()) { const go = () => loadBoard().then(() => C.rail()); go(); clearInterval(start.t); start.t = setInterval(() => { if (!document.hidden && office() && !shifts()) go(); }, 300000); } }

/* ---------------- a hint while typing a Schedule entry ---------------- */
function wireEvent(daysOf) {
  if (!office() || !$("ev-inst") || $("ev-inst").disabled) return; let t = null, n = 0; $("ev-inst").closest(".f").insertAdjacentHTML("beforeend", `<p class="small-note av-warn" id="ev-av" role="status"></p>`);
  const look = () => { clearTimeout(t); t = setTimeout(async () => { const me = ++n, who = ($("ev-inst") || {}).value, l = who ? daysOf().filter(Boolean).slice(0, 200) : []; let r = []; if (l.length) try { r = await K.rpc("avail_check", { p_names: who, p_days: l, p_start: $("ev-start").value || null, p_end: $("ev-end").value || null }); } catch (e) { /* only a hint */ }
    if (me !== n || !$("ev-av")) return; $("ev-av").textContent = r.length ? r.slice(0, 3).map(x => `${x.name}: ${x.why}, ${dl(x.day)}`).join(". ") + (r.length > 3 ? `. And ${r.length - 3} more.` : ".") : ""; }, 500); };
  ["ev-inst", "ev-day", "ev-start", "ev-end"].forEach(id => $(id).addEventListener("change", look)); if ($("ev-repbox")) { $("ev-repbox").addEventListener("change", look); $("ev-rep").addEventListener("change", look); } look();
}

/* ---------------- on/off switch ---------------- */
const STATES = [["off", "Off"], ["admins", "Admins only"], ["on", "On"]];
const switchRow = () => `<div class="tc-rule"><div><b>Availability and time off</b><small>People set the hours they can work and ask for time off on the Time Clock page. The office answers on the Schedule. ${(feats().time_clock || "off") === "off" ? "Needs the Time Clock to be on." : "Works with or without Shifts."}</small></div>
    <div class="tabs" role="group" aria-label="Availability and time off">${STATES.map(([k, l]) => `<button type="button" data-avfeat="${k}" aria-pressed="${state() === k}">${l}</button>`).join("")}</div></div>`;
function wireSwitch() {
  document.querySelectorAll("#feat [data-avfeat]").forEach(b => b.onclick = async () => {
    const k = b.dataset.avfeat; if (k === state()) return;
    if (k === "on" && !(await C.askConfirm({ title: "Turn on Availability for everyone?", text: "Staff and instructors can set their hours and ask for time off. Only do this once CAL ACE has confirmed that CDPH approved it.", ok: "Turn on" }))) return;
    try { C.S.settings.features = await K.rpc("set_feature", { p_key: "availability", p_state: k }); C.toast("Availability: " + STATES.find(s => s[0] === k)[1] + "."); M = B = null; if (shifts()) SH().start(); start(); } catch (e) { C.toast(e.message); }
    C.render();
  });
}
window.CalaceAvail = { init(c, k) { C = c; K = k; }, usable, office, loadMine, loaded: () => !!M, view, wire, loadBoard, waiting, badge, page, start, board, wireBoard, wireEvent, switchRow, wireSwitch };
})();
