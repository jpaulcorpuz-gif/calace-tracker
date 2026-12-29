/* A map with one place on it: a pin and a circle for how close people must be. Used by Time Clock (Setup > Places, and My time).
   Leaflet is in assets/leaflet and loads only when a map is shown. Map pictures and address search come from OpenStreetMap:
   only the place's own address or map position is sent, never a person's location. */
(() => {
"use strict";
const FT = 0.3048, HERE = "assets/leaflet/"; let ready = null;
const load = () => ready || (ready = new Promise((ok, no) => {
  if (window.L && L.map) return ok();
  const c = document.createElement("link"); c.rel = "stylesheet"; c.href = HERE + "leaflet.css"; document.head.appendChild(c);
  const s = document.createElement("script"); s.src = HERE + "leaflet.js"; s.onload = () => { L.Icon.Default.prototype.options.imagePath = HERE + "images/"; ok(); }; s.onerror = () => { ready = null; s.remove(); no(new Error("The map couldn't load.")); }; document.head.appendChild(s);
}));
// el: an empty box. o: { move(lat, lng) when the pin can be dragged, off() when the map pictures can't load }.
async function make(el, o = {}) {
  await load(); if (!el.isConnected) return null;
  const m = L.map(el, { scrollWheelZoom: false, zoomControl: true, attributionControl: true }).setView([37.3, -121.9], 9); m.attributionControl.setPrefix(false);
  let good = 0, told = false;
  const t = L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", { maxZoom: 19, attribution: '&copy; <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap</a>', referrerPolicy: "strict-origin-when-cross-origin" }).addTo(m);
  t.on("tileload", () => { good++; }); t.on("tileerror", () => { if (!good && !told) { told = true; if (o.off) o.off(); } });
  let pin = null, ring = null, last = "";
  const api = {
    show(lat, lng, ft, keepView) {
      if (lat == null || lng == null || Math.abs(lat) > 85 || Math.abs(lng) > 180) { if (pin) { pin.remove(); ring.remove(); pin = ring = null; } last = ""; return; }
      const r = Math.max(1, (+ft || 0) * FT), at = [lat, lng], k = [lat, lng, r].join(); if (k === last) return; last = k;
      if (!pin) {
        pin = L.marker(at, { draggable: !!o.move, keyboard: !!o.move, alt: "The place", title: o.move ? "Drag to move" : "" }).addTo(m); ring = L.circle(at, { radius: r, color: "#0b7f72", weight: 2, fillColor: "#0b7f72", fillOpacity: .15, interactive: false }).addTo(m);
        if (o.move) { pin.on("drag", () => ring.setLatLng(pin.getLatLng())); pin.on("dragend", () => { const x = pin.getLatLng(); last = [x.lat, x.lng, ring.getRadius()].join(); o.move(x.lat, x.lng); }); }
      } else { pin.setLatLng(at); ring.setLatLng(at); ring.setRadius(r); }
      if (!keepView) m.fitBounds(ring.getBounds(), { padding: [24, 24], maxZoom: 18, animate: false });
    },
    size() { m.invalidateSize({ animate: false }); },
    remove() { m.remove(); }
  };
  if (o.move) m.on("click", e => { o.move(e.latlng.lat, e.latlng.lng); });
  return api;
}
// Up to five matches. Runs only when someone presses Search, as OpenStreetMap asks.
async function find(q) {
  const c = new AbortController(), t = setTimeout(() => c.abort(), 10000);
  try {
    const r = await fetch("https://nominatim.openstreetmap.org/search?" + new URLSearchParams({ q, format: "jsonv2", limit: "5", countrycodes: "us", "accept-language": "en" }), { signal: c.signal });
    if (!r.ok) throw new Error(); return (await r.json()).map(x => ({ name: x.display_name, lat: +x.lat, lng: +x.lon })).filter(x => Number.isFinite(x.lat) && Number.isFinite(x.lng));
  } catch (e) { throw new Error("Address search isn't available right now. What you typed is kept: add the position by hand, or use where you are now."); } finally { clearTimeout(t); }
}
window.CalaceMap = { make, find };
})();
