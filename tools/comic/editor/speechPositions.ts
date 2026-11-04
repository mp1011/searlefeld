import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { loadPanels, type Bubble, type Panel } from '../panels';
import { characterFileName } from '../stages/character';
import { bubbleTexts, buildBubblesSvg, clampTail, loadFont, metrics, minBoxSize, reconcileBubbles, snapToEdge, type Size } from '../stages/bubbles';
import { readStatus, writeStatus } from '../status';
import { revisitPanel } from '../revisit';
import { pngSize } from '../fsutil';
import { validScene } from '../uiCharacter';
import { confined } from './app';
import { commitPanels, open, PanelError } from './panelEditor';
import { escape } from './views';

/** The editor is offered only for an inked panel with a character image and saved bubbles. */
export function canEditSpeechPositions(panel: Panel, hasImage: boolean): boolean {
  return panel.style !== 'sketch' && hasImage && !!panel.bubbles?.length;
}

/**
 * Checks edited bubbles against the saved ones (same count and speakers, in order), the panel bounds
 * and the minimum size. Returns the bubbles to save.
 */
export function validateBubbleEdits(saved: Bubble[], edited: Bubble[], size: Size): Bubble[] {
  if (edited.length !== saved.length) throw new PanelError(`Expected ${saved.length} bubbles but received ${edited.length}.`);
  const min = minBoxSize(size);
  return edited.map((b, i) => {
    if (b.speaker !== saved[i].speaker) throw new PanelError(`Bubble ${i + 1} is for "${b.speaker}" but the saved bubble is for "${saved[i].speaker}".`);
    const { x, y, width, height } = b.box;
    if (![x, y, width, height, b.tail.x, b.tail.y, ...(b.mouth ? [b.mouth.x, b.mouth.y] : [])].every(Number.isFinite)) throw new PanelError(`Bubble ${i + 1} has a non-numeric position or size.`);
    if (width <= 0 || height <= 0) throw new PanelError(`Bubble ${i + 1} has no size.`);
    const floor = { width: Math.min(min.width, saved[i].box.width), height: Math.min(min.height, saved[i].box.height) }; // a default bubble already smaller than the floor may stay as it is
    if (width < floor.width || height < floor.height) throw new PanelError(`Bubble ${i + 1} is too small (minimum ${floor.width}×${floor.height} pixels).`);
    if (x < 0 || y < 0 || x + width > size.width || y + height > size.height) throw new PanelError(`Bubble ${i + 1} extends past the panel edge (${size.width}×${size.height} pixels).`);
    const r = Math.round;
    const box = { x: r(x), y: r(y), width: r(width), height: r(height) };
    return { speaker: b.speaker, box, tail: b.mouth ? snapToEdge(box, b.tail) : clampTail(box, b.tail, size), ...(b.mouth ? { mouth: { x: Math.round(Math.min(Math.max(b.mouth.x, 0), size.width - 1)), y: Math.round(Math.min(Math.max(b.mouth.y, 0), size.height - 1)) } } : {}) }; // inside the body → just outside the edge; outside the panel → clamped
  });
}

const num = (v: unknown): number => typeof v === 'number' ? v : NaN;

/** Bubbles from the numeric form fields (`bubble.N.x`, …); the fallback and the script both submit these. */
function bubblesFromForm(form: URLSearchParams, saved: Bubble[]): Bubble[] {
  const count = Number(form.get('bubbleCount'));
  if (count !== saved.length) throw new PanelError(`Expected ${saved.length} bubbles but received ${form.get('bubbleCount')}.`);
  const field = (key: string) => { const v = form.get(key); return v === null || !v.trim() ? NaN : Number(v); };
  return saved.map((_, i) => ({
    speaker: form.get(`bubble.${i}.speaker`) ?? '',
    box: { x: field(`bubble.${i}.x`), y: field(`bubble.${i}.y`), width: field(`bubble.${i}.width`), height: field(`bubble.${i}.height`) },
    tail: { x: field(`bubble.${i}.tailX`), y: field(`bubble.${i}.tailY`) },
    ...(form.has(`bubble.${i}.mouthX`) ? { mouth: { x: field(`bubble.${i}.mouthX`), y: field(`bubble.${i}.mouthY`) } } : {}),
  }));
}

