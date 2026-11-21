import { afterEach, expect, it } from 'vitest';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { cropScale, floorGridLines, floorToImage, horizon, imageToFloor, isCalibrated, pxPerCmAt, silhouetteBox, stackKey, validateScale, type FloorScale } from '../floorScale';
import { routeEditor } from '../editor/app';
import { routeActions } from '../editor/actions';
import { EditorJobs } from '../editor/jobs';

const roots: string[] = [];
afterEach(() => roots.splice(0).forEach(r => rmSync(r, { recursive: true, force: true })));
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');
type Q = FloorScale['quad'];
const square: Q = [{ x: 100, y: 100 }, { x: 200, y: 100 }, { x: 200, y: 200 }, { x: 100, y: 200 }];
// Side edges (250,300)->(150,500) and (350,300)->(450,500) meet at (300,200).
const trapezoid: Q = [{ x: 250, y: 300 }, { x: 350, y: 300 }, { x: 450, y: 500 }, { x: 150, y: 500 }];
const make = (quad: Q, over: Partial<FloorScale> = {}): FloorScale => ({ source: 'a/b.png', quad, widthCm: 100, depthCm: 100, origin: 'human', updated: '2026-01-01', ...over });
const near = (a: number, b: number, d = 1e-6) => expect(Math.abs(a - b)).toBeLessThan(d);
const ref = { base: { x: 300, y: 300 }, top: { x: 300, y: 250 }, heightCm: 200, label: 'door' };

it('maps quad corners to floor corners and round-trips interior points', () => {
  const s = make(trapezoid, { widthCm: 200, depthCm: 150 });
  const cm = [[0, 0], [200, 0], [200, 150], [0, 150]];
  s.quad.forEach((p, i) => { const f = imageToFloor(s, p); near(f.x, cm[i][0]); near(f.y, cm[i][1]); });
  for (const p of [{ x: 300, y: 400 }, { x: 260, y: 320 }]) { const r = floorToImage(s, imageToFloor(s, p)); near(r.x, p.x); near(r.y, p.y); }
});

it('finds a horizontal horizon where the side edges meet, and none for an axis-aligned rectangle', () => {
  const h = horizon(make(trapezoid))!;
  expect(h).toBeDefined();
  near(Math.abs(h.a), 0, 1e-9); near(Math.abs(h.b), 1, 1e-9);
  near(-h.c / h.b, 200, 1e-6);
  expect(horizon(make(square))).toBeUndefined();
});

it('without a reference, scale is smaller near the far edge, and constant for a rectangle', () => {
  const s = make(trapezoid);
  expect(pxPerCmAt(s, { x: 300, y: 320 })).toBeLessThan(pxPerCmAt(s, { x: 300, y: 480 }));
  near(pxPerCmAt(make(square), { x: 120, y: 120 }), pxPerCmAt(make(square), { x: 180, y: 190 }));
  near(pxPerCmAt(make(square), { x: 120, y: 120 }), 1);
});

it('with a reference, calibrates exactly at the base and scales with horizon distance', () => {
  const s = make(trapezoid, { verticalRef: ref });
  expect(isCalibrated(s)).toBe(true);
  near(200 * pxPerCmAt(s, ref.base), 50, 1e-6);
  // Horizon y=200: base is 100 below it; y=500 is 300 below, so three times the scale.
  near(pxPerCmAt(s, { x: 300, y: 500 }), 3 * pxPerCmAt(s, ref.base), 1e-9);
  expect(isCalibrated(make(trapezoid))).toBe(false);
  expect(isCalibrated(make(square, { verticalRef: { ...ref, base: { x: 150, y: 190 }, top: { x: 150, y: 150 } } }))).toBe(false);
});

it('cropScale shifts by the region origin and halves for a 0.5x resize', () => {
  const region = { x: 100, y: 50, width: 400, height: 300 }, size = { width: 200, height: 150 };
  const s = make(trapezoid, { verticalRef: ref });
  const c = cropScale(s, region, size);
  expect(c.quad[0]).toEqual({ x: 75, y: 125 });
  expect(c.verticalRef!.top).toEqual({ x: 100, y: 100 });
  near(pxPerCmAt(c, { x: 100, y: 125 }), 0.5 * pxPerCmAt(s, { x: 300, y: 300 }), 1e-9);
  const plain = make(trapezoid);
  near(pxPerCmAt(cropScale(plain, region, size), { x: 100, y: 125 }), 0.5 * pxPerCmAt(plain, { x: 300, y: 300 }), 1e-9);
});

