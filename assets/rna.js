/* CAL ACE RNA page (jpaulcorpuz-gif.github.io/rna). Dates come from the tracker's Class Configuration → RNA. */
(() => {
  const CFG = window.CALACE_CONFIG, FN = CFG.supabaseUrl + "/functions/v1/rna/", PROGRAM = document.body.dataset.program || "rna", HHA = PROGRAM === "hha";
  const $ = id => document.getElementById(id);
  const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const H = { apikey: CFG.supabaseKey, Authorization: "Bearer " + CFG.supabaseKey };
  let OPT = null, TOKEN = null, LIC = null;
  const toast = m => { const t = $("toast"); t.textContent = m; t.classList.add("on"); clearTimeout(toast.t); toast.t = setTimeout(() => t.classList.remove("on"), 2800); };
  const banner = m => { const b = $("banner"); b.textContent = m || ""; b.hidden = !m; if (m) b.scrollIntoView({ behavior: "smooth", block: "center" }); };
  async function call(path, body) {
    const r = await fetch(FN + path, { method: body ? "POST" : "GET", headers: body instanceof FormData ? H : { ...H, ...(body ? { "Content-Type": "application/json" } : {}) }, body: body instanceof FormData ? body : body ? JSON.stringify(body) : undefined });
    let j = {}; try { j = await r.json(); } catch (e) {}
    if (!r.ok) { const e = new Error(j.error || "Something went wrong (" + r.status + "). Please try again."); e.info = j; throw e; }
    return j;
  }

  async function load() {
    try { OPT = await call("options?program=" + PROGRAM); } catch (e) { $("dates").innerHTML = `<p class="note">Couldn't load class dates. You can still join the waitlist.</p>` + wait(); return; }
    const f = OPT.fees, $$ = (k, v) => document.querySelectorAll(`[data-fee="${k}"]`).forEach(x => x.textContent = "$" + v);
    $$("reg", f.registration); $$("total", f.total); $$("bal", f.balance);
    const next = OPT.classes[0];
    if ($("g-status")) $("g-status").textContent = next ? next.label : "Waitlist: next date to be announced";
    // One status, matching the class list: open with a date, waitlist without one, or closed.
    if ($("rh-tag")) $("rh-tag").textContent = !OPT.open ? "Registration closed" : OPT.classes.some(c => c.seats_left !== 0) ? "Registration open" : "Waitlist open: next date to be announced";
    if ($("sched")) $("sched").innerHTML = OPT.classes.length ? OPT.classes.map(c => `<div class="sc"><b>${esc(c.label)}</b>${c.notes ? `<small>${esc(c.notes)}</small>` : ""}${c.seats_left === 0 ? `<span class="seats full">Full</span>` : c.seats_left != null && c.seats_left <= 5 ? `<span class="seats">${c.seats_left} seats left</span>` : ""}</div>`).join("")
      : `<p class="note">The next class dates will be announced soon. Register below to join the waitlist.</p>`;
    $("dates").innerHTML = OPT.classes.map(c => { const full = c.seats_left === 0;
      return `<label class="choice${full ? " full" : ""}"><input type="radio" name="date" value="${c.id}"${full ? " disabled" : ""}><span>${esc(c.label)}<small>${esc(c.location || OPT.location)}${c.title && !c.label.includes(c.title) ? " · " + esc(c.title) : ""}</small></span>
        ${full ? `<span class="seats full">Full</span>` : c.seats_left != null && c.seats_left <= 5 ? `<span class="seats">${c.seats_left} left</span>` : ""}</label>`; }).join("") + wait();
    if (!OPT.open) { banner("RNA registration is closed right now. Please call (408) 256-1347."); $("go").disabled = true; }
  }
  const wait = () => `<label class="choice"><input type="radio" name="date" value="waitlist"><span>Waitlist (Class TBA)<small>We'll contact you when the next ${HHA ? "HHA" : "RNA"} date is announced.</small></span></label>`;

  // CNA certificate upload appears for "Yes" and "just passed"
  $("cna").addEventListener("change", () => { const v = (document.querySelector('input[name="cna"]:checked') || {}).value; $("lic-box").hidden = !v || v === "No"; $("cna").closest(".q").classList.remove("bad"); });
  $("lic").addEventListener("change", () => { LIC = $("lic").files[0] || null; $("lic-box").classList.remove("bad"); $("lic-name").textContent = LIC ? LIC.name : (HHA ? "Required: a photo or PDF of your license, up to 10 MB." : "PDF or photo, up to 10 MB. You can also bring it to class."); });
  // HHA: clinical requirement uploads on the thank-you screen
  document.querySelectorAll("[data-doc]").forEach(inp => inp.addEventListener("change", async () => {
    const f = inp.files[0], out = inp.closest(".doc-row").querySelector("small"); if (!f || !TOKEN) return;
    out.textContent = "Uploading " + f.name + "…";
    try { await upFile(inp.dataset.doc, f); out.textContent = "✓ Uploaded: " + f.name; inp.closest(".doc-row").classList.add("ok"); }
    catch (x) { out.textContent = x.message; }
    inp.value = "";
  }));
  $("dates").addEventListener("change", () => $("dates").closest(".q").classList.remove("bad"));

  const phone = $("phone");
  phone.addEventListener("input", () => { const n = phone.value.replace(/\D/g, "").replace(/^1(?=\d{10})/, "").slice(0, 10); phone.value = n.length > 6 ? `(${n.slice(0, 3)}) ${n.slice(3, 6)}-${n.slice(6)}` : n.length > 3 ? `(${n.slice(0, 3)}) ${n.slice(3)}` : n.length ? `(${n}` : ""; });
  const checks = { first: v => v ? "" : "Enter your first name.", last: v => v ? "" : "Enter your last name.", email: v => /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(v) ? "" : "Enter a valid email.",
    phone: v => v.replace(/\D/g, "").length === 10 ? "" : "Enter a 10-digit phone number.", address: v => v.length >= 6 ? "" : "Enter your home address with city." };
  const check = id => { const el = $(id), msg = checks[id](el.value.trim()), f = el.closest(".f"), er = f.querySelector(".err"); f.classList.toggle("bad", !!msg); er.textContent = msg; er.hidden = !msg; return !msg; };
  Object.keys(checks).forEach(id => $(id).addEventListener("blur", () => { if ($(id).value) check(id); }));

  $("form").addEventListener("submit", async e => {
    e.preventDefault(); banner("");
    const ok = Object.keys(checks).map(check).every(Boolean);
    const cna = document.querySelector('input[name="cna"]:checked'), date = document.querySelector('input[name="date"]:checked');
    $("cna").closest(".q").classList.toggle("bad", !cna); $("dates").closest(".q").classList.toggle("bad", !date);
    if (!ok || !cna || !date) { (document.querySelector(".f.bad input") || document.querySelector(".q.bad")).scrollIntoView({ behavior: "smooth", block: "center" }); return; }
    if (HHA && !LIC) { $("lic-box").classList.add("bad"); banner("Please upload a photo or PDF of your active California CNA license."); return; }
    const go = $("go"); go.disabled = true; go.textContent = "Submitting…";
    try {
      const r = await call("register", { program: PROGRAM, license_number: $("licnum") ? $("licnum").value : "", first_name: $("first").value, last_name: $("last").value, email: $("email").value, phone: $("phone").value, address: $("address").value, cna: cna.value, class_id: date.value, company: $("company").value });
      TOKEN = r.token;
      if (LIC && TOKEN) { try { await upFile("license", LIC); } catch (x) { toast("Registered, but the certificate didn't upload: " + x.message); } }
      $("form").hidden = true; $("done").hidden = false;
      $("done-note").innerHTML = `Your class: <b>${esc(r.class_label)}</b>. ${r.email_sent ? `We emailed the details to <b>${esc($("email").value.trim())}</b>.` : ""}`;
      $("pay-link").href = r.pay_link;
      $("register").scrollIntoView({ behavior: "smooth" });
    } catch (x) { banner(x.message); if (x.info && x.info.refresh) load(); }
    go.disabled = false; go.textContent = "Submit Registration";
  });

  async function upFile(kind, file, method) {
    if (file.size > 10 * 1024 * 1024) throw new Error("Files can be up to 10 MB.");
    const fd = new FormData(); fd.append("token", TOKEN); fd.append("kind", kind); fd.append("file", file); if (method) fd.append("method", method);
    return call("upload", fd);
  }
  $("proof").addEventListener("change", async () => {
    const f = $("proof").files[0]; if (!f || !TOKEN) return;
    $("proof-name").textContent = "Uploading " + f.name + "…";
    try { await upFile("receipt", f, $("method").value); $("proof-name").textContent = "Uploaded: " + f.name + ". Thank you! The office will confirm your payment."; toast("Proof of payment uploaded."); }
    catch (x) { $("proof-name").textContent = x.message; }
    $("proof").value = "";
  });
  load();
  // Back from Stripe Checkout (rna-pay function): show the result, then tidy the address bar.
  const QS = new URLSearchParams(location.search);
  if (QS.has("paid") || QS.has("payerr")) {
    if (QS.has("paid")) { banner("Payment received. Thank you! Your receipt is on its way to your email."); Object.assign($("banner").style, { background: "#e7f5ec", color: "#1d6b3a" }); }
    else banner(QS.get("payerr"));
    history.replaceState(null, "", location.pathname + "#register");
  }
})();
