// Canvas replay of tracked (or simulated) trajectories on the ortho.
// One shared requestAnimationFrame loop drives every visible, playing instance.

export const KIND = { 0: 'ped', 1: 'ped', 2: 'moto', 3: 'car', 4: 'van', 5: 'van', 8: 'bus', 9: 'moto' };
const SIZE = { 2: [1.8, 0.6], 3: [4.5, 1.85], 4: [5.3, 2.0], 5: [8, 2.5], 8: [12, 2.55], 9: [2.1, 0.8] };
export const DEST_COLOR = { NW: '#ffc23d', SE: '#4cc9f0', BRIDGE: '#f15bb5', none: '#d9d4c7' };
const PED_COLOR = '#ffffff';

/** Parse a tracks.json-shaped object into typed arrays + 1 s activity buckets. */
export function prepareTracks(json, offset = 0) {
  const dt = json.dt, u = json.unit_m;
  let tStart = Infinity, tEnd = -Infinity;
  const tracks = json.tracks.map((tr) => {
    const n = tr.x.length, x = new Float32Array(n), y = new Float32Array(n), h = new Float32Array(n);
    for (let i = 0; i < n; i++) { x[i] = tr.x[i] * u; y[i] = tr.y[i] * u; }
    let last = NaN, first = -1;
    for (let i = 0; i < n; i++) {
      const a = Math.max(0, i - 3), b = Math.min(n - 1, i + 3);
      const dx = x[b] - x[a], dy = y[b] - y[a];
      if (dx * dx + dy * dy > 0.36) { last = Math.atan2(dy, dx); if (first < 0) first = i; }
      h[i] = last;
    }
    for (let i = 0; i < first; i++) h[i] = h[first];
    if (first < 0) h.fill(0);
    const t0 = tr.t0 + offset, t1 = t0 + (n - 1) * dt;
    tStart = Math.min(tStart, t0); tEnd = Math.max(tEnd, t1);
    return { id: tr.id, c: tr.c, kind: KIND[tr.c] || 'car', o: tr.o || 'none', d: tr.d || 'none', t0, t1, n, x, y, h };
  });
  const nb = Math.ceil(tEnd - tStart) + 1, lists = Array.from({ length: nb }, () => []);
  tracks.forEach((tr, k) => {
    for (let b = Math.floor(tr.t0 - tStart); b <= Math.floor(tr.t1 - tStart); b++) lists[b].push(k);
  });
  const byId = new Map(tracks.map((t) => [t.id, t]));
  return { dt, tStart, tEnd, tracks, byId, buckets: lists.map((a) => Int32Array.from(a)) };
}

// ---- shared ticker -------------------------------------------------------
const live = new Set();
let raf = 0, last = 0;
function tick(now) {
  const step = Math.min(0.1, (now - last) / 1000); last = now;
  let any = false;
  for (const r of live) if (r.playing) { any = true; if (r.visible) r.advance(step); }
  raf = any ? requestAnimationFrame(tick) : 0;
}
function wake() { if (!raf) { last = performance.now(); raf = requestAnimationFrame(tick); } }

const io = 'IntersectionObserver' in window ? new IntersectionObserver((es) => {
  for (const e of es) { const r = e.target.__replay; if (r) { r.visible = e.isIntersecting; if (r.visible) { r.dirty && r.renderBg(); r.draw(); } } }
}, { rootMargin: '120px' }) : null;

