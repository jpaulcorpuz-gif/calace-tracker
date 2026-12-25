/* CAL ACE student dashboard. Signs in with Supabase Auth (its own storage key, so it never mixes with a staff session on
   the tracker) and gets everything from the "student" Edge Function, which only ever returns the signed-in student's data. */
(function () {
  "use strict";
  const CFG = window.CALACE_CONFIG || {};
  const BASE = (document.currentScript && document.currentScript.src || "").replace(/[^/]*$/, "");   // .../assets/
  const API = CFG.supabaseUrl + "/functions/v1/student/";
  const sb = window.supabase.createClient(CFG.supabaseUrl, CFG.supabaseKey, { auth: { storageKey: "calace-student-auth", persistSession: true, detectSessionInUrl: true } });
  const $ = id => document.getElementById(id), app = $("app");
  const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const unent = s => { const t = document.createElement("textarea"); t.innerHTML = String(s ?? ""); return t.value; };   // Gmail snippets are HTML-encoded
  const D = iso => new Date(iso + "T00:00:00");
  const longDate = iso => iso ? D(iso).toLocaleDateString("en-US", { weekday: "long", month: "long", day: "numeric", year: "numeric" }) : "";
  const shortDate = iso => iso ? D(iso).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" }) : "—";
  const money = n => "$" + Number(n || 0).toLocaleString("en-US", { minimumFractionDigits: Number(n) % 1 ? 2 : 0, maximumFractionDigits: 2 });
  const isoOf = d => d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0") + "-" + String(d.getDate()).padStart(2, "0");
  const dayDiff = (a, b) => Math.round((D(a) - D(b)) / 864e5);
  const icon = n => ({
    home: '<path d="M3.5 10.5 12 3.5l8.5 7V20a1 1 0 0 1-1 1H15v-6H9v6H4.5a1 1 0 0 1-1-1z"/>',
    lock: '<rect x="4.5" y="10.5" width="15" height="10" rx="2"/><path d="M8 10.5V7.5a4 4 0 0 1 8 0v3"/>',
    cal: '<rect x="3.5" y="5" width="17" height="15.5" rx="2.5"/><path d="M3.5 10h17M8 3v4M16 3v4"/>',
    pay: '<rect x="3" y="6" width="18" height="13" rx="2.5"/><path d="M3 10.5h18M7 15h4"/>',
    req: '<path d="M9 5h6M9 3h6a1 1 0 0 1 1 1v2H8V4a1 1 0 0 1 1-1z"/><path d="M8 5H6a1 1 0 0 0-1 1v14a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1V6a1 1 0 0 0-1-1h-2"/><path d="m9 13 2 2 4-4"/>',
    ann: '<path d="M4 10v4a1 1 0 0 0 1 1h2l5 4V5L7 9H5a1 1 0 0 0-1 1z"/><path d="M16 9a4 4 0 0 1 0 6M18.5 6.5a8 8 0 0 1 0 11"/>',
    user: '<circle cx="12" cy="8" r="4"/><path d="M4 21c0-4.4 3.6-8 8-8s8 3.6 8 8"/>',
    info: '<circle cx="12" cy="12" r="9"/><path d="M12 11v6M12 7.5v.5"/>',
    pin: '<path d="M12 21s-7-6.2-7-11.5A7 7 0 0 1 19 9.5C19 14.8 12 21 12 21z"/><circle cx="12" cy="9.5" r="2.6"/>',
    menu: '<path d="M4 6.5h16M4 12h16M4 17.5h16"/>', x: '<path d="M6 6l12 12M18 6 6 18"/>',
    bell: '<path d="M6 10a6 6 0 0 1 12 0c0 5 2 6.5 2 6.5H4S6 15 6 10z"/><path d="M10 20a2.2 2.2 0 0 0 4 0"/>',
    clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5.5l3.5 2"/>',
    check: '<path d="m5 12.5 4.5 4.5L19 7.5"/>',
    up: '<path d="M12 16V4M7 9l5-5 5 5M5 20h14"/>',
    down: '<path d="M12 4v12M7 11l5 5 5-5M5 20h14"/>',
    link: '<path d="M10 14a4 4 0 0 0 5.66 0l3-3a4 4 0 0 0-5.66-5.66l-1 1"/><path d="M14 10a4 4 0 0 0-5.66 0l-3 3a4 4 0 0 0 5.66 5.66l1-1"/>',
    book: '<path d="M5 4h11a3 3 0 0 1 3 3v13H8a3 3 0 0 1-3-3z"/><path d="M5 17a3 3 0 0 1 3-3h11"/>',
    folder: '<path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/>',
    slides: '<rect x="3" y="4" width="18" height="12" rx="1.5"/><path d="M12 16v4M8 20h8"/>',
    quiz: '<path d="M9 5h6M9 3h6a1 1 0 0 1 1 1v2H8V4a1 1 0 0 1 1-1z"/><path d="M8 5H6a1 1 0 0 0-1 1v14a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1V6a1 1 0 0 0-1-1h-2"/><path d="M9 12h6M9 16h4"/>',
    grad: '<path d="M2 9l10-5 10 5-10 5z"/><path d="M6 11v5c3 2 9 2 12 0v-5"/>',
    review: '<path d="M4 5h6a2 2 0 0 1 2 2v13a2 2 0 0 0-2-2H4z"/><path d="M20 5h-6a2 2 0 0 0-2 2v13a2 2 0 0 1 2-2h6z"/>',
    play: '<circle cx="12" cy="12" r="9"/><path d="M10 8.5v7l6-3.5z"/>',
    mail: '<rect x="3" y="5" width="18" height="14" rx="2"/><path d="m3 7 9 6 9-6"/>',
    clip: '<path d="M20 11.5 12 19.5a5 5 0 0 1-7-7l8.5-8.5a3.5 3.5 0 0 1 5 5L10 17.5a2 2 0 0 1-3-3L15 7"/>',
    chat: '<path d="M20 12a8 8 0 0 1-11.6 7.1L4 20.5l1.4-4.2A8 8 0 1 1 20 12z"/><path d="M8.5 11h7M8.5 14.5h4.5"/>',
    smile: '<circle cx="12" cy="12" r="9"/><path d="M8.5 14.5a4.5 4.5 0 0 0 7 0M9 9.5v.5M15 9.5v.5"/>',
    people: '<circle cx="9" cy="8" r="3.2"/><path d="M3 20c0-3.3 2.7-6 6-6s6 2.7 6 6"/><circle cx="17" cy="9" r="2.4"/><path d="M16 14.2c2.8.3 5 2.6 5 5.8"/>'
  }[n] || "");
  const svg = (n, cls) => `<svg class="${cls || "ic"}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${icon(n)}</svg>`;
  function toast(msg) { let t = $("toast"); if (!t) { t = document.createElement("div"); t.id = "toast"; t.className = "toast"; t.setAttribute("role", "status"); document.body.appendChild(t); }
    t.textContent = msg; t.classList.add("on"); clearTimeout(t._h); t._h = setTimeout(() => t.classList.remove("on"), 4200); }

  const KIND = { theory: ["Theory", "k-theory"], makeup: ["Theory make-up", "k-makeup"], clin: ["Clinical", "k-clin"], cmk: ["Clinical make-up", "k-cmk"], hol: ["Holiday, no class", "k-hol"] };
  let DATA = null, TAB = (location.hash || "").slice(1) || "home";

  async function api(path, opts = {}) {
    const { data } = await sb.auth.getSession();
    const r = await fetch((/^https?:/.test(path) ? "" : API) + path, { ...opts, headers: { "Content-Type": "application/json", apikey: CFG.supabaseKey, ...(data.session ? { Authorization: "Bearer " + data.session.access_token } : {}), ...(opts.headers || {}) } });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) { const e = new Error(j.error || "Something went wrong. Please try again."); e.status = r.status; throw e; }
    return j;
  }

  // A staff member opened this dashboard with the master password (this browser tab only).
  function staffView() { try { return sessionStorage.getItem("calace.staffView"); } catch (_) { return null; } }

  // ---------------------------------------------------------------- sign in
  function signIn(msg) {
    try { sessionStorage.removeItem("calace.staffView"); } catch (_) {}
    $("who").hidden = true; $("signout").hidden = true; lookOff();
    app.innerHTML = `<section class="auth"><div class="auth-card card">
      <img src="${BASE}brand/emblem.png" alt="" width="56" height="56" class="auth-logo">
      <h1>Welcome to your student dashboard</h1>
      <p class="muted">Your class calendar, lessons, payments, requirements, chat and school email in one place.</p>
      ${msg ? `<p class="note">${esc(msg)}</p>` : ""}
      <div class="seg2" role="tablist"><button type="button" role="tab" data-mode="pw" aria-selected="true">Password</button><button type="button" role="tab" data-mode="code" aria-selected="false">Email me a code</button></div>
      <form id="af" novalidate>
        <label for="a-email">Email</label><input id="a-email" type="email" autocomplete="email" required>
        <div id="pw-box"><label for="a-pw">Password</label><input id="a-pw" type="password" autocomplete="current-password"></div>
        <div id="code-box" hidden><label for="a-code">Code from your email</label><input id="a-code" inputmode="numeric" autocomplete="one-time-code" maxlength="16"></div>
        <div id="staff-box" hidden><label for="a-staff">Your staff email</label><input id="a-staff" type="email" autocomplete="username">
          <label for="a-master">Master password</label><input id="a-master" type="password" autocomplete="off"></div>
        <p class="err" id="a-err" hidden></p>
        <button class="btn primary big" type="submit" id="a-go">Sign in</button>
      </form>
      <p class="small muted" id="a-help">First time here, or forgot your password? Choose <b>Email me a code</b>. Use the email you registered with.</p>
      <p class="small muted staff-link"><button type="button" class="linkbtn" id="a-stafft">CAL ACE staff: open a student's dashboard</button></p>
    </div></section>`;
    let mode = "pw", sent = false;
    const setMode = m => { mode = m; sent = false; document.querySelectorAll("[data-mode]").forEach(b => b.setAttribute("aria-selected", String(b.dataset.mode === m)));
      $("pw-box").hidden = m !== "pw"; $("code-box").hidden = true; $("staff-box").hidden = m !== "staff"; $("a-go").textContent = m === "code" ? "Send me a code" : m === "staff" ? "Open dashboard" : "Sign in"; $("a-err").hidden = true;
      document.querySelector('label[for="a-email"]').textContent = m === "staff" ? "Student's email" : "Email";
      $("a-help").innerHTML = m === "staff" ? "Staff only. Sign in with the student's email, your staff email and the master password from an admin. Every sign-in is logged in the tracker." : "First time here, or forgot your password? Choose <b>Email me a code</b>. Use the email you registered with.";
      $("a-stafft").textContent = m === "staff" ? "Back to student sign-in" : "CAL ACE staff: open a student's dashboard"; };
    $("a-stafft").onclick = () => setMode(mode === "staff" ? "pw" : "staff");
    document.querySelectorAll("[data-mode]").forEach(b => b.onclick = () => setMode(b.dataset.mode));
    const fail = m => { $("a-err").hidden = false; $("a-err").textContent = m; };
    $("af").onsubmit = async e => {
      e.preventDefault(); $("a-err").hidden = true;
      const email = $("a-email").value.trim().toLowerCase(), go = $("a-go");
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) return fail("Enter the email you registered with.");
      go.disabled = true;
      try {
        if (mode === "staff") {
          go.textContent = "Opening…";
          const r = await api("master", { method: "POST", body: JSON.stringify({ email, staff_email: $("a-staff").value.trim().toLowerCase(), password: $("a-master").value }) });
          const { error } = await sb.auth.verifyOtp({ token_hash: r.token_hash, type: "magiclink" });
          if (error) throw new Error("Couldn't open the dashboard. Please try again.");
          try { sessionStorage.setItem("calace.staffView", r.staff || "Staff"); } catch (_) {}
          await load();
        } else if (mode === "pw") {
          const { error } = await sb.auth.signInWithPassword({ email, password: $("a-pw").value });
          if (error) throw new Error(/invalid/i.test(error.message) ? "That email and password don't match. If you haven't set a password yet, choose Email me a code." : error.message);
          await load();
        } else if (!sent) {
          go.textContent = "Sending…";
          const r = await api("start", { method: "POST", body: JSON.stringify({ email }) });
          if (r.mode === "supabase") { const { error } = await sb.auth.signInWithOtp({ email, options: { shouldCreateUser: false, emailRedirectTo: location.href.split("#")[0] } }); if (error) throw new Error(/rate|too many/i.test(error.message) ? "Too many codes were sent. Wait a few minutes and try again." : error.message); }
          sent = true; $("code-box").hidden = false; $("a-code").focus(); go.textContent = "Sign in";
          $("a-help").innerHTML = `If <b>${esc(email)}</b> is registered with us, a sign-in code is on its way. Check your inbox and spam folder${r.mode === "supabase" ? " (the email may have a sign-in link instead; clicking it works too)" : ""}. No email after a few minutes? Text us at (408) 256-1347.`;
        } else {
          const token = $("a-code").value.replace(/\D/g, "");
          if (token.length < 6) throw new Error("Enter the full code from the email.");
          const { error } = await sb.auth.verifyOtp({ email, token, type: "email" });
          if (error) throw new Error(/expired|invalid/i.test(error.message) ? "That code didn't work or has expired. Send a new one." : error.message);
          await load(true);
        }
      } catch (err) { fail(err.message); go.textContent = mode === "staff" ? "Open dashboard" : mode === "pw" ? "Sign in" : sent ? "Sign in" : "Send me a code"; }
      go.disabled = false;
    };
  }

  // ---------------------------------------------------------------- load + layout
  async function load(fromCode) {
    const { data } = await sb.auth.getSession();
    if (!data.session) return signIn();
    app.innerHTML = `<div class="boot">Loading your dashboard…</div>`;
    try { DATA = await api("me"); }
    catch (e) { if (e.status === 401) { await sb.auth.signOut(); return signIn("Please sign in again."); } if (e.status === 404) { await sb.auth.signOut(); return signIn(e.message); }
      app.innerHTML = `<div class="boot">${esc(e.message)} <button class="btn ghost sm" onclick="location.reload()">Try again</button></div>`; return; }
    $("who").hidden = false; $("who").textContent = DATA.student.first_name + " " + DATA.student.last_name; $("signout").hidden = false;
    if (TAB === "room") TAB = "lms";   // the classroom used to be its own tab
    const want = TAB; layout(); startChat(); if (newLook()) { mailCount().then(bell); bellBill(); if (want === "chat") openChat(); } else mailCount(); loadRoom();
    if (fromCode) { const u = (await sb.auth.getUser()).data.user; if (u && !(u.user_metadata && u.user_metadata.has_password)) { TAB = "profile"; layout(); toast("You're signed in. Set a password below so next time you can sign in without a code."); } }
  }
  const TABS = [["home", "Home", "home"], ["calendar", "Calendar", "cal"], ["attendance", "Attendance", "check"], ["payments", "Billing", "pay"], ["requirements", "Requirements", "req"], ["announcements", "Announcements", "ann"], ["profile", "My info", "user"], ["clinical", "Clinical info", "info"], ["lms", "Learning Management System", "book"], ["chat", "Chat", "chat"], ["inbox", "Inbox", "mail"]];
  function layout() {
    if (CHAT.on && window.CalaceChat) { CalaceChat.unmount(); CHAT.on = false; }
    // Withdrawn or dropped students don't get the Attendance, LMS or Chat tabs.
    const nl = newLook(), tabs = TABS.filter(([k]) => !(nl && k === "chat") && ((k !== "attendance" && k !== "lms" && k !== "chat") || !(DATA && DATA.student && DATA.student.withdrawn)));
    if (!tabs.some(t => t[0] === TAB)) TAB = "home";
    if (CHAT.dock) CHAT.dock.show(TAB !== "chat");   // the full page replaces the corner box
    const unread = (DATA.announcements || []).length;
    const sv = staffView();
    if (nl) return sideLayout(tabs, unread, sv);
    app.innerHTML = (sv ? `<p class="staff-view">Staff view (${esc(sv)}): you're seeing ${esc(DATA.student.first_name)}'s dashboard. Changes you make are saved to their record. Sign out when you're done.</p>` : "") + `<div class="shell"><nav class="nav" aria-label="Dashboard">${tabs.map(([k, l, ic]) => `<button type="button" data-tab="${k}" aria-current="${TAB === k}">${svg(ic)}<span>${l}</span>${k === "announcements" && unread ? `<i class="dot">${unread}</i>` : k === "chat" && CHAT.n ? `<i class="dot">${CHAT.n}</i>` : k === "inbox" && MAIL.n ? `<i class="dot">${MAIL.n}</i>` : ""}</button>`).join("")}</nav>
      <section class="pane" id="pane"></section></div>`;
    document.querySelectorAll("[data-tab]").forEach(b => b.onclick = () => go(b.dataset.tab));
    showTab();
    const cur = document.querySelector('.nav [aria-current="true"]'); if (cur && cur.scrollIntoView) cur.scrollIntoView({ block: "nearest", inline: "center" });
  }
  const showTab = () => { ({ home, calendar, attendance, payments, requirements, announcements, profile, clinical, lms, chat, inbox })[TAB](); };

  // ---------------------------------------------------------------- the new menu and bell (Look and messages). Only when the student function sends look: true.
  const newLook = () => !!(DATA && DATA.look === true);
  const SIDE = [["", ["home", "inbox"]], ["My class", ["calendar", "attendance", "lms", "clinical"]], ["My account", ["payments", "requirements", "announcements", "profile"]]];
  const phone = matchMedia("(max-width:860px)");
  function sideLayout(tabs, unread, sv) {
    document.body.classList.add("nl"); topButtons();
    const by = new Map(tabs.map(t => [t[0], t]));
    const btn = ([k, l, ic]) => `<button type="button" data-tab="${k}" aria-current="${TAB === k}">${svg(ic)}<span>${l}</span>${k === "announcements" && unread ? `<i class="dot">${unread}</i>` : k === "inbox" && MAIL.n ? `<i class="dot">${MAIL.n}</i>` : ""}</button>`;
    app.innerHTML = `<div class="shell"><div class="side-back" id="side-back"></div><nav class="nav" id="side" aria-label="Dashboard"><div class="side-top"><b>${esc(DATA.student.first_name + " " + DATA.student.last_name)}</b><button type="button" class="top-ib" id="side-x" aria-label="Close menu">${svg("x")}</button></div>
      ${SIDE.map(([g, ks]) => { const l = ks.map(k => by.get(k)).filter(Boolean); return l.length ? (g ? `<p class="side-g">${g}</p>` : "") + l.map(btn).join("") : ""; }).join("")}</nav>
      <div class="side-main">${sv ? `<p class="staff-view">Staff view (${esc(sv)}): you're seeing ${esc(DATA.student.first_name)}'s dashboard. Changes you make are saved to their record. Sign out when you're done.</p>` : ""}<section class="pane" id="pane"></section></div></div>`;
    document.querySelectorAll("#side [data-tab]").forEach(b => b.onclick = () => { drawer(false); go(b.dataset.tab); });
    $("side-x").onclick = () => drawer(false, true); $("side-back").onclick = () => drawer(false, true);
    drawer(false); showTab(); bell();
  }
  function drawer(on, back) {
    document.body.classList.toggle("side-open", on); const m = $("menu-btn"); if (m) m.setAttribute("aria-expanded", String(on));
    if (on) { bellClose(); $("side-x").focus(); } else if (back && m) m.focus();
  }
  function topButtons() {
    if ($("menu-btn")) return;
    const m = document.createElement("button"); m.type = "button"; m.id = "menu-btn"; m.className = "top-ib"; m.setAttribute("aria-label", "Open menu"); m.setAttribute("aria-expanded", "false"); m.setAttribute("aria-controls", "side"); m.innerHTML = svg("menu");
    m.onclick = () => drawer(true); document.querySelector(".top-in").prepend(m);
    const b = document.createElement("button"); b.type = "button"; b.id = "bell"; b.className = "top-ib"; b.setAttribute("aria-haspopup", "dialog"); b.onclick = e => { e.stopPropagation(); BELL.open ? bellClose() : bellOpen(); };
    $("signout").before(b);
  }
  function lookOff() { document.body.classList.remove("nl", "side-open"); bellClose(); ["menu-btn", "bell"].forEach(i => { const e = $(i); if (e) e.remove(); }); BELL.bill = null; }
  // What needs the student's attention: their own billing dates, quizzes, announcements, released certificate and new school email.
  const BELL = { open: false, bill: null, at: Date.now(), before: null };
  const seenKey = () => "calace.student.bell." + DATA.student.email;
  const bellSeen = () => { try { return new Set(JSON.parse(localStorage.getItem(seenKey()) || "[]")); } catch (e) { return new Set(); } };
  const dueWord = n => n < 0 ? "Past due" : n === 0 ? "Due today" : n === 1 ? "Due tomorrow" : `Due in ${n} days`;
  function bellItems() {
    const t = DATA.today, out = [], b = BELL.bill, add = (k, ic, title, sub, warn, act) => out.push({ k, ic, title, sub, warn, act });
    if (DATA.cert_283b && DATA.cert_283b.released) add("cert:" + DATA.cert_283b.released_at, "grad", "Your 283B is ready", "Download your school-signed 283B", false, () => go("requirements"));
    if (b) {
      (b.schedule || []).filter(x => x.open > 0 && x.due && x.status !== "paid" && x.status !== "pending" && dayDiff(x.due, t) <= 7).forEach(x => { const late = x.due < t;
        add(`pay:${x.key}:${x.due}:${late ? "late" : "soon"}`, "pay", `${x.label}: ${money2(x.open)}`, `${dueWord(dayDiff(x.due, t))} · ${shortDate(x.due)}`, late, () => { BTAB = "pay"; go("payments"); }); });
      (b.links || []).forEach(l => add("link:" + l.url, "pay", "Payment request: " + money2(l.amount), l.description + (l.due_date ? " · due " + shortDate(l.due_date) : ""), !!l.due_date && l.due_date < t, () => { BTAB = "pay"; go("payments"); }));
    }
    (DATA.quizzes || []).filter(q => q.official == null && q.due_at && (q.overdue || Date.parse(q.due_at) - Date.now() < 7 * 864e5)).forEach(q =>
      add(`quiz:${q.id}:${q.due_at}:${q.overdue ? "late" : "soon"}`, "quiz", q.title, (q.overdue ? "Past due · was due " : "Due ") + new Date(q.due_at).toLocaleString("en-US", { timeZone: "America/Los_Angeles", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }), q.overdue, () => { LMSV = "quizzes"; go("lms"); }));
    if (MAIL.n) add("mail:" + MAIL.n, "mail", MAIL.n === 1 ? "1 new email from CAL ACE" : `${MAIL.n} new emails from CAL ACE`, "Open your Inbox", false, () => { MAIL.box = "inbox"; MAIL.open = null; MAIL.openErr = ""; MAIL.writing = false; go("inbox"); });
    (DATA.announcements || []).forEach(a => add("ann:" + a.id, "ann", a.title, "Announcement · " + shortDate(a.date), false, () => go("announcements")));
    return out;
  }
  function bell() {
    const b = $("bell"); if (!b || !DATA) return;
    const seen = bellSeen(), n = bellItems().filter(x => !seen.has(x.k)).length;
    b.innerHTML = svg("bell") + (n ? `<i class="dot">${n > 99 ? "99+" : n}</i>` : ""); b.setAttribute("aria-label", n ? `Notifications, ${n} new` : "Notifications"); b.setAttribute("aria-expanded", String(BELL.open));
    if (BELL.open) bellPanel();
  }
  function bellOpen() {
    BELL.open = true; BELL.before = bellSeen();
    try { localStorage.setItem(seenKey(), JSON.stringify(bellItems().map(x => x.k))); } catch (e) {}   // only what's still listed, so it never grows
    bell(); const p = $("bell-pop"), f = p && p.querySelector("button"); if (f) f.focus();
  }
  function bellClose() { if (!BELL.open) return; BELL.open = false; const p = $("bell-pop"); if (p) p.remove(); bell(); }
  function bellPanel() {
    let p = $("bell-pop"); if (!p) { p = document.createElement("div"); p.id = "bell-pop"; p.className = "bell-pop"; p.setAttribute("role", "dialog"); p.setAttribute("aria-label", "Notifications"); document.querySelector(".top-in").appendChild(p); }
    const l = bellItems();
    p.innerHTML = `<h2>Notifications</h2>${l.length ? l.map((x, i) => `<button type="button" class="bell-i${BELL.before.has(x.k) ? "" : " new"}${x.warn ? " warn" : ""}" data-i="${i}">${svg(x.ic)}<span><b>${esc(x.title)}</b><small>${esc(x.sub)}</small></span></button>`).join("") : `<p class="muted">Nothing needs your attention right now.</p>`}`;
    p.querySelectorAll("[data-i]").forEach(b => b.onclick = () => { bellClose(); l[+b.dataset.i].act(); });
  }
  async function bellBill() { try { BELL.bill = await bapi("account"); bell(); } catch (e) {} }
  // Coming back to the page after a while: look again, without redrawing what the student is doing.
  async function bellRefresh() {
    if (!newLook() || document.visibilityState !== "visible" || Date.now() - BELL.at < 5 * 60e3) return; BELL.at = Date.now();
    try { const d = await api("me"); if (!newLook()) return; ["announcements", "quizzes", "cert_283b", "today"].forEach(k => { DATA[k] = d[k]; }); } catch (e) { return; }
    mailCount().then(bell); bellBill();
  }
  document.addEventListener("visibilitychange", bellRefresh); setInterval(bellRefresh, 60e3);
  document.addEventListener("click", e => { if (BELL.open && !e.target.closest("#bell-pop")) bellClose(); });
  document.addEventListener("keydown", e => { if (e.key !== "Escape") return; if (BELL.open) { bellClose(); $("bell").focus(); } else if (document.body.classList.contains("side-open")) drawer(false, true);
    });
  phone.addEventListener("change", () => { if (document.body.classList.contains("side-open")) drawer(false); });
  function openChat() { if (staffView()) return toast("Chat is off in staff view."); if (CHAT.dock) CalaceChat.openDock(); else toast("Chat isn't available right now."); }

  function go(t) { if (t === "room") t = "lms"; if (t === "chat" && newLook()) return openChat(); TAB = t; history.replaceState(null, "", "#" + t); layout(); window.scrollTo({ top: 0, behavior: "smooth" }); }
  const pane = html => { $("pane").innerHTML = html; $("pane").querySelectorAll("[data-go]").forEach(b => b.onclick = () => go(b.dataset.go)); };

  // ---------------------------------------------------------------- chat (assets/chat.js, shared with the tracker)
  const CHAT = { started: false, on: false, n: 0, title: document.title };
  function startChat() {
    if (CHAT.started || !window.CalaceChat || (DATA.student && DATA.student.withdrawn)) return;
    CHAT.started = true;
    const sv = staffView();
    CalaceChat.init({ sb, readOnly: sv ? "Chat is off in staff view so nobody sends messages as this student. To message them, open Chat in the tracker." : "", onUnread: n => {
      CHAT.n = n; document.title = n ? `(${n}) ${CHAT.title}` : CHAT.title;
      const b = document.querySelector('.nav [data-tab="chat"]'); if (!b) return;
      let d = b.querySelector(".dot"); if (!n) { if (d) d.remove(); return; }
      if (!d) { d = document.createElement("i"); d.className = "dot"; b.appendChild(d); } d.textContent = n;
    } });
    // The corner chat box, on every tab except Chat itself. Not in staff view, where Chat is off.
    if (!sv && CalaceChat.dock) { const el = document.createElement("div"); document.body.appendChild(el); CHAT.dock = CalaceChat.dock(el, { toast, openFull: newLook() ? null : () => go("chat") }); CHAT.dock.show(TAB !== "chat"); }
  }
  function chat() {
    pane(`<div class="chat-host" id="chat-host"></div>`);
    if (!window.CalaceChat) { $("chat-host").innerHTML = `<div class="card"><p class="muted">Chat didn't load. Reload the page and try again.</p></div>`; return; }
    startChat(); CalaceChat.mount($("chat-host")); CHAT.on = true;
  }

  // ---------------------------------------------------------------- inbox: email between the student and the school mailbox
  // Students see only the emails the school exchanged with them. What they write lands in the school mailbox.
  const MAIL_API = CFG.supabaseUrl + "/functions/v1/inbox/";
  const MAIL = { n: 0, list: null, err: "", open: null, openErr: "", writing: false, busy: false, box: "inbox" };
  const mailDate = iso => { const d = new Date(iso), now = new Date(); return d.toDateString() === now.toDateString() ? d.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" }) : d.toLocaleDateString([], { month: "short", day: "numeric", ...(d.getFullYear() === now.getFullYear() ? {} : { year: "numeric" }) }); };
  const mailLong = iso => new Date(iso).toLocaleString([], { weekday: "short", month: "short", day: "numeric", year: "numeric", hour: "numeric", minute: "2-digit" });
  function mailDot() {
    bell(); const b = document.querySelector('.nav [data-tab="inbox"]'); if (!b) return;
    let d = b.querySelector(".dot"); if (!MAIL.n) { if (d) d.remove(); return; }
    if (!d) { d = document.createElement("i"); d.className = "dot"; b.appendChild(d); } d.textContent = MAIL.n;
  }
  async function mailCount() { try { MAIL.n = (await api(MAIL_API + "s-count")).unread || 0; } catch (e) { MAIL.n = 0; } mailDot(); }
  async function mailLoad() {
    try { const r = await api(MAIL_API + "s-list"); MAIL.list = r.threads || []; MAIL.err = ""; }
    catch (e) { MAIL.list = MAIL.list || []; MAIL.err = e.message; }
    if (TAB === "inbox" && !MAIL.open) inbox();
  }
  function inbox() {
    const sv = staffView();
    if (MAIL.open || MAIL.openErr) return mailThread();
    if (MAIL.writing) return mailWrite();
    if (!MAIL.list) { pane(`<div class="card"><h2>Inbox</h2><p class="muted">Loading your email…</p></div>`); mailLoad(); return; }
    // Sent has its own list in the new look: conversations the student has written in.
    const nl = newLook(), sent = nl && MAIL.box === "sent", list = !nl ? MAIL.list : MAIL.list.filter(t => sent ? t.mine : t.theirs !== false);
    pane(`<div class="card"><div class="mail-head"><div><h2>Inbox</h2><p class="muted">Email between you and CAL ACE. Your messages go to the school office.</p></div>
        ${sv ? "" : `<button class="btn primary" type="button" id="mail-new">${svg("mail")}Write to CAL ACE</button>`}</div>
      ${nl ? `<div class="seg2 mail-tabs" role="group" aria-label="Mailbox"><button type="button" data-mbox="inbox" aria-selected="${!sent}" aria-pressed="${!sent}">Inbox${MAIL.n ? ` (${MAIL.n})` : ""}</button><button type="button" data-mbox="sent" aria-selected="${sent}" aria-pressed="${sent}">Sent</button></div>` : ""}
      ${MAIL.err ? `<p class="err">${esc(MAIL.err)}</p>` : ""}
      ${list.length ? `<ul class="mail-list">${list.map(t => `<li><button type="button" class="mail-row${t.unread ? " new" : ""}" data-mail="${esc(t.id)}">
          <span class="mail-who">${esc(sent ? "To CAL ACE" : t.who)}${t.count > 1 ? ` <small>${t.count}</small>` : ""}</span><time>${esc(mailDate(t.date))}</time>
          <b class="mail-subj">${esc(t.subject)}</b><span class="mail-snip">${esc(unent(t.snippet))}</span></button></li>`).join("")}</ul>`
        : !MAIL.err ? `<p class="muted mail-none">${sent ? "You haven't sent CAL ACE an email yet." : "No emails with CAL ACE yet."}</p>` : ""}</div>`);
    $("pane").querySelectorAll("[data-mbox]").forEach(b => b.onclick = () => { MAIL.box = b.dataset.mbox; inbox(); });
    const n = $("mail-new"); if (n) n.onclick = () => { MAIL.writing = true; inbox(); };
    $("pane").querySelectorAll("[data-mail]").forEach(b => b.onclick = () => mailOpen(b.dataset.mail));
  }
  async function mailOpen(id) {
    MAIL.open = null; MAIL.openErr = ""; MAIL.openId = id;
    pane(`<div class="card"><p class="muted">Loading…</p></div>`);
    try {
      MAIL.open = await api(MAIL_API + "s-thread", { method: "POST", body: JSON.stringify({ id, peek: !!staffView() }) });
      const t = (MAIL.list || []).find(x => x.id === id); if (t && t.unread && !staffView()) { t.unread = false; MAIL.n = Math.max(0, MAIL.n - 1); mailDot(); }
    } catch (e) { MAIL.openErr = e.message; }
    if (TAB === "inbox") mailThread();
  }
  function mailFrame(f, html) {
    const csp = `<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src https: http: data:; style-src 'unsafe-inline' https:; font-src https: data:">`;
    f.srcdoc = `<!doctype html><html><head><meta charset="utf-8">${csp}<base target="_blank"><style>body{margin:0;padding:1px 0;font:15px/1.55 Arial,sans-serif;color:#1e252d;overflow-wrap:anywhere}img{max-width:100%;height:auto}blockquote{margin:0 0 0 .6em;padding-left:.8em;border-left:2px solid #ccc;color:#555}</style></head><body>${html}</body></html>`;
    f.onload = () => { try { const d = f.contentDocument, fit = () => { f.style.height = Math.min(Math.max(d.body.scrollHeight + 4, 40), 6000) + "px"; }; fit(); setTimeout(fit, 400); d.querySelectorAll("img").forEach(i => i.addEventListener("load", fit)); } catch (e) { f.style.height = "420px"; } };
  }
  function mailThread() {
    const back = `<button class="btn ghost sm" type="button" id="mail-back">‹ All email</button>`;
    if (MAIL.openErr) { pane(`<div class="card">${back}<p class="err">${esc(MAIL.openErr)}</p></div>`); $("mail-back").onclick = mailBack; return; }
    const o = MAIL.open, sv = staffView();
    pane(`<div class="card mail-thread">${back}<h2>${esc(o.subject)}</h2>
      ${o.messages.map((m, i) => `<article class="mail-msg${m.mine ? " mine" : ""}"><header><b>${esc(m.from)}</b><time>${esc(mailLong(m.date))}</time></header>
        ${m.html ? `<iframe class="mail-frame" sandbox="allow-same-origin allow-popups allow-popups-to-escape-sandbox" data-i="${i}" title="Email from ${esc(m.from)}"></iframe>` : `<div class="mail-text">${esc(m.text || "").replace(/\bhttps?:\/\/[^\s<]+[^\s<.,;:!?)\]'"]/g, u => `<a href="${u}" target="_blank" rel="noopener noreferrer">${u}</a>`).replace(/\n/g, "<br>")}</div>`}
        ${m.atts.length ? `<div class="mail-atts">${m.atts.map(a => `<button type="button" class="mail-att" data-msg="${esc(m.id)}" data-att="${esc(a.id)}" data-name="${esc(a.name)}" data-type="${esc(a.type)}">${svg("clip")}${esc(a.name)}</button>`).join("")}</div>` : ""}</article>`).join("")}
      ${sv ? `<p class="muted">Replying is off in staff view.</p>` : `<form class="mail-reply" id="mail-reply"><label for="mail-text">Reply to CAL ACE</label><textarea id="mail-text" rows="4" maxlength="5000" required placeholder="Write your reply…"></textarea>
        <p class="muted small">Don't send your Social Security number, passwords or health details by email.</p><button class="btn primary" type="submit" id="mail-send">Send reply</button></form>`}</div>`);
    $("mail-back").onclick = mailBack;
    $("pane").querySelectorAll("iframe.mail-frame").forEach(f => mailFrame(f, o.messages[+f.dataset.i].html));
    $("pane").querySelectorAll(".mail-att").forEach(b => b.onclick = () => mailDownload(b));
    const f = $("mail-reply"); if (f) f.onsubmit = e => { e.preventDefault(); mailSend({ thread_id: o.id, text: $("mail-text").value }, $("mail-send")); };
  }
  function mailBack() { MAIL.open = null; MAIL.openErr = ""; MAIL.writing = false; inbox(); }
  function mailWrite() {
    pane(`<div class="card"><button class="btn ghost sm" type="button" id="mail-back">‹ All email</button><h2>Write to CAL ACE</h2>
      <form class="mail-reply" id="mail-form"><label for="mail-subj">Subject</label><input id="mail-subj" maxlength="200" required placeholder="What is it about?">
        <label for="mail-text">Message</label><textarea id="mail-text" rows="7" maxlength="5000" required></textarea>
        <p class="muted small">The school office answers by email, and you'll see the answer here too. Don't send your Social Security number, passwords or health details by email.</p>
        <button class="btn primary" type="submit" id="mail-send">Send</button></form></div>`);
    $("mail-back").onclick = mailBack;
    $("mail-form").onsubmit = e => { e.preventDefault(); mailSend({ subject: $("mail-subj").value, text: $("mail-text").value }, $("mail-send")); };
  }
  async function mailSend(body, btn) {
    if (MAIL.busy || !String(body.text || "").trim()) return;
    MAIL.busy = true; btn.disabled = true; btn.textContent = "Sending…";
    try {
      const r = await api(MAIL_API + "s-send", { method: "POST", body: JSON.stringify(body) });
      toast("Sent. CAL ACE will answer by email."); MAIL.writing = false; MAIL.busy = false; MAIL.list = null;
      mailOpen(r.thread_id); mailLoad();
    } catch (e) { MAIL.busy = false; btn.disabled = false; btn.textContent = body.thread_id ? "Send reply" : "Send"; toast(e.message); }
  }
  async function mailDownload(b) {
    b.disabled = true;
    try {
      const r = await api(MAIL_API + "s-attachment", { method: "POST", body: JSON.stringify({ message_id: b.dataset.msg, attachment_id: b.dataset.att }) });
      const bin = atob(r.data), u = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i);
      const url = URL.createObjectURL(new Blob([u], { type: b.dataset.type || "application/octet-stream" }));
      const a = document.createElement("a"); a.href = url; a.download = b.dataset.name || "attachment"; document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(url), 60000);
    } catch (e) { toast(e.message); }
    b.disabled = false;
  }

  // ---------------------------------------------------------------- Home
  function home() {
    const { student: s, cohort: c, site, classroom, days, payments: p, requirements: reqs, announcements: ann, today } = DATA;
    const prog = s.program === "in_person" ? "CNA In-Person" : "CNA Hybrid";
    const sched = s.program === "in_person" ? "Full-time, Mon–Fri" : s.schedule === "weekend" ? "Weekend clinicals" : s.schedule === "weekday" ? "Weekday clinicals" : "Schedule to be confirmed";
    const classDays = days.filter(d => d.kind !== "hol");
    const todayDay = days.find(d => d.day === today), nextDay = classDays.find(d => d.day > today);
    const n = classDays.filter(d => d.day <= today).length, total = classDays.length;
    let status;
    if (s.withdrawn) status = `<span class="pill bad">Not active</span>`;
    else if (s.waitlist) status = `<span class="pill warn">On the waitlist</span>`;
    else if (!c) status = `<span class="pill warn">Start date to be confirmed</span>`;
    else if (today < c.start) status = `<span class="pill ok">Starts in ${dayDiff(c.start, today)} ${dayDiff(c.start, today) === 1 ? "day" : "days"}</span>`;
    else if (c.end && today > c.end) status = `<span class="pill ok">Class completed</span>`;
    else status = `<span class="pill ok">In class${total ? ` · day ${n} of ${total}` : ""}</span>`;
    const missing = reqs.filter(r => !r.done && r.review !== "pending"), redo = reqs.filter(r => r.review === "rejected"), inReview = reqs.filter(r => r.review === "pending");
    // The Requirements update (when it's on): OASYS is reviewed too, so it's listed with the others.
    const ru = DATA.req_update, oaWait = !!ru && ru.oasys.review === "pending", oaTodo = ru ? !ru.oasys.done && !oaWait : !s.oasys_status || s.oasys_status === "Not started";
    if (oaWait) inReview.push({ label: "OASYS" });
    const steps = [
      DATA.cert_283b && DATA.cert_283b.released ? ["Your 283B is ready", "Download your school-signed 283B", "requirements", "check"] : null,
      p.balance > 0 ? [`${money(p.balance)} tuition balance`, p.options.length ? `Next: ${p.options[0].label}, ${money(p.options[0].amount)}` : "See your payments", "payments", "pay"] : null,
      redo.length ? ["New copy needed: " + redo.map(r => r.label).join(", "), redo[0].review_note || "The office couldn't accept the file you sent", "requirements", "up"] : null,
      missing.length ? [`${missing.length} ${missing.length === 1 ? "requirement" : "requirements"} to finish`, missing.slice(0, 3).map(r => r.label).join(", ") + (missing.length > 3 ? "…" : ""), "requirements", "req"] : null,
      oaTodo ? (ru && ru.oasys.review === "rejected" ? ["New OASYS screenshot needed", ru.oasys.review_note || "The office couldn't accept the one you sent", "requirements", "up"]
        : ["OASYS Application number", ru ? "Apply on OASYS, then send your application number and a screenshot" : "Apply on OASYS and send us your application number", "requirements", "req"]) : null,
      inReview.length ? ["Under review: " + inReview.map(r => r.label).join(", "), "Our staff is checking what you uploaded. Nothing to do for now.", "requirements", "clock"] : null,
    ].filter(Boolean);
    const pct = total ? Math.round(n / total * 100) : 0;
    pane(`<div class="hello"><div><p class="eyebrow">${esc(prog)}${s.student_code ? ` · Student ID <span class="sid">${esc(s.student_code)}</span>` : ""}</p><h1>Hi, ${esc(s.first_name)}!</h1>${status}</div>
        ${c ? `<div class="ring" style="--p:${today < c.start ? 0 : today > (c.end || today) ? 100 : pct}"><b>${today < c.start ? dayDiff(c.start, today) : today > (c.end || today) ? "✓" : pct + "%"}</b><small>${today < c.start ? "days to go" : today > (c.end || today) ? "done" : "complete"}</small></div>` : ""}</div>
      ${ann.filter(a => a.pinned).slice(0, 1).map(a => `<button type="button" class="card banner-ann" data-go="announcements">${svg("ann")}<span><b>${esc(a.title)}</b><small>${esc((a.body || "").slice(0, 140))}${(a.body || "").length > 140 ? "…" : ""}</small></span></button>`).join("")}
      <div class="grid2">
        <div class="card"><h2>Today</h2>${todayDay ? dayLine(todayDay) : `<p class="muted">No class today.</p>`}
          ${nextDay ? `<p class="lbl">Next class day</p>${dayLine(nextDay)}` : ""}
          <button type="button" class="btn ghost sm" data-go="calendar">See the full calendar</button></div>
        <div class="card"><h2>Your class</h2><dl class="kv">
          <div><dt>Program</dt><dd>${esc(prog)}</dd></div><div><dt>Schedule</dt><dd>${esc(sched)}</dd></div>
          <div><dt>Dates</dt><dd>${c ? `${esc(shortDate(c.start))} – ${esc(shortDate(c.end))}` : "To be confirmed"}</dd></div>
          <div><dt>${site && site.kind === "in_person" ? "Location" : "Clinical site"}</dt><dd>${site ? `${esc(site.name)}${site.address ? `<br><a href="https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(site.address)}" target="_blank" rel="noopener">${esc(site.address)}</a>` : ""}` : "To be assigned"}</dd></div>
          ${s.student_code ? `<div><dt>Student ID</dt><dd>${esc(s.student_code)}</dd></div>` : ""}</dl></div>
      </div>
      <div class="card classroom">${svg("link")}<div><h2>Google Classroom</h2>${classroom ? `<p>${classroom.link ? `<a href="${esc(classroom.link)}" target="_blank" rel="noopener">${esc(classroom.link)}</a>` : "Link coming soon"}${classroom.code ? ` · Class code <b class="code">${esc(classroom.code)}</b>` : ""}</p>` : `<p class="muted">Your instructor will share your class's Google Classroom link and code.</p>`}</div></div>
      <div class="card"><h2>Next steps</h2>${steps.length ? `<div class="steps">${steps.map(([t, d, tab, ic]) => `<button type="button" class="step" data-go="${tab}">${svg(ic)}<span><b>${esc(t)}</b><small>${esc(d)}</small></span><i aria-hidden="true">›</i></button>`).join("")}</div>`
        : `<p class="allset">${svg("check")} You're all set. Nothing needs your attention right now.</p>`}</div>`);
  }
  function dayLine(d) {
    const [label, cls] = KIND[d.kind] || [d.kind, ""];
    return `<div class="dayline ${cls}"><span class="dl-date"><b>${D(d.day).getDate()}</b><small>${D(d.day).toLocaleDateString("en-US", { weekday: "short", month: "short" })}</small></span>
      <span><b>${esc(label)}${d.label ? ` · ${esc(d.label)}` : ""}</b><small>${esc(d.detail || "")}</small></span></div>`;
  }

  // ---------------------------------------------------------------- Calendar
  function calendar() {
    const { days, cohort: c, today, student: s } = DATA;
    if (!c || !days.length) { pane(`<div class="card"><h2>Calendar</h2><p class="muted">Your class calendar will appear here once your start date and schedule are set.</p></div>`); return; }
    const byDay = new Map(days.map(d => [d.day, d]));
    const months = []; for (let d = new Date(D(days[0].day).getFullYear(), D(days[0].day).getMonth(), 1), last = days[days.length - 1].day.slice(0, 7); isoOf(d).slice(0, 7) <= last && months.length < 12; d.setMonth(d.getMonth() + 1)) months.push(isoOf(d).slice(0, 7));
    const month = ym => { const [y, m] = ym.split("-").map(Number), first = new Date(y, m - 1, 1), n = new Date(y, m, 0).getDate();
      const cells = [...Array((first.getDay() + 6) % 7)].map(() => `<span class="cd blank"></span>`)   // weeks start on Monday
        .concat([...Array(n)].map((_, i) => { const iso = `${ym}-${String(i + 1).padStart(2, "0")}`, d = byDay.get(iso), k = d ? (KIND[d.kind] || ["", ""]) : null;
        return `<span class="cd${k ? " " + k[1] : ""}${iso === today ? " today" : ""}" title="${d ? esc(k[0] + (d.label ? " · " + d.label : "") + (d.detail ? " · " + d.detail : "")) : ""}">${i + 1}</span>`; }));
      return `<div class="cm"><p class="cm-h">${esc(first.toLocaleDateString("en-US", { month: "long", year: "numeric" }))}</p><div class="cg">${["M", "T", "W", "T", "F", "S", "S"].map(x => `<span class="cw">${x}</span>`).join("")}${cells.join("")}</div></div>`; };
    const up = days.filter(d => d.day >= today && d.kind !== "hol").slice(0, 8);
    const kinds = [...new Set(days.map(d => d.kind))];
    pane(`<div class="card"><h2>Your class calendar</h2><p class="muted">${esc(s.program === "in_person" ? "CNA In-Person" : (s.schedule === "weekend" ? "Weekend" : "Weekday") + " track")} · ${esc(shortDate(c.start))} – ${esc(shortDate(c.end))}. From the official CAL ACE class calendar.</p>
        <div class="cms">${months.map(month).join("")}</div>
        <div class="ckey">${kinds.map(k => KIND[k] ? `<span><i class="${KIND[k][1]}"></i>${esc(KIND[k][0])}</span>` : "").join("")}<span><i class="today-k"></i>Today</span></div>
        ${c.note ? `<p class="note small" style="white-space:pre-line">${esc(c.note)}</p>` : ""}</div>
      <div class="card"><h2>Coming up</h2>${up.length ? up.map(dayLine).join("") : `<p class="muted">No more class days. Congratulations on finishing!</p>`}</div>`);
  }

  // ---------------------------------------------------------------- Payments
  // ---------------------------------------------------------------- Billing & Payments
  // My Payments, Invoices and Receipts. Everything comes from the billing Edge Function; students can't change official records.
  // Card payments use Stripe's own Payment Element: card details go straight to Stripe, never to CAL ACE.
  const BAPI = CFG.supabaseUrl + "/functions/v1/billing/";
  const money2 = n => "$" + Number(n || 0).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  let BILL = null, BTAB = "pay", PAYOPT = "next", PAYM = "card", PETYPE = "card";   // PETYPE: the tab picked inside Stripe (card, cashapp…)
  async function bapi(path, opts = {}) {
    const { data } = await sb.auth.getSession();
    const r = await fetch(BAPI + path, { ...opts, headers: { "Content-Type": "application/json", apikey: CFG.supabaseKey, ...(data.session ? { Authorization: "Bearer " + data.session.access_token } : {}) } });
    const j = await r.json().catch(() => ({})); if (!r.ok) throw new Error(j.error || "Something went wrong. Please try again."); return j;
  }
  function loadScript(src) { return new Promise((ok, no) => { if (document.querySelector(`script[src="${src}"]`)) return ok(); const s = document.createElement("script"); s.src = src; s.onload = ok; s.onerror = () => no(new Error("Couldn't load " + src)); document.head.appendChild(s); }); }
  const ST = { paid: ["okc", "Paid"], pending: ["warnc", "Verifying"], overdue: ["badc", "Overdue"], partial: ["", "Partly paid"], upcoming: ["", "Upcoming"] };
  async function payments(refresh) {
    if (!BILL || refresh) { pane(`<div class="card"><p class="muted">Loading your billing…</p></div>`); try { BILL = await bapi("account"); } catch (e) { pane(`<div class="card"><h2>Billing</h2><p class="err">${esc(e.message)}</p></div>`); return; } }
    if (TAB !== "payments") return;
    const b = BILL, total = Math.round(((b.tuition || 0) + (b.charges || 0) - (b.reductions || 0)) * 100) / 100, pct = total > 0 ? Math.min(100, Math.round(b.paid / total * 100)) : 0;
    const tabs = [["pay", "My Payments"], ["invoices", "Invoices"], ["receipts", "Receipts"]].concat(b.refund && b.refund.enabled ? [["refund", "Refund estimate"]] : []);
    if (BTAB === "refund" && !window.CalaceDocs) { try { await loadScript(BASE + "billdocs.js"); } catch (e) {} }
    const head = `<div class="card"><h2>Billing &amp; Payments</h2>
      <div class="paybar"><div><b>${money2(b.paid)}</b> paid of ${money2(total)}${total !== b.tuition ? ` <small class="muted">(tuition ${money2(b.tuition)}${b.charges ? " + " + money2(b.charges) + " charges" : ""}${b.reductions ? " − " + money2(b.reductions) + " discounts &amp; credits" : ""})</small>` : " tuition"}</div><div class="bar"><i style="width:${pct}%"></i></div><div>${b.balance > 0 ? `<b>${money2(b.balance)}</b> balance` : `<b class="okc">Paid in full</b>`}${b.pending ? ` · ${money2(b.pending)} being verified` : ""}</div></div>
      <div class="seg2 btabs" role="tablist">${tabs.map(([k, l]) => `<button type="button" role="tab" data-btab="${k}" aria-selected="${BTAB === k}">${l}</button>`).join("")}</div></div>`;
    let body = "";
    if (BTAB === "pay") {
      const sched = `<div class="card"><h2>Installments</h2><table class="tbl"><thead><tr><th>Installment</th><th>Due</th><th class="r">Amount</th><th>Status</th></tr></thead><tbody>
        ${b.schedule.map(x => `<tr><td>${esc(x.label)}</td><td>${esc(x.due ? shortDate(x.due) : "—")}</td><td class="r">${money2(x.amount)}${x.paid && x.open ? `<small class="muted"> · ${money2(x.open)} left</small>` : ""}</td><td><span class="${ST[x.status][0]}">${ST[x.status][1]}</span></td></tr>`).join("") || `<tr><td colspan="4" class="muted">No installments yet.</td></tr>`}</tbody></table></div>`;
      const links = b.links.length ? `<div class="card"><h2>Payment requests from CAL ACE</h2>${b.links.map(l => `<div class="docrow"><span><b>${esc(l.description)}</b><small>${money2(l.amount)}${l.due_date ? " · due " + esc(shortDate(l.due_date)) : ""}</small></span><a class="btn primary sm" href="${esc(l.url)}">Pay ${money2(l.amount)}</a></div>`).join("")}</div>` : "";
      const can = b.balance > 0 && !(b.seat && b.seat.full), h = b.how;
      const amt = PAYOPT === "full" ? b.balance : PAYOPT === "custom" ? null : (b.next ? b.next.amount : b.balance);
      const pay = can ? `<div class="card" id="paycard"><h2>Make a payment</h2>
        <p class="lbl">How much</p><div class="seg2 payamt" role="radiogroup">
          ${b.next ? `<button type="button" data-po="next" aria-checked="${PAYOPT === "next"}" role="radio">${esc(b.next.label)}<small>${money2(b.next.amount)}</small></button>` : ""}
          <button type="button" data-po="full" aria-checked="${PAYOPT === "full"}" role="radio">Full balance<small>${money2(b.balance)}</small></button>
          ${h.custom ? `<button type="button" data-po="custom" aria-checked="${PAYOPT === "custom"}" role="radio">Other amount<small>from ${money2(Math.min(h.min_custom, b.balance))}</small></button>` : ""}</div>
        ${PAYOPT === "custom" ? `<div class="f"><label for="pay-custom">Amount</label><input id="pay-custom" inputmode="decimal" placeholder="$0.00"></div>` : ""}
        <p class="lbl">How you'll pay</p><div class="seg2 paym" role="radiogroup">
          ${h.card ? `<button type="button" data-pm="card" aria-checked="${PAYM === "card"}" role="radio">Card</button>` : ""}
          ${h.zelle ? `<button type="button" data-pm="zelle" aria-checked="${PAYM === "zelle"}" role="radio">Zelle</button>` : ""}
          ${h.cash_check ? `<button type="button" data-pm="office" aria-checked="${PAYM === "office"}" role="radio">Cash or check</button>` : ""}</div>
        <div id="paybox">${payBox(amt)}</div></div>` : b.seat && b.seat.full ? seatCard(b.seat) : `<div class="card"><h2>All paid</h2><p class="muted">Your tuition is paid in full. Thank you!</p></div>`;
      const hist = `<div class="card"><h2>Payment history</h2>${b.history.length ? `<table class="tbl"><thead><tr><th>Date</th><th>For</th><th>Method</th><th class="r">Amount</th></tr></thead><tbody>${b.history.slice().reverse().map(x => `<tr><td>${esc(shortDate(x.date))}</td><td>${esc(x.label)}${x.status === "pending" ? ` <small class="warnc">Verifying</small>` : x.status !== "confirmed" ? ` <small class="badc">${esc(x.status)}</small>` : ""}</td><td>${esc(x.method)}</td><td class="r">${money2(x.amount)}</td></tr>`).join("")}</tbody></table>` : `<p class="muted">No payments recorded yet.</p>`}</div>`;
      const IST = { pending: "Coming soon", provided: "Received", claimed: "Claimed", not_applicable: "Not applicable", not_selected: "Not selected", selected: "Added", declined: "Declined" }, RST = { pending: "Waiting until you both complete the program", qualified: "Qualified: credit coming", redeemed: "Credit applied" };
      const ben = (b.promotions || []).length || (b.adjustments || []).length || (b.referrals || []).length ? `<div class="card"><h2>Promotions &amp; credits</h2>
        ${(b.promotions || []).map(p => `<p><b>${esc(p.code)}</b>${p.name ? " · " + esc(p.name) : ""}</p>${p.items.length ? `<table class="tbl"><tbody>${p.items.map(i => `<tr><td>${esc(i.label)}</td><td>${esc(IST[i.status] || i.status)}</td></tr>`).join("")}</tbody></table>` : ""}`).join("")}
        ${(b.adjustments || []).length ? `<table class="tbl"><tbody>${b.adjustments.map(x => `<tr><td>${esc(x.label)}</td><td class="r">${x.kind === "charge" ? "" : "−"}${money2(x.amount)}</td></tr>`).join("")}</tbody></table>` : ""}
        ${(b.referrals || []).map(r => `<p class="muted">Bring a Friend ${r.role === "referrer" ? "with " + esc(r.friend) : "(referred by " + esc(r.friend) + ")"}: ${money2(r.amount)} credit · ${esc(RST[r.status] || r.status)}</p>`).join("")}
        ${b.credit > 0 ? `<p class="muted">You have a ${money2(b.credit)} credit on your account. CAL ACE will contact you about it.</p>` : ""}</div>` : "";
      body = (SEATMSG ? `<div class="card seat-ok"><h2>Your choice is saved</h2><p>${esc(SEATMSG)}. CAL ACE will confirm it with you. You can pay now to hold your place.</p></div>` : "") + (b.seat && b.seat.full ? "" : links) + pay + sched + ben + hist;
    } else {
      if (BTAB === "refund") { body = refundEstimator(b); } else {
      const kinds = BTAB === "invoices" ? ["invoice"] : ["receipt", "statement", "refund", "credit_memo"];
      const list = b.documents.filter(d => kinds.includes(d.kind));
      const NAME = { invoice: "Invoice", receipt: "Official Receipt", statement: "Statement of Account", refund: "Refund Statement", credit_memo: "Credit Memo" };
      body = `<div class="card"><h2>${BTAB === "invoices" ? "Invoices" : "Receipts & statements"}</h2>${list.length ? list.map(d => `<div class="docrow"><span><b>${esc(NAME[d.kind])} ${esc(d.number)}</b><small>${esc(shortDate(d.issue_date))} · ${money2(d.amount)}${d.due_date ? " · due " + esc(shortDate(d.due_date)) : ""}${d.status === "void" ? " · void" : d.status === "cancelled" ? " · cancelled" : ""}</small></span><button class="btn ghost sm" type="button" data-doc="${d.id}">View PDF</button></div>`).join("")
        : `<p class="muted">${BTAB === "invoices" ? "No invoices yet." : "Your Official Receipts appear here after each confirmed payment."}</p>`}</div>`;
    } }
    pane(head + body);
    document.querySelectorAll("[data-btab]").forEach(x => x.onclick = () => { BTAB = x.dataset.btab; payments(); });
    document.querySelectorAll("[data-po]").forEach(x => x.onclick = () => { PAYOPT = x.dataset.po; payments(); });
    document.querySelectorAll("[data-pm]").forEach(x => x.onclick = () => { PAYM = x.dataset.pm; payments(); });
    document.querySelectorAll("[data-doc]").forEach(x => x.onclick = () => viewDoc(+x.dataset.doc, x));
    if (BTAB === "refund") wireRefundEst();
    wireSeat();
    wirePayBox(amt => amt);
  }
  // Seats are first come, first served: a seat is held by paying. If the student's group filled before their first
  // payment, they choose here first (waitlist, another San Jose facility, or a later class), then pay. Staff confirm.
  let SEATMSG = "";
  const seatSite = (name, city) => { const n = String(name || "").replace(/^Group\s+/i, "").replace(/\s+-\s+[^-]+$/, "").trim(); return city && !/pending/i.test(city) && !n.toLowerCase().includes(String(city).toLowerCase()) ? `${n} – ${city}` : n; };
  function seatCard(x) {
    const g = x.group, inp = x.program === "in_person", when = `${shortDate(g.start)}${inp ? "" : x.schedule === "weekend" ? ", weekends" : ", weekdays"}`;
    const left = n => `${n} seat${n === 1 ? "" : "s"} left`;
    const opts = [];
    if (x.waitlist_open) opts.push(["waitlist||", "Join the waitlist for this group", "Keep your class and facility. The Registrar contacts you if a seat opens."]);
    (x.sites || []).forEach(o => opts.push([`site||${o.site_id}`, `Move to ${seatSite(o.site, o.city)}`, `Same class (${when}) · ${left(o.seats_left)}`]));
    (x.classes || []).forEach(k => (k.groups || []).forEach(o => opts.push([`class|${k.cohort_id}|${o.site_id}`, `Move to the ${shortDate(k.start)} class${inp ? "" : " at " + seatSite(o.site, o.city)}`, `${k.end ? "Ends " + shortDate(k.end) + " · " : ""}${left(o.seats_left)}`])));
    return `<div class="card seat-full" id="seatcard"><h2>Your spot is full</h2>
      <p>Seats are first come, first served: they go to the students who pay first. Your group, <b>${esc(seatSite(g.site, g.city))}</b> (${esc(when)}), filled up before your payment, so your spot isn't secured yet.</p>
      ${opts.length ? `<p class="lbl">Choose what you'd like to do, then you can pay</p><div class="seat-opts" role="radiogroup">${opts.map(([v, t, s], i) => `<label class="seat-opt"><input type="radio" name="seat" value="${esc(v)}"${i === 0 ? " checked" : ""}><span><b>${esc(t)}</b><small>${esc(s)}</small></span></label>`).join("")}</div>
      <p class="err" id="seat-err" hidden></p><button type="button" class="btn primary" id="seat-go">Confirm my choice</button>`
      : `<p class="muted">There are no open options right now. Please text the Registrar at (408) 256-1347.</p>`}
      <p class="small muted">CAL ACE staff will confirm your choice. Questions? Text (408) 256-1347.</p></div>`;
  }
  function wireSeat() {
    const go = document.getElementById("seat-go"); if (!go) return;
    go.onclick = async () => {
      const pick = document.querySelector('input[name="seat"]:checked'), err = document.getElementById("seat-err"); if (!pick) return;
      const [kind, cohort, site] = pick.value.split("|"), label = pick.closest(".seat-opt").querySelector("b").textContent;
      go.disabled = true; go.textContent = "Saving…"; err.hidden = true;
      try { await bapi("seat-choose", { method: "POST", body: JSON.stringify({ kind, cohort_id: cohort || null, site_id: site || null }) }); }
      catch (e) { err.textContent = e.message; err.hidden = false; go.disabled = false; go.textContent = "Confirm my choice"; return; }
      SEATMSG = label; payments(true);
    };
  }
  // Refund estimator: same calculation as the staff tracker (CalaceDocs.refundCalc). Simulation only: nothing here changes
  // official records. "Request Refund Review" only asks CAL ACE to look at it.
  let RFE = null;
  const RF_LABEL = { draft: "Received", pending_review: "Waiting for review", pending_approval: "Being reviewed", approved: "Approved", processing: "Being processed", refunded: "Refunded", balance_due: "Balance owed: CAL ACE will contact you", settled: "Settled", rejected: "Not approved: CAL ACE will contact you", failed: "Being processed", cancelled: "Cancelled" };
  function refundEstimator(b) {
    const R = b.refund, P = R.policy;
    if (!window.CalaceDocs || !window.CalaceDocs.refundCalc) return `<div class="card"><p class="err">The estimator couldn't load. Refresh the page and try again.</p></div>`;
    if (!RFE) RFE = { paid: Math.round((R.paid - R.prior) * 100) / 100, hours: R.hours == null ? 0 : R.hours, after: !!(R.start && R.start < new Date().toISOString().slice(0, 10)), sup: "none" };
    const seg = (name, v, opts) => `<div class="seg2 rfe-seg" role="radiogroup">${opts.map(([k, l]) => `<button type="button" role="radio" data-${name}="${k}" aria-checked="${String(v) === String(k)}">${l}</button>`).join("")}</div>`;
    const open = R.requests.find(r => ["draft", "pending_review", "pending_approval", "approved", "processing", "failed"].includes(r.status));
    return `<div class="card rfe"><div class="rfe-in">
        <div class="f"><label for="rfe-paid">Total amount you paid <small>tuition, registration and supplies combined</small></label><div class="rfe-money"><span>$</span><input id="rfe-paid" inputmode="decimal" value="${RFE.paid}"></div></div>
        <div class="f"><label for="rfe-hours">Hours you completed <small>theory + clinical, out of ${P.hours}${R.hours != null ? " · CAL ACE has verified " + R.hours : ""}</small></label><input id="rfe-hours" inputmode="decimal" value="${RFE.hours}">
          <input id="rfe-range" type="range" min="0" max="${P.hours}" step="1" value="${Math.min(P.hours, RFE.hours)}" aria-label="Hours completed"><div class="rfe-scale"><span>0</span><span>${P.hours / 2}</span><span>${P.hours}</span></div></div>
        <p class="lbl">When are you withdrawing?</p>${seg("rw", RFE.after ? 1 : 0, [[0, "Within the full-refund window"], [1, "After the full-refund window"]])}
        <p class="lbl">Book &amp; uniform</p>${seg("rs", RFE.sup, [["none", "Didn't get supplies"], ["returned", "Returned in good condition"], ["used", "Used or damaged"]])}
      </div><div class="rfe-out" id="rfe-out"></div></div>
      <div class="card"><h2>Request Refund Review</h2>
        ${open ? `<p class="muted">Your request from ${esc(shortDate(open.date))} is <b>${esc(RF_LABEL[open.status] || open.status)}</b>. CAL ACE will contact you.</p>`
          : `<p class="muted">Asking for a review doesn't withdraw you, refund money, add charges or cancel your installments. CAL ACE checks your hours and supplies and contacts you.</p>
          <div class="f"><label for="rfe-note">Anything we should know? <small>optional</small></label><textarea id="rfe-note" rows="3" maxlength="500"></textarea></div>
          <button class="btn primary" type="button" id="rfe-send">Request Refund Review</button><p class="err" id="rfe-err" hidden></p>`}
        ${R.requests.length ? `<table class="tbl"><thead><tr><th>Date</th><th>Status</th><th class="r">Amount</th></tr></thead><tbody>${R.requests.map(r => { const a = r.approved != null ? r.approved : r.calculated; return `<tr><td>${esc(shortDate(r.date))}</td><td>${esc(RF_LABEL[r.status] || r.status)}</td><td class="r">${a == null ? "" : a < 0 ? money2(-a) + " owed" : money2(a)}</td></tr>`; }).join("")}</tbody></table>` : ""}</div>`;
  }
  function drawRefundEst() {
    const R = BILL.refund, P = R.policy, x = window.CalaceDocs.refundCalc(P, { paid: RFE.paid, prior: 0, hours: RFE.hours, afterDay1: RFE.after, supplies: RFE.sup }), out = $("rfe-out"); if (!out) return;
    const v = x.settlement, row = (l, sub, amt, red) => `<div class="rfe-row"><span>${l}<small>${sub}</small></span><b class="${red && amt ? "badc" : "muted"}">${amt ? "−" + money2(amt) : money2(0)}</b></div>`;
    out.innerHTML = `<p class="lbl">Your estimate</p><div class="rfe-row"><span>Total paid</span><b>${money2(RFE.paid)}</b></div>
      ${row("Tuition kept for hours completed", `${x.hours} hrs × ${money2(x.rate)}`, x.training, true)}
      ${row("Registration fee", RFE.after ? "Non-refundable after the full-refund window" : "Refunded within the full-refund window", x.registration, true)}
      ${row("Book &amp; uniform", RFE.sup === "used" ? "Received and used or damaged" : RFE.sup === "returned" ? "No charge: returned in good condition" : "No charge: supplies not received", x.supplies, true)}
      <div class="rfe-big ${v < 0 ? "owe" : ""}"><small>${v < 0 ? "Estimated balance owed" : v > 0 ? "Estimated refund" : "No refund or balance due"}</small><b>${money2(Math.abs(v))}</b><span>${money2(RFE.paid)} paid − ${money2(x.deductions)} in deductions</span></div>
      <div class="rfe-note"><b>Estimate only.</b> Your final refund or outstanding balance is determined by CAL ACE Nursing Academy under the official Student Handbook policy. Book and uniform costs are deducted only if the items were received and then used or damaged.</div>`;
  }
  function wireRefundEst() {
    if (!$("rfe-out")) return;
    drawRefundEst();
    const P = BILL.refund.policy;
    $("rfe-paid").oninput = () => { RFE.paid = Math.max(0, Number(String($("rfe-paid").value).replace(/[^0-9.]/g, "")) || 0); drawRefundEst(); };
    $("rfe-hours").oninput = () => { RFE.hours = Math.max(0, Number($("rfe-hours").value) || 0); $("rfe-range").value = Math.min(P.hours, RFE.hours); drawRefundEst(); };
    $("rfe-range").oninput = () => { RFE.hours = Number($("rfe-range").value); $("rfe-hours").value = RFE.hours; drawRefundEst(); };
    document.querySelectorAll("[data-rw]").forEach(b => b.onclick = () => { RFE.after = b.dataset.rw === "1"; document.querySelectorAll("[data-rw]").forEach(y => y.setAttribute("aria-checked", y === b)); drawRefundEst(); });
    document.querySelectorAll("[data-rs]").forEach(b => b.onclick = () => { RFE.sup = b.dataset.rs; document.querySelectorAll("[data-rs]").forEach(y => y.setAttribute("aria-checked", y === b)); drawRefundEst(); });
    if ($("rfe-send")) $("rfe-send").onclick = async () => {
      const btn = $("rfe-send"), err = $("rfe-err"); btn.disabled = true; err.hidden = true;
      try { await bapi("refund-request", { method: "POST", body: JSON.stringify({ hours: RFE.hours, after_day1: RFE.after, supplies: RFE.sup, note: $("rfe-note").value }) }); await payments(true); }
      catch (e) { err.hidden = false; err.textContent = e.message; btn.disabled = false; }
    };
  }
  // Payment amount, fee and total, before checkout. A credit card surcharge only applies when CAL ACE turns it on
  // (Billing → Payment Methods → Card fees), and the server checks the card Stripe verified, so the exact fee shows at review.
  // Fee = rate + fixed (e.g. 2.9% + $0.30), never over 3%: the same sum the server does (it rechecks the real card).
  const surRaw = (amt, sc) => Math.floor(Math.round(amt * 100) * sc.rate / 100) + Math.round((sc.fixed || 0) * 100);
  const surFee = (amt, sc) => Math.max(0, Math.min(surRaw(amt, sc), Math.floor(Math.round(amt * 100) * (sc.cap || 3) / 100))) / 100;
  // What the student pays with the method picked: the amount plus any credit card surcharge (same sum as the summary).
  // Only a card can carry the surcharge: Cash App Pay (or any other Stripe tab) never does.
  const surOn = () => PAYM === "card" && PETYPE === "card" && BILL.how.surcharge;
  const payTotal = amt => { const sc = surOn(); return amt + (sc && amt > 0 ? surFee(amt, sc) : 0); };
  function paySum(amt) {
    if (!(amt > 0)) return `<p class="small muted">Enter an amount to see your total.</p>`;
    const sc = surOn();
    if (!sc) return `<dl class="paysum"><dt>Payment amount</dt><dd>${money2(amt)}</dd><dt>Merchant fee</dt><dd>${money2(0)}</dd><dt class="tot">Total</dt><dd class="tot">${money2(amt)}</dd></dl><p class="small nofee">${PAYM === "card" && PETYPE === "cashapp" ? "Cash App Pay has no merchant fee." : "No merchant fee for this method."}</p>`;
    const fee = surFee(amt, sc), capped = fee * 100 < surRaw(amt, sc), rate = `${sc.rate}%${sc.fixed > 0 ? " + " + money2(sc.fixed) : ""}`;
    return `<dl class="paysum"><dt>Payment amount</dt><dd>${money2(amt)}</dd><dt>Merchant fee<small>${sc.cards === "all" ? "Card" : "Credit card"} ${esc(rate)}${capped ? `, capped at ${esc(sc.cap || 3)}%` : ""}</small></dt><dd>${money2(fee)}</dd><dt class="tot">Total</dt><dd class="tot">${money2(amt + fee)}</dd></dl>`
      + (sc.cards === "all" ? `<p class="small muted">The merchant fee applies to all card payments, credit and debit. Cash App Pay has no fee, so your total would be ${money2(amt)}.</p>` : `<p class="small muted">The fee is for credit cards only. Debit cards, prepaid cards and Cash App Pay have no fee, so your total would be ${money2(amt)}. You'll see the exact total before you pay.</p>`);
  }
  function payBox(amt) {
    PETYPE = "card";   // a fresh Stripe box opens on its Card tab
    const h = BILL.how, shown = amt != null ? money2(amt) : "the amount", sum = `<div id="paysum" aria-live="polite">${paySum(amt)}</div>`;
    if (PAYM === "card" && h.card) return `${sum}<p class="small muted">Secure checkout by Stripe. Your card details go straight to Stripe; CAL ACE never sees them.</p><div id="stripe-el" class="stripe-el"></div>
      <p class="err" id="pay-err" hidden></p><button class="btn primary big" type="button" id="pay-go">Review payment${amt > 0 ? " · " + money2(payTotal(amt)) : ""}</button>`;
    if (PAYM === "office") return sum + officeBox(h);
    if (PAYM === "zelle" && h.zelle) return sum + `<ol class="steps"><li>Send ${shown} by Zelle to <b>${esc(h.zelle)}</b> <button class="btn ghost sm" type="button" id="copy-zelle">Copy email</button></li><li>In the memo, write <b>${esc(BILL.student.name)}${BILL.student.code ? " – " + esc(BILL.student.code) : ""}</b>.</li><li>Upload your Zelle confirmation below. It shows as <b>Verifying</b> until the office confirms the money arrived.</li></ol>
      <form id="zf" class="fgrid" novalidate><div class="f"><label for="z-amt">Amount sent</label><input id="z-amt" inputmode="decimal" value="${amt != null ? esc(amt) : ""}"></div><div class="f"><label for="z-date">Date sent</label><input id="z-date" type="date" value="${esc(DATA.today)}" max="${esc(DATA.today)}"></div>
        <div class="f w"><label for="z-ref">Zelle confirmation or reference number</label><input id="z-ref" maxlength="80"></div>
        <div class="f w"><label for="z-file">Screenshot of the Zelle payment</label><input id="z-file" type="file" accept="application/pdf,image/*"></div>
        <p class="err w" id="z-err" hidden></p><div class="w"><button class="btn primary" type="submit" id="z-go">Submit for verification</button></div></form>`;
    return `<p class="muted">Choose how you'll pay.</p>`;
  }
  const officeBox = h => `<p>Visit <b>CAL ACE Nursing Academy</b> to pay with cash or check:<br>${esc(h.office)}</p>${h.payee ? `<p>Checks payable to <b>${esc(h.payee)}</b>.</p>` : ""}<p class="small muted">You'll get an Official Receipt once the office records it.</p>`;
  // The review step: what goes toward tuition, any fee, and the total, as the server worked it out. Resolves true to pay.
  function reviewPay(q) {
    return new Promise(done => {
      const old = $("pay-review"); if (old) old.remove();
      const d = document.createElement("dialog"); d.id = "pay-review"; d.className = "payrev"; d.setAttribute("aria-labelledby", "payrev-h");
      d.innerHTML = `<h2 id="payrev-h">Review payment</h2>
        <dl class="paysum"><dt>Payment amount<small>${esc(q.label)}</small></dt><dd>${money2(q.amount)}</dd><dt>Merchant fee${q.fee > 0 ? `<small>${esc(q.fee_label)}</small>` : ""}</dt><dd>${money2(q.fee)}</dd><dt class="tot">Total</dt><dd class="tot">${money2(q.total)}</dd></dl>
        ${q.fee > 0 ? `<p class="small muted">The surcharge isn't tuition: ${money2(q.amount)} goes toward your balance. It's listed separately on your Official Receipt.</p>` : `<p class="small nofee">No merchant fee for this method.</p>`}
        ${q.method ? `<p class="small muted">${esc(q.method)}</p>` : ""}
        <div class="payrev-acts"><button class="btn ghost" type="button" value="no">Back</button><button class="btn primary" type="button" value="yes">Pay ${money2(q.total)}</button></div>`;
      document.body.appendChild(d);
      d.querySelectorAll("button").forEach(b => b.onclick = () => d.close(b.value));
      d.addEventListener("close", () => { done(d.returnValue === "yes"); d.remove(); });
      d.showModal(); d.querySelector('[value="yes"]').focus();
    });
  }
  async function wirePayBox() {
    const amount = () => PAYOPT === "custom" ? Number(String(($("pay-custom") || {}).value || "").replace(/[^0-9.]/g, "")) : PAYOPT === "full" ? BILL.balance : (BILL.next ? BILL.next.amount : BILL.balance);
    const reviewLabel = () => "Review payment" + (amount() > 0 ? " · " + money2(payTotal(amount())) : "");
    if ($("pay-custom")) $("pay-custom").oninput = () => { const g = $("pay-go"); if (g) g.textContent = reviewLabel(); const z = $("z-amt"); if (z) z.value = amount() || ""; const ps = $("paysum"); if (ps) ps.innerHTML = paySum(amount()); };
    if ($("copy-zelle")) $("copy-zelle").onclick = async () => { try { await navigator.clipboard.writeText(BILL.how.zelle); toast("Zelle email copied."); } catch (e) { toast(BILL.how.zelle); } };
    if ($("zf")) $("zf").onsubmit = async e => {
      e.preventDefault(); const err = $("z-err"), b = $("z-go"), fail = m => { err.hidden = false; err.textContent = m; };
      const amt = Number(String($("z-amt").value).replace(/[^0-9.]/g, "")), f = $("z-file").files[0];
      if (!(amt > 0)) return fail("Enter the amount you sent."); if (!$("z-ref").value.trim()) return fail("Enter the Zelle confirmation number."); if (!f) return fail("Choose the screenshot of your Zelle payment.");
      if (f.size > 10 * 1024 * 1024) return fail("That file is over 10 MB.");
      b.disabled = true; b.textContent = "Sending…"; err.hidden = true;
      try {
        const fd = new FormData(); fd.append("file", f, f.name || "zelle"); fd.append("amount", String(amt)); fd.append("method", "zelle"); fd.append("paid_on", $("z-date").value); fd.append("reference", $("z-ref").value.trim());
        const { data } = await sb.auth.getSession();
        const r = await fetch(API + "receipt", { method: "POST", headers: { apikey: CFG.supabaseKey, Authorization: "Bearer " + (data.session && data.session.access_token) }, body: fd });
        const j = await r.json().catch(() => ({})); if (!r.ok) throw new Error(j.error || "The upload didn't go through. Please try again.");
        toast("Thanks! Your Zelle payment is now Verifying. You'll get an Official Receipt once the office confirms it."); payments(true);
      } catch (x) { fail(x.message); b.disabled = false; b.textContent = "Submit for verification"; }
    };
    if (!$("stripe-el")) return;
    const pk = BILL.how.publishable_key; if (!pk) { $("stripe-el").innerHTML = `<p class="muted">Card payments aren't available right now. Please use Zelle or pay at the office.</p>`; $("pay-go").hidden = true; return; }
    try { await loadScript("https://js.stripe.com/v3/"); } catch (e) { $("stripe-el").innerHTML = `<p class="err">${esc(e.message)}</p>`; return; }
    const stripe = window.Stripe(pk);
    // paymentMethodCreation "manual": Stripe checks the card first, so the server can tell a credit card from debit,
    // prepaid or Cash App Pay and quote the exact fee before anything is charged.
    const elements = stripe.elements({ mode: "payment", amount: Math.max(50, Math.round((amount() || 1) * 100)), currency: "usd", paymentMethodCreation: "manual", appearance: { theme: "stripe", variables: { colorPrimary: "#0D9488", colorText: "#101D30", borderRadius: "10px", fontFamily: "Mulish, system-ui, sans-serif" } } });
    const pe = elements.create("payment", { layout: "tabs" }); pe.mount("#stripe-el");
    // Switching between Card and Cash App Pay inside Stripe updates the fee, total and button right away.
    pe.on("change", e => { const t = (e.value && e.value.type) || "card"; if (t === PETYPE) return; PETYPE = t;
      const ps = $("paysum"); if (ps) ps.innerHTML = paySum(amount()); const g = $("pay-go"); if (g && !g.disabled) g.textContent = reviewLabel(); });
    $("pay-go").onclick = async () => {
      const err = $("pay-err"), b = $("pay-go"), fail = m => { err.hidden = false; err.textContent = m; b.disabled = false; b.textContent = reviewLabel(); };
      const amt = amount(); if (!(amt > 0)) return fail("Enter the amount to pay.");
      b.disabled = true; b.textContent = "Checking…"; err.hidden = true;
      elements.update({ amount: Math.round(amt * 100) });
      const { error: se } = await elements.submit(); if (se) return fail(se.message);
      const { error: pme, paymentMethod } = await stripe.createPaymentMethod({ elements }); if (pme) return fail(pme.message);
      const ask = { option: PAYOPT, amount: amt, payment_method: paymentMethod.id };
      let q; try { q = await bapi("quote", { method: "POST", body: JSON.stringify(ask) }); } catch (x) { return fail(x.message); }
      if (!await reviewPay(q)) { b.disabled = false; b.textContent = reviewLabel(); return; }
      b.textContent = "Processing…";
      let intent; try { intent = await bapi("intent", { method: "POST", body: JSON.stringify({ ...ask, expect_total: q.total }) }); } catch (x) { return fail(x.message); }
      const { error, paymentIntent } = await stripe.confirmPayment({ clientSecret: intent.client_secret, confirmParams: { payment_method: paymentMethod.id, return_url: location.href.split("#")[0] + "#payments" }, redirect: "if_required" });
      if (error) return fail(error.message);
      if (paymentIntent && paymentIntent.status === "succeeded") { $("paycard").innerHTML = `<h2>Payment received</h2><p>Thank you! ${money2(intent.total)} was paid${intent.fee > 0 ? ` (${money2(q.amount)} toward your balance + ${money2(intent.fee)} merchant fee)` : ""}. Your Official Receipt will appear under Receipts in a moment, and we've emailed you a copy.</p>`; setTimeout(() => payments(true), 4000); }
      else fail("The payment is still processing. Check back in a few minutes.");
    };
  }
  async function viewDoc(id, btn) {
    const win = window.open("", "_blank"); if (win) win.document.write("<p style='font:14px system-ui;padding:24px'>Preparing your document…</p>");
    btn.disabled = true;
    try {
      const { doc, docs_cfg } = await bapi("doc?id=" + id);
      await loadScript(BASE + "billdocs.js");
      const bytes = await window.CalaceDocs.pdf(doc, { ...docs_cfg, base: BASE.replace(/assets\/$/, "") });
      const url = URL.createObjectURL(new Blob([bytes], { type: "application/pdf" }));
      if (win) win.location.href = url; else location.href = url;
    } catch (e) { if (win) win.close(); toast(e.message); }
    btn.disabled = false;
  }

  // ---------------------------------------------------------------- Requirements
  // OASYS: the student types their application number; saving it marks OASYS as Submitted for the office.
  function oasysRow(s, done) {
    const approved = s.oasys_status === "Approved", num = s.oasys_number || "";
    const note = approved ? "Approved" + (num ? " · Application number " + num : "") : num ? "Application number " + num + " · received" : done ? s.oasys_status : "Apply on OASYS, then enter your application number here.";
    return `<div class="req${done ? " done" : ""}"><span class="st-ic">${done ? svg("check") : ""}</span><span class="req-b"><b>OASYS Application number</b><small>${esc(note)}</small>
      ${!done ? `<a href="https://calacenursingacademy.com/oasys" target="_blank" rel="noopener">How to apply on OASYS ›</a>` : ""}
      ${approved ? "" : `<form class="oa-form" id="oa-form" novalidate><label class="sr" for="oa-num">OASYS application number</label>
        <input id="oa-num" type="text" inputmode="text" autocomplete="off" maxlength="40" placeholder="Application number" value="${esc(num)}">
        <button type="submit" class="btn ${num ? "ghost" : "primary"} sm">${num ? "Update" : "Save"}</button></form><small class="oa-err" id="oa-err" hidden></small>`}</span></div>`;
  }
  // ---- The Requirements update: shown only when the server says it's on for this student (DATA.req_update)
  // Not submitted -> Pending review -> Cleared. Only what staff cleared gets the check and counts as done.
  const reqState = r => r.review === "pending" ? "pending" : r.review === "rejected" ? "rejected" : r.done ? "cleared" : "none";
  const REQ_PILL = { none: ["", "Not submitted"], pending: ["warn", "Pending review"], rejected: ["bad", "New copy needed"], cleared: ["ok", "Cleared"] };
  function reqRow(st, title, body, acts) {
    const cls = { none: "", pending: " review", rejected: " redo", cleared: " done" }[st], p = REQ_PILL[st];
    return `<div class="req${cls}"><span class="st-ic">${st === "pending" ? svg("clock") : st === "rejected" ? "!" : st === "cleared" ? svg("check") : ""}</span><span class="req-b"><b>${esc(title)} <span class="pill ${p[0]}">${p[1]}</span></b>${body}</span>${acts ? `<div class="req-acts">${acts}</div>` : ""}</div>`;
  }
  const viewBtn = (key, label) => `<button type="button" class="btn ghost sm" data-view="${key}" aria-label="View file: ${esc(label)}">View file</button>`;
  // 283B and Onboarding letter are filled in and signed on pdfFiller: a button opens it, and there's nothing to upload.
  const PDFF = ["form_283b", "onboarding"];
  function pdfBtn(r, todo) {
    const p = PDFF.includes(r.key) && pdfLinks()[r.key];
    return p && p[1] && todo ? `<a class="btn primary sm pdf-btn" href="${esc(p[1])}" target="_blank" rel="noopener">${svg("link")}<span>${esc(p[0])}</span></a>` : "";
  }
  function pdfLinks() { return { form_283b: ["Fill in on pdfFiller", "https://pdf.ac/mWRl_3np"], onboarding: ["Sign on pdfFiller", DATA.onboarding_link || ""] }; }
  function newReqRow(r, links) {
    const st = reqState(r), link = PDFF.includes(r.key) ? null : links[r.key];
    if (PDFF.includes(r.key)) r = { ...r, upload: false };
    const note = st === "pending" ? "We received it. Our staff is reviewing it." : st === "rejected" ? "Please upload a new copy. " + (r.review_note || "") : st === "cleared" ? (r.file ? "On file: " + r.file + "." : "Nothing more to do here.") + (r.upload ? " A new copy goes back to review." : "") : r.help;
    return reqRow(st, r.label, `<small>${esc(note)}</small>${(st === "none" || st === "rejected") && link ? `<a href="${link[1]}" target="_blank" rel="noopener">${esc(link[0])} ›</a>` : ""}`,
      (r.view ? viewBtn(r.key, r.label) : "") + pdfBtn(r, st === "none" || st === "rejected") + (r.upload ? `<label class="btn ${st === "none" || st === "rejected" ? "primary" : "ghost"} sm up-btn" data-up="${r.key}">${svg("up")}<span>${upWord(r)}</span><input type="file" accept="application/pdf,image/*" hidden></label>` : ""));
  }
  // The copy the school signs: the student can never replace it. It opens with the "Your 283B" card once it's released.
  function schoolRow(cb) {
    if (!cb) return "";
    return `<div class="req locked"><span class="st-ic">${svg("lock")}</span><span class="req-b"><b>School-signed 283B <span class="pill ${cb.released ? "ok" : ""}">${cb.released ? "Ready" : "Locked"}</span></b><small>${cb.released ? "Provided by the school. Download it from “Your 283B is ready” at the top of this page." : "Provided by the school after you finish the program. You don't upload this one, and it can't be replaced."}</small></span></div>`;
  }
  function newOasysRow(s, o) {
    const st = reqState(o), num = s.oasys_number || "", approved = s.oasys_status === "Approved", keep = !!o.file && o.review !== "rejected";
    const note = (num ? "Application number " + num + ". " : "") + (st === "pending" ? "We received your number and screenshot. Our staff is reviewing them." : st === "rejected" ? "Please send a new screenshot. " + (o.review_note || "") : st === "cleared" ? "Nothing more to do here." : "Apply on OASYS, then send your application number and a screenshot that shows your submitted application with that number.");
    const form = `<form class="oa-two" id="oa-form" novalidate><label for="oa-num">Application number</label><input id="oa-num" type="text" autocomplete="off" maxlength="40" value="${esc(num)}">
        <label for="oa-file">Screenshot${keep ? " (only if you want to change it)" : ""}</label><input id="oa-file" type="file" accept="application/pdf,image/*">
        <button type="submit" class="btn primary sm">Send for review</button></form><small class="oa-err" id="oa-err" role="alert" hidden></small>`;
    return reqRow(st, "OASYS application", `<small>${esc(note)}</small>${st === "none" ? `<a href="https://calacenursingacademy.com/oasys" target="_blank" rel="noopener">How to apply on OASYS ›</a>` : ""}
      ${approved ? "" : st === "none" || st === "rejected" ? form : `<details class="oa-more"><summary>Change the number or screenshot</summary>${st === "cleared" ? `<small>Changes go back to review.</small>` : ""}${form}</details>`}`, o.view ? viewBtn("oasys", "OASYS screenshot") : "");
  }
  // A file from the student function, with this student's sign-in. Throws the server's own message.
  async function fetchFile(route, body) {
    const { data } = await sb.auth.getSession();
    const r = await fetch(API + route, { method: "POST", headers: { apikey: CFG.supabaseKey, Authorization: "Bearer " + (data.session && data.session.access_token), ...(body instanceof FormData ? {} : { "Content-Type": "application/json" }) }, body: body instanceof FormData ? body : JSON.stringify(body || {}) });
    if (!r.ok) { const j = await r.json().catch(() => ({})); throw new Error(j.error || "That didn't work. Please try again."); }
    return r;
  }
  function wireReqUpdate() {
    document.querySelectorAll("[data-view]").forEach(b => b.onclick = async () => {
      const win = window.open("", "_blank");   // opened inside the click so pop-up blockers allow it
      if (win) win.document.write("<p style='font:15px system-ui;padding:24px'>Opening your file…</p>");
      b.disabled = true; b.textContent = "Opening…";
      try {
        const r = await fetchFile("my_file", { requirement: b.dataset.view }), blob = await r.blob(), url = URL.createObjectURL(blob);
        const name = decodeURIComponent(((r.headers.get("content-disposition") || "").match(/filename\*=UTF-8''([^;]+)/) || [0, "document"])[1]);
        const shows = /^(application\/pdf|image\/(jpeg|png|webp|gif))/.test(blob.type);   // browsers can't show every phone photo (HEIC): those download instead
        if (win && shows) { win.opener = null; win.location = url; }
        else { if (win) win.close(); const a = document.createElement("a"); a.href = url; a.download = name; document.body.appendChild(a); a.click(); a.remove(); }
        setTimeout(() => URL.revokeObjectURL(url), 60000);
      } catch (e) { if (win) win.close(); toast(e.message); }
      b.disabled = false; b.textContent = "View file";
    });
    const oa = document.getElementById("oa-form"); if (!oa) return;
    oa.onsubmit = async e => {
      e.preventDefault();
      const o = DATA.req_update.oasys, inp = document.getElementById("oa-num"), fi = document.getElementById("oa-file"), err = document.getElementById("oa-err"), btn = oa.querySelector("button"), num = inp.value.trim(), f = fi.files[0];
      const fail = (m, at) => { err.hidden = false; err.textContent = m; if (at) at.focus(); }; err.hidden = true;
      if (!/^[A-Za-z0-9][A-Za-z0-9 -]{2,39}$/.test(num)) return fail("Enter your OASYS application number (letters and numbers only).", inp);
      if (!f && !(o.file && o.review !== "rejected")) return fail("Add a screenshot that shows your submitted application and its number.", fi);
      if (f && f.size > 10 * 1024 * 1024) return fail("That file is over 10 MB. Try a smaller photo or a PDF.", fi);
      if (f && f.type && !/^(application\/pdf|image\/)/.test(f.type)) return fail("Upload a PDF or a photo.", fi);
      if (!f && num === String(DATA.student.oasys_number || "")) return fail("Nothing changed yet. Edit the number or choose a new screenshot.", inp);
      btn.disabled = true; btn.textContent = "Sending…";
      try { const fd = new FormData(); fd.append("number", num); if (f) fd.append("file", f, f.name || "screenshot"); await fetchFile("oasys", fd); DATA = await api("me"); requirements(); toast("Sent. Our staff will review your OASYS details."); }
      catch (x) { fail(x.message); btn.disabled = false; btn.textContent = "Send for review"; }
    };
  }
  const REVIEWED = ["live_scan", "tb_test", "physical_exam"];   // staff approve these after the student uploads them
  const upWord = r => r.review === "rejected" ? "Upload new copy" : r.done || r.review === "pending" ? "Replace" : "Upload";
  function requirements() {
    const { requirements: reqs, documents, student: s } = DATA;
    // The OASYS row is listed with the others, so it counts toward "x of y done" too.
    const ru = DATA.req_update, oasysDone = ru ? ru.oasys.done : !!(s.oasys_status && s.oasys_status !== "Not started"), done = reqs.filter(r => ru ? reqState(r) === "cleared" : r.done).length + (oasysDone ? 1 : 0);
    const links = { form_283b: ["Fill in the 283B form", "https://pdf.ac/mWRl_3np"], live_scan: ["Live Scan form", "https://calacenursingacademy.com/forms/"], tb_test: ["Forms and instructions", "https://calacenursingacademy.com/forms/"], physical_exam: ["Physical exam form", "https://calacenursingacademy.com/forms/"] };
    // Your 283B: the school-signed copy, once everything is done and the office releases it.
    const cb = DATA.cert_283b;
    const certCard = !cb ? "" : cb.released
      ? `<div class="card cert ready"><h2>${svg("check")} Your 283B is ready</h2><p>Congratulations on finishing your program! Download your school-signed CDPH 283B and keep a copy for your records.</p>
          <button type="button" class="btn primary" id="cert-dl">${svg("down")}<span>Download your 283B</span></button></div>`
      : `<div class="card cert"><h2>Your 283B <small class="muted">${cb.items.filter(i => i.done).length} of ${cb.items.length} done</small></h2>
          <p class="muted">When everything below is done, the office signs your CDPH 283B and you can download it here. We'll email you when it's ready.</p>
          <div class="reqs">${cb.items.map(i => `<div class="req${i.done ? " done" : ""}"><span class="st-ic">${i.done ? svg("check") : ""}</span><span class="req-b"><b>${esc(i.label)}</b>${i.detail ? `<small>${esc(i.detail)}</small>` : ""}</span></div>`).join("")}</div>
          ${cb.complete ? `<p class="small muted">You've finished everything. The office is preparing your signed 283B.</p>` : ""}</div>`;
    pane((cb && cb.released ? certCard : "") + `<div class="card"><h2>Your requirements <small class="muted">${done} of ${reqs.length + 1} ${ru ? "cleared" : "done"}</small></h2>
        <p class="muted">Complete these before your first clinical day. Upload a clear photo or PDF of each document: no blur, glare or cut-off edges. If something can't be read, the office will ask you for a new copy.${ru ? " Each item is cleared after our staff checks it." : ""}</p>
        <p class="note conf"><b>Your documents are confidential.</b> We use them only for enrollment and school requirements. We’ll contact you if we have questions or anything is missing. After your program, we may move your files to a restricted archive. <b>Please keep a copy for your records.</b></p>
        <div class="reqs">${ru ? reqs.map(r => newReqRow(r, links) + (r.key === "form_283b" ? schoolRow(cb) : "")).join("") + newOasysRow(s, ru.oasys) : reqs.map(r => `<div class="req${r.review === "pending" ? " review" : r.review === "rejected" ? " redo" : r.done ? " done" : ""}"><span class="st-ic">${r.review === "pending" ? svg("clock") : r.review === "rejected" ? "!" : r.done ? svg("check") : ""}</span><span class="req-b"><b>${esc(r.label)}${r.review === "pending" ? ` <span class="pill warn">Under review</span>` : r.review === "rejected" ? ` <span class="pill bad">New copy needed</span>` : ""}</b>
          <small>${esc(r.review === "pending" ? "We received your file. Our staff is reviewing it." : r.review === "rejected" ? "Please upload a new copy. " + (r.review_note || "") : r.done ? (REVIEWED.includes(r.key) ? "Approved" : "Received") + (r.file ? ": " + r.file : "") : r.help)}</small>
          ${!r.done && r.review !== "pending" && links[r.key] && !PDFF.includes(r.key) ? `<a href="${links[r.key][1]}" target="_blank" rel="noopener">${esc(links[r.key][0])} ›</a>` : ""}</span>
          ${pdfBtn(r, !r.done && r.review !== "pending")}${r.upload && !PDFF.includes(r.key) ? `<label class="btn ${r.done || r.review === "pending" ? "ghost" : "primary"} sm up-btn" data-up="${r.key}">${svg("up")}<span>${upWord(r)}</span><input type="file" accept="application/pdf,image/*" hidden></label>` : ""}</div>`).join("") + oasysRow(s, oasysDone)}</div></div>
      <div class="card"><h2>Documents on file</h2>${documents.length ? documents.map(d => `<div class="docrow">${svg(d.review === "pending" ? "clock" : d.review === "rejected" ? "up" : "check")}<span><b>${esc(d.kind)}</b><small>${esc(d.name || "")} · ${esc(shortDate(d.date))}${d.review === "pending" ? " · Under review" : d.review === "rejected" ? " · New copy needed" : ""}</small></span></div>`).join("") : `<p class="muted">No documents on file yet.</p>`}
        <p class="small muted">Trouble uploading? Email the document to <a href="mailto:docs@cna.school?subject=${encodeURIComponent("Documents – " + s.first_name + " " + s.last_name)}">docs@cna.school</a> with your full name in the subject.</p></div>`
      + (cb && !cb.released ? certCard : ""));
    const dl = document.getElementById("cert-dl");
    if (dl) dl.onclick = async () => {
      dl.disabled = true; dl.querySelector("span").textContent = "Downloading…";
      try {
        const { data } = await sb.auth.getSession();
        const r = await fetch(API + "cert_283b", { method: "POST", headers: { apikey: CFG.supabaseKey, Authorization: "Bearer " + (data.session && data.session.access_token) } });
        if (!r.ok) { const j = await r.json().catch(() => ({})); throw new Error(j.error || "The download didn't work. Please try again."); }
        const name = decodeURIComponent(((r.headers.get("content-disposition") || "").match(/filename\*=UTF-8''([^;]+)/) || [0, "CAL-ACE-283B.pdf"])[1]);
        const url = URL.createObjectURL(await r.blob()), a = document.createElement("a");
        a.href = url; a.download = name; document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(url), 60000);
      } catch (e) { toast(e.message); }
      dl.disabled = false; dl.querySelector("span").textContent = "Download your 283B";
    };
    if (ru) wireReqUpdate();
    const oa = document.getElementById("oa-form");
    if (oa && !ru) oa.onsubmit = async e => {
      e.preventDefault();
      const inp = document.getElementById("oa-num"), err = document.getElementById("oa-err"), btn = oa.querySelector("button"), num = inp.value.trim();
      err.hidden = true;
      if (!/^[A-Za-z0-9][A-Za-z0-9 -]{2,39}$/.test(num)) { err.hidden = false; err.textContent = "Enter your OASYS application number (letters and numbers only)."; inp.focus(); return; }
      btn.disabled = true; btn.textContent = "Saving…";
      try { const r = await api("oasys", { method: "POST", body: JSON.stringify({ number: num }) });
        DATA = await api("me"); requirements(); toast(r.changed ? "OASYS application number saved. Thank you!" : "Nothing changed."); }
      catch (x) { err.hidden = false; err.textContent = x.message; btn.disabled = false; btn.textContent = "Save"; }
    };
    document.querySelectorAll("[data-up] input").forEach(inp => inp.onchange = async () => {
      const f = inp.files[0], lab = inp.closest("[data-up]"), key = lab.dataset.up; inp.value = ""; if (!f) return;
      if (f.size > 10 * 1024 * 1024) { toast("That file is over 10 MB. Try a smaller photo or a PDF."); return; }
      if (f.type && !/^(application\/pdf|image\/)/.test(f.type)) { toast("Upload a PDF or a photo."); return; }
      const label = (reqs.find(r => r.key === key) || {}).label || "Document";
      document.querySelectorAll("[data-up]").forEach(b => b.classList.add("busy")); lab.querySelector("span").textContent = "Uploading…";
      try {
        const fd = new FormData(); fd.append("requirement", key); fd.append("file", f, f.name || "upload");
        const { data } = await sb.auth.getSession();
        const r = await fetch(API + "upload", { method: "POST", headers: { apikey: CFG.supabaseKey, Authorization: "Bearer " + (data.session && data.session.access_token) }, body: fd });
        const j = await r.json().catch(() => ({})); if (!r.ok) throw new Error(j.error || "The upload didn't go through. Please try again.");
        DATA = await api("me"); requirements(); toast((DATA.requirements.find(r => r.key === key) || {}).review === "pending" ? `${label} uploaded. It's now ${DATA.req_update ? "pending" : "under"} review by our staff.` : `${label} uploaded. Thank you!`);
      } catch (e) { toast(e.message); document.querySelectorAll("[data-up]").forEach(b => b.classList.remove("busy")); lab.querySelector("span").textContent = upWord(reqs.find(r => r.key === key) || {}); }
    });
  }

  // ---------------------------------------------------------------- Announcements
  function announcements() {
    const a = DATA.announcements;
    pane(`<div class="card"><h2>Announcements</h2>${a.length ? a.map(x => `<article class="ann${x.pinned ? " pinned" : ""}"><p class="ann-d">${x.pinned ? "Pinned · " : ""}${esc(shortDate(x.date))}</p><h3>${esc(x.title)}</h3>${x.body ? `<p style="white-space:pre-line">${esc(x.body)}</p>` : ""}</article>`).join("") : `<p class="muted">No announcements right now. Check back here for updates from the school.</p>`}</div>`);
  }

  // ---------------------------------------------------------------- My info
  function profile() {
    const s = DATA.student;
    pane(`<div class="card"><h2>My information</h2><p class="muted">Keep your phone, address and emergency contact current. To change your name, date of birth or email, text us at (408) 256-1347.</p>
        <dl class="kv"><div><dt>Name</dt><dd>${esc(s.first_name + " " + s.last_name)}</dd></div><div><dt>Email</dt><dd>${esc(s.email)}</dd></div>
          <div><dt>Date of birth</dt><dd>${esc(s.date_of_birth ? shortDate(s.date_of_birth) : "—")}</dd></div>${s.student_code ? `<div><dt>Student ID</dt><dd>${esc(s.student_code)}</dd></div>` : ""}</dl>
        <form id="pf" class="fgrid" novalidate>
          <div class="f"><label for="p-phone">Mobile phone</label><input id="p-phone" type="tel" value="${esc(s.phone || "")}"></div>
          <div class="f w"><label for="p-address">Home address</label><input id="p-address" value="${esc(s.address || "")}"></div>
          <div class="f"><label for="p-ecn">Emergency contact name</label><input id="p-ecn" value="${esc(s.emergency_name || "")}"></div>
          <div class="f"><label for="p-ecp">Emergency contact phone</label><input id="p-ecp" type="tel" value="${esc(s.emergency_phone || "")}"></div>
          <p class="err w" id="p-err" hidden></p><div class="w"><button class="btn primary" type="submit" id="p-save">Save changes</button></div></form></div>
      <div class="card"${staffView() ? " hidden" : ""}><h2>Password</h2><p class="muted">Set or change the password you use to sign in. At least 8 characters.</p>
        <form id="pwf" class="fgrid" novalidate><div class="f"><label for="pw1">New password</label><input id="pw1" type="password" autocomplete="new-password"></div>
          <div class="f"><label for="pw2">Confirm new password</label><input id="pw2" type="password" autocomplete="new-password"></div>
          <p class="err w" id="pw-err" hidden></p><div class="w"><button class="btn primary" type="submit" id="pw-save">Save password</button></div></form></div>`);
    $("pf").onsubmit = async e => {
      e.preventDefault(); const b = $("p-save"), err = $("p-err"); err.hidden = true; b.disabled = true;
      try { const r = await api("profile", { method: "POST", body: JSON.stringify({ phone: $("p-phone").value, address: $("p-address").value, emergency_name: $("p-ecn").value, emergency_phone: $("p-ecp").value }) });
        Object.assign(DATA.student, { phone: $("p-phone").value.trim(), address: $("p-address").value.trim(), emergency_name: $("p-ecn").value.trim(), emergency_phone: $("p-ecp").value.trim() });
        toast(r.changed ? "Saved. Thank you for keeping your details current." : "Nothing changed."); }
      catch (x) { err.hidden = false; err.textContent = x.message; }
      b.disabled = false;
    };
    $("pwf").onsubmit = async e => {
      e.preventDefault(); const err = $("pw-err"), a = $("pw1").value, b2 = $("pw2").value; err.hidden = true;
      if (a.length < 8) { err.hidden = false; err.textContent = "Use at least 8 characters."; return; }
      if (a !== b2) { err.hidden = false; err.textContent = "The passwords don't match."; return; }
      $("pw-save").disabled = true;
      const { error } = await sb.auth.updateUser({ password: a, data: { has_password: true } });
      $("pw-save").disabled = false;
      if (error) { err.hidden = false; err.textContent = error.message; return; }
      $("pw1").value = $("pw2").value = ""; toast("Password saved. Next time, sign in with your email and this password.");
    };
  }

  // ---------------------------------------------------------------- Attendance
  // Theory (and make-up) days: press Check-in any time that day, then the class Zoom link appears.
  // Clinical days are marked by CAL ACE. A past class with nothing recorded counts as absent.
  const ATT_KIND = { theory: "Theory", clin: "Clinical", makeup: "Make-up class", cmk: "Clinical make-up" };
  const ATT_ST = { present: ["okc", "Present"], absent: ["badc", "Absent"], today: ["warnc", "Today"], upcoming: ["", "Upcoming"], none: ["", "Not required"] };
  // draw/again: where it's shown. The classroom's Attendance tab passes its own, and theoryOnly when its clinicals are listed below.
  function attendance(draw = pane, again = () => attendance(), theoryOnly = false, extra = "") {
    const A = DATA.attendance || { days: [] }, T = A.today, days = (A.days || []).filter(d => !theoryOnly || (d.kind !== "clin" && d.kind !== "cmk"));
    const past = days.filter(d => d.status === "present" || d.status === "absent");
    // Hours: the program's theory / clinical hours spread evenly over the class days on the student's calendar
    // (e.g. 60 theory hours over 15 theory days = 4 hours a day). The server can send other totals in attendance.hours.
    const HRS = { theory: 60, clin: 100, ...((A.hours) || {}) };
    const hrs = n => (Math.round(n * 10) / 10).toLocaleString("en-US");
    const count = k => { const req = days.filter(d => d.kind === k), p = req.filter(d => d.status === "present").length, per = req.length ? HRS[k] / req.length : 0;
      return `<div><b>${hrs(p * per)}</b> of ${hrs(HRS[k])} hours <small>${k === "clin" ? "Clinical" : "Theory"} hours attended${req.length ? ` · ${p} of ${req.length} days` : ""}</small></div>`; };
    const absentN = past.filter(d => d.status === "absent").length;
    const today = A.zoom ? zoomCard(A) : !A.enabled ? "" : T ? `<div class="card att-today">
        <h2>Today's class</h2><p class="muted">${esc(ATT_KIND[T.kind] || "Class")}${T.label ? " · " + esc(T.label) : ""}</p>
        ${T.status === "absent" ? `<p class="note">CAL ACE marked you absent for today. Text us at (408) 256-1347 if that's a mistake.</p>`
          : T.checked_in ? `<p class="okc"><b>You're checked in.</b></p>${T.zoom ? `<a class="btn primary big" href="${esc(T.zoom)}" target="_blank" rel="noopener">${svg("link")}Join class on Zoom</a>` : T.zoom_on === false ? "" : `<p class="muted">The Zoom link isn't posted yet. Text us at (408) 256-1347.</p>`}`
          : `<p>Check in to mark yourself present${T.zoom_on === false ? "" : " and get the Zoom link"}.</p><button class="btn primary big" type="button" id="att-in">${svg("check")}Check in</button><p class="err" id="att-err" hidden></p>`}</div>`
      : `<div class="card"><h2>Today</h2><p class="muted">There's no class to check in to today.</p></div>`;
    draw(`${today}
      <div class="card"><h2>${theoryOnly ? "Theory attendance" : "My attendance"}</h2><div class="att-sum">${count("theory")}${theoryOnly ? "" : count("clin")}${absentN ? `<div class="bad"><b>${absentN}</b><small>${absentN === 1 ? "class" : "classes"} missed</small></div>` : ""}</div>
        ${absentN ? `<p class="muted">Missed a class? Text us at (408) 256-1347 to book a make-up.</p>` : ""}
        ${days.length ? `<table class="tbl att-tbl"><thead><tr><th>Date</th><th>Class</th><th>Status</th></tr></thead><tbody>${days.slice().sort((a, b) => b.day.localeCompare(a.day)).filter(d => d.status !== "upcoming").concat(days.filter(d => d.status === "upcoming").slice(0, 5)).map(d => `<tr><td>${esc(shortDate(d.day))}</td><td>${esc(ATT_KIND[d.kind] || d.kind)}${d.label ? `<small class="muted"> · ${esc(d.label)}</small>` : ""}</td><td><span class="${ATT_ST[d.status][0]}">${ATT_ST[d.status][1]}</span>${d.self && d.at ? `<small class="muted"> · checked in ${esc(new Date(d.at).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" }))}</small>` : ""}${d.note ? `<small class="muted"> · ${esc(d.note)}</small>` : ""}</td></tr>`).join("")}</tbody></table>`
          : `<p class="muted">Your class days appear here once you have a start date.</p>`}</div>${extra}`);
    wireZoom();
    if ($("att-in")) $("att-in").onclick = async () => {
      const b = $("att-in"), err = $("att-err"); b.disabled = true; b.textContent = "Checking in…"; err.hidden = true;
      try { const r = await api("checkin", { method: "POST", body: "{}" }); DATA = await api("me"); again(); if (r.zoom) window.open(r.zoom, "_blank", "noopener"); }
      catch (e) { b.disabled = false; b.innerHTML = svg("check") + "Check in"; err.hidden = false; err.textContent = e.message; }
    };
  }

  // ---------------------------------------------------------------- LMS
  // One place for everything academic. Today's online class sits on top (check in, then join on Zoom);
  // tools that aren't open yet are shown greyed out as "Coming soon".
  let LMSV = "";   // "" = the LMS tiles, "schedule" = the published Program Schedule
  // The official Program Schedule CAL ACE published for this start date: each class day and its curriculum items.
  function lmsSchedule() {
    const P = DATA.schedule, items = (P && P.items) || [];
    const days = [...new Set(items.map(i => i.kind + "|" + i.day))].map(k => { const [kind, day] = k.split("|"); return { kind, day }; }).sort((a, b) => a.day.localeCompare(b.day) || a.kind.localeCompare(b.kind));
    const n = {}; days.forEach(d => { n[d.kind] = (n[d.kind] || 0) + 1; d.no = n[d.kind]; });
    const hr = x => (Math.round(Number(x || 0) * 100) / 100).toLocaleString("en-US");
    const hybrid = DATA.student && DATA.student.program !== "in_person";
    pane(`<button type="button" class="btn ghost sm" id="lms-back">‹ Back</button>
      <div class="card"><h2>Official Program Schedule</h2><p class="muted">Version ${esc(P.version)}${P.published_at ? ` · published ${esc(shortDate(String(P.published_at).slice(0, 10)))}` : ""}. Days marked today are highlighted.</p>
      ${days.map(d => { const its = items.filter(i => i.kind === d.kind && i.day === d.day).sort((a, b) => (a.seq || 0) - (b.seq || 0));
        return `<section class="ps-day${d.day === DATA.today ? " today" : ""}"><header><b>${d.kind === "clin" ? "Clinical" : "Theory"} day ${d.no}</b> <span>${esc(new Date(d.day + "T00:00:00").toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric" }))}${d.kind === "theory" && hybrid ? " · AM 9–1 or PM 5–9" : ""}</span><em>${hr(its.reduce((a, i) => a + Number(i.hours || 0), 0))} h</em></header>
          <ul>${its.map(i => `<li><span class="ps-m">${i.module ? "Module " + esc(i.module) : ""}${i.item_code ? " · " + esc(i.item_code) : ""}</span>${esc(i.topic)}<small>${hr(i.hours)} h${i.instructor ? " · " + esc(i.instructor) : ""}</small></li>`).join("")}</ul></section>`; }).join("") || `<p class="muted">Nothing on the schedule yet.</p>`}</div>`);
    $("lms-back").onclick = () => { LMSV = ""; lms(); window.scrollTo({ top: 0, behavior: "smooth" }); };
    const td = document.querySelector(".ps-day.today"); if (td && td.scrollIntoView) td.scrollIntoView({ block: "center" });
  }
  // Program Materials lists: [title, which materials, note]
  const MODULES = ["Introduction", "Patient Rights", "Interpersonal Skills", "Prevention and Management of Catastrophe and Unusual Occurrences", "Body Mechanics", "Medical and Surgical Asepsis", "Weights and Measures", "Patient Care Skills", "Patient Care Procedures", "Vital Signs", "Nutrition", "Emergency Procedures", "Long-Term Care Patient", "Rehabilitative Nursing", "Observation and Charting", "Death and Dying", "Abuse"];
  const LMS_LISTS = {
    modules: ["Modules", m => m.section === "module" || m.section === "final", ""],
    slides: ["Slides", m => m.kind === "slides", ""],
    videos: ["Learning Videos", m => m.kind === "video", ""],
    reviewers: ["Reviewers", m => m.section === "reviewers", "Practice materials to help you study. They aren't graded and don't count toward your grade."],
    resources: ["Resources", m => ["live", "general", "additional"].includes(m.section), ""],
  };
  const MAT_SEC = { live: "Live classes & Zoom", general: "Program resources", reviewers: "Reviewers", final: "Final examination", additional: "Additional resources" };
  const MAT_KIND = { slides: ["Slides", "slides"], reading: ["Reading", "book"], video: ["Video", "play"], link: ["Link", "link"], file: ["File", "folder"] };
  function lmsList(v) {
    const [title, pick, note] = LMS_LISTS[v], all = (DATA.materials || []).filter(pick);
    const groupOf = m => m.section === "module" ? `Module ${m.module}: ${MODULES[m.module - 1] || ""}` : MAT_SEC[m.section] || "";
    const order = m => m.section === "module" ? m.module : m.section === "final" ? 100 : ["live", "general", "reviewers", "additional"].indexOf(m.section) - 10;
    const groups = [...new Set(all.slice().sort((a, b) => order(a) - order(b)).map(groupOf))];
    const host = u => { try { const h = new URL(u).hostname.replace(/^www\./, ""); return /youtu/.test(h) ? "YouTube" : /docs\.google|drive\.google/.test(h) ? "Google Drive" : h; } catch (e) { return ""; } };
    const row = m => `<li><button type="button" class="mat-item" data-mid="${m.id}">${svg((MAT_KIND[m.kind] || MAT_KIND.link)[1])}<span><b>${esc(m.title)}</b><small>${esc((MAT_KIND[m.kind] || MAT_KIND.link)[0])}${m.topic ? " · " + esc(m.topic) : ""} · ${m.file ? esc(m.file) : esc(host(m.url))}</small>${m.description ? `<em>${esc(m.description)}</em>` : ""}</span></button></li>`;
    pane(`<button type="button" class="btn ghost sm" id="lms-back">‹ Back</button>
      <div class="card"><h2>${esc(title)}</h2>${note ? `<p class="muted">${esc(note)}</p>` : ""}
      ${groups.map(g => `<section class="mat-grp"><h3>${esc(g)}</h3><ul>${all.filter(m => groupOf(m) === g).map(row).join("")}</ul></section>`).join("") || `<p class="muted">Nothing posted yet.</p>`}</div>`);
    $("lms-back").onclick = () => { LMSV = ""; lms(); window.scrollTo({ top: 0, behavior: "smooth" }); };
    document.querySelectorAll("[data-mid]").forEach(b => b.onclick = async () => {
      const m = all.find(x => x.id === +b.dataset.mid); if (!m) return;
      if (m.url) { window.open(m.url, "_blank", "noopener"); return; }
      const win = window.open("", "_blank");   // open now so the browser doesn't block it while the link is made
      try { const r = await api("material", { method: "POST", body: JSON.stringify({ id: m.id }) }); if (win) win.location = r.url; else window.open(r.url, "_blank", "noopener"); }
      catch (e) { if (win) win.close(); toast(e.message); }
    });
  }
  // ---- Quizzes and grades. Scores show to 2 decimals and are never rounded up (97.88%, 78.5%); 79% passes.
  let QZL = [], TAKE = null;   // TAKE: the attempt being taken { attempt, title, questions, answers, ... }
  const pct = x => x == null ? "–" : (Math.floor(Number(x) * 100 + 1e-6) / 100) + "%";
  const when = iso => iso ? new Date(iso).toLocaleString("en-US", { weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }) : "";
  // Overall grade: the average of the module quizzes graded so far.
  const gradeAvg = () => { const m = QZL.filter(q => !q.is_final && q.official != null); return m.length ? { avg: m.reduce((a, q) => a + Number(q.official), 0) / m.length, n: m.length } : null; };
  const back = () => { LMSV = ""; lms(); window.scrollTo({ top: 0, behavior: "smooth" }); };
  const qzStatus = q => q.in_progress ? `<span class="pill warn">In progress</span>` : q.official != null ? `<span class="pill ${q.passed ? "ok" : "bad"}">${q.passed ? "Passed" : "Not passed"} · ${pct(q.official)}</span>`
    : q.overdue ? `<span class="pill bad">Past due</span>` : `<span class="pill">Not taken</span>`;
  function lmsQuizzes() {
    const pass = DATA.quiz_pass || 79;
    pane(`<button type="button" class="btn ghost sm" id="lms-back">‹ Back</button>
      <div class="card"><h2>Quizzes</h2><p class="muted">A minimum score of ${pass}% is required for each quiz. If you fail, you must pass on your first retake. Deadlines are 5 PM Pacific time.</p>
      <ul class="qz-list">${QZL.map(q => `<li><div><b>${esc(q.is_final ? q.title : `Module ${q.module}: ${q.title.replace(/^Module \d+ Quiz:\s*/i, "")}`)}</b>
        <small>${q.questions} ${q.questions === 1 ? "question" : "questions"}${q.time_limit_min ? ` · ${q.time_limit_min} minutes` : ""} · ${q.due_at ? `${q.overdue ? "Was due" : "Due"} ${esc(when(q.due_at))}` : "No deadline yet"}${q.attempts.length ? ` · ${q.attempts.length} ${q.attempts.length === 1 ? "try" : "tries"}` : ""}${q.late ? " · submitted late" : ""}</small></div>
        ${qzStatus(q)}<div class="qz-acts">${q.review ? `<button class="btn ghost sm" type="button" data-qrev="${q.id}">Review quiz</button>` : ""}<button class="btn ${q.passed ? "ghost" : "primary"} sm" type="button" data-qgo="${q.id}">${q.in_progress ? "Continue" : q.attempts.length ? "Retake" : "Start"}</button></div></li>`).join("")}</ul></div>`);
    $("lms-back").onclick = back;
    document.querySelectorAll("[data-qgo]").forEach(b => b.onclick = () => quizStart(+b.dataset.qgo, b));
    document.querySelectorAll("[data-qrev]").forEach(b => b.onclick = () => quizReview(+b.dataset.qrev, b));
  }
  async function quizStart(id, btn) {
    btn.disabled = true; btn.textContent = "Opening…";
    try { const r = await api("quiz_start", { method: "POST", body: JSON.stringify({ id }) }); TAKE = { ...r, quiz: id }; LMSV = "take"; lms(); window.scrollTo({ top: 0 }); }
    catch (e) { btn.disabled = false; btn.textContent = "Start"; toast(e.message); }
  }
  // A question's picture: fits the page, and opens full size in a new tab. "image" is null when the server couldn't open it.
  const qzPic = (q, i) => !("image" in q) ? "" : q.image ? `<a class="qz-pic" href="${esc(q.image)}" target="_blank" rel="noopener"><img src="${esc(q.image)}" alt="${esc(q.image_alt || `Picture for question ${i + 1}`)}"><small>Tap the picture to see it larger</small></a>` : `<p class="err">${QZ_NOPIC}</p>`;
  const QZ_NOPIC = "The picture for this question didn't load. Your answers are saved. Reload the page to try again.";
  const qzPicWatch = () => document.querySelectorAll(".qz-pic img").forEach(m => { const bad = () => { const p = document.createElement("p"); p.className = "err"; p.textContent = QZ_NOPIC; m.parentNode.replaceWith(p); }; if (m.complete && !m.naturalWidth) bad(); else m.onerror = bad; });
  function quizTake() {
    const T = TAKE, n = T.questions.length;
    const answered = () => Object.keys(T.answers).length;
    pane(`<div class="card qz-take"><div class="qz-top"><div><h2>${esc(T.title)}</h2><p class="muted">Try ${T.attempt_no} · ${n} ${n === 1 ? "question" : "questions"} · your answers save as you go</p></div>${T.time_limit_min ? `<div class="qz-timer" id="qz-timer" aria-live="polite"></div>` : ""}</div>
      ${T.instructions ? `<p class="note">${esc(T.instructions)}</p>` : ""}
      <ol class="qz-qs">${T.questions.map((q, i) => `<li><p class="qz-p">${esc(q.prompt)}</p>${qzPic(q, i)}<div class="qz-opts" role="radiogroup" aria-label="Question ${i + 1}">${q.choices.map((c, j) => `<label class="qz-opt"><input type="radio" name="q${q.id}" value="${j}"${T.answers[q.id] === j ? " checked" : ""}><span>${esc(c)}</span></label>`).join("")}</div></li>`).join("")}</ol>
      <div class="qz-submit"><p class="muted" id="qz-count"></p><p class="err" id="qz-err" hidden></p><button class="btn primary big" type="button" id="qz-send">Submit quiz</button><button class="btn ghost" type="button" id="qz-later">Finish later</button></div></div>`);
    qzPicWatch();
    const count = () => { $("qz-count").textContent = `${answered()} of ${n} answered.`; };
    let saveT = null; const save = () => { clearTimeout(saveT); saveT = setTimeout(() => api("quiz_save", { method: "POST", body: JSON.stringify({ attempt: T.attempt, answers: T.answers }) }).catch(e => { if (/time is up/i.test(e.message)) submit(true); }), 700); };
    document.querySelectorAll(".qz-opt input").forEach(r => r.onchange = () => { T.answers[r.name.slice(1)] = +r.value; count(); save(); });
    count();
    const submit = async auto => {
      clearInterval(T.tick); clearTimeout(saveT); const b = $("qz-send"); if (b) { b.disabled = true; b.textContent = "Submitting…"; }
      try { const r = await api("quiz_submit", { method: "POST", body: JSON.stringify({ attempt: T.attempt, answers: T.answers }) }); TAKE = null; await refresh(); quizResult(r, T, auto); }
      catch (e) { if (b) { b.disabled = false; b.textContent = "Submit quiz"; } const er = $("qz-err"); if (er) { er.hidden = false; er.textContent = e.message; } }
    };
    $("qz-send").onclick = () => { const b = $("qz-send"), left = n - answered();
      if (left && b.dataset.sure !== "1") { b.dataset.sure = "1"; b.textContent = `Submit with ${left} unanswered`; return; } submit(false); };
    $("qz-later").onclick = async () => { clearInterval(T.tick); clearTimeout(saveT); try { await api("quiz_save", { method: "POST", body: JSON.stringify({ attempt: T.attempt, answers: T.answers }) }); } catch (e) {} TAKE = null; await refresh(); LMSV = "quizzes"; lms(); };
    if (T.time_limit_min) {
      const end = Date.parse(T.started_at) + T.time_limit_min * 60000;
      const tick = () => { const ms = end - Date.now(), el = $("qz-timer"); if (!el) return clearInterval(T.tick);
        if (ms <= 0) { el.textContent = "Time is up"; clearInterval(T.tick); submit(true); return; }
        const m = Math.floor(ms / 60000), s = Math.floor(ms % 60000 / 1000); el.textContent = `${m}:${String(s).padStart(2, "0")} left`; el.classList.toggle("low", ms < 120000); };
      clearInterval(T.tick); T.tick = setInterval(tick, 1000); tick();
    }
  }
  function quizResult(r, T, auto) {
    const pass = DATA.quiz_pass || 79;
    pane(`<div class="card qz-result ${r.passed ? "ok" : "bad"}"><h2>${esc(T.title)}</h2>${auto ? `<p class="note">Time ran out, so your answers were submitted.</p>` : ""}
      <p class="qz-score">${pct(r.score)}</p><p><b>${r.correct} of ${r.total} correct${r.possible && r.possible !== r.total ? ` (${r.earned} of ${r.possible} points)` : ""}.</b> ${r.passed ? "You passed." : `A minimum score of ${pass}% is required for each quiz. If you fail, you must pass on your first retake.`}${r.late ? " It was submitted after the deadline." : ""}</p>
      <p class="muted">Official score for this quiz: <b>${pct(r.official)}</b> ${r.official_passed ? "(passed)" : "(not passed yet)"}.</p>
      <div class="qz-acts">${r.passed ? "" : `<button class="btn primary" type="button" data-qgo="${T.quiz}">Take it again</button>`}${r.review ? `<button class="btn ghost" type="button" data-qrev="${T.quiz}">Review quiz</button>` : ""}<button class="btn ghost" type="button" id="qz-list">Back to quizzes</button></div></div>`);
    $("qz-list").onclick = () => { LMSV = "quizzes"; lms(); };
    document.querySelectorAll("[data-qgo]").forEach(b => b.onclick = () => quizStart(+b.dataset.qgo, b));
    document.querySelectorAll("[data-qrev]").forEach(b => b.onclick = () => quizReview(+b.dataset.qrev, b));
  }
  // A passed quiz, read-only: the student's own answers, each marked. The server never sends the answer key.
  async function quizReview(id, btn, from) {
    btn.disabled = true;
    try {
      const r = await api("quiz_review", { method: "POST", body: JSON.stringify({ id }) });
      pane(`<button type="button" class="btn ghost sm" id="lms-back">‹ Back</button>
        <div class="card qz-review"><h2>${esc(r.title)}</h2>${r.unavailable ? `<p class="muted">A review isn't available for this quiz because there's no saved copy of your answers.</p>`
        : `<p class="muted">Try ${r.n} · ${pct(r.score)} · ${esc(when(r.at))} · ${r.questions.filter(q => q.correct).length} of ${r.questions.length} correct</p>
          <ol class="qz-qs">${r.questions.map((q, i) => `<li><p class="qz-p">${esc(q.prompt)}</p>${qzPic(q, i)}<div class="qz-mine ${q.correct ? "right" : "wrong"}"><span><small>Your answer</small>${q.yours == null ? "<em>Not answered</em>" : esc(q.yours)}</span><span class="pill ${q.correct ? "ok" : "bad"}">${q.correct ? "Correct" : "Incorrect"}</span></div></li>`).join("")}</ol>`}</div>`);
      qzPicWatch(); window.scrollTo({ top: 0 }); $("lms-back").onclick = () => { if (from === "hub" && ROOM && ROOM.room) { RV = "hub"; LMSV = ""; room(); } else { LMSV = "quizzes"; lms(); } };
    } catch (e) { btn.disabled = false; toast(e.message); }
  }
  function lmsGrades() {
    const g = gradeAvg(), mods = QZL.filter(q => !q.is_final), fin = QZL.find(q => q.is_final), pass = DATA.quiz_pass || 79;
    const row = q => `<tr><td>${q.is_final ? "Final exam" : "Module " + q.module}</td><td>${q.official != null ? `<b>${pct(q.official)}</b>` : q.overdue ? "Past due" : "–"}</td><td>${q.attempts.length}</td><td>${qzStatus(q)}</td></tr>`;
    pane(`<button type="button" class="btn ghost sm" id="lms-back">‹ Back</button>
      <div class="card"><h2>My grades</h2>
        <div class="gr-sum"><div><b>${g ? pct(g.avg) : "–"}</b><small>Overall grade${g ? ` · ${g.n} of 17 module quizzes so far` : ""}</small></div>${fin ? `<div class="${fin.passed ? "ok" : fin.official != null ? "bad" : ""}"><b>${fin.official != null ? pct(fin.official) : "–"}</b><small>Final exam${fin.official != null ? (fin.passed ? " · passed" : " · not passed yet") : ""}</small></div>` : ""}</div>
        <p class="muted">Your overall grade is the average of your module quiz scores. The final exam is pass/fail on its own. You need ${pass}% to pass each one. Scores aren't rounded up.</p>
        <table class="tbl"><thead><tr><th>Quiz</th><th>Official score</th><th>Tries</th><th>Status</th></tr></thead><tbody>${mods.concat(fin ? [fin] : []).map(row).join("")}</tbody></table></div>`);
    $("lms-back").onclick = back;
  }
  // Classmates (first name and last initial) and instructors on the student's start date.
  function lmsMembers() {
    const M = DATA.members, chip = n => `<li><span class="mem-av">${esc(n.slice(0, 1))}</span>${esc(n)}</li>`;
    pane(`<button type="button" class="btn ghost sm" id="lms-back">‹ Back</button>
      <div class="card"><h2>Members</h2>
        <h3 class="mem-h">Instructors</h3>${M.instructors.length ? `<ul class="mem-grid">${M.instructors.map(chip).join("")}</ul>` : `<p class="muted">Your instructors will show here.</p>`}
        <h3 class="mem-h">Classmates · ${M.classmates.length}</h3>${M.classmates.length ? `<ul class="mem-grid">${M.classmates.map(chip).join("")}</ul>` : `<p class="muted">No classmates listed yet.</p>`}
        <p class="muted small">Only names are shown here. Contact details stay private.</p></div>`);
    $("lms-back").onclick = back;
  }
  // Reload the dashboard data after a quiz so tiles and lists are current.
  async function refresh() { try { const [d, r] = await Promise.all([api("me"), ROOM ? api("room").catch(() => null) : null]); DATA = d; QZL = DATA.quizzes || []; if (r && r.enabled) ROOM = r; } catch (e) {} }
  function lms() {
    QZL = DATA.quizzes || [];
    if (LMSV === "take" && TAKE) return quizTake();
    if (!ROOM_READY && !LMSV) return pane(`<div class="card"><h2>Learning Management System</h2><p class="muted">Loading…</p></div>`);
    if (ROOM && ROOM.room && LMSV !== "schedule") { if (LMSV === "quizzes" || LMSV === "grades") RV = "scores"; LMSV = ""; return room(); }
    if (LMSV === "quizzes" && QZL.length) return lmsQuizzes();
    if (LMSV === "grades") return lmsGrades();
    if (LMSV === "members" && DATA.members) return lmsMembers();
    if (LMSV === "schedule" && DATA.schedule) return lmsSchedule();
    if (LMS_LISTS[LMSV]) return lmsList(LMSV);
    const A = DATA.attendance || { days: [] }, T = A.today, days = A.days || [];
    const theory = days.filter(d => d.kind === "theory"), present = theory.filter(d => d.status === "present").length;
    const theoryHrs = { theory: 60, ...((A.hours) || {}) }.theory, done = theory.length ? Math.round(present * theoryHrs / theory.length * 10) / 10 : 0;
    const todayCard = A.zoom ? zoomCard(A) : !A.enabled || !T ? "" : `<div class="card lms-today"><h2>Today's online class</h2>
      <p class="muted">${esc(ATT_KIND[T.kind] || "Class")}${T.label ? " · " + esc(T.label) : ""}</p>
      ${T.status === "absent" ? `<p class="note">CAL ACE marked you absent for today. Text us at (408) 256-1347 if that's a mistake.</p>`
        : T.checked_in && T.zoom ? `<a class="btn zoom big" href="${esc(T.zoom)}" target="_blank" rel="noopener">${svg("play")}Join Zoom</a>`
        : T.checked_in ? `<p class="okc"><b>You're checked in.</b>${T.zoom_on === false ? "" : " The Zoom link isn't posted yet."}</p>`
        : `<button class="btn primary big" type="button" data-go="attendance">${svg("check")}Check in for today</button>`}</div>`;
    // [title, icon, tab it opens (null = coming soon, "" = nothing posted yet), live line]
    const matTile = (t, ic, v) => { const n = (DATA.materials || []).filter(LMS_LISTS[v][1]).length; return [t, ic, n ? "lms:" + v : "", n ? `${n} ${n === 1 ? "item" : "items"}` : ""]; };
    const tiles = [
      matTile("Modules", "book", "modules"), matTile("Slides", "slides", "slides"),
      QZL.length ? ["Quizzes", "quiz", "lms:quizzes", QZL.some(q => q.in_progress) ? "One in progress" : QZL.some(q => q.overdue) ? `${QZL.filter(q => q.overdue).length} past due` : `${QZL.filter(q => q.passed).length} of ${QZL.length} passed`] : ["Quizzes", "quiz", DATA.quizzes_on ? "" : null],   // switched off in strmera: "Coming soon"
      ["Attendance", "check", "attendance", theory.length ? `${done} of ${theoryHrs} theory hours` : ""],
      QZL.some(q => q.official != null) ? ["Grades", "grad", "lms:grades", (() => { const g = gradeAvg(); return g ? `Overall ${pct(g.avg)}` : "Final exam"; })()] : ["Grades", "grad", DATA.quizzes_on ? "" : null], matTile("Reviewers", "review", "reviewers"), matTile("Resources", "folder", "resources"),
      DATA.schedule ? ["Program Schedule", "cal", "lms:schedule", `Version ${DATA.schedule.version}`] : ["Program Schedule", "cal", "calendar", "Your class days"], matTile("Learning Videos", "play", "videos"), ...(DATA.members ? [["Members", "people", "lms:members", `${DATA.members.classmates.length} ${DATA.members.classmates.length === 1 ? "classmate" : "classmates"}`]] : []),
      ["Chat", "chat", "chat", CHAT.n ? `${CHAT.n} unread` : "Class groups and messages"],
    ];
    const tile = ([t, ic, go, live]) => go
      ? `<button type="button" class="lms-tile" ${go.startsWith("lms:") ? `data-lmsv="${go.slice(4)}"` : `data-go="${go}"`}>${svg(ic)}<b>${esc(t)}</b>${live ? `<small>${esc(live)}</small>` : ""}</button>`
      : `<div class="lms-tile off" aria-disabled="true">${svg(ic)}<b>${esc(t)}</b><small>${go === "" ? "Nothing posted yet" : "Coming soon"}</small></div>`;
    pane(`${todayCard}<div class="card"><h2>Learning Management System</h2><p class="muted">Your class materials, quizzes, grades and attendance in one place.</p>
      <div class="lms-tiles">${tiles.map(tile).join("")}</div></div>`);
    wireZoom();
    document.querySelectorAll("[data-lmsv]").forEach(b => b.onclick = () => { LMSV = b.dataset.lmsv; lms(); window.scrollTo({ top: 0, behavior: "smooth" }); });
  }

  // Zoom theory class: a Morning and an Evening session, each with a blue Join Zoom button that opens the student's
  // own registration link, so Zoom knows who attended. Clicking alone earns nothing; time in the session does.
  function zoomCard(A) {
    const Z = A.zoom, T = A.today, live = T && (T.kind === "theory" || T.kind === "makeup");
    if (!live) return `<div class="card"><h2>Online class</h2><p class="muted">There's no online class on your schedule today. On class days, join here with your own Zoom link.</p></div>`;
    return `<div class="card lms-today zm-card"><h2>Today's online class · Live theory</h2>
      <div class="zm-grid">${Z.sessions.map(x => `<div class="zm-s"><b>${esc(x.label)}</b><span>${esc(x.time)}</span><button class="btn zoom big" type="button" data-zjoin="${x.session}">${svg("play")}Join Zoom</button></div>`).join("")}</div>
      <p class="zm-note">Complete either full four-hour session. Attendance is tracked through Zoom, so stay connected for the whole session.</p>
      ${T.status === "present" ? `<p class="okc"><b>Today counts as present.</b></p>` : ""}</div>`;
  }
  function wireZoom() {
    document.querySelectorAll("[data-zjoin]").forEach(b => b.onclick = async () => {
      const win = window.open("", "_blank"); b.disabled = true;   // open first so the browser allows it
      try { const r = await api("zoom_join", { method: "POST", body: JSON.stringify({ session: b.dataset.zjoin }) }); if (win) win.location = r.url; else location.href = r.url; }
      catch (e) { if (win) win.close(); toast(e.message); }
      b.disabled = false;
    });
  }

  // The Student Handbook unlocks once the registration payment is confirmed. The server only sends the link then.
  function handbookCard() {
    const hb = (DATA && DATA.handbook) || {};
    if (hb.url) return `<div class="card"><h2>Student Handbook</h2><p class="muted">Program policies, attendance and make-up rules, dress code and conduct.</p><a class="btn ghost" href="${esc(hb.url)}" target="_blank" rel="noopener">Open the Student Handbook</a></div>`;
    return `<div class="card hb-locked"><h2>${svg("lock")}Student Handbook</h2><p class="muted">The handbook unlocks once your registration payment${hb.registration_due ? ` (${money(hb.registration_due)})` : ""} is received and confirmed. Zelle and cash payments unlock it after CAL ACE confirms them.</p><button class="btn primary" type="button" data-go="payments">Pay registration</button></div>`;
  }
  // ---------------------------------------------------------------- Clinical info
  function clinical() {
    pane(`<div class="card"><h2>Before every clinical day</h2><ul class="ticks">${[
        "Bring a black pen and a small notebook.", "Wear your scrubs and ID badge.", "Travel light and bring only what you need.",
        "Non-skid or rubber-soled shoes are required. No Crocs or flip-flops.", "Tie your hair back; avoid strong perfume and large jewelry (small studs only, if the facility allows).",
        "Keep fingernails short. No artificial, acrylic or gel nails or colored polish.", "No leather jackets. Wear a rash guard or long sleeves under your scrubs.",
        "Bring food that doesn't need a fridge or microwave, and clean up after yourself. Water bottles only: no coffee or boba.",
        "Arrive on time and stay for the whole schedule. Bring a spare set of clothes in case of an emergency.", "Please don't compare instructors or facilities."].map(t => `<li>${esc(t)}</li>`).join("")}</ul></div>
      <div class="card"><h2>Parking and facility rules</h2><ul class="ticks warn">${[
        "Don't park in the facility's lot or reserved spaces. Use street parking; cars on facility property may be towed.", "Don't use the facility's break rooms.",
        "No loitering: wait for your instructor.", "No phones during clinical hours. If you bring one, keep it silent and put away.",
        "Don't stand in front of the entrance. Wait under the umbrella or gazebo, or in your car."].map(t => `<li>${esc(t)}</li>`).join("")}</ul></div>
      ${handbookCard()}
      <div class="card"><h2>Questions?</h2><p class="muted">Text us at <a href="sms:+14082561347">(408) 256-1347</a> or email <a href="mailto:calace@cna.school">calace@cna.school</a>.</p></div>`);
  }

  // ---------------------------------------------------------------- the classroom (Learning Management System)
  // Shows only once CAL ACE releases classrooms to this student (the server answers { enabled: false } until then); before
  // that, and for a student who isn't in a classroom yet, the page keeps its tiles.
  // Five tabs: Class Feed, Learning Hub, Attendance (theory and clinicals), Scores and Class Members, under My Progress.
  let ROOM = null, ROOM_READY = false, RV = "feed", FEED = null, FEED_DEBUG = null;
  const FEED_MEDIA = { sticker: ["great-job", "you-got-this", "nice-work", "high-five", "study-time", "well-done"], gif: ["thank-you", "lets-go", "congrats", "good-luck", "nice", "wow"] };
  const mediaSrc = m => { const [k, n] = String(m || "").split(":"); return FEED_MEDIA[k] && FEED_MEDIA[k].includes(n) ? `${BASE}feed/${k}-${n}.${k === "gif" ? "gif" : "png"}` : ""; };
  const mediaName = m => String(m || "").split(":")[1].replace(/-/g, " ");
  async function loadRoom() {
    try { const r = await api("room"); ROOM = r.enabled ? r : null; } catch (e) { ROOM = null; }
    ROOM_READY = true;
    if (TAB === "lms" && !LMSV) lms();   // only the front page waits for it, so a quiz or a list being read isn't redrawn
  }
  const hm12 = t => { if (!t) return ""; const [h, m] = t.split(":").map(Number); return `${h % 12 || 12}${m ? ":" + String(m).padStart(2, "0") : ""} ${h < 12 ? "AM" : "PM"}`; };
  const shiftTxt = (a, b) => a && b ? `${hm12(a)} – ${hm12(b)}` : "";
  const hrs = n => (Math.round(Number(n || 0) * 100) / 100) + (Number(n) === 1 ? " hour" : " hours");
  const mapLink = a => a ? `<a href="https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(a)}" target="_blank" rel="noopener">${esc(a)}</a>` : `<span class="muted">Address coming soon</span>`;
  const telLink = p => { const d = String(p || "").replace(/\D/g, ""); return d ? `<a href="tel:+1${d.slice(-10)}">${esc(p)}</a>` : ""; };
  const ago = iso => { const s = (Date.now() - new Date(iso)) / 1000; return s < 60 ? "just now" : s < 3600 ? Math.floor(s / 60) + " min ago" : s < 86400 ? Math.floor(s / 3600) + " h ago" : s < 7 * 86400 ? Math.floor(s / 86400) + " d ago" : new Date(iso).toLocaleDateString("en-US", { month: "short", day: "numeric" }); };
  const linkify = t => esc(t).replace(/https?:\/\/[^\s<]+[^\s<.,;:!?)"']/g, u => `<a href="${u}" target="_blank" rel="noopener">${u}</a>`).replace(/\n/g, "<br>");

  // My Progress: required assessments passed (17 module quizzes and the final exam), counted by the server from this student's own scores.
  function progressCard() {
    const P = ROOM.progress || { passed: 0, total: 18 }, p = Math.round(P.passed / P.total * 100), none = (ROOM.scores || []).every(x => x.status === "unavailable");
    return `<div class="card rm-prog${P.complete ? " done" : ""}"><div class="rm-prog-t"><h2>My Progress</h2>${P.complete ? `<span class="pill ok">Complete</span>` : `<b>${p}%</b>`}</div>
      <div class="rm-bar" role="progressbar" aria-label="My Progress" aria-valuemin="0" aria-valuemax="${P.total}" aria-valuenow="${P.passed}"><i style="width:${p}%"></i></div>
      <p class="rm-bar-l"><b>${P.passed}</b> of ${P.total} assessments passed</p>${none ? `<p class="muted small">Your module quizzes and final exam aren't open yet.</p>` : ""}</div>`;
  }
  function room() {
    const R = ROOM.room, parts = [["feed", "Class Feed", "chat"], ["hub", "Learning Hub", "book"], ["att", "Attendance", "check"], ["scores", "Scores", "grad"], ["members", "Class Members", "people"]];
    if (!parts.some(p => p[0] === RV)) RV = "feed";
    pane(`${progressCard()}<div class="card rm-head" style="--rc:${esc(R.color || "var(--accent)")}"><p class="eyebrow">Learning Management System</p><h2>${esc(R.name)}</h2>
        <p class="muted">${esc(R.program)}${R.start ? ` · Starts ${shortDate(R.start)}` : ""}${R.end ? ` · Ends ${shortDate(R.end)}` : ""}</p>
        <div class="rm-tabs" role="tablist">${parts.map(([k, l, ic]) => `<button type="button" role="tab" data-rv="${k}" aria-selected="${RV === k}">${svg(ic)}<span>${l}</span></button>`).join("")}</div></div>
      <div id="rm-body"></div>`);
    document.querySelectorAll("[data-rv]").forEach(b => b.onclick = () => { RV = b.dataset.rv; const y = window.scrollY; room(); window.scrollTo(0, y); const c = document.querySelector(`[data-rv="${RV}"]`); if (c) c.focus({ preventScroll: true }); });
    ({ feed: roomFeed, hub: roomHub, att: roomAtt, scores: roomScores, members: roomMembers })[RV]();
  }
  const body = html => { $("rm-body").innerHTML = html; $("rm-body").querySelectorAll("[data-go]").forEach(b => b.onclick = () => go(b.dataset.go)); };

  // ---- Attendance: today's check-in and theory days, then the clinicals.
  function roomAtt() {
    attendance(body, () => room(), !!ROOM.clinical, clinHtml() + (DATA.schedule ? `<div class="card"><h2>Program Schedule</h2><p class="muted">Every class day and what it covers.</p><button type="button" class="btn ghost" id="rm-sched">Open the Program Schedule</button></div>` : ""));
    if ($("rm-sched")) $("rm-sched").onclick = () => { LMSV = "schedule"; lms(); window.scrollTo({ top: 0 }); };
  }

  // ---- Scores: the 18 required assessments with this student's own official scores. Quizzes start, continue and are reviewed here too.
  const SC = { passed: ["Passed", "ok"], retake: ["Needs retake", "bad"], not_started: ["Not started", ""], unavailable: ["Not yet available", "off"] };
  function roomScores() {
    const L = ROOM.scores || [], pass = DATA.quiz_pass || 79, g = L.filter(x => !x.final && x.score != null), avg = g.length ? g.reduce((a, x) => a + Number(x.score), 0) / g.length : null;
    const row = x => { const q = x.quiz && QZL.find(z => z.id === x.quiz), [l, c] = SC[x.status];
      return `<li${q ? ` data-sq="${q.id}"` : ""} class="${x.status === "unavailable" ? "off" : ""}"><div><b>${x.final ? "Final Exam" : `Module ${x.module}: ${esc(MODULES[x.module - 1])}`}</b>
        <small>${[x.score != null ? `Score ${pct(x.score)}${x.edited ? " (updated by CAL ACE)" : ""}` : "", x.tries ? `${x.tries} ${x.tries === 1 ? "try" : "tries"}` : "", x.due_at && x.status !== "passed" ? `${x.overdue ? "Was due" : "Due"} ${esc(when(x.due_at))}` : "", q && q.time_limit_min ? `${q.time_limit_min} minutes` : ""].filter(Boolean).join(" · ")}</small></div>
        <span class="pill ${x.in_progress ? "warn" : c}">${x.in_progress ? "In progress" : l}</span>
        ${q ? `<div class="qz-acts">${q.review ? `<button class="btn ghost sm" type="button" data-qrev="${q.id}">Review quiz</button>` : ""}<button class="btn ${x.status === "passed" ? "ghost" : "primary"} sm" type="button" data-qgo="${q.id}">${x.in_progress ? "Continue" : x.tries ? "Retake" : "Start"}</button></div>` : ""}</li>`; };
    body(`<div class="card"><h2>Scores</h2><p class="muted">A minimum score of ${pass}% is required for each quiz. If you fail, you must pass on your first retake.</p>
      ${avg == null ? "" : `<div class="gr-sum"><div><b>${pct(avg)}</b><small>Average of ${g.length} module ${g.length === 1 ? "quiz" : "quizzes"}</small></div></div>`}
      <ul class="qz-list rm-scores">${L.map(row).join("")}</ul></div>`);
    document.querySelectorAll("[data-qgo]").forEach(b => b.onclick = () => quizStart(+b.dataset.qgo, b));
    document.querySelectorAll("[data-qrev]").forEach(b => b.onclick = () => quizReview(+b.dataset.qrev, b));
  }

  // ---- Clinicals (inside Attendance): where the student goes, who to call, what's coming up, and the hours so far.
  const CLS = { present: ["Present", "ok"], partial: ["Partial", "warn"], absent: ["Absent", "bad"], excused: ["Excused", ""], pending: ["Pending", "warn"], today: ["Today", "now"], upcoming: ["Upcoming", ""] };
  function clinHtml() {
    const C = ROOM.clinical;
    if (!C) return (`<div class="card"><h2>My Clinical Assignment</h2><p class="muted">Your clinical group isn't set yet. CAL ACE will post your facility, instructor and schedule here.</p></div>`);
    const A = C.assignment, pctDone = Math.min(100, Math.round(C.earned / C.need * 100));
    const contact = A && (A.phone || (A.facility && A.facility.phone)) || "(408) 256-1347";
    const card = A ? `<div class="card rm-asg"><h2>My Clinical Assignment</h2>
        <dl class="rm-dl">
          <dt>Facility</dt><dd><b>${esc(A.facility ? A.facility.name : "To be announced")}</b></dd>
          <dt>Address</dt><dd>${mapLink(A.facility && A.facility.address)}</dd>
          <dt>Instructor</dt><dd>${esc(A.instructor || "To be announced")}</dd>
          <dt>Shift</dt><dd>${esc(shiftTxt(A.start, A.end))}${A.hours ? ` <span class="muted">· counts as ${hrs(A.hours)}</span>` : ""}</dd>
          <dt>Scheduling contact</dt><dd>${telLink(contact)}</dd>
        </dl></div>` : "";
    const notes = (C.upcoming || []).map(u => `<div class="card rm-notice">${svg("info")}<div><b>${u.kind === "group" ? "You're moving to a new clinical group" : "Your clinical facility is changing"} on ${esc(longDate(u.date))}</b>
        <p>${esc(u.facility ? u.facility.name : "New facility")}${u.facility && u.facility.address ? " · " + mapLink(u.facility.address) : ""}${u.instructor ? ` · Instructor ${esc(u.instructor)}` : ""}${u.start ? ` · ${esc(shiftTxt(u.start, u.end))}` : ""}</p></div></div>`).join("");
    const row = x => { const [l, c] = CLS[x.status] || [x.status, ""];
      return `<tr class="${x.status === "today" ? "rm-today" : ""}"><td data-l="Date"><b>${esc(shortDate(x.day))}</b>${x.makeup ? ` <span class="pill sm">Make-up</span>` : ""}</td><td data-l="Shift">${esc(shiftTxt(x.start, x.end))}</td>
        <td data-l="Facility">${esc(x.facility ? x.facility.name : "")}</td><td data-l="Instructor">${esc(x.instructor)}</td><td data-l="Status"><span class="pill sm ${c}">${l}</span></td><td data-l="Hours">${x.credited ? esc(String(Math.round(x.credited * 100) / 100)) : "–"}</td></tr>`; };
    return (`${notes}${card}
      <div class="card"><h2>Clinical hours</h2>
        <div class="rm-bar" role="progressbar" aria-valuemin="0" aria-valuemax="${C.need}" aria-valuenow="${C.earned}"><i style="width:${pctDone}%"></i></div>
        <p class="rm-bar-l"><b>${esc(String(C.earned))}</b> of ${C.need} hours</p>
        <p class="muted small">Hours count once your instructor or CAL ACE marks the day. Shifts over 6 hours count 30 minutes less for the break.</p></div>
      <div class="card"><h2>My clinical schedule</h2>${C.schedule.length ? `<table class="tbl rm-tbl"><thead><tr><th>Date</th><th>Shift</th><th>Facility</th><th>Instructor</th><th>Status</th><th>Hours</th></tr></thead><tbody>${C.schedule.map(row).join("")}</tbody></table>` : `<p class="muted">No clinical dates yet.</p>`}
        <p class="muted small">A missed day? Text us at <a href="sms:+14082561347">(408) 256-1347</a> to set up a make-up.</p></div>`);
  }

  // ---- Learning Hub: the classroom's published lessons, by topic. Quizzes open here later.
  const HUB_KIND = { material: ["Material", "book"], lesson: ["Lesson", "book"], video: ["Video", "play"], slides: ["Slides", "slides"], reading: ["Reading", "book"], link: ["Link", "link"], file: ["File", "folder"], quiz: ["Quiz", "quiz"] };
  function roomHub() {
    const H = ROOM.hub || [];
    body(H.length ? H.map(t => `<div class="card"><h2>${t.module ? `<small class="muted">Module ${esc(String(t.module))}</small><br>` : ""}${esc(t.title)}</h2><ul class="mat-list">${t.items.map(i => { const [l, ic] = HUB_KIND[i.kind] || HUB_KIND.link;
        const q = i.quiz && (QZL.length ? QZL : (DATA.quizzes || [])).find(x => x.id === i.quiz), qs = q ? (q.in_progress ? " · In progress" : q.official != null ? ` · ${q.passed ? "Passed" : "Not passed"} ${pct(q.official)}` : q.overdue ? " · Past due" : " · Not taken") : i.kind === "quiz" ? " · Not yet available" : "";
        const shut = (i.quiz || i.kind === "quiz") && !DATA.quizzes_on, open = i.open && !shut;   // Quizzes switched off in strmera
        return `<li>${open ? `<button type="button" class="mat-item${i.text ? " txt" : ""}" ${i.quiz ? `data-hubq="${i.quiz}"` : `data-hub="${i.id}"`}>` : `<div class="mat-item off">`}${svg(ic)}<span><b>${esc(i.title)}</b><small>${esc(l)}${esc(shut ? " · Not yet available" : qs)}</small>${i.description ? `<em>${esc(i.description)}</em>` : ""}</span>${open ? "</button>" : "</div>"}${open && q && q.review ? `<div class="mat-rev"><button type="button" class="btn ghost sm" data-hrev="${q.id}">Review quiz</button></div>` : ""}</li>`; }).join("")}</ul></div>`).join("")
      : `<div class="card"><h2>Learning Hub</h2><p class="muted">Lessons will show here once your instructors post them.</p></div>`);
    document.querySelectorAll("[data-hub]").forEach(b => b.onclick = () => { const i = H.flatMap(t => t.items).find(x => x.id === +b.dataset.hub);
      // Opens on top of this page (assets/viewer.js); closing comes back to this module and card.
      CalaceView.open({ title: i.title, kind: (HUB_KIND[i.kind] || HUB_KIND.link)[0], text: i.description, fileName: i.file, load: i.text ? null : async () => (await api("room_open", { method: "POST", body: JSON.stringify({ id: i.id }) })).url }); });
    document.querySelectorAll("[data-hrev]").forEach(b => b.onclick = () => quizReview(+b.dataset.hrev, b, "hub"));
    // A quiz opens in Scores, where it's taken, retaken and reviewed.
    document.querySelectorAll("[data-hubq]").forEach(b => b.onclick = () => { RV = "scores"; room();
      const go2 = document.querySelector(`[data-qgo="${b.dataset.hubq}"]`); if (go2) { go2.closest("li").classList.add("qz-hl"); go2.scrollIntoView({ block: "center" }); go2.focus({ preventScroll: true }); } });
  }
  async function openLink(q) {
    const win = window.open("", "_blank");   // open now so the browser doesn't block it while the link is made
    try { const r = await api("room_open", { method: "POST", body: JSON.stringify(q) }); if (win) win.location = r.url; else window.open(r.url, "_blank", "noopener"); }
    catch (e) { if (win) win.close(); toast(e.message); }
  }

  // ---- Class Members
  function roomMembers() {
    if (!ROOM.members) return body(`<div class="card"><h2>Class Members</h2><p class="muted">The class list isn't shown right now.</p></div>`);
    const M = ROOM.members, chip = n => `<li><span class="mem-av">${esc(n.slice(0, 1))}</span>${esc(n)}</li>`;
    body(`<div class="card"><h2>Class Members</h2>
      <h3 class="mem-h">Instructors</h3>${M.instructors.length ? `<ul class="mem-grid">${M.instructors.map(chip).join("")}</ul>` : `<p class="muted">Your instructors will show here.</p>`}
      <h3 class="mem-h">Classmates · ${M.classmates.length}</h3>${M.classmates.length ? `<ul class="mem-grid">${M.classmates.map(chip).join("")}</ul>` : `<p class="muted">No classmates listed yet.</p>`}
      <p class="muted small">Only names are shown here. Contact details stay private.</p></div>`);
  }

  // ---- Class Feed: posts and announcements from CAL ACE and classmates. Students post, comment, reply and add stickers or GIFs,
  // and edit or remove their own. Everything goes through the server, which checks the classroom and the author.
  async function roomFeed(keep) {
    if (!FEED || !keep) { if (!FEED) body(`<div class="card"><p class="muted">Loading the Class Feed…</p></div>`);
      try { FEED = FEED_DEBUG || await api("room_feed", { method: "POST", body: "{}" }); } catch (e) { return body(`<div class="card"><p class="muted">${esc(e.message)}</p></div>`); } }
    if (RV !== "feed" || !$("rm-body")) return;
    const byPost = id => FEED.comments.filter(c => c.post_id === id);
    const av = x => `<span class="fd-av${x.staff ? " st" : ""}">${esc(String(x.author || "?").slice(0, 1))}</span>`, who = x => av(x) + name(x), name = x => `<span class="fd-who"><span><b>${esc(x.author)}</b>${x.staff ? ` <span class="pill sm">CAL ACE</span>` : ""}</span><small>${esc(ago(x.at))}${x.edited ? " · edited" : ""}</small></span>`;
    const files = x => (x.files || []).length ? `<ul class="fd-files">${x.files.map(f => `<li><button type="button" class="linkbtn" data-fpath="${esc(f.path)}">${svg("clip")}${esc(f.name)}</button></li>`).join("")}</ul>` : "";
    const links = x => (x.links || []).length ? `<ul class="fd-files">${x.links.map(l => { const u = typeof l === "string" ? l : l.url; return /^https?:\/\//.test(u || "") ? `<li><a href="${esc(u)}" target="_blank" rel="noopener">${svg("link")}${esc((l && l.title) || u)}</a></li>` : ""; }).join("")}</ul>` : "";
    const media = x => x.media && mediaSrc(x.media) ? `<img class="fd-media" src="${mediaSrc(x.media)}" alt="${esc(mediaName(x.media))}" loading="lazy">` : "";
    const mine = x => x.mine && !x.removed ? `<button type="button" class="linkbtn" data-fedit="${x.id}">Edit</button><button type="button" class="linkbtn" data-frm="${x.id}">Remove</button>` : "";
    const text = x => x.removed ? `<p class="muted fd-gone">${x.kind === "comment" ? "Comment" : x.kind === "announcement" ? "Announcement" : "Post"} removed</p>` : `${x.body ? `<p class="fd-body" id="fb-${x.id}">${linkify(x.body)}</p>` : ""}${media(x)}${links(x)}${files(x)}`;
    const comment = c => { const to = c.reply_to && FEED.comments.find(o => o.id === c.reply_to);
      return `<li class="fd-c${c.reply_to ? " rp" : ""}">${av(c)}<div class="fd-cb">${name(c)}${to ? `<small class="muted">Replying to ${esc(to.author)}</small>` : ""}${text(c)}
        <div class="fd-act">${c.removed ? "" : `<button type="button" class="linkbtn" data-freply="${c.post_id}:${c.id}:${esc(c.author)}">Reply</button>`}${mine(c)}</div></div></li>`; };
    const post = p => `<article class="card fd-post${p.kind === "announcement" ? " fd-ann" : ""}">
        <header>${who(p)}${p.pinned ? `<span class="pill sm ok">Pinned</span>` : p.kind === "announcement" ? `<span class="pill sm">Announcement</span>` : ""}</header>
        ${text(p)}<div class="fd-act">${mine(p)}</div>
        <ul class="fd-cs">${byPost(p.id).map(comment).join("")}</ul>
        ${p.removed ? "" : `<form class="fd-cf" data-cpost="${p.id}"><div class="fd-to" hidden></div><div class="fd-row"><textarea rows="1" maxlength="5000" placeholder="Write a comment…" aria-label="Write a comment"></textarea>
          <button type="button" class="btn ghost sm fd-mbtn" title="Stickers and GIFs" aria-label="Stickers and GIFs">${svg("smile")}</button><button class="btn primary sm" type="submit">Send</button></div>
          <div class="fd-picker" hidden></div><input type="hidden" name="media"><div class="fd-chosen"></div></form>`}
      </article>`;
    body(`<form class="card fd-new" id="fd-new"><h2>Share with your class</h2><textarea rows="3" maxlength="5000" placeholder="Ask a question or share something with your classmates…" aria-label="New post"></textarea>
        <div class="fd-row end"><p class="muted small">Be kind. CAL ACE staff can see and remove posts.</p><button class="btn primary" type="submit">Post</button></div></form>
      ${FEED.posts.length ? FEED.posts.map(post).join("") : `<div class="card"><p class="muted">Nothing here yet. Say hi to your class!</p></div>`}`);
    // Reload the feed in place: keep what's on screen (no "Loading…") and the student's scroll position.
    const refresh = async () => { const y = window.scrollY; if (!FEED_DEBUG) FEED = await api("room_feed", { method: "POST", body: "{}" }); await roomFeed(true); window.scrollTo(0, y); };
    const send = async (payload, btn) => { btn.disabled = true;
      try { if (FEED_DEBUG) toast("Debug: " + JSON.stringify(payload)); else await api("room_post", { method: "POST", body: JSON.stringify(payload) }); await refresh(); }
      catch (e) { toast(e.message); btn.disabled = false; } };
    $("fd-new").onsubmit = e => { e.preventDefault(); const t = e.target.querySelector("textarea").value.trim(); if (!t) return toast("Write something first."); send({ body: t }, e.target.querySelector("[type=submit]")); };
    document.querySelectorAll(".fd-cf").forEach(f => {
      const pick = f.querySelector(".fd-picker"), hid = f.querySelector("[name=media]"), chosen = f.querySelector(".fd-chosen");
      f.querySelector(".fd-mbtn").onclick = () => { if (!pick.innerHTML) pick.innerHTML = Object.entries(FEED_MEDIA).map(([k, ns]) => ns.map(n => `<button type="button" data-med="${k}:${n}" title="${esc(n.replace(/-/g, " "))}"><img src="${mediaSrc(k + ":" + n)}" alt="${esc(n.replace(/-/g, " "))}"></button>`).join("")).join("");
        pick.hidden = !pick.hidden;
        pick.querySelectorAll("[data-med]").forEach(b => b.onclick = () => { hid.value = b.dataset.med; pick.hidden = true;
          chosen.innerHTML = `<img src="${mediaSrc(hid.value)}" alt=""><button type="button" class="linkbtn">Remove</button>`; chosen.querySelector("button").onclick = () => { hid.value = ""; chosen.innerHTML = ""; }; }); };
      f.onsubmit = e => { e.preventDefault(); const t = f.querySelector("textarea").value.trim(); if (!t && !hid.value) return toast("Write something first.");
        send({ post_id: +f.dataset.cpost, reply_to: +f.dataset.reply || null, body: t, media: hid.value || null }, f.querySelector("[type=submit]")); };
    });
    document.querySelectorAll("[data-freply]").forEach(b => b.onclick = () => { const [pid, cid, name] = b.dataset.freply.split(":"); const f = document.querySelector(`.fd-cf[data-cpost="${pid}"]`); if (!f) return;
      f.dataset.reply = cid; const to = f.querySelector(".fd-to"); to.hidden = false; to.innerHTML = `Replying to <b>${esc(name)}</b> <button type="button" class="linkbtn">Cancel</button>`;
      to.querySelector("button").onclick = () => { delete f.dataset.reply; to.hidden = true; }; f.querySelector("textarea").focus(); });
    document.querySelectorAll("[data-fpath]").forEach(b => b.onclick = () => openLink({ path: b.dataset.fpath }));
    // Remove asks once on the page itself: the first tap turns the link into "Tap again to remove" for a few seconds.
    document.querySelectorAll("[data-frm]").forEach(b => b.onclick = async () => {
      if (!b.dataset.sure) { b.dataset.sure = "1"; b.textContent = "Tap again to remove"; b.classList.add("danger");
        setTimeout(() => { if (b.isConnected) { delete b.dataset.sure; b.textContent = "Remove"; b.classList.remove("danger"); } }, 4000); return; }
      b.disabled = true;
      try { if (!FEED_DEBUG) await api("room_remove", { method: "POST", body: JSON.stringify({ id: +b.dataset.frm }) }); await refresh(); toast("Removed. Your class sees that it was removed."); } catch (e) { toast(e.message); b.disabled = false; } });
    document.querySelectorAll("[data-fedit]").forEach(b => b.onclick = () => { const id = +b.dataset.fedit, x = FEED.posts.concat(FEED.comments).find(o => o.id === id), p = $("fb-" + id); if (!x) return;
      const box = document.createElement("form"); box.className = "fd-edit"; box.innerHTML = `<textarea rows="3" maxlength="5000" aria-label="Edit">${esc(x.body)}</textarea><div class="fd-row end"><button type="button" class="btn ghost sm">Cancel</button><button class="btn primary sm" type="submit">Save</button></div>`;
      (p || b.closest(".fd-act")).before(box); if (p) p.hidden = true; b.closest(".fd-act").hidden = true; box.querySelector("textarea").focus();
      box.querySelector(".ghost").onclick = () => roomFeed(true);
      box.onsubmit = async e => { e.preventDefault(); const t = box.querySelector("textarea").value.trim();
        try { if (!FEED_DEBUG) await api("room_edit", { method: "POST", body: JSON.stringify({ id, body: t }) }); await refresh(); toast("Saved."); } catch (er) { toast(er.message); } }; });
  }

  // Local testing only: render the dashboard from sample data without signing in.
  if (location.hostname === "localhost") window.__studentDebug = { show(p, tab, rm, feed) { DATA = p; TAB = tab === "room" ? "lms" : tab || "home"; LMSV = ""; ROOM = rm || null; ROOM_READY = true; FEED_DEBUG = feed || null; FEED = null; $("who").hidden = false; $("who").textContent = p.student.first_name + " " + p.student.last_name; $("signout").hidden = false; layout(); }, go };
  // ---------------------------------------------------------------- start
  $("signout").onclick = async () => { try { sessionStorage.removeItem("calace.staffView"); } catch (_) {} await sb.auth.signOut(); if (CHAT.started) { location.replace(location.pathname); return; } DATA = null; TAB = "home"; history.replaceState(null, "", location.pathname); signIn("You're signed out."); };
  sb.auth.onAuthStateChange((ev) => { if (ev === "SIGNED_IN" && !DATA && /access_token|code=/.test(location.href)) load(true); });
  load();
})();
