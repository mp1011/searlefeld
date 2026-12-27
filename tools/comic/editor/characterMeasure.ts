import { effectiveBackgroundName } from '../adjustedBackground';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import sharp from 'sharp';
import { POSES, heightCm, loadCharacterSizes, silhouettePath, silhouetteRef, characterSizeSlug, type CharacterSize, type Pose } from '../characterSizes';
import { FLOOR_MATH, cropScale, horizon, silhouetteBox, isCalibrated, type FloorScale, type Pt } from '../floorScale';
import { readMeasure, writeMeasure, type MeasureRecord, type MeasuredCharacter } from '../measureStore';
import { loadPanels } from '../panels';
import { COMIC_SRC_DIR } from '../scaffold';
import { panelPixelSize } from '../stages/background';
import { confined } from './app';
import { readBackgroundRecord } from './backgroundCrop';
import { readScale, measureLink } from './floorScale';
import { renderCharacterMeasurements } from './characterMeasurements';
import { CHARACTER_MEASUREMENT_VIEW, PanelError } from './panelEditor';
import { escape, page } from './views';
import type { EditorJobs } from './jobs';
import type { EditorResponse } from './app';

/** A panel character that has a size config entry and both silhouettes, in panel order. */
export interface Measurable { name: string; size: CharacterSize }

export const hasMeasureSilhouettes = (root: string, size: Pick<CharacterSize, 'slug'>): boolean =>
  POSES.every(pose => existsSync(silhouettePath(root, size, pose)));

/** Splits the panel's characters into measurable ones and the names that are skipped (no size config entry or no silhouette). */
export function splitMeasurable(root: string, characters: { character: string; overlayOnly?: boolean }[]): { measurable: Measurable[]; skipped: string[] } {
  let sizes: CharacterSize[] = [];
  try { sizes = loadCharacterSizes(root); } catch { /* No config: nobody is measurable. */ }
  const measurable: Measurable[] = [], skipped: string[] = [];
  for (const c of characters) {
    if (c.overlayOnly) continue;
    const size = sizes.find(s => s.slug === characterSizeSlug(c.character));
    if (size && hasMeasureSilhouettes(root, size)) measurable.push({ name: c.character, size }); else skipped.push(c.character);
  }
  return { measurable, skipped };
}

export const measureHref = (comic: string, panel: number): string => `/comics/${encodeURIComponent(comic)}/measure?panel=${panel}`;

/** The saved measurement for a panel (0-based index), if it still matches the panel's characters. */
export function savedMeasure(root: string, comicDir: string, index: number, characters: { character: string }[]): MeasureRecord | undefined {
  return readMeasure(comicDir, index, splitMeasurable(root, characters).measurable.map(m => m.name));
}

interface Context {
  dir: string; index: number; panelSize: { width: number; height: number };
  characters: { character: string }[]; record?: ReturnType<typeof readBackgroundRecord>;
  /** The source image's scale re-expressed in panel pixels; undefined when the source has no scale file. */
  scale?: FloorScale;
}

function context(root: string, comic: string, panelNumber: number): Context {
  const dir = confined(join(root, COMIC_SRC_DIR), comic);
  if (!dir || !statSync(dir).isDirectory()) throw new PanelError('Comic not found.', 404);
  const panel = loadPanels(readFileSync(join(dir, 'panels.json'), 'utf8')).panels[panelNumber - 1];
  if (!Number.isInteger(panelNumber) || !panel) throw new PanelError('Choose a valid panel.', 400);
  const index = panelNumber - 1, panelSize = panelPixelSize(panel), record = readBackgroundRecord(dir, index);
  const raw = record && readScale(root, record.source);
  return { dir, index, panelSize, characters: panel.characters, record, scale: raw && record ? cropScale(raw, record.region, panelSize) : undefined };
}