export class Replay {
  constructor(canvas, o) {
    this.c = canvas; this.ctx = canvas.getContext('2d', { alpha: false });
    this.data = o.data; this.ortho = o.ortho; this.ext = o.extent; this.zones = o.zones; this.heads = o.heads || [];
    this.home = o.view || { x0: this.ext.x0, x1: this.ext.x1, y0: this.ext.y0, y1: this.ext.y1 };
    this.t = Math.max(this.data.tStart, Math.min(this.data.tEnd, o.t ?? this.data.tStart)); this.speed = o.speed || 1; this.loop = o.loop || null;
    this.playing = false; this.visible = !io;
    this.overlays = { lanes: false, boxes: false, solid: false, heads: false, labels: false, ...o.overlays };
    this.filter = { kinds: new Set(['car', 'van', 'bus', 'moto', 'ped']), o: '*', d: '*' };
    this.trail = o.trail ?? 3; this.veil = o.veil ?? 0.22;
    this.decorate = o.decorate; this.onTime = o.onTime; this.onState = o.onState; this.onPick = o.onPick;
    this.emph = null; this.dimOthers = false; this.armLabels = o.armLabels || null;
    this.zoom = 1; this.cx = (this.home.x0 + this.home.x1) / 2; this.cy = (this.home.y0 + this.home.y1) / 2;
    this.bg = document.createElement('canvas');
    canvas.__replay = this; live.add(this);
    canvas.style.aspectRatio = `${this.home.x1 - this.home.x0} / ${this.home.y1 - this.home.y0}`;
    new ResizeObserver(() => this.resize()).observe(canvas);
    io && io.observe(canvas);
    this.bindPointer();
    this.resize();
  }

  // ---- geometry ----
  resize() {
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const w = Math.round(this.c.clientWidth * dpr), h = Math.round(this.c.clientHeight * dpr);
    if (!w || !h) return;
    if (w !== this.c.width || h !== this.c.height) { this.c.width = this.bg.width = w; this.c.height = this.bg.height = h; }
    this.dpr = dpr;
    this.fitK = Math.min(w / (this.home.x1 - this.home.x0), h / (this.home.y1 - this.home.y0));
    this.renderBg(); this.draw();
  }
  get k() { return this.fitK * this.zoom; }
  wx(x) { return (x - this.cx) * this.k + this.c.width / 2; }
  wy(y) { return (this.cy - y) * this.k + this.c.height / 2; }
  toWorld(px, py) { return [(px - this.c.width / 2) / this.k + this.cx, this.cy - (py - this.c.height / 2) / this.k]; }

  zoomBy(f) { this.zoom = Math.max(1, Math.min(6, this.zoom * f)); this.clampCentre(); this.c.style.touchAction = this.zoom > 1 ? 'none' : ''; this.renderBg(); this.draw(); }
  resetView() { this.zoom = 1; this.cx = (this.home.x0 + this.home.x1) / 2; this.cy = (this.home.y0 + this.home.y1) / 2; this.zoomBy(1); }
  clampCentre() {
    const e = this.ext;
    this.cx = Math.max(e.x0, Math.min(e.x1, this.cx)); this.cy = Math.max(e.y0, Math.min(e.y1, this.cy));
  }

  bindPointer() {
    let drag = null;
    this.c.addEventListener('pointerdown', (e) => {
      drag = { x: e.clientX, y: e.clientY, cx: this.cx, cy: this.cy, moved: false };
      if (this.zoom > 1) this.c.setPointerCapture(e.pointerId);
    });
    this.c.addEventListener('pointermove', (e) => {
      if (!drag || this.zoom <= 1) return;
      const dx = (e.clientX - drag.x) * this.dpr / this.k, dy = (e.clientY - drag.y) * this.dpr / this.k;
      if (Math.abs(dx) + Math.abs(dy) > 0.3) drag.moved = true;
      this.cx = drag.cx - dx; this.cy = drag.cy + dy; this.clampCentre(); this.renderBg(); this.draw();
    });
    this.c.addEventListener('pointerup', (e) => {
      if (drag && !drag.moved && this.onPick) {
        const r = this.c.getBoundingClientRect();
        this.onPick(this.pick(...this.toWorld((e.clientX - r.left) * this.dpr, (e.clientY - r.top) * this.dpr)));
      }
      drag = null;
    });
    this.c.addEventListener('keydown', (e) => {
      if (e.key === ' ' || e.key === 'k') { e.preventDefault(); this.toggle(); }
      else if (e.key === 'ArrowRight') { e.preventDefault(); this.setTime(this.t + 5); }
      else if (e.key === 'ArrowLeft') { e.preventDefault(); this.setTime(this.t - 5); }
    });
  }