/** Preview SVG for dragged boxes (`[{box,tail}]` JSON), drawn by the same code that writes the saved layer. */
export function speechPreviewSvg(root: string, name: string, panelNumber: number, boxesJson: string | null): string {
  const dir = confined(join(root, 'comic_src'), name);
  const file = dir && confined(dir, characterFileName(panelNumber - 1));
  if (!dir || !file) throw new PanelError('Character image not found.', 404);
  const panel = loadPanels(readFileSync(join(dir, 'panels.json'), 'utf8')).panels[panelNumber - 1];
  if (!panel?.bubbles?.length) throw new PanelError('No saved bubbles for this panel.', 404);
  const saved = reconcileBubbles(panel, pngSize(file), loadFont());
  if (!saved.length) throw new PanelError('No saved bubbles for this panel.', 404);
  let raw: unknown;
  try { raw = JSON.parse(boxesJson ?? ''); } catch { throw new PanelError('Invalid bubble data.', 400); }
  if (!Array.isArray(raw) || raw.length !== saved.length) throw new PanelError('Invalid bubble data.', 400);
  const bubbles = raw.map((r, i): Bubble => {
    const edited = { speaker: saved[i].speaker, box: { x: num(r?.box?.x), y: num(r?.box?.y), width: num(r?.box?.width), height: num(r?.box?.height) }, tail: { x: num(r?.tail?.x), y: num(r?.tail?.y) }, ...(Number.isFinite(num(r?.mouth?.x)) && Number.isFinite(num(r?.mouth?.y)) ? { mouth: { x: num(r.mouth.x), y: num(r.mouth.y) } } : {}) };
    const ok = [...Object.values(edited.box), ...Object.values(edited.tail)].every(Number.isFinite) && edited.box.width > 0 && edited.box.height > 0;
    return ok ? edited : saved[i];
  });
  return buildBubblesSvg(bubbles.map((bubble, i) => ({ bubble, text: bubbleTexts(panel, bubbles)[i] })), pngSize(file), loadFont());
}

/**
 * Validates and saves the edited boxes to panels.json and clears this panel's speech approval.
 * The caller then re-renders the layer and composite with the ordinary speech job (no AI involved).
 */
export function saveSpeechPositions(root: string, name: string, form: URLSearchParams): number {
  const { dir, path, text, panels, panel: number } = open(root, name, form);
  const panel = panels.panels[number - 1];
  if (panel.style === 'sketch' || !panel.bubbles?.length) throw new PanelError('This panel has no saved speech bubbles to adjust.');
  const file = confined(dir, characterFileName(number - 1));
  if (!file || !validScene(dir, number - 1)) throw new PanelError('Generate the character scene before adjusting speech.');
  const saved = reconcileBubbles(panel, pngSize(file), loadFont());
  if (!saved.length) throw new PanelError('This panel has no saved speech bubbles to adjust.');
  panel.bubbles = validateBubbleEdits(saved, bubblesFromForm(form, saved), pngSize(file));
  commitPanels(root, path, text, panels);
  const status = readStatus(dir);
  // Like any upstream change (see revisit.ts), the panel must be approved again.
  if (status.accepted?.['6']?.includes(number - 1)) writeStatus(dir, { ...status, ...revisitPanel(status, 6, number - 1) });
  return number;
}

interface EditorState { base: string; token: string; panel: number; image: string; bubbles: Bubble[]; size: Size }

/** Pixel size of the character image for the editor's min-size hints. */
export function characterImageSize(dir: string, panelIndex: number): Size | undefined {
  const file = confined(dir, characterFileName(panelIndex));
  return file ? pngSize(file) : undefined;
}