it('validateScale accepts good input and rejects each bad case with a message', () => {
  expect(validateScale(make(trapezoid, { verticalRef: ref }))).toBeUndefined();
  expect(validateScale(make([square[0], square[2], square[1], square[3]]))).toMatch(/convex|intersect/i);
  expect(validateScale(make(square, { widthCm: 0 }))).toMatch(/width/i);
  expect(validateScale(make(trapezoid, { verticalRef: { ...ref, base: { x: 300, y: 150 }, top: { x: 300, y: 100 } } }))).toMatch(/horizon/i);
  expect(validateScale(make(trapezoid, { verticalRef: { ...ref, top: { x: 300, y: 350 } } }))).toMatch(/top/i);
  expect(validateScale(make(trapezoid, { verticalRef: { ...ref, heightCm: 0 } }))).toMatch(/height/i);
});

it('grid lines stay inside the image and below the horizon', () => {
  const s = make(trapezoid, { widthCm: 200, depthCm: 200 });
  const lines = floorGridLines(s, 50, { width: 600, height: 600 });
  expect(lines.length).toBeGreaterThan(4);
  for (const pts of lines) for (const p of pts) { expect(p.x).toBeGreaterThanOrEqual(0); expect(p.x).toBeLessThanOrEqual(600); expect(p.y).toBeGreaterThan(200); expect(p.y).toBeLessThanOrEqual(600); }
});

it('silhouetteBox shrinks towards the far edge, keeps its anchor, and scales by cm', () => {
  const s = make(trapezoid);
  const far = silhouetteBox(s, { x: 300, y: 330 }, 170, 0.4), near2 = silhouetteBox(s, { x: 300, y: 450 }, 170, 0.4);
  expect(far.height).toBeLessThan(near2.height);
  near(near2.x + near2.width / 2, 300); near(near2.y + near2.height, 450);
  near(silhouetteBox(s, { x: 300, y: 450 }, 122, 0.4).height / near2.height, 122 / 170, 1e-9);
});

it('silhouetteBox matches the vertical reference length and clamps above the horizon', () => {
  const s = make(trapezoid, { verticalRef: ref });
  expect(Math.abs(silhouetteBox(s, ref.base, 200, 1).height - 50)).toBeLessThan(1);
  const clamped = silhouetteBox(s, { x: 300, y: 100 }, 170, 0.4), edge = silhouetteBox(s, { x: 300, y: 201 }, 170, 0.4);
  expect(clamped.height).toBeGreaterThan(0);
  expect(clamped.height).toBeLessThanOrEqual(edge.height + 1e-9);
  expect(silhouetteBox(make(trapezoid), { x: 300, y: 100 }, 170, 0.4).height).toBeGreaterThan(0);
});

function fixture() {
  const root = mkdtempSync(join(tmpdir(), 'floor-scale-')); roots.push(root);
  const loc = join(root, 'agent_docs/comic_notes/reference_images/location');
  mkdirSync(join(loc, 'apartment'), { recursive: true });
  writeFileSync(join(loc, 'apartment/couch.png'), PNG);
  return { root, file: join(loc, 'apartment/couch.scale.json') };
}
const body = (over: Record<string, string> = {}) => new URLSearchParams({
  source: 'apartment/couch.png', q0x: '250', q0y: '300', q1x: '350', q1y: '300', q2x: '450', q2y: '500', q3x: '150', q3y: '500',
  widthCm: '200', depthCm: '150', ...over,
}).toString();
const post = (root: string, b: string) => routeActions(new EditorJobs(root, {} as never), 'POST', '/background-measurement', b);

it('saves a valid scale to the sidecar and the page shows it again', () => {
  const { root, file } = fixture();
  const res = post(root, body({ hasRef: '1', rbx: '300', rby: '300', rtx: '300', rty: '250', rcm: '200', rlabel: 'door' }));
  expect(res.status).toBe(303);
  const saved = JSON.parse(readFileSync(file, 'utf8'));
  expect(saved).toMatchObject({ source: 'apartment/couch.png', widthCm: 200, depthCm: 150, origin: 'human', verticalRef: { heightCm: 200, label: 'door' } });
  expect(saved.quad[2]).toEqual({ x: 450, y: 500 });
  const html = String(routeEditor(root, '/background-measurement?source=apartment%2Fcouch.png').body);
  expect(html).toContain('value="450"'); expect(html).toContain('value="door"'); expect(html).toContain('calibrated');
});

