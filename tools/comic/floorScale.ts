/** Floor-scale model for a location image: a floor rectangle (4 image-pixel corners + real cm size) and an optional vertical reference. */
export interface Pt { x: number; y: number }
export interface VerticalRef { base: Pt; top: Pt; heightCm: number; label: string }
export interface FloorScale {
  source: string;
  /** Floor corners in image pixels, in floor order: (0,0), (widthCm,0), (widthCm,depthCm), (0,depthCm). */
  quad: [Pt, Pt, Pt, Pt];
  widthCm: number;
  depthCm: number;
  verticalRef?: VerticalRef;
  /** Adjustment to the estimated scale from editing the floor dimensions. */
  characterScale?: number;
  origin: 'human' | 'ai';
  updated: string;
}
/** A silhouette's image-pixel box; `anchor` (its bottom-centre) is the requested point, moved just below the horizon if it was above it. */
export interface SilhouetteBox { anchor: Pt; x: number; y: number; width: number; height: number }
/** One reference character used to fit the floor: where it stands, its real height and the height in image pixels the user gave it. */
export interface FitObservation { anchor: Pt; heightCm: number; heightPx: number }
/** `residuals` are (predicted - chosen) / chosen px height per observation. */
export type FitResult = { scale: FloorScale; residuals: number[]; mode: 'width' | 'same-depth' | 'calibrated' } | { error: string };
/** Horizon line a*x + b*y + c = 0 with a^2 + b^2 = 1, oriented so the floor side has positive signed distance. */
export interface HorizonLine { a: number; b: number; c: number }

/**
 * Pure maths shared with the browser script (kept as source text because the CSP forbids inline scripts).
 * Upright verticals are assumed throughout (no 3-point perspective).
 */