/** The position editor: image, draggable bubbles over a server-rendered preview, and numeric fallback fields. */
export function speechPositionEditor(s: EditorState): string {
  const min = minBoxSize(s.size);
  // A bubble without a known mouth starts with the handle just beyond its tail tip (not on it, which would hide the tail dot).
  const mouthOf = (b: Bubble): { x: number; y: number } => {
    if (b.mouth) return b.mouth;
    const cx = b.box.x + b.box.width / 2, cy = b.box.y + b.box.height / 2, dx = b.tail.x - cx, dy = b.tail.y - cy, d = Math.hypot(dx, dy) || 1;
    const more = Math.max(2, Math.round(metrics(s.size).tailLength / 2));
    return { x: Math.round(Math.min(s.size.width - 1, Math.max(0, b.tail.x + dx / d * more))), y: Math.round(Math.min(s.size.height - 1, Math.max(0, b.tail.y + dy / d * more))) };
  };
  const nf = (i: number, key: string, label: string, value: number) => `<label>${label}<input name="bubble.${i}.${key}" type="number" step="1" required data-sp-field="${i}.${key}" value="${value}"></label>`;
  const rows = s.bubbles.map((b, i) => `<fieldset><legend>Bubble ${i + 1} · ${escape(b.speaker)}</legend><input type="hidden" name="bubble.${i}.speaker" value="${escape(b.speaker)}"><div class="numbers">${nf(i, 'x', 'x', b.box.x)}${nf(i, 'y', 'y', b.box.y)}${nf(i, 'width', 'width', b.box.width)}${nf(i, 'height', 'height', b.box.height)}${nf(i, 'tailX', 'tail x', b.tail.x)}${nf(i, 'tailY', 'tail y', b.tail.y)}${nf(i, 'mouthX', 'mouth x', mouthOf(b).x)}${nf(i, 'mouthY', 'mouth y', mouthOf(b).y)}</div></fieldset>`).join('');
  const handles = s.bubbles.map((_, i) => `<div data-sp-box="${i}" data-sp-min-width="${Math.min(min.width, s.bubbles[i].box.width)}" data-sp-min-height="${Math.min(min.height, s.bubbles[i].box.height)}" style="position:absolute;box-sizing:border-box;border:2px dashed #0a7;cursor:move">${['nw', 'ne', 'sw', 'se'].map(c => `<span data-sp-handle="${c}" style="position:absolute;width:14px;height:14px;background:#0a7;${c[0] === 'n' ? 'top:-7px' : 'bottom:-7px'};${c[1] === 'w' ? 'left:-7px' : 'right:-7px'};cursor:${c === 'nw' || c === 'se' ? 'nwse' : 'nesw'}-resize"></span>`).join('')}</div>`).join('');
  const tails = s.bubbles.map((_, i) => `<span data-sp-tail="${i}" title="Drag to choose where the tail starts" style="position:absolute;box-sizing:border-box;width:18px;height:18px;margin:-9px 0 0 -9px;border-radius:50%;background:#e60;border:2px solid #fff;cursor:crosshair"></span>`).join('');
  const mouths = s.bubbles.map((_, i) => `<span data-sp-mouth="${i}" title="Drag to mark the speaker's mouth; the tail points at it" style="position:absolute;box-sizing:border-box;width:18px;height:18px;margin:-9px 0 0 -9px;border-radius:2px;background:#06c;z-index:2;border:2px solid #fff;cursor:crosshair"></span>`).join('');
  return `<div class="speech-position-editor" data-sp-preview-url="${s.base}/speech-preview?panel=${s.panel}"><p>Drag a bubble to move it, a corner to resize it, the orange dot to choose where its tail starts, or the blue square to mark the speaker's mouth (the tail points at it). Nothing is saved until you confirm.</p>`
    + `<div class="sp-stage" style="position:relative;display:inline-block;max-width:100%;touch-action:none"><img data-sp-image src="${escape(s.image)}" alt="Character scene" style="display:block;max-width:100%"><img data-sp-preview alt="Bubble preview" style="position:absolute;left:0;top:0;width:100%;height:100%;pointer-events:none">${handles}${tails}${mouths}</div>`
    + `<form method="post" action="${s.base}/speech-positions">${s.token}<input type="hidden" name="bubbleCount" value="${s.bubbles.length}">${rows}<button>Confirm Adjustments</button> <a role="button" href="${s.base}?panel=${s.panel}&amp;stage=6">Cancel</a></form></div>`;
}

