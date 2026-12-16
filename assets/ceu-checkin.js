/* CAL ACE CEU check-in for instructors (jpaulcorpuz-gif.github.io/ceu/checkin). PIN sign-in, camera QR scanning,
   today's roster, cash received, walk-ins. The PIN is set by an admin in the tracker (Class Configuration → CEU). */
(() => {
  const CFG = window.CALACE_CONFIG, FN = CFG.supabaseUrl + "/functions/v1/ceu/", KEY = "calace-ceu-checkin";
  const $ = id => document.getElementById(id);
  const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const num = s => Number(String(s || "0").replace(/[^0-9.]/g, "")) || 0;
  const money = n => "$" + (Math.round(n * 100) / 100).toFixed(n % 1 ? 2 : 0);
  const todayPT = () => new Date().toLocaleDateString("en-CA", { timeZone: "America/Los_Angeles" });
  const shift = (iso, n) => { const [y, m, d] = iso.split("-").map(Number); const t = new Date(Date.UTC(y, m - 1, d + n)); return t.toISOString().slice(0, 10); };
  let S = null, DATE = todayPT(), DATA = null, busy = false;
  try { S = JSON.parse(localStorage.getItem(KEY) || "null"); } catch (e) {}
  const save = () => { try { S ? localStorage.setItem(KEY, JSON.stringify(S)) : localStorage.removeItem(KEY); } catch (e) {} };
  const toast = m => { const t = $("toast"); t.textContent = m; t.classList.add("on"); clearTimeout(toast.t); toast.t = setTimeout(() => t.classList.remove("on"), 2400); };
  async function call(path, body) {
    const r = await fetch(FN + path, { method: "POST", headers: { "Content-Type": "application/json", apikey: CFG.supabaseKey, Authorization: "Bearer " + CFG.supabaseKey }, body: JSON.stringify({ ...body, token: S && S.token }) });
    let j = {}; try { j = await r.json(); } catch (e) {}
    if (!r.ok) { if (j.relogin) { S = null; save(); show(); } const e = new Error(j.error || "Something went wrong (" + r.status + ")."); e.info = j; throw e; }
    return j;
  }

  function show() {
    $("login").hidden = !!S; $("desk").hidden = !S; $("out").hidden = !S;
    if (S) { $("who").textContent = "Signed in as " + S.instructor; $("date").value = DATE; load(); }
    else { $("inst").value = (S0().instructor || ""); setTimeout(() => ($("inst").value ? $("pin") : $("inst")).focus(), 50); }
  }
  const S0 = () => { try { return JSON.parse(localStorage.getItem(KEY + "-name") || "{}"); } catch (e) { return {}; } };
  $("login").addEventListener("submit", async e => {
    e.preventDefault(); const er = $("lerr"); er.hidden = true; $("lgo").disabled = true;
    try { const r = await call("login", { pin: $("pin").value, instructor: $("inst").value.trim() }); S = { token: r.token, instructor: r.instructor }; save();
      try { localStorage.setItem(KEY + "-name", JSON.stringify({ instructor: r.instructor })); } catch (x) {} $("pin").value = ""; DATE = r.today || todayPT(); show(); }
    catch (x) { er.textContent = x.message; er.hidden = false; }
    $("lgo").disabled = false;
  });
  $("out").onclick = () => { S = null; save(); stopScan(); show(); };

  async function load() {
    $("list").innerHTML = `<div class="empty">Loading…</div>`;
    try { DATA = await call("roster", { date: DATE }); render(); } catch (e) { $("list").innerHTML = `<div class="empty">${esc(e.message)}</div>`; }
  }
  function render() {
    const st = DATA.students, inn = st.filter(s => s.attended), cash = st.filter(s => s.cash).reduce((a, s) => a + num(s.amount), 0), due = inn.filter(s => !s.cash && !s.online).reduce((a, s) => a + num(s.amount), 0);
    $("s-in").textContent = `${inn.length}/${st.length}`; $("s-cash").textContent = money(cash); $("s-due").textContent = money(due);
    $("topics").innerHTML = DATA.classes.length ? `<b>${esc(DATA.label)}:</b> ${DATA.classes.map(c => esc(c.topic)).join(" · ")}` : `<b>${esc(DATA.label)}:</b> no CEU class on this date.`;
    $("list").innerHTML = st.length ? st.map(s => `<div class="ck-row${s.attended ? " in" : ""}" data-code="${esc(s.code)}">
      <div class="nm"><b>${esc(s.name)}${s.walkin ? ` <span class="pill mute">Walk-in</span>` : ""}${s.online && !s.attended ? ` <span class="pill ok">Paid online</span>` : ""}</b><small>${esc(s.topics)} · ${esc(s.amount || "")}</small>
        ${s.attended ? `<small>✓ ${esc(s.attended)}${s.by ? " · " + esc(s.by) : ""} <button class="undo" type="button" data-undo>Undo</button></small>` : ""}</div>
      ${s.attended && s.online ? `<span class="pill ok">Paid online ${esc(s.online)}</span>` : s.attended ? `<button class="btn cashbtn" type="button" data-cash aria-pressed="${!!s.cash}">${s.cash ? "Paid " + esc(s.amount || "") : "Cash " + esc(s.amount || "")}</button>` : `<button class="btn teal" type="button" data-in>Check in</button>`}</div>`).join("")
      : `<div class="empty">Nobody is registered for this date yet.</div>`;
  }
  $("list").addEventListener("click", async e => {
    const row = e.target.closest("[data-code]"); if (!row) return; const code = row.dataset.code;
    if (e.target.closest("[data-in]")) return checkIn(code, false);
    if (e.target.closest("[data-cash]")) { const b = e.target.closest("[data-cash]"); b.disabled = true;
      try { const r = await call("cash", { code, paid: b.getAttribute("aria-pressed") !== "true" }); upd(r.student); } catch (x) { toast(x.message); } return; }
    if (e.target.closest("[data-undo]")) { const b = e.target.closest("[data-undo]"); if (b.dataset.sure !== "1") { b.dataset.sure = "1"; b.textContent = "Undo check-in?"; return; }
      try { const r = await call("undo", { code }); upd(r.student); toast("Check-in removed."); } catch (x) { toast(x.message); } }
  });
  function upd(s) { if (!DATA) return; const i = DATA.students.findIndex(x => x.code === s.code); if (i >= 0) DATA.students[i] = s; else if (s.day === DATE) DATA.students.push(s); render(); }

  async function checkIn(code, force) {
    if (busy) return; busy = true;
    try {
      const r = await call("checkin", { code, date: DATE, force });
      if (r.student.day === DATE) upd(r.student);
      result(r.already ? "warn" : "ok", r.already ? "Already checked in" : "Checked in", r.student, r.already ? `Checked in ${r.student.attended}${r.student.by ? " by " + r.student.by : ""}.` : "");
      if (navigator.vibrate) navigator.vibrate(r.already ? [60, 60, 60] : 80);
    } catch (x) {
      if (x.info && x.info.confirm) result("warn", "Different date", x.info.student, x.message, () => checkIn(code, true));
      else result("bad", "Can't check in", null, x.message);
      if (navigator.vibrate) navigator.vibrate([120, 60, 120]);
    }
    busy = false;
  }
  function result(kind, title, s, msg, confirm) {
    stopScanLoop();
    $("layer").innerHTML = `<div class="scrim" data-x></div><div class="result ${kind}" role="dialog" aria-live="assertive"><h3>${esc(title)}${s ? ": " + esc(s.name) : ""}</h3>
      ${s ? `<p>${esc(s.topics)}</p>` : ""}${msg ? `<p>${esc(msg)}</p>` : ""}
      ${s && s.online ? `<div class="money" style="color:var(--teal-deep)">Paid online ${esc(s.online)}. Nothing to collect.</div>` : s && kind === "ok" && !s.cash ? `<div class="money">Collect ${esc(s.amount || "")}</div>` : ""}
      <div class="row">${confirm ? `<button class="btn primary" type="button" data-yes>Check in anyway</button>` : ""}
        ${s && s.attended && !s.cash && !s.online ? `<button class="btn primary" type="button" data-paid>Cash received</button>` : ""}
        <button class="btn ghost" type="button" data-x>${scanning ? "Scan next" : "Close"}</button></div></div>`;
    const close = () => { $("layer").innerHTML = ""; if (scanning) scanLoop(); };
    $("layer").querySelectorAll("[data-x]").forEach(b => b.onclick = close);
    const y = $("layer").querySelector("[data-yes]"); if (y) y.onclick = () => { $("layer").innerHTML = ""; confirm(); };
    const p = $("layer").querySelector("[data-paid]"); if (p) p.onclick = async () => { p.disabled = true; try { const r = await call("cash", { code: s.code, paid: true }); upd(r.student); toast(`${s.name}: ${s.amount} received`); } catch (x) { toast(x.message); } close(); };
  }

  // ---- camera scanning (BarcodeDetector where available, jsQR otherwise)
  let stream = null, scanning = false, raf = 0, last = "", lastAt = 0, detector = null;
  const canvas = document.createElement("canvas"), ctx = canvas.getContext("2d", { willReadFrequently: true });
  $("scanbtn").onclick = async () => {
    try { stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: "environment" } }, audio: false }); }
    catch (e) { toast("Camera unavailable. Allow camera access, or type the code."); return; }
    const v = $("video"); v.srcObject = stream; await v.play().catch(() => {});
    if ("BarcodeDetector" in window) { try { detector = new BarcodeDetector({ formats: ["qr_code"] }); } catch (e) { detector = null; } }
    $("scan").hidden = false; scanning = true; scanLoop();
  };
  function stopScanLoop() { cancelAnimationFrame(raf); raf = 0; }
  function scanLoop() {
    stopScanLoop();
    const v = $("video");
    const tick = async () => {
      if (!scanning) return;
      if (v.readyState >= 2) {
        let text = "";
        try {
          if (detector) { const codes = await detector.detect(v); text = codes[0] ? codes[0].rawValue : ""; }
          else if (window.jsQR) { const w = Math.min(640, v.videoWidth), h = Math.round(v.videoHeight * w / v.videoWidth); canvas.width = w; canvas.height = h; ctx.drawImage(v, 0, 0, w, h); const q = jsQR(ctx.getImageData(0, 0, w, h).data, w, h, { inversionAttempts: "dontInvert" }); text = q ? q.data : ""; }
        } catch (e) {}
        const m = text.toUpperCase().match(/CEU-[A-Z0-9]{6}/);
        if (m && !(m[0] === last && Date.now() - lastAt < 4000)) { last = m[0]; lastAt = Date.now(); checkIn(m[0], false); return; }
        if (text && !m) $("scanmsg").textContent = "That QR code isn't a CAL ACE CEU registration.";
      }
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
  }
  function stopScan() { scanning = false; stopScanLoop(); if (stream) stream.getTracks().forEach(t => t.stop()); stream = null; $("scan").hidden = true; $("scanmsg").textContent = "Point the camera at the student's QR code."; }
  $("scanstop").onclick = () => { stopScan(); $("layer").innerHTML = ""; };

  $("codeform").addEventListener("submit", e => { e.preventDefault(); const v = $("code").value.trim().toUpperCase(); if (!v) return; checkIn(/^CEU-/.test(v) ? v : "CEU-" + v, false); $("code").value = ""; });
  $("date").onchange = () => { DATE = $("date").value || todayPT(); load(); };
  $("prev").onclick = () => { DATE = shift(DATE, -1); $("date").value = DATE; load(); };
  $("next").onclick = () => { DATE = shift(DATE, 1); $("date").value = DATE; load(); };

  // ---- walk-ins: register and check in on the spot
  $("walkbtn").onclick = () => {
    if (!DATA || !DATA.classes.length) { toast("There's no CEU class on this date."); return; }
    $("layer").innerHTML = `<div class="scrim" data-x></div><form class="card modal" id="wf"><h2 style="margin:0 0 4px;color:var(--teal-deep)">Walk-in</h2><p class="note" style="margin:0 0 14px">${esc(DATA.label)}. Registers the student and checks them in.</p>
      <div class="topic-pick">${DATA.classes.map(c => `<label class="agree" style="margin:0"><input type="checkbox" value="${c.id}" checked><span>${esc(c.topic)} <small>(${c.units} units)</small></span></label>`).join("")}</div>
      <div class="fg"><div class="f"><label for="w1">First name</label><input id="w1" required></div><div class="f"><label for="w2">Last name</label><input id="w2" required></div>
        <div class="f"><label for="w3">Phone</label><input id="w3" type="tel" inputmode="tel" required></div><div class="f"><label for="w4">Email (optional)</label><input id="w4" type="email"></div></div>
      <label class="agree" style="margin-top:12px"><input type="checkbox" id="w5"><span>Cash received</span></label>
      <div class="banner" id="werr" hidden></div>
      <div style="display:flex;gap:10px"><button class="btn primary" type="submit" style="flex:1">Add and check in</button><button class="btn ghost" type="button" data-x>Cancel</button></div></form>`;
    $("layer").querySelectorAll("[data-x]").forEach(b => b.onclick = () => $("layer").innerHTML = "");
    $("wf").addEventListener("submit", async e => {
      e.preventDefault(); const er = $("werr"); er.hidden = true;
      const ids = [...$("wf").querySelectorAll(".topic-pick input:checked")].map(i => +i.value);
      try { const r = await call("walkin", { date: DATE, class_ids: ids, first_name: $("w1").value, last_name: $("w2").value, phone: $("w3").value, email: $("w4").value, cash: $("w5").checked });
        $("layer").innerHTML = ""; upd(r.student); toast(`${r.student.name} added and checked in.`); }
      catch (x) { er.textContent = x.message; er.hidden = false; }
    });
  };
  show();
})();
