// Tiny chart helpers: HTML/SVG, no dependencies. Numbers formatted pt-PT.
import { esc } from './md.js';
import { fmtT } from './replay.js';

export const nf = (v, d = 0) => Number(v).toLocaleString('pt-PT', { maximumFractionDigits: d, minimumFractionDigits: d });
const h = (html) => { const t = document.createElement('template'); t.innerHTML = html.trim(); return t.content.firstElementChild; };

/** Horizontal bars. items: [{label, value, color?, text?}] */
export function hbars(el, items, { max, unit = '', ref } = {}) {
  max = max || Math.max(...items.map((i) => i.value), ref ? ref.value : 0) || 1;
  const box = h(`<div class="hbars" role="list"></div>`);
  for (const it of items) {
    box.append(h(`<div class="hbar" role="listitem">
      <span class="hbar-label">${esc(it.label)}</span>
      <span class="hbar-track"><span class="hbar-fill" style="--w:${(100 * it.value) / max}%;${it.color ? `--c:${it.color}` : ''}"></span>
      ${ref ? `<span class="hbar-ref" style="left:${(100 * ref.value) / max}%" title="${esc(ref.label)}"></span>` : ''}</span>
      <span class="hbar-val">${esc(it.text ?? nf(it.value) + unit)}</span></div>`));
  }
  if (ref) box.append(h(`<p class="hbar-legend"><span class="hbar-ref-key"></span>${esc(ref.label)}</p>`));
  el.append(box);
  return box;
}

/**
 * Time-aligned rows sharing one axis and a cursor.
 * rows: [{label, values?, start?, dt?, max?, color?, marks?:[{t0,t1,title,color?}]}]
 */
export function timeline(el, { t0, t1, rows, onSeek, axisEvery = 120 }) {
  const span = t1 - t0, pct = (t) => (100 * (t - t0)) / span;
  const box = h(`<div class="tl" style="--cur:-10%"></div>`);
  for (const r of rows) {
    const lab = h(`<div class="tl-label">${esc(r.label)}</div>`);
    const tr = h(`<div class="tl-track"></div>`);
    if (r.values) {
      const v = r.values, mx = r.max || Math.max(1, ...v), n = v.length, x0 = (r.start - t0) / (r.dt || 1);
      let d = `M${x0},${mx}`;
      for (let i = 0; i < n; i++) d += `L${x0 + i},${mx - v[i]}`;
      d += `L${x0 + n},${mx}Z`;
      tr.append(h(`<svg viewBox="0 0 ${span / (r.dt || 1)} ${mx}" preserveAspectRatio="none" aria-hidden="true"><path d="${d}" fill="${r.color || 'currentColor'}"/></svg>`));
      tr.title = `máximo: ${nf(Math.max(...v))}`;
    }
    for (const m of r.marks || []) {
      const w = Math.max(0.35, pct(m.t1) - pct(m.t0));
      const mk = h(`<span class="tl-mark" style="left:${pct(m.t0)}%;width:${w}%;${m.color ? `--c:${m.color}` : ''}" title="${esc(m.title || '')}"></span>`);
      tr.append(mk);
    }
    box.append(lab, tr);
  }
  const axis = h(`<div class="tl-axis" aria-hidden="true"></div>`);
  for (let t = Math.ceil(t0 / axisEvery) * axisEvery; t <= t1; t += axisEvery) axis.append(h(`<span style="left:${pct(t)}%">${fmtT(t)}</span>`));
  box.append(h(`<div></div>`), axis);
  if (onSeek) {
    box.addEventListener('click', (e) => {
      const tr = e.target.closest('.tl-track, .tl-axis');
      if (!tr) return;
      const r = tr.getBoundingClientRect();
      onSeek(t0 + ((e.clientX - r.left) / r.width) * span);
    });
  }
  el.append(box);
  return { el: box, setCursor: (t) => box.style.setProperty('--cur', `${pct(t)}%`) };
}

/** Range rows: [{label, lo, hi, mid?, color?}] on a shared scale. */
export function ranges(el, rows, { unit = '', digits = 0 } = {}) {
  const lo = Math.min(0, ...rows.map((r) => r.lo)), hi = Math.max(...rows.map((r) => r.hi)) * 1.08 || 1;
  const p = (v) => (100 * (v - lo)) / (hi - lo);
  const box = h(`<div class="ranges"></div>`);
  for (const r of rows) {
    const txt = r.lo === r.hi ? nf(r.lo, digits) : `${nf(r.lo, digits)}–${nf(r.hi, digits)}`;
    box.append(h(`<div class="range-row"><span class="range-label">${esc(r.label)}</span>
      <span class="range-track"><span class="range-bar" style="left:${p(r.lo)}%;width:${Math.max(0.8, p(r.hi) - p(r.lo))}%;${r.color ? `--c:${r.color}` : ''}"></span>
      ${r.mid != null ? `<span class="range-mid" style="left:${p(r.mid)}%"></span>` : ''}</span>
      <span class="range-val">${txt}${esc(unit)}</span></div>`));
  }
  el.append(box);
  return box;
}

export { h };