  pick(x, y) {
    let best = null, bd = 16; // 4 m
    this.eachActive((tr, px, py) => { const d = (px - x) ** 2 + (py - y) ** 2; if (d < bd) { bd = d; best = tr; } });
    return best;
  }

  // ---- time ----
  setTime(t) {
    const d = this.data;
    this.t = Math.max(d.tStart, Math.min(d.tEnd, t));
    this.draw(); this.onTime && this.onTime(this.t);
  }
  advance(step) {
    let t = this.t + step * this.speed;
    if (this.loop && t > this.loop[1]) t = this.loop[0];
    if (t > this.data.tEnd) t = this.data.tStart;
    this.t = t; this.draw(); this.onTime && this.onTime(t);
  }
  play() { this.playing = true; wake(); this.onState && this.onState(true); }
  pause() { this.playing = false; this.onState && this.onState(false); }
  toggle() { this.playing ? this.pause() : this.play(); }
  setLoop(l) { this.loop = l; if (l) this.setTime(l[0]); }
  setOverlay(name, on) { this.overlays[name] = on; this.renderBg(); this.draw(); }
  setEmphasis(ids, dim = true) { this.emph = ids && ids.size ? ids : null; this.dimOthers = dim && !!this.emph; this.draw(); }

  visibleTrack(tr) {
    const f = this.filter;
    if (!f.kinds.has(tr.kind)) return false;
    if (tr.kind === 'ped') return f.o === '*' && f.d === '*';
    return (f.o === '*' || f.o === tr.o) && (f.d === '*' || f.d === tr.d);
  }

  /** Call fn(track, x, y, heading, i) for every filtered track present at this.t (no allocation). */
  eachActive(fn) {
    const d = this.data, t = this.t, b = d.buckets[Math.floor(t - d.tStart)];
    if (!b) return;
    for (let j = 0; j < b.length; j++) {
      const tr = d.tracks[b[j]];
      if (t < tr.t0 || t > tr.t1 || !this.visibleTrack(tr)) continue;
      const f = (t - tr.t0) / d.dt, i = Math.min(tr.n - 2, Math.floor(f)), a = f - i;
      if (i < 0) continue;
      const x = tr.x[i] + (tr.x[i + 1] - tr.x[i]) * a, y = tr.y[i] + (tr.y[i + 1] - tr.y[i]) * a;
      let dh = tr.h[i + 1] - tr.h[i];
      if (dh > Math.PI) dh -= 2 * Math.PI; else if (dh < -Math.PI) dh += 2 * Math.PI;
      fn(tr, x, y, tr.h[i] + dh * a, i);
    }
  }

  // ---- drawing ----
  renderBg() {
    if (!this.visible && io) { this.dirty = true; return; }
    this.dirty = false;
    const g = this.bg.getContext('2d'), e = this.ext, W = this.bg.width, H = this.bg.height;
    g.setTransform(1, 0, 0, 1, 0, 0);
    g.fillStyle = '#20242a'; g.fillRect(0, 0, W, H);
    if (this.ortho && this.ortho.complete) {
      g.imageSmoothingQuality = 'high';
      g.drawImage(this.ortho, this.wx(e.x0), this.wy(e.y1), (e.x1 - e.x0) * this.k, (e.y1 - e.y0) * this.k);
    }
    if (this.veil) { g.fillStyle = `rgba(10,12,16,${this.veil})`; g.fillRect(0, 0, W, H); }
    const z = this.zones, ov = this.overlays;
    if (z && ov.lanes) this.drawLanes(g);
    if (z && ov.boxes) this.drawBoxes(g);
    if (z && ov.solid) this.drawSolid(g);
    if (ov.heads) this.drawHeads(g);
    if (ov.labels && this.armLabels) this.drawArmLabels(g);
  }

  poly(g, pts, close = true) {
    g.beginPath();
    pts.forEach(([x, y], i) => (i ? g.lineTo(this.wx(x), this.wy(y)) : g.moveTo(this.wx(x), this.wy(y))));
    if (close) g.closePath();
  }
  px(m, min = 1) { return Math.max(min * this.dpr, m * this.k); }

