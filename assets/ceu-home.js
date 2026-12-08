/* CAL ACE CEU info page (portal.calacenursingacademy.com/ceu). The schedule is live from the tracker's Class Configuration → CEU;
   registration is at /ceu/register/, instructor check-in at /ceu/checkin/. */
(() => {
  const CFG = window.CALACE_CONFIG, $ = id => document.getElementById(id);
  const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  // Local testing copy: the sub-pages are separate files.
  const LOCAL = /^(localhost|127\.0\.0\.1)$/.test(location.hostname);
  if (LOCAL) document.querySelectorAll('a[href="register/"],a[href="checkin/"]').forEach(a => a.href = a.getAttribute("href") === "register/" ? "ceu.html" : "ceu-checkin.html");
  // Live: registration is on register.calacenursingacademy.com/ceu/.
  const REG = LOCAL ? "ceu.html" : "https://register.calacenursingacademy.com/ceu/";
  if (!LOCAL) document.querySelectorAll('a[href="register/"]').forEach(a => a.href = REG);
  const MON = ["JAN", "FEB", "MAR", "APR", "MAY", "JUN", "JUL", "AUG", "SEP", "OCT", "NOV", "DEC"], MONTH = ["Jan.", "Feb.", "Mar.", "Apr.", "May", "Jun.", "Jul.", "Aug.", "Sep.", "Oct.", "Nov.", "Dec."];
  const wk = iso => { const [y, m, d] = iso.split("-").map(Number); return new Date(y, m - 1, d).toLocaleDateString("en-US", { weekday: "long" }); };

  // ---- live schedule
  fetch(CFG.supabaseUrl + "/functions/v1/ceu/options", { headers: { apikey: CFG.supabaseKey, Authorization: "Bearer " + CFG.supabaseKey } })
    .then(r => r.json()).then(o => {
      const by = new Map(); (o.classes || []).forEach(c => (by.get(c.day) || by.set(c.day, []).get(c.day)).push(c));
      const days = [...by.entries()].slice(0, 6), last = [...by.keys()].pop();
      if (last) $("sched-upd").textContent = `Schedule updated through ${MONTH[+last.slice(5, 7) - 1]} ${last.slice(0, 4)}`;
      $("sched").innerHTML = days.length ? days.map(([day, list]) => { const full = list.every(c => c.seats_left === 0);
        return `<article class="cday"><div class="cday-h"><span class="cal"><i>${MON[+day.slice(5, 7) - 1]}</i><b>${+day.slice(8)}</b></span><span><b>${esc(wk(day))}</b><small>Milpitas Skills Lab</small></span></div>
          <ul>${list.map(c => `<li>${esc(c.topic)}${c.seats_left === 0 ? ` <em class="seats full">Full</em>` : c.seats_left != null && c.seats_left <= 5 ? ` <em class="seats">${c.seats_left} left</em>` : ""}</li>`).join("")}</ul>
          <p class="note">${list[0].units} CEUs each · ${esc(list[0].time)} · In person</p>
          <a class="btn ${full ? "ghost" : "primary"}" href="${REG}?date=${day}">${full ? "Full" : "Reserve this Day"}</a></article>`; }).join("")
        : `<p class="note c">New CEU dates are coming soon. Text (408) 256-0763 for the next class.</p>`;
    }).catch(() => { $("sched").innerHTML = `<p class="note c">Couldn't load the schedule. See the 2026 PDF or text (408) 256-0763.</p>`; });

  // ---- planner
  const plan = () => {
    const clamp = v => Math.max(0, Math.min(48, Math.floor(+v || 0)));
    const inp = clamp($("pl-in").value), on = Math.min(24, clamp($("pl-on").value)), done = Math.min(48, inp + on), left = 48 - done;
    const roomOnline = Math.max(0, Math.min(24 - on, left)), needIn = Math.max(0, left - roomOnline), classes = Math.ceil(needIn / 3);
    $("pl-done").textContent = done; $("pl-left").textContent = left; $("pl-inp").textContent = needIn; $("pl-cls").textContent = classes;
    $("pl-note").textContent = left ? `You have room for up to ${roomOnline} additional approved online hour(s). Remember: at least 12 hours must fall within each year of your certification period.` : "You've reached 48 hours. Remember: at least 12 hours must fall within each year of your certification period.";
    $("pl-text").href = "sms:+14082560763?body=" + encodeURIComponent(`Hello CAL ACE, please help me plan my CNA CEUs. I have ${inp} in-person/employer hour(s) and ${on} approved online hour(s). The planner shows ${left} total hour(s) remaining.`);
  };
  ["pl-in", "pl-on"].forEach(id => $(id).addEventListener("input", plan)); plan();

  // ---- topic catalog (60 approved topics, with handouts)
  const CAT = { C: "Conditions and Care", K: "Clinical Skills", I: "Infection Control", S: "Safety and Compliance", P: "Professional Skills", X: "Specialized Care" };
  const D = "https://drive.google.com/file/d/";
  const T = [
    ["Alzheimer’s Disease and Dementia", "C", "1NCXlPkd_YlEi8Aj_1kwz2_91R_AB_Csj"], ["Basic Leadership for Nursing Assistant/Health Aide", "P", "1h21i7sMuQWwTbYW-s5HZsMbo0eM0kKyR"], ["Body Mechanics", "K", "1HYFWK9vxR8XGqkwXtMtv_naO4u7uueMo"],
    ["Caring for a Patient with Cardiovascular Disorders", "C", "1ywDLmsNjGy62pJbmYsKfmD9pMfUgXGne"], ["Caring for a Client with Hearing Impairment", "K", "1Syri8lpIsbMpf0dBgwaKhw1opUiw6Uw2"], ["Helping Residents with Personal Hygiene", "K", "16-whlyhNTQzC0lUxxvsgK1A6ScMBrEsk"],
    ["Medical Errors", "S", "16PKAbCaF3KqGn0OPzwUfDBiRVN3f5Alo"], ["Personality, Behavior and Complications of Alzheimer’s Disease", "X", "1ttu9Jq3dpnk1pXl2ScVm4Q0TMtTZo6uN"], ["Resident / Client Abuse", "S", "1z4dFFHQLVYsWMGzjjaWgu5sETcEnIQZP"],
    ["Staying Updated with Coronavirus", "I", "1ufjPrt0DbIJ5tbWkfaz-cfGPrzEXpLZi"], ["Alcohol Use Disorders", "C", "1Hls3_FXz0JB7ltgkuughpC5XidAHkc_o"], ["Brain and Spinal Cord Injuries", "C", "1f7qJOZoPH1zg6qQJ-OJf1lVZVXdLCumK"],
    ["Caring for a Resident with Autism Spectrum", "X", "1PxipFjHZLfvF77T1uwI5fh1ouHh6TQRP"], ["Diabetes Mellitus (The Disease)", "C", "19MxjVHgNjCarzw05zwDmUk-frMiqa0Zd"], ["Caring for a Client on Complete Bed Rest", "K", "1kfHxIjloMsw2bxhkfCMEMWAiLEixRQzG"],
    ["Caring for a Client with Coronary Artery Disease", "C", "1Oss2VV0Q55B_JD2pcQygRq6AkmNSoFo_"], ["Caring for a Client with Diabetes", "C", "1rcA-NezaFXYuinScmWbh1-qtdLS0O74i"], ["Caring for a Patient with a History of Alcohol Abuse", "C", "1_VwXyyreQ1PlJmyFxF8UXj01G5Wvx-9S"],
    ["Caring for a Patient with Stroke", "C", "1KPrFP781PSIwDFqs1QlPOvhSZHzbfEty"], ["Caring for a Client with Depression", "C", "1jeu-v2_8FPRzTRbhbtxN8eiZBabFLpCb"], ["Caring for a Patient Diagnosed with Asthma", "C", "1p0uO9lAvS03DiaNUYvIosanZ0f6fBm4k"],
    ["Chronic Kidney Disease", "C", "1D0Om_y10xLJVa3cAEDRT5lTZ0EUWjp0y"], ["COPD – Chronic Obstructive Pulmonary Disease", "C", "1byaY7pJtcQVLnEc4nz77J74JtO3LDF0R"], ["COVID-19 Infection", "I", "1i9HrjYDkCe_b0lIdA6ccbCVRXiGYQitO"],
    ["Diabetes Management for Elderly Clients", "C", "1h5kYM5hdzChNW_ubRN6AFncCi6uJ_YE6"], ["Domestic Violence and Elder Abuse", "S", "1kQ-IzgT21GNVhQSvoCarIXrao5lbPXHJ"], ["Epilepsy and Seizures", "C", "1ZPkAsApfYEDQ_R0jDfuPnxeDuUmGZ8m-"],
    ["Helping Clients with Self-Administration of Medications", "K", "198iod9G1tgQSSQ2lLsNn4A1WFeLGPPbs"], ["Hepatitis A, B, and C", "I", "1Ac4JWKP-blqWCeNDVy3xMNQZnwmoVfxP"], ["HIPAA Rules and Regulations", "S", "1mbONlZ25hU8124qwmlP1d68GXZEmouy0"],
    ["How to Handle Basic Medical Emergencies", "K", "14OxqPC9O26e48kpz4Xk5piJH5fLy5YEc"], ["Human Anatomy for CNAs and HHAs", "K", "1ewY3CzjsXv6BJzQ-0aZbv9Oerzl3bIh2"], ["Hypertension", "C", "1oveog2Tp_IZjHTNA7IgUpfyekSZ-19jS"],
    ["Infectious Diseases", "I", "1UOgti5pnpnFJmXMj3uPYILJTbK8LOEdR"], ["Learning CPR Skills", "K", "1HYjYcO5srT8WagLzdFKcXEobY5JE07H5"], ["Managing Anger in the Workplace", "P", "1gEMi3FMugQCz2_MiACRc4X__1tBqxCuj"],
    ["Measuring and Recording Blood Pressure", "K", "1Afz7NRdaBf69UL2ruReyWJrBR_GJRKIg"], ["Medical Record Documentation and Legal Aspects", "S", "1dyO8GdHKPy2YA8J-XD4gNP31Wv_HXKaP"], ["Methicillin-Resistant Staphylococcus Aureus Infections", "I", "1T5Iy6sXrpL9F8E31eRtlP00H21z3x0_V"],
    ["Multiple Sclerosis", "C", "135rbpVpOJHw-_MYfK0qmqt3wXuIceq-E"], ["Nutrition Basics and Feeding the Patient", "K", "1vVd_BITBzuCLiiHgBmHDZleWJRRJQ0SR"], ["OSHA and Your Workplace", "S", "113hDFS0CUsc2g-fObuzrMrRLlRiQ1BV2"],
    ["Physiology for CNAs and HHAs", "K", "1rr0uluCDibSnWA5TZM8dK5zKrPAIGdDJ"], ["Pneumonia", "I", "1hS1pkRjfPz1xWNz5WqPbPVQ5RhmQnKHT"], ["Pressure Sores", "S", "1ehRbB12EUgILXbOfZieCFaS1kLiR6wO9"],
    ["Preventing Falls and the Use of Restraints", "S", "1lfjFgb4xNYPQHhT76NAkHJ7OXpzyE0RW"], ["Reading and Recording Respirations", "K", "1BZtSy8C5MxubNphaynt5rj7cJHf4IYit"], ["Rheumatoid Arthritis Pain", "C", "1vlHfs9qXKZ_UAiluQwGibj9c5T47S7rn"],
    ["Symptoms, Causes and Prevention of Dysphagia", "C", "1K9xAqdMqzyfn1nKOkI6PY3T70fCdDegn"], ["Symptoms, Causes, Complications and Prevention of Asthma", "C", "1yP4t-Qb6uGEKDMKfOZPJQi66vEEEkI5u"], ["Taking Care of the Preoperative and Postoperative Client", "K", "1UtC4AKqFsUGGB6T5xDKG6PH5SBIRO0J6"],
    ["Therapeutic Use of Heat and Cold", "K", "1tXYVkHOEpTk4Ob-K_z5DRHVckO7kWZZL"], ["Tuberculosis", "I", "1TYqTBn-H9UrrdtMFHgu0_M-epNUwqXR8"], ["Understanding Autism", "X", "1wVX1mwY5b7hIt5WV2VXH-yJe8An3R2Jr"],
    ["Urinary Tract Infections", "I", "1S8qKmU07hQxI8aZzP0Q9e32Nwv5Kg_Tv"], ["Understanding Common Eye Diseases", "C", "1jwtdhmKsPa1I5kyyifRnubufUq9PYAbd"], ["HIV and AIDS", "I", "1dTUV_NT9j9ZR2MOSr8b-Ld-FHg8cBrrg"],
    ["Risk Factors of Type 1 and 2 Diabetes and Prevention", "C", "1WNkQZFGIqfQn9-ML3M0x2dUgRz99t0Vw"], ["Infection Control in the Healthcare Setting", "I", "1iEeuoMk_U3ArxjcL58vWd_ixZLdE4TQw"], ["Infectious Diseases – Symptoms and Causes", "I", "1zwWl9jUAypp91iETarWTfPxP2vb5TKpP"],
  ];
  let cat = "", all = false;
  $("tcat").innerHTML = [["", "All topics"]].concat(Object.entries(CAT).map(([k, v]) => [k, v.replace(" and ", " and ").replace(/^\w/, c => c)])).map(([k, l]) => `<button type="button" data-cat="${k}" aria-pressed="${cat === k}">${esc(l === "All topics" ? l : l[0] + l.slice(1).toLowerCase())}</button>`).join("");
  const drawTopics = () => {
    const q = $("tq").value.trim().toLowerCase();
    const list = T.map((t, i) => [i + 1, ...t]).filter(([, n, c]) => (!cat || c === cat) && (!q || n.toLowerCase().includes(q)));
    const shown = all || q || cat ? list : list.slice(0, 12);
    $("tlist").innerHTML = shown.map(([i, n, c, id]) => `<a class="topic-card" href="${D + id}/view" target="_blank" rel="noopener"><i>${String(i).padStart(2, "0")}</i><span><b>${esc(n)}</b><small>${esc(CAT[c])} · Open handout</small></span><em>3 CEUs ↗</em></a>`).join("") || `<p class="note c">No topics match.</p>`;
    $("tcount").textContent = `Showing ${shown.length} of ${list.length} matching topics`;
    $("tmore").hidden = all || !!q || !!cat || list.length <= 12;
  };
  $("tq").addEventListener("input", drawTopics);
  $("tcat").addEventListener("click", e => { const b = e.target.closest("[data-cat]"); if (!b) return; cat = b.dataset.cat; $("tcat").querySelectorAll("button").forEach(x => x.setAttribute("aria-pressed", x === b)); drawTopics(); });
  $("tmore").onclick = () => { all = true; drawTopics(); };
  drawTopics();

  // ---- gallery
  const G = "https://calacenursingacademy.com/wp-content/uploads/2026/08/";
  const pics = ["labs-1.jpg", ...Array.from({ length: 11 }, (_, i) => `ceu${i + 1}.jpg`)];
  $("gal").innerHTML = pics.map((p, i) => `<button type="button" class="gpic" data-src="${G + p}"><img src="${G + p}" alt="CEU class at CAL ACE, photo ${i + 1}" loading="lazy"></button>`).join("");
  $("gal").addEventListener("click", e => { const b = e.target.closest(".gpic"); if (!b) return; $("lb-img").src = b.dataset.src; $("lb").hidden = false; });
  $("lb").addEventListener("click", e => { if (e.target.id !== "lb-img") $("lb").hidden = true; });
  document.addEventListener("keydown", e => { if (e.key === "Escape") $("lb").hidden = true; });
})();
