/* CAL ACE payment link page (jpaulcorpuz-gif.github.io/student/pay/?t=…).
   Shows what the link is for and takes the payment with Stripe's Payment Element. Card details go straight to Stripe.
   The payment is recorded in CAL ACE's ledger only when Stripe's signed webhook confirms it. */
(function () {
  "use strict";
  const CFG = window.CALACE_CONFIG, API = CFG.supabaseUrl + "/functions/v1/billing/";
  const $ = id => document.getElementById(id), app = $("app");
  const esc = v => String(v == null ? "" : v).replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const money = n => "$" + Number(n || 0).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const day = d => d ? new Date(d + "T00:00:00").toLocaleDateString("en-US", { month: "long", day: "numeric", year: "numeric" }) : "";
  const t = new URLSearchParams(location.search).get("t") || "";
  async function call(path, body) {
    const r = await fetch(API + path, { method: body ? "POST" : "GET", headers: { "Content-Type": "application/json", apikey: CFG.supabaseKey }, body: body ? JSON.stringify(body) : undefined });
    const j = await r.json().catch(() => ({})); if (!r.ok) throw new Error(j.error || "Something went wrong. Please try again."); return j;
  }
  const card = html => { app.innerHTML = `<section class="auth"><div class="auth-card card">${html}</div></section>`; };
  const CEU_DONE = `<p class="note ok">Payment received. Thank you! Your receipt is on its way by email. You won't need to bring cash: just bring your QR code and your Form 283A.</p>`;
  async function start(back) {
    if (!t) return card(`<h1>Payment link</h1><p class="note">This link is incomplete. Open it again from the email or text CAL ACE sent you.</p>`);
    let info, cfg;
    try { [info, cfg] = await Promise.all([call("link?t=" + encodeURIComponent(t)), call("config")]); } catch (e) { return card(`<h1>Payment link</h1><p class="note">${esc(e.message)}</p>`); }
    const head = `<h1>Pay CAL ACE Nursing Academy</h1><p class="muted">${info.first_name ? "For " + esc(info.first_name) + (info.code ? " · " + esc(info.code) : "") : ""}</p>
      <div class="paylink"><span>${esc(info.description)}${info.due_date ? `<small>Due ${esc(day(info.due_date))}</small>` : ""}</span><b>${money(info.amount)}</b></div>`;
    const ceu = info.kind === "ceu";   // a CEU class: these students have no Student Portal account
    if (ceu && back) return card(head + CEU_DONE);
    if (ceu && info.status === "paid") return card(head + `<p class="note ok">This class is paid. Thank you! Bring your QR code and your Form 283A to class.</p>`);
    if (ceu && info.status !== "open") return card(head + `<p class="note">This payment link ${info.status === "expired" ? "has expired" : "was cancelled"}. Text (408) 256-1347 for a new one.</p>`);
    if (ceu && (!cfg.card || !cfg.publishable_key)) return card(head + `<p class="note">Card payments aren't available right now. Please bring cash to class.</p>`);
    if (info.status === "paid") return card(head + `<p class="note ok">This payment was received. Thank you! Your Official Receipt is in your Student Portal.</p>`);
    if (info.status !== "open") return card(head + `<p class="note">This payment link ${info.status === "expired" ? "has expired" : "was cancelled"}. Ask CAL ACE for a new one, or pay in your <a href="../">Student Portal</a>.</p>`);
    if (!cfg.card || !cfg.publishable_key) return card(head + `<p class="note">Card payments aren't available right now. Pay by Zelle or at the office, or sign in to your <a href="../">Student Portal</a>.</p>`);
    // Card fee (when the school has it on): shown up front, credit cards only; the server works out the exact amount from the card.
    const sc = info.surcharge, amt = info.amount;
    const surRaw = a => Math.floor(Math.round(a * 100) * sc.rate / 100) + Math.round((sc.fixed || 0) * 100);
    const surFee = a => Math.max(0, Math.min(surRaw(a), Math.floor(Math.round(a * 100) * (sc.cap || 3) / 100))) / 100;
    let petype = "card", quoted = null;   // quoted: the exact total for the card entered (after "Pay" checks it)
    const estFee = () => sc && petype === "card" ? surFee(amt) : 0;
    const sum = () => {
      const fee = quoted ? quoted.fee : estFee(), total = quoted ? quoted.total : amt + fee;
      if (!sc) return "";
      const rate = `${sc.rate}%${sc.fixed > 0 ? " + " + money(sc.fixed) : ""}`;
      return `<dl class="paysum"><dt>Payment amount</dt><dd>${money(amt)}</dd><dt>Merchant fee${fee > 0 ? `<small>${sc.cards === "all" ? "Card" : "Credit card"} ${esc(rate)}</small>` : ""}</dt><dd>${money(fee)}</dd><dt class="tot">Total</dt><dd class="tot">${money(total)}</dd></dl>`
        + (quoted ? (quoted.fee > 0 ? `<p class="small muted">${sc.cards === "all" ? "The merchant fee applies to card payments." : `Your ${esc(quoted.method || "card")} is a credit card, so the fee applies.`}</p>` : `<p class="small nofee">No fee for ${esc(quoted.method || "this payment method")}. Your total is ${money(total)}.</p>`)
          : petype === "card" && sc.cards === "all" ? `<p class="small muted">The merchant fee applies to all card payments, credit and debit. Cash App Pay has no fee, so your total would be ${money(amt)}.</p>`
          : petype === "card" ? `<p class="small muted">The fee is for credit cards only. Debit cards, prepaid cards and Cash App Pay have no fee, so your total would be ${money(amt)}. You'll see the exact total before you're charged.</p>`
          : `<p class="small nofee">Cash App Pay has no merchant fee.</p>`);
    };
    const total = () => quoted ? quoted.total : amt + estFee();
    const label = () => "Pay " + money(total());
    card(head + `<div id="paysum" aria-live="polite">${sum()}</div><p class="small muted">Secure checkout by Stripe. Your card details go straight to Stripe; CAL ACE never sees them.</p>
      <div id="pe" class="stripe-el"></div><p class="err" id="err" hidden></p><button class="btn primary big" type="button" id="go">${label()}</button>
      <p class="small muted">${ceu ? "Prefer cash? You can still pay at class, with no fee." : `Prefer Zelle, cash or check? Sign in to your <a href="../">Student Portal</a> for instructions.`}</p>`);
    const redraw = () => { $("paysum").innerHTML = sum(); if (!$("go").disabled) $("go").textContent = label(); };
    await new Promise((ok, no) => { const s = document.createElement("script"); s.src = "https://js.stripe.com/v3/"; s.onload = ok; s.onerror = no; document.head.appendChild(s); });
    const stripe = window.Stripe(cfg.publishable_key);
    // paymentMethodCreation "manual": Stripe checks the card first, so the server can tell credit from debit before anything is charged.
    const elements = stripe.elements({ mode: "payment", amount: Math.round(amt * 100), currency: "usd", paymentMethodCreation: "manual", appearance: { theme: "stripe", variables: { colorPrimary: "#0D9488", colorText: "#101D30", borderRadius: "10px" } } });
    const pe = elements.create("payment", { layout: "tabs" }); pe.mount("#pe");
    // Switching between Card and Cash App Pay, or changing the card, clears the checked total.
    pe.on("change", e => { const ty = (e.value && e.value.type) || "card"; if (ty !== petype || quoted) { petype = ty; quoted = null; redraw(); } });
    $("go").onclick = async () => {
      const b = $("go"), err = $("err"), fail = m => { err.hidden = false; err.textContent = m; b.disabled = false; b.textContent = label(); };
      const shown = total(); b.disabled = true; b.textContent = "Checking…"; err.hidden = true;
      const { error: se } = await elements.submit(); if (se) return fail(se.message);
      const { error: pme, paymentMethod } = await stripe.createPaymentMethod({ elements }); if (pme) return fail(pme.message);
      let q; try { q = await call("link-intent", { t, payment_method: paymentMethod.id, quote: true }); } catch (e) { return fail(e.message); }
      // The exact total differs from what was on the button (e.g. a debit card has no fee): show it and let them press Pay again.
      if (Math.round(q.total * 100) !== Math.round(shown * 100)) { quoted = q; redraw(); b.disabled = false; b.textContent = label(); return; }
      b.textContent = "Processing…";
      let intent; try { intent = await call("link-intent", { t, payment_method: paymentMethod.id, expect_total: q.total }); } catch (e) { return fail(e.message); }
      const { error, paymentIntent } = await stripe.confirmPayment({ clientSecret: intent.client_secret, confirmParams: { payment_method: paymentMethod.id, return_url: location.href }, redirect: "if_required" });
      if (error) return fail(error.message);
      if (ceu && paymentIntent && paymentIntent.status === "succeeded") card(head + CEU_DONE);
      else if (paymentIntent && paymentIntent.status === "succeeded") card(head + `<p class="note ok">Payment received. Thank you! ${money(intent.total)} was paid${intent.fee > 0 ? ` (${money(intent.amount)} toward your balance + ${money(intent.fee)} merchant fee)` : ""}. We've emailed you a confirmation, and your Official Receipt will be in your <a href="../">Student Portal</a>.</p>`);
      else fail("The payment is still processing. Check back in a few minutes.");
    };
  }
  // Returning from a bank redirect (some payment methods): Stripe adds payment_intent to the URL.
  if (new URLSearchParams(location.search).get("redirect_status") === "succeeded") {
    card(`<h1>Payment received</h1><p class="note ok">Thank you! Your Official Receipt will be in your <a href="../">Student Portal</a>.</p>`);
    call("link?t=" + encodeURIComponent(t)).then(i => { if (i.kind === "ceu") start(true); }).catch(() => {});
  } else start();
})();
