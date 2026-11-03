import { escape } from './views';

interface RegionEditorState {
  base: string;
  token: string;
  generator: 'background' | 'character';
  image: string;
  panel: number;
  /** Last region job (may be rejected), used to preselect the rectangle for the same panel and stage. */
  last?: { panel: number; kind: string; x: number; y: number; width: number; height: number; request: string };
}

/** The drawing step: the image with a draggable rectangle, numeric fallback fields (source pixels) and the request. */
export function regionEditor(s: RegionEditorState): string {
  const last = s.last && s.last.panel === s.panel && s.last.kind === s.generator ? s.last : undefined;
  const num = (name: string, label: string, value?: number) => `<label>${label}<input name="${name}" type="number" min="0" step="1" required data-region-field="${name}"${value !== undefined ? ` value="${value}"` : ''}></label>`;
  return `<div class="region-editor"><p>Drag over the image to select the area to change, or type the box in source-image pixels.</p>`
    + `<div class="region-stage" style="position:relative;display:inline-block;max-width:100%;touch-action:none"><img data-region-image src="${escape(s.image)}" alt="Image to edit" style="display:block;max-width:100%;cursor:crosshair"><div data-region-rect hidden style="position:absolute;box-sizing:border-box;border:3px solid #ffeb00;outline:1px solid #000;pointer-events:none"></div></div>`
    + `<form method="post" action="${s.base}/region">${s.token}<input type="hidden" name="generator" value="${s.generator}">`
    + `<div class="numbers">${num('x', 'x', last?.x)}${num('y', 'y', last?.y)}${num('width', 'width', last?.width)}${num('height', 'height', last?.height)}</div>`
    + `<label>Describe the change inside the region<textarea name="request" rows="3" required placeholder="e.g. replace the lamp with a candle">${escape(last?.request ?? '')}</textarea></label><button>Edit Region</button></form></div>`;
}

/** Drawing behaviour (the CSP forbids inline scripts). Coordinates are converted from displayed to source pixels. */
export const REGION_SCRIPT = `(function () {
  function init(root) {
    var img = root.querySelector('[data-region-image]'), rect = root.querySelector('[data-region-rect]');
    var f = {}; ['x', 'y', 'width', 'height'].forEach(function (n) { f[n] = root.querySelector('[data-region-field="' + n + '"]'); });
    function scale() { return { x: img.naturalWidth / img.clientWidth, y: img.naturalHeight / img.clientHeight }; }
    function show() {
      var s = scale(), v = {}; for (var n in f) v[n] = Number(f[n].value);
      if (!(v.width > 0 && v.height > 0) || !img.naturalWidth) { rect.hidden = true; return; }
      rect.hidden = false; rect.style.left = v.x / s.x + 'px'; rect.style.top = v.y / s.y + 'px';
      rect.style.width = v.width / s.x + 'px'; rect.style.height = v.height / s.y + 'px';
    }
    var start = null;
    function point(e) {
      var b = img.getBoundingClientRect(), s = scale();
      var px = Math.min(Math.max(e.clientX - b.left, 0), b.width), py = Math.min(Math.max(e.clientY - b.top, 0), b.height);
      return { x: Math.round(px * s.x), y: Math.round(py * s.y) };
    }
    img.addEventListener('pointerdown', function (e) { e.preventDefault(); start = point(e); img.setPointerCapture(e.pointerId); });
    img.addEventListener('pointermove', function (e) {
      if (!start) return; var p = point(e);
      f.x.value = Math.min(start.x, p.x); f.y.value = Math.min(start.y, p.y);
      f.width.value = Math.abs(p.x - start.x); f.height.value = Math.abs(p.y - start.y); show();
    });
    img.addEventListener('pointerup', function () { start = null; });
    for (var n in f) f[n].addEventListener('input', show);
    img.addEventListener('load', show); window.addEventListener('resize', show); show();
  }
  document.addEventListener('DOMContentLoaded', function () { document.querySelectorAll('.region-editor').forEach(init); });
})();`;
