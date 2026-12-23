/* Slide and material viewer, shared by strmera (Learning Hub, Preview as Student) and the student dashboard.
   Opens Google Slides / Docs / Drive, YouTube, Vimeo, PDFs, pictures, videos and text on top of the current page; closing goes
   back to the same place and card. Anything that can't be shown inside a page offers "Open in new tab" instead.
   CalaceView.open({ title, kind, text, url, fileName, load }) : load() returns the link when it has to be made first. */
(function () {
  "use strict";
  const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const linkify = s => esc(s).replace(/https?:\/\/[^\s<]+/g, u => { const end = (u.match(/(?:[.,;:!?)]|&quot;|&#39;|&gt;)+$/) || [""])[0], v = end ? u.slice(0, -end.length) : u; return `<a href="${v}" target="_blank" rel="noopener">${v}</a>${end}`; }).replace(/\n/g, "<br>");
  const IOS = /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
  // What a link or file can be shown as: { type: "frame" | "image" | "video" | "audio" | "none", src, why }
  function plan(url, fileName) {
    let u; try { u = new URL(url); } catch (e) { return { type: "none" }; }
    if (!/^https?:$/.test(u.protocol)) return { type: "none" };
    const host = u.hostname.replace(/^(www|m)\./, ""), p = u.pathname, frame = src => ({ type: "frame", src });
    if (!fileName) {
      let m;
      if (host === "docs.google.com") {
        if ((m = p.match(/^\/presentation\/(?:u\/\d+\/)?d\/(e\/[\w-]+|[\w-]+)/))) return frame(`https://docs.google.com/presentation/d/${m[1]}/embed?start=false&loop=false`);
        if ((m = p.match(/^\/(document|spreadsheets)\/(?:u\/\d+\/)?d\/(e\/[\w-]+|[\w-]+)/))) return frame(`https://docs.google.com/${m[1]}/d/${m[2]}/${m[2].startsWith("e/") ? (m[1] === "document" ? "pub?embedded=true" : "pubhtml?widget=true") : "preview"}`);
        if ((m = p.match(/^\/forms\/(?:u\/\d+\/)?d\/(e\/[\w-]+)/))) return frame(`https://docs.google.com/forms/d/${m[1]}/viewform?embedded=true`);
        return { type: "none" };
      }
      if (host === "drive.google.com") {
        const id = (p.match(/^\/file\/(?:u\/\d+\/)?d\/([\w-]+)/) || [])[1] || (/^\/(open|uc)$/.test(p) && u.searchParams.get("id")) || "";
        return /^[\w-]+$/.test(id) ? frame(`https://drive.google.com/file/d/${id}/preview`) : { type: "none" };
      }
      if (/^(youtube\.com|youtube-nocookie\.com|youtu\.be|music\.youtube\.com)$/.test(host)) {
        const id = host === "youtu.be" ? p.slice(1).split("/")[0] : p === "/watch" ? u.searchParams.get("v") : (p.match(/^\/(?:embed|shorts|live)\/([\w-]+)/) || [])[1];
        if (id && /^[\w-]{6,20}$/.test(id)) return frame(`https://www.youtube-nocookie.com/embed/${id}`);
        const list = u.searchParams.get("list"); return list && /^[\w-]+$/.test(list) ? frame(`https://www.youtube-nocookie.com/embed/videoseries?list=${list}`) : { type: "none" };
      }
      if (host === "vimeo.com" && (m = p.match(/^\/(\d+)(?:\/(\w+))?/))) return frame(`https://player.vimeo.com/video/${m[1]}${m[2] ? "?h=" + m[2] : ""}`);
    }
    const ext = ((fileName || p).match(/\.(\w+)$/) || ["", ""])[1].toLowerCase();
    if (/^(png|jpe?g|gif|webp|avif)$/.test(ext)) return { type: "image", src: url };
    if (/^(mp4|webm|m4v|mov)$/.test(ext)) return { type: "video", src: url };
    if (/^(mp3|m4a|wav|ogg)$/.test(ext)) return { type: "audio", src: url };
    // Phones without a PDF reader in the page (and iPhones, which only draw page one) get the button. PDFs on other sites usually refuse to be framed.
    if (ext === "pdf" && fileName) return navigator.pdfViewerEnabled === false || IOS ? { type: "none", why: "PDFs open in their own tab on this device." } : frame(url);
    if (/^pptx?$/.test(ext)) return { type: "none", why: "PowerPoint files can't be shown on the page." };
    return { type: "none" };
  }
  const CSS = `.cv{width:min(1100px,96vw);max-width:none;height:min(860px,94vh);max-height:none;margin:auto;padding:0;border:0;border-radius:16px;background:var(--sheet,#fff);color:var(--ink,#17262b);box-shadow:0 24px 70px rgba(0,0,0,.35);overflow:hidden}
.cv[open]{display:flex;flex-direction:column}.cv.txt{height:auto;max-height:94vh;width:min(720px,96vw)}.cv::backdrop{background:rgba(10,24,28,.62)}
.cv-h{display:flex;align-items:center;gap:10px;padding:12px 14px 12px 18px;border-bottom:1px solid var(--line,#dbe3e4)}.cv-h div{flex:1;min-width:0}.cv-h h2{margin:0;font-size:17px;line-height:1.3;overflow-wrap:anywhere}.cv-h small{color:var(--muted,#5b6b70);font-size:12.5px}
.cv-b{flex:none;display:inline-flex;align-items:center;justify-content:center;min-height:40px;padding:0 14px;border:1.5px solid var(--line,#dbe3e4);border-radius:10px;background:transparent;color:inherit;font:inherit;font-size:14px;font-weight:700;text-decoration:none;cursor:pointer}.cv-b:hover{background:var(--soft,#f1f5f5)}.cv-b:focus-visible{outline:2px solid var(--accent,var(--teal,#117361));outline-offset:2px}
.cv-b.go{background:var(--accent,var(--teal,#117361));border-color:transparent;color:#fff}.cv-x{width:40px;padding:0;font-size:22px;font-weight:400}
.cv-m{flex:1;min-height:0;display:flex;flex-direction:column;background:var(--soft,#f1f5f5)}.cv-m iframe{flex:1;width:100%;border:0;background:#fff}.cv-m img,.cv-m video{flex:1;min-height:0;width:100%;object-fit:contain}.cv-m audio{width:calc(100% - 36px);margin:auto 18px}
.cv-t{padding:14px 18px;background:var(--sheet,#fff);font-size:15px;line-height:1.6;overflow:auto;overflow-wrap:anywhere}.cv-m+.cv-t{border-top:1px solid var(--line,#dbe3e4);max-height:26vh;flex:none}.cv.txt .cv-t{padding:18px}
.cv-n{margin:auto;padding:36px 22px;text-align:center;max-width:420px}.cv-n p{margin:0 0 16px;line-height:1.5}
@media (max-width:620px){.cv,.cv.txt{width:100vw;height:100dvh;max-height:none;border-radius:0}.cv-h{padding:8px 8px 8px 14px;gap:6px}.cv-h h2{font-size:15.5px}.cv-b{padding:0 10px;font-size:13px}}`;
  function open(o) {
    if (!document.getElementById("cv-css")) { const s = document.createElement("style"); s.id = "cv-css"; s.textContent = CSS; document.head.appendChild(s); }
    const back = document.activeElement, d = document.createElement("dialog"), textOnly = !o.url && !o.load;
    d.className = "cv" + (textOnly ? " txt" : ""); d.setAttribute("aria-labelledby", "cv-title");
    d.innerHTML = `<div class="cv-h"><div><h2 id="cv-title">${esc(o.title)}</h2>${o.kind ? `<small>${esc(o.kind)}</small>` : ""}</div><a class="cv-b" id="cv-new" target="_blank" rel="noopener" hidden>Open in new tab</a><button type="button" class="cv-b cv-x" aria-label="Close">×</button></div>
      ${textOnly ? "" : `<div class="cv-m"><div class="cv-n"><p>Opening…</p></div></div>`}${o.text ? `<div class="cv-t">${linkify(o.text)}</div>` : ""}`;
    document.body.appendChild(d);
    const main = d.querySelector(".cv-m"), y = window.scrollY, note = m => { main.innerHTML = `<div class="cv-n">${m}</div>`; };
    d.querySelector(".cv-x").onclick = () => d.close();
    d.onclick = e => { if (e.target === d) d.close(); };
    d.addEventListener("close", () => { d.remove(); window.scrollTo(0, y); if (back && back.isConnected) back.focus({ preventScroll: true }); if (o.onClose) o.onClose(); });
    d.addEventListener("keydown", e => e.stopPropagation());   // Esc closes only this window, not the page's own panels
    d.showModal();
    if (textOnly) return d;
    Promise.resolve(o.url || o.load()).then(url => {
      if (!d.isConnected) return;
      const p = plan(url, o.fileName), a = d.querySelector("#cv-new"), safe = /^https?:\/\//i.test(url || "");
      if (!safe) return note(`<p>This item has no link.</p>`);
      a.href = url;
      if (p.type === "none") return note(`<p>${esc(p.why || "This one can't be shown on the page.")} It opens in a new tab, and this page stays here.</p><a class="cv-b go" href="${esc(url)}" target="_blank" rel="noopener">Open in new tab</a>`);
      a.hidden = false; main.innerHTML = "";
      const el = document.createElement(p.type === "frame" ? "iframe" : p.type === "image" ? "img" : p.type);
      if (p.type === "frame") { el.title = o.title; el.allow = "autoplay; fullscreen; encrypted-media; picture-in-picture"; el.allowFullscreen = true; el.referrerPolicy = "strict-origin-when-cross-origin"; }
      else if (p.type === "image") el.alt = o.title; else { el.controls = true; el.playsInline = true; }
      el.onerror = () => { a.hidden = true; note(`<p>This file couldn't be shown here.</p><a class="cv-b go" href="${esc(url)}" target="_blank" rel="noopener">Open in new tab</a>`); };
      el.src = p.src; main.appendChild(el);
    }).catch(e => { if (d.isConnected) note(`<p>${esc((e && e.message) || "We couldn't open that. Please try again.")}</p>`); });
    return d;
  }
  window.CalaceView = { open, plan };
})();
