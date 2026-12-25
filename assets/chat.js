/* CAL ACE Chat (LMS Part 8): one component for the tracker (staff) and the Student Portal (students).
   Text messages, emoji, stickers (styled text), reactions, replies, forwarding, edit and unsend, pins, read receipts,
   typing and online dots, search and mute. Messages arrive live through Supabase Realtime. Who can see and post what
   is decided by the database (migration 50); this file only shows it.
     CalaceChat.init({ sb, onUnread(n), readOnly })   once, after sign-in (readOnly: a reason Chat is off here)
     CalaceChat.mount(el) / CalaceChat.unmount()       show it in a page, and when the page goes away
     CalaceChat.dock(el, { toast, openFull })           the corner button and chat box; returns { show(on) } for pages without it
     CalaceChat.sound(on)                               read or set the new-message sound for this browser
     CalaceChat.openSupport(studentId)                  staff: open a student's School Support thread
     CalaceChat.openChat(id) / openDock(id) / list() / narrow(on)    for the bell and the side-by-side page
   Photos and files: only when chat_hello says so (the "messages" switch). They live in the private "chat-files" bucket. */
(function () {
  "use strict";
  const STICKERS = { future_cna: ["🩺", "Future CNA"], quiz_passed: ["✅", "Quiz Passed!"], great_job: ["⭐", "Great Job!"], calace_proud: ["💚", "CAL ACE Proud"], thank_you: ["🙏", "Thank you!"], see_you: ["👋", "See you in class!"] };
  const QUICK = ["👍", "❤️", "😂", "😮", "😢", "🎉"];
  const EMOJI = ("😀 😃 😄 😁 😆 😅 😂 🙂 😉 😊 😇 🥰 😍 🤩 😘 😋 😜 🤗 🤔 🤨 😐 🙄 😏 😬 😌 😴 🥱 😷 🤒 🥳 😎 🤓 😕 😟 😮 😲 😳 🥺 😢 😭 😱 😤 😡 " +
    "👍 👎 👏 🙌 🙏 💪 👋 🤝 ✌️ 👌 🤞 ☝️ ❤️ 🧡 💛 💚 💙 💜 🤍 💯 ✨ ⭐ 🌟 🔥 🎉 🎊 🎓 📚 📝 ✅ ❌ ⚠️ ⏰ 📅 📌 💡 🩺 🏥 💉 🩹 🧤 ☕ 🍕 🌞 🌙").split(" ");
  const I = {
    pen: '<path d="M4 20h4L19 9l-4-4L4 16z"/><path d="M14 6l4 4"/>',
    info: '<circle cx="12" cy="12" r="9"/><path d="M12 11v5M12 8h.01"/>',
    find: '<circle cx="11" cy="11" r="6.5"/><path d="M20 20l-4.2-4.2"/>',
    back: '<path d="M15 5l-7 7 7 7"/>',
    smile: '<circle cx="12" cy="12" r="9"/><path d="M8.5 14.5c1.8 2 5.2 2 7 0M9 9.5h.01M15 9.5h.01"/>',
    star: '<path d="M12 3.5l2.6 5.3 5.9.9-4.3 4.1 1 5.8L12 16.9l-5.2 2.7 1-5.8L3.5 9.7l5.9-.9z"/>',
    send: '<path d="M4 12l16-8-6 16-2.5-6.5z"/><path d="M11.5 13.5L20 4"/>',
    reply: '<path d="M9 7L4 12l5 5"/><path d="M4 12h10a6 6 0 0 1 6 6"/>',
    more: '<circle cx="5" cy="12" r="1.3"/><circle cx="12" cy="12" r="1.3"/><circle cx="19" cy="12" r="1.3"/>',
    group: '<circle cx="9" cy="8" r="3.2"/><path d="M3 20c0-3.3 2.7-6 6-6s6 2.7 6 6"/><circle cx="17" cy="9" r="2.4"/><path d="M16 14.2c2.8.3 5 2.6 5 5.8"/>',
    help: '<circle cx="12" cy="12" r="9"/><path d="M9.5 9.5a2.5 2.5 0 1 1 3.5 2.3c-.7.3-1 .9-1 1.7M12 17h.01"/>',
    lock: '<rect x="5" y="11" width="14" height="9" rx="2"/><path d="M8 11V8a4 4 0 0 1 8 0v3"/>',
    mute: '<path d="M5 9v6h3l5 4V5L8 9z"/><path d="M17 9l4 6M21 9l-4 6"/>',
    flag: '<path d="M5 21V4M5 4h11l-2 4 2 4H5"/>',
    clip: '<path d="M20 11.5 12 19.5a5 5 0 0 1-7-7l8.5-8.5a3.5 3.5 0 0 1 5 5L10 17.5a2 2 0 0 1-3-3L15 7"/>',
    file: '<path d="M7 3h7l5 5v12a1 1 0 0 1-1 1H7a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1z"/><path d="M14 3v5h5"/>',
    x: '<path d="M6 6l12 12M18 6L6 18"/>' };
  const ic = (n, c) => `<svg class="${c || "chx-ic"}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${I[n] || ""}</svg>`;
  const C = { sb: null, me: null, staff: false, err: "", readOnly: "", started: false, ready: false, inbox: [], el: null, view: "all", q: "",
    open: null, msgs: [], more: false, people: new Map(), roster: [], reply: null, edit: null, drafts: new Map(), roomCh: null, online: new Set(),
    typing: new Map(), info: false, find: "", found: null, reports: [], repNames: new Map(), onUnread: null, live: null, timers: {}, sel: null, lastTyping: 0, compact: false, unreadN: 0, att: [], urls: new Map(), busy: false };
  const $ = id => document.getElementById(id);
  const esc = v => String(v == null ? "" : v).replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const soon = (k, fn, ms) => { clearTimeout(C.timers[k]); C.timers[k] = setTimeout(fn, ms); };
  async function rpc(name, args) { const { data, error } = await C.sb.rpc(name, args || {}); if (error) throw new Error(error.message || "Something went wrong."); return data; }
  const nameOf = id => id === (C.me && C.me.id) ? "You" : (C.people.get(id) || C.repNames.get(id) || {}).name || "Someone";
  const ini = n => String(n || "?").split(/\s+/).filter(Boolean).map(w => w[0]).filter((_, i, a) => i === 0 || i === a.length - 1).join("").toUpperCase() || "?";
  const hue = id => (Number(id) * 137) % 360;
  const time = iso => new Date(iso).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
  const dayKey = iso => new Date(iso).toDateString();
  function dayLabel(iso) {
    const d = new Date(iso), t = new Date(), y = new Date(); y.setDate(t.getDate() - 1);
    if (d.toDateString() === t.toDateString()) return "Today"; if (d.toDateString() === y.toDateString()) return "Yesterday";
    return d.toLocaleDateString([], { weekday: "long", month: "long", day: "numeric", year: d.getFullYear() === t.getFullYear() ? undefined : "numeric" });
  }
  function when(iso) {
    if (!iso) return ""; const d = new Date(iso), t = new Date();
    if (d.toDateString() === t.toDateString()) return time(iso);
    if (t - d < 6 * 864e5) return d.toLocaleDateString([], { weekday: "short" });
    return d.toLocaleDateString([], { month: "short", day: "numeric" });
  }
  // Text with links made clickable and line breaks kept.
  const linkify = t => esc(t).replace(/\bhttps?:\/\/[^\s<]+[^\s<.,;:!?)\]'"]/g, u => `<a href="${u}" target="_blank" rel="noopener noreferrer">${u}</a>`).replace(/\n/g, "<br>");
  const sticker = k => { const s = STICKERS[k] || ["💬", "Sticker"]; return `<span class="chx-stk"><i>${s[0]}</i>${esc(s[1])}</span>`; };
  const preview = m => m.deleted_at ? "Message unsent" : m.sticker ? "Sticker" : m.body || fileWord(m.files);
  const isPic = f => /^image\//.test(f.type || "");
  const fileWord = fs => !fs || !fs.length ? "" : fs.every(isPic) ? (fs.length === 1 ? "Photo" : fs.length + " photos") : fs.length === 1 ? fs[0].name : fs.length + " files";
  const size = n => n > 1048576 ? (n / 1048576).toFixed(1) + " MB" : Math.max(1, Math.round(n / 1024)) + " KB";

  // ---------------------------------------------------------------- start
  async function init(o) {
    C.sb = o.sb; C.onUnread = o.onUnread || null; C.readOnly = o.readOnly || ""; C.teacher = !!o.teacher;   // teacher: an instructor, who only has their own class groups and direct messages
    if (C.readOnly || C.started) { render(); return; }
    C.started = true;
    try { C.me = await rpc("chat_hello"); C.staff = C.me.kind === "staff"; }
    catch (e) { C.err = /does not exist|schema cache|could not find/i.test(e.message) ? "Chat isn't turned on yet. An admin needs to run the Chat SQL in Supabase." : e.message; render(); return; }
    try { await loadInbox(); } catch (e) { C.err = e.message; render(); return; }
    live(); C.ready = true; render();
    ["pointerdown", "keydown"].forEach(t => document.addEventListener(t, unlockSound, true));
    // Browsers slow down hidden tabs and can drop the live connection, so check the inbox now and then while hidden.
    setInterval(() => { if (document.visibilityState === "hidden") loadInbox().catch(() => {}); }, C.staff ? 60e3 : 180e3);
    document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible") { if (C.open) markRead(); soon("inbox", loadInbox, 300); } });
    window.addEventListener("focus", () => { if (C.open) markRead(); });
  }
  async function loadInbox() {
    const list = await rpc("chat_inbox"), before = C.inbox; C.inbox = Array.isArray(list) ? list : [];
    // A message from the other side (student or staff) that didn't arrive live: a first message to School Support, or one sent while disconnected.
    if (C.ready && C.inbox.some(c => !c.muted && fromOther(c) && !watching(c.id) && (+c.unread || 0) > (+(before.find(x => x.id === c.id) || {}).unread || 0))) chime();
    if (C.open) { const c = C.inbox.find(x => x.id === C.open.id); if (c) { const moved = c.room !== C.open.room; C.open = { ...C.open, title: c.title, locked: c.locked, muted: c.muted, marked: c.marked, left: c.left, room: c.room }; if (moved) joinRoom(); }
      else if (C.ready && isGrp(C.open)) { C.open = null; C.info = false; leaveRoom(); render(); } }   // left or moved out of this group in another window
    if (C.staff && !C.teacher) await loadReports();
    badge(); renderList(); if (C.view === "reports") renderMain(); else { renderHead(); renderCompose(true); }
  }
  async function loadReports() {
    const { data } = await C.sb.from("chat_reports").select("*").is("resolved_at", null).order("id", { ascending: false });
    C.reports = data || [];
    const ids = [...new Set(C.reports.flatMap(r => [r.reporter_id, r.sender_id]))].filter(id => !C.repNames.has(id));
    if (ids.length) { const { data: ps } = await C.sb.from("chat_people").select("id, name, kind").in("id", ids); (ps || []).forEach(p => C.repNames.set(p.id, p)); }
  }
  function badge() {
    const n = C.inbox.filter(c => !c.muted).reduce((t, c) => t + (+c.unread || 0), 0) + (C.staff ? C.reports.length : 0);
    C.unreadN = n; dockBadge(); if (C.onUnread) try { C.onUnread(n); } catch (e) {}
  }
  function live() {
    const ch = C.sb.channel("chat-live-" + C.me.id)
      .on("postgres_changes", { event: "INSERT", schema: "public", table: "chat_messages" }, p => onMessage(p.new, true))
      .on("postgres_changes", { event: "UPDATE", schema: "public", table: "chat_messages" }, p => onMessage(p.new, false))
      .on("postgres_changes", { event: "*", schema: "public", table: "chat_conversations" }, () => soon("inbox", () => loadInbox().catch(() => {}), 700))
      .on("postgres_changes", { event: "*", schema: "public", table: "chat_members" }, p => onMember(p.new))
      .on("postgres_changes", { event: "*", schema: "public", table: "chat_marks" }, () => soon("inbox", () => loadInbox().catch(() => {}), 500));
    if (C.staff && !C.teacher) ch.on("postgres_changes", { event: "*", schema: "public", table: "chat_reports" }, () => soon("reports", async () => { await loadReports(); badge(); renderList(); if (C.view === "reports") renderMain(); }, 500));
    ch.subscribe(st => { if (st === "SUBSCRIBED" && C.ready) soon("inbox", () => loadInbox().catch(() => {}), 300); });
    C.live = ch;
  }
  const shown = () => !!(C.el && C.el.getClientRects().length && document.visibilityState === "visible");
  // Is this chat on screen right now, in the window being used?
  const watching = id => !!(C.open && C.open.id === id && shown() && document.hasFocus());
  // The newest message that is really in view in the open chat (0 when none is).
  function topSeen() {
    const box = $("chx-msgs"); if (!box || !box.getClientRects().length) return 0;
    const end = box.getBoundingClientRect().bottom - 12;
    for (let i = C.msgs.length - 1; i >= 0; i--) { const el = $("chx-m-" + C.msgs[i].id); if (el && el.getBoundingClientRect().top < end) return C.msgs[i].id; }
    return 0;
  }
  // Did the other side write last (a student for staff, staff for a student)? Only for support and direct chats
  // (staff see a support chat as "Support · <student>").
  const fromOther = c => c.kind === "dm" ? !!(c.other && c.other.kind !== C.me.kind && c.last_sender === c.title)
    : c.kind === "support" && !!c.last_sender && (C.staff ? String(c.title || "").endsWith("· " + c.last_sender) : c.last_sender !== C.me.name);
  async function senderOf(id, conv) {
    const p = C.repNames.get(id) || C.people.get(id); if (p) return p;
    if (!C.staff) return conv.kind === "support" ? { kind: "staff" } : conv.kind === "dm" ? { kind: (conv.other || {}).kind, name: conv.title } : {};   // students can't look people up
    const { data } = await C.sb.from("chat_people").select("id, name, kind").eq("id", id).maybeSingle();
    if (data) C.repNames.set(id, data);
    return data || {};
  }
  // A clear chime between students and staff; the short beep for a colleague or a classmate.
  async function alertFor(m, conv, seen) {
    let p = {}; try { p = await senderOf(m.sender_id, conv); } catch (e) {}
    if (p.name && conv.last_at === m.created_at) { conv.last_sender = p.name; renderList(); }
    if (conv.muted || !(conv.joined || conv.kind === "support")) return;
    if (p.kind && p.kind !== C.me.kind) { if (!watching(conv.id)) chime(); } else if (!seen) ding();
  }
  function onMessage(m, isNew) {
    if (!m || !m.id) return;
    const conv = C.inbox.find(c => c.id === m.conversation_id), here = C.open && C.open.id === m.conversation_id;
    const box = here && $("chx-msgs"), atEnd = !!box && box.scrollHeight - box.scrollTop - box.clientHeight < 120, reading = here && atEnd && watching(m.conversation_id);
    if (here) {
      const i = C.msgs.findIndex(x => x.id === m.id);
      if (i >= 0) C.msgs[i] = m; else if (isNew) C.msgs.push(m);
      if (isNew && !C.people.has(m.sender_id) && m.sender_id !== C.me.id) soon("people", refreshPeople, 200);
      if (isNew && C.typing.delete(m.sender_id)) renderTyping();
      renderThread(isNew && (m.sender_id === C.me.id || atEnd));
      if (isNew && m.sender_id !== C.me.id) markRead();
    }
    if (!conv) { if (isNew) soon("inbox", () => loadInbox().catch(() => {}), 500); return; }
    if (conv.left) return;
    if (isNew) {
      conv.last_at = m.created_at; conv.last_text = m.sticker ? "Sticker" : m.body.slice(0, 140) || fileWord(m.files); conv.last_sender = m.sender_id === C.me.id ? C.me.name : nameOf(m.sender_id); conv.has_messages = true;
      if (m.sender_id !== C.me.id && !reading && (conv.joined || conv.kind === "support")) { conv.unread = (+conv.unread || 0) + 1; }
      if (m.sender_id !== C.me.id) alertFor(m, conv, here && shown());
      C.inbox.sort((a, b) => String(b.last_at).localeCompare(String(a.last_at)));
    }
    badge(); renderList();
  }
  function onMember(r) {
    if (!r) return;
    if (C.open && r.conversation_id === C.open.id) { const p = C.people.get(r.person_id); if (!p) soon("people", refreshPeople, 200); else { const was = p.left; p.last_read = r.seen_upto; p.left = !!r.left_at; renderThread(false); if (was !== p.left) { C.roster.forEach(x => { if (x.id === p.id) x.left = p.left; }); renderInfo(); } } }
    // Your own row: read, muted, left or added back, perhaps in another window.
    if (r.person_id === C.me.id) { const c = C.inbox.find(x => x.id === r.conversation_id); if (c) { c.muted = r.muted; c.joined = true; badge(); renderList(); } soon("inbox", () => loadInbox().catch(() => {}), 700); }
  }
  let actx = null;
  // Browsers only allow sound after the first click or key press on the page.
  function unlockSound() { try { actx = actx || new (window.AudioContext || window.webkitAudioContext)(); if (actx.state !== "running") actx.resume().catch(() => {}); } catch (e) {} }
  function sound(on) {
    try { if (on !== undefined) localStorage.setItem("calace.chatSound", on ? "on" : "off"); return localStorage.getItem("calace.chatSound") !== "off"; } catch (e) { return true; }
  }
  // Two rising notes. Once per burst, and once even when the tracker is open in several tabs.
  function chime(force) {
    if (!actx || actx.state !== "running" || (!force && !sound())) return false;
    try {
      const now = Date.now(); if (!force && Math.abs(now - (+localStorage.getItem("calace.chatChime") || 0)) < 2500) return false;
      localStorage.setItem("calace.chatChime", String(now));
    } catch (e) {}
    [[659.25, 0], [987.77, 0.16]].forEach(([hz, at]) => {
      const t = actx.currentTime + at, o = actx.createOscillator(), g = actx.createGain();
      o.type = "sine"; o.frequency.value = hz;
      g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(0.22, t + 0.02); g.gain.exponentialRampToValueAtTime(0.0001, t + 0.55);
      o.connect(g); g.connect(actx.destination); o.start(t); o.stop(t + 0.6);
    });
    return true;
  }
  function ding() { if (!sound()) return; try { actx = actx || new (window.AudioContext || window.webkitAudioContext)(); const o = actx.createOscillator(), g = actx.createGain(); o.frequency.value = 880; g.gain.value = 0.04; o.connect(g); g.connect(actx.destination); o.start(); o.stop(actx.currentTime + 0.12); } catch (e) {} }

  // ---------------------------------------------------------------- show it
  function mount(el, compact) {
    C.el = el; C.compact = !!compact;
    if (C.compact && C.ready) {
      C.info = false; if (C.view === "reports") C.view = "all";
      const c = C.open && C.inbox.find(x => x.id === C.open.id);
      if (c && +c.unread) { openConv(c.id); return; }                                  // new messages here: load them
      if (C.inbox.some(x => !x.muted && +x.unread)) C.open = null;                     // new messages elsewhere: show the list
    }
    render(); if (C.open && C.ready) { joinRoom(); markRead(); }
  }
  function unmount() { leaveRoom(); closePop(); C.el = null; }
  function render() {
    const el = C.el; if (!el || !el.isConnected) return;
    if (C.readOnly) { el.innerHTML = `<div class="chx-off">${ic("help", "chx-big")}<h3>Chat</h3><p>${esc(C.readOnly)}</p></div>`; return; }
    if (C.err) { el.innerHTML = `<div class="chx-off">${ic("help", "chx-big")}<h3>Chat isn't available</h3><p>${esc(C.err)}</p></div>`; return; }
    if (!C.ready) { el.innerHTML = `<div class="chx-off"><p>Loading Chat…</p></div>`; return; }
    const views = [["all", "All"], ["groups", "Groups"], ["direct", "Direct"]].concat(C.staff && !C.teacher ? [["support", "Support"], ["reports", "Reports"]] : []);
    el.innerHTML = `<div class="chx${C.open && C.view !== "reports" ? " has-open" : ""}${C.view === "reports" ? " has-open" : ""}${C.info && C.open && C.view !== "reports" ? " has-info" : ""}" id="chx">
      <aside class="chx-side" aria-label="Conversations">
        <div class="chx-sh"><h2>Chat</h2><button type="button" class="chx-ib" data-x="new" title="New message" aria-label="New message">${ic("pen")}</button></div>
        <input class="chx-search" id="chx-q" type="search" placeholder="Search chats" aria-label="Search chats" value="${esc(C.q)}">
        <div class="chx-chips" role="group" aria-label="Show">${views.map(([k, l]) => `<button type="button" data-view="${k}" aria-pressed="${C.view === k}">${l}${k === "reports" && C.reports.length ? ` <b>${C.reports.length}</b>` : ""}</button>`).join("")}</div>
        <ul class="chx-convs" id="chx-convs"></ul>
      </aside>
      <section class="chx-main" id="chx-main"></section>
      <aside class="chx-info" id="chx-info" aria-label="Conversation details"></aside>
    </div>`;
    wire(); renderList(); renderMain(); renderInfo();
  }
  const isGrp = c => c.kind === "cohort" || c.kind === "clinical";
  function kindOf(c) { return c.kind === "cohort" || c.kind === "clinical" ? "groups" : c.kind === "dm" ? "direct" : "support"; }
  function renderList() {
    const ul = $("chx-convs"); if (!ul || !C.el) return;
    const q = C.q.trim().toLowerCase();
    const list = C.inbox.filter(c => (!c.left || C.view === "groups") && (C.view === "all" || C.view === "reports" ? (!C.staff || C.teacher || c.kind === "dm" || c.has_messages || c.joined) : kindOf(c) === C.view) && (!q || String(c.title || "").toLowerCase().includes(q)));
    ul.innerHTML = list.map(c => {
      const av = c.kind === "dm" ? `<span class="chx-av" style="--h:${hue((c.other && c.other.id) || c.id)}">${esc(ini(c.title))}</span>` : `<span class="chx-av grp">${ic(c.kind === "support" ? "help" : "group")}</span>`;
      const last = c.left ? "You left this group" : c.last_text ? `${c.kind !== "dm" && c.last_sender ? esc(c.last_sender === C.me.name ? "You" : String(c.last_sender).split(" ")[0]) + ": " : ""}${esc(c.last_text)}` : c.kind === "support" ? "Questions for the CAL ACE office" : c.kind === "dm" ? "No messages yet" : "Group chat";
      return `<li><button type="button" class="chx-conv${C.open && C.open.id === c.id ? " on" : ""}${+c.unread ? " new" : ""}" data-conv="${c.id}">${av}
        <span class="chx-ct"><b>${esc(c.title || "Conversation")}${c.other && c.other.kind === "staff" ? ` <em>Staff</em>` : ""}</b><small>${last}</small></span>
        <span class="chx-cm"><small>${esc(when(c.last_sender ? c.last_at : ""))}</small>${c.locked ? ic("lock", "chx-ic sm") : ""}${c.muted ? ic("mute", "chx-ic sm") : ""}${+c.unread ? c.marked && +c.unread === 1 ? `<i class="chx-n dot" title="Marked as unread"><span class="chx-vh">Marked as unread</span></i>` : `<i class="chx-n">${+c.unread > 99 ? "99+" : +c.unread}</i>` : ""}</span></button><button type="button" class="chx-ib chx-cmore" data-cm="${c.id}" aria-label="Options for ${esc(c.title || "this chat")}" title="Options">${ic("more")}</button></li>`;
    }).join("") || `<li class="chx-none">${q ? "No chats match." : C.view === "direct" ? "No direct messages yet. Press the pencil to start one." : C.view === "support" ? "No School Support messages yet." : "No chats yet."}</li>`;
  }
  function renderMain() {
    const box = $("chx-main"); if (!box) return;
    if (C.view === "reports") return renderReports(box);
    if (!C.open) { box.innerHTML = `<div class="chx-off">${ic("group", "chx-big")}<h3>Your conversations</h3><p>Pick a chat on the left, or press the pencil to message someone.${C.staff ? "" : " Your start-date group, your clinical group and School Support are already here."}</p></div>`; return; }
    box.innerHTML = `<header class="chx-th" id="chx-th"></header><div class="chx-pins" id="chx-pins" hidden></div>
      <div class="chx-msgs" id="chx-msgs" tabindex="0" aria-label="Messages"></div><div class="chx-typing" id="chx-typing" aria-live="polite"></div>
      <footer class="chx-compose" id="chx-compose"></footer>`;
    $("chx-msgs").onscroll = () => markRead();
    renderHead(); renderCompose(); renderThread(true);   // composer first: it sets the thread's height
  }
  function subLine() {
    const o = C.open; if (!o) return "";
    if (o.kind === "dm") { const other = [...C.people.values()].find(p => p.id !== C.me.id); return other && C.online.has(other.id) ? "Online" : other && other.kind === "staff" ? "CAL ACE staff" : "Direct message"; }
    const n = C.roster.filter(p => p.kind === "student" && !p.left).length, on = [...C.online].filter(id => id !== C.me.id).length;
    if (o.kind === "support") return C.staff ? "School Support · the student and CAL ACE staff" : "CAL ACE staff answer here";
    return `${o.kind === "clinical" ? "Clinical group" : "Start-date group"} · ${n} ${n === 1 ? "student" : "students"}${on ? ` · ${on} online` : ""}${o.locked ? " · only staff can post" : ""}`;
  }
  function renderHead() {
    const h = $("chx-th"); if (!h || !C.open) return;
    h.innerHTML = `<button type="button" class="chx-ib chx-back" data-x="back" aria-label="Back to chats">${ic("back")}</button>
      <div class="chx-tt"><b>${esc(C.open.title || "Conversation")}</b><small id="chx-sub">${esc(subLine())}</small></div>
      <button type="button" class="chx-ib" data-x="find" title="Search this chat" aria-label="Search this chat">${ic("find")}</button>
      <button type="button" class="chx-ib" data-x="info" title="Details" aria-label="Details" aria-pressed="${C.info}">${ic("info")}</button>
      <button type="button" class="chx-ib" data-cm="${C.open.id}" title="Options" aria-label="Options for this chat">${ic("more")}</button>`;
  }
  function msgHtml(m, cont) {
    const mine = m.sender_id === C.me.id, p = C.people.get(m.sender_id) || { name: "Someone", kind: "student" }, del = !!m.deleted_at, grp = C.open.kind !== "dm";
    const rep = m.reply_to ? C.msgs.find(x => x.id === m.reply_to) : null;
    const body = del ? `<i class="chx-gone">${m.deleted_by === "staff" ? "Message removed by staff" : "Message unsent"}</i>` : m.sticker ? sticker(m.sticker) : filesHtml(m.files) + linkify(m.body);
    const rx = Object.entries(m.reactions || {}).filter(([, ids]) => (ids || []).length).map(([e, ids]) => `<button type="button" class="chx-rx${ids.includes(C.me.id) ? " me" : ""}" data-rx="${m.id}" data-e="${esc(e)}" title="${esc(ids.map(nameOf).join(", "))}">${esc(e)} ${ids.length}</button>`).join("");
    return `<div class="chx-m${mine ? " mine" : ""}${cont ? " cont" : ""}${C.sel === m.id ? " sel" : ""}" id="chx-m-${m.id}" data-mid="${m.id}">
      ${mine ? "" : cont ? `<span class="chx-av sp"></span>` : `<span class="chx-av" style="--h:${hue(m.sender_id)}" title="${esc(p.name)}">${esc(ini(p.name))}</span>`}
      <div class="chx-bw">
        ${!cont && grp && !mine ? `<span class="chx-who">${esc(p.name)}${p.kind === "staff" ? ` <em>Staff</em>` : ""}</span>` : ""}
        <div class="chx-b${m.sticker && !del ? " stk" : ""}${del ? " del" : ""}" data-bub="${m.id}">
          ${m.forwarded && !del ? `<span class="chx-fw">Forwarded</span>` : ""}
          ${m.reply_to && !del ? `<button type="button" class="chx-q" data-jump="${m.reply_to}"><b>${rep ? esc(nameOf(rep.sender_id)) : "Reply"}</b><span>${rep ? esc(preview(rep).slice(0, 120)) : "to an earlier message"}</span></button>` : ""}
          <div class="chx-t">${body}</div>
          <span class="chx-time">${m.pinned_at ? "Pinned · " : ""}${m.edited_at && !del ? "edited · " : ""}${time(m.created_at)}</span>
        </div>
        ${rx ? `<div class="chx-rxs">${rx}</div>` : ""}
      </div>
      ${del ? "" : `<div class="chx-acts"><button type="button" data-act="react" data-mid="${m.id}" aria-label="React">${ic("smile")}</button>${C.open.locked && !C.staff ? "" : `<button type="button" data-act="reply" data-mid="${m.id}" aria-label="Reply">${ic("reply")}</button>`}<button type="button" data-act="more" data-mid="${m.id}" aria-label="More">${ic("more")}</button></div>`}
    </div>`;
  }
  // ---------------------------------------------------------------- photos and files
  const TYPES = { jpg: "image/jpeg", jpeg: "image/jpeg", png: "image/png", gif: "image/gif", webp: "image/webp", pdf: "application/pdf", txt: "text/plain",
    docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document", xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", pptx: "application/vnd.openxmlformats-officedocument.presentationml.presentation" };
  const extOf = n => (String(n).match(/\.([a-z0-9]+)$/i) || [, ""])[1].toLowerCase(), MAXB = 10 * 1048576;
  const urlOf = p => { const u = C.urls.get(p); return u && u.exp > Date.now() ? u.url : ""; };
  function filesHtml(fs) {
    if (!fs || !fs.length) return "";
    if (!C.me.files) return `<span class="chx-file off">${ic("clip", "chx-ic sm")}<span>${esc(fileWord(fs))}<small>Can't be opened right now</small></span></span>`;
    const pics = fs.filter(isPic), rest = fs.filter(f => !isPic(f));
    return (pics.length ? `<span class="chx-pics n${Math.min(pics.length, 2)}">${pics.map(f => `<a class="chx-pic" data-path="${esc(f.path)}" href="${esc(urlOf(f.path) || "#")}" target="_blank" rel="noopener noreferrer">${urlOf(f.path) ? `<img src="${esc(urlOf(f.path))}" alt="${esc(f.name)}">` : `<span>Loading…</span>`}</a>`).join("")}</span>` : "")
      + rest.map(f => `<a class="chx-file" data-path="${esc(f.path)}" data-name="${esc(f.name)}" href="${esc(dlUrl(f))}" target="_blank" rel="noopener noreferrer">${ic("file")}<span>${esc(f.name)}<small>${size(+f.size || 0)}</small></span></a>`).join("");
  }
  // PDFs open in the browser; other files download under their own name.
  const dlUrl = f => { const u = urlOf(f.path); return !u ? "#" : f.type === "application/pdf" ? u : u + (u.includes("?") ? "&" : "?") + "download=" + encodeURIComponent(f.name); };
  async function loadUrls(lists) {
    const fs = lists.flatMap(x => x || []).filter(f => f && f.path && !urlOf(f.path)); if (!fs.length || !C.me.files) return false;
    const { data } = await C.sb.storage.from("chat-files").createSignedUrls([...new Set(fs.map(f => f.path))], 3600);
    (data || []).forEach(x => { if (x.signedUrl && !x.error) C.urls.set(x.path, { url: x.signedUrl, exp: Date.now() + 50 * 60e3 }); });
    return true;
  }
  // Links last an hour: get them for what's on screen, then fill them in without redrawing the chat.
  async function fillFiles(root, lists) {
    try { if (!(await loadUrls(lists))) return; } catch (e) { return; }
    if (!root || !root.isConnected) return;
    const by = new Map(lists.flatMap(x => x || []).map(f => [f.path, f])), box = $("chx-msgs"), atEnd = box && box.scrollHeight - box.scrollTop - box.clientHeight < 120;
    root.querySelectorAll("a[data-path]").forEach(a => {
      const f = by.get(a.dataset.path), u = f && urlOf(f.path); if (!f) return;
      if (!isPic(f)) { a.href = dlUrl(f); return; }
      if (!u) { a.innerHTML = "<span>Photo isn't available</span>"; a.removeAttribute("href"); return; }
      a.href = u; const img = new Image(); img.alt = f.name; img.onload = () => { if (atEnd && box.isConnected) box.scrollTop = box.scrollHeight; }; img.src = u; a.replaceChildren(img);
    });
  }
  // Photos are made smaller and saved again, which also removes the place and phone details stored inside them.
  async function prep(file) {
    let ext = extOf(file.name) || (Object.keys(TYPES).find(k => TYPES[k] === file.type) || "");
    const pic = /^image\/(jpe?g|png|webp|hei[cf])$/i.test(file.type) || /^(jpe?g|png|webp|hei[cf])$/.test(ext);
    if (pic) {
      let bmp; try { bmp = await createImageBitmap(file, { imageOrientation: "from-image" }); } catch (e) { throw new Error(`${file.name} can't be opened here. Save it as a JPG and try again.`); }
      const k = Math.min(1, 2000 / Math.max(bmp.width, bmp.height)), cv = document.createElement("canvas"); cv.width = Math.max(1, Math.round(bmp.width * k)); cv.height = Math.max(1, Math.round(bmp.height * k));
      const png = /png/i.test(file.type) && file.size < 1.5 * 1048576, g = cv.getContext("2d"); if (!png) { g.fillStyle = "#fff"; g.fillRect(0, 0, cv.width, cv.height); }
      g.drawImage(bmp, 0, 0, cv.width, cv.height); if (bmp.close) bmp.close();
      const blob = await new Promise(r => cv.toBlob(r, png ? "image/png" : "image/jpeg", 0.85)); if (!blob) throw new Error(`${file.name} couldn't be read.`);
      ext = png ? "png" : "jpg"; return { blob, ext, type: png ? "image/png" : "image/jpeg", name: (file.name || "Photo").replace(/\.[^.]+$/, "") + "." + ext, url: URL.createObjectURL(blob) };
    }
    if (!TYPES[ext]) throw new Error(`${file.name}: send a photo, PDF, Word, Excel, PowerPoint or text file.`);
    if (file.size > MAXB) throw new Error(`${file.name} is too big (10 MB at most).`);
    if (!file.size) throw new Error(`${file.name} is empty.`);
    return { blob: file, ext: ext === "jpeg" ? "jpg" : ext, type: TYPES[ext], name: file.name, url: TYPES[ext] === "image/gif" ? URL.createObjectURL(file) : "" };
  }
  async function attach(list) {
    const files = [...(list || [])]; if (!files.length || !C.open || !C.me.files || (C.open.locked && !C.staff)) return;
    const conv = C.open.id; if (C.edit) { C.edit = null; const t = $("chx-in"); if (t) t.value = C.drafts.get(conv) || ""; }
    for (const f of files) {
      if (C.att.length >= 5) { note("Send up to 5 files at a time."); break; }
      try { const a = await prep(f); if (!C.open || C.open.id !== conv) { if (a.url) URL.revokeObjectURL(a.url); return; } C.att.push(a); } catch (e) { note(e.message); }
    }
    renderCompose(); const t = $("chx-in"); if (t) t.focus();
  }
  function dropAtt(i) { const l = i === undefined ? C.att.splice(0) : C.att.splice(i, 1); l.forEach(a => a.url && URL.revokeObjectURL(a.url)); }
  const uuid = () => crypto.randomUUID ? crypto.randomUUID() : "10000000-1000-4000-8000-100000000000".replace(/[018]/g, c => (c ^ crypto.getRandomValues(new Uint8Array(1))[0] & 15 >> c / 4).toString(16));
  async function sendFiles(text) {
    const conv = C.open.id, up = [], st = C.sb.storage.from("chat-files");
    try {
      for (const a of C.att) {
        const path = `${conv}/${uuid()}.${a.ext}`, { error } = await st.upload(path, a.blob, { contentType: a.type, upsert: false });
        if (error) throw new Error(`${a.name} didn't upload. Check your connection and try again.`);
        up.push({ path, name: a.name });
      }
      return await rpc("chat_send_files", { p_conv: conv, p_body: text, p_files: up, p_reply: C.reply ? C.reply.id : null });
    } catch (e) { if (up.length) st.remove(up.map(u => u.path)).catch(() => {}); throw e; }
  }

  function renderThread(stick) {
    const box = $("chx-msgs"); if (!box || !C.open) return;
    const fromBottom = box.scrollHeight - box.scrollTop - box.clientHeight;
    renderPins();   // before scrolling: the pins bar changes the thread's height
    let h = C.more ? `<div class="chx-more"><button type="button" class="chx-lnk" data-x="older">Load earlier messages</button></div>`
      : `<p class="chx-start">${C.msgs.length ? "This is the start of the conversation." : C.open.kind === "support" && !C.staff ? "Ask the CAL ACE office anything about your class, payments or requirements. Staff answer here." : "No messages yet. Say hello!"}</p>`;
    let prev = null;
    C.msgs.forEach(m => {
      if (!prev || dayKey(prev.created_at) !== dayKey(m.created_at)) h += `<div class="chx-day"><span>${esc(dayLabel(m.created_at))}</span></div>`;
      const cont = !!prev && prev.sender_id === m.sender_id && dayKey(prev.created_at) === dayKey(m.created_at) && new Date(m.created_at) - new Date(prev.created_at) < 5 * 60e3;
      h += msgHtml(m, cont); prev = m;
    });
    // The receipt under the last message, when it's yours: Sent once saved, Seen once someone had it open on screen.
    const last = C.msgs[C.msgs.length - 1];
    if (last && last.sender_id === C.me.id && !last.deleted_at) {
      const seen = [...C.people.values()].filter(p => p.id !== C.me.id && !p.left && +p.last_read >= last.id);
      h += `<p class="chx-seen">${!seen.length ? "Sent" : C.open.kind === "dm" ? "Seen" : `<button type="button" class="chx-lnk" data-x="seenby" data-ids="${seen.map(p => p.id).join(",")}">Seen by ${seen.length}</button>`}</p>`;
    }
    box.innerHTML = h;
    box.scrollTop = stick ? box.scrollHeight : box.scrollHeight - box.clientHeight - fromBottom;
    const s = $("chx-sub"); if (s) s.textContent = subLine();
    fillFiles(box, C.msgs.filter(m => !m.deleted_at).map(m => m.files));
  }
  function renderPins() {
    const el = $("chx-pins"); if (!el) return;
    const pins = C.msgs.filter(m => m.pinned_at && !m.deleted_at).sort((a, b) => String(b.pinned_at).localeCompare(String(a.pinned_at)));
    el.hidden = !pins.length;
    el.innerHTML = pins.length ? `<button type="button" data-jump="${pins[0].id}">📌 <b>${esc(nameOf(pins[0].sender_id))}:</b> ${esc(preview(pins[0]).slice(0, 120))}</button>${pins.length > 1 ? `<small>+${pins.length - 1} more in Details</small>` : ""}` : "";
  }
  function renderTyping() {
    const el = $("chx-typing"); if (!el) return;
    const now = Date.now(), who = [...C.typing].filter(([id, t]) => now - t < 4500 && C.people.has(id) && !C.people.get(id).left).map(([id]) => nameOf(id).split(" ")[0]);
    el.textContent = who.length && C.open && C.open.kind === "dm" ? "Typing…" : who.length ? `${who.slice(0, 2).join(" and ")}${who.length > 2 ? " and others" : ""} ${who.length === 1 ? "is" : "are"} typing…` : "";
  }
  function renderCompose(keep) {
    const f = $("chx-compose"); if (!f || !C.open) return;
    if (C.open.left) { f.innerHTML = `<p class="chx-locked">You left this group. <button type="button" class="chx-lnk" data-x="rejoin">Rejoin</button></p>`; return; }
    if (keep && $("chx-in") && !!C.open.locked === !!f.dataset.locked) return;
    const draft = $("chx-in") ? $("chx-in").value : C.drafts.get(C.open.id) || "";
    if (C.open.locked && !C.staff) { f.dataset.locked = "1"; f.innerHTML = `<p class="chx-locked">${ic("lock", "chx-ic sm")} Only staff can post in this group right now.</p>`; return; }
    f.dataset.locked = C.open.locked ? "1" : "";
    const ctx = C.edit || C.reply;
    f.innerHTML = `${ctx ? `<div class="chx-ctx"><span>${C.edit ? "Editing your message" : "Replying to " + esc(nameOf(C.reply.sender_id))}<q>${esc(preview(ctx).slice(0, 140))}</q></span><button type="button" class="chx-ib" data-x="cancel" aria-label="Cancel">${ic("x")}</button></div>` : ""}
      ${C.att.length && !C.edit ? `<div class="chx-tray">${C.att.map((a, i) => `<span class="chx-ta">${a.url ? `<img src="${a.url}" alt="">` : ic("file")}<span>${esc(a.name)}<small>${size(a.blob.size)}</small></span><button type="button" data-x="unattach" data-i="${i}" aria-label="Remove ${esc(a.name)}">${ic("x", "chx-ic sm")}</button></span>`).join("")}<p>No photos of patients or their records.</p></div>` : ""}
      <div class="chx-row">${C.me.files && !C.edit ? `<button type="button" class="chx-ib" data-x="attach" title="Photo or file" aria-label="Add a photo or file">${ic("clip")}</button><input type="file" id="chx-pick" multiple hidden accept="image/*,.pdf,.docx,.xlsx,.pptx,.txt">` : ""}<button type="button" class="chx-ib" data-x="emoji" title="Emoji" aria-label="Emoji">${ic("smile")}</button>${C.edit ? "" : `<button type="button" class="chx-ib" data-x="sticker" title="Stickers" aria-label="Stickers">${ic("star")}</button>`}
        <textarea id="chx-in" rows="1" maxlength="4000" placeholder="Message… (no patient names or health details)" aria-label="Message"></textarea>
        <button type="button" class="chx-send" data-x="send" aria-label="${C.edit ? "Save" : "Send"}">${ic("send")}</button></div>`;
    const pk = $("chx-pick"); if (pk) pk.onchange = () => { attach([...pk.files]); pk.value = ""; };
    const ta = $("chx-in"); ta.onpaste = e => { const l = [...((e.clipboardData || {}).files || [])]; if (l.length && C.me.files) { e.preventDefault(); attach(l); } };
    ta.value = C.edit && !keep ? C.edit.body : draft; grow(ta);
    ta.oninput = () => { grow(ta); if (!C.edit) C.drafts.set(C.open.id, ta.value); if (ta.value.trim()) typingPing(); else typingStop(); };
    ta.onkeydown = e => { if (e.key === "Enter" && !e.shiftKey && !e.isComposing) { e.preventDefault(); send(); } else if (e.key === "Escape" && (C.reply || C.edit)) { e.preventDefault(); C.reply = C.edit = null; renderCompose(); } };
  }
  const grow = ta => { ta.style.height = "auto"; ta.style.height = Math.min(ta.scrollHeight, 140) + "px"; };
  function renderInfo() {
    const el = $("chx-info"); if (!el) return;
    if (!C.info || !C.open || C.view === "reports") { el.innerHTML = ""; return; }
    const o = C.open, grp = o.kind === "cohort" || o.kind === "clinical";
    const gone = C.staff && !C.teacher && grp ? C.roster.filter(p => p.left && p.id !== C.me.id) : [];
    const ppl = C.roster.filter(p => !p.left).sort((a, b) => (a.kind === "staff" ? 0 : 1) - (b.kind === "staff" ? 0 : 1) || String(a.name).localeCompare(String(b.name)));
    const pins = C.msgs.filter(m => m.pinned_at && !m.deleted_at);
    const who = o.kind === "dm" ? "Only the two of you can read this chat. If you report a message, a copy goes to CAL ACE staff." : o.kind === "support" ? "CAL ACE staff can read and answer this chat." : "Everyone in this group and CAL ACE staff can read it.";
    el.innerHTML = `<div class="chx-ih"><b>Details</b><button type="button" class="chx-ib" data-x="info" aria-label="Close details">${ic("x")}</button></div>
      <div class="chx-ib2"><p class="chx-note2">${esc(who)}</p>
        <label class="chx-tog"><input type="checkbox" id="chx-mute"${o.muted ? " checked" : ""}> Mute notifications</label>
        ${C.staff && !C.teacher && grp ? `<label class="chx-tog"><input type="checkbox" id="chx-lock"${o.locked ? " checked" : ""}> Only staff can post</label>` : ""}
        <div class="chx-isec"><b>Search this chat</b><input type="search" id="chx-find" placeholder="Words in a message" value="${esc(C.find)}"><div id="chx-found">${foundHtml()}</div></div>
        ${pins.length ? `<div class="chx-isec"><b>Pinned</b>${pins.map(m => `<button type="button" class="chx-hit" data-jump="${m.id}"><small>${esc(nameOf(m.sender_id))} · ${esc(when(m.created_at))}</small>${esc(preview(m).slice(0, 140))}</button>`).join("")}</div>` : ""}
        <div class="chx-isec"><b>${grp ? `People · ${ppl.length}` : "People"}</b><ul class="chx-ppl">${ppl.map(p => `<li><span class="chx-av" style="--h:${hue(p.id || 7)}">${esc(ini(p.name))}</span><span>${esc(p.name)}${p.id === C.me.id ? " (you)" : ""}${p.kind === "staff" ? ` <em>Staff</em>` : ""}</span>${p.id && C.online.has(p.id) ? `<i class="chx-on" title="Online"></i>` : ""}</li>`).join("")}</ul></div>
        ${gone.length ? `<div class="chx-isec"><b>Left the group · ${gone.length}</b><ul class="chx-ppl">${gone.map(p => `<li><span class="chx-av" style="--h:${hue(p.id)}">${esc(ini(p.name))}</span><span>${esc(p.name)}</span><button type="button" class="chx-lnk" data-back="${p.id}" aria-label="Add ${esc(p.name)} back">Add back</button></li>`).join("")}</ul></div>` : ""}
      </div>`;
    const fi = $("chx-find"); fi.oninput = () => soon("find", () => findIn(fi.value), 300);
    $("chx-mute").onchange = async e => { try { await rpc("chat_mute", { p_conv: o.id, p_on: e.target.checked }); o.muted = e.target.checked; const c = C.inbox.find(x => x.id === o.id); if (c) c.muted = o.muted; badge(); renderList(); } catch (er) { note(er.message); } };
    if ($("chx-lock")) $("chx-lock").onchange = async e => { try { await rpc("chat_lock", { p_conv: o.id, p_on: e.target.checked }); o.locked = e.target.checked; renderHead(); renderCompose(); renderThread(false); } catch (er) { note(er.message); e.target.checked = !e.target.checked; } };
  }
  const foundHtml = () => C.found == null ? "" : C.found.length ? C.found.map(m => `<button type="button" class="chx-hit" data-jump="${m.id}"><small>${esc(nameOf(m.sender_id))} · ${esc(when(m.created_at))}</small>${esc(m.body.slice(0, 140))}</button>`).join("") : `<p class="chx-note2">Nothing found.</p>`;
  async function findIn(q) {
    C.find = q; const t = q.trim();
    if (t.length < 2) { C.found = null; } else {
      const { data } = await C.sb.from("chat_messages").select("id, sender_id, body, created_at").eq("conversation_id", C.open.id).is("deleted_at", null)
        .ilike("body", "%" + t.replace(/[\\%_]/g, c => "\\" + c) + "%").order("id", { ascending: false }).limit(30);
      C.found = data || [];
    }
    const f = $("chx-found"); if (f) f.innerHTML = foundHtml();
  }
  function renderReports(box) {
    box.innerHTML = `<header class="chx-th"><button type="button" class="chx-ib chx-back" data-x="back" aria-label="Back to chats">${ic("back")}</button><div class="chx-tt"><b>Reported messages</b><small>Students and staff can report a message. Remove it or dismiss the report.</small></div></header>
      <div class="chx-msgs chx-reps">${C.reports.length ? C.reports.map(r => { const c = C.inbox.find(x => x.id === r.conversation_id);
        return `<div class="chx-rep"><p class="chx-rmeta">${ic("flag", "chx-ic sm")} <b>${esc((C.repNames.get(r.reporter_id) || {}).name || "Someone")}</b> reported a message from <b>${esc((C.repNames.get(r.sender_id) || {}).name || "Someone")}</b> · ${esc(c ? c.title : "a direct message")} · ${esc(when(r.created_at))}</p>
          <blockquote>${filesHtml(r.files)}${linkify(r.body || (r.files ? "" : "(no text)"))}</blockquote><p><b>Reason:</b> ${esc(r.reason)}</p>
          <div class="chx-racts"><button type="button" class="chx-btn danger" data-rep="${r.id}" data-rm="1">Remove the message</button><button type="button" class="chx-btn" data-rep="${r.id}" data-rm="">Dismiss</button>${c ? `<button type="button" class="chx-btn" data-conv="${c.id}">Open chat</button>` : ""}</div></div>`; }).join("")
        : `<div class="chx-off"><h3>No open reports</h3><p>Reported messages show up here.</p></div>`}</div>`;
    fillFiles(box, C.reports.map(r => r.files));
  }

  // ---------------------------------------------------------------- doing things
  async function openConv(id) {
    closePop(); C.view = C.view === "reports" ? "all" : C.view;
    let meta; try { meta = await rpc("chat_open", { p_conv: id }); } catch (e) { note(e.message); return; }
    if (!C.inbox.some(c => c.id === id)) await loadInbox();
    const c = C.inbox.find(x => x.id === id) || {};
    C.open = { ...c, ...meta, title: c.title || "Conversation", muted: !!c.muted };
    setPeople(meta.people);
    dropAtt(); C.reply = C.edit = null; C.msgs = []; C.more = false; C.typing.clear(); C.online.clear(); C.find = ""; C.found = null; C.sel = null;
    const { data } = await C.sb.from("chat_messages").select("*").eq("conversation_id", id).order("id", { ascending: false }).limit(50);
    C.msgs = (data || []).reverse(); C.more = (data || []).length === 50;
    if (c.id) c.joined = true;
    render(); joinRoom(); markRead(); badge();
    requestAnimationFrame(() => { const b = $("chx-msgs"); if (b) b.scrollTop = b.scrollHeight; });   // after the composer and pins settle
    const ta = $("chx-in"); if (ta && matchMedia("(pointer:fine)").matches) ta.focus();
  }
  function setPeople(list) {
    C.roster = (list || []).filter((p, i, a) => a.findIndex(q => (q.id && q.id === p.id) || (!q.id && !p.id && q.name === p.name)) === i);
    C.people = new Map(C.roster.filter(p => p.id).map(p => [p.id, { ...p }]));
    if (!C.people.has(C.me.id)) C.people.set(C.me.id, { id: C.me.id, name: C.me.name, kind: C.me.kind });
  }
  async function refreshPeople() { if (!C.open) return; try { const meta = await rpc("chat_open", { p_conv: C.open.id }); setPeople(meta.people); renderThread(false); renderInfo(); } catch (e) {} }
  async function older() {
    if (!C.open || !C.msgs.length) return;
    const { data } = await C.sb.from("chat_messages").select("*").eq("conversation_id", C.open.id).lt("id", C.msgs[0].id).order("id", { ascending: false }).limit(50);
    C.msgs = (data || []).reverse().concat(C.msgs); C.more = (data || []).length === 50; renderThread(false);
  }
  async function jump(id) {
    for (let i = 0; i < 20 && !C.msgs.some(m => m.id === id) && C.more; i++) await older();
    const el = $("chx-m-" + id); if (!el) { note("That message isn't available any more."); return; }
    el.scrollIntoView({ block: "center", behavior: "smooth" }); el.classList.add("hl"); setTimeout(() => el.classList.remove("hl"), 1600);
    if ((innerWidth < 900 || C.compact) && C.info) { C.info = false; render(); setTimeout(() => { const x = $("chx-m-" + id); if (x) x.scrollIntoView({ block: "center" }); }, 30); }
  }
  let markBusy = false;
  function markRead() {
    soon("read", async () => {
      // Only while this chat is on screen in the window being used, and only as far as the messages in view.
      if (!C.open || C.open.left || !C.msgs.length || markBusy || !watching(C.open.id)) return;
      const o = C.open, top = topSeen(), c = C.inbox.find(x => x.id === o.id);
      if (!top || (top <= (+o.seen || 0) && !o.marked && !(c && +c.unread && top === C.msgs[C.msgs.length - 1].id))) return;
      markBusy = true;
      try { await rpc("chat_read", { p_conv: o.id, p_upto: top }); o.seen = Math.max(+o.seen || 0, top); o.marked = false;
        if (C.open && C.open.id === o.id) { C.open.seen = o.seen; C.open.marked = false; if (c) { c.marked = false; c.joined = true; c.unread = C.msgs.filter(m => m.id > o.seen && m.sender_id !== C.me.id && !m.deleted_at).length; } }
        badge(); renderList(); } catch (e) {} markBusy = false;
    }, 400);
  }
  function upsert(m) { if (!m || !C.open || m.conversation_id !== C.open.id) return; const i = C.msgs.findIndex(x => x.id === m.id); if (i >= 0) C.msgs[i] = m; else C.msgs.push(m); }
  async function send(stk) {
    if (!C.open || C.busy) return;
    const ta = $("chx-in"), text = stk ? "" : (ta ? ta.value.trim() : "");
    const withFiles = !stk && !C.edit && C.att.length > 0;
    if (!stk && !text && !withFiles) return;
    typingStop(); C.busy = true; const btn = C.el.querySelector(".chx-send"), tray = C.el.querySelector(".chx-tray p"); if (btn) btn.disabled = true; if (withFiles && tray) tray.textContent = "Sending…";
    try {
      if (C.edit && !stk) { upsert(await rpc("chat_edit", { p_msg: C.edit.id, p_body: text })); C.edit = null; }
      else if (withFiles) { upsert(await sendFiles(text)); C.reply = null; dropAtt(); }
      else { upsert(await rpc("chat_send", { p_conv: C.open.id, p_body: text, p_reply: C.reply ? C.reply.id : null, p_sticker: stk || null, p_forwarded: false })); C.reply = null; }
      if (!stk && ta) ta.value = ""; C.drafts.delete(C.open.id);
      renderCompose(); renderThread(true); const t2 = $("chx-in"); if (t2) t2.focus();
    } catch (e) { note(e.message); if (withFiles && tray) tray.textContent = "Not sent."; }
    C.busy = false; if (btn && btn.isConnected) btn.disabled = false;
  }
  function typingPing() {
    if (!C.roomCh || Date.now() - C.lastTyping < 2500) return; C.lastTyping = Date.now();
    C.roomCh.send({ type: "broadcast", event: "typing", payload: { id: C.me.id } }).catch(() => {});
  }
  function typingStop() {
    if (!C.roomCh || !C.lastTyping) return; C.lastTyping = 0;
    C.roomCh.send({ type: "broadcast", event: "typing-stop", payload: { id: C.me.id } }).catch(() => {});
  }
  function joinRoom() {
    leaveRoom(); if (!C.open || !C.open.room || !C.el || C.open.left) return;
    const ch = C.sb.channel("chat-room-" + C.open.room, { config: { presence: { key: String(C.me.id) }, broadcast: { self: false } } });
    ch.on("broadcast", { event: "typing" }, ({ payload }) => { if (!payload || payload.id === C.me.id) return; C.typing.set(payload.id, Date.now()); renderTyping(); soon("typing", renderTyping, 4600); })
      .on("broadcast", { event: "typing-stop" }, ({ payload }) => { if (payload && C.typing.delete(payload.id)) renderTyping(); })
      .on("presence", { event: "sync" }, () => { C.online = new Set(Object.keys(ch.presenceState()).map(Number)); const s = $("chx-sub"); if (s) s.textContent = subLine(); renderInfo(); })
      .subscribe(st => { if (st === "SUBSCRIBED") ch.track({ at: Date.now() }).catch(() => {}); });
    C.roomCh = ch;
  }
  function leaveRoom() { typingStop(); C.typing.clear(); if (C.roomCh) { try { C.sb.removeChannel(C.roomCh); } catch (e) {} C.roomCh = null; } C.online = new Set(); }
  async function openSupport(studentId) {
    try { const id = await rpc("chat_support_for", { p_student: studentId }); await loadInbox(); C.view = "all"; await openConv(id); } catch (e) { note(e.message); }
  }

  // ---------------------------------------------------------------- the corner box
  // A round button with the unread count that opens Chat in a small panel. Only one Chat can be on screen at a time,
  // so the app hides it (show(false)) on its full Chat page.
  let dk = null;
  const dsvg = p => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${p}</svg>`;
  function dock(el, o) {
    if (dk) return dk.api;
    dk = { el, open: false, o: o || {} };
    el.classList.add("chat-dock");
    el.innerHTML = `<section class="cd-box" id="cd-box" role="dialog" aria-label="Chat" hidden>
        <header class="cd-top"><b>Chat</b><button type="button" id="cd-sound"></button><button type="button" id="cd-full" title="Open the full Chat page" aria-label="Open the full Chat page">${dsvg('<path d="M14 4h6v6M20 4l-7 7M10 20H4v-6M4 20l7-7"/>')}</button><button type="button" id="cd-x" title="Close" aria-label="Close chat">${dsvg('<path d="M6 6l12 12M18 6L6 18"/>')}</button></header>
        <div class="cd-host" id="cd-host"></div></section>
      <button type="button" class="cd-fab" id="cd-fab" aria-expanded="false" aria-controls="cd-box">${dsvg('<path d="M20 11.5a7.5 7.5 0 0 1-11 6.6L4 20l1.6-4.4A7.5 7.5 0 1 1 20 11.5z"/><path d="M9 11.5h.01M12.5 11.5h.01M16 11.5h.01"/>')}<span class="cd-n" id="cd-n" hidden></span></button>`;
    const close = () => { setDock(false); $("cd-fab").focus(); };
    $("cd-fab").onclick = () => setDock(!dk.open);
    $("cd-x").onclick = close;
    $("cd-full").onclick = () => { if (dk.o.openFull) { setDock(false); dk.o.openFull(); } else { const on = el.classList.toggle("big"), l = on ? "Make the chat smaller" : "Make the chat bigger"; $("cd-full").title = l; $("cd-full").setAttribute("aria-label", l); narrow(!on); } };
    if (!dk.o.openFull) { $("cd-full").title = "Make the chat bigger"; $("cd-full").setAttribute("aria-label", "Make the chat bigger"); }
    $("cd-sound").onclick = () => { const on = !sound(); sound(on); dockSound(); if (on) { unlockSound(); chime(true); } if (dk.o.toast) dk.o.toast(on ? "Chat sound is on." : "Chat sound is off in this browser."); };
    $("cd-box").onkeydown = e => { if (e.key !== "Escape" || e.defaultPrevented) return; e.preventDefault(); e.stopPropagation(); close(); };
    dockSound(); dockBadge(); el.hidden = false;
    dk.api = { show(on) { if (!on) setDock(false); el.hidden = !on; } };
    return dk.api;
  }
  function dockSound() {
    const b = $("cd-sound"), on = sound(), l = on ? "Turn the chat sound off" : "Turn the chat sound on";
    b.title = l; b.setAttribute("aria-label", l);
    b.innerHTML = dsvg('<path d="M4 9.5v5h3.5L12 18.5v-13L7.5 9.5z"/>' + (on ? '<path d="M15.5 9a4.2 4.2 0 0 1 0 6M18 6.5a8 8 0 0 1 0 11"/>' : '<path d="M16 9.5l5 5M21 9.5l-5 5"/>'));
  }
  function dockBadge() {
    if (!dk) return; const b = $("cd-n"), f = $("cd-fab"), n = C.unreadN;
    b.hidden = !n || dk.open; b.textContent = n > 99 ? "99+" : n;
    f.setAttribute("aria-label", dk.open ? "Close chat" : n ? `Open chat, ${n} unread` : "Open chat"); f.title = dk.open ? "Close chat" : "Chat";
  }
  function setDock(on) {
    if (!dk || on === dk.open) return;
    dk.open = on; $("cd-box").hidden = !on; $("cd-fab").setAttribute("aria-expanded", String(on));
    if (on) mount($("cd-host"), !dk.el.classList.contains("big")); else { unmount(); $("cd-host").innerHTML = ""; }
    dockBadge();
  }

  function narrow(on) { C.compact = !!on; }
  async function openDock(id) { if (!dk) return; setDock(true); if (id) await openConv(id); }

  // ---------------------------------------------------------------- small pop-ups
  function closePop() { const p = document.querySelector(".chx-pop"); if (p) p.remove(); document.removeEventListener("mousedown", popAway, true); document.removeEventListener("keydown", popKey, true); }
  function popAway(e) { if (!e.target.closest(".chx-pop") && !e.target.closest("[data-x=emoji],[data-x=sticker],[data-act],[data-cm]")) closePop(); }
  function popKey(e) { if (e.key === "Escape") { e.preventDefault(); closePop(); } }
  function pop(anchor, html, cls) {
    closePop(); const host = $("chx"); if (!host) return null;
    const p = document.createElement("div"); p.className = "chx-pop " + (cls || ""); p.innerHTML = html; host.appendChild(p);
    const a = anchor.getBoundingClientRect(), h = host.getBoundingClientRect(), pw = p.offsetWidth, ph = p.offsetHeight;
    let left = Math.min(Math.max(8, a.left - h.left + a.width / 2 - pw / 2), h.width - pw - 8), top = a.top - h.top - ph - 6;
    if (top < 8) top = Math.min(a.bottom - h.top + 6, h.height - ph - 8);
    p.style.left = left + "px"; p.style.top = Math.max(8, top) + "px";
    setTimeout(() => { document.addEventListener("mousedown", popAway, true); document.addEventListener("keydown", popKey, true); }, 0);
    const f = p.querySelector("input,button"); if (f) f.focus();
    return p;
  }
  function ask(o) {
    return new Promise(done => {
      const host = $("chx"); if (!host) return done(null);
      const w = document.createElement("div"); w.className = "chx-ask";
      w.innerHTML = `<div class="chx-askbox" role="alertdialog" aria-modal="true" aria-labelledby="chx-askt"><h3 id="chx-askt">${esc(o.title)}</h3>${o.text ? `<p>${esc(o.text)}</p>` : ""}
        ${o.input ? `<textarea rows="3" placeholder="${esc(o.placeholder || "")}"></textarea>` : ""}<p class="chx-err" hidden></p>
        <div class="chx-racts"><button type="button" class="chx-btn" data-a="no">Cancel</button><button type="button" class="chx-btn ${o.danger ? "danger" : "primary"}" data-a="ok">${esc(o.ok || "OK")}</button></div></div>`;
      host.appendChild(w);
      const ta = w.querySelector("textarea"), fin = v => { w.remove(); done(v); };
      w.querySelector('[data-a="no"]').onclick = () => fin(null);
      w.querySelector('[data-a="ok"]').onclick = () => { if (ta && !ta.value.trim()) { const e = w.querySelector(".chx-err"); e.hidden = false; e.textContent = o.need || "Add a few words first."; ta.focus(); return; } fin(ta ? ta.value.trim() : true); };
      w.onkeydown = e => { if (e.key === "Escape") { e.preventDefault(); fin(null); } };
      (ta || w.querySelector('[data-a="ok"]')).focus();
    });
  }
  let noteT = null;
  function note(msg) {
    const host = $("chx"); if (!host) return; let n = host.querySelector(".chx-toast");
    if (!n) { n = document.createElement("div"); n.className = "chx-toast"; n.setAttribute("role", "status"); host.appendChild(n); }
    n.textContent = msg; n.hidden = false; clearTimeout(noteT); noteT = setTimeout(() => { n.hidden = true; }, 4200);
  }
  function newMessage(anchor) {
    const p = pop(anchor, `<b class="chx-ph">New message</b><input type="search" id="chx-who" placeholder="${C.me.files ? "Name or role, like instructor" : "Type a name"}" aria-label="${C.me.files ? "Type a name or role" : "Type a name"}"><div class="chx-whos" id="chx-whos"><p class="chx-note2">Staff and current students. Type at least 2 letters.</p></div>`, "wide");
    if (!p) return;
    const inp = p.querySelector("#chx-who"), out = p.querySelector("#chx-whos");
    inp.oninput = () => soon("who", async () => {
      if (inp.value.trim().length < 2) { out.innerHTML = `<p class="chx-note2">Staff and current students. Type at least 2 letters.</p>`; return; }
      try { const r = await rpc("chat_people_search", { p_q: inp.value }); out.innerHTML = (r || []).map(x => `<button type="button" class="chx-hit" data-dm="${esc(x.key)}"><b>${esc(x.name)}</b><small>${esc(x.label)}</small></button>`).join("") || `<p class="chx-note2">No one found.</p>`; }
      catch (e) { out.innerHTML = `<p class="chx-note2">${esc(e.message)}</p>`; }
    }, 250);
    out.onclick = async e => { const b = e.target.closest("[data-dm]"); if (!b) return; closePop(); try { const id = await rpc("chat_dm", { p_key: b.dataset.dm }); await loadInbox(); C.view = "all"; await openConv(id); } catch (er) { note(er.message); } };
  }
  function msgMenu(anchor, m) {
    const mine = m.sender_id === C.me.id, grp = C.open.kind === "cohort" || C.open.kind === "clinical";
    const items = [["copy", "Copy text", !m.sticker && !!m.body], ["fwd", "Forward", true], ["edit", "Edit", mine && !m.sticker && Date.now() - new Date(m.created_at) < 864e5],
      ["pin", m.pinned_at ? "Unpin" : "Pin", !grp || C.staff], ["unsend", "Unsend", mine], ["remove", "Remove (staff)", !mine && C.staff && C.open.kind !== "dm"], ["report", "Report", !mine]].filter(x => x[2]);
    const p = pop(anchor, items.map(([k, l]) => `<button type="button" class="chx-mi${k === "unsend" || k === "remove" || k === "report" ? " warn" : ""}" data-mi="${k}">${l}</button>`).join(""), "menu");
    if (!p) return;
    p.onclick = async e => {
      const b = e.target.closest("[data-mi]"); if (!b) return; const k = b.dataset.mi; closePop();
      try {
        if (k === "copy") { await navigator.clipboard.writeText(m.body); note("Copied."); }
        else if (k === "fwd") forward(anchor, m);
        else if (k === "edit") { C.edit = m; C.reply = null; renderCompose(); const t = $("chx-in"); if (t) { t.value = m.body; grow(t); t.focus(); } }
        else if (k === "pin") upsert(await rpc("chat_pin", { p_msg: m.id, p_on: !m.pinned_at })), renderThread(false), renderInfo();
        else if (k === "unsend") { if (await ask({ title: "Unsend this message?", text: "It's removed for everyone in the chat.", ok: "Unsend", danger: true })) { upsert(await rpc("chat_delete", { p_msg: m.id, p_reason: null })); renderThread(false); } }
        else if (k === "remove") { const why = await ask({ title: "Remove this message?", text: "It's removed for everyone. The reason is logged.", input: true, placeholder: "Reason", ok: "Remove", danger: true }); if (why) { upsert(await rpc("chat_delete", { p_msg: m.id, p_reason: why })); renderThread(false); } }
        else if (k === "report") { const why = await ask({ title: "Report this message?", text: "CAL ACE staff will see the message and your reason.", input: true, placeholder: "What's wrong with it?", ok: "Report", danger: true }); if (why) { await rpc("chat_report", { p_msg: m.id, p_reason: why }); note("Reported. Thank you, staff will look at it."); } }
      } catch (er) { note(er.message); }
    };
  }
  // A chat's own menu, in the list and at the top of the open chat.
  function convMenu(anchor, c) {
    const items = c.left ? [["rejoin", "Rejoin group"]] : [["unread", "Mark as unread", c.has_messages && !(+c.unread)], ["mute", c.muted ? "Unmute conversation" : "Mute conversation", true], ["leave", "Leave group", isGrp(c)]].filter(x => x[2]);
    const p = pop(anchor, items.map(([k, l]) => `<button type="button" class="chx-mi${k === "leave" ? " warn" : ""}" data-mi="${k}">${l}</button>`).join(""), "menu");
    if (!p) return;
    p.onclick = async e => {
      const b = e.target.closest("[data-mi]"); if (!b) return; const k = b.dataset.mi; closePop();
      try {
        if (k === "unread") { clearTimeout(C.timers.read); if (C.open && C.open.id === c.id) { C.open = null; C.info = false; leaveRoom(); } await rpc("chat_unread", { p_conv: c.id }); await loadInbox(); render(); }   // back to the list: staying in the chat would read it again
        else if (k === "mute") { await rpc("chat_mute", { p_conv: c.id, p_on: !c.muted }); c.muted = !c.muted; if (C.open && C.open.id === c.id) C.open.muted = c.muted; badge(); renderList(); renderInfo(); note(c.muted ? "Muted. You won't get alerts from this chat." : "Alerts are back on."); }
        else if (k === "rejoin") await rejoin(c.id);
        else if (k === "leave" && await ask({ title: `Leave ${c.title}?`, text: C.staff && !C.teacher ? "You stop getting its messages and alerts. The chat stays for everyone else, and your classes don't change. You can rejoin from Groups." : "You stop getting its messages and alerts, and it leaves your list. Your class doesn't change. Only CAL ACE staff can add you back.", ok: "Leave group", danger: true })) {
          await rpc("chat_leave", { p_conv: c.id }); if (C.open && C.open.id === c.id) { C.open = null; C.info = false; leaveRoom(); }
          await loadInbox(); render(); note("You left the group."); }
      } catch (er) { note(er.message); }
    };
  }
  async function rejoin(id) { await rpc("chat_add_back", { p_conv: id, p_person: C.me.id }); await loadInbox(); await openConv(id); }
  function forward(anchor, m) {
    const list = C.inbox.filter(c => c.id !== C.open.id && !c.left && (!c.locked || C.staff) && (c.has_messages || c.joined || c.kind !== "cohort" && c.kind !== "clinical"));
    const p = pop(anchor, `<b class="chx-ph">Forward to</b><div class="chx-whos">${list.map(c => `<button type="button" class="chx-hit" data-fwd="${c.id}"><b>${esc(c.title)}</b></button>`).join("") || `<p class="chx-note2">No other chats yet.</p>`}</div>`, "wide");
    if (!p) return;
    p.onclick = async e => { const b = e.target.closest("[data-fwd]"); if (!b) return; closePop();
      try { if (m.files) await rpc("chat_send_files", { p_conv: +b.dataset.fwd, p_forward: m.id }); else await rpc("chat_send", { p_conv: +b.dataset.fwd, p_body: m.sticker ? "" : m.body, p_reply: null, p_sticker: m.sticker || null, p_forwarded: true }); note("Forwarded."); } catch (er) { note(er.message); } };
  }

  // ---------------------------------------------------------------- clicks
  function wire() {
    const root = $("chx"); if (!root) return;
    const mainEl = $("chx-main"), over = on => mainEl.classList.toggle("drop", on);
    if (C.me.files) {
      mainEl.ondragover = e => { if (C.open && [...((e.dataTransfer || {}).types || [])].includes("Files")) { e.preventDefault(); over(true); } };
      mainEl.ondragleave = e => { if (!mainEl.contains(e.relatedTarget)) over(false); };
      mainEl.ondrop = e => { over(false); if (C.open && e.dataTransfer && e.dataTransfer.files.length) { e.preventDefault(); attach(e.dataTransfer.files); } };
    }
    const q = $("chx-q"); q.oninput = () => { C.q = q.value; renderList(); };
    root.onclick = async e => {
      const fl = e.target.closest("a[data-path]"); if (fl) { if (fl.getAttribute("href") === "#" || !fl.getAttribute("href")) e.preventDefault(); return; }
      const t = e.target.closest("button,[data-bub]"); if (!t || !root.contains(t)) return;
      const d = t.dataset;
      if (d.view) { C.view = d.view; if (C.view === "reports") { C.info = false; leaveRoom(); } render(); if (C.view !== "reports" && C.open) joinRoom(); return; }
      if (d.conv) return openConv(+d.conv);
      if (d.cm) { const c = C.inbox.find(x => x.id === +d.cm); if (c) convMenu(t, c); return; }
      if (d.back) { try { await rpc("chat_add_back", { p_conv: C.open.id, p_person: +d.back }); await refreshPeople(); note("Added back to the group."); } catch (er) { note(er.message); } return; }
      if (d.jump) return jump(+d.jump);
      if (d.rep) { try { await rpc("chat_resolve", { p_report: +d.rep, p_remove: !!d.rm }); await loadReports(); badge(); render(); note(d.rm ? "Message removed." : "Report dismissed."); } catch (er) { note(er.message); } return; }
      if (d.rx) { try { upsert(await rpc("chat_react", { p_msg: +d.rx, p_emoji: d.e })); renderThread(false); } catch (er) { note(er.message); } return; }
      if (d.bub) { if (matchMedia("(hover:none)").matches) { C.sel = C.sel === +d.bub ? null : +d.bub; root.querySelectorAll(".chx-m.sel").forEach(x => x.classList.remove("sel")); if (C.sel) { const x = $("chx-m-" + C.sel); if (x) x.classList.add("sel"); } } return; }
      if (d.act) {
        const m = C.msgs.find(x => x.id === +d.mid); if (!m) return;
        if (d.act === "reply") { C.reply = m; C.edit = null; renderCompose(); const ta = $("chx-in"); if (ta) ta.focus(); }
        else if (d.act === "react") { const p = pop(t, QUICK.map(x => `<button type="button" class="chx-e" data-q="${x}">${x}</button>`).join("") + `<button type="button" class="chx-e more" data-q="+" aria-label="More emoji">+</button>`, "quick");
          if (p) p.onclick = async ev => { const b = ev.target.closest("[data-q]"); if (!b) return;
            if (b.dataset.q === "+") { const p2 = pop(t, `<div class="chx-grid">${EMOJI.map(x => `<button type="button" class="chx-e" data-q="${x}">${x}</button>`).join("")}</div>`, "emoji"); if (p2) p2.onclick = async e2 => { const b2 = e2.target.closest("[data-q]"); if (!b2) return; closePop(); try { upsert(await rpc("chat_react", { p_msg: m.id, p_emoji: b2.dataset.q })); renderThread(false); } catch (er) { note(er.message); } }; return; }
            closePop(); try { upsert(await rpc("chat_react", { p_msg: m.id, p_emoji: b.dataset.q })); renderThread(false); } catch (er) { note(er.message); } }; }
        else if (d.act === "more") msgMenu(t, m);
        return;
      }
      switch (d.x) {
        case "new": return newMessage(t);
        case "back": C.open = null; C.info = false; if (C.view === "reports") C.view = "all"; leaveRoom(); return render();
        case "info": C.info = !C.info; return render();
        case "find": C.info = true; render(); { const f = $("chx-find"); if (f) f.focus(); } return;
        case "older": return older();
        case "seenby": pop(t, `<b class="chx-ph">Seen by</b><ul class="chx-ppl">${d.ids.split(",").map(id => `<li><span class="chx-av" style="--h:${hue(id)}">${esc(ini(nameOf(+id)))}</span><span>${esc(nameOf(+id))}</span></li>`).join("")}</ul>`, "wide"); return;
        case "rejoin": try { await rejoin(C.open.id); } catch (er) { note(er.message); } return;
        case "attach": return $("chx-pick").click();
        case "unattach": dropAtt(+d.i); return renderCompose();
        case "cancel": { const wasEdit = !!C.edit; C.reply = C.edit = null; const ta = $("chx-in"); if (ta && wasEdit) ta.value = C.drafts.get(C.open.id) || ""; return renderCompose(); }
        case "send": return send();
        case "emoji": { const p = pop(t, `<div class="chx-grid">${EMOJI.map(x => `<button type="button" class="chx-e" data-q="${x}">${x}</button>`).join("")}</div>`, "emoji");
          if (p) p.onclick = ev => { const b = ev.target.closest("[data-q]"); if (!b) return; const ta = $("chx-in"); if (!ta) return; const s = ta.selectionStart ?? ta.value.length; ta.value = ta.value.slice(0, s) + b.dataset.q + ta.value.slice(ta.selectionEnd ?? s); ta.selectionStart = ta.selectionEnd = s + b.dataset.q.length; C.drafts.set(C.open.id, ta.value); ta.focus(); }; return; }
        case "sticker": { const p = pop(t, `<div class="chx-stks">${Object.keys(STICKERS).map(k => `<button type="button" data-s="${k}">${sticker(k)}</button>`).join("")}</div>`, "stickers");
          if (p) p.onclick = ev => { const b = ev.target.closest("[data-s]"); if (!b) return; closePop(); send(b.dataset.s); }; return; }
      }
    };
  }

  window.CalaceChat = { openChat: openConv, openDock, narrow, list: () => C.inbox.filter(c => !c.muted && +c.unread), init, mount, unmount, openSupport, sound, dock, unread: () => C.inbox.filter(c => !c.muted).reduce((t, c) => t + (+c.unread || 0), 0) };
})();
