import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import sharp, { type OverlayOptions } from 'sharp';
import { PanelError } from './panelEditor';
import { confined } from './app';
import { COMIC_SRC_DIR } from '../scaffold';
import { loadPanels } from '../panels';
import { writeFileAtomic } from '../fsutil';
import { backgroundFileName, panelPixelSize } from '../stages/background';
import { listLayers } from './layerStore';
import { readBackgroundRecord } from './backgroundCrop';
import { readCharacterRecord, resetToPositional, validateDrawRegion, withPlaceholderRect, writeCharacterEntry, type DrawRegion } from './characterStore';
import { placeholderLayerName, positionalImageName } from './characterPositional';

/**
 * Pure drag/resize maths shared with the browser script (kept as source text because the CSP forbids inline scripts).
 * `handle` is 'move' or a compass handle (n, s, e, w, ne, nw, se, sw). Resizing is free (non-uniform); the result
 * always stays inside `bounds` and is at least 1x1.
 */
export const PLACEHOLDER_MATH = `function dragRect(rect, handle, dx, dy, bounds) {
  var l = rect.x, t = rect.y, r = rect.x + rect.w, b = rect.y + rect.h;
  var clamp = function (v, lo, hi) { return Math.min(Math.max(v, lo), hi); };
  if (handle === 'move') {
    var mx = clamp(dx, -l, bounds.width - r), my = clamp(dy, -t, bounds.height - b);
    return { x: l + mx, y: t + my, w: rect.w, h: rect.h };
  }
  if (handle.indexOf('w') >= 0) l = clamp(l + dx, 0, r - 1);
  if (handle.indexOf('e') >= 0) r = clamp(r + dx, l + 1, bounds.width);
  if (handle.indexOf('n') >= 0) t = clamp(t + dy, 0, b - 1);
  if (handle.indexOf('s') >= 0) b = clamp(b + dy, t + 1, bounds.height);
  return { x: l, y: t, w: r - l, h: b - t };
}`;

export const dragRect = new Function(`${PLACEHOLDER_MATH}; return dragRect;`)() as
  (rect: DrawRegion, handle: string, dx: number, dy: number, bounds: { width: number; height: number }) => DrawRegion;

const HANDLES = ['nw', 'n', 'ne', 'e', 'se', 's', 'sw', 'w'];
const HANDLE_POS: Record<string, string> = { nw: 'left:0;top:0', n: 'left:50%;top:0', ne: 'left:100%;top:0', e: 'left:100%;top:50%', se: 'left:100%;top:100%', s: 'left:50%;top:100%', sw: 'left:0;top:100%', w: 'left:0;top:50%' };

/** Overlay markup (rectangle plus eight handles) the client script drives; `data-placeholder-*` hooks are read by PLACEHOLDER_SCRIPT. */
export function placeholderHandles(): string {
  return `<div data-placeholder-rect style="position:absolute;box-sizing:border-box;border:2px dashed #ffeb00;outline:1px solid #000;cursor:move;touch-action:none">`
    + HANDLES.map(h => `<span data-handle="${h}" style="position:absolute;${HANDLE_POS[h]};width:12px;height:12px;margin:-6px 0 0 -6px;background:#ffeb00;border:1px solid #000;cursor:${h}-resize;touch-action:none"></span>`).join('')
    + '</div>';
}

/** Pointer drag/resize of the placeholder; mirrors the rect into the x/y/width/height fields and refreshes the live preview on release. */
export const PLACEHOLDER_SCRIPT = `(function () {
  ${PLACEHOLDER_MATH}
  function init(root) {
    var img = root.querySelector('[data-placeholder-image]'), box = root.querySelector('[data-placeholder-rect]');
    var preview = root.querySelector('[data-placeholder-preview]');
    var f = {}; ['x', 'y', 'w', 'h'].forEach(function (n) { f[n] = root.querySelector('[data-placeholder-field="' + n + '"]'); });
    function bounds() { return { width: img.naturalWidth, height: img.naturalHeight }; }
    function scale() { return img.naturalWidth / img.clientWidth; }
    function read() { return { x: Number(f.x.value), y: Number(f.y.value), w: Number(f.w.value), h: Number(f.h.value) }; }
    function show() {
      var s = scale(), r = read();
      box.style.left = r.x / s + 'px'; box.style.top = r.y / s + 'px'; box.style.width = r.w / s + 'px'; box.style.height = r.h / s + 'px';
    }
    function refresh() {
      if (!preview) return; var r = read();
      preview.src = preview.getAttribute('data-preview-url') + '&x=' + r.x + '&y=' + r.y + '&w=' + r.w + '&h=' + r.h;
    }
    var drag = null;
    box.addEventListener('pointerdown', function (e) {
      e.preventDefault(); var h = e.target.getAttribute('data-handle');
      drag = { handle: h || 'move', sx: e.clientX, sy: e.clientY, rect: read() }; box.setPointerCapture(e.pointerId);
    });
    box.addEventListener('pointermove', function (e) {
      if (!drag) return; var s = scale();
      var r = dragRect(drag.rect, drag.handle, Math.round((e.clientX - drag.sx) * s), Math.round((e.clientY - drag.sy) * s), bounds());
      for (var k in r) f[k].value = r[k]; show();
    });
    box.addEventListener('pointerup', function () { if (drag) { drag = null; refresh(); } });
    for (var n in f) f[n].addEventListener('input', function () { show(); refresh(); });
    img.addEventListener('load', show); window.addEventListener('resize', show); show();
  }
  document.addEventListener('DOMContentLoaded', function () { document.querySelectorAll('.placeholder-editor').forEach(init); });
})();`;

