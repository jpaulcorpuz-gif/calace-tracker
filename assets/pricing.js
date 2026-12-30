/* CAL ACE Tuition & Payments.
   CNA card payments go through strmera's own billing function (the same checkout as the Student Portal):
     1. the student picks an option, then signs in with their registered email + an emailed code (student function "start");
     2. billing "account" says what is really left to pay; only those choices are offered;
     3. billing "quote" works out any card fee from the card Stripe checked; the student reviews the total;
     4. billing "intent" + Stripe confirm. The Stripe webhook records the payment, ticks the stage and emails the receipt.
   Amounts are always worked out on the server; nothing typed here is trusted. Card details go straight to Stripe. */
(function () {
  "use strict";
  const CFG = window.CALACE_CONFIG || {};
  const FN = (CFG.supabaseUrl || "") + "/functions/v1/";
  const REGISTER_CNA = "https://register.calacenursingacademy.com/cna/";
  const PORTAL = "https://portal.calacenursingacademy.com/student/";
  const PUBLIC = {   // the public CNA options, as printed on the page
    full: { label: "Pay in Full", amount: 1798 }, registration: { label: "Registration Fee", amount: 200 },
    remaining: { label: "Remaining Tuition Balance", amount: 1598 }, first_partial: { label: "Tuition Payment 1", amount: 800 }, final: { label: "Tuition Payment 2", amount: 798 } };
  const TOTALS = { cna: "$1,798", hha: "$650", rna: "$600" };

  const $ = id => document.getElementById(id);
  const ROOT = $("calace-pricing") || document.body;   // on the WordPress site everything lives (and is styled) inside this box
  const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const money2 = n => "$" + Number(n || 0).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const money = n => "$" + Number(n || 0).toLocaleString("en-US", { minimumFractionDigits: Number(n) % 1 ? 2 : 0, maximumFractionDigits: 2 });
  const cents = n => Math.round(Number(n || 0) * 100);
  function toast(msg) { const t = $("toast"); t.textContent = msg; t.classList.add("on"); clearTimeout(t._h); t._h = setTimeout(() => t.classList.remove("on"), 3500); }

  // Same storage key as the Student Portal, so a student already signed in there is signed in here too. On the public
  // website the sign-in is only kept until the tab is closed.
  const ON_SITE = ROOT !== document.body;
  const sb = window.supabase && CFG.supabaseUrl ? window.supabase.createClient(CFG.supabaseUrl, CFG.supabaseKey, { auth: { storageKey: "calace-student-auth", storage: ON_SITE ? window.sessionStorage : window.localStorage, persistSession: true, detectSessionInUrl: false } }) : null;

  async function call(fn, path, opts = {}) {
    const { data } = sb ? await sb.auth.getSession() : { data: {} };
    const r = await fetch(FN + fn + "/" + path, { ...opts, headers: { "Content-Type": "application/json", apikey: CFG.supabaseKey, ...(data && data.session ? { Authorization: "Bearer " + data.session.access_token } : {}) } });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) { const e = new Error(j.error || "Something went wrong. Please try again."); e.status = r.status; throw e; }
    return j;
  }
  const bapi = (p, o) => call("billing", p, o);

  // ------------------------------------------------------------ header, copy buttons
  if ($("navtoggle")) $("navtoggle").onclick = () => { const n = $("nav"), open = !n.classList.contains("open"); n.classList.toggle("open", open); $("navtoggle").setAttribute("aria-expanded", String(open)); };
  document.querySelectorAll("[data-copy]").forEach(b => b.onclick = async () => {
    const text = $(b.dataset.copy).innerText.replace(/\n+/g, ", ").trim();
    try { await navigator.clipboard.writeText(text); toast(b.dataset.copy === "zelle-email" ? "Zelle email copied." : "Address copied."); } catch (e) { toast(text); }
  });

  // ------------------------------------------------------------ program tabs
  let PROG = "cna", PICK = null;
  const tabs = [...document.querySelectorAll(".prog")];
  function setProg(p, focus) {
    PROG = p; PICK = null;
    tabs.forEach(t => { const on = t.dataset.prog === p; t.setAttribute("aria-selected", String(on)); t.tabIndex = on ? 0 : -1; if (on && focus) t.focus(); });
    $("panel").setAttribute("aria-labelledby", "tab-" + p);
    document.querySelectorAll("[data-for]").forEach(el => el.hidden = el.dataset.for !== p);
    $("pay-total").innerHTML = `Total Program Cost: <b>${TOTALS[p]}</b>`;
    setPick(null);
  }
  tabs.forEach((t, i) => {
    t.onclick = () => setProg(t.dataset.prog);
    t.onkeydown = e => { const d = e.key === "ArrowRight" ? 1 : e.key === "ArrowLeft" ? -1 : 0; if (!d) return; e.preventDefault(); setProg(tabs[(i + d + tabs.length) % tabs.length].dataset.prog, true); };
  });

  // ------------------------------------------------------------ public CNA options
  const opts = [...document.querySelectorAll("#opts .opt")];
  // Under each price: what it comes to by card. The rate is read from the fee line printed on the page (no fee line = nothing
  // shown), and the sum is the same as feeCents in the billing function, which works out the real charge.
  (function cardTotals() {
    const line = document.querySelector("#pay .cardfee"), m = line && line.textContent.match(/([0-9.]+)%(?: \+ \$([0-9.]+))?, never more than ([0-9.]+)%/);
    if (!m) return;
    opts.forEach(o => {
      const p = PUBLIC[o.dataset.opt], t = o.querySelector(".opt-t"); if (!p || !t) return;
      const c = cents(p.amount), fee = Math.min(Math.floor(c * Number(m[1]) / 100) + cents(m[2]), Math.floor(c * Number(m[3]) / 100));
      const s = document.createElement("small"); s.className = "opt-card";
      s.textContent = `By card: ${money2((c + fee) / 100)} (includes ${money2(fee / 100)} merchant fee)`; t.appendChild(s);
    });
  })();
  function setPick(k, focus) {
    PICK = k;
    opts.forEach((o, i) => { const on = o.dataset.opt === k; o.setAttribute("aria-checked", String(on)); o.tabIndex = (k ? on : i === 0) ? 0 : -1; if (on && focus) o.focus(); });
    if (PROG === "cna") checkout();
  }
  opts.forEach((o, i) => {
    o.onclick = () => setPick(o.dataset.opt);
    o.onkeydown = e => { const d = ["ArrowDown", "ArrowRight"].includes(e.key) ? 1 : ["ArrowUp", "ArrowLeft"].includes(e.key) ? -1 : 0; if (!d) return; e.preventDefault(); setPick(opts[(i + d + opts.length) % opts.length].dataset.opt, true); };
  });

  // ------------------------------------------------------------ checkout
  const box = () => $("checkout");
  const STEPS = ["Your email", "Code", "Payment"];
  const steps = n => `<ol class="steps">${STEPS.map((s, i) => `<li class="${i === n ? "on" : ""}">${i + 1}. ${s}</li>`).join("")}</ol>`;
  let EMAIL = "", BILL = null, CHOICE = "next";

  // Local preview only (localhost + ?demo=1): sample account data, no sign-in and no card form, so the payment step can be
  // looked at without a real student or a real card. Never active on the live site.
  const DEMO = /^(localhost|127\.0\.0\.1)$/.test(location.hostname) && new URLSearchParams(location.search).has("demo");
  const DEMO_BILL = { tuition: 1798, charges: 0, reductions: 0, paid: 200, balance: 1598,
    schedule: [{ key: "registration", label: "Registration Fee", amount: 200, paid: 200, open: 0 }, { key: "first_partial", label: "Tuition Payment 1", amount: 800, paid: 0, open: 800 }, { key: "final", label: "Tuition Payment 2", amount: 798, paid: 0, open: 798 }],
    next: { label: "Tuition Payment 1", amount: 800, due: "2027-01-10" }, student: { name: "Sample Student", code: "CNA-000000" },
    how: { card: true, publishable_key: "demo", custom: true, min_custom: 50, surcharge: { rate: 2.9, fixed: 0.3, cap: 3, cards: "credit" } }, seat: null };

  async function checkout() {
    if (!PICK) { box().innerHTML = `<p class="muted">Choose a payment option above to continue.</p>`; return; }
    if (DEMO) { BILL = DEMO_BILL; CHOICE = pickToChoice(); return payStep(); }
    if (!sb) { box().innerHTML = `<p class="err">Online payment isn't available right now. Please pay by Zelle or check below, or call (408) 256-1347.</p>`; return; }
    const { data } = await sb.auth.getSession();
    if (data.session) return account();
    emailStep();
  }

  function emailStep(msg) {
    const keep = box().contains(document.activeElement);   // only move focus if the student was already in the checkout
    box().innerHTML = `${steps(0)}<h3>Who's paying?</h3>
      <p class="muted">Enter the email you registered with. We'll email you a code so your payment goes to the right student account.</p>
      ${msg ? `<p class="note">${esc(msg)}</p>` : ""}
      <form id="ef" novalidate><div class="f"><label for="co-email">Registered email</label><input id="co-email" type="email" autocomplete="email" required value="${esc(EMAIL)}"></div>
      <p class="err" id="co-err" hidden></p>
      <div class="row"><button class="btn primary" type="submit" id="co-go">Send me a code</button></div></form>
      <p class="small muted" style="margin-top:14px">Not registered yet? <a href="${REGISTER_CNA}">Register for a CNA class first</a>. The registration page holds your seat and takes your first payment.</p>`;
    if (keep) $("co-email").focus();
    $("ef").onsubmit = async e => {
      e.preventDefault();
      const email = $("co-email").value.trim().toLowerCase(), err = $("co-err"), go = $("co-go");
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) { err.hidden = false; err.textContent = "Enter the email you registered with."; return; }
      go.disabled = true; go.textContent = "Sending…"; err.hidden = true;
      try {
        const r = await call("student", "start", { method: "POST", body: JSON.stringify({ email }) });
        if (r.mode === "supabase") { const { error } = await sb.auth.signInWithOtp({ email, options: { shouldCreateUser: false } }); if (error) throw new Error(/rate|too many/i.test(error.message) ? "Too many codes were sent. Wait a few minutes and try again." : error.message); }
        EMAIL = email; codeStep();
      } catch (x) { err.hidden = false; err.textContent = x.message; go.disabled = false; go.textContent = "Send me a code"; }
    };
  }

  function codeStep() {
    // Same message whether or not the email is registered, so nobody can check emails one by one.
    box().innerHTML = `${steps(1)}<h3>Check your email</h3>
      <p class="muted">If <b>${esc(EMAIL)}</b> is registered with us, a sign-in code is on its way. Check your inbox and spam folder. The code works for a short time only.</p>
      <form id="cf" novalidate><div class="f"><label for="co-code">Code from your email</label><input id="co-code" inputmode="numeric" autocomplete="one-time-code" maxlength="16"></div>
      <p class="err" id="co-err" hidden></p>
      <div class="row"><button class="btn primary" type="submit" id="co-go">Continue</button><button class="linkbtn" type="button" id="co-back">Use a different email</button></div></form>
      <p class="small muted" style="margin-top:14px">No code after a few minutes? You may not be registered with this email. <a href="${REGISTER_CNA}">Register for a CNA class</a>, or text us at (408) 256-1347.</p>`;
    $("co-code").focus();
    $("co-back").onclick = () => emailStep();
    $("cf").onsubmit = async e => {
      e.preventDefault();
      const token = $("co-code").value.replace(/\D/g, ""), err = $("co-err"), go = $("co-go");
      if (token.length < 6) { err.hidden = false; err.textContent = "Enter the full code from the email."; return; }
      go.disabled = true; go.textContent = "Checking…"; err.hidden = true;
      const { error } = await sb.auth.verifyOtp({ email: EMAIL, token, type: "email" });
      if (error) { err.hidden = false; err.textContent = /expired|invalid/i.test(error.message) ? "That code didn't work or has expired. Go back and send a new one." : error.message; go.disabled = false; go.textContent = "Continue"; return; }
      account();
    };
  }

  async function signOut() { await sb.auth.signOut(); BILL = null; EMAIL = ""; emailStep(); }

  async function account() {
    box().innerHTML = `${steps(2)}<p class="muted">Loading your account…</p>`;
    try { BILL = await bapi("account"); }
    catch (e) {
      if (e.status === 401 || e.status === 404) { await sb.auth.signOut(); return emailStep(e.status === 404 ? "We couldn't find a CNA student with that email. Use the email you registered with, or register for a class first." : "Please sign in again."); }
      box().innerHTML = `<p class="err">${esc(e.message)}</p><button class="btn ghost sm" type="button" id="co-retry">Try again</button>`; $("co-retry").onclick = account; return;
    }
    CHOICE = pickToChoice();
    payStep();
  }

  // The public pick as an amount of its own, when the account's next installment is a different amount (a plan that splits the
  // $200 registration in $50 + $150, or an earlier installment still open). Never more than what is open. 0 = not needed.
  // Sent to the server as a custom amount; the payment pays the earliest open installments first.
  function pickedAmount() {
    const b = BILL, h = b.how || {}, p = PUBLIC[PICK]; if (!p || PICK === "full" || PICK === "remaining" || !h.custom || !b.next) return 0;
    const keys = PICK === "registration" ? ["registration", "reg_balance"] : [PICK];
    const open = (b.schedule || []).filter(r => keys.includes(r.key)).reduce((n, r) => n + cents(r.open), 0), c = Math.min(open, cents(p.amount), cents(b.balance));
    return c >= cents(h.min_custom || 50) && c !== cents(b.next.amount) && c !== cents(b.balance) ? c / 100 : 0;
  }
  // Turn the public pick into what this student can really pay, and explain any difference.
  function pickToChoice() {
    const b = BILL; if (!b || b.balance <= 0) return null;
    if (pickedAmount()) return "pick";
    if (PICK === "full" || PICK === "remaining") return "full";
    return b.next ? "next" : "full";
  }
  function pickNote() {
    const b = BILL, p = PUBLIC[PICK]; if (!p || !b) return "";
    if (b.balance <= 0) return "";
    if (PICK === "full" || PICK === "remaining") return cents(b.balance) !== cents(p.amount) ? `You chose ${p.label} (${money(p.amount)}). Your account shows ${money2(b.balance)} left, so that's what paying the full balance comes to.` : "";
    const row = (b.schedule || []).find(r => r.key === PICK);
    const next = b.next;
    if (pickedAmount()) return PICK === "registration" ? "" : `Your account still shows ${next.label} (${money2(next.amount)}) open, so this payment goes there first.`;
    if (row && row.open <= 0) return `Your ${row.label} is already paid. ${next ? `Your next payment is ${next.label} (${money2(next.amount)}).` : ""}`;
    if (next && cents(next.amount) !== cents(p.amount) || next && row && next.label !== row.label) return `You chose ${p.label} (${money(p.amount)}). ${next.label} (${money2(next.amount)}) comes first on your account.`;
    return "";
  }

  function choices() {
    const b = BILL, h = b.how || {}, list = [], pa = pickedAmount();
    if (pa) list.push(["pick", PUBLIC[PICK].label, "What you chose above", money2(pa)]);
    if (b.next) list.push(["next", b.next.label, b.next.due ? "Due " + new Date(b.next.due + "T00:00:00").toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" }) : "Next installment", money2(b.next.amount)]);
    if (!b.next || cents(b.next.amount) !== cents(b.balance)) list.push(["full", "Full balance", "Everything left on your account", money2(b.balance)]);
    if (h.custom) list.push(["custom", "Other amount", `From ${money2(Math.min(h.min_custom || 50, b.balance))}`, ""]);
    return list;
  }
  const amountOf = () => CHOICE === "custom" ? Number(String(($("co-amt") || {}).value || "").replace(/[^0-9.]/g, "")) : CHOICE === "pick" ? pickedAmount() : CHOICE === "full" ? BILL.balance : (BILL.next ? BILL.next.amount : BILL.balance);

  function payStep() {
    const b = BILL, h = b.how || {}, total = Math.round(((b.tuition || 0) + (b.charges || 0) - (b.reductions || 0)) * 100) / 100;
    const head = `${steps(2)}<div class="who"><span>Paying for <b>${esc(b.student.name)}</b>${b.student.code ? ` · ${esc(b.student.code)}` : ""}</span><button class="linkbtn" type="button" id="co-out">Not you? Sign out</button></div>
      <div class="bal"><div><small>Total</small><b>${money2(total)}</b></div><div><small>Paid</small><b>${money2(b.paid)}</b></div><div><small>Balance</small><b>${money2(b.balance)}</b></div></div>`;
    if (b.balance <= 0) { box().innerHTML = head + `<p class="ok">You're paid in full. Thank you!</p><p class="small muted">Your receipts are in the <a href="${PORTAL}">Student Portal</a>.</p>`; wireOut(); return; }
    if (b.seat && b.seat.full) { box().innerHTML = head + `<p class="note">Your clinical group is full. Sign in to the Student Portal to choose the waitlist, another group or a later class, then pay there.</p><a class="btn primary" href="${PORTAL}">Open the Student Portal</a>`; wireOut(); return; }
    if (!h.card || !h.publishable_key) { box().innerHTML = head + `<p class="note">Card payments aren't available right now. Please pay by Zelle or check below.</p>`; wireOut(); return; }
    const note = pickNote();
    box().innerHTML = head + `${note ? `<p class="note">${esc(note)}</p>` : ""}
      <h3>How much would you like to pay?</h3>
      <div class="choices" role="radiogroup" aria-label="Amount">${choices().map(([k, l, s, a]) => `<button type="button" role="radio" class="opt" data-ch="${k}" aria-checked="${CHOICE === k}"><span class="dot" aria-hidden="true"></span><span class="opt-t"><b>${esc(l)}</b><small>${esc(s)}</small></span><span class="opt-a">${a}</span></button>`).join("")}</div>
      <div class="f" id="amt-box" ${CHOICE === "custom" ? "" : "hidden"}><label for="co-amt">Amount</label><input id="co-amt" inputmode="decimal" placeholder="$0.00"></div>
      <h3>Card details</h3>
      <div id="stripe-el"><p class="muted small">Loading secure card form…</p></div>
      ${h.surcharge ? `<p class="small muted">Paying by card adds the card processing cost (${h.surcharge.rate}%${h.surcharge.fixed ? " + " + money2(h.surcharge.fixed) : ""}, never more than ${h.surcharge.cap}%)${h.surcharge.cards === "credit" ? " on credit cards only" : ""}. You'll see the exact total before you pay.</p>` : `<p class="small muted">No card fee is added to this payment.</p>`}
      <p class="err" id="pay-err" hidden></p>
      <button class="btn primary wide" type="button" id="pay-go">Review payment</button>
      <p class="small muted center" style="margin-top:10px">Secure checkout by Stripe. CAL ACE never sees your card number.</p>`;
    wireOut();
    document.querySelectorAll("[data-ch]").forEach(x => x.onclick = () => { CHOICE = x.dataset.ch; document.querySelectorAll("[data-ch]").forEach(y => y.setAttribute("aria-checked", String(y === x))); $("amt-box").hidden = CHOICE !== "custom"; if (CHOICE === "custom") $("co-amt").focus(); });
    if (DEMO) { $("stripe-el").innerHTML = `<p class="note">Sample mode: the Stripe card form appears here on the real page.</p>`; $("pay-go").onclick = () => toast("Sample mode: no payment is made."); return; }
    mountStripe(h.publishable_key);
  }
  const wireOut = () => { const o = $("co-out"); if (o) o.onclick = signOut; };

  function loadScript(src) { return new Promise((ok, no) => { if (document.querySelector(`script[src="${src}"]`)) return ok(); const s = document.createElement("script"); s.src = src; s.onload = ok; s.onerror = () => no(new Error("The secure card form couldn't load. Check your connection and try again.")); document.head.appendChild(s); }); }

  async function mountStripe(pk) {
    try { await loadScript("https://js.stripe.com/v3/"); } catch (e) { $("stripe-el").innerHTML = `<p class="err">${esc(e.message)}</p>`; return; }
    const stripe = window.Stripe(pk);
    // paymentMethodCreation "manual": Stripe checks the card first, so the server can quote the exact fee before charging.
    const elements = stripe.elements({ mode: "payment", amount: Math.max(50, cents(amountOf() || 1)), currency: "usd", paymentMethodCreation: "manual",
      appearance: { theme: "stripe", variables: { colorPrimary: "#0F766E", colorText: "#12302D", borderRadius: "12px", fontFamily: "Mulish, system-ui, sans-serif" } },
      fonts: [{ cssSrc: "https://fonts.googleapis.com/css2?family=Mulish:wght@400;600;700&display=swap" }] });
    $("stripe-el").innerHTML = ""; elements.create("payment", { layout: "tabs" }).mount("#stripe-el");
    $("pay-go").onclick = async () => {
      const err = $("pay-err"), b = $("pay-go"), fail = m => { err.hidden = false; err.textContent = m; b.disabled = false; b.textContent = "Review payment"; };
      const amt = amountOf(); if (!(amt > 0)) return fail("Enter the amount to pay.");
      b.disabled = true; b.textContent = "Checking…"; err.hidden = true;
      elements.update({ amount: cents(amt) });
      const { error: se } = await elements.submit(); if (se) return fail(se.message);
      const { error: pme, paymentMethod } = await stripe.createPaymentMethod({ elements }); if (pme) return fail(pme.message);
      const ask = { option: CHOICE === "pick" ? "custom" : CHOICE, amount: amt, payment_method: paymentMethod.id };
      let q; try { q = await bapi("quote", { method: "POST", body: JSON.stringify(ask) }); } catch (x) { return fail(x.message); }
      if (!await review(q)) { b.disabled = false; b.textContent = "Review payment"; return; }
      b.textContent = "Processing…";
      let intent; try { intent = await bapi("intent", { method: "POST", body: JSON.stringify({ ...ask, expect_total: q.total }) }); } catch (x) { return fail(x.message); }
      const { error, paymentIntent } = await stripe.confirmPayment({ clientSecret: intent.client_secret, confirmParams: { payment_method: paymentMethod.id, return_url: location.href.split("#")[0] + "#pay" }, redirect: "if_required" });
      if (error) return fail(error.message);
      if (paymentIntent && paymentIntent.status === "succeeded") done(intent, q);
      else { box().innerHTML = `<h3>Payment processing</h3><p>Your payment is still processing with your bank. It isn't marked paid yet. We'll email your Official Receipt as soon as it clears.</p>`; }
    };
  }

  // The review step: what goes toward tuition, any card fee, and the total, exactly as the server worked it out.
  function review(q) {
    return new Promise(resolve => {
      const d = document.createElement("dialog"); d.className = "payrev"; d.setAttribute("aria-labelledby", "rv-h");
      d.innerHTML = `<h2 id="rv-h">Review payment</h2>
        <dl class="paysum"><dt>Payment amount<small>${esc(q.label)}</small></dt><dd>${money2(q.amount)}</dd><dt>${esc(q.fee_label || "Card fee")}</dt><dd>${money2(q.fee)}</dd><dt class="tot">Total</dt><dd class="tot">${money2(q.total)}</dd></dl>
        ${q.fee > 0 ? `<p class="small muted">The card fee isn't tuition: ${money2(q.amount)} goes toward your balance. It's listed separately on your Official Receipt.</p>` : `<p class="small muted">No card fee for this payment method.</p>`}
        ${q.method ? `<p class="small muted">${esc(q.method)}</p>` : ""}
        <div class="payrev-acts"><button class="btn ghost" type="button" value="no">Back</button><button class="btn primary" type="button" value="yes">Pay ${money2(q.total)}</button></div>`;
      ROOT.appendChild(d);
      d.querySelectorAll("button").forEach(x => x.onclick = () => d.close(x.value));
      d.addEventListener("close", () => { resolve(d.returnValue === "yes"); d.remove(); });
      d.showModal(); d.querySelector('[value="yes"]').focus();
    });
  }

  async function done(intent, q) {
    box().innerHTML = `<h3>Payment received. Thank you!</h3>
      <p>${money2(intent.total)} was paid${intent.fee > 0 ? ` (${money2(q.amount)} toward your balance + ${money2(intent.fee)} card fee)` : ""}.</p>
      <p class="muted">Your Official Receipt is on its way to your email, and it will also appear in the <a href="${PORTAL}">Student Portal</a> under Receipts.</p>
      <p id="new-bal" class="muted small">Updating your balance…</p>`;
    // The webhook records the payment a moment after Stripe confirms it.
    setTimeout(async () => { try { const b = await bapi("account"); const el = $("new-bal"); if (el) el.innerHTML = b.balance > 0 ? `Balance now: <b>${money2(b.balance)}</b>` : `<b>You're paid in full.</b>`; } catch (e) { const el = $("new-bal"); if (el) el.textContent = ""; } }, 5000);
  }

  // ------------------------------------------------------------ start
  const want = (new URLSearchParams(location.search).get("program") || "").toLowerCase();
  setProg(["cna", "hha", "rna"].includes(want) ? want : "cna");
  // Back from a bank or wallet that needed its own page: say what happened, so nobody pays twice.
  const back = new URLSearchParams(location.search).get("redirect_status");
  if (back) {
    box().innerHTML = back === "failed" ? `<p class="err">That payment didn't go through and you weren't charged. Choose a payment option above to try again.</p>`
      : `<h3>Payment submitted</h3><p>Please don't pay again. We'll email your Official Receipt as soon as the payment clears.</p>`;
    history.replaceState(null, "", location.pathname + "#pay"); $("pay").scrollIntoView();
  }
})();
