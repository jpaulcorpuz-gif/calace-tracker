/* Google Classroom, view only (Student Management > Learning Management System > Google Classroom). An admin connects the office
   account once; staff then see its classes here without a Google sign-in. All data comes from the "gclassroom" Edge Function.
   CDPH reviewers get the same page for the classes an admin marked for them (Hybrid or In-Person), without the Stream.
   The page is laid out like Google Classroom itself. Its look is in gclassroom.css (gcc-…), apart from the Library and Classrooms. */
(() => {
"use strict";
let C = null, seq = 0;
const V = { st: null, list: null, more: false, course: null, data: null, tab: "stream", arch: false, err: "", lay: null, marks: null, gr: null };   // gr: { data, err, code } of the open class, read when the Grades tab opens
const $ = id => document.getElementById(id), esc = v => C.esc(v), here = () => C.S.page === "gclassroom";
const TABS = [["stream", "Stream"], ["work", "Classwork"], ["people", "People"], ["grades", "Grades"]];   // Classwork holds the materials too, by topic
const tabs = () => C.isReviewer() ? TABS.slice(1) : TABS, needsGrades = () => V.tab === "grades" || V.tab === "people";
// Material Symbols (Google, Apache 2.0).
const ICONS = {
  menu: "M120-240v-60h720v60H120Zm0-210v-60h720v60H120Zm0-210v-60h720v60H120Z",
  back: "m274-450 248 248-42 42-320-320 320-320 42 42-248 248h526v60H274Z",
  next: "M530-481 332-679l43-43 241 241-241 241-43-43 198-198Z",
  refresh: "M480-160q-133 0-226.5-93.5T160-480q0-133 93.5-226.5T480-800q85 0 149 34.5T740-671v-129h60v254H546v-60h168q-38-60-97-97t-137-37q-109 0-184.5 75.5T220-480q0 109 75.5 184.5T480-220q83 0 152-47.5T728-393h62q-29 105-115 169t-195 64Z",
  open: "M180-120q-24 0-42-18t-18-42v-600q0-24 18-42t42-18h279v60H180v600h600v-279h60v279q0 24-18 42t-42 18H180Zm202-219-42-43 398-398H519v-60h321v321h-60v-218L382-339Z",
  gear: "m388-80-20-126q-19-7-40-19t-37-25l-118 54-93-164 108-79q-2-9-2.5-20.5T185-480q0-9 .5-20.5T188-521L80-600l93-164 118 54q16-13 37-25t40-18l20-127h184l20 126q19 7 40.5 18.5T669-710l118-54 93 164-108 77q2 10 2.5 21.5t.5 21.5q0 10-.5 21t-2.5 21l108 78-93 164-118-54q-16 13-36.5 25.5T592-206L572-80H388Zm48-60h88l14-112q33-8 62.5-25t53.5-41l106 46 40-72-94-69q4-17 6.5-33.5T715-480q0-17-2-33.5t-7-33.5l94-69-40-72-106 46q-23-26-52-43.5T538-708l-14-112h-88l-14 112q-34 7-63.5 24T306-642l-106-46-40 72 94 69q-4 17-6.5 33.5T245-480q0 17 2.5 33.5T254-413l-94 69 40 72 106-46q24 24 53.5 41t62.5 25l14 112Zm44-210q54 0 92-38t38-92q0-54-38-92t-92-38q-54 0-92 38t-38 92q0 54 38 92t92 38Zm0-130Z",
  help: "M511-258q11-11 11-27t-11-27q-11-11-27-11t-27 11q-11 11-11 27t11 27q11 11 27 11t27-11Zm-62-135h59q0-26 6.5-47.5T555-490q31-26 44-51t13-55q0-53-34.5-85T486-713q-49 0-86.5 24.5T345-621l53 20q11-28 33-43.5t52-15.5q34 0 55 18.5t21 47.5q0 22-13 41.5T508-512q-30 26-44.5 51.5T449-393Zm31 313q-82 0-155-31.5t-127.5-86Q143-252 111.5-325T80-480q0-83 31.5-156t86-127Q252-817 325-848.5T480-880q83 0 156 31.5T763-763q54 54 85.5 127T880-480q0 82-31.5 155T763-197.5q-54 54.5-127 86T480-80Zm0-60q142 0 241-99.5T820-480q0-142-99-241t-241-99q-141 0-240.5 99T140-480q0 141 99.5 240.5T480-140Zm0-340Z",
  home: "M220-180h150v-250h220v250h150v-390L480-765 220-570v390Zm-60 60v-480l320-240 320 240v480H530v-250H430v250H160Zm320-353Z",
  archive: "m480-270 156-156-40-40-86 86v-201h-60v201l-86-86-40 40 156 156ZM180-674v494h600v-494H180Zm0 554q-24.75 0-42.37-17.63Q120-155.25 120-180v-529q0-9.88 3-19.06 3-9.18 9-16.94l52-71q8-11 20.94-17.5Q217.88-840 232-840h495q14.12 0 27.06 6.5T775-816l53 71q6 7.76 9 16.94 3 9.18 3 19.06v529q0 24.75-17.62 42.37Q804.75-120 780-120H180Zm17-614h565l-36.41-46H233l-36 46Zm283 307Z",
  more: "M479.86-160Q460-160 446-174.14t-14-34Q432-228 446.14-242t34-14Q500-256 514-241.86t14 34Q528-188 513.86-174t-34 14Zm0-272Q460-432 446-446.14t-14-34Q432-500 446.14-514t34-14Q500-528 514-513.86t14 34Q528-460 513.86-446t-34 14Zm0-272Q460-704 446-718.14t-14-34Q432-772 446.14-786t34-14Q500-800 514-785.86t14 34Q528-732 513.86-718t-34 14Z",
  pin: "m634-448 86 77v60H510v241l-30 30-30-30v-241H240v-60l80-77v-332h-50v-60h414v60h-50v332Zm-313 77h312l-59-55v-354H380v354l-59 55Zm156 0Z",
  pinned: "m634-448 86 77v60H510v241l-30 30-30-30v-241H240v-60l80-77v-333h-50v-60h414v60h-50v333Z",
  grades: "m123-240-43-43 292-291 167 167 241-241H653v-60h227v227h-59v-123L538-321 371-488 123-240Z",
  folder: "M140-160q-24 0-42-18.5T80-220v-520q0-23 18-41.5t42-18.5h281l60 60h339q23 0 41.5 18.5T880-680v460q0 23-18.5 41.5T820-160H140Zm0-60h680v-460H456l-60-60H140v520Zm0 0v-520 520Z",
  down: "M480-344 240-584l43-43 197 197 197-197 43 43-240 240Z",
  work: "M180-120q-24.75 0-42.37-17.63Q120-155.25 120-180v-600q0-24.75 17.63-42.38Q155.25-840 180-840h205q5-35 32-57.5t63-22.5q36 0 63 22.5t32 57.5h205q24.75 0 42.38 17.62Q840-804.75 840-780v600q0 24.75-17.62 42.37Q804.75-120 780-120H180Zm0-60h600v-600H180v600Zm100-100h273v-60H280v60Zm0-170h400v-60H280v60Zm0-170h400v-60H280v60Zm224.5-187.5Q515-818 515-832t-10.5-24.5Q494-867 480-867t-24.5 10.5Q445-846 445-832t10.5 24.5Q466-797 480-797t24.5-10.5ZM180-180v-600 600Z",
  question: "M486.03-285Q502-285 513-296.03q11-11.03 11-27T512.97-350q-11.03-11-27-11T459-349.97q-11 11.03-11 27T459.03-296q11.03 11 27 11ZM453-433h57q0-15 2-26.5t7-22.5q5-11 14-22t22.14-24.14Q588-561 601-586.5t13-53.5q0-53-34-84t-91.52-31q-51.87 0-88.17 24.5Q364-706 347-663l53 22q14-28 36.2-42.5Q458.4-698 488-698q32 0 50.5 16t18.5 44.1q0 19.9-11 38.4t-37 43.99q-17 15.51-27.5 28.37Q471-514.29 464-500q-5.92 14.37-8.46 30.19Q453-454 453-433Zm27 393L360-160H180q-24 0-42-18.5T120-220v-600q0-24 18-42t42-18h600q23 0 41.5 18t18.5 42v600q0 23-18.5 41.5T780-160H600L480-40ZM180-220h204l96 96 96-96h204v-600H180v600Zm300-297Z",
  material: "M220-80q-24 0-42-18t-18-42v-680q0-24 18-42t42-18h520q24 0 42 18t18 42v680q0 24-18 42t-42 18H220Zm0-60h520v-680h-60v266l-97-56-97 56v-266H220v680Zm0 0v-680 680Zm266-414 97-56 97 56-97-56-97 56Z",
  post: "M730-450v-60h150v60H730Zm50 290-121-90 36-48 121 90-36 48Zm-82-503-36-48 118-89 36 48-118 89ZM210-200v-160h-70q-24.75 0-42.37-17.63Q80-395.25 80-420v-120q0-24.75 17.63-42.38Q115.25-600 140-600h180l200-120v480L320-360h-50v160h-60Zm250-146v-268l-124 74H140v120h196l124 74Zm100 0v-268q27 24 43.5 58.5T620-480q0 41-16.5 75.5T560-346ZM300-480Z",
  link: "M450-280H280q-83 0-141.5-58.5T80-480q0-83 58.5-141.5T280-680h170v60H280q-58.33 0-99.17 40.76-40.83 40.77-40.83 99Q140-422 180.83-381q40.84 41 99.17 41h170v60ZM325-450v-60h310v60H325Zm185 170v-60h170q58.33 0 99.17-40.76 40.83-40.77 40.83-99Q820-538 779.17-579q-40.84-41-99.17-41H510v-60h170q83 0 141.5 58.5T880-480q0 83-58.5 141.5T680-280H510Z",
  file: "M319-250h322v-60H319v60Zm0-170h322v-60H319v60ZM220-80q-24 0-42-18t-18-42v-680q0-24 18-42t42-18h361l219 219v521q0 24-18 42t-42 18H220Zm331-554v-186H220v680h520v-494H551ZM220-820v186-186 680-680Z",
  video: "m392-313 260-169-260-169v338ZM140-160q-24 0-42-18t-18-42v-520q0-24 18-42t42-18h680q24 0 42 18t18 42v520q0 24-18 42t-42 18H140Zm0-60h680v-520H140v520Zm0 0v-520 520Z",
  quiz: "M572-352q12-12 12-29t-12-29q-12-12-29-12t-29 12q-12 12-12 29t12 29q12 12 29 12t29-12Zm-54-114h47q2-29 8.5-43t32.5-39q27-26 37.5-45.4Q654-612.79 654-639q0-45.88-31.5-74.94Q591-743 540-743q-38 0-68 20.5T428-665l45 19q11-25 27.5-38t39.5-13q29.78 0 48.39 17T607-637q0 20-9 35t-32 32q-32 29-40 46.5t-8 57.5ZM260-200q-24 0-42-18t-18-42v-560q0-24 18-42t42-18h560q24 0 42 18t18 42v560q0 24-18 42t-42 18H260Zm0-60h560v-560H260v560ZM140-80q-24 0-42-18t-18-42v-620h60v620h620v60H140Zm120-740v560-560Z" };
const icon = (n, cls) => `<svg class="gcc-i${cls ? " " + cls : ""}" aria-hidden="true" viewBox="0 -960 960 960"><path d="${ICONS[n]}"/></svg>`;
const ART = `<svg class="gcc-art" aria-hidden="true" viewBox="0 0 1000 240" preserveAspectRatio="xMaxYMid slice"><g fill="#fff"><circle cx="905" cy="40" r="150" opacity=".1"/><circle cx="780" cy="215" r="95" opacity=".1"/><rect x="850" y="120" width="190" height="34" rx="17" opacity=".16" transform="rotate(-28 850 120)"/><circle cx="700" cy="50" r="22" opacity=".16"/></g></svg>`;
// Google doesn't send a class's color, so each class keeps one picked from its id.
const COLORS = ["#1967d2", "#137333", "#8430ce", "#b80672", "#00796b", "#a65200", "#3f51b5", "#5f6368"];
const color = id => COLORS[[...String(id)].reduce((n, c) => (n * 31 + c.charCodeAt(0)) >>> 0, 7) % COLORS.length];
const letter = s => (String(s).match(/[\p{L}\p{N}]/u) || ["•"])[0].toUpperCase();
const avatar = (s, id) => `<span class="gcc-av" style="--c:${color(id)}" aria-hidden="true">${esc(letter(s))}</span>`;
const sub = c => [c.section, c.room].filter(Boolean).join(" · ");
const empty = (title, more = "") => `<div class="gcc-empty"><b>${title}</b>${more}</div>`;
const day = (s, time) => { const d = new Date(s); return !s || isNaN(d) ? "" : d.toLocaleString("en-US", { timeZone: "America/Los_Angeles", month: "short", day: "numeric", year: "numeric", ...(time ? { hour: "numeric", minute: "2-digit" } : {}) }); };
const ext = (url, label, cls) => url ? `<a class="${cls}" href="${esc(url)}" target="_blank" rel="noopener">${label}</a>` : "";
// Files in Google Drive open through strmera (the office account reads them), so nobody has to sign in to Google. Needs V.st.files.
const DRIVE_URL = /https?:\/\/(?:drive|docs)\.google\.com\/(?!(?:[^\s"<>]*\/)?forms\/)[^\s"<>]*?(?:\/d\/|\/folders\/|[?&](?:amp;)?id=)([\w-]{10,})/;
const driveId = (u, key) => key && V.st && V.st.files && u ? (DRIVE_URL.exec(u) || [])[1] : "";
const fileBtn = (id, key, u, label, cls) => `<button type="button" class="${cls}" data-gcf="${esc(id)}" data-gcfi="${esc(key)}"${/\/folders\//.test(u) ? ' data-gcfd aria-expanded="false"' : ""}>${label}</button>`;
// Plain text from Google: escaped first, then web addresses become links.
const text = (t, key) => esc(t).replace(/https?:\/\/(?:(?!&quot;|&#39;|&lt;|&gt;)[^\s<])+/g, u => { const m = u.match(/^(.*?)([.,;:!?)]*)$/), id = driveId(m[1], key); return id ? fileBtn(id, key, m[1], m[1], "gcc-inl") + m[2] : `<a href="${m[1]}" target="_blank" rel="noopener">${m[1]}</a>${m[2]}`; });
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
  if (C.isReviewer()) { const { data, error } = await C.sb.rpc("reviewer_gclassroom_layout"); if (error) throw error; return data; }   // the staff arrangement, to look at only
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
  const clear = () => w.querySelectorAll(".gcc-before,.gcc-after").forEach(x => x.classList.remove("gcc-before", "gcc-after"));
  w.querySelectorAll("[data-gcrc]").forEach(el => {
    const after = e => { const b = el.getBoundingClientRect(); return e.clientX > b.left + b.width / 2; };
    el.ondragstart = e => { id = el.dataset.gcrc; e.dataTransfer.effectAllowed = "move"; e.dataTransfer.setData("text/plain", el.querySelector("h3").textContent); el.classList.add("gcc-drag"); };
    el.ondragend = () => { id = null; clear(); el.classList.remove("gcc-drag"); };
    el.ondragover = e => { if (!id) return; e.preventDefault(); e.dataTransfer.dropEffect = "move"; clear(); if (id !== el.dataset.gcrc) el.classList.add(after(e) ? "gcc-after" : "gcc-before"); };
    el.ondrop = e => { if (!id) return; e.preventDefault(); const me = id, at = el.dataset.gcrc, side = after(e), pin = V.lay.pinned.includes(at), was = V.lay.pinned.includes(me); id = null; clear();
      if (me !== at) move(me, { pin, at, after: side }, pin === was ? "Class moved." : pin ? "Class pinned for all staff." : "Class unpinned."); };
  });
}
async function load(what) {   // what: "all" or "course"
  const n = ++seq; V.err = ""; V.gr = null;
  if (what === "all") { V.st = V.list = null; V.course = V.data = null; } else V.data = null;
  render();
  try {
    if (what === "all") { const st = await call("status"); if (n !== seq) return; V.st = st; if (st.connected) { render(); const [r, lay, marks] = await Promise.all([call("courses"), readLayout().catch(() => null), readMarks().catch(() => null)]); if (n !== seq) return; V.lay = lay; V.marks = marks; V.list = r.courses; V.more = r.more; } }
    else { const d = await call("course?id=" + encodeURIComponent(V.course)); if (n !== seq) return; V.data = d; }
  } catch (e) { if (n !== seq) return; V.err = e.message; }
  render();
  if (what === "course" && V.data && needsGrades()) loadGrades();
}
async function loadGrades() {
  if (V.gr) return;
  const mine = V.gr = {}; render();
  try { mine.data = await call("grades?id=" + encodeURIComponent(V.course)); } catch (e) { mine.err = e.message; mine.code = e.code; }
  if (V.gr === mine) render();
}
// Students down the side, classwork across. Average: of the graded work only, each piece counted the same.
const pts = n => String(Math.round(n * 100) / 100);
const nameOf = s => s.last ? `${s.last}, ${s.first}` : s.first || s.full || "No name";
const byName = l => [...l].sort((a, b) => nameOf(a).localeCompare(nameOf(b), "en", { sensitivity: "base" }));
// What People and Grades show until the names and grades are here; "" when they are.
function gradesWait() {
  const g = V.gr || {};
  if (g.err) return empty(g.code === "reconnect" ? "Names and grades need one more Google permission." : "The names and grades didn't load.", `<p>${esc(g.code !== "reconnect" ? g.err : C.isAdmin() ? `Connect once more as ${C.account} and tick every box, so this page can also read the students' names. It stays view only.` : "An admin has to connect Google Classroom one more time.")}</p>
    ${g.code !== "reconnect" ? `<button type="button" class="gcc-btn" id="gcr-gagain">Try again</button>` : C.isAdmin() ? `<button type="button" class="gcc-btn gcc-btn-main" id="gcr-connect">Connect ${esc(C.account)}</button>` : ""}`);
  return !g.data ? `<p class="gcc-note">Loading…</p>` : g.data.students.length ? "" : empty("No students have joined this class.");
}
function peopleView() {
  const wait = gradesWait(); if (wait) return wait;
  const l = byName(V.gr.data.students);
  return `<div class="gcc-people"><div class="gcc-phead"><h2>Students</h2><span>${l.length} ${l.length === 1 ? "student" : "students"}</span></div>
    <ul>${l.map(s => `<li>${avatar(s.first || s.last || s.full, s.id)}<span>${esc([s.first, s.last].filter(Boolean).join(" ") || s.full || "No name")}</span></li>`).join("")}</ul></div>`;
}
function gradesView() {
  const wait = gradesWait(); if (wait) return wait;
  const d = V.gr.data, now = Date.now();
  if (!d.work.length) return empty("No classwork in this class yet.");
  const students = byName(d.students);
  const by = new Map(); d.work.forEach(x => by.set(x.topic, [...(by.get(x.topic) || []), x]));
  const work = inOrder([...by], t => t[0]).flatMap(([, xs]) => inOrder(xs, x => x.title));
  const cell = (s, x) => {
    const c = (d.cells[s.id] || {})[x.id], t = (cls, txt, tip) => `<td class="${cls}" title="${esc(`${x.title}: ${tip}`)}">${txt}</td>`;
    if (!c) return t("na", "·", "not assigned to this student");
    const late = c.late ? "<small>Late</small>" : "";
    if (c.grade != null) return t(c.draft ? "draft" : "", `${pts(c.grade)}${c.draft ? "<small>Draft</small>" : late}`, (c.draft ? "graded, not returned to the student yet" : "graded") + (c.late ? ", handed in late" : ""));
    if (c.done) return t("done", "Turned in" + late, "turned in, no grade in Google Classroom" + (c.late ? ", late" : ""));
    return x.due && new Date(x.due) < now ? t("miss", "Missing", "past due, not turned in") : t("na", "–", "not turned in yet");
  };
  const avg = s => { const l = work.map(x => ({ c: (d.cells[s.id] || {})[x.id], x })).filter(o => o.c && o.c.grade != null && o.x.points > 0); return `<td><b>${l.length ? Math.round(l.reduce((t, o) => t + o.c.grade / o.x.points, 0) / l.length * 100) + "%" : "–"}</b><small>${l.length} of ${work.length}</small></td>`; };
  return `${d.more ? `<p class="gcc-note">This is a very big class, so some grades may be left out.${C.isReviewer() ? "" : " Open it in Google Classroom for all of them."}</p>` : ""}
    <div class="gcc-gbwrap" tabindex="0" role="region" aria-label="Grades"><table class="gcc-gb"><thead><tr><th scope="col" class="gcc-gbn">Sorted by last name</th><th scope="col"><b>Average</b></th>${work.map(x => `<th scope="col" title="${esc(x.title)}"><span>${x.due ? esc(day(x.due)) : "No due date"}</span><b>${esc(x.title)}</b><span>${x.points != null ? `out of ${pts(x.points)}` : "Ungraded"}</span></th>`).join("")}</tr></thead>
    <tbody>${students.map(s => `<tr><th scope="row" class="gcc-gbn"><span>${avatar(s.first || s.last || s.full, s.id)}<span>${esc(nameOf(s))}</span></span></th>${avg(s)}${work.map(x => cell(s, x)).join("")}</tr>`).join("")}</tbody></table></div>
    <p class="gcc-note">Average counts graded work only; the small number is how many are graded. <b>Turned in</b> means Google Classroom has no grade yet. <b>Draft</b> means the grade isn't returned to the student yet.</p>`;
}

function connectBox(again) {
  if (C.isReviewer()) return empty("Google Classroom isn't available right now.", "<p>Please let CAL ACE Nursing Academy know.</p>");
  if (!C.isAdmin()) return empty(again ? "Google Classroom needs to be connected again." : "Google Classroom isn't connected yet.", "<p>An admin can connect it on this page.</p>");
  return empty(again ? "Connect Google Classroom again" : "Connect Google Classroom", `<p>Sign in once as <b>${esc(C.account)}</b> and tick every box. Staff can then see its classes here without signing in to Google. They can't post, grade or change anything.</p>
    <button type="button" class="gcc-btn gcc-btn-main" id="gcr-connect">Connect ${esc(C.account)}</button>`);
}
const kindIcon = x => x.kind === "Question" ? "question" : x.kind ? "work" : "material";
const fileIcon = k => /^Video/.test(k) ? "video" : /^(Form|Quiz)/.test(k) ? "quiz" : k === "Link" ? "link" : k === "Folder" ? "folder" : "file";
function files(x, key) {
  if (!x.files.length) return "";
  const tile = f => `<span class="gcc-fi">${icon(fileIcon(f.kind))}</span><span class="gcc-ft"><b>${esc(f.title)}</b><small>${esc(f.kind)}</small></span>`;
  return `<ul class="gcc-files">${inOrder(x.files, f => f.title).map(f => `<li>${(driveId(f.url, key) && fileBtn(driveId(f.url, key), key, f.url, tile({ ...f, kind: /\/folders\//.test(f.url) ? "Folder" : f.kind }), "gcc-file")) || ext(f.url, tile(f), "gcc-file") || `<span class="gcc-file">${tile(f)}</span>`}</li>`).join("")}</ul>`;
}
// One row of Classwork. It opens on a click, one at a time, like Google's.
function item(x) {
  const key = (x.kind ? "w" : "m") + x.id, meta = [x.kind || "Material", x.points != null ? `${x.points} points` : "", x.due && x.created ? "Posted " + day(x.created) : ""].filter(Boolean).join(" · ");
  return `<details class="gcc-item" name="gcc-item" data-gcri="${esc(key)}"><summary><span class="gcc-dot${x.kind ? " gcc-work" : ""}">${icon(kindIcon(x))}</span><span class="gcc-line"><b>${esc(x.title)}</b><span>${x.due ? "Due " + esc(day(x.due, true)) : x.created ? "Posted " + esc(day(x.created)) : ""}</span></span></summary>
    <div class="gcc-body"><p class="gcc-meta">${esc(meta)}</p>${x.text ? `<p class="gcc-text">${text(x.text, key)}</p>` : ""}${files(x, key)}</div>${x.url ? `<div class="gcc-foot">${ext(x.url, "Open in Google Classroom", "gcc-link")}</div>` : ""}</details>`;
}
function workView(d) {
  const all = [...d.work, ...d.materials]; if (!all.length) return empty("No classwork in this class yet.");
  const by = new Map(); all.forEach(x => { const k = x.topic || ""; by.set(k, [...(by.get(k) || []), x]); });
  const none = by.get(""), topics = inOrder([...by].filter(([k]) => k), g => g[0]), rows = xs => inOrder(xs, x => x.title).map(item).join("");
  return `<div class="gcc-cw">${C.isReviewer() && !V.st.files ? `<p class="gcc-note">Some files open in Google and may ask you to sign in or request access.</p>` : ""}
    ${topics.length ? `<div class="gcc-filter"><label><span>Topic filter</span><select id="gcr-topic"><option value="">All topics</option>${topics.map(([k], i) => `<option value="${i}">${esc(k)}</option>`).join("")}</select></label><button type="button" class="gcc-link" id="gcr-fold">Collapse all</button></div>` : ""}
    ${none ? `<section data-gcrs="none">${rows(none)}</section>` : ""}
    ${topics.map(([k, xs], i) => `<details open class="gcc-topic" data-gcrs="${i}"><summary><h2>${esc(k)}</h2>${icon("down", "gcc-turn")}</summary>${rows(xs)}</details>`).join("")}</div>`;
}
function streamView(c, d) {
  const at = x => Date.parse(x.created) || 0, what = x => !x.kind ? "material" : x.kind.toLowerCase();
  const posts = [...d.announcements.map(x => ({ x, post: true })), ...[...d.work, ...d.materials].map(x => ({ x }))].sort((a, b) => at(b.x) - at(a.x));
  const next = d.work.filter(x => x.due && new Date(x.due) > Date.now()).sort((a, b) => new Date(a.due) - new Date(b.due)).slice(0, 3);
  return `<div class="gcc-stream"><div class="gcc-banner" style="--c:${color(c.id)}">${ART}<div><h2>${esc(c.name)}</h2>${sub(c) ? `<p>${esc(sub(c))}</p>` : ""}</div></div>
    <div class="gcc-cols"><aside class="gcc-up"><b>Upcoming</b>${next.length ? next.map(x => `<button type="button" data-gcrgo="w${esc(x.id)}"><span>Due ${esc(day(x.due))}</span>${esc(x.title)}</button>`).join("") : "<span>No work due soon</span>"}</aside>
    <div class="gcc-posts">${posts.length ? posts.map(({ x, post }) => post
      ? `<article class="gcc-post gcc-ann"><header><span class="gcc-dot gcc-work">${icon("post")}</span><span><b>Announcement</b><small>${esc(day(x.created))}</small></span>${x.url ? ext(x.url, icon("open"), "gcc-ib").replace("<a ", '<a aria-label="Open this announcement in Google Classroom" title="Open in Google Classroom" ') : ""}</header>${x.text ? `<p class="gcc-text">${text(x.text, "a" + x.id)}</p>` : ""}${files(x, "a" + x.id)}</article>`
      : `<button type="button" class="gcc-post" data-gcrgo="${esc((x.kind ? "w" : "m") + x.id)}"><span class="gcc-dot${x.kind ? " gcc-work" : ""}">${icon(kindIcon(x))}</span><span><b>New ${what(x)}: ${esc(x.title)}</b><small>${esc(day(x.created))}</small></span></button>`).join("") : empty("Nothing here yet.")}</div></div></div>`;
}
function courseView(c) {
  const d = V.data;
  return `<div class="gcc-tabs" role="group" aria-label="Class pages">${tabs().map(([k, l]) => `<button type="button" data-gcrt="${k}" aria-pressed="${V.tab === k}">${l}</button>`).join("")}</div>
    ${!d ? V.err ? "" : `<p class="gcc-note">Loading…</p>` : `${d.more && !needsGrades() ? `<p class="gcc-note">This is a big class, so only the newest items are shown.${C.isReviewer() ? "" : " Open it in Google Classroom for the rest."}</p>` : ""}${V.tab === "grades" ? gradesView() : V.tab === "people" ? peopleView() : V.tab === "work" ? workView(d) : streamView(c, d)}`}`;
}
function listView() {
  const shown = V.list.filter(c => c.archived === V.arch), a = arrange(shown, V.lay), edit = canArrange();
  const card = (c, pin) => { const id = esc(c.id), n = esc(c.name); return `<article class="gcc-card${edit ? " gcc-move" : ""}" style="--c:${color(c.id)}"${edit ? ` draggable="true" data-gcrc="${id}"` : ""}>
      <div class="gcc-top">${ART}<div><h3><button type="button" data-gcro="${id}" title="${n}">${n}</button></h3><p>${esc(sub(c))}</p></div>${edit ? `<button type="button" class="gcc-ib" data-gcrm="${id}" aria-label="Move ${n}" aria-haspopup="menu">${icon("more")}</button>` : ""}</div>
      <div class="gcc-mid">${V.marks ? `<label>CDPH reviewers<select data-gcrv="${id}">${[["", "Not shown"], ["hybrid", "Hybrid"], ["in_person", "In-Person"]].map(([k, l]) => `<option value="${k}"${(V.marks[c.id] || "") === k ? " selected" : ""}>${l}</option>`).join("")}</select></label>` : ""}</div>
      <div class="gcc-cfoot">${edit ? `<button type="button" class="gcc-ib gcc-pin" data-gcrp="${id}" aria-pressed="${pin}" aria-label="${pin ? "Unpin" : "Pin"} ${n}" title="${pin ? "Unpin" : "Pin to top"}">${icon(pin ? "pinned" : "pin")}</button>` : pin ? `<span class="gcc-ib gcc-pin gcc-pinned" role="img" aria-label="Pinned" title="Pinned">${icon("pinned")}</span>` : ""}<button type="button" class="gcc-ib" data-gcrgr="${id}" aria-label="Grades of ${n}" title="Open grades">${icon("grades")}</button><button type="button" class="gcc-ib" data-gcrw="${id}" aria-label="Classwork of ${n}" title="Open classwork">${icon("folder")}</button></div></article>`; };
  const grid = (l, pin) => `<div class="gcc-grid">${l.map(c => card(c, pin)).join("")}</div>`;
  return `<div class="gcc-home">${V.more ? `<p class="gcc-note">Only the 500 newest classes are shown.</p>` : ""}
    ${shown.length ? `${a.pinned.length ? `<h2>Pinned</h2>${grid(a.pinned, true)}${a.rest.length ? `<h2>Other classes</h2>` : ""}` : ""}${a.rest.length ? grid(a.rest, false) : ""}`
      : empty(C.isReviewer() ? `No ${V.arch ? "archived" : "active"} classes to show here yet.` : V.arch ? "No archived classes." : "No active classes in this account.")}</div>`;
}
// Google Classroom's left menu: Home, Archived classes, then every active class in the same order as the cards.
function navView(cur) {
  const n = k => V.list.filter(c => c.archived === k).length, a = arrange(V.list.filter(c => !c.archived), V.lay);
  const go = (k, i, l) => `<button type="button" class="gcc-nb" data-gcra="${k}"${!cur && V.arch === k ? ' aria-current="page"' : ""}>${icon(i)}<span>${l}</span><small>${n(k)}</small></button>`;
  return `<div class="gcc-navw"><nav class="gcc-nav" id="gcc-nav" aria-label="Google Classroom">${go(false, "home", "Home")}${go(true, "archive", "Archived classes")}
    <p>${C.isReviewer() ? "Classes" : "Teaching"}</p>${[...a.pinned, ...a.rest].map(c => `<button type="button" class="gcc-nc" data-gcrd="${esc(c.id)}"${cur && cur.id === c.id ? ' aria-current="page"' : ""}>${avatar(c.name, c.id)}<span><b>${esc(c.name)}</b><small>${esc(sub(c))}</small></span></button>`).join("")}</nav></div>`;
}
// Until an admin connects once more, files still open in Google and ask for a sign-in.
const filesBox = () => V.st && V.st.connected && V.st.files === false && C.isAdmin() ? `<div class="gcc-err"><span>Files still ask people to sign in to Google. Connect once more as ${esc(C.account)} and tick every box, so they open right here for staff and CDPH reviewers.</span> <button type="button" class="gcc-btn gcc-btn-main" id="gcr-connect2">Connect ${esc(C.account)}</button></div>` : "";
async function showFolder(btn) {
  const li = btn.closest("li") || btn, old = btn.getAttribute("aria-expanded") === "true";
  if (old) { btn.setAttribute("aria-expanded", "false"); btn.gcBox.remove(); return; }
  btn.setAttribute("aria-expanded", "true");
  const box = btn.gcBox = document.createElement(li === btn ? "span" : "li"); box.className = "gcc-folder"; box.innerHTML = `<p class="gcc-note">Loading…</p>`; li.after(box);
  try {
    const d = await fileInfo(btn);
    if (d.kind !== "folder") throw new Error("This folder didn't open. Try again.");
    const tile = f => `<span class="gcc-fi">${icon(f.folder ? "folder" : "file")}</span><span class="gcc-ft"><b>${esc(f.name)}</b><small>${f.folder ? "Folder" : "Drive file"}</small></span>`;
    box.innerHTML = d.files.length ? `<b>${esc(d.name)}</b><ul class="gcc-files">${d.files.map(f => `<li>${fileBtn(f.id, btn.dataset.gcfi, f.folder ? "/folders/" : "", tile(f), "gcc-file")}</li>`).join("")}</ul>${d.more ? `<p class="gcc-note">Only the first files are shown.</p>` : ""}` : `<p class="gcc-note">This folder is empty.</p>`;
  } catch (e) { box.innerHTML = `<p class="gcc-note" role="alert">${esc(e.message)}</p>`; }
}
const fileInfo = b => call(`open?id=${encodeURIComponent(V.course)}&item=${encodeURIComponent(b.dataset.gcfi)}&file=${encodeURIComponent(b.dataset.gcf)}&v=2`);
// Google's web copy of a Sheet or a Doc is a zip: a page per tab, its styles and its pictures.
async function unzip(buf) {
  const v = new DataView(buf), out = []; let e = buf.byteLength - 22;
  while (e >= 0 && v.getUint32(e, true) !== 0x06054b50) e--;
  if (e < 0) throw new Error("The file didn't open. Try again.");
  for (let n = v.getUint16(e + 10, true), p = v.getUint32(e + 16, true); n--;) {
    const how = v.getUint16(p + 10, true), size = v.getUint32(p + 20, true), nl = v.getUint16(p + 28, true), at = v.getUint32(p + 42, true);
    const name = new TextDecoder().decode(new Uint8Array(buf, p + 46, nl)), from = at + 30 + v.getUint16(at + 26, true) + v.getUint16(at + 28, true);
    const raw = new Blob([new Uint8Array(buf, from, size)]);
    if (!name.endsWith("/")) out.push({ name, data: how ? await new Response(raw.stream().pipeThrough(new DecompressionStream("deflate-raw"))).blob() : raw });
    p += 46 + nl + v.getUint16(p + 30, true) + v.getUint16(p + 32, true);
  }
  return out;
}
const dataUrl = (b, type) => new Promise((ok, no) => { const r = new FileReader(); r.onload = () => ok(r.result); r.onerror = no; r.readAsDataURL(new Blob([b], { type })); });
// Draws the copy like the Google page it came from. Each page sits in a frame where no script can run.
async function showCopy(d, f, blob) {
  const all = await unzip(await blob.arrayBuffer()), pages = all.filter(x => /\.html?$/i.test(x.name)), pics = {}; let css = "";
  if (!pages.length) throw new Error("The file didn't open. Try again.");
  for (const x of all) {
    const k = (x.name.match(/\.(css|png|jpe?g|gif|webp)$/i) || [])[1]; if (!k) continue;
    if (/css/i.test(k)) css += await x.data.text(); else pics[x.name.split("/").pop()] = await dataUrl(x.data, "image/" + k.toLowerCase().replace("jpg", "jpeg"));
  }
  const sheet = f.kind === "sheet", look = sheet ? "html,body{margin:0;background:#fff}" : "html{background:#f8f9fa}body{box-sizing:border-box;max-width:816px!important;margin:16px auto!important;background:#fff;box-shadow:0 1px 3px rgba(60,64,67,.3)}@media(max-width:700px){body{padding:20px!important;margin:0!important}}img{max-width:100%}";
  const page = async x => { const h = new DOMParser().parseFromString(await x.data.text(), "text/html"); h.querySelectorAll("script,link,base,meta[http-equiv]").forEach(n => n.remove());
    h.querySelectorAll("img[src]").forEach(n => { const p = pics[decodeURIComponent(n.getAttribute("src")).split("/").pop()]; if (p) n.src = p; });
    h.querySelectorAll("a[href]").forEach(a => { if (/^https?:/i.test(a.getAttribute("href"))) { a.target = "_blank"; a.rel = "noopener"; } });
    const s = h.createElement("style"); s.textContent = css; h.head.prepend(s); const s2 = h.createElement("style"); s2.textContent = look; h.head.append(s2); return "<!doctype html>" + h.documentElement.outerHTML; };
  const st = d.createElement("style"); st.textContent = "body{display:grid!important;grid-template:auto minmax(0,1fr) auto/minmax(0,1fr);justify-content:stretch!important;height:100vh;min-height:0!important;text-align:left!important;align-items:stretch!important}header{display:flex;align-items:center;gap:12px;padding:10px 16px;border-bottom:1px solid #dadce0;background:#fff}header i{flex:none;width:22px;height:28px;border-radius:3px;background:" + (sheet ? "#188038" : "#1a73e8") + "}header b{font-weight:500;font-size:18px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}header span{margin-left:auto;flex:none;font-size:13px;background:#f1f3f4;border-radius:12px;padding:4px 10px}iframe{border:0;width:100%;height:100%;background:#fff}nav{display:flex;overflow-x:auto;background:#f8f9fa;border-top:1px solid #dadce0;padding:0 8px}nav button{flex:none;border:0;background:none;font:500 14px/1 system-ui,sans-serif;color:#444746;padding:13px 16px;cursor:pointer}nav button[aria-pressed=true]{background:#e1e9f7;color:#0b57d0}nav button:focus-visible{outline:2px solid #0b57d0;outline-offset:-2px}";
  const el = (t, o) => Object.assign(d.createElement(t), o || {}), head = el("header"), frame = el("iframe", { title: f.name }), nav = el("nav");
  head.append(el("i"), el("b", { textContent: f.name }), el("span", { textContent: "View only" }));
  frame.setAttribute("sandbox", "allow-popups allow-popups-to-escape-sandbox"); nav.setAttribute("aria-label", "Sheet tabs");
  const go = async i => { [...nav.children].forEach((b, n) => b.setAttribute("aria-pressed", n === i)); frame.srcdoc = await page(pages[i]); };
  if (sheet) pages.forEach((x, i) => nav.append(el("button", { type: "button", textContent: x.name.split("/").pop().replace(/\.html?$/i, ""), onclick: () => go(i) })));
  d.head.append(st); d.body.replaceChildren(head, frame, ...(sheet ? [nav] : [])); await go(0);
}
// The new tab has to open on the click itself; the file follows once it has arrived.
async function openFile(btn) {
  if ("gcfd" in btn.dataset) return showFolder(btn);
  const win = window.open("", "_blank"); if (!win) return C.toast("Your browser blocked the new tab. Allow pop-ups for this site and try again.");
  const d = win.document, say = m => { if (!win.closed) d.getElementById("m").textContent = m; };
  d.write('<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>Opening…</title><style>body{margin:0;min-height:100vh;display:flex;align-items:center;justify-content:center;background:#f8f9fa;color:#3c4043;font:16px/1.5 system-ui,sans-serif;text-align:center}p{padding:24px;max-width:480px}video{max-width:100%;max-height:100vh}</style><body><p id="m" role="status">Opening the file…</p></body></html>'); d.close();
  try {
    const f = await fileInfo(btn);
    if (f.kind === "google") { if (!win.closed) { win.opener = null; win.location.replace(f.url); } return; }
    const url = C.url + "file?t=" + encodeURIComponent(f.t);
    if (f.kind === "folder") { win.close(); btn.dataset.gcfd = ""; return showFolder(btn); }
    if (win.closed) return;
    d.title = f.name;
    if (f.kind === "media") { const v = d.createElement(/^audio/.test(f.type) ? "audio" : "video"); v.controls = v.autoplay = true; v.onerror = () => { v.replaceWith(Object.assign(d.createElement("p"), { textContent: "Your browser can't play this video." })); }; v.src = url; d.getElementById("m").replaceWith(v); return; }
    const res = await fetch(url);
    if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error || "The file didn't open. Try again.");
    const parts = [], rd = res.body.getReader(); let got = 0;
    for (;;) { const { done, value } = await rd.read(); if (done) break; if (win.closed) { rd.cancel(); return; } parts.push(value); got += value.length; say(`Opening ${f.name}… ${f.size ? Math.min(99, Math.round(got / f.size * 100)) + "%" : (got / 1048576).toFixed(1) + " MB"}`); }
    if (f.kind === "sheet" || f.kind === "doc") return await showCopy(d, f, new Blob(parts));
    const blob = URL.createObjectURL(new Blob(parts, { type: f.kind === "download" ? "application/octet-stream" : f.type === "text/plain" ? "text/plain;charset=utf-8" : f.type }));
    if (f.kind === "view") { win.location.replace(blob); return; }
    const a = d.createElement("a"); a.href = blob; a.download = f.name; a.textContent = "Save it again"; d.getElementById("m").textContent = `${f.name} can't be shown in a browser, so it was downloaded. Open it from your Downloads. `; d.getElementById("m").append(a); a.click();
  } catch (e) { say(e.message); }
}
function gearView() {
  if (C.isReviewer() || !V.st) return "";
  return `<details class="gcc-gear"><summary class="gcc-ib" aria-label="Settings and help" title="Settings and help">${icon("gear")}</summary><div class="gcc-pop">
    <p><b>${V.st.connected ? "Connected as" : "Office account:"}</b> ${esc(C.account)}</p><p>View only. To post, grade or edit, open Google Classroom.</p>
    ${canArrange() ? `<p>Drag a class to move it, or use its pin and ⋮ menu. All staff see the same order. Google Classroom itself doesn't change.</p>` : ""}
    ${V.marks ? `<p>To show a class to CDPH reviewers, set <b>CDPH reviewers</b> on its card to Hybrid or In-Person. They then see its classwork, materials and grades with student names, but no announcements, quiz links or answer files.</p>` : ""}
    ${V.st.connected && C.isAdmin() ? `<button type="button" id="gcr-off">Disconnect</button>` : ""}</div></details>`;
}
// Google's own typeface, loaded only when this page opens.
function font() {
  if ($("gcc-font")) return;
  const l = document.createElement("link"); l.id = "gcc-font"; l.rel = "stylesheet"; l.href = "https://fonts.googleapis.com/css2?family=Google+Sans:wght@400;500;700&family=Roboto:wght@400;500;700&display=swap"; document.head.appendChild(l);
}
const scroller = () => { const w = $("wrap"); return w && (w.closest(".rv") || w); }, toTop = () => { const s = scroller(); if (s) s.scrollTop = 0; };
// Another tab starts at its top, just under the header.
const tabTop = () => { const s = scroller(), g = document.querySelector(".gcc"); if (!s || !g) return; const up = g.getBoundingClientRect().top - s.getBoundingClientRect().top; if (up < 0) s.scrollTop += up; };
function openCourse(id, tab) { V.course = id; V.tab = tab || tabs()[0][0]; load("course"); toTop(); }
function goHome(arch) { seq++; V.course = V.data = V.gr = null; V.err = ""; V.arch = arch; render(); toTop(); }
// A post in the Stream opens its row in Classwork.
function showItem(key) {
  V.tab = "work"; render();
  const el = document.querySelector(`[data-gcri="${CSS.escape(key)}"]`); if (!el) return;
  el.open = true; el.scrollIntoView({ block: "center" }); el.querySelector("summary").focus({ preventScroll: true });
}
function render() {
  const w = $("wrap"); if (!w || !here()) return;
  const ended = /connect(ed)? (it )?again|has ended/i.test(V.err);
  const cur = V.course && V.list ? V.list.find(x => x.id === V.course) : null, off = V.st && !V.st.connected, nav = !off && !ended && V.list;
  const body = off ? connectBox(false) : ended ? connectBox(true) : cur ? courseView(cur) : V.list ? listView() : V.err ? "" : `<p class="gcc-note">Loading…</p>`;
  const side = $("gcc-nav") ? $("gcc-nav").scrollTop : 0, link = C.isReviewer() ? "" : (cur && cur.url) || C.link; font();
  w.innerHTML = `<div class="gcc-page">${C.subnav("gclassroom")}<div class="gcc-box"><section class="gcc${V.shut ? " gcc-shut" : ""}${cur ? " gcc-in" : ""}" aria-label="Google Classroom, view only">
    <header class="gcc-head">${nav ? `<button type="button" class="gcc-ib" id="gcr-menu" aria-label="Main menu" aria-controls="gcc-nav">${icon("menu")}</button>` : ""}
      ${cur ? `<button type="button" class="gcc-word" id="gcr-back" aria-label="All classes">${icon("back")}<span>Classroom</span></button>${icon("next", "gcc-crumb")}<div class="gcc-title"><b>${esc(cur.name)}</b><small>${esc([cur.archived ? "Archived" : "", sub(cur)].filter(Boolean).join(" · "))}</small></div>` : `<span class="gcc-word"><span>Classroom</span></span><span class="gcc-title"></span>`}
      <span class="gcc-chip">View only</span>${V.st ? `<button type="button" class="gcc-ib" id="gcr-refresh" aria-label="Refresh" title="Refresh">${icon("refresh")}</button>` : ""}
      ${link ? `<a class="gcc-ib" href="${esc(link)}" target="_blank" rel="noopener" aria-label="Open Google Classroom" title="Open Google Classroom">${icon("open")}</a>` : ""}${gearView()}</header>
    <div class="gcc-main">${nav ? navView(cur) : ""}<div class="gcc-content">${V.err ? `<div class="gcc-err" role="alert">${esc(V.err)} ${ended ? "" : `<button type="button" class="gcc-link" id="gcr-again">Try again</button>`}</div>` : ""}${filesBox()}${body}</div></div></section></div></div>`;
  if ($("gcc-nav")) $("gcc-nav").scrollTop = side;
  C.wireSubnav(w);
  const on = (id, f) => { if ($(id)) $(id).onclick = f; }, again = () => load(V.course && V.list ? "course" : "all");
  on("gcr-again", again); on("gcr-refresh", again);
  on("gcr-back", () => goHome(V.arch));
  // Wide screens hide or show the left menu; narrow ones open it over the page.
  on("gcr-menu", () => { const g = w.querySelector(".gcc"); if (g.offsetWidth > 760) { V.shut = !V.shut; g.classList.toggle("gcc-shut", V.shut); } else g.classList.toggle("gcc-over"); });
  on("gcr-fold", () => { const l = [...w.querySelectorAll(".gcc-topic")], shut = l.some(x => x.open); l.forEach(x => { x.open = !shut; }); $("gcr-fold").textContent = shut ? "Expand all" : "Collapse all"; });
  if ($("gcr-topic")) $("gcr-topic").onchange = e => { const v = e.target.value; w.querySelectorAll("[data-gcrs]").forEach(x => { x.hidden = v !== "" && x.dataset.gcrs !== v; if (x.dataset.gcrs === v) x.open = true; }); };
  on("gcr-gagain", () => { V.gr = null; loadGrades(); });
  for (const id of ["gcr-connect", "gcr-connect2"]) on(id, async () => { const b = $(id); b.disabled = true; try { location.assign((await call("connect-url", { return_to: location.origin + location.pathname })).url); } catch (e) { b.disabled = false; C.toast(e.message); } });
  on("gcr-off", async () => {
    if (!(await C.askConfirm({ title: "Disconnect Google Classroom?", text: "Staff won't see its classes here until an admin connects it again. Nothing in Google Classroom changes.", ok: "Disconnect" }))) return;
    try { const r = await call("disconnect", {}); C.toast(r.removed && !r.revoked ? "Disconnected here. Also remove the access at myaccount.google.com/permissions." : "Google Classroom disconnected."); load("all"); } catch (e) { C.toast(e.message); }
  });
  w.querySelectorAll("[data-gcrp]").forEach(b => b.onclick = () => pinCard(b.dataset.gcrp));
  w.querySelectorAll("[data-gcrm]").forEach(b => b.onclick = () => cardMenu(b));
  w.querySelectorAll("[data-gcrv]").forEach(s => s.onchange = () => mark(s));
  wireDrag(w);
  w.querySelector(".gcc").addEventListener("click", e => { const b = e.target.closest("[data-gcf]"); if (b) openFile(b); });
  const each = (a, f) => w.querySelectorAll(`[data-${a}]`).forEach(b => b.onclick = () => f(b.dataset[a]));
  each("gcro", id => openCourse(id)); each("gcrd", id => openCourse(id)); each("gcrgr", id => openCourse(id, "grades")); each("gcrw", id => openCourse(id, "work"));
  each("gcrt", k => { V.tab = k; render(); const b = w.querySelector(`[data-gcrt="${k}"]`); if (b) b.focus({ preventScroll: true }); tabTop(); if (needsGrades() && V.data) loadGrades(); });
  each("gcra", k => goHome(k === "true")); each("gcrgo", showItem);
}
window.CalaceGClassroom = {
  init(ctx) {
    C = ctx;
    document.addEventListener("mousedown", e => { const g = document.querySelector(".gcc-gear[open]"); if (g && !g.contains(e.target)) g.open = false; const o = document.querySelector(".gcc-over"); if (o && !e.target.closest("#gcc-nav,#gcr-menu")) o.classList.remove("gcc-over"); });
    document.addEventListener("keydown", e => { if (e.key !== "Escape") return; const g = document.querySelector(".gcc-gear[open]"), o = document.querySelector(".gcc-over"); if (g) { g.open = false; g.querySelector("summary").focus(); } if (o) { o.classList.remove("gcc-over"); $("gcr-menu").focus(); } });
  },
  open() { if (V.list || (V.st && !V.st.connected && !V.err)) render(); else if (!V.busy) { V.busy = true; load("all").finally(() => { V.busy = false; }); } else render(); },
  async finish(g) {   // back from Google's sign-in
    if (!g.code) return C.toast(g.error === "access_denied" ? "Google Classroom connection was cancelled." : "Google Classroom didn't connect: " + g.error);
    C.toast("Finishing the Google Classroom connection…");
    try { const r = await call("exchange", { code: g.code, state: g.state }); C.toast(`Google Classroom is connected as ${r.account_email}.`); } catch (e) { C.toast("Google Classroom didn't connect: " + e.message); }
    if (here()) load("all");
  }
};
})();
