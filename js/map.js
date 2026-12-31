// Platt världskarta (Millers projektion) på canvas: bara landsgränser, inga namn.
const RAD = Math.PI / 180, W = 2 * Math.PI, MAX_ZOOM = 500;
const X = lon => lon * RAD;
const Y = lat => -1.25 * Math.log(Math.tan(Math.PI / 4 + 0.4 * lat * RAD));
const latOf = y => 2.5 * (Math.atan(Math.exp(-0.8 * y)) - Math.PI / 4) / RAD;
const TOP = Y(84), BOTTOM = Y(-60), H = BOTTOM - TOP;

export const COLORS = ['#d7263d', '#1f5fd0', '#f58a1f', '#1b8a4b', '#8b2fb8', '#ffd91a', '#20262b', '#f06bc4'];
export const inkOn = n => n === 6 || n === 3 || n === 8 ? '#20262b' : '#fff';

// tol > 0 hoppar över punkter som ligger tätare än så, för snabb ritning när man är utzoomad.
function countryPaths({ transform: { scale, translate }, arcs, countries }, tol) {
  const pts = arcs.map(arc => {
    let x = 0, y = 0, kept;
    return arc.map(([dx, dy]) => [X((x += dx) * scale[0] + translate[0]), Y((y += dy) * scale[1] + translate[1])])
      .filter((p, i, all) => {
        const keep = !i || i === all.length - 1 || Math.hypot(p[0] - kept[0], p[1] - kept[1]) > tol;
        if (keep) kept = p;
        return keep;
      });
  });
  const out = [];
  for (const rings of countries.flat()) {
    const path = new Path2D(), box = [99, 99, -99, -99];
    for (const ring of rings) {
      let prev = null, wrap = 0;
      for (const i of ring) for (const [x0, y] of i < 0 ? pts[~i].slice().reverse() : pts[i]) {
        // Ryssland och Fiji korsar datumlinjen: fortsätt utanför kanten i stället för tvärs över kartan.
        if (prev !== null && Math.abs(x0 - prev) > Math.PI) wrap += x0 < prev ? W : -W;
        const x = x0 + wrap;
        prev === null ? path.moveTo(x, y) : path.lineTo(x, y);
        prev = x0;
        box[0] = Math.min(box[0], x); box[1] = Math.min(box[1], y); box[2] = Math.max(box[2], x); box[3] = Math.max(box[3], y);
      }
      path.closePath();
    }
    out.push({ path, box });
    const shift = box[2] > Math.PI + .001 ? -W : box[0] < -Math.PI - .001 ? W : 0;
    if (shift) { // samma land en gång till vid andra kanten
      const copy = new Path2D();
      copy.addPath(path, new DOMMatrix([1, 0, 0, 1, shift, 0]));
      out.push({ path: copy, box: [box[0] + shift, box[1], box[2] + shift, box[3]] });
    }
  }
  return out;
}

