import { existsSync, readFileSync, statSync } from 'node:fs';
import { basename, join } from 'node:path';
import sharp from 'sharp';
import { writeFileAtomic } from '../fsutil';
import { loadPanels, type PanelCharacter } from '../panels';
import { COMIC_SRC_DIR } from '../scaffold';
import { confined, type EditorResponse } from './app';
import type { EditorJobs } from './jobs';
import { page, escape } from './views';
import { PanelError } from './panelEditor';
import { characterSlug } from './characterMain';
import { sourceImagePath } from './characterOnepass';
import { frontLayerPaths, overlayComposite } from './extractCharacter';
import { measuredEntry } from './characterGuide';
import { savedMeasure } from './characterMeasure';
import { readBackgroundRecord } from './backgroundCrop';
import { extractedImageName, overlayImageName, readCharacterRecord, writeCharacterEntry, type CharacterTransform } from './characterStore';

export interface Box { x: number; y: number; w: number; h: number }
export const MIN_SCALE = 0.05, MAX_SCALE = 10;

/**
 * Pure drag/resize maths shared with the browser script (kept as source text because the CSP forbids inline scripts).
 * `box` is the character's content rectangle on the source. `handle` is 'move' or a corner (nw, ne, sw, se); resizing keeps the
 * aspect ratio and the opposite corner fixed.
 */
export const REPOSITION_MATH = `function dragBox(box, handle, dx, dy, minW, maxW) {
  if (handle === 'move') return { x: box.x + dx, y: box.y + dy, w: box.w, h: box.h };
  var w = handle.indexOf('e') >= 0 ? box.w + dx : box.w - dx;
  w = Math.min(Math.max(w, minW), maxW);
  var h = box.h * w / box.w;
  return { x: handle.indexOf('w') >= 0 ? box.x + box.w - w : box.x, y: handle.indexOf('n') >= 0 ? box.y + box.h - h : box.y, w: w, h: h };
}
function boxOf(bbox, t) { return { x: bbox.x * t.scale + t.dx, y: bbox.y * t.scale + t.dy, w: bbox.w * t.scale, h: bbox.h * t.scale }; }
function transformOf(bbox, box) { var s = box.w / bbox.w; return { dx: box.x - bbox.x * s, dy: box.y - bbox.y * s, scale: s }; }`;

const math = new Function(`${REPOSITION_MATH}; return { dragBox: dragBox, boxOf: boxOf, transformOf: transformOf };`)() as {
  dragBox: (box: Box, handle: string, dx: number, dy: number, minW: number, maxW: number) => Box;
  boxOf: (bbox: Box, t: CharacterTransform) => Box;
  transformOf: (bbox: Box, box: Box) => CharacterTransform;
};
export const { dragBox, boxOf, transformOf } = math;

const HANDLES = ['nw', 'ne', 'se', 'sw'];
const HANDLE_POS: Record<string, string> = { nw: 'left:0;top:0', ne: 'left:100%;top:0', se: 'left:100%;top:100%', sw: 'left:0;top:100%' };

