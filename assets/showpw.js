// A "Show password" button under every password box on the page, including boxes drawn later (drawers, sign-in screens).
// Each button controls only its own box, keeps what was typed, and never submits the form. PINs (inputmode=numeric or
// data-nopw) are left alone. Loaded by the staff tracker, the student dashboard and the CNA registration page.
(() => {
  const css = document.createElement("style");
  css.textContent = ".pw-show{align-self:flex-start;justify-self:start;display:inline-block;margin:0 0 6px;padding:4px 2px;border:0;background:none;color:inherit;font:inherit;font-size:13px;font-weight:700;line-height:1.4;text-decoration:underline;text-underline-offset:2px;cursor:pointer}.pw-show:focus-visible{outline:2px solid currentColor;outline-offset:2px;border-radius:4px}";
  document.head.appendChild(css);
  let n = 0;
  const nameOf = i => (i.labels && i.labels[0] && i.labels[0].textContent.trim()) || i.getAttribute("aria-label") || "Password";
  function add(i) {
    if (i.dataset.pw || i.dataset.nopw !== undefined || i.inputMode === "numeric") return;
    i.dataset.pw = "1"; if (!i.id) i.id = "pw-box-" + ++n;
    const b = document.createElement("button"); b.type = "button"; b.className = "pw-show"; b.setAttribute("aria-controls", i.id);
    const set = on => { i.type = on ? "text" : "password"; b.textContent = on ? "Hide password" : "Show password"; b.setAttribute("aria-label", `${b.textContent}: ${nameOf(i)}`); };
    i.autocapitalize = "none"; i.spellcheck = false; i.pwMask = () => set(false);
    b.onclick = () => set(i.type === "password");
    set(false); i.insertAdjacentElement("afterend", b);
  }
  const scan = r => { if (r.matches && r.matches('input[type="password"]')) add(r); if (r.querySelectorAll) r.querySelectorAll('input[type="password"]').forEach(add); };
  // Hidden again as the form is sent, so a password isn't left readable on the screen.
  document.addEventListener("submit", e => e.target.querySelectorAll("input[data-pw]").forEach(i => i.pwMask && i.pwMask()), true);
  scan(document);
  new MutationObserver(l => l.forEach(m => m.addedNodes.forEach(x => x.nodeType === 1 && scan(x)))).observe(document.documentElement, { childList: true, subtree: true });
})();
