/* CAL ACE public CNA registration page (Hybrid and In-Person). Talks only to the "register" Edge Function; no sign-in.
   Replaced register.js on 2026-12-14; that file stays only for copies of the old page still in a browser cache. */
(function () {
  "use strict";
  const CFG = window.CALACE_CONFIG || {};
  const API = CFG.supabaseUrl + "/functions/v1/register/";
  const $ = id => document.getElementById(id);
  const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const longDate = iso => iso ? new Date(iso + "T00:00:00").toLocaleDateString("en-US", { weekday: "short", month: "long", day: "numeric", year: "numeric" }) : "";
  const shortDate = iso => iso ? new Date(iso + "T00:00:00").toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" }) : "";
  const money = n => "$" + Number(n).toFixed(Number(n) % 1 ? 2 : 0);

  // Two ways in (2026-12-14): cna.school links here with ?program=hybrid (and maybe &schedule=weekday|weekend), and
  // calacenursingacademy.com with ?program=in_person. Each opens its own registration; switching is one click, by choice.
  // Without a valid program in the link, the visitor picks one first.
  const Q = new URLSearchParams(location.search);
  const LINKED = ({ hybrid: "hybrid", in_person: "in_person", "in-person": "in_person" })[String(Q.get("program") || "").toLowerCase()] || "";
  const LINK_SCHED = ["weekday", "weekend"].includes(String(Q.get("schedule") || "").toLowerCase()) ? Q.get("schedule").toLowerCase() : "";
  const st = { program: LINKED, locked: !!LINKED, confirmed: "", data: null, cohort: null, sched: "", site: null, clin: null, score: "" };

  // ---------- remember choices through a refresh or Back (2026-12-15) ----------
  // Kept in this browser tab only (sessionStorage): gone when the tab closes, when registration is done, or after 12 hours.
  // Passwords are never kept. Seats are always loaded fresh, so a remembered class is checked again before it counts.
  const STORE = "calace-cna-registration";
  const NAV = ((performance.getEntriesByType && performance.getEntriesByType("navigation")[0]) || {}).type || "navigate";
  const FIELDS = [...document.querySelectorAll("#form input[id], #form select[id]")].filter(el => el.type !== "password" && !["company", "clin", "waitlist", "idylwood_ok"].includes(el.id));
  let saved = null, finished = false;
  try { saved = JSON.parse(sessionStorage.getItem(STORE) || "null"); } catch (e) { /* storage blocked: the page works as before */ }
  if (!saved || !saved.picks || Date.now() - saved.at > 12 * 3600e3) saved = { picks: {}, fields: {}, quiz: {} };
  function save() {
    if (finished) return;
    if (st.program && st.data) {
      saved.picks[st.program] = { cohort: st.cohort ? st.cohort.id : null, start: st.cohort ? st.cohort.start : "", sched: st.sched, site: st.site ? st.site.site_id : null, name: st.site ? siteName(st.site) : "",
        full: !!(st.site && st.site.full), waitlist: $("waitlist").checked, idylwood: $("idylwood_ok").checked, confirmed: isConfirmed() };
    }
    if (!st.locked) saved.direct = st.program;
    FIELDS.forEach(el => { saved.fields[el.id] = el.type === "checkbox" ? el.checked : el.value; });
    saved.promo = !!st.promo; saved.y = window.scrollY; saved.at = Date.now();
    try { sessionStorage.setItem(STORE, JSON.stringify(saved)); } catch (e) { /* storage blocked or full */ }
  }
  function forget() { finished = true; try { sessionStorage.removeItem(STORE); } catch (e) { /* nothing kept */ } }

  // ---------- Hybrid: theory now, clinicals with this class or a later one (classes from data.flex_from on) ----------
  // st.clin is the class whose clinicals the student joins, or "later" (they'll choose with the office).
  // Switched off 2026-12-13: split clinicals are not CDPH-approved. Clinicals are always with the same class as theory.
  const flex = () => false;
  const nextYear = iso => String(+iso.slice(0, 4) + 1) + iso.slice(4);
  function clinFits(c, k, sched) {
    if (k.id === c.id) return true;
    const sp = k.clin && k.clin[sched]; if (!sp || !c.theory_end) return false;
    return sp.start > c.theory_end && !!sp.end && sp.end <= nextYear(c.start);
  }
  // The class whose clinicals (facilities, seats, clinical days) apply: the chosen one, or the theory class.
  const clinClass = () => flex() && st.clin && st.clin !== "later" ? st.clin : st.cohort;
  const clinLater = () => flex() && st.clin === "later";
  function drawClin() {
    const wrap = $("clin-wrap"); if (!wrap) return;
    wrap.hidden = !flex() || !st.sched;
    if (wrap.hidden) return;
    const c = st.cohort, list = st.data.cohorts.filter(k => clinFits(c, k, st.sched) && k.groups.some(g => g.schedule === st.sched));
    if (st.clin && st.clin !== "later" && !list.some(k => k.id === st.clin.id)) st.clin = null;
    if (!st.clin && list.some(k => k.id === c.id)) st.clin = c;
    const lbl = k => { const sp = k.clin && k.clin[st.sched], open = k.groups.some(g => g.schedule === st.sched && !g.full);
      return `${longDate(sp ? sp.start : k.start)}${k.id === c.id ? " (right after theory)" : ""}${open ? "" : " · waitlist only"}`; };
    $("clin").innerHTML = (st.clin ? "" : `<option value="">Choose a clinical start date</option>`)
      + list.map(k => `<option value="${k.id}"${st.clin && st.clin !== "later" && st.clin.id === k.id ? " selected" : ""}>${esc(lbl(k))}</option>`).join("")
      + `<option value="later"${st.clin === "later" ? " selected" : ""}>I'll choose my clinical date later</option>`;
    $("clin").onchange = () => { const v = $("clin").value; st.clin = v === "later" ? "later" : st.data.cohorts.find(k => k.id === +v) || null; st.site = null; markOk("clin-err"); drawClass(); };
  }

  // ---------- program: set by the link, or picked by the visitor ----------
  const progName = p => p === "in_person" ? "CNA In-Person" : p === "hybrid" ? "CNA Hybrid" : "Not chosen";
  const HERO = {
    hybrid: { eyebrow: "Online NATP · CDPH ELS 41", title: "Register for the <em>Hybrid CNA class</em>", lede: "Choose your start date, weekday or weekend clinicals, and your clinical site. It takes about 10 minutes, plus a short reading and math check at the end.", page: "Hybrid CNA registration" },
    in_person: { eyebrow: "In-Person CNA · CDPH S-2940", title: "Register for the <em>3-week In-Person CNA class</em>", lede: "Choose your start date and check your schedule and site. It takes about 10 minutes, plus a short reading and math check at the end.", page: "In-Person CNA registration" },
  };
  function drawHero() {
    const h = st.locked && HERO[st.program];
    $("prog-step").hidden = st.locked;
    if (!h) return;
    $("h-eyebrow").textContent = h.eyebrow; $("h-title").innerHTML = h.title; $("h-lede").textContent = h.lede;
    document.title = h.page + " · CAL ACE Nursing Academy";
    const other = st.program === "hybrid" ? "in_person" : "hybrid", sw = $("h-switch");
    sw.hidden = false;
    sw.innerHTML = `${other === "in_person" ? "Looking for the 3-week In-Person class?" : "Looking for the Hybrid class, with theory online?"} <button type="button" id="h-switch-btn">Switch to ${other === "in_person" ? "In-Person" : "Hybrid"}</button>`;
    $("h-switch-btn").onclick = () => {
      const u = new URL(location.href); u.searchParams.set("program", other); u.searchParams.delete("schedule"); history.replaceState(null, "", u);
      setProgram(other); promoRecheck(); $("h-switch-btn").focus();
    };
  }
  function setProgram(p, sched) {
    st.program = p; st.data = null; st.cohort = null; st.sched = p === "in_person" ? "weekday" : (sched || ""); st.site = null; st.clin = null; st.confirmed = "";
    document.querySelectorAll("[data-prog]").forEach(b => b.setAttribute("aria-checked", String(b.dataset.prog === p)));
    $("idylwood_ok").checked = false; $("waitlist").checked = false; seatNote("");
    $("s-prog").textContent = progName(p);
    drawHero();
    $("class-first").hidden = !!p;
    if (!p) { $("class-loading").hidden = true; drawSummary(); return; }
    const was = saved.picks[p] || null;
    if (was && p === "hybrid") { if (sched && sched !== was.sched) Object.assign(was, { sched, site: null, confirmed: false, waitlist: false, idylwood: false }); st.sched = was.sched || ""; }
    return loadClasses(was);
  }
  document.querySelectorAll("[data-prog]").forEach(b => b.onclick = () => { if (st.program !== b.dataset.prog) { setProgram(b.dataset.prog); promoRecheck(); } });

  // ---------- confirm the class before filling in details ----------
  // st.confirmed holds the exact class that was confirmed, so any later change asks again. What they typed is kept.
  const classKey = () => st.program && st.cohort && st.site && st.sched ? [st.program, st.cohort.id, st.sched, st.site.site_id, st.site.full ? "wl" : ""].join("|") : "";
  const isConfirmed = () => !!st.confirmed && st.confirmed === classKey();
  function drawConfirm() {
    const c = st.cohort, g = st.site, ready = !!classKey(), ok = ready && isConfirmed();
    $("conf").hidden = !ready; $("conf-first").hidden = ready; $("details").hidden = !ok;
    if (!ready) return;
    const end = st.sched === "weekend" ? c.weekend_end : c.weekday_end, ip = st.program === "in_person", f = feeFor();
    // Make-up days (and a few clinical days) fall on a weekend, so "Mon–Fri" alone would be wrong.
    const wkend = st.sched === "weekday" && ((c.days || {})[ip ? "in_person" : "weekday"] || []).some(([d, kind]) => kind !== "hol" && [0, 6].includes(new Date(d + "T00:00:00").getDay())) ? ", plus the weekend days on the calendar above" : "";
    const rows = [["Format", ip ? "In-Person, 3 weeks" : "Hybrid: online theory on Zoom, then in-person clinicals"], ["Starts", longDate(c.start)], ["Ends", end ? longDate(end) : "To be confirmed"],
      ["Schedule", (ip ? "Full-time, Mon–Fri" : st.sched === "weekend" ? "Weekend clinicals (Sat–Sun)" : "Weekday clinicals (Mon–Fri)") + wkend], ...(ip ? [["Theory and skills", "CAL ACE campus, 1535 Landess Avenue, Unit 103, Milpitas"]] : []), ["Clinical site", siteName(g) + (g.address ? ", " + g.address : "")],
      ...(g.full ? [["Seat", "This group is full. You'll join the waitlist."]] : [])];
    $("conf-sum").innerHTML = rows.map(([k, v]) => `<div><dt>${esc(k)}</dt><dd>${esc(v)}</dd></div>`).join("");
    $("conf-fee").innerHTML = f ? feeLine(f) : "";
    $("conf-yes").hidden = ok; $("conf-ok").hidden = !ok; $("conf").classList.toggle("is-ok", ok);
    if (ok && val("dob")) $("guardian").hidden = !minorNow();
  }
  $("conf-yes").onclick = async () => {
    let first = null; document.querySelectorAll("#form .err.show").forEach(x => x.classList.remove("show"));
    checkClass(id => { markBad(id); first = first || $(id + "-err") || $(id); });
    if (first) { first.scrollIntoView({ behavior: "smooth", block: "center" }); return; }
    const b = $("conf-yes"); b.disabled = true; b.textContent = "Checking seats…";
    const ok = await recheckSeats(); b.disabled = false; b.textContent = "Yes, this is my class";
    if (!ok) return;
    st.confirmed = classKey(); markOk("conf-err"); drawConfirm(); save();
    if (val("dob")) $("dob").dispatchEvent(new Event("change"));   // the age rules depend on the start date
    $("details").scrollIntoView({ behavior: "smooth", block: "start" }); $("first_name").focus({ preventScroll: true });
  };
  $("conf-change").onclick = () => { st.confirmed = ""; drawConfirm(); save(); $(st.locked ? "class-step" : "prog-step").scrollIntoView({ behavior: "smooth", block: "start" }); };

  // ---------- classes ----------
  async function fetchClasses(prog) {
    const r = await fetch(API + "options?program=" + prog, { headers: { apikey: CFG.supabaseKey }, cache: "no-store" });
    const j = await r.json(); if (!r.ok) throw new Error(j.error || "Couldn't load classes.");
    return j;
  }
  const pickNow = () => ({ cohort: st.cohort && st.cohort.id, start: st.cohort && st.cohort.start, site: st.site && st.site.site_id, name: st.site ? siteName(st.site) : "", full: !!(st.site && st.site.full), waitlist: $("waitlist").checked, idylwood: $("idylwood_ok").checked, confirmed: isConfirmed() });
  // was: the choices to keep (remembered ones, or the ones on screen), matched against the fresh classes and seat counts.
  async function loadClasses(was) {
    const prog = st.program; was = was || pickNow();
    $("class-loading").hidden = false; $("class-pick").hidden = true; $("class-none").hidden = true;
    let j;
    try { j = await fetchClasses(prog); if (st.program !== prog) return; }   // switched while loading
    catch (e) {
      if (st.program !== prog) return;
      $("class-loading").hidden = true; $("class-none").hidden = false;
      $("class-none").innerHTML = `We couldn't load the open classes. Check your connection and <a href="${esc(location.href)}">reload the page</a>.`;
      return;
    }
    $("class-loading").hidden = true;
    if (!j.cohorts.length) {
      st.data = j; st.cohort = null; st.site = null; st.confirmed = "";
      $("class-none").hidden = false;
      $("class-none").innerHTML = `There are no ${st.program === "in_person" ? "In-Person" : "Hybrid"} start dates open for sign-up right now. Text us at <a href="sms:+14082561347">(408) 256-1347</a> and we'll tell you when the next class opens.`;
      drawSummary(); return;
    }
    $("class-pick").hidden = false;
    $("sched-wrap").hidden = st.program === "in_person";
    $("site-lbl").textContent = st.program === "in_person" ? "Clinical site" : "Clinical facility";
    applyClasses(j, was);
    const t = $("starts"), card = t.querySelector('[aria-checked="true"]');
    if (card) t.scrollLeft += card.getBoundingClientRect().left - t.getBoundingClientRect().left - (t.clientWidth - card.offsetWidth) / 2;
  }
  // Put fresh classes in place, keep the same choices, and say so if the seat situation changed. True = nothing changed.
  function applyClasses(j, was) {
    st.data = j;
    st.cohort = j.cohorts.find(c => c.id === was.cohort) || (!was.cohort && j.cohorts.length === 1 ? j.cohorts[0] : null);
    const g = st.cohort && was.site ? groupsFor().find(x => x.site_id === was.site) || null : null, closed = !!g && g.full && !g.waitlist_open;
    st.site = closed ? null : g;
    const same = !was.cohort || (!!st.cohort && (!was.site || (!!st.site && st.site.full === !!was.full)));
    $("waitlist").checked = same && !!(st.site && st.site.full && was.waitlist);
    $("idylwood_ok").checked = !!(st.site && st.site.idylwood && was.idylwood);
    st.confirmed = same && was.confirmed ? classKey() : "";
    drawClass();
    if (same) return true;
    const n = was.name || "That facility";
    seatNote(!st.cohort ? `The ${longDate(was.start)} class is no longer open for sign-up. Please choose another start date.`
      : closed ? `${n} is now full for this class, and so is its waitlist. Please choose another ${st.program === "in_person" ? "start date" : "facility or start date"}.`
      : !st.site ? `${n} is no longer offered for this class. Please choose again.`
      : st.site.full ? `The last seat at ${n} for this class was just taken. Choose another ${st.program === "in_person" ? "start date" : "facility or start date"}, or tick the waitlist box below, then confirm again.`
      : `Good news: a seat has opened at ${n}, so you don't need the waitlist. Please confirm your class again.`);
    return false;
  }
  // Before a class counts as confirmed, and again before the reading & math check.
  async function recheckSeats() {
    const prog = st.program, key = classKey();
    let j; try { j = await fetchClasses(prog); } catch (e) { seatNote("We couldn't check the seats just now. Check your connection and try again."); return false; }
    if (st.program !== prog || classKey() !== key) return false;   // they picked something else meanwhile
    seatNote("");
    if (!j.cohorts.length) { closeCheck(); loadClasses(); return false; }
    const ok = applyClasses(j, pickNow()); if (!ok) closeCheck();
    return ok;
  }
  function seatNote(msg) {
    let n = $("seat-note");
    if (!n) { if (!msg) return; n = document.createElement("div"); n.id = "seat-note"; n.className = "seat-note"; n.setAttribute("role", "alert"); $("site-lbl").before(n); }
    n.textContent = msg; n.hidden = !msg;
    if (msg) n.scrollIntoView({ behavior: "smooth", block: "center" });
  }
  function groupsFor() {
    const k = clinClass();
    if (!k || clinLater()) return [];
    return k.groups.filter(g => st.program === "in_person" || g.schedule === st.sched);
  }
  // Facility card colours: [accent, soft background, dark text].
  const SITE_COLORS = [["#0F766E", "#D1FAE5", "#0B4F4A"], ["#2E7DD7", "#E6F0FC", "#174A86"], ["#8E5BD8", "#F1EAFC", "#55309A"],
    ["#E08A1E", "#FDF1DE", "#8A4F06"], ["#D6589B", "#FCE9F2", "#8E2D60"], ["#159AAE", "#E1F5F8", "#0B5C69"]];
  // "Group Canyon Springs Post Acute - San Jose" -> "Canyon Springs Post Acute"
  // "Group Canyon Springs Post Acute - San Jose" -> "Canyon Springs Post Acute – San Jose" (city from the facility's City box).
  function siteName(g) {
    const n = String(g.site || g.short || "").replace(/^Group\s+/i, "").replace(/\s+-\s+[^-]+$/, "").trim() || g.short || "";
    const city = String(g.city || "").trim();
    return city && !/pending/i.test(city) && !n.toLowerCase().includes(city.toLowerCase()) ? `${n} – ${city}` : n;
  }
  function seatsLeft(g) { return Math.max(0, g.cap - g.taken); }
  // Start dates as a carousel: one card per date, scrolled with the arrows, a swipe or the keyboard.
  function carousel() {
    let track = $("starts");
    if (!track.classList.contains("car-track")) {
      const wrap = document.createElement("div"); wrap.className = "car";
      track.parentNode.insertBefore(wrap, track);
      wrap.innerHTML = `<button type="button" class="car-btn prev" aria-label="Earlier start dates">‹</button><button type="button" class="car-btn next" aria-label="Later start dates">›</button>`;
      wrap.insertBefore(track, wrap.lastChild); track.classList.add("car-track");
      const step = dir => track.scrollBy({ left: dir * Math.max(track.clientWidth * 0.8, 160), behavior: "smooth" });
      wrap.querySelector(".prev").onclick = () => step(-1); wrap.querySelector(".next").onclick = () => step(1);
      track.addEventListener("scroll", carArrows, { passive: true }); window.addEventListener("resize", carArrows);
      const cal = document.createElement("div"); cal.id = "class-cal"; cal.className = "ccal"; cal.hidden = true;
      $("start-err").after(cal);
    }
    return track;
  }
  function carArrows() {
    const t = $("starts"), w = t.parentNode; if (!w.classList.contains("car")) return;
    w.querySelector(".prev").disabled = t.scrollLeft < 4; w.querySelector(".next").disabled = t.scrollLeft + t.clientWidth > t.scrollWidth - 4;
  }
  function drawClass() {
    const track = carousel(), keep = track.scrollLeft;
    track.innerHTML = st.data.cohorts.map(c => {
      const open = c.groups.some(g => !g.full), sel = st.cohort && st.cohort.id === c.id, d = new Date(c.start + "T00:00:00");
      const left = c.groups.filter(g => !g.full).reduce((t, g) => t + Math.max(0, g.cap - g.taken), 0);
      return `<button type="button" class="opt car-card" role="radio" aria-checked="${!!sel}" data-cohort="${c.id}" aria-label="${esc(longDate(c.start))}">
        <span class="cc-mon">${esc(d.toLocaleDateString("en-US", { month: "short" }))} ${d.getFullYear()}</span><span class="cc-day">${d.getDate()}</span>
        <small>${esc(d.toLocaleDateString("en-US", { weekday: "long" }))}</small><span class="cc-seat ${open ? "ok" : "full"}">${open ? left + " seats open" : "Waitlist only"}</span></button>`;
    }).join("");
    track.scrollLeft = keep;
    document.querySelectorAll("[data-cohort]").forEach(b => b.onclick = () => {
      const changed = !st.cohort || st.cohort.id !== +b.dataset.cohort;
      st.cohort = st.data.cohorts.find(c => c.id === +b.dataset.cohort); if (changed) { st.site = null; st.clin = null; $("waitlist").checked = false; }
      seatNote("");
      markOk("start-err"); drawClass(); if (changed) promoRecheck();
      const card = document.querySelector(`[data-cohort="${st.cohort.id}"]`); if (card) card.scrollIntoView({ behavior: "smooth", block: "nearest", inline: "center" });
    });
    track.onkeydown = e => { if (e.key !== "ArrowRight" && e.key !== "ArrowLeft") return; const cards = [...track.children], i = cards.indexOf(document.activeElement); if (i < 0) return;
      e.preventDefault(); const n = cards[Math.max(0, Math.min(cards.length - 1, i + (e.key === "ArrowRight" ? 1 : -1)))]; n.focus(); n.scrollIntoView({ behavior: "smooth", block: "nearest", inline: "nearest" }); };
    requestAnimationFrame(carArrows);
    if ($("start-lbl")) { $("start-lbl").textContent = "Start date"; if ($("s-start-lbl")) $("s-start-lbl").textContent = $("start-lbl").textContent; }
    document.querySelectorAll("[data-sched]").forEach(b => {
      // Flexible classes: any schedule works, since clinicals can be in a later class or chosen later.
      const has = !st.cohort || flex() || st.cohort.groups.some(g => g.schedule === b.dataset.sched);
      b.disabled = !has; b.setAttribute("aria-checked", String(st.sched === b.dataset.sched));
      b.querySelector("small").textContent = (b.dataset.sched === "weekday" ? "Mon–Fri" : "Sat–Sun") + (has ? "" : " · not this date");
      b.onclick = () => { if (st.sched !== b.dataset.sched) { st.site = null; $("waitlist").checked = false; } st.sched = b.dataset.sched; seatNote(""); markOk("sched-err"); drawClass(); };
    });
    if (st.cohort && st.sched && !flex() && !st.cohort.groups.some(g => g.schedule === st.sched) && st.program !== "in_person") { st.sched = ""; }
    drawClin();
    drawCalendar();
    const gs = groupsFor();
    if (st.program === "in_person" && gs.length === 1 && (!gs[0].full || gs[0].waitlist_open)) st.site = gs[0];
    $("site-lbl").hidden = clinLater();
    $("sites").innerHTML = !st.cohort ? `<p class="hint">Choose a start date first.</p>` : (!st.sched && st.program !== "in_person") ? `<p class="hint">Choose weekday or weekend first.</p>`
      : clinLater() ? `<p class="hint">You'll choose your clinical date and facility later with the Registrar. Clinicals must be finished by ${esc(longDate(nextYear(st.cohort.start)))}.</p>`
      : flex() && !st.clin ? `<p class="hint">Choose your clinical start date first.</p>`
      : !gs.length ? `<p class="hint">No facilities for this schedule on this date. Try the other schedule or another start date.</p>`
      : gs.map(g => { const left = seatsLeft(g), sel = st.site && st.site.site_id === g.site_id && st.site.schedule === g.schedule, pct = Math.min(100, Math.round(g.taken / g.cap * 100));
        const tag = g.full ? (g.waitlist_open ? `<span class="tag full">Full · waitlist open</span>` : `<span class="tag full">Full</span>`) : left <= 3 ? `<span class="tag low">${left} ${left === 1 ? "seat" : "seats"} left</span>` : `<span class="tag ok">${left} seats left</span>`;
        // Each facility keeps its own colour (by its id), so the cards stand apart and stay the same colour on every visit.
        const hue = SITE_COLORS[g.site_id % SITE_COLORS.length];
        return `<button type="button" class="opt site${g.full ? " isfull" : ""}" role="radio" aria-checked="${!!sel}" data-site="${g.site_id}" style="--c:${hue[0]};--c-soft:${hue[1]};--c-ink:${hue[2]}"${g.full && !g.waitlist_open ? " disabled" : ""}>
          <span class="pin" aria-hidden="true">${sel ? `<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"><path d="m5 12.5 4.5 4.5L19 7.5"/></svg>`
            : `<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 21s-7-6.2-7-11.5A7 7 0 0 1 19 9.5C19 14.8 12 21 12 21z"/><circle cx="12" cy="9.5" r="2.6"/></svg>`}</span>
          <span class="left"><b>${esc(siteName(g))}</b><small>${esc(g.address || g.city || "")}</small></span>
          <span class="right">${tag}<span class="pick">${sel ? "Selected" : g.full ? "Join waitlist" : "Choose"}</span></span>
          <span class="meter" aria-hidden="true"><i style="width:${pct}%"></i></span></button>`; }).join("");
    document.querySelectorAll("[data-site]").forEach(b => b.onclick = () => { if (!st.site || st.site.site_id !== +b.dataset.site) $("waitlist").checked = false; st.site = gs.find(g => g.site_id === +b.dataset.site); seatNote(""); markOk("site-err"); drawClass(); });
    $("idyl").hidden = !(st.site && st.site.idylwood);
    $("wl").hidden = !(st.site && st.site.full);
    if (st.site && st.site.full) $("wl-text").textContent = `All ${st.site.cap} seats for this start date, schedule and facility are taken. You can still register for the waitlist; the Registrar will contact you as soon as a seat opens.`;
    drawSummary();
  }
  // The chosen class on a month calendar: start, 3 weeks of online theory (Mon–Fri), clinical days for the chosen schedule, and the end.
  const isoOf = d => d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0") + "-" + String(d.getDate()).padStart(2, "0");
  const addDays = (iso, n) => { const d = new Date(iso + "T00:00:00"); d.setDate(d.getDate() + n); return isoOf(d); };
  // Official class days (from the CAL ACE Program Calendars Sheet) when the tracker has them; otherwise an estimate.
  function officialKind(iso, c, sched) {
    const at = (track) => { const r = (c.days[track] || []).find(x => x[0] === iso); return r ? r[1] : ""; };
    if (st.program === "in_person") return at("in_person");
    if (sched) return at(sched);
    const wk = at("weekday"), we = at("weekend");
    if (wk === "theory" || wk === "makeup" || we === "theory" || we === "makeup") return wk === "theory" || we === "theory" ? "theory" : "makeup";
    if (wk === "hol" || we === "hol") return (wk === "clin" || we === "clin") ? (wk === "clin" ? "clin-wk" : "clin-we") : "hol";
    if (wk === "clin" || wk === "cmk") return "clin-wk";
    if (we === "clin" || we === "cmk") return "clin-we";
    return "";
  }
  function dayKind(iso, c, sched) {
    if (c.days) return officialKind(iso, c, sched);
    const dow = new Date(iso + "T00:00:00").getDay(), wkday = dow >= 1 && dow <= 5, wkend = dow === 0 || dow === 6;
    if (st.program === "in_person") return iso >= c.start && iso <= (c.weekday_end || c.start) && wkday ? "class" : "";
    const theoryEnd = addDays(c.start, 20);
    if (iso >= c.start && iso <= theoryEnd) return wkday ? "theory" : "";
    const inWk = c.weekday_end && iso > theoryEnd && iso <= c.weekday_end && wkday, inWe = c.weekend_end && iso > theoryEnd && iso <= c.weekend_end && wkend;
    if (sched === "weekday") return inWk ? "clin" : ""; if (sched === "weekend") return inWe ? "clin" : "";
    return inWk ? "clin-wk" : inWe ? "clin-we" : "";
  }
  function drawCalendar() {
    const box = $("class-cal"); if (!box) return;
    const c = st.cohort; if (!c) { box.hidden = true; return; }
    const sched = st.program === "in_person" ? "weekday" : st.sched;
    // Theory and clinicals in different classes (or clinicals not chosen yet): theory days from the theory class,
    // clinical days from the clinical class, and only the months that have class days.
    const k = clinClass(), split = flex() && sched && (clinLater() || (k && k.id !== c.id));
    const kindOf = d => {
      if (!split) return dayKind(d, c, sched);
      if (d <= c.theory_end) { const x = dayKind(d, c, sched); return x === "theory" || x === "makeup" || x === "hol" ? x : ""; }
      if (clinLater() || !k.clin || !k.clin[sched] || d < k.clin[sched].start) return "";
      const x = dayKind(d, k, sched); return x === "theory" || x === "makeup" ? "" : x;
    };
    const end = split ? (clinLater() ? c.theory_end : (sched === "weekend" ? k.weekend_end : k.weekday_end))
      : st.program === "in_person" ? c.weekday_end : sched === "weekend" ? c.weekend_end : sched === "weekday" ? c.weekday_end : [c.weekday_end, c.weekend_end].filter(Boolean).sort().pop();
    // Every month from the start to the end date, one after another (no paging).
    let months = []; for (let d = new Date(c.start.slice(0, 7) + "-01T00:00:00"), lastM = (end || c.start).slice(0, 7); isoOf(d).slice(0, 7) <= lastM && months.length < 14; d.setMonth(d.getMonth() + 1)) months.push(isoOf(d).slice(0, 7));
    if (split) months = months.filter(ym => ym === c.start.slice(0, 7) || ym === (end || "").slice(0, 7) || [...Array(31)].some((_, i) => kindOf(`${ym}-${String(i + 1).padStart(2, "0")}`)));
    const ends = split ? [end] : st.program === "in_person" ? [c.weekday_end] : sched === "weekday" ? [c.weekday_end] : sched === "weekend" ? [c.weekend_end] : [c.weekday_end, c.weekend_end];
    const ip = st.program === "in_person";
    const label = { theory: ip ? "Theory (in person)" : "Online theory (Zoom)", makeup: "Theory make-up day", clin: ip ? "Clinical" : sched === "weekend" ? "Weekend clinicals" : "Weekday clinicals",
      cmk: "Clinical make-up day", hol: "Holiday, no class", "clin-wk": "Weekday clinicals", "clin-we": "Weekend clinicals", class: "In-person class day" };
    const seen = new Set();
    const month = ym => {
      const [y, m] = ym.split("-").map(Number), m1 = new Date(y, m - 1, 1), lead = (m1.getDay() + 6) % 7, n = new Date(y, m, 0).getDate();   // weeks start on Monday
      const cells = [...Array(lead)].map(() => `<span class="ccal-d blank" aria-hidden="true"></span>`).concat([...Array(n)].map((_, i) => {
        const d = `${ym}-${String(i + 1).padStart(2, "0")}`, k = kindOf(d), isStart = d === c.start, isEnd = ends.includes(d); if (k) seen.add(k);
        const tip = [isStart ? "First day" : "", isEnd ? "Last day" : "", label[k] || ""].filter(Boolean).join(" · ");
        return `<span class="ccal-d${k ? " k-" + k : ""}${isStart ? " start" : ""}${isEnd ? " end" : ""}" role="gridcell"${tip ? ` title="${esc(tip)}" aria-label="${esc(longDate(d) + ": " + tip)}"` : ""}>${i + 1}</span>`; }));
      return `<div class="ccal-month"><p class="ccal-mh">${esc(m1.toLocaleDateString("en-US", { month: "long", year: "numeric" }))}</p>
        <div class="ccal-grid" role="grid" aria-label="${esc(m1.toLocaleDateString("en-US", { month: "long", year: "numeric" }))}">${["M", "T", "W", "T", "F", "S", "S"].map(d => `<span class="ccal-wd" aria-hidden="true">${d}</span>`).join("")}${cells.join("")}</div></div>`;
    };
    box.hidden = false;
    const monthsHtml = months.map(month).join("");
    const keyOrder = ["theory", "makeup", "class", "clin", "clin-wk", "clin-we", "cmk", "hol"];
    box.innerHTML = `<div class="ccal-months">${monthsHtml}</div>
      <div class="ccal-key">${keyOrder.filter(k => seen.has(k)).map(k => `<span><i class="k-${k}"></i>${esc(label[k])}</span>`).join("")}
        <span><i class="k-start"></i>First / last day</span></div>
      <p class="hint ccal-note">${esc(longDate(c.start))} to ${end ? esc(longDate(end)) : "the end date"}${!sched && !ip ? ". Pick weekday or weekend below to see your clinical days" : ""}. ${c.days ? "Days are from the official CAL ACE class calendar." : "Exact clinical days are confirmed in your Welcome Letter."}</p>`;
  }
  function drawSummary() {
    const c = st.cohort, g = st.site, sched = st.program === "in_person" ? "weekday" : st.sched;
    $("s-start").textContent = c ? longDate(c.start) : "Not chosen";
    $("s-sched").textContent = st.program === "in_person" ? "Full-time, Mon–Fri" : sched ? (sched === "weekend" ? "Weekend (Sat–Sun)" : "Weekday (Mon–Fri)") : "Not chosen";
    $("s-site").textContent = g ? siteName(g) + (g.address ? ", " + g.address : g.city ? ", " + g.city : "") : "Not chosen";
    const k = clinClass(), end = clinLater() ? "" : k ? (sched === "weekend" ? k.weekend_end : k.weekday_end) : "";
    $("s-end").textContent = clinLater() ? "Depends on your clinical date" : end ? shortDate(end) : "—";
    if ($("s-clin-row")) $("s-clin-row").hidden = !flex();
    if ($("s-clin")) $("s-clin").textContent = clinLater() ? "You'll choose later" : st.clin && sched && st.clin.clin && st.clin.clin[sched] ? longDate(st.clin.clin[sched].start) : "Not chosen";
    const box = $("s-seats");
    if (g) { box.hidden = false; box.querySelector("i").style.width = Math.min(100, Math.round(g.taken / g.cap * 100)) + "%";
      box.querySelector("p").textContent = g.full ? "This group is full. You can join the waitlist." : `${seatsLeft(g)} of ${g.cap} seats left in this group`; }
    else box.hidden = true;
    drawFee(); drawConfirm(); save();
  }
  function feeFor() {
    if (!st.data) return null; const fees = st.data.fees;
    const regular = (fees.regular || fees.standard).amount;   // the normal fee ($200); only a promo code changes it
    if (st.promo && st.promo.fee != null) return { amount: st.promo.fee, regular, promo: st.promo.code };
    return { amount: regular, regular };
  }
  // Wording reviewed for CDPH (2026-12-13).
  function feeLine(f) {
    const was = f.promo && f.regular > f.amount ? `<s>${money(f.regular)}</s> ` : "", tag = f.promo ? ` <small>with ${esc(f.promo)}</small>` : "";
    return `Your ${was}<b>${money(f.amount)}</b>${tag} registration fee is due on or before Day 1 and is refundable on or before Day 1.`;
  }
  function drawFee() {
    const f = feeFor(); if (!f) { $("s-fee").innerHTML = ""; if ($("f-fee")) $("f-fee").textContent = "Loading the registration fee…"; return; }
    const line = feeLine(f);
    if (classKey()) $("conf-fee").innerHTML = line;
    $("s-fee").innerHTML = line;
    if ($("f-fee")) $("f-fee").innerHTML = line + (f.promo ? "" : " Have a promo code? Enter it below.");
  }

  // ---------- promo code (Billing & Payments → Promotions in strmera) ----------
  // Checked by the server; it's applied to the student when the registration is saved.
  st.promo = null;
  const promoCode = () => ($("promo_code") ? $("promo_code").value : "").toUpperCase().replace(/\s+/g, "");
  function promoShow(err) {
    const ok = $("promo-ok"), e = $("promo-err"), p = st.promo;
    ok.hidden = !p; e.classList.toggle("show", !!err); if (err) e.textContent = err;
    $("promo_code").closest(".f").classList.toggle("bad", !!err);
    $("promo-apply").textContent = p ? "Remove" : "Apply";
    if (p) ok.innerHTML = `<p><b>${esc(p.code)} applied</b> · ${esc(p.name)}</p>${p.description ? `<p class="hint">${esc(p.description)}</p>` : ""}${p.benefits.length ? `<ul>${p.benefits.map(b => `<li>${esc(b)}</li>`).join("")}</ul>` : ""}${p.ends_on ? `<p class="hint">Offer ends ${esc(longDate(p.ends_on))}.</p>` : ""}`;
    drawFee();
  }
  async function promoCheck(quiet) {
    const code = promoCode();
    if (!code) { st.promo = null; promoShow(); return true; }
    const b = $("promo-apply"); b.disabled = true; if (!quiet) b.textContent = "Checking…";
    try {
      const r = await fetch(API + "promo", { method: "POST", headers: { "Content-Type": "application/json", apikey: CFG.supabaseKey }, body: JSON.stringify({ code, program: st.program, cohort_id: st.cohort ? st.cohort.id : null }) });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(j.error || "We couldn't check that code. Please try again.");
      st.promo = j; $("promo_code").value = j.code; promoShow(); return true;
    } catch (err) { st.promo = null; promoShow(err.message); return false; }
    finally { b.disabled = false; }
  }
  $("promo-apply").onclick = () => { if (st.promo) { st.promo = null; $("promo_code").value = ""; promoShow(); $("promo_code").focus(); } else promoCheck(); };
  $("promo_code").addEventListener("keydown", e => { if (e.key === "Enter") { e.preventDefault(); if (!st.promo) promoCheck(); } });
  $("promo_code").addEventListener("input", () => { if (st.promo && promoCode() !== st.promo.code) { st.promo = null; promoShow(); } });
  // The fee can depend on the program and start date: check the code again when they change.
  const promoRecheck = () => { if (promoCode()) promoCheck(true); };

  // ---------- validation ----------
  const val = id => ($(id).value || "").trim();
  const digits = s => s.replace(/\D/g, "");
  function markBad(id, msg) { const el = $(id); const f = el && el.closest(".f"); if (f) { f.classList.add("bad"); if (msg) { const e = f.querySelector(".err"); if (e) e.textContent = msg; } } else { const e = $(id + "-err") || $(id); if (e) e.classList.add("show"); } }
  function markOk(id) { const el = $(id); const f = el && el.closest(".f"); if (f) f.classList.remove("bad"); const e = $(id + "-err") || (el && el.classList.contains("err") ? el : null); if (e) e.classList.remove("show"); }
  document.querySelectorAll("#form input, #form select").forEach(el => ["input", "change"].forEach(ev => el.addEventListener(ev, () => markOk(el.id))));
  function ageOn(dob, on) { const [y, m, d] = dob.split("-").map(Number), [Y, M, D] = on.split("-").map(Number); return Y - y - (M < m || (M === m && D < d) ? 1 : 0); }
  function minorNow() { const d = val("dob"); if (!d) return false; const a = ageOn(d, st.cohort ? st.cohort.start : (st.data ? st.data.today : new Date().toISOString().slice(0, 10))); return a >= 16 && a < 18; }
  $("dob").addEventListener("change", () => {
    const d = val("dob"), h = $("age-hint"); if (!d) { h.textContent = ""; $("guardian").hidden = true; return; }
    const a = ageOn(d, st.cohort ? st.cohort.start : new Date().toISOString().slice(0, 10));
    h.textContent = a < 16 ? `${a} years old. You must be at least 16 to enroll in the CNA program.` : a < 18 ? `${a} years old. You'll need a parent or guardian.` : "";
    h.style.color = a < 16 ? "var(--bad)" : ""; $("guardian").hidden = !minorNow();
  });
  // Common email typos: gmial.com, yahoo.con …
  const FIX = { "gmial.com": "gmail.com", "gmai.com": "gmail.com", "gmail.co": "gmail.com", "gmail.con": "gmail.com", "gamil.com": "gmail.com", "yahoo.con": "yahoo.com", "yaho.com": "yahoo.com", "hotmail.con": "hotmail.com", "outlook.con": "outlook.com", "icloud.con": "icloud.com" };
  $("email").addEventListener("blur", () => {
    const e = val("email").toLowerCase(), dom = e.split("@")[1], p = $("email-fix");
    if (dom && FIX[dom]) { const fixed = e.split("@")[0] + "@" + FIX[dom]; p.hidden = false; p.innerHTML = `Did you mean <button type="button" class="btn ghost" style="padding:2px 8px">${esc(fixed)}</button>?`; p.querySelector("button").onclick = () => { $("email").value = fixed; p.hidden = true; }; }
    else p.hidden = true;
  });
  const fmtPhone = el => el.addEventListener("blur", () => { const d = digits(el.value); if (d.length === 10) el.value = `(${d.slice(0, 3)}) ${d.slice(3, 6)}-${d.slice(6)}`; else if (d.length === 11 && d[0] === "1") el.value = `(${d.slice(1, 4)}) ${d.slice(4, 7)}-${d.slice(7)}`; });
  ["phone", "emergency_phone", "guardian_phone"].forEach(id => fmtPhone($(id)));
  document.querySelectorAll("[data-eye]").forEach(b => b.onclick = () => { const i = $(b.dataset.eye), show = i.type === "password"; i.type = show ? "text" : "password"; $("password2").type = i.type; b.textContent = show ? "Hide" : "Show"; });

  // The class part, used by the Confirm button and again when submitting.
  function checkClass(bad) {
    if (!st.cohort) bad("start-err");
    else if (st.program !== "in_person" && !st.sched) bad("sched-err");
    else if (flex() && !st.clin) bad("clin-err");
    else if (clinLater()) { /* no facility yet */ }
    else if (!st.site) bad("site-err");
    else { if (st.site.idylwood && !$("idylwood_ok").checked) bad("idylwood_ok"); if (st.site.full && !$("waitlist").checked) bad("waitlist"); }
  }
  function validate() {
    document.querySelectorAll("#form .f.bad").forEach(f => f.classList.remove("bad")); document.querySelectorAll("#form .err.show").forEach(e => e.classList.remove("show"));
    let first = null; const bad = (id, msg) => { markBad(id, msg); if (!first) first = $(id) || $(id + "-err"); };
    checkClass(bad);
    if (!first && !isConfirmed()) bad("conf-err");
    if (!val("first_name")) bad("first_name"); if (!val("last_name")) bad("last_name");
    const d = val("dob");
    if (!d) bad("dob", "Enter your date of birth.");
    else { const a = ageOn(d, st.cohort ? st.cohort.start : new Date().toISOString().slice(0, 10)); if (a < 16 || a > 100) bad("dob", "You must be at least 16 on the start date to enroll."); }
    if (minorNow()) {
      if (!val("guardian_name")) bad("guardian_name"); if (!val("guardian_relationship")) bad("guardian_relationship");
      if (digits(val("guardian_phone")).length < 10) bad("guardian_phone"); if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(val("guardian_email"))) bad("guardian_email");
      if (!$("guardian_ok").checked) bad("guardian_ok");
    }
    if (!$("has_ssn").checked) bad("has_ssn");
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(val("email"))) bad("email");
    if (digits(val("phone")).length < 10) bad("phone");
    if (val("address").length < 8) bad("address");
    if (!val("emergency_name")) bad("emergency_name"); if (digits(val("emergency_phone")).length < 10) bad("emergency_phone");
    if ($("password").value.length < 8) bad("password");
    else if ($("password").value !== $("password2").value) bad("password2");
    if (first) { first.scrollIntoView({ behavior: "smooth", block: "center" }); if (first.focus) setTimeout(() => first.focus({ preventScroll: true }), 300); }
    return !first;
  }

  // ---------- reading & math check (same 16 questions as before) ----------
  const TEST = [
    { h: "Part 1 · Words", p: "Choose the best answer for each question.", qs: [
      ['Which word means the opposite of "hot"?', ["Big", "Cold", "Fast", "Old"], 1],
      ['"She ___ a student." Which word completes the sentence?', ["are", "am", "is", "be"], 2],
      ['Which word means the same as "big"?', ["Small", "Large", "Thin", "Short"], 1]] },
    { h: "Part 2 · Sentences", p: "Read each sentence, then answer the question.", qs: [
      ['"The class starts at 9:00 in the morning." What time does the class start?', ["10:00", "12:00", "9:00", "5:00"], 2],
      ['"Please wash your hands before you touch a patient." What should you do before you touch a patient?', ["Open the window", "Turn off the light", "Eat lunch", "Wash your hands"], 3],
      ['"Do not eat or drink before the test." What is NOT allowed before the test?', ["Sleeping", "Walking", "Talking", "Eating and drinking"], 3]] },
    { h: "Part 3 · A short note", p: "Your class starts on Monday. In person: 7:30 AM in Room 103. Bring a blank ink pen and a notebook. Hybrid: join online on Zoom at 9:00 AM or 5:00 PM. Turn on your electronic device.", passage: true, qs: [
      ["What day does the class start?", ["Monday", "Tuesday", "Friday", "Sunday"], 0],
      ["What time does the in-person class start?", ["9:00 AM", "5:00 PM", "7:30 AM", "8:30 AM"], 2],
      ["Where is the in-person class?", ["Room 5", "Room 103", "Room 10", "Room 15"], 1],
      ["What should in-person students bring?", ["A blank ink pen and a notebook", "A phone and keys", "Lunch and water", "Nothing"], 0],
      ["What should hybrid students do?", ["Come to Room 103", "Join on Zoom and turn on their electronic device", "Call the school", "Stay home and say nothing"], 1]] },
    { h: "Part 4 · Basic math and measurement", p: "Read each question and choose the best answer.", qs: [
      ["One cup is 240 ml. How many ml is half a cup?", ["60 ml", "120 ml", "180 ml", "480 ml"], 1],
      ["A patient drinks 2 cups of liquid at breakfast. One cup is 240 ml. How many ml did she drink?", ["240 ml", "360 ml", "480 ml", "600 ml"], 2],
      ["A bottle has 500 ml. The patient drinks 200 ml. How many ml are left?", ["200 ml", "300 ml", "400 ml", "700 ml"], 1],
      ["A normal breathing rate (RR) is 12 to 20 breaths per minute. Which rate is in the normal range?", ["8", "14", "24", "30"], 1],
      ["A normal adult pulse is 60 to 100 beats per minute. Which pulse is in the normal range?", ["40", "72", "110", "130"], 1]] }];
  const TOTAL = TEST.reduce((t, p) => t + p.qs.length, 0);
  let built = false;
  function openCheck() {
    if (!built) {
      let n = 0;
      $("check-body").innerHTML = TEST.map((part, pi) => `<div class="part"><p class="part-h">${esc(part.h)}</p>${part.passage ? `<div class="passage">${esc(part.p)}</div>` : `<p class="hint">${esc(part.p)}</p>`}
        ${part.qs.map((q, qi) => { n++; return `<div class="q" role="radiogroup" aria-label="Question ${n}"><p>${n}. ${esc(q[0])}</p><div class="opts">${q[1].map((o, oi) => `<label><input type="radio" name="q${pi}_${qi}" value="${oi}"><span>${esc(o)}</span></label>`).join("")}</div></div>`; }).join("")}</div>`).join("");
      $("check-body").addEventListener("change", () => { const a = $("check-body").querySelectorAll("input:checked").length; $("check-count").textContent = `Answered ${a} of ${TOTAL}`; $("check-done").disabled = a < TOTAL; });
      Object.entries(saved.quiz || {}).forEach(([k, v]) => { const i = $("check-body").querySelector(`input[name="${k}"][value="${v}"]`); if (i) i.checked = true; });
      $("check-body").addEventListener("change", e => { if (e.target.name) { saved.quiz[e.target.name] = e.target.value; save(); } });
      $("check-body").dispatchEvent(new Event("change"));
      built = true;
    }
    $("check").hidden = false; document.body.style.overflow = "hidden"; $("check-body").scrollTop = 0;
    setTimeout(() => { const f = $("check-body").querySelector("input"); if (f) f.focus(); }, 50);
  }
  function closeCheck() { $("check").hidden = true; document.body.style.overflow = ""; }
  $("check-x").onclick = closeCheck;
  $("check").addEventListener("keydown", e => { if (e.key === "Escape") closeCheck(); });
  function score() { let ok = 0; TEST.forEach((p, pi) => p.qs.forEach((q, qi) => { const c = document.querySelector(`input[name="q${pi}_${qi}"]:checked`); if (c && +c.value === q[2]) ok++; })); return ok + "/" + TOTAL; }

  // ---------- submit ----------
  $("form").addEventListener("submit", async e => {
    e.preventDefault(); $("banner").hidden = true;
    if (!validate()) return;
    // A code typed but not applied yet: check it now. A wrong code stops here, so it can't be lost silently.
    if (promoCode() && (!st.promo || st.promo.code !== promoCode()) && !await promoCheck()) { $("promo_code").scrollIntoView({ behavior: "smooth", block: "center" }); $("promo_code").focus({ preventScroll: true }); return; }
    const b = $("submit"), label = b.textContent; b.disabled = true; b.textContent = "Checking seats…";
    const ok = await recheckSeats(); b.disabled = false; b.textContent = label;
    if (ok) openCheck();
  });
  $("check-done").onclick = async () => {
    const b = $("check-done"); b.disabled = true; b.textContent = "Saving your registration…";
    const minor = minorNow();
    const body = {
      program: st.program, company: val("company"),
      first_name: val("first_name"), last_name: val("last_name"), dob: val("dob"), gender: val("gender"), has_ssn: $("has_ssn").checked,
      guardian_name: minor ? val("guardian_name") : "", guardian_relationship: minor ? val("guardian_relationship") : "", guardian_phone: minor ? val("guardian_phone") : "", guardian_email: minor ? val("guardian_email") : "",
      email: val("email"), phone: val("phone"), ...($("text_consent") ? { text_consent: $("text_consent").checked } : {}), address: val("address"), referral: val("referral"),
      cohort_id: st.cohort.id, schedule: st.program === "in_person" ? "weekday" : st.sched, site_id: st.site ? st.site.site_id : null,
      ...(flex() ? { clinical_later: clinLater(), clinical_cohort_id: clinLater() ? null : clinClass().id } : {}),
      idylwood_ok: $("idylwood_ok").checked, waitlist: $("waitlist").checked,
      emergency_name: val("emergency_name"), emergency_phone: val("emergency_phone"), password: $("password").value, english_score: score(),
      promo_code: st.promo ? st.promo.code : "",
    };
    try {
      const r = await fetch(API + "submit", { method: "POST", headers: { "Content-Type": "application/json", apikey: CFG.supabaseKey }, body: JSON.stringify(body) });
      const j = await r.json().catch(() => ({}));
      if (!r.ok || !j.ok) throw new Error(j.error || "We couldn't save your registration. Please try again.");
      closeCheck(); forget(); showDone(j, body);
    } catch (err) {
      closeCheck(); b.disabled = false; b.textContent = "Finish & submit my registration";
      $("banner").hidden = false; $("banner").textContent = err.message;
      if (/already registered/i.test(err.message)) $("banner").insertAdjacentHTML("beforeend", ` <a href="https://portal.calacenursingacademy.com/student/">Sign in to your Student Portal</a> to pay or pick up where you left off. If you don't remember your password, choose Email me a code.`); $("banner").scrollIntoView({ behavior: "smooth", block: "center" });
      if (/start date|facility|seats|waitlist|clinical/i.test(err.message)) loadClasses();
    }
  };

  function showDone(j, body) {
    document.querySelector(".hero").hidden = true; $("main").hidden = true;
    const d = $("done"); d.hidden = false; window.scrollTo(0, 0);
    const prog = body.program === "in_person" ? "CNA In-Person" : "CNA Hybrid";
    const sched = body.program === "in_person" ? "Full-time, Mon–Fri" : body.schedule === "weekend" ? "Weekend (Sat–Sun)" : "Weekday (Mon–Fri)";
    const PORTAL_URL = "https://portal.calacenursingacademy.com/student/";   // the Student Portal; registration made their sign-in
    d.innerHTML = `<section class="card ok-card">
      <div class="ok-mark"><svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"><path d="m5 12.5 4.5 4.5L19 7.5"/></svg></div>
      <h2>${j.waitlist ? "You're on the waitlist" : "You're registered!"}</h2>
      <p>Thank you, ${esc(body.first_name)}. ${j.waitlist ? "Your group is full right now, so you're on its waitlist. The Registrar will contact you as soon as a seat opens." : `We saved your registration for the <b>${esc(prog)}</b> class starting <b>${esc(longDate(j.start))}</b>.`} The Registrar will contact you at <b>${esc(body.email)}</b> with next steps.</p>
      ${j.waitlist ? "" : `<div class="pay">
        <h3>Your student dashboard is ready</h3>
        <p class="hint">Sign in with ${esc(body.email)} and the password you just created to see your class, requirements and next steps.</p>
        <a class="btn primary big" href="${PORTAL_URL}">Proceed to Dashboard</a>
      </div>`}
      ${j.waitlist ? `<p class="hint" style="margin-top:16px">You can <a href="${PORTAL_URL}">sign in to your Student Portal</a> with ${esc(body.email)} and the password you just created to check your status.</p>` : ""}
      <p class="hint exam" style="margin-top:16px"><b>Credentia written and skills exams are scheduled separately.</b> Enrolling in a class does not reserve an exam appointment.</p>
      ${j.minor ? `<p class="hint" style="margin-top:16px">Because you're under 18, we'll contact your parent or guardian about the consent and waiver forms.</p>` : ""}
    </section>
    <aside class="card side"><p class="side-h">Your class</p><dl class="sum">
      <div><dt>Program</dt><dd>${esc(prog)}</dd></div><div><dt>${j.clinical ? "Theory starts" : "Start date"}</dt><dd>${esc(longDate(j.start))}</dd></div>
      ${j.clinical ? `<div><dt>Clinicals start</dt><dd>${j.clinical === "later" ? `You'll choose later<br><small>Finish by ${esc(shortDate(nextYear(j.start)))}</small>` : esc(longDate(j.clinical.start))}</dd></div>` : ""}
      <div><dt>Schedule</dt><dd>${esc(sched)}</dd></div>${j.site ? `<div><dt>${body.program === "in_person" ? "Location" : "Clinical facility"}</dt><dd>${esc(siteName({ site: j.site, city: j.city }))}${j.address ? `<br><small>${esc(j.address)}</small>` : ""}</dd></div>` : ""}
      ${j.end ? `<div><dt>Ends</dt><dd>${esc(shortDate(j.end))}</dd></div>` : ""}${body.promo_code ? `<div><dt>Promo code</dt><dd>${esc(body.promo_code)}</dd></div>` : ""}<div><dt>Status</dt><dd>${j.waitlist ? "Waitlist" : "Registered, fee due"}</dd></div></dl>
      <p class="side-h small">Next steps</p><ul class="next"><li>Pay your registration fee</li><li>Live Scan background clearance</li><li>TB test and physical exam</li><li>CDPH 283B form</li><li>OASYS Application number</li><li>Student orientation</li></ul></aside>`;
  }

  if (location.hostname === "localhost") window.__regDebug = { done: showDone };   // preview the confirmation without submitting

  // Put back what they had, then load the classes fresh. A link's program always wins. Its weekday/weekend only applies
  // when the link is opened, not on a refresh or Back, so a change made on the page is kept.
  (async () => {
    const back = NAV === "reload" || NAV === "back_forward", y = saved.y || 0;
    FIELDS.forEach(el => { const v = saved.fields[el.id]; if (v == null) return; if (el.type === "checkbox") el.checked = v === true; else el.value = v; });
    if (!st.program && saved.direct) st.program = saved.direct;
    const promo = saved.promo;
    await setProgram(st.program, back && saved.picks[st.program] ? "" : LINK_SCHED);
    if (val("dob")) $("dob").dispatchEvent(new Event("change"));
    if (promo) promoRecheck();
    if (back && y && ($("seat-note") || { hidden: true }).hidden) window.scrollTo(0, y);
    $("form").addEventListener("input", save); $("form").addEventListener("change", save);
    window.addEventListener("pagehide", save);
  })();
  // Back to a page the browser kept in memory: the choices are still there, but the seat counts are old.
  window.addEventListener("pageshow", e => { if (e.persisted && !finished && st.data && st.cohort) recheckSeats(); });
})();