/** Browser script: drags/resizes the box around the extracted character, moving a live copy of the extracted image and filling the dx/dy/scale fields. */
export const REPOSITION_SCRIPT = `(function () {
  ${REPOSITION_MATH}
  function init(root) {
    var src = root.querySelector('[data-rp-source]'), ex = root.querySelector('[data-rp-extracted]'), el = root.querySelector('[data-rp-box]');
    var mb = root.querySelector('[data-rp-measured]'), mbox = mb && mb.getAttribute('data-box').split(',').map(Number);
    var f = {}; ['dx', 'dy', 'scale'].forEach(function (n) { f[n] = root.querySelector('[data-rp-field="' + n + '"]'); });
    var b = root.getAttribute('data-bbox').split(',').map(Number), bbox = { x: b[0], y: b[1], w: b[2], h: b[3] };
    var minS = Number(root.getAttribute('data-min-scale')), maxS = Number(root.getAttribute('data-max-scale'));
    function k() { return src.clientWidth / src.naturalWidth; }
    function read() { return { dx: Number(f.dx.value), dy: Number(f.dy.value), scale: Number(f.scale.value) }; }
    function show() {
      var t = read(), x = boxOf(bbox, t), s = k();
      if (mbox) { mb.style.left = mbox[0] * s + 'px'; mb.style.top = mbox[1] * s + 'px'; mb.style.width = mbox[2] * s + 'px'; mb.style.height = mbox[3] * s + 'px'; }
      el.style.left = x.x * s + 'px'; el.style.top = x.y * s + 'px'; el.style.width = x.w * s + 'px'; el.style.height = x.h * s + 'px';
      ex.style.left = t.dx * s + 'px'; ex.style.top = t.dy * s + 'px'; ex.style.width = src.naturalWidth * t.scale * s + 'px';
    }
    var drag = null;
    el.addEventListener('pointerdown', function (e) {
      e.preventDefault(); var h = e.target.getAttribute('data-handle');
      drag = { handle: h || 'move', sx: e.clientX, sy: e.clientY, box: boxOf(bbox, read()) }; el.setPointerCapture(e.pointerId);
    });
    el.addEventListener('pointermove', function (e) {
      if (!drag) return; var s = k();
      var r = dragBox(drag.box, drag.handle, (e.clientX - drag.sx) / s, (e.clientY - drag.sy) / s, bbox.w * minS, bbox.w * maxS);
      var t = transformOf(bbox, r);
      f.dx.value = Math.round(t.dx); f.dy.value = Math.round(t.dy); f.scale.value = Math.round(t.scale * 10000) / 10000; show();
    });
    el.addEventListener('pointerup', function () { drag = null; });
    for (var n in f) f[n].addEventListener('input', show);
    src.addEventListener('load', show); window.addEventListener('resize', show); show();
  }
  document.addEventListener('DOMContentLoaded', function () { document.querySelectorAll('.reposition-editor').forEach(init); });
})();`;

/** Bounding box of the extracted image's non-transparent pixels; the whole image when it is fully transparent. */
export async function contentBounds(extractedPath: string): Promise<Box> {
  const { data, info } = await sharp(extractedPath).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  let minX = info.width, minY = info.height, maxX = -1, maxY = -1;
  for (let y = 0; y < info.height; y++) for (let x = 0; x < info.width; x++) {
    if (data[(y * info.width + x) * 4 + 3] === 0) continue;
    if (x < minX) minX = x; if (x > maxX) maxX = x; if (y < minY) minY = y; if (y > maxY) maxY = y;
  }
  return maxX < 0 ? { x: 0, y: 0, w: info.width, h: info.height } : { x: minX, y: minY, w: maxX - minX + 1, h: maxY - minY + 1 };
}

interface Located { dir: string; panelIndex: number; charIndex: number; characters: PanelCharacter[]; name: string; transform: CharacterTransform; layerOrder: number }

/** Resolves the addressed character and checks that its extracted image is the current one. */
function locate(root: string, comic: string, panelNumber: number, charIndex: number): Located {
  const dir = confined(join(root, COMIC_SRC_DIR), comic);
  if (!dir || !statSync(dir).isDirectory()) throw new PanelError('Comic not found.', 404);
  const panel = loadPanels(readFileSync(join(dir, 'panels.json'), 'utf8')).panels[panelNumber - 1];
  if (!Number.isInteger(panelNumber) || !panel) throw new PanelError('Choose a valid panel.', 400);
  if (!Number.isInteger(charIndex) || !panel.characters[charIndex]) throw new PanelError('Choose a valid character.', 400);
  if (panel.characters[charIndex].overlayOnly) throw new PanelError('This character is marked Overlay Only.', 422);
  const count = panel.characters.length, name = panel.characters[charIndex].character;
  const entry = readCharacterRecord(dir, panelNumber - 1, count).characters[charIndex];
  if (entry.stage !== 'render') throw new PanelError('This character is not in the Render phase.', 409);
  if (entry.image !== 'extracted' || !existsSync(join(dir, extractedImageName(panelNumber - 1, name)))) throw new PanelError('Extract the character before repositioning it.', 409);
  return { dir, panelIndex: panelNumber - 1, charIndex, characters: panel.characters, name, layerOrder: entry.layerOrder, transform: entry.transform ?? { dx: 0, dy: 0, scale: 1 } };
}

