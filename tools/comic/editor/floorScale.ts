import { existsSync, readFileSync, statSync } from 'node:fs';
import { POSES, heightCm, loadCharacterSizes, silhouettePath, silhouetteRef, type CharacterSize } from '../characterSizes';
import { SIZES_BASE } from './characterSizes';
import { join } from 'node:path';
import { writeFileAtomic } from '../fsutil';
import { FLOOR_MATH, isCalibrated, scaleSidecar, validateScale, type FloorScale, type Pt } from '../floorScale';
import { PanelError } from './panelEditor';
import { LOCATION_DIR, assetUrl, listLocationImages } from './layerSplitterView';
import { escape } from './views';
import { listLayers } from './layerStore';
import { LAYERS_DIR } from './layerExtract';
import { discardDraft, readDraft, type FloorEstimateJobs } from './floorEstimate';
import { SPINNER_STYLE, spinnerBlock } from './progressView';

export const MEASURE_BASE = '/background-measurement';
export const measureLink = (id: string): string => `${MEASURE_BASE}?source=${encodeURIComponent(id)}`;
const GRID_CM = 50;

export function readScale(root: string, id: string): FloorScale | undefined {
  try { return JSON.parse(readFileSync(join(root, LOCATION_DIR, scaleSidecar(id)), 'utf8')) as FloorScale; } catch { return undefined; }
}

const point = (form: URLSearchParams, kx: string, ky: string): Pt => ({ x: Number(form.get(kx) ?? ''), y: Number(form.get(ky) ?? '') });

/** Builds a scale from the page's form fields; numbers that do not parse become NaN so validation rejects them. */
export function scaleFromForm(form: URLSearchParams, source: string): FloorScale {
  const scale: FloorScale = {
    source,
    quad: [0, 1, 2, 3].map(i => point(form, `q${i}x`, `q${i}y`)) as FloorScale['quad'],
    widthCm: Number(form.get('widthCm') ?? ''),
    depthCm: Number(form.get('depthCm') ?? ''),
    origin: form.get('origin') === 'ai' ? 'ai' : 'human',
    updated: new Date().toISOString(),
  };
  if (form.get('hasRef') === '1') {
    scale.verticalRef = { base: point(form, 'rbx', 'rby'), top: point(form, 'rtx', 'rty'), heightCm: Number(form.get('rcm') ?? ''), label: (form.get('rlabel') ?? '').trim() };
  }
  const adjustment = form.get('characterScale');
  if (adjustment && Number(adjustment) !== 1 && !isCalibrated(scale)) scale.characterScale = Number(adjustment);
  return scale;
}

/** Validates and writes the sidecar. Throws a 400 PanelError (leaving any existing file untouched) when the input is invalid. */
export function saveScale(root: string, form: URLSearchParams): FloorScale {
  const source = (form.get('source') ?? '').trim().replaceAll('\\', '/');
  if (!listLocationImages(root).includes(source)) throw new PanelError('Choose a source image from the location reference folder.', 400);
  const scale = scaleFromForm(form, source);
  const problem = validateScale(scale);
  if (problem) throw new PanelError(problem, 400);
  writeFileAtomic(join(root, LOCATION_DIR, scaleSidecar(source)), `${JSON.stringify(scale, null, 2)}\n`);
  discardDraft(root, source);
  return scale;
}

