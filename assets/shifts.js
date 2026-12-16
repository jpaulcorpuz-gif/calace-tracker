/* Shifts (Dec 14 handoff, part 3). Two places: "My time" on the Time Clock page (confirm, report a problem, drop, pick up) and the
   Shifts tab on the Schedule (cover, offers, confirmations, history, settings). Every rule is checked again by the shift_* database
   functions. The Schedule itself still says who works what. Uses the Time Clock's dialog and California-time helpers. */
(() => {
"use strict";
let C = null, K = null, M = null, B = null, mErr = "", bErr = "", V = { tab: "todo", days: 14, who: "" }, busy = false, soon = null, seqM = 0, seqB = 0;
const $ = id => document.getElementById(id), esc = v => C.esc(v), n1 = (n, one, many) => n + " " + (n === 1 ? one : many || one + "s");
const feats = () => (C.S.settings || {}).features || {}, state = () => feats().shifts || "off";
const usable = () => !!C && K.usable() && (state() === "on" || (state() === "admins" && C.isAdmin()));
const AV = () => window.CalaceAvail && CalaceAvail.office() ? CalaceAvail : null;   // availability.js, when that switch is on
const office = () => usable() && C.can("schedule", 2);

/* ---------------- words ---------------- */
const dot = t => String(t).replace(/\.$/, "") + ".";
const at = s => `${K.long(s.starts)}, ${K.time(s.starts)} – ${K.time(s.ends)}`;
const when = s => `<b>${esc(K.long(s.starts))}</b><small>${esc(K.time(s.starts))} – ${esc(K.time(s.ends))}</small>`;
const what = s => esc([s.title, s.place].filter(Boolean).join(" · ")) + (s.address && s.address !== s.place ? `<small>${esc(s.address)}</small>` : "");
const mins = s => (new Date(s.ends) - new Date(s.starts)) / 6e4, unpaid = l => (l || []).filter(b => !b.paid).reduce((t, b) => t + (+b.minutes || 0), 0);
const breaksText = s => (s.breaks || []).length ? `<small>Planned breaks: ${esc(s.breaks.map(b => `${b.name || "Break"}, ${b.minutes} min ${b.paid ? "paid" : "unpaid"}${b.start ? " at " + clock(b.start) : ""}`).join("; "))}</small>` : "";
const clock = t => { const [h, m] = String(t).split(":").map(Number); return `${h % 12 || 12}:${String(m).padStart(2, "0")} ${h < 12 ? "AM" : "PM"}`; };
function left(x) { const m = Math.max(0, Math.round((new Date(x) - K.now()) / 6e4)); return m >= 2880 ? Math.round(m / 1440) + " days left" : m >= 60 ? n1(Math.floor(m / 60), "hour") + " left" : n1(m, "minute") + " left"; }
const stamp = x => `${K.long(x)}, ${K.time(x)}`;

/* ---------------- loading ---------------- */
async function loadMine() {
  if (!usable()) return; const n = ++seqM;
  try { const r = await K.rpc("shift_me"); if (n === seqM) { M = r; mErr = ""; } } catch (e) { if (n === seqM) mErr = e.message; }
}
async function loadBoard(quiet) {
  if (!office()) return; const n = ++seqB, t = K.today();
  try { const [r] = await Promise.all([K.rpc("shift_board", { p_from: t, p_to: K.plus(t, V.days) }), AV() ? AV().loadBoard() : null]); if (n !== seqB) return; B = r; bErr = ""; } catch (e) { if (n !== seqB) return; if (!quiet || !B) bErr = e.message; }
  badge(); if (onTab() && !(quiet && typing())) draw();
}
const onTab = () => C.S.page === "schedule" && C.S.cal.view === "shifts";
const typing = () => !!$("layer").innerHTML || busy || (/^(INPUT|SELECT|TEXTAREA)$/.test((document.activeElement || {}).tagName || "") && $("wrap").contains(document.activeElement));
const todo = () => B && office() ? B.drops.length + B.problems + (AV() ? AV().waiting() : 0) : 0;
function badge() {
  const c = $("sched-ct"); if (!c || !office()) return; const n = todo();
  if (n) { c.textContent = String(n); c.className = "ct warn"; c.title = n1(n, "item") + " to look at"; } else { c.className = "ct"; c.title = ""; }
}
const toConfirm = () => M && usable() ? M.mine.filter(s => !s.answer && !s.started && !s.clocked).length : 0;
// Something on the Schedule changed (by anyone): refresh once things settle.
function changed() { if (!usable()) return; clearTimeout(soon); soon = setTimeout(() => { if (office()) loadBoard(true); if (C.S.page === "timeclock") loadMine().then(() => K.redraw()); }, 1200); }
async function act(fn, done, btn) {
  if (busy) return; busy = true; if (btn) btn.disabled = true; let msg = "";
  try { const r = await fn(); C.toast(typeof done === "function" ? done(r) : done); } catch (e) { msg = e.message; }
  busy = false; await loadBoard(true); if (msg) bErr = msg; if (onTab()) draw(); if (msg) C.toast(msg);
}

/* ---------------- My time: my shifts ---------------- */
function mine() {
  if (!M) return mErr ? `<p class="tc-err" role="alert">${esc(mErr)}</p>` : "";
  const ask = M.mine.filter(s => !s.answer && !s.started && !s.clocked), rest = M.mine.filter(s => !ask.includes(s)), shown = V.more ? rest : rest.slice(0, 8);
  const row = (s, btns, tag) => `<div class="tc-row sh-row"><div>${when(s)}</div><div class="tc-mid">${what(s)}${breaksText(s)}${s.notes ? `<small>Notes: ${esc(s.notes)}</small>` : ""}</div>${tag || "<span></span>"}<div class="tc-acts">${btns}</div></div>`;
  return `${mErr ? `<p class="tc-err" role="alert">${esc(mErr)}</p>` : ""}
    ${ask.length ? `<section class="ov-sec"><div class="tc-head"><div><h2>Shifts to confirm</h2><p class="small-note">Let the office know you can make it.</p></div>${ask.length > 1 ? `<button class="primary" type="button" data-shall="1">Confirm all ${ask.length}</button>` : ""}</div>
      <div class="tc-list">${ask.map(s => row(s, `<button class="ghost sm" type="button" data-shbad="${s.id}">Report a problem</button><button class="primary sm" type="button" data-shyes="${s.id}">Confirm</button>`, s.changed ? `<span class="pill due">Changed since you confirmed</span>` : "")).join("")}</div></section>` : ""}
    ${M.offers.length ? `<section class="ov-sec"><h2>Available shifts</h2><p class="small-note">The first person to pick up a shift gets it.</p>
      <div class="tc-list">${M.offers.map(o => row({ ...o, notes: "" }, `<button class="ghost sm" type="button" data-shno="${o.offer}">Not for me</button><button class="primary sm" type="button" data-shtake="${o.offer}"${o.clash ? " disabled" : ""}>Pick up</button>`, `<span class="pill due">${esc(left(o.expires_at))}</span>`)
        .replace("</div><span class=\"pill due\">", `${o.note ? `<small>Office: ${esc(o.note)}</small>` : ""}${o.clash ? `<small>${o.clash === "approved time off" ? "You have approved time off then." : `You already have “${esc(o.clash)}” at that time.`}</small>` : ""}</div><span class="pill due">`)).join("")}</div></section>` : ""}
    <section class="ov-sec"><h2>Upcoming shifts</h2>${rest.length ? `<div class="tc-list">${shown.map(s => row(s, s.started || s.clocked ? "" : `${s.answer === "problem" ? `<button class="ghost sm" type="button" data-shyes="${s.id}">Confirm</button>` : ""}<button class="ghost sm" type="button" data-shdrop="${s.id}">Drop shift</button>`,
        s.started ? `<span class="pill ok">Now</span>` : s.answer === "confirmed" ? `<span class="pill ok">Confirmed</span>` : s.answer === "problem" ? `<span class="pill hold">Problem reported</span>` : "")).join("")}</div>${rest.length > shown.length ? `<p><button class="ghost" type="button" data-shmore="1">Show all ${rest.length}</button></p>` : ""}`
      : `<p class="small-note">${ask.length ? "Shifts you confirm show here." : "No shifts on the Schedule for you in the next 60 days."}</p>`}</section>
    <section class="ov-sec"><div class="tc-rules"><div class="tc-rule"><div><b>Text messages</b><small>${M.contact && M.contact.text_ok ? `Shift messages also go to ${esc(phone(M.contact.phone))}.` : "Shift messages come by email. You can get them as texts too."}</small></div><button class="ghost" type="button" data-shphone="1">${M.contact && M.contact.phone ? "Change" : "Get texts"}</button></div></div></section>`;
}
const phone = p => p ? `(${p.slice(0, 3)}) ${p.slice(3, 6)}-${p.slice(6)}` : "";
function wireMine(w) {
  if (!M) return;
  const by = (a, f) => w.querySelectorAll(`[data-${a}]`).forEach(b => b.onclick = () => f(b.dataset[a], b));
  const find = id => M.mine.find(s => s.id === +id), ev = id => +id;
  by("shall", () => { const l = M.mine.filter(s => !s.answer && !s.started && !s.clocked).map(s => s.id); K.act(() => K.rpc("shift_answer", { p_events: l, p_answer: "confirmed", p_note: null }), `${n1(l.length, "shift")} confirmed. Thank you.`); });
  by("shyes", id => K.act(() => K.rpc("shift_answer", { p_events: [ev(id)], p_answer: "confirmed", p_note: null }), "Shift confirmed. Thank you."));
  by("shbad", async id => { const s = find(id), t = await C.askText({ title: "Report a problem", text: `${s.title}, ${at(s)}. You stay on this shift until the office changes it.`, label: "What's wrong?", ok: "Send to the office" }); if (t) K.act(() => K.rpc("shift_answer", { p_events: [s.id], p_answer: "problem", p_note: String(t) }), "Sent to the office."); });
  by("shdrop", async id => { const s = find(id), short = new Date(s.starts) - K.now() < 864e5, t = await C.askText({ title: "Drop this shift?", text: `${s.title}, ${at(s)}. ${short ? "This shift starts in less than a day, so please also call the office at (408) 256-1347. " : ""}It comes off your list and the office finds someone else.`, label: "Reason (optional)", required: false, ok: "Drop shift", danger: true, rows: 2 });
    if (t === null || t === undefined || t === false) return; K.act(() => K.rpc("shift_drop", { p_event: s.id, p_reason: String(t || "") }), "Shift dropped. The office knows."); });
  by("shtake", async id => { const o = M.offers.find(x => x.offer === +id); if (await C.askConfirm({ title: "Pick up this shift?", text: `${o.title}, ${at(o)}${o.place ? ", at " + o.place : ""}. It goes on your schedule right away.`, ok: "Pick up shift" })) K.act(() => K.rpc("shift_claim", { p_offer: o.offer }), "The shift is yours."); });
  by("shno", id => K.act(() => K.rpc("shift_decline", { p_offer: +id }), "Hidden from your list."));
  by("shmore", () => { V.more = true; K.redraw(); });
  by("shphone", () => {
    const c = M.contact || {}, run = K.dialog("Text messages", "For shift messages only. You can turn this off any time.", `<section>${C.field("sh-phone", "Mobile number", phone(c.phone), "tel")}${C.chk("sh-ok", "Text me about my CAL ACE shifts", !!c.text_ok)}<p class="small-note">Message and data rates may apply. Untick the box to stop.</p></section>`, "Save");
    $("tc-form").onsubmit = e => { e.preventDefault(); run(() => K.rpc("shift_contact", { p_phone: $("sh-phone").value, p_text_ok: $("sh-ok").checked }), "Saved."); };
  });
}

/* ---------------- Schedule > Shifts (the office) ---------------- */
let tabsHtml = null, wireTabs = null;
function render(a, b) {
  tabsHtml = a || tabsHtml; wireTabs = b || wireTabs; draw(); if (!render.at || Date.now() - render.at > 3000) { render.at = Date.now(); loadBoard(true); }
}
const TABS = () => [["todo", "To do", B ? B.drops.length + B.problems + B.offers.filter(o => o.status === "expired" && !B.drops.some(d => d.id === o.id)).length : 0], ["conf", "Confirmations", 0], ...(AV() ? [["off", "Time off", AV().waiting()]] : []), ["hist", "History", 0], ["set", "Settings", 0]];
function draw() {
  const w = $("wrap"); if (!w || !onTab()) return; if (V.tab === "off" && !AV()) V.tab = "todo";
  const body = !B ? (bErr ? `<div class="empty"><h3>Shifts couldn't load</h3><p>${esc(bErr)}</p><button class="ghost" type="button" id="sh-again">Try again</button></div>` : `<div class="skel" aria-label="Loading"><i></i><i></i><i></i></div>`)
    : `<div class="tc sh">${state() === "admins" || feats().time_clock === "admins" ? `<p class="small-note warn-note">Testing: only admins can see shifts, and only admins get messages.</p>` : ""}
      <div class="tabs" role="group" aria-label="Shifts">${TABS().map(([k, l, n]) => `<button type="button" data-shtab="${k}" aria-pressed="${V.tab === k}">${l}${n ? ` (${n})` : ""}</button>`).join("")}</div>
      ${bErr ? `<p class="tc-err" role="alert">${esc(bErr)}</p>` : ""}${{ todo: vTodo, conf: vConf, hist: vHist, set: vSet, off: () => AV().board() }[V.tab]()}</div>`;
  w.innerHTML = `<div class="cal-page">${tabsHtml()}${body}</div>`; wireTabs(w);
  if ($("sh-again")) $("sh-again").onclick = () => { bErr = ""; draw(); loadBoard(); };
  if (B) wire(w); if (B && V.tab === "off") AV().wireBoard(w, () => { badge(); draw(); });
}
const row = (s, mid, tag, btns) => `<div class="tc-row sh-row"><div>${when(s)}</div><div class="tc-mid">${mid}</div>${tag || "<span></span>"}<div class="tc-acts">${btns || ""}</div></div>`;
const find = (s, name) => B.offers.find(o => o.id === s.id && o.status === "open");
function vTodo() {
  const probs = B.rows.filter(r => r.state === "problem"), far = B.problems - probs.length, open = B.offers.filter(o => o.status === "open"), exp = B.offers.filter((o, i) => o.status === "expired" && B.offers.findIndex(x => x.id === o.id) === i && !open.some(x => x.id === o.id)), taken = B.offers.filter(o => o.status === "taken").slice(0, 10);
  const fill = s => `<button class="ghost sm" type="button" data-assign="${s.id}">Assign</button><button class="primary sm" type="button" data-offer="${s.id}">Offer</button>`;
  const offered = o => o.to_all ? "Offered to all instructors" : "Offered to " + (o.names || []).join(", ");
  const drops = B.drops, empty = B.empty.filter(e => !drops.some(d => d.id === e.id));
  return `<section class="ov-sec"><h2>Needs cover</h2>${drops.length ? `<div class="tc-list">${drops.map(s => row(s, `${what(s)}<small>${s.mode === "drop" ? `<b>${esc(s.from)}</b> dropped it` : `<b>${esc(s.from)}</b> was taken off`} ${esc(stamp(s.at))}${s.reason ? `. Reason: ${esc(s.reason)}` : ""}</small>${s.instructor ? `<small>Still on it: ${esc(s.instructor)}</small>` : ""}`,
      find(s) ? `<span class="pill ok">Offer is open</span>` : `<span class="pill hold">Needs cover</span>`, `<button class="ghost sm" type="button" data-nocover="${s.move}">Not needed</button>${find(s) ? `<button class="ghost sm" type="button" data-assign="${s.id}">Assign</button>` : fill(s)}`)).join("")}</div>` : `<p class="small-note">No dropped shifts are waiting.</p>`}</section>
    ${probs.length || far ? `<section class="ov-sec"><h2>Problems reported</h2>${probs.length ? `<div class="tc-list">${probs.map(s => row(s, `<b>${esc(s.who)}</b><small>${what(s)}</small><small>“${esc(s.note || "")}”</small>`, "", btnsFor(s))).join("")}</div>` : ""}${far > 0 ? `<p class="small-note">${n1(far, "more problem")} after the next ${V.days} days. Choose a longer period on Confirmations.</p>` : ""}</section>` : ""}
    ${open.length || exp.length || taken.length ? `<section class="ov-sec"><h2>Offers</h2><div class="tc-list">${open.concat(exp, taken).map(o => row(o, `${what(o)}<small>${esc(offered(o))}${o.declined ? `. Said no: ${esc(o.declined.join(", "))}` : ""}</small>`,
      o.status === "open" ? `<span class="pill due">Open, ${esc(left(o.expires_at))}</span>` : o.status === "taken" ? `<span class="pill ok">Picked up by ${esc(o.taken_by || "someone")}</span>` : `<span class="pill off">Nobody picked it up</span>`,
      o.status === "open" ? `<button class="ghost sm" type="button" data-close-offer="${o.offer}">Withdraw</button><button class="ghost sm" type="button" data-offer="${o.id}">Change</button>` : o.status === "expired" ? `<button class="ghost sm" type="button" data-close-offer="${o.offer}">Remove</button><button class="primary sm" type="button" data-offer="${o.id}">Offer again</button>` : "")).join("")}</div></section>` : ""}
    <section class="ov-sec"><h2>Nobody assigned</h2>${empty.length ? `<div class="tc-list">${empty.slice(0, 40).map(s => row(s, what(s), find(s) ? `<span class="pill ok">Offer is open</span>` : "", find(s) ? `<button class="ghost sm" type="button" data-assign="${s.id}">Assign</button>` : fill(s))).join("")}</div>` : `<p class="small-note">Every shift on the Schedule has someone.</p>`}</section>
    <p class="small-note">To offer a new shift, add it to the Calendar without an instructor. It shows up here.</p>`;
}
const ST = { new: ["off", "Not told yet"], changed: ["due", "Changed, not told"], waiting: ["due", "Waiting for an answer"], confirmed: ["ok", "Confirmed"], problem: ["hold", "Problem reported"], nolink: ["off", "No strmera account"] };
const key = s => `${s.id}|${s.email || ""}`;
const btnsFor = s => `${s.email && s.state !== "confirmed" ? `${s.state === "problem" ? "" : `<button class="ghost sm" type="button" data-tell="${esc(key(s))}">${s.state === "waiting" ? "Remind" : "Tell them"}</button>`}<button class="ghost sm" type="button" data-okfor="${esc(key(s))}">Mark confirmed</button>` : ""}<button class="ghost sm" type="button" data-move="${s.id}" data-name="${esc(s.who)}">Change</button>`;
function vConf() {
  const names = [...new Set(B.rows.map(r => r.who))].sort(), l = B.rows.filter(r => !V.who || r.who === V.who), untold = l.filter(r => r.email && (r.state === "new" || r.state === "changed")), wait = l.filter(r => r.state === "waiting"), no = new Set(l.filter(r => r.state === "nolink").map(r => r.who));
  return `<section class="ov-sec"><div class="tc-head"><div><h2>Confirmations</h2><p class="small-note">${n1(l.length, "shift")} · ${l.filter(r => r.state === "confirmed").length} confirmed</p></div>
      <div class="tc-tools"><select id="sh-days" aria-label="Period">${[[7, "Next 7 days"], [14, "Next 14 days"], [30, "Next 30 days"], [60, "Next 60 days"]].map(([d, t]) => `<option value="${d}"${V.days === d ? " selected" : ""}>${t}</option>`).join("")}</select><select id="sh-who" aria-label="Person"><option value="">Everyone</option>${names.map(x => `<option${x === V.who ? " selected" : ""}>${esc(x)}</option>`).join("")}</select>
        ${wait.length ? `<button class="ghost" type="button" id="sh-remind">Remind about ${n1(wait.length, "shift")}</button>` : ""}${untold.length ? `<button class="primary" type="button" id="sh-tell">Tell people about ${n1(untold.length, "shift")}</button>` : ""}</div></div>
      ${l.length ? `<div class="tc-list">${l.map(s => row(s, `<b>${esc(s.who)}</b><small>${what(s)}</small>`, `<span class="pill ${ST[s.state][0]}">${ST[s.state][1]}</span>`, btnsFor(s))).join("")}</div>` : `<p class="small-note">No shifts with an instructor in this period.</p>`}
      ${no.size ? `<p class="small-note">These names aren't linked to a strmera account, so they can't get messages or confirm: ${esc(dot([...no].join(", ")))} Add them on Staff &amp; permissions, then link the name in Time Clock → Setup.</p>` : ""}</section>`;
}
const MODE = { drop: ["hold", "Dropped"], unassign: ["due", "Taken off"], open: ["due", "Opened to all"], reassign: ["off", "Assigned"], claim: ["ok", "Picked up"] };
const KIND = { assigned: "Please confirm", reminder: "Reminder", offer: "Open shift", removed: "Taken off a shift", cancelled: "Shift cancelled", office_drop: "Shift dropped", office_problem: "Problem reported", office_claim: "Shift picked up", office_decline: "Offer declined", office_timeoff: "Time off asked for", office_timeoff_back: "Time off cancelled", timeoff_yes: "Time off approved", timeoff_no: "Time off declined" };
const NST = { pending: ["due", "Waiting to send"], sending: ["due", "Sending"], sent: ["ok", "Sent"], failed: ["hold", "Didn't send"], skipped: ["off", "Not sent"] };
function vHist() {
  const short = e => (B.people.find(p => p.email === e) || {}).name || e;
  return `<section class="ov-sec"><h2>Changes</h2>${B.history.length ? `<div class="ov-tablewrap bill-wrap"><table class="ledger-table bill-table"><thead><tr><th>When</th><th>Shift</th><th>What happened</th><th>Before</th><th>After</th><th>Reason</th></tr></thead><tbody>${B.history.map(h => `<tr><td class="nw">${esc(stamp(h.at))}<small>${esc(short(h.by_email))}</small></td><td><b>${esc(h.title)}</b><small>${h.starts ? esc(at(h)) : ""}</small></td><td><span class="pill ${MODE[h.mode][0]}">${MODE[h.mode][1]}</span></td><td>${esc(h.from_name || "—")}</td><td>${esc(h.to_name || "—")}</td><td>${esc(h.reason || "")}</td></tr>`).join("")}</tbody></table></div><p class="small-note">The last 100 changes. A dropped or changed shift always keeps who had it before.</p>` : `<p class="small-note">Nothing yet. Drops, pick-ups and changes by the office are kept here.</p>`}</section>
    <section class="ov-sec"><h2>Messages</h2>${B.notices.length ? `<div class="ov-tablewrap bill-wrap"><table class="ledger-table bill-table"><thead><tr><th>When</th><th>To</th><th>Message</th><th>Status</th></tr></thead><tbody>${B.notices.map(m => `<tr><td class="nw">${esc(stamp(m.at))}</td><td>${esc(m.to)}</td><td>${esc(KIND[m.kind] || m.kind)}${m.count > 1 ? `, ${m.count} shifts` : ""}</td><td><span class="pill ${NST[m.status][0]}">${NST[m.status][1]}</span>${m.info ? `<small>${esc(m.info)}</small>` : ""}</td></tr>`).join("")}</tbody></table></div><p class="small-note">The last 60 messages.</p>` : `<p class="small-note">No shift messages yet.</p>`}</section>`;
}
function vSet() {
  const c = B.cfg;
  return `<section class="ov-sec"><h2>Messages</h2><div class="tc-rules">
      <div class="tc-rule"><div><b>Office email</b><small>Gets a message when someone drops a shift, reports a problem or picks one up. Leave it empty for none.</small></div><input type="email" id="sh-office" class="sh-mail" value="${esc(c.office_email || "")}" placeholder="name@example.com" aria-label="Office email"></div>
      ${K.sw("sh-r24", c.remind24, "Remind people the day before", "One message about 24 hours before each shift. Goes to everyone with a shift and a strmera account.")}
      ${K.sw("sh-r1", c.remind1, "Remind people one hour before", "One message about an hour before each shift.")}</div>
      <p class="small-note">Messages go by email from the CAL ACE mailbox, and by text only to people who asked for texts on their Time Clock page.</p></section>`;
}
function wire(w) {
  const by = (a, f) => w.querySelectorAll(`[data-${a}]`).forEach(b => b.onclick = () => f(b.dataset[a.replace(/-(\w)/g, (_, c) => c.toUpperCase())], b));
  const pick = k => B.rows.find(r => key(r) === k), shift = id => [B.drops, B.empty, B.offers, B.rows].map(l => l.find(x => x.id === +id)).find(Boolean);
  by("shtab", k => { V.tab = k; bErr = ""; draw(); });
  by("offer", id => offerBox(shift(id))); by("assign", id => assignBox(shift(id))); by("move", (id, b) => moveBox(shift(id), b.dataset.name));
  by("nocover", async (id, b) => { if (await C.askConfirm({ title: "No cover needed?", text: "The shift leaves this list and stays on the Schedule as it is now.", ok: "No cover needed" })) act(() => K.rpc("shift_no_cover", { p_move: +id }), "Taken off the list.", b); });
  by("close-offer", (id, b) => act(() => K.rpc("shift_offer_close", { p_offer: +id }), "Offer closed.", b));
  by("okfor", async (k, b) => { const s = pick(k); if (await C.askConfirm({ title: `Mark confirmed for ${s.who}?`, text: `${s.title}, ${at(s)}. Do this when they told you yes, for example by phone.`, ok: "Mark confirmed" })) act(() => K.rpc("shift_confirm_for", { p_event: s.id, p_email: s.email }), "Confirmed.", b); });
  const send = async (l, kind, b) => {
    const ppl = [...new Set(l.map(s => s.email))], who = ppl.length <= 3 ? [...new Set(l.map(s => s.who))].join(", ") : n1(ppl.length, "person", "people"), txt = l.filter(s => s.text).length ? "email, and text for those who asked for texts" : "email";
    if (await C.askConfirm({ title: kind === "reminder" ? "Send reminders?" : "Tell them about their shifts?", text: `To: ${dot(who)} One message each by ${txt}, listing ${l.length === 1 ? `${l[0].title}, ${at(l[0])}` : "their shifts"}${kind === "reminder" ? "." : ", and asking them to confirm."}`, ok: kind === "reminder" ? "Send reminder" : "Send" }))
      act(() => K.rpc("shift_notify", { p_items: l.map(s => ({ id: s.id, email: s.email })), p_kind: kind }), n => `${n1(n, "message")} on the way.`, b);
  };
  by("tell", (k, b) => { const s = pick(k); send([s], s.state === "waiting" ? "reminder" : "assigned", b); });
  const l = B.rows.filter(r => !V.who || r.who === V.who);
  if ($("sh-tell")) $("sh-tell").onclick = e => send(l.filter(r => r.email && (r.state === "new" || r.state === "changed")), "assigned", e.target);
  if ($("sh-remind")) $("sh-remind").onclick = e => send(l.filter(r => r.state === "waiting"), "reminder", e.target);
  if ($("sh-days")) $("sh-days").onchange = e => { V.days = +e.target.value; e.target.blur(); loadBoard(); };
  if ($("sh-who")) $("sh-who").onchange = e => { V.who = e.target.value; draw(); };
  const save = p => act(() => K.rpc("shift_config_save", { p: { ...B.cfg, ...p } }), "Saved.");
  if ($("sh-office")) $("sh-office").onchange = e => { const v = e.target.value; e.target.blur(); save({ office_email: v }); };
  [["sh-r24", "remind24", "the day before"], ["sh-r1", "remind1", "one hour before"]].forEach(([id, k, t]) => { if ($(id)) $(id).onclick = async () => { if (!B.cfg[k] && !(await C.askConfirm({ title: "Turn on these reminders?", text: `Everyone with a shift and a strmera account gets a message ${t}.`, ok: "Turn on" }))) return; save({ [k]: !B.cfg[k] }); }; });
}

/* ---------------- dialogs for the office ---------------- */
const HOURS = [[1, "1 hour"], [2, "2 hours"], [4, "4 hours"], [8, "8 hours"], [12, "12 hours"], [24, "24 hours"], [48, "2 days"], [168, "7 days"]];
const after = () => loadBoard();
// Marks who can't take a shift, or said they're not free, once the answer arrives.
async function fit(s, sel) {
  let r; try { r = await K.rpc("shift_fit", { p_event: s.id }); } catch (e) { return; }
  const box = $(sel); if (box) { [...box.options].forEach(o => { const f = r[o.value]; if (f && f.no) { o.disabled = true; if (o.selected) box.value = ""; } if (f && (f.no || f.soft)) o.textContent += ` (${f.no ? (f.no === "approved time off" ? f.no : "already has " + f.no) : f.soft})`; }); }
  document.querySelectorAll("#so-some input").forEach(i => { const f = r[i.value]; if (f && f.no) { i.disabled = true; i.checked = false; } if (f && (f.no || f.soft)) i.closest("label").insertAdjacentHTML("beforeend", ` <small>${esc(f.no ? (f.no === "approved time off" ? f.no : "already has " + f.no) : f.soft)}</small>`); });
}
const sentTo = r => `Offered to ${n1(r.offered, "person", "people")}.${r.busy && r.busy.length ? " Skipped, not free: " + dot(r.busy.join(", ")) : ""}${r.quiet && r.quiet.length ? " Not messaged, marked unavailable: " + dot(r.quiet.join(", ")) : ""}`;
const peopleSel = (id, skip) => C.sel(id, "Who takes it", "", [["", "Choose a person"]].concat(B.people.filter(p => p.name !== skip).map(p => [p.email, p.name])));
function offerBox(s) {
  const inst = B.people.filter(p => p.role === "instructor"), old = B.offers.find(o => o.id === s.id && o.status === "open");
  const run = K.dialog("Offer this shift", `${s.title}, ${at(s)}`, `<section><div class="tc-pick" role="radiogroup" aria-label="Who gets the offer"><label><input type="radio" name="so-to" value="all"${inst.length ? " checked" : " disabled"}><span><b>All instructors</b><small>${inst.length ? n1(inst.length, "person", "people") + " with a strmera account" : "No instructor has a strmera account yet"}</small></span></label><label><input type="radio" name="so-to" value="some"${inst.length ? "" : " checked"}><span><b>Only people I choose</b></span></label></div>
      <div id="so-some" class="sh-ppl" hidden>${B.people.map(p => `<label class="chk"><input type="checkbox" value="${esc(p.email)}"> ${esc(p.name)}</label>`).join("")}</div>
      ${C.sel("so-h", "Offer stays open for", 24, HOURS)}<div class="f"><label for="so-note">Note (optional)</label><textarea id="so-note" maxlength="300">${esc(old && old.note || "")}</textarea></div>
      <p class="small-note">Each person gets a message. The first one to pick it up gets the shift. People who already work or have time off then are skipped. An offer always ends when the shift starts.</p></section>`, old ? "Replace the offer" : "Send offer");
  const some = () => document.querySelector('[name="so-to"]:checked').value === "some", show = () => { $("so-some").hidden = !some(); };
  document.querySelectorAll('[name="so-to"]').forEach(r => r.onchange = show); show();
  $("tc-form").onsubmit = e => { e.preventDefault(); const l = some() ? [...document.querySelectorAll("#so-some input:checked")].map(i => i.value) : null;
    run(async () => { const r = await K.rpc("shift_offer", { p_event: s.id, p_emails: l, p_hours: +$("so-h").value, p_note: $("so-note").value }); return sentTo(r); }, null, after); }; fit(s, "");
}
function assignBox(s) {
  const run = K.dialog("Assign this shift", `${s.title}, ${at(s)}`, `<section>${peopleSel("sa-who")}<p class="small-note">They get a message asking them to confirm.${s.instructor ? ` ${esc(s.instructor)} stays on it too.` : ""}</p></section>`, "Assign");
  $("tc-form").onsubmit = e => { e.preventDefault(); run(() => K.rpc("shift_assign", { p_event: s.id, p_email: $("sa-who").value }), "Assigned.", after); }; fit(s, "sa-who");
}
function moveBox(s, name) {
  const run = K.dialog(`Change ${name}'s shift`, `${s.title}, ${at(s)}`, `<section><div class="tc-pick" role="radiogroup" aria-label="What should happen"><label><input type="radio" name="sm-to" value="reassign" checked><span><b>Give it to someone else</b></span></label><label><input type="radio" name="sm-to" value="open"><span><b>Offer it to all instructors</b><small>The first one to pick it up gets it</small></span></label><label><input type="radio" name="sm-to" value="unassign"><span><b>Take them off, find cover later</b><small>It goes on the Needs cover list</small></span></label></div>
      <div id="sm-who-w">${peopleSel("sm-who", name)}</div><div id="sm-h-w" hidden>${C.sel("sm-h", "Offer stays open for", 24, HOURS)}</div>
      <div class="f"><label for="sm-why">Reason (optional)</label><textarea id="sm-why" maxlength="300"></textarea></div><p class="small-note">${esc(name)} is told they're no longer on it, with your reason, if they have a strmera account. The history keeps that they had it.</p></section>`, "Save change");
  const mode = () => document.querySelector('[name="sm-to"]:checked').value, show = () => { $("sm-who-w").hidden = mode() !== "reassign"; $("sm-h-w").hidden = mode() !== "open"; };
  document.querySelectorAll('[name="sm-to"]').forEach(r => r.onchange = show);
  $("tc-form").onsubmit = e => { e.preventDefault(); run(async () => { const r = await K.rpc("shift_override", { p_event: s.id, p_name: name, p_mode: mode(), p_to: $("sm-who").value || null, p_hours: +$("sm-h").value, p_reason: $("sm-why").value }); return r && r.offered ? sentTo(r) : "Shift changed."; }, null, after); }; fit(s, "sm-who");
}

/* ---------------- planned breaks (in the Schedule entry) ---------------- */
let brks = [];
function breaksBox(ev) {
  brks = JSON.parse(JSON.stringify(ev.breaks || [])); return usable() ? `<section id="ev-brk"><h3>Planned breaks</h3><div id="ev-brk-l"></div><p><button class="ghost sm" type="button" id="ev-brk-add">Add a break</button></p><p class="small-note" id="ev-brk-t" role="status"></p></section>` : "";
}
function wireBreaks(edit) {
  if (!$("ev-brk")) return;
  const sum = () => { const a = $("ev-start").value, b = $("ev-end").value; if (!a || !b) return ($("ev-brk-t").textContent = ""); const m = t => { const [h, x] = t.split(":").map(Number); return h * 60 + x; }; let all = m(b) - m(a); if (all <= 0) all += 1440; const u = unpaid(brks);
    $("ev-brk-t").textContent = `Scheduled ${K.hm(all)}, unpaid breaks ${K.hm(u)}, net ${K.hm(all - u)}. For planning only. Pay uses the hours people actually clock.`; };
  const list = () => {
    $("ev-brk-l").innerHTML = brks.map((b, i) => `<div class="sh-brk"><input type="text" data-b="name" data-i="${i}" maxlength="40" value="${esc(b.name || "")}" placeholder="Lunch" aria-label="Break name"><select data-b="paid" data-i="${i}" aria-label="Paid or unpaid"><option value=""${b.paid ? "" : " selected"}>Unpaid</option><option value="1"${b.paid ? " selected" : ""}>Paid</option></select><label><input type="number" data-b="minutes" data-i="${i}" min="1" max="240" value="${+b.minutes || 30}" aria-label="Minutes"> min</label><input type="time" data-b="start" data-i="${i}" value="${esc(b.start || "")}" aria-label="Starts at (optional)">${edit ? `<button class="ghost sm" type="button" data-brm="${i}" aria-label="Remove this break" title="Remove this break">×</button>` : ""}</div>`).join("");
    $("ev-brk-l").querySelectorAll("[data-b]").forEach(x => { x.disabled = !edit; x.oninput = () => { const b = brks[+x.dataset.i], k = x.dataset.b; b[k] = k === "paid" ? !!x.value : k === "minutes" ? Math.min(240, Math.max(0, Math.round(+x.value || 0))) : x.value; sum(); }; });
    $("ev-brk-l").querySelectorAll("[data-brm]").forEach(x => x.onclick = () => { brks.splice(+x.dataset.brm, 1); list(); }); sum();
  };
  $("ev-brk-add").hidden = !edit; $("ev-brk-add").onclick = () => { if (brks.length < 6) brks.push({ name: brks.length ? "Break" : "Lunch", paid: false, minutes: 30, start: "" }); list(); };
  $("ev-start").addEventListener("change", sum); $("ev-end").addEventListener("change", sum); list();
}
const breaksRow = () => usable() && $("ev-brk") ? { breaks: brks.filter(b => +b.minutes > 0).map(b => ({ name: String(b.name || "").trim() || "Break", paid: !!b.paid, minutes: +b.minutes, start: b.start || null })) } : {};

/* ---------------- on/off switch ---------------- */
const STATES = [["off", "Off"], ["admins", "Admins only"], ["on", "On"]];
const switchRow = () => `<div class="tc-rule"><div><b>Shifts</b><small>Instructors confirm, drop and pick up shifts on the Time Clock page. The office gets a Shifts tab on the Schedule and can message people. ${(feats().time_clock || "off") === "off" ? "Needs the Time Clock to be on." : "Messages only go out after someone presses a button, or if you turn on reminders."}</small></div>
    <div class="tabs" role="group" aria-label="Shifts">${STATES.map(([k, l]) => `<button type="button" data-shfeat="${k}" aria-pressed="${state() === k}">${l}</button>`).join("")}</div></div>`;
function wireSwitch() {
  document.querySelectorAll("#feat [data-shfeat]").forEach(b => b.onclick = async () => {
    const k = b.dataset.shfeat; if (k === state()) return;
    if (k === "on" && !(await C.askConfirm({ title: "Turn on Shifts for everyone?", text: "Instructors will see their shifts and can drop or pick them up. Only do this once CAL ACE has confirmed that CDPH approved it.", ok: "Turn on" }))) return;
    try { C.S.settings.features = await K.rpc("set_feature", { p_key: "shifts", p_state: k }); C.toast("Shifts: " + STATES.find(s => s[0] === k)[1] + "."); M = B = null; if (C.S.cal.view === "shifts") C.S.cal.view = "cal"; start(); } catch (e) { C.toast(e.message); }
    C.render();
  });
}
function start() { if (!usable()) return; loadMine().then(() => K.badge()); loadBoard(true); clearInterval(start.t); start.t = setInterval(() => { if (!document.hidden) loadBoard(true); }, onTab() ? 60000 : 300000); }
window.CalaceShifts = { init(c, k) { C = c; K = k; }, usable, office, start, loadMine, offers: () => M ? M.offers : [], mine, wireMine, toConfirm, render, badge, todo, changed, breaksBox, wireBreaks, breaksRow, switchRow, wireSwitch };
})();
