/* CAL ACE CEU registration page (jpaulcorpuz-gif.github.io/ceu). Classes come from the tracker's Class Configuration → CEU. */
(() => {
  const CFG = window.CALACE_CONFIG, FN = CFG.supabaseUrl + "/functions/v1/ceu/";
  const $ = id => document.getElementById(id);
  const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const money = n => "$" + Number(n).toFixed(2);
  const MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"], MONTH = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
  const dt = iso => { const [y, m, d] = iso.split("-").map(Number); return new Date(y, m - 1, d); };
  const wk = iso => dt(iso).toLocaleDateString("en-US", { weekday: "long" });
  const nice = iso => dt(iso).toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric" });
  let OPT = null, MONTHSEL = "", force = false;
  const PICK = (new URLSearchParams(location.search).get("date") || "").match(/^\d{4}-\d{2}-\d{2}$/) ? new URLSearchParams(location.search).get("date") : "";
  const picked = new Set();
  const call = async (path, body) => {
    const r = await fetch(FN + path, { method: body ? "POST" : "GET", headers: { apikey: CFG.supabaseKey, Authorization: "Bearer " + CFG.supabaseKey, ...(body ? { "Content-Type": "application/json" } : {}) }, body: body ? JSON.stringify(body) : undefined });
    let j = {}; try { j = await r.json(); } catch (e) {}
    if (!r.ok) { const e = new Error(j.error || "Something went wrong (" + r.status + "). Please try again."); e.info = j; e.status = r.status; throw e; }
    return j;
  };
  const toast = m => { const t = $("toast"); t.textContent = m; t.classList.add("on"); clearTimeout(toast.t); toast.t = setTimeout(() => t.classList.remove("on"), 2600); };
  const banner = (html, warn) => { const b = $("banner"); b.innerHTML = html; b.className = "banner" + (warn ? " warn" : ""); b.hidden = !html; if (html) b.scrollIntoView({ behavior: "smooth", block: "center" }); };

  async function load(keep) {
    try { OPT = await call("options"); }
    catch (e) { $("days").innerHTML = `<div class="empty">Couldn't load the class list. <a href="">Try again</a></div>`; return; }
    const ids = new Set(OPT.classes.map(c => c.id));
    [...picked].forEach(id => { if (!keep || !ids.has(id)) picked.delete(id); });
    $("f-fee").textContent = `${money(OPT.fee.per_unit)} per unit, cash at class`;
    $("ag-fee").textContent = `${money(OPT.fee.per_unit)} per unit`;
    $("n-max").textContent = OPT.fee.max_units_per_day + " units";
    if (OPT.location) $("f-where").textContent = OPT.location.replace(/,?\s*CA\s*\d{5}$/, "");
    document.querySelectorAll(".tn").forEach(x => x.textContent = OPT.text_number);
    $("top-text").textContent = OPT.text_number; $("top-text").href = "sms:+1" + OPT.text_number.replace(/\D/g, "");
    const times = [...new Set(OPT.classes.map(c => c.time))]; if (times.length === 1) $("f-when").textContent = `Classes at ${times[0]}`;
    if (!OPT.open) { $("days").innerHTML = `<div class="empty"><b>Registration is closed right now.</b><br>Please check back soon, or text ${esc(OPT.text_number)}.</div>`; $("go").disabled = true; return; }
    renderDays(); renderSum();
    if (PICK && !keep) { const el = document.querySelector(`.day[data-day="${PICK}"]`); if (el) setTimeout(() => el.scrollIntoView({ behavior: "smooth", block: "center" }), 300); }
  }

  function byDay() { const m = new Map(); OPT.classes.forEach(c => (m.get(c.day) || m.set(c.day, []).get(c.day)).push(c)); return m; }
  function renderDays() {
    const days = byDay(), months = [...new Set([...days.keys()].map(d => d.slice(0, 7)))];
    if (MONTHSEL && !months.includes(MONTHSEL)) MONTHSEL = "";
    $("months").innerHTML = months.length > 1 ? [["", "All dates"]].concat(months.map(m => [m, MONTH[+m.slice(5) - 1] + (m.slice(0, 4) !== OPT.today.slice(0, 4) ? " " + m.slice(0, 4) : "")]))
      .map(([v, l]) => `<button type="button" data-month="${v}" aria-pressed="${MONTHSEL === v}">${esc(l)}</button>`).join("") : "";
    if (!days.size) { $("days").innerHTML = `<div class="empty"><b>No CEU classes are scheduled right now.</b><br>New dates are added regularly. Please check back soon.</div>`; return; }
    $("days").innerHTML = [...days.entries()].filter(([d]) => !MONTHSEL || d.startsWith(MONTHSEL)).map(([day, list]) => {
      const units = list.filter(c => picked.has(c.id)).reduce((a, c) => a + c.units, 0);
      return `<div class="day${units ? " on" : ""}${PICK === day ? " pick" : ""}" data-day="${day}">
        <div class="day-h"><span class="cal"><i>${MON[+day.slice(5, 7) - 1]}</i><b>${+day.slice(8)}</b></span>
          <div><strong>${esc(wk(day))}, ${esc(MONTH[+day.slice(5, 7) - 1])} ${+day.slice(8)}</strong><small>${esc(list[0].time)} · ${list.length} ${list.length === 1 ? "topic" : "topics"}${units ? ` · ${units} units picked` : ""}</small></div></div>
        <div class="topics">${list.map(c => {
          const on = picked.has(c.id), full = c.seats_left === 0, over = !on && units + c.units > OPT.fee.max_units_per_day;
          return `<button type="button" class="topic" role="checkbox" aria-checked="${on}" data-id="${c.id}"${(full && !on) || over ? " disabled" : ""}>
            <span class="box">✓</span><span class="t">${esc(c.topic)}</span>
            ${full ? `<span class="seats full">Full</span>` : c.seats_left != null && c.seats_left <= 5 ? `<span class="seats">${c.seats_left} left</span>` : ""}<span class="u">${c.units} units</span></button>`; }).join("")}</div></div>`;
    }).join("");
  }
  function renderSum() {
    const days = byDay(), rows = [];
    for (const [day, list] of days) { const mine = list.filter(c => picked.has(c.id)); if (mine.length) rows.push({ day, list: mine, units: mine.reduce((a, c) => a + c.units, 0) }); }
    const units = rows.reduce((a, r) => a + r.units, 0);
    $("sum-body").innerHTML = rows.length ? `<div class="sum-list">${rows.map(r => `<div class="sum-day"><b>${esc(nice(r.day))} · ${esc(r.list[0].time)}</b>${r.list.map(c => `<small>${esc(c.topic)}</small>`).join("")}<span class="amt">${r.units} units · ${money(r.units * OPT.fee.per_unit)} cash</span></div>`).join("")}</div>
      <div class="sum-tot"><span>${rows.length} ${rows.length === 1 ? "date" : "dates"} · ${units} units</span><b>${money(units * OPT.fee.per_unit)}</b></div><p class="note" style="margin:0">Paid in cash at each class.</p>`
      : `<p class="sum-none">Pick a topic to get started.</p>`;
  }

  $("days").addEventListener("click", e => {
    const b = e.target.closest(".topic"); if (!b || b.disabled) return;
    const id = +b.dataset.id; picked.has(id) ? picked.delete(id) : picked.add(id);
    force = false; banner(""); renderDays(); renderSum();
  });
  $("months").addEventListener("click", e => { const b = e.target.closest("[data-month]"); if (!b) return; MONTHSEL = b.dataset.month; renderDays(); });

  const phone = $("phone");
  phone.addEventListener("input", () => { const n = phone.value.replace(/\D/g, "").replace(/^1(?=\d{10})/, "").slice(0, 10); phone.value = n.length > 6 ? `(${n.slice(0, 3)}) ${n.slice(3, 6)}-${n.slice(6)}` : n.length > 3 ? `(${n.slice(0, 3)}) ${n.slice(3)}` : n.length ? `(${n}` : ""; });
  const checks = {
    first: v => v ? "" : "Enter your first name.", last: v => v ? "" : "Enter your last name.",
    email: v => /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(v) ? "" : "Enter a valid email.", phone: v => v.replace(/\D/g, "").length === 10 ? "" : "Enter a 10-digit phone number.",
    city: v => v ? "" : "Enter your city.",
  };
  const check = id => { const el = $(id), msg = checks[id](el.value.trim()), f = el.closest(".f"), er = f.querySelector(".err"); f.classList.toggle("bad", !!msg); er.textContent = msg; er.hidden = !msg; return !msg; };
  Object.keys(checks).forEach(id => $(id).addEventListener("blur", () => { if ($(id).value) check(id); }));
  document.querySelectorAll(".ag").forEach(b => b.addEventListener("change", () => b.closest(".agree").classList.toggle("bad", false)));

  $("form").addEventListener("submit", async e => {
    e.preventDefault(); banner("");
    if (!picked.size) { banner("Choose at least one class topic."); return; }
    const okFields = Object.keys(checks).map(check).every(Boolean);
    const ags = [...document.querySelectorAll(".ag")]; ags.forEach(b => b.closest(".agree").classList.toggle("bad", !b.checked));
    if (!okFields || ags.some(b => !b.checked)) { (document.querySelector(".f.bad input") || document.querySelector(".agree.bad")).scrollIntoView({ behavior: "smooth", block: "center" }); return; }
    const go = $("go"); go.disabled = true; go.textContent = "Registering…";
    try {
      const r = await call("register", { first_name: $("first").value.trim(), last_name: $("last").value.trim(), email: $("email").value.trim(), phone: $("phone").value, city: $("city").value.trim(),
        class_ids: [...picked], agree: true, force, company: $("company").value });
      showDone(r);
    } catch (x) {
      if (x.info && x.info.repeat) banner(`${esc(x.message)} <br><button type="button" class="btn ghost" id="anyway">Register anyway</button>`, true);
      else banner(esc(x.message));
      if ($("anyway")) $("anyway").onclick = () => { force = true; banner(""); $("form").requestSubmit(); };
      if (x.info && x.info.refresh) load(true);
    }
    go.disabled = false; go.textContent = "Register";
  });

  function ics(r) {
    const d = r.day.replace(/-/g, ""), [, hm] = r.label.match(/(\d{1,2}:\d{2} [AP]M)/) || [, "1:00 PM"];
    let [h, m] = hm.split(/[: ]/).map(Number); if (/PM/.test(hm) && h < 12) h += 12; if (/AM/.test(hm) && h === 12) h = 0;
    const t = `${String(h).padStart(2, "0")}${String(m).padStart(2, "0")}00`, end = `${String(Math.min(h + 4, 23)).padStart(2, "0")}${String(m).padStart(2, "0")}00`;
    const body = ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//CAL ACE//CEU//EN", "BEGIN:VEVENT", `UID:${r.code}@calace`, `DTSTAMP:${new Date().toISOString().replace(/[-:]/g, "").slice(0, 15)}Z`,
      `DTSTART;TZID=America/Los_Angeles:${d}T${t}`, `DTEND;TZID=America/Los_Angeles:${d}T${end}`, `SUMMARY:CEU class at CAL ACE (${r.units} units)`,
      `DESCRIPTION:${r.topics.join(" + ").replace(/[,;]/g, " ")}. Registration ID ${r.code}. Bring ${money(r.amount)} cash and your Form 283A.`, `LOCATION:${(OPT.location || "").replace(/[,;]/g, " ")}`, "END:VEVENT", "END:VCALENDAR"].join("\r\n");
    return URL.createObjectURL(new Blob([body], { type: "text/calendar" }));
  }
  function showDone(r) {
    $("form").hidden = true; $("sum").hidden = true; $("done").hidden = false;
    $("done-note").innerHTML = r.email_sent ? `We emailed your QR code${r.regs.length > 1 ? "s" : ""} to <b>${esc($("email").value.trim())}</b>. Check your spam folder if you don't see it.`
      : `<b>Take a screenshot of this page now.</b> We couldn't email your QR code${r.regs.length > 1 ? "s" : ""} this time.`;
    $("qrs").innerHTML = r.regs.map(x => `<div class="qr"><div class="qr-h"><b>${esc(x.label)}</b><small>${x.units} units · ${money(x.amount)} cash</small></div>
      <div class="qr-b"><img src="${x.qr}" alt="Check-in QR code for ${esc(x.label)}"><code>${esc(x.code)}</code>
        <p class="t">${x.topics.map(esc).join("<br>")}</p>
        <div class="qr-acts"><a class="btn ghost" href="${x.qr}" download="CAL-ACE-${esc(x.code)}.png">Save QR</a><a class="btn ghost" href="${ics(x)}" download="CEU-${esc(x.day)}.ics">Add to calendar</a></div></div></div>`).join("");
    window.scrollTo({ top: 0, behavior: "smooth" });
  }
  $("again").onclick = () => { picked.clear(); force = false; ["first", "last", "email", "phone", "city"].forEach(id => $(id).value = ""); document.querySelectorAll(".ag").forEach(b => b.checked = false);
    $("done").hidden = true; $("form").hidden = false; $("sum").hidden = false; load(); window.scrollTo({ top: 0 }); };
  // Phones and tablets: show "Your classes" and the total just above Register instead of after it.
  const narrow = matchMedia("(max-width:920px)");
  const placeSum = () => { if (narrow.matches) $("form").insertBefore($("sum"), $("go")); else if ($("sum").parentNode === $("form")) $("form").after($("sum")); };
  placeSum(); if (narrow.addEventListener) narrow.addEventListener("change", placeSum);
  load();
})();
