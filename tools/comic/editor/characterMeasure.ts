import { existsSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import sharp from 'sharp';
import { POSES, heightCm, loadCharacterSizes, silhouettePath, silhouetteRef, characterSizeSlug, type CharacterSize, type Pose } from '../characterSizes';
import { FLOOR_MATH, cropScale, horizon, silhouetteBox, isCalibrated, type FloorScale, type Pt } from '../floorScale';
import { readMeasure, writeMeasure, type MeasureRecord, type MeasuredCharacter } from '../measureStore';
import { loadPanels } from '../panels';
import { COMIC_SRC_DIR } from '../scaffold';
import { panelPixelSize, backgroundFileName } from '../stages/background';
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

/** Splits the panel's characters into measurable ones and the names that are skipped (no size config entry or no silhouette). */
export function splitMeasurable(root: string, characters: { character: string }[]): { measurable: Measurable[]; skipped: string[] } {
  let sizes: CharacterSize[] = [];
  try { sizes = loadCharacterSizes(root); } catch { /* No config: nobody is measurable. */ }
  const measurable: Measurable[] = [], skipped: string[] = [];
  for (const c of characters) {
    const size = sizes.find(s => s.slug === characterSizeSlug(c.character));
    if (size && POSES.every(p => existsSync(silhouettePath(root, size, p)))) measurable.push({ name: c.character, size }); else skipped.push(c.character);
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

const urlOf = (root: string, size: CharacterSize, pose: Pose): string => {
  const file = silhouettePath(root, size, pose);
  return `/assets/references/${silhouetteRef(size, pose).split('/').map(encodeURIComponent).join('/')}?v=${Math.floor(statSync(file).mtimeMs)}`;
};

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
    name: m.name, cm: Object.fromEntries(POSES.map(p => [p, heightCm(m.size, p)])), url: Object.fromEntries(POSES.map(p => [p, urlOf(root, m.size, p)])), pose: start[i].pose, anchor: start[i].anchor })) };
  const bg = `/assets/comics/${encodeURIComponent(comic)}/${backgroundFileName(c.index)}?v=${Math.floor(statSync(join(c.dir, backgroundFileName(c.index))).mtimeMs)}`;
  const fields = measurable.map((m, i) => `<label>${escape(m.name)}<select name="pose${i}" data-ms-pose="${i}">${POSES.map(p => `<option value="${p}"${p === start[i].pose ? ' selected' : ''}>${p}</option>`).join('')}</select></label><input type="hidden" name="x${i}" data-ms-x="${i}" value="${start[i].anchor.x}"><input type="hidden" name="y${i}" data-ms-y="${i}" value="${start[i].anchor.y}">`).join('');
  const returnStage = embedded ? `<input type="hidden" name="stage" value="${CHARACTER_MEASUREMENT_VIEW}">` : '';
  const cancel = embedded ? '' : ` <a role="button" href="${back}">Cancel</a>`;
  return `<script src="/assets/measure.js" defer></script>${head}<p>${saved ? `Measured ${escape(saved.updated)}.` : 'Not measured.'} Drag each silhouette to where the character stands.</p>${warn}`
    + `<div data-measure data-config="${escape(JSON.stringify(config))}"><div style="position:relative;display:inline-block;max-width:100%;touch-action:none"><img data-ms-image src="${escape(bg)}" alt="Panel background" style="display:block;max-width:100%;max-height:calc(100vh - 260px);width:auto"><svg data-ms-svg xmlns="http://www.w3.org/2000/svg" style="position:absolute;left:0;top:0;width:100%;height:100%"></svg></div>`
    + `<form method="post" action="/comics/${encodeURIComponent(comic)}/measure"><input type="hidden" name="panel" value="${panelNumber}">${returnStage}${fields}<button>Commit positions</button>${cancel}</form></div>`;
}

/** Browser behaviour (the CSP forbids inline scripts). Uses the same maths source text as the server. */
export const MEASURE_SCRIPT = `(function () {
  ${FLOOR_MATH}
  var NS = 'http://www.w3.org/2000/svg';
  function init(root) {
    var cfg = JSON.parse(root.getAttribute('data-config')), img = root.querySelector('[data-ms-image]'), svg = root.querySelector('[data-ms-svg]');
    var W = cfg.size.width, H = cfg.size.height, aspects = {}, drag = -1;
    svg.setAttribute('viewBox', '0 0 ' + W + ' ' + H);
    cfg.chars.forEach(function (c, i) {
      ['standing', 'sitting'].forEach(function (p) { var im = new Image(); im.onload = function () { aspects[i + p] = im.naturalWidth / im.naturalHeight; draw(); }; im.src = c.url[p]; });
      root.querySelector('[data-ms-pose="' + i + '"]').addEventListener('change', function (e) { c.pose = e.target.value; draw(); });
    });
    function draw() {
      svg.innerHTML = '';
      var u = Math.max(W / 600, 1);
      cfg.chars.forEach(function (c, i) {
        var a = aspects[i + c.pose]; if (!a) return;
        var b = silhouetteBox(cfg.scale, c.anchor, c.cm[c.pose], a);
        root.querySelector('[data-ms-x="' + i + '"]').value = Math.round(c.anchor.x * 10) / 10;
        root.querySelector('[data-ms-y="' + i + '"]').value = Math.round(c.anchor.y * 10) / 10;
        var im = document.createElementNS(NS, 'image');
        ['x', 'y', 'width', 'height'].forEach(function (k) { im.setAttribute(k, b[k]); });
        im.setAttribute('href', c.url[c.pose]); im.setAttribute('preserveAspectRatio', 'none'); im.setAttribute('opacity', '0.8'); im.style.cursor = 'grab';
        im.addEventListener('pointerdown', function (e) { e.preventDefault(); drag = i; svg.setPointerCapture(e.pointerId); });
        svg.appendChild(im);
        var t = document.createElementNS(NS, 'text');
        t.setAttribute('x', b.anchor.x); t.setAttribute('y', b.anchor.y + 16 * u); t.setAttribute('text-anchor', 'middle'); t.setAttribute('fill', '#fff'); t.setAttribute('stroke', '#000'); t.setAttribute('stroke-width', 0.6 * u); t.setAttribute('font-size', 13 * u); t.setAttribute('pointer-events', 'none');
        t.textContent = c.name + ' · ' + Math.round(b.height) + ' px'; svg.appendChild(t);
      });
    }
    svg.addEventListener('pointermove', function (e) {
      if (drag < 0) return; var r = svg.getBoundingClientRect();
      cfg.chars[drag].anchor = { x: Math.min(Math.max((e.clientX - r.left) / r.width * W, 0), W), y: Math.min(Math.max((e.clientY - r.top) / r.height * H, 0), H) }; draw();
    });
    svg.addEventListener('pointerup', function () { drag = -1; });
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