export class WorldMap {
  constructor(canvas, onPlace) {
    this.c = canvas; this.ctx = canvas.getContext('2d'); this.onPlace = onPlace;
    this.fine = this.coarse = []; this.pins = []; this.answer = null;
    this.cx = 0; this.cy = (TOP + BOTTOM) / 2; this.zoom = 1; this.w = this.h = this.d = 1;
    new ResizeObserver(() => this.resize()).observe(canvas);
    this.input();
  }
  async load() {
    const r = await fetch('map.json');
    if (!r.ok) throw new Error('map.json ' + r.status);
    const data = await r.json();
    this.fine = countryPaths(data, 0); this.coarse = countryPaths(data, .002);
    this.draw();
  }
  get k() { return Math.min(this.w / W, this.h / H) * this.zoom; }
  get size() { // markörens radie; på TV ska den synas från soffan
    const s = Math.min(this.w, this.h);
    return this.big ? Math.max(12, s / 26) : Math.max(11, Math.min(20, s / 38));
  }
  resize() {
    const d = this.d = Math.min(2, devicePixelRatio || 1);
    this.w = this.c.clientWidth || 1; this.h = this.c.clientHeight || 1;
    this.c.width = this.w * d; this.c.height = this.h * d;
    if (this.fitted) this.fit(this.fitted); else this.move(0, 0);
    this.paint(); // direkt: ny storlek tömmer ytan, och annars blinkar kartan
  }
  move(dx, dy) {
    this.zoom = Math.min(MAX_ZOOM, Math.max(1, this.zoom));
    const hw = this.w / this.k / 2, hh = this.h / this.k / 2, mid = (TOP + BOTTOM) / 2;
    const clamp = (v, lo, hi, m) => lo > hi ? m : Math.min(hi, Math.max(lo, v));
    this.cx = clamp(this.cx - dx / this.k, hw - W / 2, W / 2 - hw, 0);
    this.cy = clamp(this.cy - dy / this.k, TOP + hh, BOTTOM - hh, mid);
    this.draw();
  }
  zoomAt(f, px = this.w / 2, py = this.h / 2) {
    this.fitted = null;
    const k0 = this.k, ox = px - this.w / 2, oy = py - this.h / 2;
    this.zoom = Math.min(MAX_ZOOM, Math.max(1, this.zoom * f));
    this.cx += ox / k0 - ox / this.k; this.cy += oy / k0 - oy / this.k;
    this.move(0, 0);
  }
  fit(points) { // tom lista = hela världen
    this.fitted = points;
    this.zoom = 1;
    if (points.length) {
      const xs = points.map(p => X(p.lon)), ys = points.map(p => Y(p.lat));
      const [x0, x1, y0, y1] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
      this.cx = (x0 + x1) / 2; this.cy = (y0 + y1) / 2;
      const pad = Math.max(110, this.size * 7.5); // plats för hela markören
      const k = Math.min(Math.max(60, this.w - pad) / Math.max(x1 - x0, .15), Math.max(60, this.h - pad) / Math.max(y1 - y0, .15));
      this.zoom = k / this.k;
    }
    this.move(0, 0);
  }
  toScreen(p, wrap = 0) { return [(X(p.lon) + wrap * W - this.cx) * this.k + this.w / 2, (Y(p.lat) - this.cy) * this.k + this.h / 2]; }
  toGeo(px, py) { return { lon: ((px - this.w / 2) / this.k + this.cx) / RAD, lat: latOf((py - this.h / 2) / this.k + this.cy) }; }
  place(px, py) {
    if (!this.onPlace) return;
    const { lon, lat } = this.toGeo(px, py);
    if (Math.abs(lon) > 180 || lat > 84 || lat < -60) return;
    this.onPlace({ lat: +lat.toFixed(4), lon: +lon.toFixed(4) });
  }
  input() {
    const c = this.c, down = new Map();
    let moved = false, start, grab; // grab: avståndet från fingret till markörens spets när man drar den
    const at = e => { const r = c.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top]; };
    c.onpointerdown = e => {
      c.setPointerCapture(e.pointerId);
      const p = at(e);
      moved = down.size > 0;
      grab = this.drag = null;
      if (!moved) {
        start = p;
        const pin = this.onPlace && this.pins[0], [x, y] = pin ? this.toScreen(pin) : [], r = this.size;
        if (pin && Math.abs(p[0] - x) < Math.max(24, r) && Math.abs(p[1] - (y - r * 1.5)) < Math.max(24, r * 1.5) + 6) grab = [x - p[0], y - p[1]];
      }
      down.set(e.pointerId, p);
      this.draw();
      this.cross = false;
    };
    c.onpointermove = e => {
      const a = down.get(e.pointerId);
      if (!a) return;
      const b = at(e), other = [...down].find(([id]) => id !== e.pointerId)?.[1];
      moved ||= Math.hypot(b[0] - start[0], b[1] - start[1]) > 10; // ett finger darrar lite även när man bara trycker
      down.set(e.pointerId, b);
      if (!moved) return;
      if (grab && !this.onPlace) grab = this.drag = null; // tiden gick ut
      if (grab) {
        const q = this.toGeo(Math.min(this.w, Math.max(0, b[0] + grab[0])), Math.min(this.h, Math.max(0, b[1] + grab[1])));
        this.drag = { lon: Math.min(180, Math.max(-180, q.lon)), lat: Math.min(83.9, Math.max(-59.9, q.lat)) };
        return this.draw();
      }
      this.fitted = null;
      if (other) {
        const d = p => Math.hypot(p[0] - other[0], p[1] - other[1]) || 1;
        this.zoomAt(d(b) / d(a), (b[0] + other[0]) / 2, (b[1] + other[1]) / 2);
        this.move((b[0] - a[0]) / 2, (b[1] - a[1]) / 2);
      } else this.move(b[0] - a[0], b[1] - a[1]);
    };
    c.onpointerup = e => {
      const { drag } = this;
      grab = this.drag = null;
      if (!down.delete(e.pointerId) || down.size) return;
      if (drag) this.place(...this.toScreen(drag)); else if (!moved) this.place(...at(e));
      this.draw();
    };
    c.onpointercancel = e => { down.delete(e.pointerId); grab = this.drag = null; this.draw(); };
    c.onwheel = e => { e.preventDefault(); this.zoomAt(Math.exp(-e.deltaY * .002), ...at(e)); };
    c.onkeydown = e => {
      const s = 40, go = { ArrowLeft: [s, 0], ArrowRight: [-s, 0], ArrowUp: [0, s], ArrowDown: [0, -s] }[e.key];
      if (go) { this.fitted = null; this.move(...go); }
      else if (e.key === '+') this.zoomAt(1.4);
      else if (e.key === '-') this.zoomAt(1 / 1.4);
      else if (e.key === 'Enter') this.place(this.w / 2, this.h / 2);
      else return;
      e.preventDefault(); this.cross = true; this.draw();
    };
  }
  draw() {
    if (this.queued) return;
    this.queued = true;
    requestAnimationFrame(() => { this.queued = false; this.paint(); });
  }
  paint() {
    const { ctx, w, h, k, cx, cy, d } = this;
    ctx.setTransform(d, 0, 0, d, 0, 0);
    ctx.fillStyle = '#a9d0d6'; ctx.fillRect(0, 0, w, h);
    ctx.setTransform(d * k, 0, 0, d * k, d * (w / 2 - cx * k), d * (h / 2 - cy * k));
    ctx.fillStyle = '#f7eed8'; ctx.strokeStyle = '#8c7651'; ctx.lineWidth = Math.max(1 / d, this.big ? this.h / 450 : Math.min(1.1, .45 + this.zoom * .06)) / k; ctx.lineJoin = 'round';
    ctx.save(); ctx.beginPath(); ctx.rect(-W / 2, -9, W, 18); ctx.clip();
    const hw = w / k / 2, hh = h / k / 2;
    for (const { path, box } of k < 400 ? this.coarse : this.fine) {
      if (box[0] > cx + hw || box[2] < cx - hw || box[1] > cy + hh || box[3] < cy - hh) continue;
      ctx.fill(path, 'evenodd'); ctx.stroke(path);
    }
    ctx.restore();
    ctx.setTransform(d, 0, 0, d, 0, 0);
    const { size } = this;
    if (this.answer) for (const p of this.pins) this.line(p, this.answer, size);
    for (const p of [...this.pins].sort((a, b) => b.lat - a.lat)) this.pin(this.drag && this.onPlace ? { ...p, ...this.drag } : p, size);
    this.labels(size);
    if (this.answer) this.target(this.answer, size);
    if (this.cross && this.onPlace) {
      ctx.strokeStyle = '#20262b'; ctx.lineWidth = 2; ctx.beginPath();
      ctx.moveTo(w / 2 - 12, h / 2); ctx.lineTo(w / 2 + 12, h / 2); ctx.moveTo(w / 2, h / 2 - 12); ctx.lineTo(w / 2, h / 2 + 12); ctx.stroke();
    }
  }
  line(p, a, size) {
    const { ctx } = this, wrap = a.lon - p.lon > 180 ? -1 : a.lon - p.lon < -180 ? 1 : 0; // kortaste vägen, även över datumlinjen
    ctx.save();
    const [l, t] = this.toScreen({ lat: 84, lon: -180 }), [r, b] = this.toScreen({ lat: -60, lon: 180 });
    ctx.beginPath(); ctx.rect(l, t, r - l, b - t); ctx.clip();
    ctx.strokeStyle = COLORS[p.n - 1]; ctx.lineWidth = size / 5; ctx.setLineDash([size / 2, size / 2.5]);
    ctx.beginPath(); ctx.moveTo(...this.toScreen(p)); ctx.lineTo(...this.toScreen(a, wrap));
    if (wrap) { ctx.moveTo(...this.toScreen(p, -wrap)); ctx.lineTo(...this.toScreen(a)); }
    ctx.stroke(); ctx.restore();
  }
  pin(p, r) {
    const { ctx } = this, [x, y] = this.toScreen(p), cy = y - r * 2;
    ctx.beginPath(); ctx.moveTo(x, y); ctx.arc(x, cy, r, Math.PI * .83, Math.PI * .17); ctx.closePath();
    ctx.fillStyle = COLORS[p.n - 1]; ctx.fill(); ctx.strokeStyle = '#fff'; ctx.lineWidth = 2; ctx.stroke();
    ctx.fillStyle = inkOn(p.n); ctx.font = `700 ${r * 1.2}px system-ui, sans-serif`; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillText(p.n, x, cy + 1);
  }
  // Namn vid markörerna, men bara där de får plats utan att täcka något. Listan visar alltid alla.
  labels(r) {
    const { ctx } = this;
    const taken = this.pins.map(p => { const [x, y] = this.toScreen(p); return [x - r, y - r * 3, r * 2, r * 3]; });
    if (this.answer) { const [x, y] = this.toScreen(this.answer); taken.push([x - r, y - r, r * 2, r * 2]); }
    ctx.font = `700 ${r * 1.2}px system-ui, sans-serif`; ctx.textAlign = 'left'; ctx.textBaseline = 'middle'; ctx.lineJoin = 'round';
    for (const p of this.pins) {
      if (!p.label) continue;
      const [px, py] = this.toScreen(p), w = ctx.measureText(p.label).width, h = r * 1.5, y = py - r * 2.75;
      const x = [px + r * 1.4, px - r * 1.4 - w].find(x => x > 2 && x + w < this.w - 2 &&
        !taken.some(b => x < b[0] + b[2] && b[0] < x + w && y < b[1] + b[3] && b[1] < y + h));
      if (x === undefined) continue;
      taken.push([x, y, w, h]);
      ctx.strokeStyle = '#fff'; ctx.lineWidth = r / 2.5; ctx.strokeText(p.label, x, y + h / 2);
      ctx.fillStyle = '#20262b'; ctx.fillText(p.label, x, y + h / 2);
    }
  }
  target(a, r) {
    const { ctx } = this, [x, y] = this.toScreen(a);
    for (const [f, c] of [[1.05, '#20262b'], [.88, '#fff'], [.6, '#d7263d'], [.25, '#fff']]) {
      ctx.beginPath(); ctx.arc(x, y, r * f, 0, 7); ctx.fillStyle = c; ctx.fill();
    }
  }
}