/** The measurement page. `submitted` (a rejected form) takes precedence over the saved file so the user's edits are not lost. */
export function floorScaleView(root: string, selected = '', notice = '', submitted?: FloorScale, estimates?: FloorEstimateJobs): string {
  const ids = listLocationImages(root);
  const current = ids.includes(selected) ? selected : ids[0];
  if (!current) return '<nav><a href="/">← All comics</a></nav><h1>Background Measurement</h1><p role="status">No location images found.</p>';
  const saved = readScale(root, current);
  const draft = saved ? undefined : readDraft(root, current);
  const scale = submitted ?? saved ?? draft;
  const fromDraft = !submitted && !saved && !!draft;
  const running = estimates?.running(), last = estimates?.latest(current);
  const estimateBlock = saved ? '' : running
    ? `${SPINNER_STYLE}${spinnerBlock(running, `Estimating the floor of ${escape(running.source)} with AI.`, `${MEASURE_BASE}/jobs`)}`
    : `<form method="post" action="${MEASURE_BASE}/estimate"><input type="hidden" name="source" value="${escape(current)}"><button>Estimate floor with AI</button></form>`
      + (last?.state === 'failed' && !draft ? `<p role="alert">AI estimate failed: ${escape(last.error ?? 'Unknown error.')}</p>` : '');
  const url = (id: string) => assetUrl(id, statSync(join(root, LOCATION_DIR, id)).mtimeMs);
  const val = (n: number | undefined) => n !== undefined && Number.isFinite(n) ? ` value="${n}"` : '';
  const hidden = (name: string, n: number | undefined) => `<input type="hidden" name="${name}" data-fs="${name}"${val(n)}>`;
  const q = scale?.quad ?? [];
  const ref = scale?.verticalRef;
  const quadFields = [0, 1, 2, 3].map(i => hidden(`q${i}x`, q[i]?.x) + hidden(`q${i}y`, q[i]?.y)).join('');
  const refFields = hidden('rbx', ref?.base.x) + hidden('rby', ref?.base.y) + hidden('rtx', ref?.top.x) + hidden('rty', ref?.top.y);
  const status = scale ? (isCalibrated(scale) ? 'calibrated' : 'estimated') : 'estimated';
  return `<nav><a href="/">← All comics</a> · <a href="/layer-splitter?source=${encodeURIComponent(current)}">Background Layer Splitter</a></nav><h1>Background Measurement</h1>${notice}`
    + `<div class="floor-editor" data-floor-editor data-grid-cm="${GRID_CM}"><p>Drag the four corners over a real rectangle on the floor (back-left, back-right, front-right, front-left), then enter its size. Optionally mark an upright object of known height to calibrate vertical scale.</p>`
    + `<label>Source image<select name="source" form="floor-form" data-splitter-source>${ids.map(id => `<option value="${escape(id)}"${id === current ? ' selected' : ''}>${escape(id)}</option>`).join('')}</select></label>`
    + `<div class="floor-stage" style="position:relative;display:inline-block;max-width:100%;touch-action:none"><img data-floor-image src="${escape(url(current))}" alt="Source image" style="display:block;max-width:100%;max-height:calc(100vh - 190px);width:auto"><svg data-floor-svg xmlns="http://www.w3.org/2000/svg" style="position:absolute;left:0;top:0;width:100%;height:100%"></svg></div>`
    + `<p><button type="button" data-floor-fit>Estimate Floor from Character Positions</button> <span data-floor-fit-msg role="status"></span></p><p role="status" data-fit-draft hidden>Estimated from characters (draft). Adjust the corners and values, then Save to keep it.</p>`
    + `${estimateBlock}${fromDraft ? '<p role="status" data-ai-draft>AI estimate — not saved. Adjust the corners and values, then Save.</p>' : ''}`
    + `<form id="floor-form" method="post" action="${MEASURE_BASE}"><input type="hidden" name="source" value="${escape(current)}">${fromDraft || submitted?.origin === 'ai' ? '<input type="hidden" name="origin" value="ai">' : ''}${quadFields}`
    + hidden('characterScale', status === 'estimated' ? scale?.characterScale : undefined)
    + `<div class="numbers"><label>Region width (cm)<input name="widthCm" type="number" min="1" step="any" required data-fs="widthCm"${val(scale?.widthCm)}></label><label>Region depth (cm)<input name="depthCm" type="number" min="1" step="any" required data-fs="depthCm"${val(scale?.depthCm)}></label></div>`
    + `<input type="hidden" name="hasRef" value="${ref ? '1' : '0'}" data-fs="hasRef">${refFields}`
    + `<fieldset data-floor-ref${ref ? '' : ' hidden'}><legend>Vertical reference</legend><div class="numbers"><label>Height (cm)<input name="rcm" type="number" min="1" step="any" data-fs="rcm"${val(ref?.heightCm)}></label><label>Label<input name="rlabel" data-fs="rlabel" value="${escape(ref?.label ?? '')}"></label></div><p class="hint">Drag the base handle to the object's floor point and the top handle to its top.</p><button type="button" data-floor-remove-ref>Remove reference</button></fieldset>`
    + `<button type="button" data-floor-add-ref${ref ? ' hidden' : ''}>Add vertical reference</button>`
    + `<p>Vertical scale: <strong data-floor-status>${status}</strong> <span data-floor-problem role="status"></span></p><button>Save</button></form>${referencePicker(root, !!scale, current)}</div>`;
}