/**
 * Panel-sized preview: the background, the placeholder (its layer cropped to the saved rect and stretched into `rect`),
 * then every background layer ordered above the character's layer order. Writes nothing.
 */
export async function placeholderPreview(root: string, comic: string, panelNumber: number, charIndex: number, rect?: DrawRegion): Promise<Buffer> {
  const dir = confined(join(root, COMIC_SRC_DIR), comic);
  if (!dir) throw new PanelError('Comic not found.', 404);
  const i = panelNumber - 1;
  const panel = loadPanels(readFileSync(join(dir, 'panels.json'), 'utf8')).panels[i];
  if (!panel || !panel.characters[charIndex]) throw new PanelError('Choose a valid panel and character.', 400);
  const size = panelPixelSize(panel);
  const entry = readCharacterRecord(dir, i, panel.characters.length).characters[charIndex];
  const saved = entry.placeholderRect, layerFile = join(dir, placeholderLayerName(i, charIndex));
  if (!saved || !existsSync(layerFile)) throw new PanelError('Render the Positional placeholder first.', 409);
  const target = rect ?? saved;
  const problem = validateDrawRegion(target, size);
  if (problem) throw new PanelError(problem, 400);
  const background = join(dir, backgroundFileName(i));
  if (!existsSync(background)) throw new PanelError('Generate a background first.', 409);
  const placeholder = await sharp(layerFile).extract({ left: saved.x, top: saved.y, width: saved.w, height: saved.h })
    .resize(target.w, target.h, { fit: 'fill' }).png().toBuffer();
  const overlays: OverlayOptions[] = [{ input: placeholder, left: target.x, top: target.y }];
  const record = readBackgroundRecord(dir, i);
  if (record) {
    const region = record.region;
    for (const layer of listLayers(root, record.source).filter(l => l.order > entry.layerOrder)) {
      const path = join(root, 'agent_docs/comic_notes/reference_images', layer.image);
      if (!existsSync(path)) continue;
      const over = await sharp(path).ensureAlpha().extract({ left: region.x, top: region.y, width: region.width, height: region.height })
        .resize(size.width, size.height, { fit: 'fill' }).png().toBuffer();
      overlays.push({ input: over, left: 0, top: 0 });
    }
  }
  return sharp(background).ensureAlpha().composite(overlays).png().toBuffer();
}

const parseRect = (form: URLSearchParams): DrawRegion => {
  const int = (k: string) => { const t = (form.get(k) ?? '').trim(); return /^\d+$/.test(t) ? Number(t) : NaN; };
  return { x: int('x'), y: int('y'), w: int('width'), h: int('height') };
};

/** Validates and saves the placeholder rect, restretching the placeholder layer to it. Writes nothing on invalid input. */
export async function savePlaceholderRect(root: string, comic: string, form: URLSearchParams): Promise<number> {
  const dir = confined(join(root, COMIC_SRC_DIR), comic);
  if (!dir) throw new PanelError('Comic not found.', 404);
  const number = Number(form.get('panel')), charIndex = Number(form.get('character'));
  const panel = loadPanels(readFileSync(join(dir, 'panels.json'), 'utf8')).panels[number - 1];
  if (!Number.isInteger(number) || !panel) throw new PanelError('Choose a valid panel.', 400);
  if (!Number.isInteger(charIndex) || !panel.characters[charIndex]) throw new PanelError('Choose a valid character.', 400);
  const entry = readCharacterRecord(dir, number - 1, panel.characters.length).characters[charIndex];
  if (entry.stage === 'pre-render') throw new PanelError('Confirm Pre-Render and render the Positional placeholder first.', 409);
  const rect = parseRect(form), size = panelPixelSize(panel);
  const problem = validateDrawRegion(rect, size);
  if (problem) throw new PanelError(problem, 400);
  const saved = entry.placeholderRect, layerFile = join(dir, placeholderLayerName(number - 1, charIndex));
  if (!saved || !existsSync(layerFile)) throw new PanelError('Render the Positional placeholder first.', 409);
  const stretched = await sharp(layerFile).extract({ left: saved.x, top: saved.y, width: saved.w, height: saved.h })
    .resize(rect.w, rect.h, { fit: 'fill' }).png().toBuffer();
  const canvas = await sharp({ create: { width: size.width, height: size.height, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } } })
    .composite([{ input: stretched, left: rect.x, top: rect.y }]).png().toBuffer();
  const redrawn = await placeholderPreview(root, comic, number, charIndex, rect);
  writeFileAtomic(layerFile, canvas);
  writeFileAtomic(join(dir, positionalImageName(number - 1, charIndex)), redrawn);
  // Repositioning from a later phase discards that character's full render and returns it to Positional.
  resetToPositional(dir, number - 1, charIndex, panel);
  writeCharacterEntry(dir, number - 1, panel.characters.length, charIndex, withPlaceholderRect(readCharacterRecord(dir, number - 1, panel.characters.length).characters[charIndex], rect));
  return number;
}