const aspectOf = async (root: string, size: CharacterSize, pose: Pose): Promise<number> => {
  const m = await sharp(silhouettePath(root, size, pose)).metadata();
  return (m.width ?? 1) / (m.height ?? 1);
};

/** Validates the posted poses and anchors, then writes `NN_measure.json`. Writes nothing and throws a 400 PanelError on bad input. */
export async function commitMeasure(root: string, comic: string, form: URLSearchParams): Promise<number> {
  const number = Number(form.get('panel')), c = context(root, comic, number);
  if (!c.scale) throw new PanelError('This panel background has no saved scale. Measure its source image first.', 409);
  const { measurable } = splitMeasurable(root, c.characters);
  const hz = horizon(c.scale);
  const out: MeasuredCharacter[] = [];
  for (const [i, m] of measurable.entries()) {
    const pose = form.get(`pose${i}`) ?? 'standing';
    if (!(POSES as readonly string[]).includes(pose)) throw new PanelError(`Unknown pose for ${m.name}.`, 400);
    const anchor: Pt = { x: Number(form.get(`x${i}`) ?? ''), y: Number(form.get(`y${i}`) ?? '') };
    if (!Number.isFinite(anchor.x) || !Number.isFinite(anchor.y)) throw new PanelError(`${m.name} has no position.`, 400);
    if (hz && hz.a * anchor.x + hz.b * anchor.y + hz.c <= 0) throw new PanelError(`${m.name} is above the horizon, outside the floor area. Drag them down onto the floor.`, 400);
    const box = silhouetteBox(c.scale, anchor, heightCm(m.size, pose as Pose), await aspectOf(root, m.size, pose as Pose));
    out.push({ name: m.name, pose: pose as Pose, anchor, box: { x: box.x, y: box.y, w: box.width, h: box.height }, heightPx: box.height });
  }
  writeMeasure(c.dir, c.index, { updated: new Date().toISOString(), characters: out });
  await renderCharacterMeasurements(root, c.dir);
  return number;
}

/** Previous commit's anchors, else an even spread along the lower third of the panel. */
function initialAnchors(count: number, size: { width: number; height: number }, saved?: MeasureRecord): { pose: Pose; anchor: Pt }[] {
  return Array.from({ length: count }, (_, i) => saved ? { pose: saved.characters[i].pose, anchor: saved.characters[i].anchor }
    : { pose: 'standing' as Pose, anchor: { x: size.width * (i + 1) / (count + 1), y: size.height * 0.85 } });
}

const urlOf = (root: string, size: Pick<CharacterSize, 'slug'>, pose: Pose): string => {
  const file = silhouettePath(root, size, pose);
  return `/assets/references/${silhouetteRef(size, pose).split('/').map(encodeURIComponent).join('/')}?v=${Math.floor(statSync(file).mtimeMs)}`;
};

export function measurementCharacter(root: string, size: CharacterSize, name: string, silhouette: Pick<CharacterSize, 'slug'> = size) {
  return {
    name,
    cm: Object.fromEntries(POSES.map(p => [p, heightCm(size, p)])),
    url: Object.fromEntries(POSES.map(p => [p, urlOf(root, silhouette, p)])),
  };
}

export function measurementStage(background: string, alt: string, readOnly = false): string {
  const touch = readOnly ? '' : ';touch-action:none';
  const maxHeight = readOnly ? '280px' : 'calc(100vh - 260px)';
  return `<div style="position:relative;display:inline-block;max-width:100%${touch}"><img data-ms-image src="${escape(background)}" alt="${escape(alt)}" style="display:block;max-width:100%;max-height:${maxHeight};width:auto"><svg data-ms-svg xmlns="http://www.w3.org/2000/svg" style="position:absolute;left:0;top:0;width:100%;height:100%"></svg></div>`;
}

export function measurementFields(index: number, anchor: Pt): string {
  return `<input type="hidden" name="x${index}" data-ms-x="${index}" value="${anchor.x}"><input type="hidden" name="y${index}" data-ms-y="${index}" value="${anchor.y}">`;
}

