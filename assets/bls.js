/* CAL ACE BLS page (jpaulcorpuz-gif.github.io/bls). Dates come from the tracker's Class Configuration → BLS. */
(() => {
  const CFG = window.CALACE_CONFIG, FN = CFG.supabaseUrl + "/functions/v1/rna/";
  const $ = id => document.getElementById(id);
  const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const H = { apikey: CFG.supabaseKey, Authorization: "Bearer " + CFG.supabaseKey };
  const MON = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
  let OPT = null, TOKEN = null;
  const toast = m => { const t = $("toast"); t.textContent = m; t.classList.add("on"); clearTimeout(toast.t); toast.t = setTimeout(() => t.classList.remove("on"), 2800); };
  const banner = m => { const b = $("banner"); b.textContent = m || ""; b.hidden = !m; if (m) b.scrollIntoView({ behavior: "smooth", block: "center" }); };
  async function call(path, body) {
    const r = await fetch(FN + path, { method: body ? "POST" : "GET", headers: body instanceof FormData ? H : { ...H, ...(body ? { "Content-Type": "application/json" } : {}) }, body: body instanceof FormData ? body : body ? JSON.stringify(body) : undefined });
    let j = {}; try { j = await r.json(); } catch (e) {}
    if (!r.ok) { const e = new Error(j.error || "Something went wrong (" + r.status + "). Please try again."); e.info = j; throw e; }
    return j;
  }
  const md = iso => { const [, m, d] = iso.split("-").map(Number); return `${MON[m - 1]} ${d}`; };
  const time = label => (label.match(/starts at (.+)$/) || [, ""])[1].replace(/(\d)(am|pm)/, "$1 $2").toUpperCase().replace(/^(\d+) /, "$1:00 ");

  async function load() {
    try { OPT = await call("options?program=bls"); } catch (e) { $("dates").innerHTML = `<p class="note">Couldn't load class dates. Please call (408) 256-1347.</p>`; return; }
    document.querySelectorAll('[data-fee="initial"]').forEach(x => x.textContent = "$" + OPT.fees.initial);
    document.querySelectorAll('[data-fee="renewal"]').forEach(x => x.textContent = "$" + OPT.fees.renewal);
    const list = OPT.classes, next = list[0];
    $("next-date").textContent = next ? md(next.day) : "Dates coming soon";
    $("next-time").textContent = next ? "Starts at " + time(next.label) : "Call (408) 256-1347 for the next class.";
    $("sched").innerHTML = list.length ? list.map(c => `<div class="bd${c.seats_left === 0 ? " full" : ""}"><small>${c.seats_left === 0 ? "Full" : "Upcoming"}</small><b>${esc(md(c.day))}</b><span>${esc(time(c.label))}</span>${c.seats_left != null && c.seats_left > 0 && c.seats_left <= 5 ? `<em>${c.seats_left} seats left</em>` : ""}</div>`).join("")
      : `<p class="note c">New BLS dates are coming soon. Call (408) 256-1347.</p>`;
    $("dates").innerHTML = list.length ? list.map(c => { const full = c.seats_left === 0;
      return `<label class="choice${full ? " full" : ""}"><input type="radio" name="date" value="${c.id}"${full ? " disabled" : ""}><span>${esc(md(c.day))}, starts at ${esc(time(c.label))}<small>${esc(c.location || "CAL ACE Nursing Academy - " + OPT.location)}</small></span>${full ? `<span class="seats full">Full</span>` : ""}</label>`; }).join("")
      : `<p class="note">No BLS dates are open right now. Please call (408) 256-1347.</p>`;
    if (!OPT.open) { banner("BLS registration is closed right now. Please call (408) 256-1347."); $("go").disabled = true; }
  }

  const phone = $("phone");
  phone.addEventListener("input", () => { const n = phone.value.replace(/\D/g, "").replace(/^1(?=\d{10})/, "").slice(0, 10); phone.value = n.length > 6 ? `(${n.slice(0, 3)}) ${n.slice(3, 6)}-${n.slice(6)}` : n.length > 3 ? `(${n.slice(0, 3)}) ${n.slice(3)}` : n.length ? `(${n}` : ""; });
  const checks = { name: v => v.split(/\s+/).length >= 2 ? "" : "Enter your first and last name.", email: v => /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(v) ? "" : "Enter a valid email.",
    phone: v => v.replace(/\D/g, "").length === 10 ? "" : "Enter a 10-digit phone number.", address: v => v.length >= 6 ? "" : "Enter your home address with city." };
  const check = id => { const el = $(id), msg = checks[id](el.value.trim()), f = el.closest(".f"), er = f.querySelector(".err"); f.classList.toggle("bad", !!msg); er.textContent = msg; er.hidden = !msg; return !msg; };
  Object.keys(checks).forEach(id => $(id).addEventListener("blur", () => { if ($(id).value) check(id); }));
  ["cert", "dates"].forEach(id => $(id).addEventListener("change", () => $(id).closest(".q").classList.remove("bad")));

  $("form").addEventListener("submit", async e => {
    e.preventDefault(); banner("");
    const ok = Object.keys(checks).map(check).every(Boolean);
    const cert = document.querySelector('input[name="cert"]:checked'), date = document.querySelector('input[name="date"]:checked');
    $("cert").closest(".q").classList.toggle("bad", !cert); $("dates").closest(".q").classList.toggle("bad", !date);
    if (!ok || !cert || !date) { (document.querySelector(".f.bad input") || document.querySelector(".q.bad")).scrollIntoView({ behavior: "smooth", block: "center" }); return; }
    const go = $("go"); go.disabled = true; go.textContent = "Submitting…";
    try {
      const r = await call("register", { program: "bls", full_name: $("name").value, email: $("email").value, phone: $("phone").value, address: $("address").value, certification: cert.value, class_id: date.value, company: $("company").value });
      TOKEN = r.token;
      $("form").hidden = true; $("done").hidden = false;
      $("done-note").innerHTML = `Your class: <b>${esc(r.class_label)}</b> · ${esc(r.certification)} certification. ${r.email_sent ? `We emailed the details to <b>${esc($("email").value.trim())}</b>.` : ""}`;
      const fee = r.fee != null ? r.fee : cert.value === "Renewal" ? OPT.fees.renewal : OPT.fees.initial;   // the course they picked: Renewal $80, Initial $90
      $("done-fee").textContent = "$" + fee + " (" + (r.certification || cert.value).toLowerCase() + ")";
      $("renew-box").hidden = r.certification !== "Renewal";
      $("register").scrollIntoView({ behavior: "smooth" });
    } catch (x) { banner(x.message); if (x.info && x.info.refresh) load(); }
    go.disabled = false; go.textContent = "Sign Up for BLS";
  });

  document.querySelectorAll("[data-doc]").forEach(inp => inp.addEventListener("change", async () => {
    const f = inp.files[0], out = inp.closest(".doc-row").querySelector("small"); if (!f || !TOKEN) return;
    if (f.size > 10 * 1024 * 1024) { out.textContent = "Files can be up to 10 MB."; return; }
    out.textContent = "Uploading " + f.name + "…";
    try { const fd = new FormData(); fd.append("token", TOKEN); fd.append("kind", inp.dataset.doc); fd.append("file", f); await call("upload", fd); out.textContent = "✓ Uploaded: " + f.name; inp.closest(".doc-row").classList.add("ok"); }
    catch (x) { out.textContent = x.message; }
    inp.value = "";
  }));
  load();
})();