/** Drag and resize editor for the extracted image, starting at the saved transform. */
export async function repositionView(root: string, comic: string, panelNumber: number, charIndex: number): Promise<string> {
  const t = locate(root, comic, panelNumber, charIndex);
  const bbox = await contentBounds(join(t.dir, extractedImageName(t.panelIndex, t.name)));
  const url = (file: string) => `/assets/comics/${encodeURIComponent(comic)}/${encodeURIComponent(file)}?v=${Math.floor(statSync(join(t.dir, file)).mtimeMs)}`;
  const source = basename(sourceImagePath(t.dir, t.panelIndex, t.characters, t.charIndex));
  const back = `/comics/${encodeURIComponent(comic)}?panel=${panelNumber}&amp;stage=5&amp;character=${encodeURIComponent(characterSlug(t.name))}`;
  const measured = measuredEntry(savedMeasure(root, t.dir, t.panelIndex, t.characters), t.name);
  const outline = measured ? `<div data-rp-measured data-box="${measured.box.x},${measured.box.y},${measured.box.w},${measured.box.h}" title="Measured box for ${escape(t.name)}" style="position:absolute;box-sizing:border-box;border:2px solid #00e5ff;outline:1px solid #000;pointer-events:none"></div>` : '';
  const field = (name: string, value: number, step: string) => `<label>${name}<input name="${name}" type="number" step="${step}" value="${value}" data-rp-field="${name}"></label>`;
  const handles = HANDLES.map(h => `<span data-handle="${h}" style="position:absolute;${HANDLE_POS[h]};width:12px;height:12px;margin:-6px 0 0 -6px;background:#ffeb00;border:1px solid #000;cursor:${h}-resize;touch-action:none"></span>`).join('');
  return `<script src="/assets/reposition.js" defer></script><h1>Reposition Character</h1><p>Drag the box to move ${escape(t.name)} over the source image; drag a corner to resize (aspect ratio is locked).</p>`
    + `<div class="reposition-editor" data-bbox="${bbox.x},${bbox.y},${bbox.w},${bbox.h}" data-min-scale="${MIN_SCALE}" data-max-scale="${MAX_SCALE}">`
    + `<div style="position:relative;display:inline-block;max-width:100%;overflow:hidden;touch-action:none"><img data-rp-source src="${escape(url(source))}" alt="Source image" style="display:block;width:auto;max-width:100%;max-height:calc(100vh - 260px)">`
    + `<img data-rp-extracted src="${escape(url(extractedImageName(t.panelIndex, t.name)))}" alt="Extracted character" style="position:absolute;left:0;top:0;max-width:none;max-height:none;pointer-events:none">`
    + outline + `<div data-rp-box style="position:absolute;box-sizing:border-box;border:2px dashed #ffeb00;outline:1px solid #000;cursor:move;touch-action:none">${handles}</div></div>`
    + `<form method="post" action="/comics/${encodeURIComponent(comic)}/character-reposition"><input type="hidden" name="panel" value="${panelNumber}"><input type="hidden" name="character" value="${charIndex}">`
    + `<div class="numbers">${field('dx', t.transform.dx, '1')}${field('dy', t.transform.dy, '1')}${field('scale', t.transform.scale, '0.01')}</div>`
    + `<button>Save Position</button> <a role="button" href="${back}">Cancel</a></form></div>`;
}

