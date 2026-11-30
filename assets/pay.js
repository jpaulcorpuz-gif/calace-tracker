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
  async function start() {
    if (!t) return card(`<h1>Payment link</h1><p class="note">This link is incomplete. Open it again from the email or text CAL ACE sent you.</p>`);
    let info, cfg;
    try { [info, cfg] = await Promise.all([call("link?t=" + encodeURIComponent(t)), call("config")]); } catch (e) { return card(`<h1>Payment link</h1><p class="note">${esc(e.message)}</p>`); }
    const head = `<h1>Pay CAL ACE Nursing Academy</h1><p class="muted">${info.first_name ? "For " + esc(info.first_name) + (info.code ? " · " + esc(info.code) : "") : ""}</p>
      <div class="paylink"><span>${esc(info.description)}${info.due_date ? `<small>Due ${esc(day(info.due_date))}</small>` : ""}</span><b>${money(info.amount)}</b></div>`;
    if (info.status === "paid") return card(head + `<p class="note ok">This payment was received. Thank you! Your Official Receipt is in your Student Portal.</p>`);
    if (info.status !== "open") return card(head + `<p class="note">This payment link ${info.status === "expired" ? "has expired" : "was cancelled"}. Ask CAL ACE for a new one, or pay in your <a href="../">Student Portal</a>.</p>`);
    if (!cfg.card || !cfg.publishable_key) return card(head + `<p class="note">Card payments aren't available right now. Pay by Zelle or at the office, or sign in to your <a href="../">Student Portal</a>.</p>`);
    card(head + `<p class="small muted">Secure checkout by Stripe. Your card details go straight to Stripe; CAL ACE never sees them.</p>
      <div id="pe" class="stripe-el"></div><p class="err" id="err" hidden></p><button class="btn primary big" type="button" id="go">Pay ${money(info.amount)}</button>
      <p class="small muted">Prefer Zelle, cash or check? Sign in to your <a href="../">Student Portal</a> for instructions.</p>`);
    await new Promise((ok, no) => { const s = document.createElement("script"); s.src = "https://js.stripe.com/v3/"; s.onload = ok; s.onerror = no; document.head.appendChild(s); });
    const stripe = window.Stripe(cfg.publishable_key);
    const elements = stripe.elements({ mode: "payment", amount: Math.round(info.amount * 100), currency: "usd", appearance: { theme: "stripe", variables: { colorPrimary: "#0D9488", colorText: "#101D30", borderRadius: "10px" } } });
    elements.create("payment", { layout: "tabs" }).mount("#pe");
    $("go").onclick = async () => {
      const b = $("go"), err = $("err"), fail = m => { err.hidden = false; err.textContent = m; b.disabled = false; b.textContent = "Pay " + money(info.amount); };
      b.disabled = true; b.textContent = "Processing…"; err.hidden = true;
      const { error: se } = await elements.submit(); if (se) return fail(se.message);
      let intent; try { intent = await call("link-intent", { t }); } catch (e) { return fail(e.message); }
      const { error, paymentIntent } = await stripe.confirmPayment({ elements, clientSecret: intent.client_secret, confirmParams: { return_url: location.href }, redirect: "if_required" });
      if (error) return fail(error.message);
      if (paymentIntent && paymentIntent.status === "succeeded") card(head + `<p class="note ok">Payment received. Thank you! We've emailed you a confirmation, and your Official Receipt will be in your <a href="../">Student Portal</a>.</p>`);
      else fail("The payment is still processing. Check back in a few minutes.");
    };
  }
  // Returning from a bank redirect (some payment methods): Stripe adds payment_intent to the URL.
  if (new URLSearchParams(location.search).get("redirect_status") === "succeeded") card(`<h1>Payment received</h1><p class="note ok">Thank you! Your Official Receipt will be in your <a href="../">Student Portal</a>.</p>`);
  else start();
})();