/** The measurement controls are shared by the comic stage and the standalone editor. */
export function measureView(root: string, comic: string, panelNumber: number, embedded = false): string {
  const c = context(root, comic, panelNumber);
  const back = `/comics/${encodeURIComponent(comic)}?panel=${panelNumber}&amp;stage=5`;
  const { measurable, skipped } = splitMeasurable(root, c.characters);
  const saved = savedMeasure(root, c.dir, c.index, c.characters);
  const title = embedded ? `<h2>Measure Characters · Panel ${panelNumber}</h2>` : `<nav><a href="${back}">← Back to Character stage</a></nav><h1>Measure Panel ${panelNumber}</h1>`;
  const head = title + (skipped.length ? `<p role="status">Not measured (no size or silhouette): ${skipped.map(escape).join(', ')}.</p>` : '');
  if (!c.record) return `${head}<p role="alert">This panel has no saved background crop yet. Finish the Background stage first.</p>`;
  const link = `<a href="${measureLink(c.record.source)}">Background Measurement</a>`;
  if (!c.scale) return `${head}<p role="alert">The source image <code>${escape(c.record.source)}</code> has no scale file. Open its ${link} page and save a floor first.</p><button disabled>Commit positions</button>`;
  if (!measurable.length) return `${head}<p role="status">No character in this panel can be measured.</p>`;
  const warn = isCalibrated(c.scale) ? '' : `<p role="alert" data-estimated>Estimated scale: the source has no vertical reference. Add one on its ${link} page for accurate sizes.</p>`;
  const start = initialAnchors(measurable.length, c.panelSize, saved);
  const config = { scale: c.scale, size: c.panelSize, chars: measurable.map((m, i) => ({
    ...measurementCharacter(root, m.size, m.name), ...start[i] })) };
  const backgroundName = effectiveBackgroundName(c.dir, c.index);
  const bg = `/assets/comics/${encodeURIComponent(comic)}/${backgroundName}?v=${Math.floor(statSync(join(c.dir, backgroundName)).mtimeMs)}`;
  const fields = measurable.map((m, i) => `<label>${escape(m.name)}<select name="pose${i}" data-ms-pose="${i}">${POSES.map(p => `<option value="${p}"${p === start[i].pose ? ' selected' : ''}>${p}</option>`).join('')}</select></label>${measurementFields(i, start[i].anchor)}`).join('');
  const returnStage = embedded ? `<input type="hidden" name="stage" value="${CHARACTER_MEASUREMENT_VIEW}">` : '';
  const cancel = embedded ? '' : ` <a role="button" href="${back}">Cancel</a>`;
  return `<script src="/assets/measure.js" defer></script>${head}<p>${saved ? `Measured ${escape(saved.updated)}.` : 'Not measured.'} Drag each silhouette to where the character stands.</p>${warn}`
    + `<div data-measure data-config="${escape(JSON.stringify(config))}">${measurementStage(bg, 'Panel background')}`
    + `<form method="post" action="/comics/${encodeURIComponent(comic)}/measure"><input type="hidden" name="panel" value="${panelNumber}">${returnStage}${fields}<button>Commit positions</button>${cancel}</form></div>`;
}