export const FLOOR_MATH = `function fsMat(s) {
  var q = s.quad, x0 = q[0].x, y0 = q[0].y, x1 = q[1].x, y1 = q[1].y, x2 = q[2].x, y2 = q[2].y, x3 = q[3].x, y3 = q[3].y;
  var dx1 = x1 - x2, dx2 = x3 - x2, dx3 = x0 - x1 + x2 - x3, dy1 = y1 - y2, dy2 = y3 - y2, dy3 = y0 - y1 + y2 - y3;
  var g = 0, h = 0;
  if (Math.abs(dx3) > 1e-12 || Math.abs(dy3) > 1e-12) {
    var den = dx1 * dy2 - dx2 * dy1;
    g = (dx3 * dy2 - dx2 * dy3) / den; h = (dx1 * dy3 - dx3 * dy1) / den;
  }
  var a = x1 - x0 + g * x1, b = x3 - x0 + h * x3, d = y1 - y0 + g * y1, e = y3 - y0 + h * y3;
  return [a / s.widthCm, b / s.depthCm, x0, d / s.widthCm, e / s.depthCm, y0, g / s.widthCm, h / s.depthCm, 1];
}
function fsInv(m) {
  var a = m[0], b = m[1], c = m[2], d = m[3], e = m[4], f = m[5], g = m[6], h = m[7], i = m[8];
  return [e * i - f * h, c * h - b * i, b * f - c * e, f * g - d * i, a * i - c * g, c * d - a * f, d * h - e * g, b * g - a * h, a * e - b * d];
}
function fsApply(m, x, y) { var w = m[6] * x + m[7] * y + m[8]; return { x: (m[0] * x + m[1] * y + m[2]) / w, y: (m[3] * x + m[4] * y + m[5]) / w }; }
function floorToImage(s, f) { return fsApply(fsMat(s), f.x, f.y); }
function imageToFloor(s, p) { return fsApply(fsInv(fsMat(s)), p.x, p.y); }
function fsCross(u, v) { return [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]]; }
function fsUnit(v) { var n = Math.sqrt(v[0] * v[0] + v[1] * v[1] + v[2] * v[2]) || 1; return [v[0] / n, v[1] / n, v[2] / n]; }
function horizon(s) {
  var q = s.quad, P = q.map(function (p) { return [p.x, p.y, 1]; });
  var v1 = fsUnit(fsCross(fsCross(P[0], P[1]), fsCross(P[3], P[2])));
  var v2 = fsUnit(fsCross(fsCross(P[1], P[2]), fsCross(P[0], P[3])));
  if (Math.abs(v1[2]) < 1e-9 && Math.abs(v2[2]) < 1e-9) return undefined;
  var l = fsCross(v1, v2), n = Math.sqrt(l[0] * l[0] + l[1] * l[1]);
  if (!(n > 1e-12)) return undefined;
  var cx = (q[0].x + q[1].x + q[2].x + q[3].x) / 4, cy = (q[0].y + q[1].y + q[2].y + q[3].y) / 4;
  var sign = (l[0] * cx + l[1] * cy + l[2]) < 0 ? -1 : 1;
  return { a: sign * l[0] / n, b: sign * l[1] / n, c: sign * l[2] / n };
}
function fsDist(h, p) { return h.a * p.x + h.b * p.y + h.c; }
function isCalibrated(s) { return !!s.verticalRef && !!horizon(s); }
function pxPerCmAt(s, p) {
  var h = horizon(s), r = s.verticalRef;
  if (h && r) {
    var db = fsDist(h, r.base), len = Math.sqrt(Math.pow(r.top.x - r.base.x, 2) + Math.pow(r.top.y - r.base.y, 2));
    if (db > 0 && len > 0) return Math.max(fsDist(h, p), 0) * len / (r.heightCm * db);
  }
  var f = imageToFloor(s, p), m = fsMat(s), a = fsApply(m, f.x - 0.5, f.y), b = fsApply(m, f.x + 0.5, f.y);
  return Math.sqrt(Math.pow(b.x - a.x, 2) + Math.pow(b.y - a.y, 2)) * (s.characterScale || 1);
}
function clampBelowHorizon(s, p) {
  var h = horizon(s), d = h ? fsDist(h, p) : 1;
  return d >= 1 ? p : { x: p.x + (1 - d) * h.a, y: p.y + (1 - d) * h.b };
}
function silhouetteBox(s, anchor, heightCm, aspect) {
  var p = clampBelowHorizon(s, anchor);
  return pixelBox(p, heightCm * pxPerCmAt(s, p), aspect);
}
function pixelBox(anchor, height, aspect) {
  var width = height * aspect;
  return { anchor: anchor, x: anchor.x - width / 2, y: anchor.y - height, width: width, height: height };
}
function boxIntersectsPanel(box, size) {
  return Number.isFinite(box.x) && Number.isFinite(box.y) && Number.isFinite(box.width) && Number.isFinite(box.height) &&
    box.width > 0 && box.height > 0 && box.x < size.width && box.y < size.height &&
    box.x + box.width > 0 && box.y + box.height > 0;
}
function scaleFactor(s, anchor, heightCm, heightPx) { return heightPx / (heightCm * pxPerCmAt(s, clampBelowHorizon(s, anchor))); }
function sizedBox(s, anchor, heightCm, aspect, heightPx) {
  if (!(heightPx > 0)) return silhouetteBox(s, anchor, heightCm, aspect);
  return pixelBox(clampBelowHorizon(s, anchor), heightPx, aspect);
}
function resizeHeightPx(anchor, pointer) { return Math.max(anchor.y - pointer.y, 4); }
function fitResiduals(s, obs) { return obs.map(function (o) { return silhouetteBox(s, o.anchor, o.heightCm, 1).height / o.heightPx - 1; }); }
function fitWidth(s, obs, mode) {
  var sum = 0;
  obs.forEach(function (o) { sum += Math.log((o.heightPx / o.heightCm) / pxPerCmAt(s, clampBelowHorizon(s, o.anchor))); });
  var f = Math.exp(sum / obs.length), out = JSON.parse(JSON.stringify(s));
  out.widthCm = s.widthCm / f;
  if (out.verticalRef) out.verticalRef.heightCm = s.verticalRef.heightCm / f;
  return { scale: out, residuals: fitResiduals(out, obs), mode: mode };
}
function shiftFar(s, t) {
  var q = s.quad, idx = [0, 1, 2, 3].sort(function (i, j) { return q[i].y - q[j].y; }).slice(0, 2), a = idx[0], b = idx[1];
  if ((a + 1) % 4 !== b && (b + 1) % 4 !== a) return undefined;
  var mx = (q[a].x + q[b].x) / 2, my = (q[a].y + q[b].y) / 2, out = JSON.parse(JSON.stringify(s));
  delete out.verticalRef;
  [a, b].forEach(function (i) { out.quad[i] = { x: mx + (q[i].x - mx) * (1 + t), y: my + (q[i].y - my) * (1 + t) }; });
  return out;
}
function fitAt(s, obs, t) {
  var c = shiftFar(s, t); if (!c || validateScale(c)) return undefined;
  var h = horizon(c); if (!h) return undefined;
  var num = 0, den = 0, ds = [], ms = [];
  for (var i = 0; i < obs.length; i++) {
    var d = fsDist(h, obs[i].anchor); if (d < 1) return undefined;
    var m = obs[i].heightPx / obs[i].heightCm; ds.push(d); ms.push(m); num += d / m; den += (d / m) * (d / m);
  }
  var k = num / den, err = 0;
  for (var j = 0; j < ds.length; j++) { var r = k * ds[j] / ms[j] - 1; err += r * r; }
  return { scale: c, k: k, h: h, err: err };
}
function fitFloor(s, obs) {
  if (!obs.length) return { error: 'Add at least one standing reference character first.' };
  if (obs.length < 2) return fitWidth(s, obs, 'width');
  var h0 = horizon(s), ds = h0 ? obs.map(function (o) { return fsDist(h0, o.anchor); }) : [];
  if (!h0 || Math.max.apply(null, ds) - Math.min.apply(null, ds) < 1) return fitWidth(s, obs, 'same-depth');
  var best, i;
  function tryT(t) { var f = fitAt(s, obs, t); if (f && (!best || f.err < best.f.err)) best = { f: f, t: t }; }
  for (i = 0; i <= 390; i++) tryT(-0.9 + i * 0.01);
  if (!best) return { error: 'No floor shape fits those sizes. Move the characters further apart or adjust the corners.' };
  var centre = best.t; for (i = -20; i <= 20; i++) tryT(centre + i * 0.0005);
  var f = best.f, base = obs.reduce(function (p, o) { return o.anchor.y > p.y ? o.anchor : p; }, obs[0].anchor);
  var len = f.k * 100 * fsDist(f.h, base), out = f.scale;
  delete out.characterScale;
  out.verticalRef = { base: { x: base.x, y: base.y }, top: { x: base.x - f.h.a * len, y: base.y - f.h.b * len }, heightCm: 100, label: 'Estimated from characters' };
  var problem = validateScale(out);
  if (problem) return { error: problem };
  var residuals = fitResiduals(out, obs), worst = Math.max.apply(null, residuals.map(Math.abs));
  if (worst > 0.25) return { error: 'No floor shape matches those sizes (worst mismatch ' + Math.round(worst * 100) + '%). Characters should be smaller the further back they stand.' };
  return { scale: out, residuals: residuals, mode: 'calibrated' };
}
function stackKey(layerOrder) { return layerOrder > 0 ? layerOrder + 0.5 : Infinity; }
function cropScale(s, region, size) {
  var kx = size.width / region.width, ky = size.height / region.height;
  function t(p) { return { x: (p.x - region.x) * kx, y: (p.y - region.y) * ky }; }
  var out = JSON.parse(JSON.stringify(s));
  out.quad = s.quad.map(t);
  if (s.verticalRef) { out.verticalRef.base = t(s.verticalRef.base); out.verticalRef.top = t(s.verticalRef.top); }
  return out;
}
function validateScale(s) {
  var num = function (v) { return typeof v === 'number' && isFinite(v); };
  if (!s.quad || s.quad.length !== 4 || !s.quad.every(function (p) { return p && num(p.x) && num(p.y); })) return 'The floor needs four corner points.';
  if (!num(s.widthCm) || s.widthCm <= 0) return 'Region width must be a positive number of cm.';
  if (!num(s.depthCm) || s.depthCm <= 0) return 'Region depth must be a positive number of cm.';
  if (s.characterScale !== undefined && (!num(s.characterScale) || s.characterScale <= 0)) return 'Character scale must be a positive number.';
  var sign = 0, q = s.quad;
  for (var i = 0; i < 4; i++) {
    var a = q[i], b = q[(i + 1) % 4], c = q[(i + 2) % 4];
    var cr = (b.x - a.x) * (c.y - b.y) - (b.y - a.y) * (c.x - b.x);
    if (Math.abs(cr) < 1e-9 || (sign && (cr > 0) !== (sign > 0))) return 'The floor corners must form a convex, non-self-intersecting quadrilateral.';
    sign = cr > 0 ? 1 : -1;
  }
  var r = s.verticalRef;
  if (r) {
    if (![r.base.x, r.base.y, r.top.x, r.top.y].every(num)) return 'The vertical reference needs base and top points.';
    if (!num(r.heightCm) || r.heightCm <= 0) return 'The vertical reference height must be a positive number of cm.';
    var h = horizon(s);
    if (h) {
      if (fsDist(h, r.base) <= 0) return 'The vertical reference base must be below the horizon line (on the floor).';
      if (fsDist(h, r.top) >= fsDist(h, r.base)) return 'The vertical reference top must be higher than its base (toward the horizon).';
    } else if (r.top.y >= r.base.y) return 'The vertical reference top must be higher than its base.';
  }
  return undefined;
}
function floorGridLines(s, step, bounds) {
  var m = fsMat(s), h = horizon(s), span = Math.max(s.widthCm, s.depthCm), lo = -3 * span, hiX = s.widthCm + 3 * span, hiY = s.depthCm + 3 * span;
  var centre = fsApply(m, s.widthCm / 2, s.depthCm / 2), wc = m[6] * s.widthCm / 2 + m[7] * s.depthCm / 2 + m[8];
  var n = Math.ceil((hiX - lo) / step) + Math.ceil((hiY - lo) / step);
  if (n > 90) step *= Math.ceil(n / 90);
  var out = [], N = 400;
  function line(fixedAxis, v, from, to) {
    var cur = [];
    for (var i = 0; i <= N; i++) {
      var u = from + (to - from) * i / N, x = fixedAxis === 'x' ? v : u, y = fixedAxis === 'x' ? u : v;
      var w = m[6] * x + m[7] * y + m[8], p = fsApply(m, x, y);
      var ok = w * wc > 1e-9 && p.x >= 0 && p.x <= bounds.width && p.y >= 0 && p.y <= bounds.height && (!h || fsDist(h, p) > 0);
      if (ok) cur.push(p); else { if (cur.length > 1) out.push(cur); cur = []; }
    }
    if (cur.length > 1) out.push(cur);
  }
  for (var X = Math.ceil(lo / step) * step; X <= hiX; X += step) line('x', X, lo, hiY);
  for (var Y = Math.ceil(lo / step) * step; Y <= hiY; Y += step) line('y', Y, lo, hiX);
  return out;
}`;

