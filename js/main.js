import { prepareTracks, Replay, DEST_COLOR, fmtT } from './replay.js';
import { md, inline, esc } from './md.js';
import { hbars, timeline, ranges, nf, h } from './charts.js';

const fmtClock = (t) => `${fmtT(t)} · t = ${Math.floor(t)} s`;
const RM = matchMedia('(prefers-reduced-motion: reduce)').matches;
const $ = (s, r = document) => r.querySelector(s);
const getJSON = (u) => fetch(u).then((r) => (r.ok ? r.json() : Promise.reject(new Error(`${u}: HTTP ${r.status}`))));
const loadImage = (src) => new Promise((ok, ko) => { const i = new Image(); i.decoding = 'async'; i.onload = () => ok(i); i.onerror = ko; i.src = src; });

const ARM = { NW: 'NO', SE: 'SE', BRIDGE: 'Ponte', none: '(fora da imagem)' };
const ARM_LONG = { NW: 'Av. Emídio Navarro, noroeste (NO)', SE: 'Av. Emídio Navarro, sudeste (SE)', BRIDGE: 'Ponte de Santa Clara' };
const KIND_PT = { car: 'Ligeiros', van: 'Carrinhas e pesados', bus: 'Autocarros e Metrobus', moto: 'Motos e bicicletas', ped: 'Peões' };
const CLASS_PT = { 0: 'Peão', 1: 'Peão', 2: 'Bicicleta', 3: 'Ligeiro', 4: 'Carrinha', 5: 'Pesado', 8: 'Autocarro / Metrobus', 9: 'Mota' };
const XING_PT = {
  xing_NWexit: 'Saída NO', xing_NWentry: 'Entrada NO', xing_SEentry: 'Entrada SE', xing_SEexit: 'Saída SE',
  xing_BRentry: 'Entrada da ponte', xing_BRexit: 'Saída para a ponte', xing_busway_SE: 'Corredor do Metrobus (SE)', xing_busway_NW: 'Corredor do Metrobus (NO)',
};
const LANE_PT = {
  stop_N_L1_outer: 'Norte · via 1 (exterior)', stop_N_L2_middle: 'Norte · via 2', stop_N_L3_inner: 'Norte · via 3 (interior)',
  stop_W_O_outer: 'Topo oeste · exterior', stop_W_I_inner: 'Topo oeste · interior',
  stop_S_O_outer: 'Rio · via só para a ponte', stop_S_inner: 'Rio · faixa interior', stop_S_M_middle: 'Rio · via M', stop_S_I_inner: 'Rio · via I',
  stop_E_O_outer: 'Topo este · exterior', stop_E_I_inner: 'Topo este · interior',
  stop_box_W: 'Travessia NO do corredor', stop_box_E: 'Travessia SE do corredor',
};
const HEAD_TYPE_PT = { vehicle_3aspect: 'veículos (3 luzes)', pedestrian_2aspect: 'peões (provável)', unknown: 'tipo não legível' };
const ARM_LABELS = [
  { x: -27, y: 39, text: 'Av. Emídio Navarro (NO)' }, { x: -13, y: -31, text: 'Ponte de Santa Clara' }, { x: 36, y: -23, text: 'Av. Emídio Navarro (SE)' },
];
const VIEWS = { // per-finding animated view; unknown ids fall back on their prefix
  C1a: 'box', C1b: 'bus', C2a: 'solid', C2b: 'solid:inner->outer', C2c: 'solid:outer->inner', C3a: 'storage', C3b: 'ring',
  C1: 'box', C2: 'solid', C3: 'storage+ring', C4: 'signals', C5: 'peds', C6: 'notes:C6',
};
const STATUS = {
  ok: { label: 'Provado', note: 'Confirmado nos dados e nas imagens.' },
  part: { label: 'Parcialmente provado', note: 'Uma parte está confirmada; outra depende de juízo técnico.' },
  no: { label: 'Não provado · hipótese', note: 'Pensamos que isto pode acontecer, mas não o conseguimos provar com esta filmagem. Não é uma constatação.' },
};
const statusKey = (s) => {
  const n = String(s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');
  return /nao|not|refut/.test(n) ? 'no' : /parcial|partial/.test(n) ? 'part' : 'ok';
};

// ---- boot -------------------------------------------------------------------
const contentP = getJSON('content/pt.json').then((c) => ({ c, sample: false }))
  .catch(() => getJSON('content/pt.sample.json').then((c) => ({ c, sample: true })));
const zonesP = getJSON('data/zones.json');
const eventsP = getJSON('data/events.json');
const notesP = getJSON('data/notes.json');
const orthoP = loadImage('data/ortho.jpg');
const tracksP = getJSON('data/tracks.json');

const S = {}; // shared state: data, zones, ev, ortho, extent

initTheme();
document.addEventListener('click', (e) => { // in-page links into a closed <details> open it
  const a = e.target.closest('a[href^="#"]'), t = a && document.getElementById(a.getAttribute('href').slice(1));
  if (t && t.tagName === 'DETAILS') t.open = true;
});
contentP.then(renderContent).catch(fail('#constatacoes-lista'));
Promise.all([zonesP, eventsP, tracksP]).then(([z, ev, tj]) => { S.zones = z; S.ev = ev; S.extent = tj.extent; initFlows(); initSignals(); }).catch(fail('#fluxos-corpo'));
Promise.all([tracksP, zonesP, eventsP, orthoP, contentP]).then(([tj, z, ev, img, { c }]) => {
  S.extent = tj.extent; S.home = tj.analysed || tj.extent; S.ortho = img; S.zones = z; S.ev = ev;
  S.data = prepareTracks(tj, ev.tracks_time_offset_s);
  initHero();
  for (const f of c.findings || []) mountView(f);
  lazy($('#simulacao'), initSim);
  notesMap($('#mapa-problemas'), 'overview');
}).catch(fail('#hero-stage'));
checkPdf();

function fail(sel) {
  return (e) => {
    console.error(e);
    const el = $(sel);
    if (el) el.prepend(h(`<p class="error">Não foi possível carregar os dados (${esc(e.message)}). Recarregue a página.</p>`));
  };
}
function lazy(el, fn) {
  if (!('IntersectionObserver' in window)) return fn();
  const io = new IntersectionObserver((es) => { if (es.some((e) => e.isIntersecting)) { io.disconnect(); fn(); } }, { rootMargin: '600px' });
  io.observe(el);
}

// ---- theme ------------------------------------------------------------------
function initTheme() {
  const btn = $('#theme-toggle'), root = document.documentElement;
  const names = { auto: 'Tema: automático', light: 'Tema: claro', dark: 'Tema: escuro' };
  let mode = localStorage.getItem('theme') || 'auto';
  const apply = () => {
    if (mode === 'auto') delete root.dataset.theme; else root.dataset.theme = mode;
    btn.innerHTML = `<span class="tt-icon" aria-hidden="true">◐</span><span class="tt-text">${names[mode]}</span>`;
    btn.setAttribute('aria-label', `${names[mode]} (mudar)`); btn.title = names[mode];
  };
  btn.addEventListener('click', () => { mode = { auto: 'light', light: 'dark', dark: 'auto' }[mode]; localStorage.setItem('theme', mode); apply(); });
  apply();
}

// ---- text content -------------------------------------------------------------
function renderContent({ c, sample }) {
  S.content = c;
  const m = c.meta || {};
  document.title = m.title ? `${m.title} · ${m.location || ''}` : document.title;
  $('#title').textContent = m.title || '';
  $('#subtitle').textContent = m.subtitle || '';
  $('#meta-line').textContent = [m.location, m.footage, m.date].filter(Boolean).join(' · ');
  if (sample) $('#sample-banner').hidden = false;
  for (const el of document.querySelectorAll('.notice')) { el.textContent = m.notice || ''; el.hidden = !m.notice; }
  if (/^https?:\/\//.test(m.url || '')) $('#site-url').innerHTML = `Endereço: <a href="${esc(m.url)}">${esc(m.url)}</a>`;
  if (m.author) $('#autor').innerHTML = `Autor: ${esc(m.author)} · <a href="${esc(m.github)}" rel="author">GitHub</a> · <a href="${esc(m.x)}" rel="author">X (@andrepcg)</a>`;
  $('#fluxos-texto').innerHTML = md(c.flows_md);
  $('#faltaria-corpo').innerHTML = md(c.missing_md) || '<p class="placeholder">Em preparação.</p>';
  $('#resumo-corpo').innerHTML = (c.summary || []).map((p) => `<p>${inline(p)}</p>`).join('');

  const list = $('#constatacoes-lista'), toc = $('#constatacoes-indice');
  for (const f of c.findings || []) {
    const k = statusKey(f.status), st = STATUS[k];
    toc.append(h(`<li><a href="#f-${esc(f.id)}"><span class="dot s-${k}" aria-hidden="true"></span>${esc(f.title)}<span class="toc-status">${st.label}</span></a></li>`));
    const nums = (f.numbers || []).map((n) => `<div><dt>${esc(n.label)}</dt><dd>${esc(n.value)}</dd></div>`).join('');
    const media = (f.media || []).map(mediaHtml).join('');
    list.append(h(`<article class="finding s-${k}" id="f-${esc(f.id)}" aria-labelledby="ft-${esc(f.id)}">
      <header class="finding-head">
        <span class="badge s-${k}"><span class="badge-icon" aria-hidden="true"></span>${st.label}</span>
        <h3 id="ft-${esc(f.id)}">${esc(f.title)}</h3>
      </header>
      ${k === 'no' ? `<p class="hypo-note"><strong>Hipótese.</strong> ${st.note}</p>` : ''}
      ${k === 'part' ? `<p class="hypo-note part"><strong>Só em parte provado.</strong> O que não está provado é tratado como hipótese; veja os detalhes técnicos e <a href="#faltaria">o que faltaria para provar</a>.</p>` : ''}
      <p class="plain">${inline(f.plain || '')}</p>
      ${nums ? `<dl class="numbers">${nums}</dl>` : ''}
      <div class="view" data-finding="${esc(f.id)}"><p class="loading">A carregar a reprodução…</p></div>
      ${media ? `<div class="media">${media}</div>` : ''}
      <details class="tech"><summary>Detalhes técnicos <span class="muted">método, números, limites</span></summary>
        <div class="prose">${md(f.details_md)}
        ${(f.numbers || []).length ? `<h4>Números</h4><div class="table-wrap"><table><tbody>${(f.numbers || []).map((n) => `<tr><th scope="row">${esc(n.label)}</th><td>${esc(n.value)}</td></tr>`).join('')}</tbody></table></div>` : ''}
        ${f.limits_md ? `<h4>Limites</h4>${md(f.limits_md)}` : ''}
        <p class="muted small">Estado: ${st.label}. ${st.note} Referência interna: ${esc(f.id)}.</p></div>
      </details>
    </article>`));
  }

  $('#sim-texto').innerHTML = md(c.simulation_md);
  const rec = $('#recomendacoes-lista');
  const BASIS = { medido: 'Baseado em medições', modelo: 'Baseado no modelo', norma: 'Baseado em normas' };
  for (const r of c.recommendations || []) {
    rec.append(h(`<li class="rec"><span class="basis b-${esc(r.basis)}">${esc(BASIS[r.basis] || r.basis || '')}</span>
      <h3>${esc(r.title)}</h3><p>${inline(r.plain || '')}</p>
      ${r.details_md ? `<details class="tech"><summary>Fundamentação</summary><div class="prose">${md(r.details_md)}</div></details>` : ''}</li>`));
  }
  if (!(c.recommendations || []).length) rec.append(h(`<li class="placeholder">Recomendações em preparação.</li>`));

  $('#revisoes-corpo').innerHTML = (c.revisions || []).map((r) => `<h4>Versão ${esc(r.version)} · ${esc(r.date)}</h4><ul>${r.changes.map((x) => `<li>${inline(x)}</li>`).join('')}</ul>`).join('');
  $('#metodo-corpo').innerHTML = md(c.method_md) || '<p class="placeholder">Em preparação.</p>';
  $('#normas-corpo').innerHTML = md(c.standards_md) || '<p class="placeholder">Em preparação.</p>';
  $('#limites-corpo').innerHTML = md(c.limits_md) || (c.findings || []).filter((f) => f.limits_md)
    .map((f) => `<h4>${esc(f.title)}</h4>${md(f.limits_md)}`).join('') || '<p class="placeholder">Em preparação.</p>';
  $('#glossario-corpo').innerHTML = (c.glossary || []).length
    ? `<dl class="glossary">${c.glossary.map((g) => `<dt>${esc(g.term)}</dt><dd>${inline(g.def)}</dd>`).join('')}</dl>` : '<p class="placeholder">Em preparação.</p>';

  if (location.hash.length > 1 && !location.hash.startsWith('#t=')) document.getElementById(decodeURIComponent(location.hash.slice(1)))?.scrollIntoView();
}

function mediaHtml(m) {
  const cap = m.caption ? `<figcaption>${inline(m.caption)}</figcaption>` : '';
  if (m.type === 'video') {
    const poster = m.poster || m.src.replace(/\.mp4$/, '.jpg');
    return `<figure><video controls playsinline preload="none" poster="${esc(poster)}" src="${esc(m.src)}"></video>${cap}</figure>`;
  }
  return `<figure><a href="${esc(m.src)}" target="_blank" rel="noopener"><img src="${esc(m.src)}" alt="${esc(m.caption || '')}" loading="lazy" decoding="async"></a>${cap}</figure>`;
}

async function checkPdf() {
  const slots = document.querySelectorAll('.pdf-slot');
  const put = (html) => slots.forEach((el) => { el.innerHTML = html; });
  try {
    const r = await fetch('relatorio.pdf', { method: 'HEAD' });
    if (!r.ok) throw 0;
    const kb = +r.headers.get('content-length');
    put(`<a class="btn btn-strong" href="relatorio.pdf" download>Descarregar o relatório (PDF${kb ? `, ${nf(kb / 1e6, 1)} MB` : ''})</a>`);
  } catch { put('<span class="placeholder">Relatório em PDF em preparação.</span>'); }
}

// ---- replay helpers --------------------------------------------------------------
function makeReplay(canvas, o) {
  return new Replay(canvas, { data: S.data, ortho: S.ortho, extent: S.extent, zones: S.zones, heads: S.ev.signals.heads, armLabels: ARM_LABELS, ...o });
}

function playIcon(btn, playing) {
  btn.setAttribute('aria-pressed', playing);
  btn.setAttribute('aria-label', playing ? 'Pausa' : 'Reproduzir');
  btn.dataset.state = playing ? 'pause' : 'play';
}

/** Small replay with its own play button + clock, inside a finding. */
function mini(el, { view, aria, ...o }) {
  const wrap = h(`<div class="mini">
    <div class="stage"><canvas tabindex="0" role="img" aria-label="${esc(aria)}"></canvas></div>
    <div class="mini-bar"><button class="btn icon play" type="button"></button><span class="clock" aria-live="off"></span><span class="mini-status"></span></div>
  </div>`);
  el.append(wrap);
  const btn = $('.play', wrap), clock = $('.clock', wrap), status = $('.mini-status', wrap);
  const onTime = o.onTime;
  const r = makeReplay($('canvas', wrap), {
    view, ...o,
    onTime: (t) => { clock.textContent = fmtClock(t); onTime && onTime(t); },
    onState: (p) => playIcon(btn, p),
  });
  btn.addEventListener('click', () => r.toggle());
  playIcon(btn, false);
  clock.textContent = fmtClock(r.t);
  if (!RM) r.play();
  r.status = status;
  return r;
}

function label(g, r, lines, x = 10, y = 10) {
  const d = r.dpr, fs = 12 * d;
  if (y < 0) y = r.c.height / d + y - lines.length * 17 - 10;
  g.font = `600 ${fs}px system-ui, sans-serif`; g.textBaseline = 'top';
  const w = Math.max(...lines.map((l) => g.measureText(l).width)) + 16 * d;
  g.fillStyle = 'rgba(12,14,18,.78)'; g.fillRect(x * d, y * d, w, (lines.length * 17 + 10) * d);
  g.fillStyle = '#fff';
  lines.forEach((l, i) => g.fillText(l, x * d + 8 * d, y * d + (6 + i * 17) * d));
}

function polyPath(g, r, pts) { g.beginPath(); pts.forEach(([x, y], i) => (i ? g.lineTo(r.wx(x), r.wy(y)) : g.moveTo(r.wx(x), r.wy(y)))); g.closePath(); }

// ---- hero -------------------------------------------------------------------------
function initHero() {
  const stage = $('#hero-stage'), canvas = $('#hero-canvas'), d = S.data, ev = S.ev;
  stage.querySelector('.loading')?.remove();
  const play = $('#hero-play'), scrub = $('#hero-scrub'), clock = $('#hero-clock'), speed = $('#hero-speed'), count = $('#hero-count');
  let lastCount = -1;
  const r = makeReplay(canvas, {
    view: S.home,
    overlays: { lanes: $('#ov-lanes').checked, boxes: $('#ov-boxes').checked, solid: $('#ov-solid').checked, heads: $('#ov-heads').checked, labels: $('#ov-labels').checked },
    speed: +speed.value, trail: 3,
    onTime: (t) => {
      scrub.value = t; clock.textContent = fmtClock(t);
      if (Math.floor(t * 2) !== lastCount) { lastCount = Math.floor(t * 2); updateCount(); }
    },
    onState: (p) => playIcon(play, p),
    onPick: (tr) => {
      $('#pick-info').textContent = tr
        ? `${CLASS_PT[tr.c] || 'Objeto'}${tr.kind !== 'ped' ? ` · ${ARM[tr.o]} → ${ARM[tr.d]}` : ''} · trajeto n.º ${tr.id} · visível de ${fmtT(tr.t0)} a ${fmtT(tr.t1)}`
        : 'Toque num veículo ou peão para ver o percurso.';
    },
  });
  S.hero = r;
  playIcon(play, false);
  function updateCount() {
    let v = 0, p = 0;
    r.eachActive((tr) => (tr.kind === 'ped' ? p++ : v++));
    count.textContent = `Agora: ${v} veículos e ${p} peões na imagem`;
  }
  scrub.min = d.tStart; scrub.max = d.tEnd; scrub.step = 0.2;
  scrub.addEventListener('input', () => r.setTime(+scrub.value));
  play.addEventListener('click', () => r.toggle());
  speed.addEventListener('change', () => { r.speed = +speed.value; });
  for (const [id, name] of [['ov-lanes', 'lanes'], ['ov-boxes', 'boxes'], ['ov-solid', 'solid'], ['ov-heads', 'heads'], ['ov-labels', 'labels']]) {
    $('#' + id).addEventListener('change', (e) => r.setOverlay(name, e.target.checked));
  }
  const fo = $('#f-origin'), fd = $('#f-dest');
  const setOD = () => { r.filter.o = fo.value; r.filter.d = fd.value; r.draw(); updateCount(); };
  fo.addEventListener('change', setOD); fd.addEventListener('change', setOD);
  for (const cb of document.querySelectorAll('[name="kind"]')) {
    cb.addEventListener('change', () => { cb.checked ? r.filter.kinds.add(cb.value) : r.filter.kinds.delete(cb.value); r.draw(); updateCount(); });
  }
  $('#zoom-in').addEventListener('click', () => r.zoomBy(1.5));
  $('#zoom-out').addEventListener('click', () => r.zoomBy(1 / 1.5));
  $('#zoom-reset').addEventListener('click', () => r.resetView());
  $('#hero-link').addEventListener('click', async () => {
    const url = `${location.href.split('#')[0]}#t=${Math.round(r.t)}`;
    history.replaceState(null, '', url);
    try { await navigator.clipboard.writeText(url); $('#hero-link').textContent = 'Ligação copiada'; } catch { $('#hero-link').textContent = 'Ligação no endereço'; }
    setTimeout(() => { $('#hero-link').textContent = 'Ligação para este momento'; }, 2000);
  });

  // event ticks under the scrubber
  const ticks = $('#hero-ticks'), span = d.tEnd - d.tStart, pc = (t) => `${(100 * (t - d.tStart)) / span}%`;
  for (const b of ev.boxes.blocks) ticks.append(h(`<span class="tick t-block" style="left:${pc(b.t0)}" title="Veículo parado na travessia ${b.box === 'NW' ? 'NO' : 'SE'} do corredor (${fmtT(b.t0)})"></span>`));
  for (const b of ev.boxes.bus) ticks.append(h(`<span class="tick t-bus" style="left:${pc(b.t_isl0)}" title="Passagem do Metrobus (${fmtT(b.t_isl0)})"></span>`));

  const m = location.hash.match(/^#t=(\d+(\.\d+)?)/);
  r.setTime(m ? +m[1] : d.tStart);
  if (m) $('#reproducao').scrollIntoView();
  if (!RM) r.play();
}

// ---- per-finding views --------------------------------------------------------------
function mountView(f) {
  const el = document.querySelector(`.view[data-finding="${CSS.escape(f.id)}"]`);
  if (!el) return;
  el.innerHTML = '';
  const kind = VIEWS[f.id] || VIEWS[String(f.id).slice(0, 2)];
  if (!kind) { el.remove(); return; }
  for (const part of kind.split('+')) {
    const [name, arg] = part.split(':'), sub = h('<div class="subview"></div>');
    el.append(sub);
    try { ({ box: viewBox, bus: viewBus, solid: viewSolid, storage: viewStorage, ring: viewRing, signals: viewLink, peds: viewLink, notes: notesMap })[name](sub, arg, name); }
    catch (e) { console.error(e); sub.remove(); }
  }
}

function boxTimeline(el, r) {
  const ev = S.ev, d = S.data;
  const row = (box) => ev.boxes.blocks.filter((b) => b.box === box).map((b) => ({ t0: b.t0, t1: b.t1, title: `${fmtT(b.t0)}–${fmtT(b.t1)}: ligeiro parado ${nf(b.dur)} s` }));
  const tl = timeline(el, {
    t0: d.tStart, t1: d.tEnd,
    rows: [
      { label: 'Parado na travessia NO', marks: row('NW') },
      { label: 'Parado na travessia SE', marks: row('SE') },
      { label: 'Metrobus a passar', marks: ev.boxes.bus.map((b) => ({ t0: b.t_isl0, t1: b.t_isl1, color: 'var(--bus)', title: `Metrobus ${fmtT(b.t_isl0)} (sentido ${ARM[b.dir]})` })) },
    ],
    onSeek: (t) => { r.setLoop(null); r.setEmphasis(null); r.setTime(t); r.play(); },
  });
  tl.setCursor(r.t);
  el.append(h(`<p class="chart-note">Toque na linha do tempo para saltar para esse momento. Os 19 minutos completos, da esquerda para a direita.</p>`));
  return tl;
}

function viewBox(el) {
  const blocks = S.ev.boxes.blocks, ids = new Set(blocks.filter((b) => b.box === 'NW').map((b) => b.tid));
  const boxW = S.zones.busway.boxes.box_W.polygon;
  let tl;
  const r = mini(el, {
    view: { x0: -40, x1: 6, y0: -14, y1: 34 }, aria: 'Reprodução do bloqueio da travessia NO do corredor do Metrobus',
    t: 462, loop: [462, 515], overlays: { boxes: true }, speed: 1,
    onTime: (t) => tl && tl.setCursor(t),
    decorate: (g, r, t) => {
      const on = blocks.filter((b) => b.box === 'NW' && t >= b.t0 && t <= b.t1).length;
      if (on) {
        polyPath(g, r, boxW);
        g.fillStyle = `rgba(255,40,40,${0.35 + 0.25 * Math.sin(t * 6)})`; g.fill();
        g.lineWidth = 3 * r.dpr; g.strokeStyle = '#ff3b30'; g.stroke();
      }
      label(g, r, [on ? `Travessia do Metrobus bloqueada: ${on} parado${on > 1 ? 's' : ''}` : 'Travessia do Metrobus livre', `Tempo da filmagem ${fmtT(t)}`]);
    },
  });
  r.setEmphasis(ids, false);
  const bar = h(`<div class="view-actions"><button class="btn" type="button">Repetir o bloqueio (7:42–8:35)</button></div>`);
  bar.firstElementChild.addEventListener('click', () => { r.setEmphasis(ids, false); r.setLoop([462, 515]); r.play(); });
  el.append(bar);
  tl = boxTimeline(el, r);
}

function viewBus(el) {
  const bus = S.ev.boxes.bus;
  let tl;
  const r = mini(el, {
    view: { x0: -45, x1: 50, y0: -35, y1: 45 }, aria: 'Reprodução das passagens do Metrobus',
    t: bus[0].t0 - 2, loop: [bus[0].t0 - 2, bus[0].t1 + 2], overlays: { boxes: true },
    onTime: (t) => tl && tl.setCursor(t),
    decorate: (g, r, t) => {
      const b = bus.find((b) => t >= b.t0 - 2 && t <= b.t1 + 2);
      const blk = S.ev.boxes.blocks.filter((x) => t >= x.t0 && t <= x.t1).length;
      label(g, r, [b ? `Metrobus em passagem (sentido ${ARM[b.dir]})` : 'Sem Metrobus', blk ? `Travessia bloqueada: ${blk}` : 'Travessias livres']);
    },
  });
  r.setEmphasis(new Set(bus[0].tids), false);
  const bar = h(`<div class="view-actions" role="group" aria-label="Passagens do Metrobus"></div>`);
  bus.forEach((b, i) => {
    const btn = h(`<button class="btn" type="button">${i + 1}. ${fmtT(b.t_isl0)} → ${ARM[b.dir]}</button>`);
    btn.addEventListener('click', () => { r.setEmphasis(new Set(b.tids), false); r.setLoop([b.t0 - 2, b.t1 + 2]); r.play(); });
    bar.append(btn);
  });
  el.append(bar);
  tl = boxTimeline(el, r);
}

function viewSolid(el, dir) {
  const all = S.ev.solid.crossings.filter((c) => c.x != null).sort((a, b) => a.t - b.t);
  let list = dir ? all.filter((c) => c.dir === dir) : all, idx = -1, onlyIllegal = false;
  const active = () => (onlyIllegal ? list.filter((c) => !c.legal) : list);
  const sMax = 33, [d0, d1] = S.ev.solid.dashed_s;
  const r = mini(el, {
    view: { x0: -33, x1: 3, y0: -13, y1: 23 }, overlays: { solid: true },
    aria: 'Reprodução das travessias da linha contínua do lado do rio',
    t: list[0].t - 3, loop: dir ? [list[0].t - 4, list[0].t + 3] : null,
    decorate: (g, r, t) => {
      let legal = 0, illegal = 0;
      for (const c of list) {
        if (c.t > t) break;
        c.legal ? legal++ : illegal++;
        const age = t - c.t;
        if (age < 4) {
          const a = 1 - age / 4, rad = (6 + age * 10) * r.dpr;
          g.beginPath(); g.arc(r.wx(c.x), r.wy(c.y), rad, 0, 6.2832);
          g.lineWidth = 3 * r.dpr; g.strokeStyle = c.legal ? `rgba(61,220,132,${a})` : `rgba(255,59,48,${a})`; g.stroke();
        }
      }
      label(g, r, [`${dir === 'inner->outer' ? 'Do interior para a via da ponte' : dir ? 'Da via exterior para o interior' : 'Todas as travessias'}`,
        `Até ${fmtT(t)}: ${legal} no tracejado, ${illegal} na linha contínua`]);
    },
  });
  // stepper
  const step = h(`<div class="view-actions stepper">
    <button class="btn" type="button" data-d="-1">◀ Anterior</button>
    <button class="btn" type="button" data-d="1">Seguinte ▶</button>
    <label class="check"><input type="checkbox"> Só na linha contínua</label>
    <span class="step-info" aria-live="polite"></span></div>`);
  const info = $('.step-info', step);
  const go = (c) => {
    const a = active(); idx = a.indexOf(c);
    r.setEmphasis(new Set([c.tid]), true); r.setLoop([c.t - 4, c.t + 3]); r.play();
    info.textContent = `${idx + 1} de ${a.length} · ${fmtT(c.t)} · ${ARM[c.o || 'none']} → ${ARM[c.d || 'none']} · ${c.legal ? 'no troço tracejado (permitido)' : 'sobre a linha contínua'}`;
    for (const dot of strip.querySelectorAll('.sdot')) dot.classList.toggle('on', dot.__c === c);
  };
  step.addEventListener('click', (e) => {
    const b = e.target.closest('[data-d]'); if (!b) return;
    const a = active(); if (!a.length) return;
    go(a[(Math.max(-1, idx) + +b.dataset.d + a.length) % a.length]);
  });
  $('input', step).addEventListener('change', (e) => { onlyIllegal = e.target.checked; idx = -1; info.textContent = `${active().length} travessias`; });
  el.append(step);
  // strip chart along the line
  const strip = h(`<div class="strip" role="img" aria-label="Posição de cada travessia ao longo da linha">
    <span class="strip-dash" style="left:${(100 * d0) / sMax}%;width:${(100 * (d1 - d0)) / sMax}%"></span></div>`);
  const dirs = dir ? [dir] : ['outer->inner', 'inner->outer'];
  const rowName = { 'outer->inner': 'Exterior → interior', 'inner->outer': 'Interior → via da ponte' };
  dirs.forEach((dd, j) => {
    strip.append(h(`<span class="strip-row" style="top:${(j + 0.5) * (100 / dirs.length)}%">${rowName[dd]}</span>`));
    for (const c of list.filter((c) => c.dir === dd)) {
      const dot = h(`<span class="sdot ${c.legal ? 'legal' : 'illegal'}" style="left:${(100 * c.s) / sMax}%;top:calc(${(j + 0.5) * (100 / dirs.length)}% + ${((c.tid % 7) - 3) * 3}px)" title="${fmtT(c.t)} · s = ${nf(c.s, 1)} m"></span>`);
      dot.__c = c; strip.append(dot);
    }
  });
  strip.addEventListener('click', (e) => { const dt = e.target.closest('.sdot'); if (dt) go(dt.__c); });
  const axis = h(`<div class="strip-axis" aria-hidden="true">${[0, 5, 10, 15, 20, 25, 30].map((s) => `<span style="left:${(100 * s) / sMax}%">${s} m</span>`).join('')}</div>`);
  el.append(h(`<p class="chart-title">Onde cada condutor cruzou a linha, ao longo dos 32 m (a partir da travessia NO do corredor)</p>`), strip, axis,
    h(`<p class="chart-note"><span class="key k-dash"></span>troço tracejado (cruzamento permitido só de fora para dentro) <span class="key k-legal"></span>permitido <span class="key k-illegal"></span>sobre a linha contínua. Tolerância de 0,5 m nas pontas do tracejado.</p>`));
  info.textContent = `${list.length} travessias neste grupo. Use «Seguinte» para ver uma a uma.`;
}

function viewStorage(el) {
  const st = S.ev.storage;
  const items = [
    ['q_NW_exit_R', 'Saída NO (via direita)'], ['q_NW_exit_L', 'Saída NO (via esquerda)'], ['q_SE_exit', 'Saída SE'],
    ['q_BR_exit_R', 'Saída para a ponte (direita)'], ['q_BR_exit_L', 'Saída para a ponte (esquerda)'],
  ].filter(([k]) => st[k]);
  mini(el, {
    view: { x0: -30, x1: 34, y0: -24, y1: 42 }, overlays: { lanes: true }, aria: 'Distância entre a rotunda e as passadeiras das saídas',
    decorate: (g, r) => {
      g.font = `700 ${12 * r.dpr}px system-ui, sans-serif`; g.textBaseline = 'middle';
      for (const [k] of items) {
        const q = st[k], [a, b] = [q.line[0], q.line[q.line.length - 1]];
        g.beginPath(); g.moveTo(r.wx(a[0]), r.wy(a[1])); g.lineTo(r.wx(b[0]), r.wy(b[1]));
        g.lineWidth = 5 * r.dpr; g.strokeStyle = '#ffd400'; g.stroke();
        const txt = `${nf(q.storage_to_crossing_m, 1)} m`, x = r.wx(b[0]) + 8 * r.dpr, y = r.wy(b[1]);
        g.lineWidth = 4 * r.dpr; g.strokeStyle = 'rgba(0,0,0,.8)'; g.strokeText(txt, x, y); g.fillStyle = '#ffd400'; g.fillText(txt, x, y);
      }
      label(g, r, ['Amarelo: espaço entre o anel e a passadeira'], 10, -10);
    },
  });
  el.append(h(`<p class="chart-title">Espaço de espera antes da passadeira (metros)</p>`));
  hbars(el, items.map(([k, l]) => ({ label: l, value: st[k].storage_to_crossing_m, text: `${nf(st[k].storage_to_crossing_m, 1)} m` })),
    { ref: { value: 20, label: 'Recomendação técnica (InIR): pelo menos 20 m' }, max: 21 });
}

function viewRing(el) {
  const ring = S.ev.ring, sr = ring.series, d = S.data;
  const laneKeys = Object.keys(LANE_PT).filter((k) => sr[k]);
  const sO = S.zones.ring.lanes.S_O_outer?.polygon;
  let tl;
  const eps = ring.episodes.filter((e) => e.lane === 'S_O_outer' && e.dur >= 17);
  const r = mini(el, {
    view: { x0: -32, x1: 12, y0: -24, y1: 20 }, overlays: { lanes: true }, aria: 'Veículos parados nas vias da rotunda junto à saída para a ponte',
    t: eps[0] ? eps[0].t0 - 3 : d.tStart, speed: 2,
    onTime: (t) => tl && tl.setCursor(t),
    decorate: (g, r, t) => {
      const i = Math.floor(t) - ring.t0, n = sr.stop_S_O_outer?.[i] ?? 0, p = sr.ped_xing_BRexit?.[i] ?? 0;
      if (sO && n) { polyPath(g, r, sO); g.fillStyle = `rgba(255,149,0,${Math.min(0.65, 0.15 + n * 0.1)})`; g.fill(); }
      label(g, r, [`Parados na via para a ponte: ${n}`, `Peões na passadeira da ponte: ${p}`]);
    },
  });
  const bar = h(`<div class="view-actions" role="group" aria-label="Episódios de fila na via de saída para a ponte"></div>`);
  eps.forEach((e) => {
    const b = h(`<button class="btn" type="button">${fmtT(e.t0)} · ${nf(e.dur)} s · até ${e.max_standing}</button>`);
    b.addEventListener('click', () => { r.setLoop([e.t0 - 3, e.t0 + e.dur + 3]); r.play(); });
    bar.append(b);
  });
  el.append(h(`<p class="chart-title">Filas de 17 s ou mais na via só para a ponte (início · duração · máx. parados)</p>`), bar);
  const mx = Math.max(...laneKeys.map((k) => Math.max(...sr[k])));
  el.append(h(`<p class="chart-title">Veículos parados em cada via da rotunda, ao longo dos 19 minutos</p>`));
  tl = timeline(el, {
    t0: d.tStart, t1: d.tEnd,
    rows: [
      ...laneKeys.map((k) => ({ label: LANE_PT[k], values: sr[k], start: ring.t0, max: mx, color: k === 'stop_S_O_outer' ? 'var(--warn)' : k.includes('box') ? 'var(--bad)' : 'var(--ink-3)' })),
      { label: 'Peões na passadeira da ponte', values: sr.ped_xing_BRexit, start: ring.t0, color: 'var(--ok)' },
    ],
    onSeek: (t) => { r.setLoop(null); r.setTime(t); r.play(); },
  });
  tl.setCursor(r.t);
  el.append(h(`<p class="chart-note">Altura de cada faixa: veículos parados (escala comum, máximo ${mx}). Toque para saltar para esse momento.</p>`));
}

function viewLink(el, _arg, name) {
  const target = name === 'signals' ? ['#semaforos', 'Ver a vista do condutor na secção Semáforos'] : ['#fluxos', 'Ver os peões por passadeira na secção Fluxos'];
  el.append(h(`<p class="view-link"><a class="btn" href="${target[0]}">${target[1]} →</a></p>`));
}

// ---- static maps (SVG on the ortho) -------------------------------------------------------
const E = () => S.extent; // the background image's own extent (tracks.json)
const pts = (a) => a.map(([x, y]) => `${x},${-y}`).join(' ');
function mapSvg(view, inner, aria) {
  return `<svg class="map" viewBox="${view.x0} ${-view.y1} ${view.x1 - view.x0} ${view.y1 - view.y0}" role="img" aria-label="${esc(aria)}">
    <image href="data/ortho.jpg" x="${E().x0}" y="${-E().y1}" width="${E().x1 - E().x0}" height="${E().y1 - E().y0}" preserveAspectRatio="none"/>
    <rect x="${view.x0}" y="${-view.y1}" width="${view.x1 - view.x0}" height="${view.y1 - view.y0}" class="veil"/>${inner}</svg>`;
}

// ---- annotated maps (data/notes.json, scripts/dimensions.py): numbered notes, hover/focus links map <-> list ------
function notesMap(el, key) {
  if (!el) return;
  notesP.then((N) => {
    const set = N[key]; if (!set) { el.remove(); return; }
    const P = (p) => `${p[0]},${-p[1]}`;
    const shape = (s) => {
      if (s.type === 'poly') return `<polygon points="${s.pts.map(P).join(' ')}"/>`;
      const a = s.pts[0], b = s.pts[s.pts.length - 1], k = s.lpos ?? 0.5, m = [a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k];
      return `<polyline points="${s.pts.map(P).join(' ')}" class="${s.ghost ? 'ghost' : ''}"${s.arrows ? ' marker-start="url(#nm-a)" marker-end="url(#nm-a)"' : ''}/>` +
        (s.label && !s.ghost ? `<text class="nm-label" x="${m[0]}" y="${-m[1]}">${esc(s.label)}</text>` : '');
    };
    const defs = `<defs><marker id="nm-a" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="4" markerHeight="4" orient="auto-start-reverse"><path d="M0,0L10,5L0,10z" fill="context-stroke"/></marker></defs>`;
    const inner = defs + set.notes.map((n) => `<g class="nm lv-${n.level}" data-n="${n.n}">${n.shapes.map(shape).join('')}
      <g class="nm-pin" transform="translate(${n.at[0]},${-n.at[1]})" tabindex="0" role="button" aria-label="Nota ${n.n}: ${esc(n.title)}"><circle r="2.3"/><text dy=".85">${n.n}</text></g></g>`).join('');
    el.innerHTML = `<div class="notes-map">${mapSvg(set.view, inner, key === 'overview' ? 'Mapa com a localização de cada problema' : 'Mapa das dimensões da rotunda com notas numeradas')}
      <ol class="nm-list">${set.notes.map((n) => `<li data-n="${n.n}" tabindex="0" class="lv-${n.level}"><span class="nm-num">${n.n}</span><div><strong>${esc(n.title)}</strong>
        <p>${esc(n.text)}</p>${n.finding ? `<a href="#f-${esc(n.finding)}">Ver a constatação</a>` : ''}</div></li>`).join('')}</ol></div>`;
    const box = el.querySelector('.notes-map');
    const on = (n) => { box.classList.toggle('focus', !!n); box.querySelectorAll('[data-n]').forEach((x) => x.classList.toggle('on', x.dataset.n === n)); };
    box.querySelectorAll('[data-n]').forEach((x) => {
      x.addEventListener('mouseenter', () => on(x.dataset.n)); x.addEventListener('mouseleave', () => on(null));
      x.addEventListener('focusin', () => on(x.dataset.n)); x.addEventListener('focusout', () => on(null));
    });
    box.querySelectorAll('.nm-pin').forEach((p) => p.addEventListener('click', () => {
      const li = box.querySelector(`li[data-n="${p.parentNode.dataset.n}"]`); li.scrollIntoView({ block: 'nearest', behavior: 'smooth' }); li.focus({ preventScroll: true });
    }));
  }).catch((e) => { console.error(e); el.remove(); });
}

function initFlows() {
  const ev = S.ev, od = ev.od, el = $('#fluxos-corpo');
  el.querySelector('.loading')?.remove();
  const pairs = od.pairs.filter((p) => p.o !== p.d).sort((a, b) => b.n - a.n);
  const key = (p) => `${p.o}->${p.d}`;
  const w = (ph) => 0.5 + ph / 150;
  const paths = pairs.map((p) => {
    const g = ev.od_paths[key(p)]; if (!g) return '';
    const d = 'M' + g.xy.map(([x, y]) => `${x},${-y}`).join('L');
    return `<g class="flow" data-od="${key(p)}"><path d="${d}" class="flow-under" stroke-width="${w(p.per_hour) + 0.6}"/>
      <path d="${d}" class="flow-line" stroke="${DEST_COLOR[p.d]}" stroke-width="${w(p.per_hour)}"/>
      <path d="${d}" class="flow-dash" stroke-width="${w(p.per_hour) * 0.5}"/></g>`;
  }).join('');
  const lab = ARM_LABELS.map((a) => `<text x="${a.x}" y="${-a.y}" class="map-label">${esc(a.text)}</text>`).join('');
  el.append(h(`<div class="flows-grid">
    <figure class="flows-map">${mapSvg({ x0: -42, x1: 50, y0: -40, y1: 45 }, paths + lab, 'Percursos medianos por origem e destino; espessura proporcional ao volume')}
      <figcaption>Cada faixa é o percurso típico de um par origem → destino; a espessura é proporcional ao número de veículos por hora; os traços animados indicam o sentido.</figcaption></figure>
    <div><h3 class="h-small">Origem → destino (veículos por hora)</h3><ul class="od-legend"></ul></div></div>`));
  const leg = $('.od-legend', el), svg = $('.flows-map svg', el);
  for (const p of pairs) {
    const li = h(`<li><button type="button" class="od-item" data-od="${key(p)}"><span class="sw" style="background:${DEST_COLOR[p.d]}"></span>
      <span class="od-name">${ARM[p.o]} → ${ARM[p.d]}</span><span class="od-n">${nf(p.per_hour)}<small>/h</small></span>
      <span class="od-bar" style="--w:${(100 * p.per_hour) / pairs[0].per_hour}%;--c:${DEST_COLOR[p.d]}"></span></button></li>`);
    leg.append(li);
  }
  const hl = (k) => { svg.classList.toggle('has-hl', !!k); svg.querySelectorAll('.flow').forEach((g) => g.classList.toggle('hl', g.dataset.od === k)); };
  leg.addEventListener('pointerover', (e) => hl(e.target.closest('.od-item')?.dataset.od));
  leg.addEventListener('pointerleave', () => hl(null));
  leg.addEventListener('focusin', (e) => hl(e.target.closest('.od-item')?.dataset.od));
  leg.addEventListener('focusout', () => hl(null));
  leg.addEventListener('click', (e) => {
    const b = e.target.closest('.od-item'); if (!b || !S.hero) return;
    const [o, d] = b.dataset.od.split('->');
    $('#f-origin').value = o; $('#f-dest').value = d; $('#f-origin').dispatchEvent(new Event('change'));
    $('#reproducao').scrollIntoView({ behavior: RM ? 'auto' : 'smooth' });
  });
  leg.after(h(`<p class="chart-note">Toque num par para o ver isolado na reprodução. ${nf(od.minutes, 1)} min de filmagem convertidos em valores horários; os ${od.incomplete} trajetos incompletos (origem ou destino fora da imagem) contam só nas contagens por ramo. Inversões de marcha (mesmo ramo) não estão no mapa.</p>`));

  // per-arm counts
  const arms = $('#fluxos-ramos');
  hbars(arms, Object.entries(od.arms).flatMap(([a, v]) => [
    { label: `${ARM_LONG[a]} · entram`, value: v.in_h, text: `${nf(v.in_h)}/h`, color: 'var(--ink-2)' },
    { label: `${ARM_LONG[a]} · saem`, value: v.out_h, text: `${nf(v.out_h)}/h`, color: DEST_COLOR[a] },
  ]));
  const arm = ['NW', 'SE', 'BRIDGE'], cell = (o, d) => od.pairs.find((p) => p.o === o && p.d === d);
  $('#fluxos-matriz').innerHTML = `<div class="table-wrap"><table class="matrix"><caption>Matriz origem–destino: veículos contados em ${nf(od.minutes, 1)} min (e por hora)</caption>
    <thead><tr><th scope="col">De \\ Para</th>${arm.map((a) => `<th scope="col">${ARM[a]}</th>`).join('')}</tr></thead>
    <tbody>${arm.map((o) => `<tr><th scope="row">${ARM[o]}</th>${arm.map((d) => { const c = cell(o, d); return `<td>${c ? `${c.n} <small>(${nf(c.per_hour)}/h)</small>` : '–'}</td>`; }).join('')}</tr>`).join('')}</tbody></table></div>`;

  // pedestrians
  const peds = ev.peds.slice().sort((a, b) => b.per_hour - a.per_hour), mxp = peds[0].per_hour, z = S.zones.ped_crossings;
  const shapes = peds.map((p) => {
    const poly = z[p.crossing]?.polygon; if (!poly) return '';
    const cx = poly.reduce((s, q) => s + q[0], 0) / poly.length, cy = poly.reduce((s, q) => s + q[1], 0) / poly.length;
    return `<polygon points="${pts(poly)}" class="xing" style="--a:${0.25 + (0.75 * p.per_hour) / mxp}"/>
      <text x="${cx}" y="${-cy}" class="xing-label">${nf(p.per_hour)}</text>`;
  }).join('');
  $('#peoes-mapa').innerHTML = mapSvg({ x0: -42, x1: 50, y0: -30, y1: 45 }, shapes, 'Passadeiras coloridas pelo número de peões por hora');
  hbars($('#peoes-barras'), peds.map((p) => ({ label: XING_PT[p.crossing] || p.crossing, value: p.per_hour, text: `${nf(p.per_hour)}/h`, color: 'var(--ok)' })));
}

// ---- signals: driver's view -------------------------------------------------------------
function initSignals() {
  const sig = S.ev.signals, el = $('#semaforos-corpo');
  el.querySelector('.loading')?.remove();
  const ods = Object.keys(sig.cone).sort((a, b) => Math.max(...sig.cone[b].map((r) => r.n)) - Math.max(...sig.cone[a].map((r) => r.n)));
  const odName = (k) => k.split('->').map((a) => ARM[a]).join(' → ');
  el.append(h(`<div class="signals-grid">
    <figure class="signals-map"><div class="svg-host"></div>
      <figcaption><span class="key k-apply"></span>à vista e aplica-se a este percurso <span class="key k-other"></span>à vista mas não se aplica <span class="key k-out"></span>fora do campo de visão</figcaption></figure>
    <div class="signals-ctl">
      <label for="sig-od">Percurso</label>
      <select id="sig-od">${ods.map((k) => `<option value="${k}">${odName(k)}</option>`).join('')}</select>
      <label for="sig-s">Posição do condutor ao longo do percurso</label>
      <div class="row"><button class="btn icon play" id="sig-play" type="button"></button><input id="sig-s" type="range" min="0" step="1" value="0"></div>
      <div class="sig-readout" aria-live="polite">
        <div><span class="big" id="sig-n">–</span><span>semáforos à vista</span></div>
        <div><span class="big ok" id="sig-apply">–</span><span>aplicam-se a este condutor</span></div>
        <div><span class="big" id="sig-facing">–</span><span>virados para o condutor</span></div>
      </div>
      <p class="judgement"><span class="badge s-part"><span class="badge-icon" aria-hidden="true"></span>Juízo técnico</span>
        A contagem dos semáforos à vista é medida. <strong>Quais se aplicam a cada condutor e para onde estão virados é juízo nosso</strong>: as luzes e os pictogramas não são legíveis a partir do drone.</p>
    </div></div>`));
  const host = $('.svg-host', el), sel = $('#sig-od'), s = $('#sig-s'), playB = $('#sig-play');
  const view = { x0: -45, x1: 50, y0: -50, y1: 45 };
  const headsSvg = sig.heads.map((hd) => `<g class="head" data-id="${hd.id}"><circle cx="${hd.x}" cy="${-hd.y}" r="1.1"/><text x="${hd.x + 1.5}" y="${-hd.y + 0.6}">${hd.id}</text></g>`).join('');
  host.innerHTML = mapSvg(view, `<polyline class="sig-path" points=""/><path class="cone" d=""/>${headsSvg}<g class="driver"><circle r="1.6"/><path d="M0,-3.2 L1.5,0 L-1.5,0Z"/></g>`, 'Mapa dos 32 semáforos e campo de visão do condutor');
  const svg = $('svg', host), path = $('.sig-path', svg), cone = $('.cone', svg), drv = $('.driver', svg);
  const heads = new Map([...svg.querySelectorAll('.head')].map((g) => [g.dataset.id, g]));
  function render() {
    const rows = sig.cone[sel.value], r = rows[+s.value] || rows[0];
    path.setAttribute('points', rows.map((q) => `${q.x},${-q.y}`).join(' '));
    const b = (r.hdg * Math.PI) / 180, R = 60, a1 = b - (20 * Math.PI) / 180, a2 = b + (20 * Math.PI) / 180;
    const P = (a) => `${r.x + R * Math.sin(a)},${-(r.y + R * Math.cos(a))}`;
    cone.setAttribute('d', `M${r.x},${-r.y} L${P(a1)} A${R},${R} 0 0 1 ${P(a2)} Z`);
    drv.setAttribute('transform', `translate(${r.x},${-r.y}) rotate(${r.hdg})`);
    const ap = new Set(r.ids_apply), ot = new Set(r.ids_other), fc = new Set(r.ids_facing);
    for (const [id, g] of heads) g.setAttribute('class', `head ${ap.has(id) ? 'apply' : ot.has(id) ? 'other' : 'out'}${fc.has(id) ? ' facing' : ''}`);
    $('#sig-n').textContent = r.n; $('#sig-apply').textContent = r.apply; $('#sig-facing').textContent = r.facing;
    s.setAttribute('aria-valuetext', `${nf(r.s)} m: ${r.n} semáforos à vista, ${r.apply} aplicam-se`);
  }
  const reset = () => { s.max = sig.cone[sel.value].length - 1; const rows = sig.cone[sel.value]; s.value = rows.reduce((bi, q, i) => (q.n > rows[bi].n ? i : bi), 0); render(); };
  sel.addEventListener('change', reset); s.addEventListener('input', render);
  let timer = 0;
  const stop = () => { clearInterval(timer); timer = 0; playIcon(playB, false); };
  playB.addEventListener('click', () => {
    if (timer) return stop();
    if (+s.value >= +s.max) s.value = 0;
    playIcon(playB, true);
    timer = setInterval(() => { if (+s.value >= +s.max) return stop(); s.value = +s.value + 1; render(); }, RM ? 900 : 350);
  });
  playIcon(playB, false);
  reset();
  const tbl = sig.heads.map((hd) => `<tr><th scope="row">${hd.id}</th><td>${HEAD_TYPE_PT[hd.type] || hd.type}</td><td>${esc(hd.controls)}</td><td>${esc(hd.confidence || '')}</td><td>${hd.status === 'probable' ? 'provável' : 'confirmado'}</td></tr>`).join('');
  $('#semaforos-tabela').innerHTML = `<div class="table-wrap"><table><thead><tr><th>Semáforo</th><th>Tipo (visível)</th><th>Controla (juízo)</th><th>Confiança</th><th>Existência</th></tr></thead><tbody>${tbl}</tbody></table></div>
    <p class="small muted">Método: para cada percurso típico, de 5 em 5 m, contam-se os semáforos até 60 m à frente e a ±20° da direção de marcha (posição em planta, sem oclusões). «Aplica-se» = o percurso atravessa a linha de paragem atribuída a esse semáforo.</p>`;
}

// ---- simulation ---------------------------------------------------------------------------
async function initSim() {
  const el = $('#sim-corpo');
  let idx;
  try { idx = await getJSON('data/sim_index.json'); } catch { idx = null; }
  el.querySelector('.loading')?.remove();
  if (!Array.isArray(idx) || !idx.length) {
    el.append(h(`<div class="placeholder-box"><strong>Simulação em preparação.</strong> Os resultados do modelo aparecerão aqui (comparação com o tráfego real e entre variantes) quando estiverem prontos.</div>`));
    return;
  }
  const simMd = S.content?.simulation_md || '';
  const block = simMd.match(/<!-- SIM_INDEX_START -->([\s\S]*?)<!-- SIM_INDEX_END -->/);
  if (block && /em prepara/i.test(block[1])) $('#sim-texto').innerHTML = md(simMd.replace(block[0], '')); // results come from sim_index.json below
  const base = idx.find((s) => /base/i.test(s.scenario)) || idx[0];
  const variants = idx.filter((s) => s !== base);
  const changes = await getJSON('data/sim_changes.json').catch(() => null); // proposed physical changes per scenario
  const chOf = (sc) => changes?.scenarios?.[sc] || null;
  let showChanges = true;
  const cache = new Map();
  const load = (s) => {
    if (!cache.has(s.file)) cache.set(s.file, getJSON(s.file.startsWith('data/') ? s.file : `data/${s.file}`).then((j) => ({ j, d: prepareTracks(j, 0) })));
    return cache.get(s.file);
  };
  el.append(h(`<div class="sim-pair" id="sim-a"><h3 class="h-small">Real vs modelo (${esc(base.label_pt)})</h3><div class="pair"></div></div>`));
  el.append(h(`<div class="sim-pair" id="sim-b"><h3 class="h-small">Base vs variante</h3>
    <label class="inline">Variante <select id="sim-variant">${variants.map((v, i) => `<option value="${i}">${esc(v.label_pt)}</option>`).join('')}</select></label><div class="pair"></div></div>`));
  if (!variants.length) $('#sim-b').remove();

  /** Legend + "Mostrar alterações" toggle for the physical changes drawn in a scenario's player. */
  function changesKey(x, reps) {
    const f = x.changes.features || [], kinds = changes.legend || {};
    const items = Object.keys(kinds).filter((k) => f.some((o) => o.kind === k));
    const off = f.find((o) => o.outside && o.kind === 'crossing_new');
    const key = h(`<div class="changes-key">
      <p class="ck-head">${items.length ? `<label class="ck-toggle"><input type="checkbox"${showChanges ? ' checked' : ''}> Mostrar alterações</label>` : ''}
        <span class="ck-sum">${esc(x.changes.summary_pt || '')}</span></p>
      ${items.length ? `<ul class="ck-list">${items.map((k) => `<li><span class="chg chg-${esc(k)}" aria-hidden="true"></span>${esc(kinds[k])}</li>`).join('')}</ul>` : ''}
      ${off ? `<p class="muted small ck-note">${esc(off.label.split(',')[0])} fica fora da fotografia aérea: uma seta na margem da imagem indica a direção.</p>` : ''}
    </div>`);
    key.querySelector('input')?.addEventListener('change', (e) => { showChanges = e.target.checked; reps.forEach((r) => r.setOverlay('changes', showChanges)); });
    return key;
  }

  /** Two replays side by side; the left one drives, the right one follows on relative time. */
  async function pair(host, left, right) {
    host.innerHTML = '';
    const feats = (x) => x.changes?.features || [];
    const cols = [left, right].map((x) => h(`<div class="pair-col"><p class="pair-label">${esc(x.label)}</p><div class="stage"><canvas role="img" aria-label="${esc(x.label)}${feats(x).length ? `. Alterações desenhadas: ${esc(x.changes.summary_pt)}` : ''}"></canvas></div></div>`));
    host.append(...cols);
    const bar = h(`<div class="mini-bar pair-bar"><button class="btn icon play" type="button"></button><span class="clock"></span><span class="muted small">Os dois lados avançam com o mesmo relógio, a partir do início de cada um.</span></div>`);
    host.append(bar);
    const view = { x0: -52, x1: 62, y0: -48, y1: 62 }; // fits the set-back exit crossings of V1 (NW one is north of the video area)
    const ch = (x) => ({ changes: feats(x).length ? feats(x) : null, overlays: { changes: showChanges } });
    const R = makeReplay($('canvas', cols[1]), { data: right.data, view, trail: 2, ...ch(right) });
    const L = makeReplay($('canvas', cols[0]), {
      data: left.data, view, trail: 2, ...ch(left),
      onTime: (t) => {
        const rel = t - left.data.tStart, span = right.data.tEnd - right.data.tStart;
        R.setTime(right.data.tStart + (span > 0 ? rel % span : 0));
        $('.clock', bar).textContent = fmtT(rel);
      },
      onState: (p) => playIcon($('.play', bar), p),
    });
    $('.play', bar).addEventListener('click', () => L.toggle());
    playIcon($('.play', bar), false);
    if (right.variant && right.changes) host.append(changesKey(right, [L, R].filter((r) => r.changes)));
    for (const [x, c] of [[left, cols[0]], [right, cols[1]]]) {
      if (x.assumptions?.length) c.append(h(`<details class="tech"><summary>Pressupostos do modelo</summary><ul>${x.assumptions.map((a) => `<li>${inline(a)}</li>`).join('')}</ul></details>`));
    }
    L.setTime(left.data.tStart);
    if (!RM) L.play();
  }
  try {
    const b = await load(base);
    const bSide = { label: `Modelo: ${base.label_pt}`, data: b.d, assumptions: b.j.assumptions_pt, changes: chOf(base.scenario) };
    await pair($('#sim-a .pair'), { label: 'Real (filmagem)', data: S.data }, bSide);
    const showVariant = async () => {
      const v = variants[+$('#sim-variant').value], vd = await load(v);
      await pair($('#sim-b .pair'), bSide, { label: `Variante: ${v.label_pt}`, data: vd.d, assumptions: vd.j.assumptions_pt, changes: chOf(v.scenario), variant: true });
    };
    if (variants.length) { $('#sim-variant').addEventListener('change', showVariant); await showVariant(); }
  } catch (e) { console.error(e); el.append(h(`<p class="error">Não foi possível carregar as trajetórias simuladas.</p>`)); }

  // ranges per metric across scenarios
  const toRange = (v) => {
    if (typeof v === 'number') return [v, v];
    if (Array.isArray(v) && v.length >= 2) return [+v[0], +v[v.length - 1]];
    if (v && typeof v === 'object') {
      const lo = v.lo ?? v.min ?? v.p10 ?? v.low, hi = v.hi ?? v.max ?? v.p90 ?? v.high;
      if (lo != null && hi != null) return [+lo, +hi];
    }
    return null;
  };
  // key metrics only; every metric is in the table below. Titles from the index's own Portuguese labels.
  const KEY = ['box_stopped_s_per_h.NW', 'box_stopped_s_per_h.SE', 'standing_pct.S_O_outer', 'delay_s.NW->SE', 'metrobus_delay_s.mean', 'gridlock_runs'];
  const metrics = KEY.filter((k) => idx.some((s) => s.range?.[k]));
  const lab = (k) => { const r = idx.find((s) => s.range?.[k])?.range[k]; return r?.label_pt ? `${r.label_pt}${r.unit ? ` (${r.unit})` : ''}` : k.replace(/_/g, ' '); };
  const rc = h(`<div class="sim-ranges"><h3 class="h-small">Resultados por cenário (intervalos)</h3></div>`);
  for (const m of metrics) {
    const rows = idx.map((s) => { const r = toRange(s.range?.[m]); return r && { label: s.label_pt, lo: r[0], hi: r[1], color: s === base ? 'var(--ink-3)' : 'var(--accent)' }; }).filter(Boolean);
    if (!rows.length) continue;
    rc.append(h(`<p class="chart-title">${esc(lab(m))}</p>`));
    ranges(rc, rows, { digits: 1 });
  }
  const sumKeys = [...new Set(idx.flatMap((s) => Object.keys(s.summary || {})))];
  if (sumKeys.length) {
    rc.append(h(`<details class="tech"><summary>Tabela de resultados</summary><div class="table-wrap"><table><thead><tr><th>Cenário</th>${sumKeys.map((k) => `<th>${esc(lab(k))}</th>`).join('')}</tr></thead>
      <tbody>${idx.map((s) => `<tr><th scope="row">${esc(s.label_pt)}</th>${sumKeys.map((k) => `<td>${esc(typeof s.summary?.[k] === 'number' ? nf(s.summary[k], 1) : JSON.stringify(s.summary?.[k] ?? '–'))}</td>`).join('')}</tr>`).join('')}</tbody></table></div></details>`));
  }
  el.append(rc);
}