/** Browser behaviour (the CSP forbids inline scripts). Uses the same maths source text as the server. */
export const MEASURE_SCRIPT = `(function () {
  ${FLOOR_MATH}
  var NS = 'http://www.w3.org/2000/svg';
  function init(root) {
    var cfg = JSON.parse(root.getAttribute('data-config')), svg = root.querySelector('[data-ms-svg]');
    var character = root.querySelector('[data-ms-character]'), layer = root.querySelector('[data-ms-layer]');
    var W = cfg.size.width, H = cfg.size.height, images = {}, requested = new Set(), failed = new Set(), drag;
    var crop = cfg.crop;
    var choices = cfg.chars.map(function (_, i) { return root.querySelector('[data-ms-select="' + i + '"]'); });
    var positions = root.querySelector('[data-ms-positions]');
    var anonymousField = root.querySelector('[data-ms-anonymous]');
    var anonymous = cfg.anonymous || [], rows = new Map();
    var commit = positions && root.querySelector('[data-ms-commit]');
    svg.setAttribute('viewBox', '0 0 ' + W + ' ' + H);
    if (crop) svg.setAttribute('preserveAspectRatio', 'none');
    function preloadImage(url) {
      if (requested.has(url)) return;
      requested.add(url);
      var im = new Image();
      im.onload = function () { images[url] = { width: im.naturalWidth, height: im.naturalHeight }; draw(); };
      im.onerror = function () { failed.add(url); draw(); };
      im.src = url;
    }
    function preload(c) {
      Object.values(c.url).forEach(preloadImage);
    }
    cfg.chars.forEach(function (c, i) {
      if (!character && c.url) preload(c);
      if (c.artwork) preloadImage(c.artwork);
      if (choices[i]) choices[i].addEventListener('change', draw);
      var pose = root.querySelector('[data-ms-pose="' + i + '"]');
      if (pose) pose.addEventListener('change', function (e) { c.pose = e.target.value; draw(); });
    });
    if (character) {
      Object.values(cfg.characters).forEach(preload);
      character.addEventListener('change', draw);
    }
    if (cfg.cutout) preloadImage(cfg.cutout.url);
    if (crop) cfg.layers.forEach(function (l) { preloadImage(l.url); });
    if (layer) layer.addEventListener('change', draw);
    var form = root.querySelector('[data-ms-pose-form]');
    if (form) {
      var status = root.querySelector('[data-ms-generation-status]');
      var generate = root.querySelector('[data-ms-generate]');
      var pending = false;
      form.addEventListener('submit', function (e) {
        if (pending) { e.preventDefault(); return; }
        if (e.submitter === generate) {
          pending = true;
          status.textContent = 'Generating pose…';
        }
      });
      window.addEventListener('pageshow', function () {
        pending = false;
        status.textContent = '';
      });
    }
    function anonymousArt(c) {
      return Object.hasOwn(cfg.anonymousLibrary, c.identifier) && cfg.anonymousLibrary[c.identifier][c.stance];
    }
    function preloadAnonymous(c) {
      var art = anonymousArt(c);
      if (art) preloadImage(art.url);
    }
    if (anonymousField) {
      var add = root.querySelector('[data-ms-anonymous-add]');
      var template = root.querySelector('[data-ms-anonymous-row]');
      var rowList = root.querySelector('[data-ms-anonymous-rows]');
      function addRow(c) {
        var row = template.content.firstElementChild.cloneNode(true);
        row.querySelector('legend').textContent = c.identifier;
        var stance = row.querySelector('[data-ms-anonymous-stance]');
        var sceneLayer = row.querySelector('[data-ms-anonymous-layer]');
        var instructions = row.querySelector('[data-ms-anonymous-instructions]');
        stance.value = c.stance;
        sceneLayer.value = String(c.layerOrder);
        if (sceneLayer.value === '') {
          var option = document.createElement('option');
          option.value = c.layerOrder;
          option.textContent = 'Layer ' + c.layerOrder + ' (unavailable)';
          sceneLayer.appendChild(option);
          sceneLayer.value = String(c.layerOrder);
        }
        instructions.value = c.instructions;
        stance.addEventListener('change', function () { c.stance = stance.value; preloadAnonymous(c); draw(); });
        sceneLayer.addEventListener('change', function () { c.layerOrder = Number(sceneLayer.value); draw(); });
        instructions.addEventListener('input', function () { c.instructions = instructions.value; syncForm(); });
        row.querySelector('[data-ms-anonymous-remove]').addEventListener('click', function () {
          anonymous.splice(anonymous.indexOf(c), 1);
          rows.delete(c);
          row.remove();
          draw();
        });
        rows.set(c, row.querySelector('[data-ms-anonymous-error]'));
        rowList.appendChild(row);
      }
      anonymous.forEach(addRow);
      anonymous.forEach(preloadAnonymous);
      if (add) add.addEventListener('change', function () {
        if (!add.value) return;
        var c = {
          id: crypto.randomUUID(), identifier: add.value, stance: 'stand', layerOrder: 0,
          anchor: { x: W * (0.5 + (anonymous.length % 5) * 0.05), y: H * 0.75 },
          heightPx: Math.max(cfg.minHeightPx, Math.round(H / 3)), instructions: ''
        };
        add.value = '';
        anonymous.push(c);
        addRow(c);
        preloadAnonymous(c);
        draw();
      });
    }
    function syncForm() {
      if (positions) {
        positions.value = JSON.stringify(cfg.chars.flatMap(function (c, i) {
          return choices[i].checked ? [{ id: c.id, anchor: c.anchor }] : [];
        }));
        commit.disabled = false;
      }
      if (anonymousField) {
        anonymousField.value = JSON.stringify(anonymous.map(function (c) {
          var art = anonymousArt(c);
          var error = !art || failed.has(art.url) ? 'Artwork unavailable. Remove this placement or choose another stance.'
            : c.layerOrder !== 0 && !cfg.layers.some(function (l) { return l.order === c.layerOrder; }) ? 'Choose an available scene layer.' : '';
          var status = rows.get(c);
          if (status) {
            status.textContent = error;
            status.hidden = !error;
          }
          if (error || !images[art.url]) commit.disabled = true;
          return { ...c, version: art ? art.version : undefined };
        }));
      }
    }
    function draw() {
      svg.innerHTML = '';
      var order = stackKey(layer ? Number(layer.value) : cfg.layerOrder);
      var u = Math.max(W / 600, 1);
      var radius = Math.min(7 * u, W / 12, H / 12), inset = 1.5 * radius;
      var stack = [];
      var handles = [];
      var backmost = Infinity;
      function handleCoordinate(value, limit) {
        return Math.max(inset, Math.min(limit - inset, value));
      }
      function drawCharacter(c, i, url, boxAt, depth, name, opaque) {
        var b = boxAt(c.anchor);
        backmost = Math.min(backmost, depth);
        var im = document.createElementNS(NS, 'image');
        ['x', 'y', 'width', 'height'].forEach(function (k) { im.setAttribute(k, b[k]); });
        im.setAttribute('href', url); im.setAttribute('preserveAspectRatio', 'none'); im.setAttribute('opacity', opaque ? '1' : '0.8');
        stack.push({ depth: depth, node: im });
        if (cfg.readOnly) return;
        function startMove(e) {
          var start = pointerPosition(e);
          // A previously hidden cutout can be brought back by dragging its handle into the panel.
          var keepOffset = crop && boxIntersectsPanel(b, cfg.size);
          var grabX = keepOffset ? c.anchor.x - start.x : 0, grabY = keepOffset ? c.anchor.y - start.y : 0;
          beginDrag(e, function (point) {
            if (crop) {
              var next = { x: roundCoordinate(point.x + grabX), y: roundCoordinate(point.y + grabY) };
              if (boxIntersectsPanel(boxAt(next), cfg.size)) c.anchor = next;
            } else {
              c.anchor = { x: coordinate(point.x, W), y: coordinate(point.y, H) };
              root.querySelector('[data-ms-x="' + i + '"]').value = c.anchor.x;
              root.querySelector('[data-ms-y="' + i + '"]').value = c.anchor.y;
            }
          });
        }
        im.style.cursor = 'grab';
        im.addEventListener('pointerdown', startMove);
        if (crop) {
          var move = document.createElementNS(NS, 'circle');
          move.setAttribute('data-ms-move', '');
          move.setAttribute('cx', handleCoordinate(b.anchor.x, W));
          move.setAttribute('cy', handleCoordinate(b.anchor.y, H));
          move.setAttribute('r', radius);
          move.setAttribute('fill', '#1764c0');
          move.setAttribute('stroke', '#fff');
          move.setAttribute('stroke-width', radius / 4);
          move.style.cursor = 'grab';
          move.addEventListener('pointerdown', startMove);
          handles.push(move);
        }
        var t = document.createElementNS(NS, 'text');
        t.setAttribute('x', b.anchor.x); t.setAttribute('y', b.anchor.y + 16 * u); t.setAttribute('text-anchor', 'middle'); t.setAttribute('fill', '#fff'); t.setAttribute('stroke', '#000'); t.setAttribute('stroke-width', 0.6 * u); t.setAttribute('font-size', 13 * u); t.setAttribute('pointer-events', 'none');
        t.textContent = name + ' · ' + Math.round(b.height) + ' px';
        stack.push({ depth: depth, node: t });
      }
      cfg.chars.forEach(function (c, i) {
        if (crop && (!cfg.scale || !choices[i].checked || !c.heightCm)) return;
        var identity = character && Object.hasOwn(cfg.characters, character.value) ? cfg.characters[character.value] : c;
        var cutout = c.artwork || (cfg.cutout && (!character || character.value === cfg.cutout.character) && images[cfg.cutout.url] && cfg.cutout.url);
        var url = cutout || (identity.url && identity.url[c.pose]), size = images[url]; if (!size) return;
        var aspect = size.width / size.height * (crop ? crop.kx / crop.ky : 1);
        function boxAt(anchor) { return silhouetteBox(cfg.scale, anchor, c.heightCm || identity.cm[c.pose], aspect); }
        drawCharacter(c, i, url, boxAt, crop ? stackKey(c.layerOrder) : order, identity.name, cutout);
      });
      anonymous.forEach(function (c) {
        var art = anonymousArt(c), size = art && images[art.url];
        if (!size) return;
        var aspect = size.width / size.height;
        function boxAt(anchor) { return pixelBox(anchor, c.heightPx, aspect); }
        var b = boxAt(c.anchor);
        // A narrower stance can put a cutout that crossed a side edge fully out of view.
        if (c.anchor.y > 0 && (c.anchor.x < 0 || c.anchor.x > W) && !boxIntersectsPanel(b, cfg.size)) {
          c.anchor.x = Math.max(0, Math.min(W, c.anchor.x));
          b = boxAt(c.anchor);
        }
        drawCharacter(c, -1, art.url, boxAt, stackKey(c.layerOrder), c.identifier, true);
        var handle = document.createElementNS(NS, 'circle');
        var top = handleCoordinate(b.y, H), bottom = handleCoordinate(b.anchor.y, H), gap = 3 * radius;
        // Keep both handles reachable when the cutout is short or clipped to an edge.
        if (bottom - top < gap) top = bottom - gap >= inset ? bottom - gap : bottom + gap;
        handle.setAttribute('cx', handleCoordinate(b.anchor.x, W));
        handle.setAttribute('cy', top);
        handle.setAttribute('r', radius);
        handle.setAttribute('fill', '#ffd34d');
        handle.setAttribute('stroke', '#252730');
        handle.style.cursor = 'ns-resize';
        handle.addEventListener('pointerdown', function (e) {
          var start = pointerPosition(e), height = c.heightPx;
          beginDrag(e, function (point) {
            var next = resizeHeightPx(c.anchor, { y: c.anchor.y - height + point.y - start.y });
            if (boxIntersectsPanel(pixelBox(c.anchor, next, aspect), cfg.size)) c.heightPx = next;
          });
        });
        handles.push(handle);
      });
      (cfg.layers || []).forEach(function (l, i) {
        if (l.order <= (crop ? backmost : order)) return;
        var size = images[l.url];
        if (crop && !size) return;
        var im = document.createElementNS(NS, 'image');
        im.setAttribute('width', crop ? size.width * crop.kx : W);
        im.setAttribute('height', crop ? size.height * crop.ky : H);
        im.setAttribute('href', l.url);
        if (crop) {
          im.setAttribute('x', -crop.x * crop.kx); im.setAttribute('y', -crop.y * crop.ky);
          im.setAttribute('preserveAspectRatio', 'none');
          if (l.blur > 0) {
            var filter = document.createElementNS(NS, 'filter'), blur = document.createElementNS(NS, 'feGaussianBlur');
            var id = 'panel-layer-blur-' + i;
            filter.setAttribute('id', id); filter.setAttribute('color-interpolation-filters', 'sRGB');
            blur.setAttribute('stdDeviation', (l.blur * crop.kx) + ' ' + (l.blur * crop.ky));
            filter.appendChild(blur); svg.appendChild(filter); im.setAttribute('filter', 'url(#' + id + ')');
          }
        }
        im.setAttribute('pointer-events', 'none');
        stack.push({ depth: crop ? l.order : Infinity, node: im });
      });
      stack.sort(function (a, b) { return a.depth - b.depth; });
      stack.forEach(function (item) { svg.appendChild(item.node); });
      handles.forEach(function (handle) { svg.appendChild(handle); });
      syncForm();
    }
    function pointerPosition(e) {
      var r = svg.getBoundingClientRect();
      return { x: (e.clientX - r.left) / r.width * W, y: (e.clientY - r.top) / r.height * H };
    }
    function beginDrag(e, move) {
      if (drag) return;
      e.preventDefault();
      drag = { id: e.pointerId, move: move };
      svg.setPointerCapture(drag.id);
    }
    function roundCoordinate(value) { return Math.round(value * 10) / 10; }
    function coordinate(value, limit) { return Math.min(limit, Math.max(0, roundCoordinate(value))); }
    svg.addEventListener('pointermove', function (e) {
      if (!drag || e.pointerId !== drag.id) return;
      drag.move(pointerPosition(e));
      draw();
    });
    svg.addEventListener('lostpointercapture', function (e) { if (drag && e.pointerId === drag.id) drag = undefined; });
    draw();
  }
  document.addEventListener('DOMContentLoaded', function () { document.querySelectorAll('[data-measure]').forEach(init); });
})();`;

