import { escape } from './views';
import { ASPECT_MATH } from './cropMath';

interface RegionEditorState {
  base: string;
  token: string;
  generator: 'character';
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

/** Pure box maths shared with the browser script (kept as source text because the CSP forbids inline scripts). */
export const REGION_MATH = `function regionBox(a, b) {
  return { x: Math.min(a.x, b.x), y: Math.min(a.y, b.y), width: Math.abs(b.x - a.x), height: Math.abs(b.y - a.y) };
}
function insideBox(p, box) {
  return box.width > 0 && box.height > 0 && p.x >= box.x && p.x <= box.x + box.width && p.y >= box.y && p.y <= box.y + box.height;
}
function moveBox(box, dx, dy, bounds) {
  return {
    x: Math.round(Math.min(Math.max(box.x + dx, 0), Math.max(bounds.width - box.width, 0))),
    y: Math.round(Math.min(Math.max(box.y + dy, 0), Math.max(bounds.height - box.height, 0))),
    width: box.width, height: box.height
  };
}`;

/** Drawing behaviour (the CSP forbids inline scripts). Coordinates are converted from displayed to source pixels. */
export const REGION_SCRIPT = `(function () {
  ${REGION_MATH}
  ${ASPECT_MATH}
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
    var start = null, ratio = (root.getAttribute('data-aspect') || '').split(':').map(Number);
    var aspect = ratio.length === 2 && ratio[1] > 0 ? ratio[0] / ratio[1] : 0;
    var pick = root.querySelector('[data-region-source]');
    if (pick) pick.addEventListener('change', function () {
      var o = pick.options[pick.selectedIndex]; for (var n in f) f[n].value = ''; img.src = o.getAttribute('data-url'); show();
      root.querySelectorAll('[data-blur-for]').forEach(function (fs) { var on = fs.getAttribute('data-blur-for') === pick.value; fs.disabled = !on; fs.hidden = !on; });
    });
    var form = root.querySelector('#crop-form'), live = root.querySelector('[data-live-preview]'), timer = null;
    function preview() {
      if (!form || !live) return;
      var v = {}; for (var n in f) v[n] = Number(f[n].value);
      if (!(v.width > 0 && v.height > 0)) { live.hidden = true; return; }
      var q = new URLSearchParams();
      new FormData(form).forEach(function (val, key) { q.append(key, val); });
      live.hidden = false; live.src = live.getAttribute('data-preview-url') + '?' + q.toString();
    }
    function schedulePreview() { clearTimeout(timer); timer = setTimeout(preview, 100); }
    root.querySelectorAll('[data-blur-slider]').forEach(function (s) {
      s.addEventListener('input', function () { s.parentNode.querySelector('[data-blur-output]').textContent = s.value; schedulePreview(); });
    });
    if (form) { for (var m in f) f[m].addEventListener('input', schedulePreview); schedulePreview(); }
    if (pick) pick.addEventListener('change', schedulePreview);
    function point(e) {
      var b = img.getBoundingClientRect(), s = scale();
      var px = Math.min(Math.max(e.clientX - b.left, 0), b.width), py = Math.min(Math.max(e.clientY - b.top, 0), b.height);
      return { x: Math.round(px * s.x), y: Math.round(py * s.y) };
    }
    var moving = null;
    function current() { var v = {}; for (var n in f) v[n] = Number(f[n].value); return v; }
    img.addEventListener('pointerdown', function (e) {
      e.preventDefault(); var p = point(e), box = current();
      if (!rect.hidden && insideBox(p, box)) moving = { p: p, box: box }; else start = p;
      img.setPointerCapture(e.pointerId);
    });
    img.addEventListener('pointermove', function (e) {
      if (moving) {
        var q = point(e), m = moveBox(moving.box, q.x - moving.p.x, q.y - moving.p.y, { width: img.naturalWidth, height: img.naturalHeight });
        for (var j in m) f[j].value = m[j]; show(); return;
      }
      if (!start) return; var p = point(e);
      var b = aspect ? lockedRect(start, p, { width: img.naturalWidth, height: img.naturalHeight }, aspect) : regionBox(start, p); for (var k in b) f[k].value = b[k]; show();
    });
    img.addEventListener('pointerup', function () { start = null; moving = null; if (typeof schedulePreview === 'function') schedulePreview(); });
    for (var n in f) f[n].addEventListener('input', show);
    img.addEventListener('load', show); window.addEventListener('resize', show); show();
  }
  document.addEventListener('DOMContentLoaded', function () { document.querySelectorAll('.region-editor').forEach(init); });
})();`;