/** Client behaviour (the CSP forbids inline scripts). Coordinates are converted between displayed and source pixels. */
export const SPEECH_POSITION_SCRIPT = `(function () {
  function init(root) {
    var img = root.querySelector('[data-sp-image]'), preview = root.querySelector('[data-sp-preview]');
    var boxes = [].slice.call(root.querySelectorAll('[data-sp-box]'));
    var keys = ['x', 'y', 'width', 'height', 'tailX', 'tailY', 'mouthX', 'mouthY'];
    function field(i, k) { return root.querySelector('[data-sp-field="' + i + '.' + k + '"]'); }
    function get(i) { var o = {}; keys.forEach(function (k) { o[k] = Number(field(i, k).value); }); return o; }
    function set(i, o) { for (var k in o) field(i, k).value = Math.round(o[k]); }
    function scale() { return img.clientWidth ? img.naturalWidth / img.clientWidth : 1; }
    function place() {
      var s = scale();
      boxes.forEach(function (el, i) { var v = get(i); el.style.left = v.x / s + 'px'; el.style.top = v.y / s + 'px'; el.style.width = v.width / s + 'px'; el.style.height = v.height / s + 'px'; });
    }
    var tails = [].slice.call(root.querySelectorAll('[data-sp-tail]'));
    function placeTails() { var s = scale(); tails.forEach(function (el, i) { var v = get(i); el.style.left = v.tailX / s + 'px'; el.style.top = v.tailY / s + 'px'; }); }
    var mouths = [].slice.call(root.querySelectorAll('[data-sp-mouth]'));
    function placeMouths() { var s = scale(); mouths.forEach(function (el, i) { var v = get(i); el.style.left = v.mouthX / s + 'px'; el.style.top = v.mouthY / s + 'px'; }); }
    var timer = null;
    function refresh() {
      clearTimeout(timer);
      timer = setTimeout(function () {
        var data = boxes.map(function (_, i) { var v = get(i); return { box: { x: v.x, y: v.y, width: v.width, height: v.height }, tail: { x: v.tailX, y: v.tailY }, mouth: { x: v.mouthX, y: v.mouthY } }; });
        preview.src = root.dataset.spPreviewUrl + '&boxes=' + encodeURIComponent(JSON.stringify(data));
      }, 60);
    }
    function clamp(n, lo, hi) { return Math.min(Math.max(n, lo), hi); }
    var drag = null;
    boxes.forEach(function (el, i) {
      el.addEventListener('pointerdown', function (e) {
        e.preventDefault(); el.setPointerCapture(e.pointerId);
        drag = { i: i, corner: e.target.dataset.spHandle || null, px: e.clientX, py: e.clientY, start: get(i) };
      });
      el.addEventListener('pointermove', function (e) {
        if (!drag || drag.i !== i) return;
        var minW = Number(el.dataset.spMinWidth), minH = Number(el.dataset.spMinHeight);
        var s = scale(), W = img.naturalWidth, H = img.naturalHeight, b = drag.start;
        var dx = (e.clientX - drag.px) * s, dy = (e.clientY - drag.py) * s, o;
        if (!drag.corner) {
          var nx = clamp(b.x + dx, 0, W - b.width), ny = clamp(b.y + dy, 0, H - b.height);
          o = { x: nx, y: ny }; // the tail tip stays put; the server re-attaches its base to the nearest edge
        } else {
          var x1 = b.x, y1 = b.y, x2 = b.x + b.width, y2 = b.y + b.height;
          if (drag.corner[1] === 'w') x1 = clamp(x1 + dx, 0, x2 - minW); else x2 = clamp(x2 + dx, x1 + minW, W);
          if (drag.corner[0] === 'n') y1 = clamp(y1 + dy, 0, y2 - minH); else y2 = clamp(y2 + dy, y1 + minH, H);
          o = { x: x1, y: y1, width: x2 - x1, height: y2 - y1 };
        }
        set(i, o); place(); placeTails(); placeMouths(); refresh();
      });
      el.addEventListener('pointerup', function () { drag = null; });
    });
    var tailDrag = null;
    tails.forEach(function (el, i) {
      el.addEventListener('pointerdown', function (e) { e.preventDefault(); e.stopPropagation(); el.setPointerCapture(e.pointerId); tailDrag = { px: e.clientX, py: e.clientY, x: get(i).tailX, y: get(i).tailY }; });
      el.addEventListener('pointermove', function (e) {
        if (!tailDrag) return;
        var s = scale();
        set(i, { tailX: clamp(tailDrag.x + (e.clientX - tailDrag.px) * s, 0, img.naturalWidth - 1), tailY: clamp(tailDrag.y + (e.clientY - tailDrag.py) * s, 0, img.naturalHeight - 1) });
        placeTails(); refresh();
      });
      el.addEventListener('pointerup', function () { tailDrag = null; });
    });
    boxes.forEach(function (_, i) { keys.forEach(function (k) { field(i, k).addEventListener('input', function () { place(); placeTails(); placeMouths(); refresh(); }); }); });
    var mouthDrag = null;
    mouths.forEach(function (el, i) {
      el.addEventListener('pointerdown', function (e) { e.preventDefault(); e.stopPropagation(); el.setPointerCapture(e.pointerId); mouthDrag = { px: e.clientX, py: e.clientY, x: get(i).mouthX, y: get(i).mouthY }; });
      el.addEventListener('pointermove', function (e) {
        if (!mouthDrag) return;
        var s = scale();
        var mx = clamp(mouthDrag.x + (e.clientX - mouthDrag.px) * s, 0, img.naturalWidth - 1), my = clamp(mouthDrag.y + (e.clientY - mouthDrag.py) * s, 0, img.naturalHeight - 1);
        var o = { mouthX: mx, mouthY: my };
        set(i, o); placeTails(); placeMouths(); refresh();
      });
      el.addEventListener('pointerup', function () { mouthDrag = null; });
    });
    function placeAll() { place(); placeTails(); placeMouths(); }
    img.addEventListener('load', placeAll); window.addEventListener('resize', placeAll); placeAll(); refresh();
  }
  document.addEventListener('DOMContentLoaded', function () { document.querySelectorAll('.speech-position-editor').forEach(init); });
})();`;