/** Measure routes (GET page, POST commit). Undefined when the request is not one of them. */
export async function routeMeasureAction(jobs: EditorJobs, method: string, rawPath: string, body = ''): Promise<EditorResponse | undefined> {
  const match = /^\/comics\/([^/]+)\/measure$/.exec(rawPath.split('?')[0]);
  if (!match) return undefined;
  const name = decodeURIComponent(match[1]);
  const html = (status: number, title: string, content: string): EditorResponse => ({ status, type: 'text/html; charset=utf-8', body: page(title, content) });
  try {
    if (method === 'GET') return html(200, 'Measure', measureView(jobs.root, name, Number(new URL(rawPath, 'http://local').searchParams.get('panel'))));
    if (method !== 'POST') return undefined;
    const form = new URLSearchParams(body);
    const panel = await commitMeasure(jobs.root, name, form);
    const stage = form.get('stage') === String(CHARACTER_MEASUREMENT_VIEW) ? CHARACTER_MEASUREMENT_VIEW : 5;
    return { status: 303, type: 'text/plain', body: '', location: `/comics/${encodeURIComponent(name)}?panel=${panel}&stage=${stage}` };
  } catch (error) {
    const status = error instanceof PanelError ? error.status : 409;
    return html(status, 'Cannot measure', `<p role="alert">${escape((error as Error).message)}</p><p>Nothing was saved.</p>`);
  }
}
