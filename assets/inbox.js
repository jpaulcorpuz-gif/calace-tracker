/* CAL ACE tracker: Inbox (LMS Part 9). School email inside the tracker, read and sent through Gmail by the "inbox"
   Edge Function. Mailboxes: the shared school mailbox ("School inbox" permission) and the staff member's own work email.
     CalaceInbox.init({ call, onUnread(n), connect(purpose), openStudent(id), isAdmin })   once, after sign-in
     CalaceInbox.mount(el) / unmount() / open(box, threadId) / startMine(on): start in the person's own mailbox
     CalaceInbox.alerts(on): also keep a short list of new unread emails for the bell (news())
   Email bodies are shown in a sandboxed frame with no scripts, and anything we send is cleaned with DOMPurify. */
(function () {
  "use strict";
  const I = { call: null, onUnread: null, connect: null, openStudent: null, admin: false, started: false,
    boxes: null, me: null, canConnect: false, err: "", box: "", folder: "inbox", q: "", threads: [], next: null, loading: false, listErr: "",
    open: null, openId: "", openErr: "", el: null, comp: null, timer: null, unread: 0, mine: false, alerts: false, news: [], newsOf: {} };
  const FOLDERS = [["inbox", "Inbox", "inbox"], ["starred", "Starred", "star"], ["sent", "Sent", "send"], ["drafts", "Drafts", "draft"], ["all", "All mail", "mail"], ["trash", "Trash", "trash"]];
  const P = {
    inbox: '<path d="M3 13h5l1.5 3h5L16 13h5"/><path d="M5.5 5h13L21 13v6a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1v-6z"/>',
    star: '<path d="m12 3.5 2.6 5.3 5.9.9-4.3 4.1 1 5.8L12 16.9l-5.2 2.7 1-5.8-4.3-4.1 5.9-.9z"/>',
    send: '<path d="M21 3 10 14"/><path d="M21 3l-7 18-4-7-7-4z"/>',
    draft: '<path d="M4 20h4L19 9l-4-4L4 16z"/><path d="m13.5 6.5 4 4"/>',
    mail: '<rect x="3" y="5" width="18" height="14" rx="2"/><path d="m3 7 9 6 9-6"/>',
    trash: '<path d="M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3"/>',
    archive: '<rect x="3" y="4" width="18" height="4" rx="1"/><path d="M5 8v11a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1V8M10 12h4"/>',
    reply: '<path d="M10 8 5 12l5 4"/><path d="M5 12h9a5 5 0 0 1 5 5v1"/>',
    replyall: '<path d="M11 8 6 12l5 4"/><path d="M7 8l-4 4 4 4"/><path d="M6 12h8a5 5 0 0 1 5 5v1"/>',
    fwd: '<path d="m14 8 5 4-5 4"/><path d="M19 12h-9a5 5 0 0 0-5 5v1"/>',
    unread: '<rect x="3" y="5" width="18" height="14" rx="2"/><path d="m3 7 9 6 9-6"/><circle cx="19" cy="5" r="3" fill="currentColor"/>',
    back: '<path d="M15 5l-7 7 7 7"/>', x: '<path d="M6 6l12 12M18 6 6 18"/>', clip: '<path d="M20 11.5 12 19.5a5 5 0 0 1-7-7l8.5-8.5a3.5 3.5 0 0 1 5 5L10 17.5a2 2 0 0 1-3-3L15 7"/>',
    refresh: '<path d="M20 11a8 8 0 1 0-2.3 5.7"/><path d="M20 4v7h-7"/>', search: '<circle cx="11" cy="11" r="7"/><path d="m20 20-4-4"/>', pen: '<path d="M12 20h9"/><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4z"/>',
    user: '<circle cx="12" cy="8" r="4"/><path d="M4 21c0-4.4 3.6-8 8-8s8 3.6 8 8"/>', restore: '<path d="M4 12a8 8 0 1 0 2.3-5.7"/><path d="M4 4v5h5"/>',
    bold: '<path d="M7 5h6a3.5 3.5 0 0 1 0 7H7zM7 12h7a3.5 3.5 0 0 1 0 7H7z"/>', italic: '<path d="M10 5h8M6 19h8M14 5l-4 14"/>', underline: '<path d="M7 4v7a5 5 0 0 0 10 0V4M5 20h14"/>',
    list: '<path d="M9 6h11M9 12h11M9 18h11"/><circle cx="4.5" cy="6" r="1"/><circle cx="4.5" cy="12" r="1"/><circle cx="4.5" cy="18" r="1"/>', link: '<path d="M10 14a4 4 0 0 0 5.66 0l3-3a4 4 0 0 0-5.66-5.66l-1 1"/><path d="M14 10a4 4 0 0 0-5.66 0l-3 3a4 4 0 0 0 5.66 5.66l1-1"/>',
  };
  const ic = (n, cls) => `<svg class="${cls || "ibx-ic"}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${P[n] || ""}</svg>`;
  const esc = s => String(s == null ? "" : s).replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  // Gmail snippets arrive HTML-encoded ("Weiland&#39;s"): decode as text (a textarea never runs markup), then esc() again.
  const unent = s => { const t = document.createElement("textarea"); t.innerHTML = String(s == null ? "" : s); return t.value; };
  const $ = id => document.getElementById(id);
  const clean = html => window.DOMPurify ? DOMPurify.sanitize(html, { FORBID_TAGS: ["style", "form", "input", "button", "iframe", "object", "embed"], FORBID_ATTR: ["onerror", "onload", "onclick"] }) : esc(html);
  const linkify = t => esc(t).replace(/\bhttps?:\/\/[^\s<]+[^\s<.,;:!?)\]'"]/g, u => `<a href="${u}" target="_blank" rel="noopener noreferrer">${u}</a>`).replace(/\n/g, "<br>");
  const short = iso => { const d = new Date(iso), now = new Date(); if (d.toDateString() === now.toDateString()) return d.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
    return d.getFullYear() === now.getFullYear() ? d.toLocaleDateString([], { month: "short", day: "numeric" }) : d.toLocaleDateString([], { month: "numeric", day: "numeric", year: "2-digit" }); };
  const long = iso => new Date(iso).toLocaleString([], { weekday: "short", month: "short", day: "numeric", year: "numeric", hour: "numeric", minute: "2-digit" });
  const who = p => p ? (p.name && p.name !== p.email.split("@")[0] ? p.name : p.email) : "";
  const kb = n => n > 1048576 ? (n / 1048576).toFixed(1) + " MB" : Math.max(1, Math.round(n / 1024)) + " KB";
  const curBox = () => (I.boxes || []).find(b => b.key === I.box) || null;
  function note(msg) { if (!I.el) return; let t = I.el.querySelector(".ibx-toast"); if (!t) { t = document.createElement("div"); t.className = "ibx-toast"; t.setAttribute("role", "status"); I.el.querySelector(".ibx").appendChild(t); } t.textContent = msg; clearTimeout(t._t); t._t = setTimeout(() => t.remove(), 4000); }

  // The tracker's own dialogs when given (askConfirm), else the browser's.
  async function ask(title, text, ok, danger, cancel) {
    if (I.askFn) return !!(await I.askFn({ title, text, ok, cancel: cancel || "Cancel", danger: !!danger }));
    return confirm(title + (text ? "\n\n" + text : ""));
  }

  // ---------------------------------------------------------------- start
  async function init(o) {
    Object.assign(I, { call: o.call, onUnread: o.onUnread || null, connect: o.connect || null, openStudent: o.openStudent || null, admin: !!o.isAdmin, askFn: o.ask || null, promptFn: o.prompt || null });
    if (I.started) return; I.started = true;
    await loadBoxes(); if (I.el) mount(I.el);
    I.timer = setInterval(() => { if (document.visibilityState === "visible") { loadBoxes(); if (I.el && I.folder === "inbox" && !I.loading) loadList(false, true); } }, 120000);
  }
  async function loadBoxes() {
    try {
      const r = await I.call("boxes", null, "GET");
      I.boxes = r.boxes || []; I.me = r.me; I.canConnect = !!r.can_connect_mine; I.err = "";
      if (!I.box || !curBox()) { const first = (I.mine && I.boxes.find(b => b.key === "mine" && b.can_read)) || I.boxes.find(b => b.can_read) || I.boxes[0]; I.box = first ? first.key : ""; }
    } catch (e) { I.err = e.message; I.boxes = I.boxes || []; }
    I.unread = I.boxes.reduce((t, b) => t + (+b.unread || 0), 0);
    if (I.alerts) loadNews();
    if (I.onUnread) try { I.onUnread(I.unread); } catch (e) {}
    if (I.el) renderNav();
  }
  // Unread email of the last 3 days in each mailbox this person can read. Asked again only when a mailbox's unread count changes.
  async function loadNews() {
    for (const b of I.boxes || []) {
      const k = b.key; if (!b.can_read || b.error) { I.news = I.news.filter(x => x.box !== k); continue; }
      if (!(+b.unread)) { if (I.newsOf[k]) { I.newsOf[k] = 0; I.news = I.news.filter(x => x.box !== k); } continue; }
      if (I.newsOf[k] === b.unread) continue;
      try { const r = await I.call("list", { box: k, folder: "inbox", q: "is:unread newer_than:3d" }); I.newsOf[k] = b.unread;
        I.news = I.news.filter(x => x.box !== k).concat((r.threads || []).filter(t => t.unread).map(t => ({ box: k, label: b.label, id: t.id, who: t.who, subject: t.subject, date: t.date }))); } catch (e) {}
    }
    if (I.onUnread) try { I.onUnread(I.unread); } catch (e) {}
  }
  async function open(box, id) {
    if (!(I.boxes || []).some(b => b.key === box)) return;
    const change = I.box !== box || I.folder !== "inbox" || I.q; I.box = box; I.folder = "inbox"; I.q = "";
    if (change) { I.threads = []; I.next = null; } I.openId = id; I.open = null; I.comp = null;
    if (!I.el) return; render(); const r = openThread(id); if (change || !I.threads.length) loadList(); await r;
  }
  function mount(el) {
    I.el = el; if (!I.started) { el.innerHTML = `<div class="ibx"><div class="ibx-empty"><p>Loading…</p></div></div>`; return; }   // opened before init: init draws it
    render();
    if (!I.boxes) loadBoxes().then(() => { render(); if (curBox() && curBox().can_read) loadList(); });
    else if (curBox() && curBox().can_read && !I.threads.length) loadList();
  }
  function unmount() { I.el = null; }

  // ---------------------------------------------------------------- layout
  function render() {
    const el = I.el; if (!el) return;
    el.innerHTML = `<div class="ibx${I.openId || I.comp ? " has-open" : ""}" id="ibx">
      <nav class="ibx-nav" id="ibx-nav"></nav>
      <section class="ibx-list" id="ibx-list"></section>
      <section class="ibx-read" id="ibx-read"></section></div>`;
    renderNav(); renderList(); renderRead();
    el.querySelector(".ibx").addEventListener("click", onClick);
  }
  function renderNav() {
    const n = $("ibx-nav"); if (!n) return;
    const b = curBox();
    const boxSel = (I.boxes || []).length > 1 ? `<label class="ibx-lbl" for="ibx-box">Mailbox</label><select id="ibx-box">${I.boxes.map(x => `<option value="${x.key}"${x.key === I.box ? " selected" : ""}>${esc(x.label)}${x.unread ? ` (${x.unread})` : ""}</option>`).join("")}</select>`
      : b ? `<p class="ibx-acct"><b>${esc(b.label)}</b></p>` : "";
    n.innerHTML = `<button type="button" class="ibx-compose" data-a="compose"${b && b.can_send ? "" : " disabled"}>${ic("pen")}Compose</button>
      ${boxSel}${b && b.account ? `<p class="ibx-addr">${esc(b.account)}</p>` : ""}
      <ul class="ibx-folders">${FOLDERS.map(([k, l, i]) => `<li><button type="button" data-folder="${k}" aria-current="${I.folder === k}">${ic(i)}<span>${l}</span>${k === "inbox" && b && b.unread ? `<b>${b.unread}</b>` : ""}</button></li>`).join("")}</ul>
      ${I.canConnect && I.connect ? `<div class="ibx-hint"><p>Add your own work email (${esc(I.me ? I.me.email : "")}) to read it here too.</p><button type="button" class="ibx-btn" data-a="connect-mine">Connect my email</button></div>` : ""}`;
    const sel = $("ibx-box"); if (sel) sel.onchange = () => { I.box = sel.value; I.folder = "inbox"; I.openId = ""; I.open = null; I.comp = null; I.q = ""; render(); loadList(); };
  }
  // A banner when the mailbox can't do everything yet, with the fix.
  function boxProblem(b) {
    if (!b) return I.err ? `<div class="ibx-empty"><h3>Inbox isn't available</h3><p>${esc(I.err)}</p></div>`
      : `<div class="ibx-empty">${ic("inbox", "ibx-big")}<h3>No mailbox yet</h3><p>${I.canConnect ? "Connect your work email to read it here." : "Ask an admin for School inbox access in Staff &amp; permissions."}</p>${I.canConnect && I.connect ? `<button type="button" class="ibx-btn primary" data-a="connect-mine">Connect my email</button>` : ""}</div>`;
    if (b.error) return `<div class="ibx-empty"><h3>${esc(b.label)} isn't available</h3><p>${esc(b.error)}</p>${fixBtn(b)}</div>`;
    if (!b.can_read) return `<div class="ibx-empty"><h3>Reading isn't allowed yet</h3><p>${b.key === "mine" ? "Your work email was connected for sending only." : "The school mailbox was connected for sending only."} Connect it again and tick every box Google shows.</p>${fixBtn(b)}</div>`;
    return "";
  }
  function fixBtn(b) {
    if (!I.connect) return "";
    if (b.key === "mine") return `<button type="button" class="ibx-btn primary" data-a="connect-mine">Connect my email again</button>`;
    return I.admin ? `<button type="button" class="ibx-btn primary" data-a="connect-school">Connect the school mailbox again</button>` : `<p class="ibx-sub">An admin can fix this on the Google Cloud page.</p>`;
  }
  const modifyNote = b => b && b.can_read && !b.can_modify ? `<div class="ibx-warn">Marking read, archiving, stars and drafts need one more Google permission. ${b.key === "mine" || I.admin ? `<button type="button" class="ibx-lnk" data-a="${b.key === "mine" ? "connect-mine" : "connect-school"}">Connect again</button>` : "Ask an admin to connect the school mailbox again."}</div>` : "";

  // ---------------------------------------------------------------- list
  async function loadList(more, quiet) {
    const b = curBox(); if (!b || !b.can_read) return renderList();
    if (!quiet) { I.loading = true; if (!more) { I.threads = []; I.next = null; } renderList(); }
    try {
      const r = await I.call("list", { box: I.box, folder: I.folder, q: I.q, page: more ? I.next : null });
      I.threads = more ? I.threads.concat(r.threads || []) : (r.threads || []); I.next = r.next; I.listErr = "";
    } catch (e) { I.listErr = e.message; }
    I.loading = false; renderList();
  }
  function renderList() {
    const L = $("ibx-list"); if (!L) return;
    const b = curBox(), prob = boxProblem(b);
    if (prob) { L.innerHTML = prob; return; }
    const fname = (FOLDERS.find(f => f[0] === I.folder) || FOLDERS[0])[1];
    L.innerHTML = `<div class="ibx-lh"><h2>${esc(fname)}</h2><button type="button" class="ibx-ib" data-a="refresh" aria-label="Refresh">${ic("refresh")}</button></div>
      <form class="ibx-search" id="ibx-sf">${ic("search", "ibx-ic sm")}<input id="ibx-q" type="search" placeholder="Search mail" value="${esc(I.q)}" aria-label="Search mail"></form>
      ${modifyNote(b)}${I.listErr ? `<p class="ibx-err">${esc(I.listErr)}</p>` : ""}
      <ul class="ibx-threads">${I.threads.map(t => `<li><button type="button" class="ibx-t${t.unread ? " new" : ""}${(t.draft ? t.draft_id : t.id) === I.openId ? " on" : ""}" ${t.draft ? `data-draft="${esc(t.draft_id)}"` : `data-thread="${esc(t.id)}"`}>
          <span class="ibx-tw"><b>${t.draft ? `<em class="ibx-dr">Draft</em> ` : ""}${esc(t.who || "")}</b>${t.count > 1 ? `<small>${t.count}</small>` : ""}<time>${esc(short(t.date))}</time></span>
          <span class="ibx-ts">${t.starred ? `<i class="ibx-star" aria-label="Starred">★</i>` : ""}${t.files ? ic("clip", "ibx-ic sm") : ""}${esc(t.subject)}</span>
          <span class="ibx-tp">${esc(unent(t.snippet))}</span></button></li>`).join("")}</ul>
      ${I.loading ? `<p class="ibx-none">Loading…</p>` : !I.threads.length && !I.listErr ? `<p class="ibx-none">${I.q ? "Nothing matches that search." : I.folder === "inbox" ? "No email in the inbox." : "Nothing here."}</p>` : ""}
      ${I.next && !I.loading ? `<div class="ibx-more"><button type="button" class="ibx-lnk" data-a="more">Load more</button></div>` : ""}`;
    $("ibx-sf").onsubmit = e => { e.preventDefault(); I.q = $("ibx-q").value.trim(); loadList(); };
  }

  // ---------------------------------------------------------------- reading
  async function openThread(id) {
    I.openId = id; I.open = null; I.openErr = ""; I.comp = null;
    I.el.querySelector(".ibx").classList.add("has-open"); renderRead(); renderList();
    try {
      const r = await I.call("thread", { box: I.box, id });
      if (I.openId !== id) return;
      I.open = r;
      const t = I.threads.find(x => x.id === id); if (t && t.unread) { t.unread = false; I.news = I.news.filter(x => x.id !== id); const b = curBox(); if (b && b.unread && I.folder === "inbox" && b.can_modify) { b.unread--; I.unread = Math.max(0, I.unread - 1); if (I.onUnread) I.onUnread(I.unread); renderNav(); } }
    } catch (e) { I.openErr = e.message; }
    renderRead(); renderList();
  }
  function renderRead() {
    const R = $("ibx-read"); if (!R) return;
    if (I.comp) return renderCompose();
    if (!I.openId) { R.innerHTML = `<div class="ibx-empty">${ic("mail", "ibx-big")}<p>Choose an email to read it.</p></div>`; return; }
    if (I.openErr) { R.innerHTML = `<div class="ibx-rh"><button type="button" class="ibx-ib ibx-back" data-a="close" aria-label="Back">${ic("back")}</button></div><div class="ibx-empty"><p>${esc(I.openErr)}</p></div>`; return; }
    if (!I.open) { R.innerHTML = `<div class="ibx-empty"><p>Loading…</p></div>`; return; }
    const o = I.open, b = curBox() || {}, ms = o.messages || [];
    const studs = Object.entries(o.students || {});
    const act = (a, i, label, on) => on === false ? "" : `<button type="button" class="ibx-ib" data-a="${a}" title="${label}" aria-label="${label}">${ic(i)}</button>`;
    R.innerHTML = `<div class="ibx-rh"><button type="button" class="ibx-ib ibx-back" data-a="close" aria-label="Back">${ic("back")}</button>
        <div class="ibx-rt"><h2>${esc(o.subject)}</h2>${studs.length ? `<p class="ibx-studs">${studs.map(([em, s]) => `<button type="button" class="ibx-chip" data-student="${esc(s.id)}" title="${esc(em)}">${ic("user", "ibx-ic sm")}${esc(s.name)}</button>`).join("")}</p>` : ""}</div>
        <div class="ibx-ra">${b.can_modify && b.can_send ? (o.trash ? act("untrash", "restore", "Restore from trash") : (o.inbox ? act("archive", "archive", "Archive") : act("toinbox", "inbox", "Move to inbox")) + act("trash", "trash", "Move to trash")) : ""}
          ${b.can_modify && b.can_send ? act(o.starred ? "unstar" : "star", "star", o.starred ? "Remove star" : "Star") : ""}${b.can_modify ? act("unread", "unread", "Mark unread") : ""}</div></div>
      <div class="ibx-msgs">${ms.map((m, i) => msgHtml(m, i, i === ms.length - 1 || m.unread)).join("")}</div>
      ${b.can_send ? `<div class="ibx-replybar"><button type="button" class="ibx-btn" data-a="reply" data-i="${ms.length - 1}">${ic("reply")}Reply</button>${replyAllPossible(ms[ms.length - 1]) ? `<button type="button" class="ibx-btn" data-a="replyall" data-i="${ms.length - 1}">${ic("replyall")}Reply all</button>` : ""}<button type="button" class="ibx-btn" data-a="forward" data-i="${ms.length - 1}">${ic("fwd")}Forward</button></div>` : `<p class="ibx-sub ibx-ro">You can read this mailbox but not send from it.</p>`}`;
    R.querySelectorAll("iframe.ibx-frame").forEach(fillFrame);
  }
  const replyAllPossible = m => m && [...(m.to || []), ...(m.cc || [])].filter(p => p.email !== (I.open && I.open.account)).length + (m.mine ? 0 : 1) > 1;
  function msgHtml(m, i, expanded) {
    const rcpt = [...(m.to || []).map(who), ...(m.cc || []).map(p => who(p) + " (cc)"), ...(m.bcc || []).map(p => who(p) + " (bcc)")].join(", ");
    if (!expanded) return `<button type="button" class="ibx-m closed" data-expand="${i}"><b>${esc(m.mine ? "Me" : who(m.from))}</b><span>${esc((m.text || m.html || "").replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").slice(0, 120))}</span><time>${esc(short(m.date))}</time></button>`;
    return `<article class="ibx-m" id="ibx-m-${i}">
      <header><span class="ibx-av" style="--h:${hue(m.from.email)}">${esc(initials(m.mine ? (I.me && I.me.name) || "Me" : who(m.from)))}</span>
        <div class="ibx-mh"><b>${esc(m.mine ? "Me" : who(m.from))}</b> <small>&lt;${esc(m.from.email)}&gt;</small>${m.portal ? ` <em class="ibx-via">via Student Portal</em>` : ""}
          <small class="ibx-to">to ${esc(rcpt || "(no recipients)")}</small></div>
        <time title="${esc(long(m.date))}">${esc(long(m.date))}</time></header>
      ${m.html ? `<iframe class="ibx-frame" sandbox="allow-same-origin allow-popups allow-popups-to-escape-sandbox" data-i="${i}" title="Email from ${esc(who(m.from))}"></iframe>` : `<div class="ibx-text">${linkify(m.text || "")}</div>`}
      ${m.atts && m.atts.length ? `<div class="ibx-atts">${m.atts.map(a => `<button type="button" class="ibx-att" data-att="${esc(a.id)}" data-msg="${esc(m.id)}" data-name="${esc(a.name)}" data-type="${esc(a.type)}">${ic("clip", "ibx-ic sm")}<span>${esc(a.name)}</span><small>${kb(a.size)}</small></button>`).join("")}</div>` : ""}
    </article>`;
  }
  const hue = s => { let h = 0; for (const c of String(s)) h = (h * 31 + c.charCodeAt(0)) % 360; return h; };
  const initials = s => String(s || "?").split(/[\s@.]+/).filter(Boolean).slice(0, 2).map(x => x[0].toUpperCase()).join("");
  // The email's own HTML, in a frame that can't run scripts; links open in a new tab.
  function fillFrame(f) {
    const m = I.open.messages[+f.dataset.i];
    const csp = `<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src https: http: data: cid:; style-src 'unsafe-inline' https:; font-src https: data:">`;
    f.srcdoc = `<!doctype html><html><head><meta charset="utf-8">${csp}<base target="_blank"><style>body{margin:0;padding:1px 0;font:14px/1.5 Arial,sans-serif;color:#1e252d;overflow-wrap:anywhere}img{max-width:100%;height:auto}blockquote{margin:0 0 0 .6em;padding-left:.8em;border-left:2px solid #ccc;color:#555}table{max-width:100%}</style></head><body>${m.html}</body></html>`;
    f.onload = () => { try { const d = f.contentDocument; const fit = () => { f.style.height = Math.min(Math.max(d.body.scrollHeight + 4, 40), 6000) + "px"; }; fit(); setTimeout(fit, 400); d.querySelectorAll("img").forEach(im => im.addEventListener("load", fit)); } catch (e) { f.style.height = "480px"; } };
  }
  async function download(btn) {
    btn.disabled = true;
    try {
      const r = await I.call("attachment", { box: I.box, message_id: btn.dataset.msg, attachment_id: btn.dataset.att });
      const bin = atob(r.data), u = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i);
      const url = URL.createObjectURL(new Blob([u], { type: btn.dataset.type || "application/octet-stream" }));
      const a = document.createElement("a"); a.href = url; a.download = btn.dataset.name || "attachment"; document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(url), 60000);
    } catch (e) { note(e.message); }
    btn.disabled = false;
  }
  async function modify(action) {
    const id = I.openId;
    try {
      await I.call("modify", { box: I.box, ids: [id], action });
      const done = { archive: "Archived.", toinbox: "Moved to the inbox.", inbox: "Moved to the inbox.", trash: "Moved to trash.", untrash: "Restored.", unread: "Marked unread.", star: "Starred.", unstar: "Star removed." }[action] || "Done.";
      note(done);
      if (["archive", "trash", "untrash", "unread"].includes(action) || (action === "inbox" && I.folder !== "inbox")) { I.openId = ""; I.open = null; I.el.querySelector(".ibx").classList.remove("has-open"); renderRead(); loadList(); }
      else { if (action === "star" || action === "unstar") I.open.starred = action === "star"; if (action === "inbox") I.open.inbox = true; const t = I.threads.find(x => x.id === id); if (t && (action === "star" || action === "unstar")) t.starred = action === "star"; renderRead(); renderList(); }
      loadBoxes();
    } catch (e) { note(e.message); }
  }

  // ---------------------------------------------------------------- compose
  const quoteHead = m => `On ${esc(long(m.date))}, ${esc(who(m.from))} &lt;${esc(m.from.email)}&gt; wrote:`;
  const bodyOf = m => m.html ? clean(m.html.match(/<body[^>]*>([\s\S]*)<\/body>/i) ? m.html.match(/<body[^>]*>([\s\S]*)<\/body>/i)[1] : m.html) : linkify(m.text || "");
  const fmt = list => list.map(p => p.name && p.name !== p.email.split("@")[0] ? `${p.name.replace(/[",]/g, "")} <${p.email}>` : p.email).join(", ");
  function startCompose(kind, i) {
    const o = I.open, m = o && o.messages[i], me = o ? o.account : (curBox() || {}).account;
    const c = { kind, to: "", cc: "", bcc: "", subject: "", html: "<p><br></p>", thread_id: null, reply_to: null, draft_id: null, files: [], keep: null, keepAtts: [], showCc: false, busy: false, dirty: false };
    if (m && (kind === "reply" || kind === "replyall")) {
      const toList = m.mine ? m.to : [m.from];
      c.to = fmt(toList);
      if (kind === "replyall") { const others = [...(m.mine ? [] : m.to), ...m.cc].filter(p => p.email !== me && !toList.some(t => t.email === p.email)); c.cc = fmt(others); c.showCc = !!others.length; }
      c.subject = /^re:/i.test(o.subject) ? o.subject : "Re: " + o.subject; c.thread_id = o.id; c.reply_to = m.id;
      c.html = `<p><br></p><div class="gmail_quote"><p>${quoteHead(m)}</p><blockquote>${bodyOf(m)}</blockquote></div>`;
    } else if (m && kind === "forward") {
      c.subject = /^fwd?:/i.test(o.subject) ? o.subject : "Fwd: " + o.subject;
      c.html = `<p><br></p><div class="gmail_quote"><p>---------- Forwarded message ---------<br>From: ${esc(who(m.from))} &lt;${esc(m.from.email)}&gt;<br>Date: ${esc(long(m.date))}<br>Subject: ${esc(m.subject)}<br>To: ${esc(fmt(m.to))}</p>${bodyOf(m)}</div>`;
      if (m.atts && m.atts.length) { c.keep = { message_id: m.id, ids: m.atts.map(a => a.id) }; c.keepAtts = m.atts.slice(); }
    }
    I.comp = c; I.el.querySelector(".ibx").classList.add("has-open"); renderCompose();
  }
  async function openDraft(id) {
    I.openId = id; I.open = null; I.comp = null; I.el.querySelector(".ibx").classList.add("has-open");
    $("ibx-read").innerHTML = `<div class="ibx-empty"><p>Loading…</p></div>`; renderList();
    try {
      const d = await I.call("draft-get", { box: I.box, draft_id: id });
      I.comp = { kind: "draft", to: d.to || "", cc: d.cc || "", bcc: d.bcc || "", subject: d.subject || "", html: clean(d.html || "") || "<p><br></p>", thread_id: d.thread_id, reply_to: null, draft_id: d.draft_id,
        files: [], keep: d.atts && d.atts.length ? { message_id: d.message_id, ids: d.atts.map(a => a.id) } : null, keepAtts: d.atts || [], showCc: !!(d.cc || d.bcc), busy: false, dirty: false };
      renderCompose();
    } catch (e) { $("ibx-read").innerHTML = `<div class="ibx-empty"><p>${esc(e.message)}</p></div>`; }
  }
  function renderCompose() {
    const R = $("ibx-read"), c = I.comp, b = curBox() || {}; if (!R || !c) return;
    const title = { reply: "Reply", replyall: "Reply all", forward: "Forward", draft: "Draft", new: "New email" }[c.kind] || "New email";
    R.innerHTML = `<form class="ibx-comp" id="ibx-comp" autocomplete="off">
      <div class="ibx-rh"><button type="button" class="ibx-ib ibx-back" data-a="discard-ask" aria-label="Back">${ic("back")}</button><div class="ibx-rt"><h2>${esc(title)}</h2></div>
        <button type="button" class="ibx-ib" data-a="discard-ask" aria-label="Close">${ic("x")}</button></div>
      <div class="ibx-cf"><label>From</label><span class="ibx-from">${esc(b.key === "mine" ? (I.me && I.me.name) || "" : "CAL ACE Nursing Academy")} &lt;${esc(b.account || "")}&gt;</span></div>
      <div class="ibx-cf"><label for="ibx-to">To</label><input id="ibx-to" value="${esc(c.to)}" placeholder="name@example.com, …" required>${c.showCc ? "" : `<button type="button" class="ibx-lnk" data-a="show-cc">Cc/Bcc</button>`}</div>
      ${c.showCc ? `<div class="ibx-cf"><label for="ibx-cc">Cc</label><input id="ibx-cc" value="${esc(c.cc)}"></div><div class="ibx-cf"><label for="ibx-bcc">Bcc</label><input id="ibx-bcc" value="${esc(c.bcc)}"></div>` : ""}
      <div class="ibx-cf"><label for="ibx-subj">Subject</label><input id="ibx-subj" value="${esc(c.subject)}"></div>
      <div class="ibx-tools" role="toolbar" aria-label="Formatting">${[["bold", "Bold"], ["italic", "Italic"], ["underline", "Underline"], ["list", "Bulleted list"], ["link", "Link"]].map(([k, l]) => `<button type="button" class="ibx-ib" data-fmt="${k}" title="${l}" aria-label="${l}">${ic(k)}</button>`).join("")}</div>
      <div class="ibx-ed" id="ibx-ed" contenteditable="true" role="textbox" aria-multiline="true" aria-label="Message">${c.html}</div>
      <div class="ibx-atts" id="ibx-catts"></div>
      <div class="ibx-cbar"><button type="submit" class="ibx-btn primary" id="ibx-send"${c.busy ? " disabled" : ""}>${ic("send")}Send</button>
        <label class="ibx-ib ibx-file" title="Attach files" aria-label="Attach files">${ic("clip")}<input type="file" id="ibx-file" multiple hidden></label>
        ${b.can_modify ? `<button type="button" class="ibx-btn" data-a="save-draft">Save draft</button>` : ""}
        <span class="ibx-sp"></span><button type="button" class="ibx-ib" data-a="discard" title="Discard" aria-label="Discard">${ic("trash")}</button></div>
      <p class="ibx-sub">Don't put Social Security numbers, passwords or patient health details in email.</p></form>`;
    renderAtts();
    const f = $("ibx-comp"), ed = $("ibx-ed");
    const sync = () => { c.to = $("ibx-to").value; if ($("ibx-cc")) { c.cc = $("ibx-cc").value; c.bcc = $("ibx-bcc").value; } c.subject = $("ibx-subj").value; c.html = ed.innerHTML; c.dirty = true; };
    f.addEventListener("input", sync);
    f.querySelector(".ibx-tools").addEventListener("mousedown", e => e.preventDefault());   // keep the text selection
    f.onsubmit = e => { e.preventDefault(); sync(); sendIt(); };
    $("ibx-file").onchange = e => { addFiles(e.target.files); e.target.value = ""; };
    ed.addEventListener("paste", e => { const html = e.clipboardData && e.clipboardData.getData("text/html"); if (html) { e.preventDefault(); document.execCommand("insertHTML", false, clean(html)); } });
    ed.addEventListener("dragover", e => e.preventDefault()); ed.addEventListener("drop", e => { if (e.dataTransfer && e.dataTransfer.files.length) { e.preventDefault(); addFiles(e.dataTransfer.files); } });
    (c.to ? ed : $("ibx-to")).focus();
    if (c.to) { const r = document.createRange(); r.setStart(ed, 0); r.collapse(true); const s = getSelection(); s.removeAllRanges(); s.addRange(r); }
  }
  function renderAtts() {
    const box = $("ibx-catts"), c = I.comp; if (!box || !c) return;
    box.innerHTML = [...c.keepAtts.map((a, i) => `<span class="ibx-att">${ic("clip", "ibx-ic sm")}<span>${esc(a.name)}</span><small>${kb(a.size)}</small><button type="button" data-rmkeep="${i}" aria-label="Remove ${esc(a.name)}">×</button></span>`),
      ...c.files.map((a, i) => `<span class="ibx-att">${ic("clip", "ibx-ic sm")}<span>${esc(a.name)}</span><small>${kb(a.size)}</small><button type="button" data-rmfile="${i}" aria-label="Remove ${esc(a.name)}">×</button></span>`)].join("");
  }
  function addFiles(list) {
    const c = I.comp; let total = c.files.reduce((t, f) => t + f.size, 0) + c.keepAtts.reduce((t, f) => t + (f.size || 0), 0);
    for (const f of list) {
      if (total + f.size > 18 * 1048576) { note("Attachments can be up to 18 MB in total."); break; }
      total += f.size; const r = new FileReader(); const entry = { name: f.name, type: f.type, size: f.size, data: null };
      r.onload = () => { entry.data = String(r.result).split(",")[1]; }; r.readAsDataURL(f); c.files.push(entry);
    }
    c.dirty = true; renderAtts();
  }
  function payload() {
    const c = I.comp;
    const keepIds = c.keepAtts.map(a => a.id);
    return { box: I.box, to: c.to, cc: c.cc, bcc: c.bcc, subject: c.subject, html: clean(c.html), thread_id: c.thread_id, reply_to: c.reply_to, draft_id: c.draft_id,
      files: c.files.filter(f => f.data).map(f => ({ name: f.name, type: f.type, data: f.data })), keep: c.keep && keepIds.length ? { message_id: c.keep.message_id, ids: keepIds } : null };
  }
  async function sendIt() {
    const c = I.comp; if (c.busy) return;
    if (!c.to.trim()) return note("Add at least one recipient.");
    if (c.files.some(f => !f.data)) return note("Still reading the attachments. Try again in a moment.");
    if (!c.subject.trim() && !(await ask("Send without a subject?", "", "Send"))) return;
    c.busy = true; const btn = $("ibx-send"); if (btn) { btn.disabled = true; btn.lastChild.textContent = "Sending…"; }
    try {
      await I.call("send", payload());
      note("Sent."); const back = c.thread_id && I.open && I.open.id === c.thread_id ? c.thread_id : "";
      I.comp = null;
      if (back) openThread(back); else { I.openId = ""; I.el.querySelector(".ibx").classList.remove("has-open"); renderRead(); }
      loadList(false, true);
    } catch (e) { c.busy = false; note(e.message); if (btn) { btn.disabled = false; btn.lastChild.textContent = "Send"; } }
  }
  async function saveDraft(quiet) {
    const c = I.comp; if (!c || c.busy) return false;
    try { const r = await I.call("draft", payload()); c.draft_id = r.draft_id; c.dirty = false; if (!quiet) note("Draft saved."); if (I.folder === "drafts") loadList(false, true); return true; }
    catch (e) { note(e.message); return false; }
  }
  async function closeCompose(ask) {
    const c = I.comp;
    if (ask && c && c.dirty && (c.html.replace(/<[^>]+>/g, "").trim() || c.to.trim())) {
      const b = curBox() || {};
      if (b.can_modify) { if (await ask("Save this email as a draft?", "Choose Discard to throw it away.", "Save draft", false, "Discard")) { if (!(await saveDraft(true))) return; note("Draft saved."); } }
      else if (!(await ask("Discard this email?", "It hasn't been sent.", "Discard", true))) return;
    }
    const back = c && c.thread_id && I.open && I.open.id === c.thread_id;
    I.comp = null;
    if (back) renderRead(); else { I.openId = ""; I.el.querySelector(".ibx").classList.remove("has-open"); renderRead(); renderList(); }
  }
  async function discard() {
    const c = I.comp; if (!c) return;
    if (c.draft_id) { if (!(await ask("Delete this draft?", "It's removed from Drafts in Gmail.", "Delete draft", true))) return; try { await I.call("draft-delete", { box: I.box, draft_id: c.draft_id }); note("Draft deleted."); if (I.folder === "drafts") loadList(false, true); } catch (e) { return note(e.message); } }
    c.dirty = false; closeCompose(false);
  }

  // ---------------------------------------------------------------- clicks
  async function onClick(e) {
    const t = e.target.closest("button, label"); if (!t || !I.el.contains(t)) return;
    if (t.dataset.folder) { I.folder = t.dataset.folder; I.q = ""; I.openId = ""; I.open = null; I.comp = null; I.el.querySelector(".ibx").classList.remove("has-open"); renderNav(); renderRead(); loadList(); return; }
    if (t.dataset.thread) { if (I.comp && I.comp.dirty && !(await ask("Leave this email?", "It hasn't been sent or saved.", "Leave it", true))) return; return openThread(t.dataset.thread); }
    if (t.dataset.draft) return openDraft(t.dataset.draft);
    if (t.dataset.expand) { const i = +t.dataset.expand; const tmp = document.createElement("div"); tmp.innerHTML = msgHtml(I.open.messages[i], i, true); const art = tmp.firstElementChild; t.replaceWith(art); const fr = art.querySelector("iframe"); if (fr) fillFrame(fr); return; }
    if (t.dataset.att && t.dataset.msg) return download(t);
    if (t.dataset.student && I.openStudent) return I.openStudent(t.dataset.student);
    if (t.dataset.fmt) { const ed = $("ibx-ed"), k = t.dataset.fmt;
      if (k === "link") {
        const s = getSelection(), range = s.rangeCount && ed.contains(s.anchorNode) ? s.getRangeAt(0).cloneRange() : null;
        const u = I.promptFn ? await I.promptFn({ title: "Add a link", label: "Link address", placeholder: "https://…", rows: 1, ok: "Add link", need: "Enter the link address." }) : prompt("Link address (https://…)");
        if (!u) return; if (!/^(https?:\/\/|mailto:)/i.test(String(u).trim())) return note("Links must start with https:// or mailto:");
        ed.focus(); if (range) { const s2 = getSelection(); s2.removeAllRanges(); s2.addRange(range); }
        if (range && !range.collapsed) document.execCommand("createLink", false, String(u).trim()); else document.execCommand("insertHTML", false, `<a href="${esc(String(u).trim())}">${esc(String(u).trim())}</a>`);
      } else { ed.focus(); document.execCommand(k === "list" ? "insertUnorderedList" : k); }
      I.comp.html = ed.innerHTML; I.comp.dirty = true; return; }
    if (t.dataset.rmkeep) { I.comp.keepAtts.splice(+t.dataset.rmkeep, 1); return renderAtts(); }
    if (t.dataset.rmfile) { I.comp.files.splice(+t.dataset.rmfile, 1); return renderAtts(); }
    switch (t.dataset.a) {
      case "compose": I.openId = ""; I.open = null; return startCompose("new");
      case "reply": case "replyall": case "forward": return startCompose(t.dataset.a, +t.dataset.i);
      case "refresh": loadBoxes(); return loadList();
      case "more": return loadList(true);
      case "close": I.openId = ""; I.open = null; I.el.querySelector(".ibx").classList.remove("has-open"); renderRead(); return renderList();
      case "archive": case "trash": case "untrash": case "unread": case "star": case "unstar": return modify(t.dataset.a);
      case "toinbox": return modify("inbox");
      case "show-cc": I.comp.showCc = true; I.comp.to = $("ibx-to").value; I.comp.subject = $("ibx-subj").value; I.comp.html = $("ibx-ed").innerHTML; return renderCompose();
      case "save-draft": return saveDraft(false);
      case "discard-ask": return closeCompose(true);
      case "discard": return discard();
      case "connect-mine": if (I.connect) I.connect("mine"); return;
      case "connect-school": if (I.connect) I.connect("mail"); return;
    }
  }

  window.CalaceInbox = { init, mount, unmount, unread: () => I.unread, refresh: loadBoxes, open, news: () => I.news,
    startMine(on) { I.mine = !!on; }, alerts(on) { if (I.alerts === !!on) return; I.alerts = !!on; if (on && I.boxes) loadNews(); if (!on) { I.news = []; I.newsOf = {}; } } };
})();