  drawLanes(g) {
    const z = this.zones, mk = z.markings;
    let n = 0;
    for (const lane of Object.values(z.ring.lanes)) {
      this.poly(g, lane.polygon); g.fillStyle = n++ % 2 ? 'rgba(120,200,255,.13)' : 'rgba(255,255,255,.08)'; g.fill();
    }
    for (const c of Object.values(z.ped_crossings)) {
      this.poly(g, c.polygon); g.fillStyle = 'rgba(255,255,255,.16)'; g.fill();
      g.setLineDash([3 * this.dpr, 3 * this.dpr]); g.strokeStyle = 'rgba(255,255,255,.7)'; g.lineWidth = this.dpr; g.stroke(); g.setLineDash([]);
    }
    const L = z.lines, line = (name) => L[name] && this.poly(g, L[name].line, false);
    g.lineCap = 'round';
    g.strokeStyle = '#9ee7ff'; g.lineWidth = this.px(0.15, 1.2);
    for (const nm of [...mk.dashed_lines, ...mk.double_dashed_lines]) {
      const segs = L[nm] && L[nm].dashes;
      if (segs && segs.length > 1) for (const s of segs) { this.poly(g, s, false); g.stroke(); }
      else { g.setLineDash([this.px(1.5, 3), this.px(1.5, 3)]); line(nm); g.stroke(); g.setLineDash([]); }
    }
    g.strokeStyle = '#ffffff'; g.lineWidth = this.px(0.15, 1.5);
    for (const nm of mk.solid_lines) { line(nm); g.stroke(); }
    g.lineWidth = this.px(0.5, 2.5);
    for (const nm of mk.stop_lines) { line(nm); g.stroke(); }
    g.setLineDash([this.px(0.6, 2), this.px(0.6, 2)]);
    for (const nm of mk.giveway_lines) { line(nm); g.stroke(); }
    g.setLineDash([]);
  }

  drawBoxes(g) {
    const b = this.zones.busway;
    for (const s of Object.values(b.surface)) { this.poly(g, s.polygon); g.fillStyle = 'rgba(214,48,49,.22)'; g.fill(); }
    for (const s of Object.values(b.boxes)) {
      this.poly(g, s.polygon); g.fillStyle = 'rgba(255,70,70,.35)'; g.fill();
      g.strokeStyle = '#ff6b6b'; g.lineWidth = 2 * this.dpr; g.stroke();
    }
  }

  drawSolid(g) {
    const L = this.zones.lines;
    g.lineCap = 'round';
    this.poly(g, L.solid_S_river.line, false);
    g.strokeStyle = 'rgba(0,0,0,.55)'; g.lineWidth = this.px(0.6, 5); g.stroke();
    g.strokeStyle = '#ffd400'; g.lineWidth = this.px(0.35, 3); g.stroke();
    g.strokeStyle = '#3ddc84'; g.lineWidth = this.px(0.35, 3);
    for (const s of L.dash_S_river_mixed.dashes) { this.poly(g, s, false); g.stroke(); }
  }

  drawHeads(g) {
    const r = Math.max(3.5 * this.dpr, 0.9 * this.k);
    g.font = `600 ${Math.round(10 * this.dpr)}px system-ui, sans-serif`; g.textBaseline = 'middle';
    for (const h of this.heads) {
      g.beginPath(); g.arc(this.wx(h.x), this.wy(h.y), r, 0, 7);
      g.fillStyle = h.type === 'vehicle_3aspect' ? '#ff3b30' : h.type === 'pedestrian_2aspect' ? '#34c759' : '#a1a1aa';
      g.fill(); g.lineWidth = 1.5 * this.dpr; g.strokeStyle = '#111'; g.stroke();
      if (this.k > 9 * this.dpr) { g.fillStyle = '#fff'; g.strokeStyle = 'rgba(0,0,0,.8)'; g.lineWidth = 3 * this.dpr; g.strokeText(h.id, this.wx(h.x) + r + 2, this.wy(h.y)); g.fillText(h.id, this.wx(h.x) + r + 2, this.wy(h.y)); }
    }
  }