/** The reference-character picker (a viewing aid only; never saved). Without a floor there is nothing to scale against, so it explains why instead. */
function referencePicker(root: string, hasScale: boolean, source: string): string {
  if (!hasScale) return '<section><h2>Reference character</h2><p role="status">Define the floor first (set the corners and size, then Save) before adding a reference character.</p></section>';
  let sizes: CharacterSize[];
  try { sizes = loadCharacterSizes(root); } catch (error) { return `<section><h2>Reference character</h2><p role="alert">${escape((error as Error).message)}</p></section>`; }
  const options = sizes.flatMap(size => POSES.map(pose => {
    const file = silhouettePath(root, size, pose), have = existsSync(file);
    const url = have ? `/assets/references/${silhouetteRef(size, pose).split('/').map(encodeURIComponent).join('/')}?v=${statSync(file).mtimeMs}` : '';
    return `<option value="${escape(size.slug)}|${pose}" data-name="${escape(size.name)} (${pose})" data-cm="${heightCm(size, pose)}" data-url="${escape(url)}">${escape(size.name)} — ${pose}, ${heightCm(size, pose)} cm${have ? '' : ' (no silhouette)'}</option>`;
  })).join('');
  const layers = listLayers(root, source);
  const layerOptions = `<option value="0">In front of everything</option>${layers.map(l => `<option value="${l.order}">In front of layer ${l.order} — ${escape(l.name)} (behind higher layers)</option>`).join('')}`;
  const layerData = layers.map(l => `<li data-layer-order="${l.order}" data-layer-url="/assets/references/${l.image.split('/').map(encodeURIComponent).join('/')}?v=${statSync(join(root, LAYERS_DIR,l.image.slice('location_layers/'.length))).mtimeMs}"></li>`).join('');
  return `<section data-ref-chars><h2>Reference character</h2><label>Character and pose<select data-ref-select>${options}</select></label> <label>Layer<select data-ref-layer>${layerOptions}</select></label> <ul data-layer-list hidden>${layerData}</ul><button type="button" data-ref-add>Add reference character</button>`
    + `<p data-ref-missing role="alert" hidden>That silhouette has not been generated yet. Make it on the <a href="${SIZES_BASE}">Character Sizes</a> page.</p><ul data-ref-list></ul><p class="hint">Drag a character to move it. Drag its resize handle to set a target for Estimate Floor from Character Positions. The vertical reference sets calibrated heights. Region dimensions set estimated heights when there is no calibration. Use Reset size to return to the measured size. A character is drawn in front of its chosen layer and any lower layers, and behind higher ones. Reference characters are not saved.</p></section>`;
}