/** Validates a transform; returns the cleaned value or an error message. */
export function parseTransform(form: URLSearchParams): CharacterTransform | string {
  const num = (k: string) => { const v = (form.get(k) ?? '').trim(); return v !== '' && Number.isFinite(Number(v)) ? Number(v) : NaN; };
  const dx = num('dx'), dy = num('dy'), scale = num('scale');
  if ([dx, dy, scale].some(Number.isNaN)) return 'Position and scale must be numbers.';
  if (scale < MIN_SCALE || scale > MAX_SCALE) return `Scale must be between ${MIN_SCALE} and ${MAX_SCALE}.`;
  return { dx: Math.round(dx), dy: Math.round(dy), scale: Math.round(scale * 10000) / 10000 };
}

/** Stores the transform and rebuilds the overlay from the unchanged extracted image. Returns the panel number; writes nothing on invalid input. */
export async function saveReposition(root: string, comic: string, form: URLSearchParams): Promise<number> {
  const number = Number(form.get('panel')), charIndex = Number(form.get('character'));
  const t = locate(root, comic, number, charIndex);
  const transform = parseTransform(form);
  if (typeof transform === 'string') throw new PanelError(transform, 400);
  const overlay = await overlayComposite(sourceImagePath(t.dir, t.panelIndex, t.characters, t.charIndex), join(t.dir, extractedImageName(t.panelIndex, t.name)), frontLayerPaths(root, t.dir, t.panelIndex, t.layerOrder), transform, readBackgroundRecord(t.dir, t.panelIndex)?.region);
  const count = t.characters.length;
  const latest = readCharacterRecord(t.dir, t.panelIndex, count).characters[t.charIndex];
  if (latest.stage !== 'render' || latest.image !== 'extracted') throw new PanelError('The character changed during saving. Reopen the editor.', 409);
  writeFileAtomic(join(t.dir, overlayImageName(t.panelIndex, t.name)), overlay);
  writeCharacterEntry(t.dir, t.panelIndex, count, t.charIndex, { ...latest, transform });
  return number;
}

/** Async reposition routes (GET editor, POST save). Undefined when the request is not one of them. */
export async function routeRepositionAction(jobs: EditorJobs, method: string, rawPath: string, body = ''): Promise<EditorResponse | undefined> {
  const match = /^\/comics\/([^/]+)\/character-reposition$/.exec(rawPath.split('?')[0]);
  if (!match) return undefined;
  const name = decodeURIComponent(match[1]);
  try {
    if (method === 'GET') {
      const q = new URL(rawPath, 'http://local').searchParams;
      return { status: 200, type: 'text/html; charset=utf-8', body: page('Reposition Character', await repositionView(jobs.root, name, Number(q.get('panel')), Number(q.get('character')))) };
    }
    if (method !== 'POST') return undefined;
    if (jobs.list().some(job => job.comic === name && (job.state === 'running' || job.state === 'awaiting_review'))) throw new PanelError('Wait for the current generation or review to finish.', 409);
    const form = new URLSearchParams(body);
    const panel = await saveReposition(jobs.root, name, form);
    const character = loadPanels(readFileSync(join(jobs.root, COMIC_SRC_DIR, name, 'panels.json'), 'utf8')).panels[panel - 1].characters[Number(form.get('character'))].character;
    return { status: 303, type: 'text/plain', body: '', location: `/comics/${encodeURIComponent(name)}?panel=${panel}&stage=5&character=${encodeURIComponent(characterSlug(character))}` };
  } catch (error) {
    const status = error instanceof PanelError ? error.status : 409;
    return { status, type: 'text/html; charset=utf-8', body: page('Cannot reposition', `<p role="alert">${escape((error as Error).message)}</p><p>Nothing was changed.</p>`) };
  }
}