  drawArmLabels(g) {
    g.font = `600 ${Math.round(12 * this.dpr)}px system-ui, sans-serif`; g.textBaseline = 'middle'; g.textAlign = 'center';
    const pad = 6 * this.dpr, W = this.bg.width, H = this.bg.height;
    for (const { x, y, text } of this.armLabels) {
      const hw = g.measureText(text).width / 2;
      const px = Math.max(hw + pad, Math.min(W - hw - pad, this.wx(x))), py = Math.max(pad * 2, Math.min(H - pad * 2, this.wy(y)));
      g.lineWidth = 4 * this.dpr; g.strokeStyle = 'rgba(0,0,0,.75)'; g.strokeText(text, px, py);
      g.fillStyle = '#fff'; g.fillText(text, px, py);
    }
    g.textAlign = 'start';
  }

  draw() {
    if (!this.visible || !this.c.width) return;
    const g = this.ctx, d = this.data, k = this.k, dpr = this.dpr, t = this.t;
    g.setTransform(1, 0, 0, 1, 0, 0);
    g.drawImage(this.bg, 0, 0);
    const trailN = Math.round(this.trail / d.dt), emph = this.emph, dim = this.dimOthers;
    // trails
    g.lineWidth = Math.max(1.2 * dpr, 0.5 * k); g.lineCap = 'round'; g.lineJoin = 'round';
    this.eachActive((tr, x, y, h, i) => {
      if (tr.kind === 'ped' || trailN < 1) return;
      g.globalAlpha = dim && !emph.has(tr.id) ? 0.12 : 0.45;
      g.strokeStyle = DEST_COLOR[tr.d];
      g.beginPath(); g.moveTo(this.wx(x), this.wy(y));
      for (let j = i; j >= Math.max(0, i - trailN); j--) g.lineTo(this.wx(tr.x[j]), this.wy(tr.y[j]));
      g.stroke();
    });
    g.globalAlpha = 1;
    // pedestrians (one batched path)
    const pr = Math.max(1.8 * dpr, 0.4 * k);
    g.beginPath();
    this.eachActive((tr, x, y) => {
      if (tr.kind !== 'ped' || (dim && !emph.has(tr.id))) return;
      g.moveTo(this.wx(x) + pr, this.wy(y)); g.arc(this.wx(x), this.wy(y), pr, 0, 6.2832);
    });
    g.fillStyle = PED_COLOR; g.fill(); g.lineWidth = dpr * 0.8; g.strokeStyle = 'rgba(0,0,0,.7)'; g.stroke();
    // vehicles
    this.eachActive((tr, x, y, h) => {
      if (tr.kind === 'ped') return;
      const s = SIZE[tr.c] || SIZE[3], L = Math.max(s[0] * k, 5 * dpr), W = Math.max(s[1] * k, 2.5 * dpr);
      const faded = dim && !emph.has(tr.id);
      g.globalAlpha = faded ? 0.3 : 1;
      g.setTransform(1, 0, 0, 1, this.wx(x), this.wy(y)); g.rotate(-h);
      g.fillStyle = DEST_COLOR[tr.d]; g.fillRect(-L / 2, -W / 2, L, W);
      g.fillStyle = 'rgba(0,0,0,.45)'; g.fillRect(L * 0.12, -W / 2 + W * 0.15, L * 0.14, W * 0.7); // windscreen = front
      g.lineWidth = (tr.c === 8 ? 2 : 1) * dpr; g.strokeStyle = tr.c === 8 ? '#fff' : 'rgba(0,0,0,.75)'; g.strokeRect(-L / 2, -W / 2, L, W);
      if (emph && emph.has(tr.id)) { g.lineWidth = 2.5 * dpr; g.strokeStyle = '#fff'; g.strokeRect(-L / 2 - 3 * dpr, -W / 2 - 3 * dpr, L + 6 * dpr, W + 6 * dpr); }
      g.setTransform(1, 0, 0, 1, 0, 0);
    });
    g.globalAlpha = 1;
    if (this.decorate) this.decorate(g, this, t);
  }
}

/** Format footage seconds as m:ss. */
export const fmtT = (t) => `${Math.floor(t / 60)}:${String(Math.floor(t % 60)).padStart(2, '0')}`;