/** Browser behaviour (the CSP forbids inline scripts). The maths is the same source text the server evaluates. */
export const FLOOR_SCALE_SCRIPT = `(function () {
  ${FLOOR_MATH}
  var NS = 'http://www.w3.org/2000/svg';
  function init(root) {
    var img = root.querySelector('[data-floor-image]'), svg = root.querySelector('[data-floor-svg]');
    var F = {}; root.querySelectorAll('[data-fs]').forEach(function (el) { F[el.getAttribute('data-fs')] = el; });
    var refBox = root.querySelector('[data-floor-ref]'), addBtn = root.querySelector('[data-floor-add-ref]'), rmBtn = root.querySelector('[data-floor-remove-ref]');
    var status = root.querySelector('[data-floor-status]'), problem = root.querySelector('[data-floor-problem]');
    var step = Number(root.getAttribute('data-grid-cm')) || 50;
    function num(n) { return Number(F[n].value); }
    function setPt(kx, ky, p) { F[kx].value = Math.round(p.x * 10) / 10; F[ky].value = Math.round(p.y * 10) / 10; }
    function ensureDefaults() {
      var W = img.naturalWidth, H = img.naturalHeight;
      if (F.q0x.value === '') {
        [[0.35, 0.6], [0.65, 0.6], [0.85, 0.9], [0.15, 0.9]].forEach(function (d, i) { setPt('q' + i + 'x', 'q' + i + 'y', { x: W * d[0], y: H * d[1] }); });
      }
      if (F.hasRef.value === '1' && F.rbx.value === '') defaultRef();
    }
    function defaultRef() {
      var W = img.naturalWidth, H = img.naturalHeight;
      setPt('rbx', 'rby', { x: W * 0.5, y: H * 0.85 }); setPt('rtx', 'rty', { x: W * 0.5, y: H * 0.65 });
    }
    function scale() {
      var s = { source: '', quad: [0, 1, 2, 3].map(function (i) { return { x: num('q' + i + 'x'), y: num('q' + i + 'y') }; }), widthCm: num('widthCm') || 100, depthCm: num('depthCm') || 100, origin: 'human', updated: '' };
      if (F.hasRef.value === '1') s.verticalRef = { base: { x: num('rbx'), y: num('rby') }, top: { x: num('rtx'), y: num('rty') }, heightCm: num('rcm'), label: F.rlabel.value };
      return s;
    }
    var baseline = num('widthCm') > 0 && num('depthCm') > 0 ? scale() : null;
    var baseAdjustment = num('characterScale') || 1;
    function regionFactor(s) {
      if (!baseline || !(s.widthCm > 0 && s.depthCm > 0)) return 1;
      return Math.sqrt(baseline.widthCm / s.widthCm * (baseline.depthCm / s.depthCm));
    }
    function measurement() {
      var s = scale();
      if (!isCalibrated(s)) {
        // The uncalibrated estimate already scales inversely with width.
        var widthCorrection = baseline ? s.widthCm / baseline.widthCm : 1;
        s.characterScale = baseAdjustment * regionFactor(s) * widthCorrection;
      }
      return s;
    }
    function el(name, attrs, parent) { var e = document.createElementNS(NS, name); for (var k in attrs) e.setAttribute(k, attrs[k]); (parent || svg).appendChild(e); return e; }
    var handles = [], refs = [];
    var layerEls = []; root.querySelectorAll('[data-layer-order]').forEach(function (li) { layerEls.push({ order: Number(li.getAttribute('data-layer-order')), url: li.getAttribute('data-layer-url') }); });
    var layerPicker = root.querySelector('[data-ref-layer]');
    var picker = root.querySelector('[data-ref-select]'), refAdd = root.querySelector('[data-ref-add]'), refMissing = root.querySelector('[data-ref-missing]'), refList = root.querySelector('[data-ref-list]');
    function renderRefList() {
      refList.innerHTML = '';
      refs.forEach(function (r) {
        var li = document.createElement('li'), b = document.createElement('button');
        b.type = 'button'; b.textContent = 'Remove';
        b.addEventListener('click', function () { refs.splice(refs.indexOf(r), 1); renderRefList(); draw(); });
        var sel = layerPicker.cloneNode(true); sel.removeAttribute('data-ref-layer'); sel.value = String(r.layer);
        sel.addEventListener('change', function () { r.layer = Number(sel.value); draw(); });
        var rs = document.createElement('button'); rs.type = 'button'; rs.textContent = 'Reset size';
        rs.addEventListener('click', function () { r.heightPx = null; draw(); });
        li.appendChild(document.createTextNode(r.name + ' ')); li.appendChild(sel); li.appendChild(document.createTextNode(' ')); li.appendChild(rs); li.appendChild(document.createTextNode(' ')); li.appendChild(b); refList.appendChild(li);
      });
    }
    if (picker) refAdd.addEventListener('click', function () {
      var o = picker.options[picker.selectedIndex]; if (!o) return;
      refMissing.hidden = true;
      if (!o.getAttribute('data-url')) { refMissing.hidden = false; return; }
      var s = scale(), cx = 0, cy = 0; s.quad.forEach(function (p) { cx += p.x / 4; cy += p.y / 4; });
      var pic = new Image();
      pic.onload = function () {
        refs.push({ name: o.getAttribute('data-name'), pose: String(o.value).split('|')[1], heightPx: null, cm: Number(o.getAttribute('data-cm')), url: o.getAttribute('data-url'), aspect: pic.naturalWidth / pic.naturalHeight, anchor: { x: cx, y: cy }, layer: Number(layerPicker.value) || 0 });
        renderRefList(); draw();
      };
      pic.onerror = function () { refMissing.hidden = false; };
      pic.src = o.getAttribute('data-url');
    });
    function handleSpecs() {
      var list = [0, 1, 2, 3].map(function (i) { return { kx: 'q' + i + 'x', ky: 'q' + i + 'y', color: '#ffeb00', label: String(i + 1) }; });
      if (F.hasRef.value === '1') list.push({ kx: 'rbx', ky: 'rby', color: '#00e0ff', label: 'base' }, { kx: 'rtx', ky: 'rty', color: '#ff40c0', label: 'top' });
      return list;
    }
    function draw() {
      var W = img.naturalWidth, H = img.naturalHeight; if (!W) return;
      svg.setAttribute('viewBox', '0 0 ' + W + ' ' + H); svg.innerHTML = '';
      var u = Math.max(W / 600, 1), s = measurement(), h = horizon(s), factor = regionFactor(s);
      var msg = validateScale(s); problem.textContent = msg || '';
      F.characterScale.value = s.characterScale > 0 && isFinite(s.characterScale) ? String(s.characterScale) : '';
      status.textContent = isCalibrated(s) ? 'calibrated' : 'estimated';
      var ok = !msg || !/corners|width|depth/.test(msg);
      if (ok) {
        floorGridLines(s, step, { width: W, height: H }).forEach(function (pts) {
          el('polyline', { points: pts.map(function (p) { return p.x + ',' + p.y; }).join(' '), fill: 'none', stroke: 'rgba(255,255,255,0.8)', 'stroke-width': u, 'pointer-events': 'none' });
        });
      }
      el('polygon', { points: s.quad.map(function (p) { return p.x + ',' + p.y; }).join(' '), fill: 'rgba(255,235,0,0.12)', stroke: '#ffeb00', 'stroke-width': 2 * u, 'pointer-events': 'none' });
      function axisLabel(p, q, text, color) {
        var mx = (p.x + q.x) / 2, my = (p.y + q.y) / 2;
        el('line', { x1: p.x, y1: p.y, x2: q.x, y2: q.y, stroke: color, 'stroke-width': 3 * u, 'pointer-events': 'none' });
        var t = el('text', { x: mx, y: my - 8 * u, 'text-anchor': 'middle', fill: color, stroke: '#000', 'stroke-width': 0.6 * u, 'paint-order': 'stroke', 'font-size': 15 * u, 'font-weight': 'bold', 'pointer-events': 'none' });
        t.textContent = text;
      }
      axisLabel(s.quad[0], s.quad[1], 'Width' + (s.widthCm > 0 ? ' ' + s.widthCm + ' cm' : ''), '#7CFC00');
      axisLabel(s.quad[1], s.quad[2], 'Depth' + (s.depthCm > 0 ? ' ' + s.depthCm + ' cm' : ''), '#ff9f1c');
      if (h && ok) {
        var a =h.b !== 0 ? { x: 0, y: -h.c / h.b } : { x: -h.c / h.a, y: 0 }, b = h.b !== 0 ? { x: W, y: -(h.c + h.a * W) / h.b } : { x: -h.c / h.a, y: H };
        el('line', { x1: a.x, y1: a.y, x2: b.x, y2: b.y, stroke: '#ff3030', 'stroke-width': 2 * u, 'stroke-dasharray': (8 * u) + ' ' + (6 * u), 'pointer-events': 'none' });
      }
      if (s.verticalRef) el('line', { x1: s.verticalRef.base.x, y1: s.verticalRef.base.y, x2: s.verticalRef.top.x, y2: s.verticalRef.top.y, stroke: '#00e0ff', 'stroke-width': 2 * u, 'pointer-events': 'none' });
      var stack = layerEls.map(function (l) { return { key: l.order, layer: l }; });
      if (ok) refs.forEach(function (r) { stack.push({ key: stackKey(r.layer), ref: r }); });
      stack.sort(function (p, q) { return p.key === q.key ? 0 : p.key < q.key ? -1 : 1; });
      stack.forEach(function (item) {
        if (item.layer) { el('image', { href: item.layer.url, x: 0, y: 0, width: W, height: H, preserveAspectRatio: 'none', opacity: 0.5, 'pointer-events': 'none' }); return; }
        var r = item.ref;
        var predicted = silhouetteBox(s, r.anchor, r.cm, r.aspect);
        var b = r.heightPx > 0 ? sizedBox(s, r.anchor, r.cm, r.aspect, r.heightPx * factor) : predicted;
        if (!(b.height > 0)) return;
        var im = el('image', { href: r.url, x: b.x, y: b.y, width: b.width, height: b.height, preserveAspectRatio: 'none', opacity: 0.8, style: 'cursor:grab' });
        im.addEventListener('pointerdown', function (e) { e.preventDefault(); drag = { ref: r }; svg.setPointerCapture(e.pointerId); });
        var t = el('text', { x: b.anchor.x, y: b.anchor.y + 16 * u, 'text-anchor': 'middle', fill: '#fff', stroke: '#000', 'stroke-width': 0.6 * u, 'font-size': 13 * u, 'pointer-events': 'none' });
        t.textContent = r.name + ' · ' + Math.round(b.height) + ' px · scale ×' + (b.height / predicted.height).toFixed(2) + (r.heightPx > 0 ? ' (fit target)' : isCalibrated(s) ? '' : ' (estimated)');
        var grip = el('rect', { x: b.x + b.width - 6 * u, y: b.y - 6 * u, width: 12 * u, height: 12 * u, fill: '#ffeb00', stroke: '#000', 'stroke-width': u, style: 'cursor:ns-resize' });
        grip.addEventListener('pointerdown', function (e) { e.preventDefault(); e.stopPropagation(); drag = { ref: r, resize: true, anchor: b.anchor }; svg.setPointerCapture(e.pointerId); });
      });
      handles = handleSpecs();
      handles.forEach(function (spec) {
        var c = el('circle', { cx: num(spec.kx), cy: num(spec.ky), r: 7 * u, fill: spec.color, stroke: '#000', 'stroke-width': u, style: 'cursor:grab' });
        c.addEventListener('pointerdown', function (e) { e.preventDefault(); drag = spec; svg.setPointerCapture(e.pointerId); });
        var t = el('text', { x: num(spec.kx) + 10 * u, y: num(spec.ky) - 10 * u, fill: '#fff', stroke: '#000', 'stroke-width': 0.6 * u, 'font-size': 14 * u, 'pointer-events': 'none' }); t.textContent = spec.label;
      });
    }
    var drag = null;
    function toImage(e) {
      var b = svg.getBoundingClientRect();
      return { x: Math.min(Math.max((e.clientX - b.left) / b.width * img.naturalWidth, 0), img.naturalWidth), y: Math.min(Math.max((e.clientY - b.top) / b.height * img.naturalHeight, 0), img.naturalHeight) };
    }
    svg.addEventListener('pointermove', function (e) { if (!drag) return; if (drag.resize) drag.ref.heightPx = resizeHeightPx(drag.anchor, toImage(e)) / regionFactor(scale()); else if (drag.ref) drag.ref.anchor = toImage(e); else setPt(drag.kx, drag.ky, toImage(e)); draw(); });
    svg.addEventListener('pointerup', function () { drag = null; });
    function setRef(on) { F.hasRef.value = on ? '1' : '0'; refBox.hidden = !on; addBtn.hidden = on; if (on && F.rbx.value === '') defaultRef(); draw(); }
    addBtn.addEventListener('click', function () { setRef(true); });
    rmBtn.addEventListener('click', function () { setRef(false); });
    var fitBtn = root.querySelector('[data-floor-fit]'), fitMsg = root.querySelector('[data-floor-fit-msg]'), fitDraft = root.querySelector('[data-fit-draft]');
    fitBtn.addEventListener('click', function () {
      var s = measurement(), obs = [], used = [], factor = regionFactor(s);
      fitDraft.hidden = true; fitMsg.textContent = '';
      refs.forEach(function (r) {
        if (r.pose !== 'standing') return;
        used.push(r);
        var heightPx = r.heightPx ? r.heightPx * factor : silhouetteBox(s, r.anchor, r.cm, r.aspect).height;
        obs.push({ anchor: r.anchor, heightCm: r.cm, heightPx: heightPx });
      });
      if (!obs.length) { fitMsg.textContent = 'Add at least one standing reference character first.'; return; }
      var bad = validateScale(s); if (bad) { fitMsg.textContent = 'Fix the floor first: ' + bad; return; }
      var res = fitFloor(s, obs);
      if (res.error) { fitMsg.textContent = res.error; return; }
      var sc = res.scale;
      sc.quad.forEach(function (p, i) { setPt('q' + i + 'x', 'q' + i + 'y', p); });
      F.widthCm.value = Math.round(sc.widthCm * 100) / 100;
      if (sc.verticalRef) {
        F.hasRef.value = '1'; refBox.hidden = false; addBtn.hidden = true;
        setPt('rbx', 'rby', sc.verticalRef.base); setPt('rtx', 'rty', sc.verticalRef.top);
        F.rcm.value = Math.round(sc.verticalRef.heightCm * 100) / 100; F.rlabel.value = sc.verticalRef.label;
      }
      refs.forEach(function (r) { if (r.heightPx > 0) r.heightPx *= factor; });
      baseline = scale();
      baseAdjustment = sc.characterScale || 1;
      fitDraft.hidden = false;
      fitMsg.textContent = 'Mismatch per character: ' + used.map(function (r, i) { return r.name + ' ' + (res.residuals[i] * 100).toFixed(1) + '%'; }).join(', ');
      draw();
    });
    ['widthCm', 'depthCm', 'rcm'].forEach(function (n) { F[n].addEventListener('input', draw); });
    function ready() { ensureDefaults(); draw(); }
    if (img.complete && img.naturalWidth) ready(); else img.addEventListener('load', ready);
  }
  document.addEventListener('DOMContentLoaded', function () { document.querySelectorAll('[data-floor-editor]').forEach(init); });
})();`;
