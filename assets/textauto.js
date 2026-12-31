/* Text Automations (Tools > Text Automations, admins only): automatic texts to CNA students from the school's Quo number.
   The lists are read from text_config, text_rules and text_queue; every change goes through the "texts" Edge Function,
   which decides who gets what (supabase/functions/texts/rules.ts). */
(() => {
"use strict";
let C = null, seq = 0;
const V = { cfg: null, rules: [], open: [], recent: [], err: "", missing: false, edit: "", draft: "", phone: "", off: new Set(), prev: null, busy: "", loaded: false };
const $ = id => document.getElementById(id), esc = v => C.esc(v), here = () => C.S.page === "texts";
const INFO = {
  signup_received: ["Registration received", "Within 15 minutes, 8 AM to 7 PM, else the next morning. Only students who tick the texting box on the sign-up page", ["start_date"]],
  payment_received: ["Payment received", "Within 15 minutes, 8 AM to 7 PM, else the next morning. Not for sponsor payments, or payments more than a week old when staff enter them", ["amount", "balance"]],
  paid_in_full: ["Paid in full", "Instead of \"Payment received\", when the balance reaches zero", ["amount"]],
  first_day_done: ["After the first day", "The next day, because class ends at 8 PM or later: from 8 AM for Hybrid, at lunch for In-Person. Only students marked present", []],
  weekly_checkin: ["Weekly theory check-in", "Wednesdays with a theory class, from 2 PM. In-Person: at lunch", []],
  first_clinical_done: ["After the first clinical day", "When the clinical day ends. Only students marked present by 8 PM", []],
  clinical_week: ["End of the clinical week", "After the last clinical day of each week. Only students who came that week", []],
  pay_due: ["Payment coming due", "3 days before the due date, from 10 AM", ["payment", "amount", "due_date"]],
  pay_missed: ["Payment missed", "The day after the due date, from 10 AM", ["payment", "amount", "due_date"]],
  orientation_day: ["Orientation day", "At 8 AM on the day, or 5 PM the day before if it starts before 9 AM. From the Schedule page", ["event", "event_when", "event_place"]],
  orientation_after: ["After orientation", "When orientation ends. To the whole class, because attendance isn't recorded by then", []],
  clin_event: ["Clinical orientation or pinning", "The day before at 10 AM, and 8 AM on the day. From the Schedule page", ["event", "event_when", "event_place"]],
  clin_event_after: ["After clinical orientation", "When it ends, to the whole class", []],
  grad_soon: ["Graduation is coming", "A week before, or when the date is set if that's later. Asks for YES or NO; replies show in Communications", ["event", "event_when", "event_place"]],
  grad_reminder: ["Graduation reminder", "The day before at 10 AM, and 8 AM on the day", ["event", "event_when", "event_place"]],
  grad_done: ["Graduation congratulations", "When graduation ends, to the whole class", []],
  form_sent: ["283B sent to Credentia", "After staff enter the date in the student's profile", []],
  exam_unbooked: ["State exam not scheduled", "5 and 12 days after the 283B was sent, if the profile has no exam date", []],
  exam_booked: ["State exam booked", "After staff enter the exam date. A changed date sends it again", ["exam_details"]],
  exam_prep: ["State exam: get ready", "7 days and 3 days before, at 11 AM", ["exam_details"]],
  exam_tomorrow: ["Day before the state exam", "The day before, at noon", ["exam_details"]],
  exam_passed: ["State exam passed", "30 minutes after staff enter a pass for both parts", []],
  exam_failed: ["State exam: one part to retake", "30 minutes after staff enter a part as not passed", ["exam_part"]],
  event_tba: ["Date being set", "An hour after staff add an orientation or graduation to the Schedule page with its class but no start time", ["event"]],
  bls_tomorrow: ["BLS class tomorrow", "The day before, at 11 AM. For CNA students who signed up for BLS with the same email or phone", ["bls_when", "bls_place"]],
  clin_site_set: ["Clinical site chosen", "Hybrid only: an hour after the clinical site is chosen or changed in the profile, until 2 days before clinicals", ["clinical_site", "clinical_address", "clinical_date"]],
  job_openings: ["Job placement", "2 days after they passed both exam parts. Replies show in Communications", []],
  job_interview: ["Interview questions", "5 days after passing", []],
  job_checkin: ["First job check-in", "19 days after passing", []],
  alumni_checkin: ["Alumni check-in", "30 days after the class ended, if the final exam and skills are ticked", []],
  cert_added: ["CNA certificate arrived", "30 minutes after staff enter the certificate's end date in the profile", ["cert_expires"]],
  cert_year1: ["Certificate: one year left", "One year before the end date", ["cert_expires"]],
  cert_renew: ["Certificate: how to renew", "4 months before the end date", ["cert_expires"]],
  cert_final: ["Certificate: last reminder", "30 days before. Entering the new end date stops it", ["cert_expires"]],
  start_hybrid: ["Day before class, Hybrid", "The day before the start date, from 5 PM", ["start_date"]],
  start_in_person: ["Day before class, In-Person", "The day before the start date, from 5 PM", ["start_date"]],
  first_morning: ["Morning of the first day, Hybrid", "On the start date, 8 AM to 10 AM", ["start_date"]],
  new_module: ["New module", "The first day a module is taught, if it's in their classroom: 8 AM for Hybrid, at lunch for In-Person. Not on a day with another check-in text", ["modules", "quiz_link"]],
  quiz_unfinished: ["Quiz not finished", "At 5 PM the day after the module's last class, or at the due time staff set. One text for all of that day's quizzes", ["quizzes", "quiz_link"]],
  quiz_failed: ["Quiz not passed", "An hour after the first try, unless they passed by then. After 2 tries: no text, they go on the call list", ["quizzes", "quiz_link"]],
  quiz_weekly: ["Missing quizzes, weekly", "Fridays until class ends, for quizzes past due and not passed", ["quizzes", "quiz_link"]],
  final_prep: ["Theory final: start preparing", "Hybrid: 7 days before. In-Person: 3 days before. Needs the final exam in their classroom, published or with an opening date", ["exam_date", "quiz_link"]],
  final_reminder: ["Theory final: reminder", "Hybrid: 3 days before and the day before. In-Person: the day before", ["exam_date", "quiz_link"]],
  last_theory_day: ["Last day of theory", "On the last theory day: 2 PM for Hybrid, at lunch for In-Person", []],
  skills_practice: ["Practice skills before clinicals", "The day after theory ends, from 10 AM, if clinicals haven't started", ["clinical_date"]],
  missed_theory_hybrid: ["Missed theory class, Hybrid", "Class is 9 AM to 1 PM or 5 PM to 9 PM. At 6 PM, only if they're still marked absent. Marked after 8 PM: the next morning. 2 absences allowed", ["class_day", "absence_note"]],
  missed_theory_in_person: ["Missed theory class, In-Person", "Class is 7:30 AM to 8 PM. Soon after they're marked absent. Marked after 8 PM: the next morning. 1 absence allowed", ["class_day", "absence_note"]],
  docs_missing: ["Documents missing", "3 days before the deadline, then weekly until class ends, from 11 AM", ["missing_items", "docs_due"]],
  clinical_start: ["Day before the first clinical", "The day before, from 5 PM. In-Person students see \"your assigned clinical site\". Skipped while a Hybrid student has no site", ["clinical_date", "clinical_site", "clinical_address"]],
  missed_clinical_hybrid: ["Missed clinical day, Hybrid", "Soon after they're marked absent. Marked after 8 PM: the next morning. 2 absences allowed", ["class_day", "absence_note"]],
  missed_clinical_in_person: ["Missed clinical day, In-Person", "Soon after they're marked absent. Marked after 8 PM: the next morning. 1 absence allowed", ["class_day", "absence_note"]] };
const SAMPLE = { first_name: "Maria", portal_link: "https://portal.calacenursingacademy.com/student/", payment: "first installment", amount: "$299.00", balance: "$598.00", due_date: "January 18", start_date: "January 11", class_day: "today",
  missing_items: "Live Scan, TB test", docs_due: "due January 17", event: "Clinical orientation", event_when: "tomorrow, January 30, at 10 AM", event_place: "Place: CAL ACE Nursing Academy, 100 Main St, San Jose.", exam_details: "written test February 10 at 9 AM, skills test February 13 at 10 AM", exam_part: "skills test", bls_when: "January 8 at 10 AM", bls_place: "Place: 1535 Landess Avenue, Unit 103, Milpitas. Please go inside the supermarket.", cert_expires: "March 1, 2029", modules: "Module 4", quizzes: "Module 4 quiz", quiz_link: "https://portal.calacenursingacademy.com/student/#lms", exam_date: "January 29", clinical_date: "February 1", clinical_site: "Canyon Springs Post Acute", clinical_address: "180 N Jackson Ave, San Jose, CA 95116" };
const STATUS = { ready: ["Approved", "ok"], sending: ["Sending", "ok"], sent: ["Sent", "ok"], failed: ["Didn't send", "bad"], unsure: ["Check it", "bad"], skipped: ["Not needed", ""], removed: ["Removed", ""], expired: ["Too late", ""] };
const title = k => (INFO[k] || [k])[0], fields = k => ["first_name", "portal_link", ...((INFO[k] || [])[2] || [])];
const NOTES = { missed_theory_hybrid: "This is absence 1 of 2 allowed for theory. Your first make-up is free.", missed_clinical_hybrid: "This is absence 1 of 2 allowed for clinicals. Your first make-up is free.",
  missed_theory_in_person: "This is the only theory absence allowed. Your make-up is free.", missed_clinical_in_person: "This is the only clinical absence allowed. Your make-up is free." };
const CALL = "Call the student: ";
const fill = t => String(t || "").replace(/\{(\w+)\}/g, (m, k) => (k === "absence_note" ? NOTES[V.edit] : SAMPLE[k]) ?? m);
const today = () => new Intl.DateTimeFormat("en-CA", { timeZone: "America/Los_Angeles", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
const dayName = d => { const n = Math.round((Date.parse(d + "T12:00:00Z") - Date.parse(today() + "T12:00:00Z")) / 864e5); return n === 0 ? "Today" : n === 1 ? "Tomorrow" : new Date(d + "T12:00:00Z").toLocaleDateString("en-US", { timeZone: "UTC", month: "short", day: "numeric" }); };
const when = t => new Date(t).toLocaleString("en-US", { timeZone: "America/Los_Angeles", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
const nameOf = id => { const s = (C.S.students || []).find(x => x.id === id); return s ? `${s.last_name}, ${s.first_name}` : "Student"; };
// A text of up to 160 characters is one part; longer ones are cut into parts of 153. Quo charges per part.
const parts = t => t.length <= 160 ? 1 : Math.ceil(t.length / 153);

async function call(route, body) {
  const { data } = await C.sb.auth.getSession();
  const r = await fetch(C.url + route, { method: "POST", headers: { "Content-Type": "application/json", Authorization: "Bearer " + (data.session && data.session.access_token), apikey: C.key }, body: JSON.stringify(body || {}) });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.error || "Something went wrong. Please try again.");
  return j;
}
function badge() { const b = $("texts-ct"); if (b) { const n = V.cfg && V.cfg.enabled ? V.open.filter(x => x.status === "waiting").length : 0; b.textContent = n || ""; b.title = n ? `${n} waiting for approval` : ""; } }
async function load() {
  const my = ++seq, sb = C.sb;
  const [c, r, o, d] = await Promise.all([sb.from("text_config").select("*").eq("id", 1).maybeSingle(), sb.from("text_rules").select("*").order("sort"),
    sb.from("text_queue").select("*").in("status", ["waiting", "ready", "sending"]).order("send_on").order("id").limit(1000),
    sb.from("text_queue").select("*").in("status", ["sent", "failed", "unsure", "skipped", "removed", "expired"]).order("id", { ascending: false }).limit(60)]);
  if (my !== seq) return;
  const e = c.error || r.error || o.error || d.error;
  V.missing = !!e && /does not exist|schema cache|PGRST205/i.test((e.message || "") + (e.code || "")); V.err = e && !V.missing ? C.errText(e) : "";
  if (!e) { V.cfg = c.data; V.rules = r.data || []; V.open = o.data || []; V.recent = d.data || []; }
  V.loaded = true; badge(); if (here()) render();
}
// Buttons wait for the server, then the lists are read again.
async function act(key, f, done) {
  if (V.busy) return; V.busy = key; render();
  try { const r = await f(); V.busy = ""; if (done) C.toast(typeof done === "function" ? done(r) : done); V.prev = null; await load(); return r; }
  catch (e) { V.busy = ""; C.toast(e.message); render(); }
}
const sw = (id, on, label, dis) => `<button type="button" class="switch" role="switch" aria-checked="${!!on}" aria-label="${esc(label)}" ${id}${dis || V.busy ? " disabled" : ""}><span></span>${on ? "On" : "Off"}</button>`;
function editor(r) {
  const t = V.draft, full = fill(t), n = full.length;
  return `<div class="tx-edit"><label for="tx-body">Wording</label><textarea id="tx-body" rows="4" maxlength="480">${esc(t)}</textarea>
    <div class="tx-fields">${fields(r.key).map(f => `<button type="button" class="tx-chip" data-txf="${f}">{${f}}</button>`).join("")}</div>
    <p class="tx-sample"><b>How it looks</b><span id="tx-look">${esc(full)}</span></p><p class="small-note" id="tx-len">${lenText(n)}</p>
    <div class="tx-acts"><button type="button" class="primary" id="tx-save"${V.busy ? " disabled" : ""}>Save wording</button><button type="button" class="ghost" id="tx-cancel">Cancel</button>
      <span class="tx-test"><label for="tx-phone">Your phone</label><input id="tx-phone" type="tel" autocomplete="off" placeholder="(408) 555-0100" value="${esc(V.phone)}"><button type="button" class="ghost" id="tx-test"${V.busy ? " disabled" : ""}>Send me a test</button></span></div>
    <p class="small-note">The test uses the saved wording and a made-up student. It's a real text from the school's number.</p></div>`;
}
const lenText = n => `About ${n} characters, ${parts(n > 0 ? "x".repeat(n) : "")} ${parts("x".repeat(n)) === 1 ? "part" : "parts"} (about ${parts("x".repeat(n))}¢ a student). A student's first automatic text also ends with "Reply STOP to opt out."`;
function render() {
  const w = $("wrap"); if (!w || !here()) return;
  if (!V.loaded) { w.innerHTML = `<div class="ov tplp tx"><p class="small-note">Loading…</p></div>`; return; }
  if (V.missing || V.err || !V.cfg) { w.innerHTML = `<div class="empty"><h3>${V.missing ? "Text Automations isn't set up yet" : "Text Automations didn't load"}</h3><p>${V.missing ? "The database part still has to be added." : esc(V.err || "Please try again.")}</p><button type="button" class="ghost" id="tx-again">Try again</button></div>`; $("tx-again").onclick = load; return; }
  const c = V.cfg, wait = V.open.filter(x => x.status === "waiting"), go = V.open.filter(x => x.status !== "waiting"), picked = wait.filter(x => !V.off.has(x.id)), on = V.rules.filter(r => r.is_on).length;
  const keep = document.activeElement && document.activeElement.id === "tx-body" ? [document.activeElement.selectionStart, document.activeElement.selectionEnd] : null;
  w.innerHTML = `<div class="ov tplp tx">
    <div class="tpl-note${c.enabled ? " ok" : ""}">${c.enabled ? `<b>Automatic texts are on.</b> ${on} of ${V.rules.length} texts switched on.` : `<b>Automatic texts are off.</b> No texts go out from this page.`} Texts go out between 8 AM and 8 PM, at most two a day per student, and each one only once. Students who withdrew, who replied STOP, or who left the texting box empty when they signed up, aren't texted. Before a first payment, only "Registration received" goes out.</div>
    ${c.problem ? `<div class="tpl-note tx-bad" role="alert"><b>Sending stopped.</b> ${esc(c.problem)}</div>` : ""}
    <div class="tpl-list">
      <div class="tpl-row"><div class="tpl-main"><b>Automatic texts</b><span class="small-note">The main switch. When you switch it on, it starts from that day. No catch-up texts.</span></div><div class="tpl-side">${sw('id="tx-on"', c.enabled, "Automatic texts")}</div></div>
      <div class="tpl-row"><div class="tpl-main"><b>Approve before sending</b><span class="small-note">${c.approve ? "Texts wait below until an admin approves them. If nobody does in time, they aren't sent." : "Texts go out on their own."}</span></div><div class="tpl-side">${sw('id="tx-ap"', c.approve, "Approve before sending")}</div></div></div>
    ${calls()}${unready()}${stopped()}
    ${c.enabled || wait.length ? `<section class="ov-sec"><div class="ov-head"><h2>Waiting for approval <span class="badge">${wait.length}</span></h2>${wait.length ? `<div class="tx-acts"><button type="button" class="primary" id="tx-go"${picked.length && !V.busy && c.enabled ? "" : " disabled"}>${V.busy === "go" ? "Working…" : `Approve ${picked.length}`}</button><button type="button" class="ghost" id="tx-rm"${picked.length && !V.busy ? "" : " disabled"}>Don't send ${picked.length}</button></div>` : ""}</div>
      ${wait.length ? `<label class="tx-all"><input type="checkbox" id="tx-all"${picked.length === wait.length ? " checked" : ""}> Select all</label><ul class="tx-list">${wait.map(x => `<li><label><input type="checkbox" data-txp="${x.id}"${V.off.has(x.id) ? "" : " checked"}><span class="tx-who"><b>${esc(nameOf(x.student_id))}</b><small>${esc(title(x.rule))} · ${dayName(x.send_on)}</small></span><span class="tx-body">${esc(x.body)}</span></label></li>`).join("")}</ul>` : `<p class="small-note">Nothing is waiting. New texts show here on their day and the day before.</p>`}
      ${go.length ? `<h3 class="tx-h3">Approved, waiting for their time</h3><ul class="tx-list">${go.map(x => `<li><span class="tx-who"><b>${esc(nameOf(x.student_id))}</b><small>${esc(title(x.rule))} · ${dayName(x.send_on)}</small></span><span class="tx-body">${esc(x.body)}</span>${x.status === "ready" ? `<button type="button" class="linkish-ink" data-txrm="${x.id}">Don't send</button>` : ""}</li>`).join("")}</ul>` : ""}</section>` : ""}
    <section class="ov-sec"><div class="ov-head"><h2>Texts</h2><button type="button" class="ghost" id="tx-prev"${V.busy ? " disabled" : ""}>${V.busy === "prev" ? "Checking…" : "Who would get these?"}</button></div>
      ${V.prev ? preview() : ""}
      <div class="tpl-list">${V.rules.map(r => `<div class="tpl-row tx-rule${V.edit === r.key ? " open" : ""}"><div class="tpl-main"><b>${esc(title(r.key))}</b><span class="small-note">${esc((INFO[r.key] || [])[1] || "")}</span>${V.edit === r.key ? "" : `<span class="tx-body">${esc(r.body)}</span>`}</div>
        <div class="tpl-side">${sw(`data-txon="${r.key}"`, r.is_on, title(r.key))}<button type="button" class="ghost" data-txe="${r.key}" aria-expanded="${V.edit === r.key}">${V.edit === r.key ? "Close" : "Edit"}</button></div>${V.edit === r.key ? editor(r) : ""}</div>`).join("")}</div></section>
    <section class="ov-sec"><h2>Recent</h2>${V.recent.length ? `<ul class="tx-list">${V.recent.map(x => { const s = String(x.info).startsWith(CALL) ? ["Call them", "bad"] : STATUS[x.status] || [x.status, ""]; return `<li><span class="tx-who"><b>${esc(nameOf(x.student_id))}</b><small>${esc(title(x.rule))} · ${x.sent_at ? esc(when(x.sent_at)) : dayName(x.send_on)}</small></span><span class="tx-body">${esc(x.body)}${x.info ? `<small>${esc(x.info)}</small>` : ""}</span><span class="tx-st ${s[1]}">${s[0]}</span></li>`; }).join("")}</ul>` : `<p class="small-note">No automatic texts yet.</p>`}</section></div>`;
  wire(w, wait, picked, keep);
}
// Orientation and graduation entries on the Schedule page that can't send texts yet (the same words as eventType in texts/exam.ts).
function unready() {
  const on = new Set(V.rules.filter(r => r.is_on).map(r => r.key)), keys = { orient: ["orientation_day", "orientation_after"], clin: ["clin_event", "clin_event_after"], grad: ["grad_soon", "grad_reminder", "grad_done"] };
  const l = (C.S.events || []).filter(e => e.day >= today() && ["orientation", "event"].includes(e.kind) && (!e.cohort_id || !e.start_time)).filter(e => { const t = /graduat/i.test(e.title) ? "grad" : /clinical orientation|pinning/i.test(e.title) ? "clin" : e.kind === "orientation" ? "orient" : ""; return t && keys[t].some(k => on.has(k)); }).sort((a, b) => a.day < b.day ? -1 : 1);
  return l.length ? `<section class="ov-sec"><h2>Finish these on the Schedule page <span class="badge">${l.length}</span></h2><p class="small-note">Reminders for these only go out once the missing part is added.</p><ul class="tx-list">${l.map(e => `<li><span class="tx-who"><b>${esc(e.title)}</b><small>${esc(dayName(e.day))}</small></span><span class="tx-body">Missing: ${[!e.cohort_id && "the class (Start date)", !e.start_time && "the start time"].filter(Boolean).join(" and ")}</span></li>`).join("")}</ul></section>` : "";
}
// Students over the absence limit, or with a quiz they didn't pass in two tries, get no automatic text. They stay on this list for three days.
function calls() {
  const from = new Date(Date.parse(today() + "T12:00:00Z") - 3 * 864e5).toISOString().slice(0, 10), l = V.recent.filter(x => x.status === "skipped" && String(x.info).startsWith(CALL) && x.send_on >= from);
  return l.length ? `<section class="ov-sec"><h2>Call these students <span class="badge">${l.length}</span></h2><p class="small-note">They're over the absence limit, or didn't pass a quiz in 2 tries, so no automatic text goes to them about it.</p><ul class="tx-list">${l.map(x => `<li><span class="tx-who"><b>${esc(nameOf(x.student_id))}</b><small>${esc(title(x.rule))} · ${esc(dayName(/^\d{4}-/.test(x.event) ? x.event : x.send_on))}</small></span><span class="tx-body">${esc(x.info.slice(CALL.length))}</span></li>`).join("")}</ul></section>` : "";
}
// Students who replied STOP by text. Only their own START brings the texts back.
function stopped() {
  const l = (C.S.students || []).filter(s => s.text_stopped_at).sort((a, b) => a.text_stopped_at < b.text_stopped_at ? 1 : -1);
  return l.length ? `<section class="ov-sec"><h2>Replied STOP <span class="badge">${l.length}</span></h2><p class="small-note">They get no automatic texts. Emails still go out. To get texts again, they text START to the school's number.</p><ul class="tx-list">${l.map(s => `<li><span class="tx-who"><b>${esc(nameOf(s.id))}</b><small>${esc(when(s.text_stopped_at))}</small></span></li>`).join("")}</ul></section>` : "";
}
function preview() {
  const p = V.prev, by = V.rules.map(r => [r, p.items.filter(i => i.rule === r.key)]).filter(x => x[1].length);
  return `<div class="tx-prev"><div class="ov-head"><b>Today and tomorrow, if every text were on</b><button type="button" class="linkish-ink" id="tx-pclose">Close</button></div>${p.sms_billing ? `<p class="small-note">Billing &amp; Payments already sends payment texts, so this page won't send its own.</p>` : ""}
    ${by.length ? by.map(([r, l]) => `<details><summary>${esc(title(r.key))} <span class="badge">${l.length}</span></summary><ul class="tx-list">${l.map(i => `<li><span class="tx-who"><b>${esc(i.name || nameOf(i.student_id))}</b><small>${dayName(i.send_on)}</small></span><span class="tx-body">${esc(i.hold ? "No text. " + i.hold : i.body)}</span></li>`).join("")}</ul></details>`).join("") : `<p class="small-note">Nobody would get a text today or tomorrow.</p>`}</div>`;
}
function wire(w, wait, picked, keep) {
  const c = V.cfg, ids = l => l.map(x => x.id), click = (id, f) => { if ($(id)) $(id).onclick = f; };
  click("tx-on", async () => {
    const waiting = c.approve ? "Each text still waits for an admin to approve it." : "Texts go out on their own, without approval.";
    if (!(await C.askConfirm(c.enabled ? { title: "Switch automatic texts off?", text: "No more automatic texts go out until you switch this on again.", ok: "Switch off" } : { title: "Switch automatic texts on?", text: `Students get real texts from the school's number, for the texts that are switched on. ${waiting}`, ok: "Switch on" }))) return;
    act("on", () => call("config", { enabled: !c.enabled }), c.enabled ? "Automatic texts are off." : "Automatic texts are on. The first ones show within 15 minutes.");
  });
  click("tx-ap", async () => {
    if (c.approve && !(await C.askConfirm({ title: "Send without approval?", text: "New texts will go out on their own at their time. Texts already waiting still need approval.", ok: "Send without approval" }))) return;
    act("ap", () => call("config", { approve: !c.approve }), c.approve ? "New texts go out on their own." : "Texts wait for approval.");
  });
  click("tx-go", async () => {
    if (!(await C.askConfirm({ title: `Approve ${picked.length} ${picked.length === 1 ? "text" : "texts"}?`, text: "Those that are due go out now. The rest go out at their time.", ok: "Approve" }))) return;
    act("go", () => call("approve", { ids: ids(picked) }), r => r.problem ? `Approved, but sending stopped: ${r.problem}` : `${r.approved} approved, ${r.sent} sent now.`);
  });
  click("tx-rm", async () => { if (await C.askConfirm({ title: `Don't send ${picked.length} ${picked.length === 1 ? "text" : "texts"}?`, text: "These students won't get this text.", ok: "Don't send" })) act("rm", () => call("remove", { ids: ids(picked) }), "Removed."); });
  w.querySelectorAll("[data-txrm]").forEach(b => b.onclick = () => act("rm", () => call("remove", { ids: [+b.dataset.txrm] }), "Removed."));
  if ($("tx-all")) { $("tx-all").indeterminate = !!picked.length && picked.length < wait.length; $("tx-all").onchange = e => { V.off = new Set(e.target.checked ? [] : ids(wait)); render(); $("tx-all").focus(); }; }
  w.querySelectorAll("[data-txp]").forEach(b => b.onchange = () => { const id = +b.dataset.txp; b.checked ? V.off.delete(id) : V.off.add(id); render(); const n = document.querySelector(`[data-txp="${id}"]`); if (n) n.focus({ preventScroll: true }); });
  w.querySelectorAll("[data-txon]").forEach(b => b.onclick = () => { const r = V.rules.find(x => x.key === b.dataset.txon); act("r", () => call("rule", { key: r.key, is_on: !r.is_on }), `${title(r.key)}: ${r.is_on ? "off" : "on"}.${!r.is_on && !c.enabled ? " Nothing goes out until the main switch is on." : ""}`); });
  w.querySelectorAll("[data-txe]").forEach(b => b.onclick = () => { const k = b.dataset.txe; V.edit = V.edit === k ? "" : k; V.draft = V.edit ? V.rules.find(r => r.key === k).body : ""; render(); if (V.edit) $("tx-body").focus(); });
  click("tx-cancel", () => { V.edit = ""; render(); });
  const ta = $("tx-body"), look = () => { V.draft = ta.value; const t = fill(ta.value); $("tx-look").textContent = t; $("tx-len").textContent = lenText(t.length); };
  if (ta) { ta.oninput = look; if (keep) { ta.focus({ preventScroll: true }); ta.setSelectionRange(keep[0], keep[1]); } $("tx-phone").oninput = e => { V.phone = e.target.value; }; }
  w.querySelectorAll("[data-txf]").forEach(b => b.onclick = () => { ta.setRangeText(`{${b.dataset.txf}}`, ta.selectionStart, ta.selectionEnd, "end"); look(); ta.focus(); });
  click("tx-save", () => { const k = V.edit; act("save", async () => { const r = await call("rule", { key: k, body: V.draft }); V.edit = ""; return r; }, "Wording saved."); });
  click("tx-test", () => { const k = V.edit; act("test", () => call("test", { key: k, phone: V.phone }), "Test sent. It should arrive in a minute."); });
  click("tx-pclose", () => { V.prev = null; render(); });
  click("tx-prev", async () => { V.busy = "prev"; render(); try { V.prev = await call("preview"); } catch (e) { C.toast(e.message); } V.busy = ""; render(); });
}
window.CalaceTexts = {
  init(ctx) { C = ctx; },
  start() { if (C.isAdmin()) load(); },      // the number in the menu
  badge() { badge(); },
  open() { render(); load(); }
};
})();