it('rejects an invalid quad with 400 and leaves the existing file untouched', () => {
  const { root, file } = fixture();
  post(root, body());
  const before = readFileSync(file, 'utf8');
  const res = post(root, body({ q2x: '150', q3x: '450' }));
  expect(res.status).toBe(400);
  expect(String(res.body)).toMatch(/role="alert"/);
  expect(readFileSync(file, 'utf8')).toBe(before);
});

it('rejects an unknown source and links the page from the index and splitter', () => {
  const { root, file } = fixture();
  expect(post(root, body({ source: '../x.png' })).status).toBe(400);
  expect(existsSync(file)).toBe(false);
  expect(String(routeEditor(root, '/').body)).toContain('href="/background-measurement"');
  expect(String(routeEditor(root, '/layer-splitter').body)).toContain('/background-measurement?source=apartment%2Fcouch.png');
});

it('shows the reference character picker only once a floor exists', () => {
  const { root } = fixture();
  const refDir = join(root, 'agent_docs/comic_notes/reference_images/character');
  mkdirSync(join(refDir, 'roko'), { recursive: true });
  writeFileSync(join(refDir, 'character_sizes.json'), JSON.stringify({ characters: { Roko: { standingCm: 180 } } }));
  writeFileSync(join(refDir, 'roko/roko-measure-standing.png'), PNG);
  const page = () => String(routeEditor(root, '/background-measurement?source=apartment%2Fcouch.png').body);
  expect(page()).toMatch(/define the floor first/i);
  expect(page()).not.toContain('data-ref-select');
  post(root, body());
  const html = page();
  expect(html).toContain('data-ref-select'); expect(html).toContain('Roko — standing, 180 cm'); expect(html).toContain('Roko — sitting, 130 cm');
  expect(html).toMatch(/roko-measure-standing\.png/); expect(html).toContain('href="/character-sizes"');
});

it('stackKey puts a character in front of its own layer and below higher ones; 0 means in front of everything', () => {
  const layers = [1, 2, 3].map(o => o), key = stackKey(2);
  expect(layers.filter(o => o <= key)).toEqual([1, 2]);
  expect(layers.filter(o => o > key)).toEqual([3]);
  expect(stackKey(0)).toBe(Infinity);
  expect(stackKey(1)).toBeLessThan(stackKey(2));
});

it('the page offers a layer choice for reference characters, listing the extracted layers', () => {
  const { root } = fixture();
  post(root, body());
  const refDir = join(root, 'agent_docs/comic_notes/reference_images/character'); mkdirSync(refDir, { recursive: true });
  writeFileSync(join(refDir, 'character_sizes.json'), JSON.stringify({ characters: { Roko: { standingCm: 180 } } }));
  const ld = join(root, 'agent_docs/comic_notes/reference_images/location_layers/apartment/couch'); mkdirSync(ld, { recursive: true });
  writeFileSync(join(ld, 'table.png'), PNG);
  writeFileSync(join(ld, 'table.json'), JSON.stringify({ source: 'apartment/couch.png', name: 'Table', order: 2, region: { x: 0, y: 0, width: 1, height: 1 }, prompt: '', created: '' }));
  const html = String(routeEditor(root, '/background-measurement?source=apartment%2Fcouch.png').body);
  expect(html).toContain('data-ref-layer');
  expect(html).toMatch(/<option value="2"[^>]*>[^<]*Table/);
  expect(html).toContain('data-layer-order="2"');
  expect(html).toContain('location_layers/apartment/couch/table.png');
});

it('serves the browser script', () => {
  const res = routeEditor(fixture().root, '/assets/floor-scale.js');
  expect(res.status).toBe(200); expect(String(res.body)).toContain('floorToImage');
});

it('the browser script is syntactically valid', () => {
  expect(() => new Function(String(routeEditor(fixture().root, '/assets/floor-scale.js').body))).not.toThrow();
});
