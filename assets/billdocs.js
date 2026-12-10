/* CAL ACE financial documents: Invoice, Official Receipt and Statement of Account as US Letter PDFs.
   Shared by the staff tracker and the Student Portal so a document looks the same everywhere.
   CalaceDocs.pdf(doc, { logo_url, letterhead_url, base }) → Uint8Array. doc = a billing_documents row (its data is the snapshot). */
(function () {
"use strict";
const DOC_SCHOOL = { name: "CAL ACE Nursing Academy", legal: "California Academy of Leadership & Continuing Education [CALACE], LLC",
  address: "1535 Landess Avenue, Unit 103, Milpitas, CA 95035", phone: "(408) 256-0763", email: "calace@cna.school", web: "www.calacenursingacademy.com" };
const num = v => { const n = parseFloat(v); return isFinite(n) ? n : 0; };
const money2 = n => (num(n) < 0 ? "-$" : "$") + Math.abs(num(n)).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const longDay2 = d => d ? new Date(d + "T00:00:00").toLocaleDateString("en-US", { month: "long", day: "numeric", year: "numeric" }) : "—";
const DOC_KINDS = { invoice: "Invoice", receipt: "Official Receipt", statement: "Statement of Account", refund: "Refund Statement", credit_memo: "Credit Memo" };
let loading = null;
function loadPdfLib() {
  if (window.PDFLib) return Promise.resolve(window.PDFLib);
  return loading || (loading = new Promise((ok, no) => {
    const el = document.createElement("script"); el.src = "https://cdnjs.cloudflare.com/ajax/libs/pdf-lib/1.17.1/pdf-lib.min.js";
    el.onload = () => ok(window.PDFLib); el.onerror = () => { loading = null; no(new Error("Couldn't load the PDF tool. Check the connection and try again.")); };
    document.head.appendChild(el);
  }));
}
async function docImage(pdf, url) {
  const r = await fetch(url); if (!r.ok) throw new Error("Couldn't load the header image.");
  const b = new Uint8Array(await r.arrayBuffer());
  return b[0] === 0x89 ? pdf.embedPng(b) : pdf.embedJpg(b);
}
async function docPdf(d, cfgIn) {
  const { PDFDocument, StandardFonts, rgb, PDFString, PDFName } = await loadPdfLib();
  const pdf = await PDFDocument.create(), page = pdf.addPage([612, 792]);
  const R = await pdf.embedFont(StandardFonts.Helvetica), B = await pdf.embedFont(StandardFonts.HelveticaBold);
  const hex = h => rgb(parseInt(h.slice(1, 3), 16) / 255, parseInt(h.slice(3, 5), 16) / 255, parseInt(h.slice(5, 7), 16) / 255);
  const NAVY = hex("#1B2F55"), INK = hex("#1F2A3C"), GRAY = hex("#5E718D"), TEAL = hex("#0D7F75"), BOX = hex("#EEF3F8"), LINE = hex("#DCE4EE"), RED = hex("#B23A3A");
  const safe = t => String(t == null ? "" : t).normalize("NFKD").replace(/[̀-ͯ]/g, "").replace(/[^\x20-\x7e -ÿ–—‘’“”]/g, "");
  const txt = (t, x, y, o = {}) => { const f = o.bold ? B : R, size = o.size || 10; let s = safe(t); while (o.max && f.widthOfTextAtSize(s, size) > o.max && s.length > 3) s = s.slice(0, -2) + "…"; const w = f.widthOfTextAtSize(s, size); page.drawText(s, { x: o.right ? x - w : o.center ? x - w / 2 : x, y, size, font: f, color: o.color || INK }); return w; };
  const D = d.data || {}, sc = D.school || DOC_SCHOOL, st = D.student || {}, kind = d.kind, L = 50, Rr = 562;
  const m2 = money2;
  // Header: an uploaded letterhead replaces the logo and school block (one header, never two logos).
  let y = 742;
  const cfg = cfgIn || {};
  if (cfg.letterhead_url) {
    const img = await docImage(pdf, cfg.letterhead_url), w = 512, h = Math.min(110, img.height * (w / img.width));
    page.drawImage(img, { x: L, y: y - h + 10, width: w, height: h }); y -= h + 10;
  } else {
    try { const img = await docImage(pdf, cfg.logo_url || (cfg.base || "") + "assets/brand/logo.png"), h = 46, w = img.width * (h / img.height); page.drawImage(img, { x: L, y: y - h + 8, width: Math.min(w, 170), height: h }); } catch (e) { txt(sc.name, L, y - 20, { bold: true, size: 13, color: NAVY, max: 200 }); }
    txt(sc.name, Rr, y, { bold: true, size: 13, color: NAVY, right: true });
    txt(sc.legal, Rr, y - 14, { size: 8, color: GRAY, right: true });
    txt([sc.address, sc.phone, sc.email].filter(Boolean).join("  |  "), Rr, y - 25, { size: 8, color: GRAY, right: true });
    txt(sc.web, Rr, y - 36, { size: 8, color: GRAY, right: true });
    y -= 70;
  }
  page.drawLine({ start: { x: L, y }, end: { x: Rr, y }, thickness: 0.7, color: LINE }); y -= 34;
  // Title
  const title = kind === "invoice" ? "INVOICE" : kind === "receipt" ? "OFFICIAL RECEIPT" : kind === "refund" ? "REFUND STATEMENT" : kind === "credit_memo" ? "CREDIT MEMO" : "STATEMENT OF ACCOUNT";
  txt(title, L, y, { bold: true, size: 22, color: NAVY });
  if (kind === "receipt") txt("AND STATEMENT OF ACCOUNT", L, y - 16, { bold: true, size: 9.5, color: GRAY });
  txt(d.number + (d.status === "void" ? "  (VOID)" : d.status === "cancelled" ? "  (CANCELLED)" : ""), Rr, y + 6, { bold: true, size: 10, color: d.status === "void" || d.status === "cancelled" ? RED : GRAY, right: true });
  txt("Issued " + longDay2(d.issue_date), Rr, y - 8, { bold: true, size: 10, color: GRAY, right: true });
  if (kind === "invoice" && d.due_date) txt("Due " + longDay2(d.due_date), Rr, y - 22, { bold: true, size: 10, color: NAVY, right: true });
  y -= 46;
  // Student and program
  txt(kind === "receipt" ? "RECEIVED FROM" : kind === "invoice" ? "BILL TO" : "STUDENT", L, y, { bold: true, size: 8.5, color: GRAY });
  txt("PROGRAM", 320, y, { bold: true, size: 8.5, color: GRAY }); y -= 15;
  txt(st.name, L, y, { bold: true, size: 11, max: 250 }); txt(st.program, 320, y, { bold: true, size: 11, max: 240 }); y -= 14;
  txt(st.code ? "Student ID: " + st.code : "", L, y, { size: 10 }); txt(st.track, 320, y, { size: 10 }); y -= 13;
  txt(st.email, L, y, { size: 10, max: 250 }); txt(st.start ? "Class start: " + longDay2(st.start) : "", 320, y, { size: 10 }); y -= 22;
  // Highlight box
  const box = (h, draw) => { page.drawRectangle({ x: L, y: y - h, width: Rr - L, height: h, color: BOX }); draw(y); y -= h + 18; };
  // Refund Statement (withdrawal settlement) and Credit Memo (ordinary refund): their own body.
  if ((kind === "refund" || kind === "credit_memo") && D.refund) {
    const f = D.refund, amt = num(f.approved), owed = amt < 0;
    box(62, top => {
      txt(kind === "credit_memo" ? "AMOUNT CREDITED" : owed ? "ESTIMATED BALANCE OWED" : amt > 0 ? "APPROVED REFUND" : "SETTLEMENT", L + 12, top - 22, { bold: true, size: 9.5, color: owed ? RED : TEAL });
      txt(m2(Math.abs(amt)), Rr - 12, top - 28, { bold: true, size: 24, color: NAVY, right: true });
      txt(f.kind_label || "", L + 12, top - 40, { size: 10, max: 330 });
      txt(kind === "refund" && f.withdrawal_date ? "Withdrawal date: " + longDay2(f.withdrawal_date) : f.original ? `Original payment: ${f.original}` : "", L + 12, top - 53, { size: 10, max: 330 });
      txt(String(f.status_label || "").toUpperCase(), Rr - 12, top - 53, { bold: true, size: 9, color: owed ? RED : TEAL, right: true });
    });
    txt(kind === "refund" ? "Settlement calculation" : "Refund details", L + 6, y, { bold: true, size: 13, color: NAVY }); y -= 22;
    const row = (l, v, o = {}) => { txt(l, L + 6, y, { size: 10.5, bold: o.bold, max: 380 }); if (o.sub) txt(o.sub, L + 6, y - 11, { size: 8.5, color: GRAY, max: 380 }); txt(v, Rr - 6, y, { size: 10.5, bold: o.bold, right: true, color: o.color || INK }); y -= o.sub ? 22 : 16; page.drawLine({ start: { x: L, y: y + 10 }, end: { x: Rr, y: y + 10 }, thickness: 0.4, color: LINE }); y -= 4; };
    if (kind === "refund") {
      row("Payments received", m2(f.paid));
      if (num(f.prior) > 0) row("Earlier refunds", "-" + m2(f.prior));
      row("Training", num(f.training) ? "-" + m2(f.training) : m2(0), { sub: `${num(f.hours)} hours completed x ${m2(f.rate)} per hour`, color: num(f.training) ? RED : INK });
      row("Registration fee", num(f.registration) ? "-" + m2(f.registration) : m2(0), { sub: f.after_day1 ? "Withdrawal after Day 1" : "Withdrawal on or before Day 1: not deducted", color: num(f.registration) ? RED : INK });
      row("Book & uniform", num(f.supplies) ? "-" + m2(f.supplies) : m2(0), { sub: f.supplies_label || "", color: num(f.supplies) ? RED : INK });
      row("Total deductions", m2(num(f.training) + num(f.registration) + num(f.supplies)), { bold: true });
      row("Calculated settlement", m2(f.calculated), { bold: true, sub: num(f.calculated) < 0 ? "Negative: estimated balance owed" : "" });
      if (Math.abs(num(f.approved) - num(f.calculated)) > 0.004) row("Adjustment", m2(num(f.approved) - num(f.calculated)), { sub: f.reason || "" });
      row(owed ? "Approved balance owed" : "Final approved refund", m2(Math.abs(amt)), { bold: true });
    } else {
      row("Refund type", f.kind_label || "");
      if (f.original) row("Original payment", f.original);
      row("Amount credited", m2(amt), { bold: true, sub: f.reason || "" });
    }
    y -= 6;
    txt("Payout", L + 6, y, { bold: true, size: 10.5, color: NAVY }); y -= 14;
    [["Method:", f.method || (owed ? "Not applicable (balance owed)" : "-")], ["Date:", f.date ? longDay2(f.date) : "-"], ["Reference:", f.reference || "-"], ["Approved by:", f.approver || "-"], ["Status:", f.status_label || "-"]]
      .forEach(([k, v]) => { const w = txt(k, L + 6, y, { bold: true, size: 9 }); txt(v, L + 10 + w, y, { size: 9, max: 480 - w }); y -= 12; });
    if (owed) { y -= 6; txt("This balance is reviewed by CAL ACE under the Student Handbook policy before any invoice is issued. You will not be charged automatically.", L + 6, y, { size: 8.5, color: GRAY, max: 510 }); y -= 12; }
    const fy2 = Math.max(46, Math.min(y - 10, 70));
    txt(`Prepared by: ${D.by}`, L + 6, fy2, { size: 8.5, color: GRAY, max: 500 });
    txt("Original receipts stay valid. This document records the refund or settlement only.", L + 6, fy2 - 13, { bold: true, size: 8, color: GRAY, max: 510 });
    pdf.setTitle(`${DOC_KINDS[kind]} ${d.number} - ${st.name || ""}`); pdf.setAuthor(sc.name);
    return pdf.save();
  }
  if (kind === "receipt" && D.payment) box(62, top => {
    txt("PAYMENT RECEIVED", L + 12, top - 22, { bold: true, size: 9.5, color: TEAL });
    txt(m2(D.payment.amount), Rr - 12, top - 28, { bold: true, size: 24, color: NAVY, right: true });
    txt(`${D.payment.label} | ${D.payment.method}`, L + 12, top - 40, { size: 10 });
    txt("Paid " + longDay2(D.payment.date) + (Number(D.payment.fee) > 0 ? ` | ${D.payment.fee_label || "Credit card surcharge"} ${m2(D.payment.fee)} (not tuition) | Total charged ${m2(D.payment.total)}` : ""), L + 12, top - 53, { size: 10, max: 400 });
    txt(d.status === "void" ? "VOID" : "CONFIRMED", Rr - 12, top - 53, { bold: true, size: 9, color: d.status === "void" ? RED : TEAL, right: true });
  });
  if (kind === "invoice") box(62, top => {
    txt("AMOUNT DUE", L + 12, top - 22, { bold: true, size: 9.5, color: TEAL });
    txt(m2(d.amount), Rr - 12, top - 28, { bold: true, size: 24, color: NAVY, right: true });
    txt(D.items_label || "Tuition installment", L + 12, top - 40, { size: 10, max: 330 });
    txt(d.due_date ? "Due " + longDay2(d.due_date) : "", L + 12, top - 53, { size: 10 });
  });
  // Schedule & history
  txt(kind === "invoice" ? "Installment schedule" : "Payment schedule & history", L + 6, y, { bold: true, size: 13, color: NAVY }); y -= 12;
  const cols = [[L + 6, "Description"], [250, "Due date"], [340, "Paid date"], [470, "Amount", "r"], [486, "Status"]];
  page.drawRectangle({ x: L, y: y - 16, width: Rr - L, height: 18, color: BOX });
  cols.forEach(([x, h, r]) => txt(h, r ? x : x, y - 11, { bold: true, size: 8.5, color: GRAY, right: !!r })); y -= 16;
  const shortD = v => v ? new Date(v + "T00:00:00").toLocaleDateString("en-US", { month: "short", day: "numeric" }) : "-";
  (D.schedule || []).slice(0, 8).forEach(r => { y -= 15;
    txt(r.label, L + 6, y, { size: 9.5, max: 180 }); txt(shortD(r.due), 250, y, { size: 9.5 }); txt(shortD(r.paid_on), 340, y, { size: 9.5 });
    txt(m2(r.amount), 470, y, { size: 9.5, right: true }); txt(r.status, 486, y, { bold: true, size: 9.5, color: r.status === "Paid" ? TEAL : r.status === "Overdue" ? RED : GRAY });
    page.drawLine({ start: { x: L, y: y - 5 }, end: { x: Rr, y: y - 5 }, thickness: 0.5, color: LINE }); });
  y -= 24;
  // Totals
  const line = (l, v, bold) => { txt(l, L + 6, y, { size: 10.5, bold }); txt(v, Rr - 6, y, { size: 10.5, bold, right: true }); y -= 17; };
  line("Program tuition", m2(D.tuition)); if (num(D.charges) > 0) line("Additional charges", m2(D.charges));
  line("Discounts / credits", num(D.credits) > 0 ? "-" + m2(D.credits) : m2(0)); line("Total paid to date", m2(D.paid), true);
  if (num(D.credit) > 0) line("Credit on account", m2(D.credit));
  // Remaining balance
  y -= 4; page.drawRectangle({ x: L, y: y - 38, width: Rr - L, height: 44, color: NAVY });
  txt("REMAINING BALANCE", L + 14, y - 20, { bold: true, size: 11, color: rgb(1, 1, 1) });
  txt(m2(D.balance), Rr - 14, y - 24, { bold: true, size: 22, color: rgb(1, 1, 1), right: true }); y -= 62;
  // Next payment and how to pay
  if (D.next && num(D.balance) > 0) box(46, top => {
    txt("Next payment: " + D.next.label + (D.next.due ? " | Due " + longDay2(D.next.due) : ""), L + 12, top - 18, { bold: true, size: 10.5, max: 380 });
    txt(m2(D.next.amount), Rr - 12, top - 18, { bold: true, size: 11, color: TEAL, right: true });
    txt("Pay the installment or the full balance through your Student Portal.", L + 12, top - 34, { size: 9, color: GRAY });
  });
  if (num(D.balance) > 0 || kind === "invoice") {
    const pay = D.pay || {};
    txt("How to pay", L + 6, y, { bold: true, size: 10.5, color: NAVY }); y -= 14;
    [["Online card:", "Pay securely through your Student Portal" + (pay.portal ? " (" + pay.portal.replace(/^https?:\/\//, "").replace(/\/$/, "") + ")" : "") + " or your payment link."],
     ["Zelle:", (pay.zelle || "payment@calacenursingacademy.com") + ". Put your name and Student ID in the memo."],
     ["Cash or check:", "Visit CAL ACE Nursing Academy" + (pay.payee ? ". Checks payable to " + pay.payee : "") + "."]].forEach(([k, v]) => { const w = txt(k, L + 6, y, { bold: true, size: 9 }); txt(v, L + 10 + w, y, { size: 9, max: 500 - w }); y -= 12; });
    if (pay.portal) { const a = pdf.context.register(pdf.context.obj({ Type: "Annot", Subtype: "Link", Rect: [L, y + 18, Rr, y + 34], Border: [0, 0, 0], A: { Type: "Action", S: "URI", URI: PDFString.of(pay.portal) } })); page.node.set(PDFName.of("Annots"), pdf.context.obj([a])); }
    y -= 6;
  }
  // Footer
  const fy = Math.max(46, Math.min(y - 6, 70));
  txt(kind === "receipt" && D.payment ? `Processed by: ${D.payment.by || D.by}${D.payment.ref ? " | Transaction: " + D.payment.ref : ""}` : `Prepared by: ${D.by}`, L + 6, fy, { size: 8.5, color: GRAY, max: 500 });
  txt(kind === "receipt" ? "This receipt confirms the payment above. Keep it for your records." : kind === "invoice" ? "Questions about this invoice? Email " + (sc.email || "calace@cna.school") + " or call " + (sc.phone || "") + "." : "Figures as of the issue date. Payments still being verified are not included.", L + 6, fy - 13, { bold: true, size: 8, color: GRAY, max: 510 });
  pdf.setTitle(`${DOC_KINDS[kind]} ${d.number} - ${st.name || ""}`); pdf.setAuthor(sc.name);
  return pdf.save();
}
/* The CNA refund calculation, shared by the staff tracker and the Student Portal estimator (whole cents, no rounding drift).
   training = hours x rate; registration = 0 on or before Day 1, otherwise the registration amount;
   supplies = the book & uniform amount only if received and used/damaged. settlement = paid - deductions (may be negative:
   an estimated balance owed). due = settlement - earlier refunds: what is still to refund (or owed). */
function refundCalc(policy, x) {
  const p = policy || {}, c = v => Math.round(num(v) * 100);
  const hours = Math.max(0, num(x.hours)), rate = num(p.rate || 11.24);
  const training = Math.round(hours * c(rate)), registration = x.afterDay1 ? c(p.registration ?? 200) : 0, supplies = x.supplies === "used" ? c(p.supplies ?? 174) : 0;
  const paid = c(x.paid), prior = c(x.prior), settlement = paid - training - registration - supplies;
  return { hours, rate, paid: paid / 100, prior: prior / 100, training: training / 100, registration: registration / 100, supplies: supplies / 100,
    deductions: (training + registration + supplies) / 100, settlement: settlement / 100, due: (settlement - prior) / 100, complete: hours >= num(p.hours || 160) };
}
window.CalaceDocs = { pdf: docPdf, kinds: DOC_KINDS, school: DOC_SCHOOL, refundCalc };
})();