const math = new Function(`${FLOOR_MATH}; return { floorToImage: floorToImage, imageToFloor: imageToFloor, horizon: horizon, pxPerCmAt: pxPerCmAt, isCalibrated: isCalibrated, silhouetteBox: silhouetteBox, pixelBox: pixelBox, boxIntersectsPanel: boxIntersectsPanel, scaleFactor: scaleFactor, sizedBox: sizedBox, resizeHeightPx: resizeHeightPx, fitFloor: fitFloor, stackKey: stackKey, cropScale: cropScale, validateScale: validateScale, floorGridLines: floorGridLines };`)() as {
  floorToImage: (s: FloorScale, f: Pt) => Pt;
  imageToFloor: (s: FloorScale, p: Pt) => Pt;
  horizon: (s: FloorScale) => HorizonLine | undefined;
  pxPerCmAt: (s: FloorScale, p: Pt) => number;
  isCalibrated: (s: FloorScale) => boolean;
  silhouetteBox: (s: FloorScale, anchor: Pt, heightCm: number, aspect: number) => SilhouetteBox;
  pixelBox: (anchor: Pt, height: number, aspect: number) => SilhouetteBox;
  boxIntersectsPanel: (box: SilhouetteBox, size: { width: number; height: number }) => boolean;
  scaleFactor: (s: FloorScale, anchor: Pt, heightCm: number, heightPx: number) => number;
  sizedBox: (s: FloorScale, anchor: Pt, heightCm: number, aspect: number, heightPx?: number) => SilhouetteBox;
  resizeHeightPx: (anchor: Pt, pointer: Pt) => number;
  fitFloor: (s: FloorScale, obs: FitObservation[]) => FitResult;
  stackKey: (layerOrder: number) => number;
  cropScale: (s: FloorScale, region: { x: number; y: number; width: number; height: number }, size: { width: number; height: number }) => FloorScale;
  validateScale: (s: FloorScale) => string | undefined;
  floorGridLines: (s: FloorScale, step: number, bounds: { width: number; height: number }) => Pt[][];
};
export const { floorToImage, imageToFloor, horizon, pxPerCmAt, isCalibrated, silhouetteBox, pixelBox, boxIntersectsPanel, scaleFactor, sizedBox, resizeHeightPx, fitFloor, stackKey, cropScale, validateScale, floorGridLines } = math;

/** Sidecar path for a location image id (relative to the location folder): `a/b.png` → `a/b.scale.json`. */
export const scaleSidecar = (id: string): string => id.replace(/\.[^./\\]+$/, '') + '.scale.json';
