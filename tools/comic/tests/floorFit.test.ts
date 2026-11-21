import { expect, it } from 'vitest';
import { fitFloor, resizeHeightPx, scaleFactor, silhouetteBox, sizedBox, type FloorScale } from '../floorScale';

type Q = FloorScale['quad'];
const trapezoid: Q = [{ x: 250, y: 300 }, { x: 350, y: 300 }, { x: 450, y: 500 }, { x: 150, y: 500 }];
const wide: Q = [{ x: 225, y: 300 }, { x: 375, y: 300 }, { x: 450, y: 500 }, { x: 150, y: 500 }];
const make = (quad: Q, over: Partial<FloorScale> = {}): FloorScale => ({ source: 'a/b.png', quad, widthCm: 200, depthCm: 150, origin: 'human', updated: '2026-01-01', ...over });
// Horizon is y=200; k = 150 / (100 * 300) px per cm per px of horizon distance.
const truth = make(trapezoid, { verticalRef: { base: { x: 300, y: 500 }, top: { x: 300, y: 350 }, heightCm: 100, label: 'x' } });
const observe = (anchors: number[], cm = 180) => anchors.map(y => ({ anchor: { x: 300, y }, heightCm: cm, heightPx: silhouetteBox(truth, { x: 300, y }, cm, 1).height }));

it('scaleFactor is 1 at the predicted height and 2 when doubled', () => {
  const p = { x: 300, y: 400 }, h = silhouetteBox(truth, p, 180, 1).height;
  expect(scaleFactor(truth, p, 180, h)).toBeCloseTo(1, 9);
  expect(scaleFactor(truth, p, 180, 2 * h)).toBeCloseTo(2, 9);
});

it('sizedBox honours a pixel height, keeps the bottom-centre anchor and the aspect ratio, and falls back to the scale when unset', () => {
  const p = { x: 300, y: 400 };
  const b = sizedBox(truth, p, 180, 0.4, 250);
  expect(b.height).toBe(250); expect(b.width).toBeCloseTo(100, 9);
  expect(b.x + b.width / 2).toBeCloseTo(300, 9); expect(b.y + b.height).toBeCloseTo(400, 9);
  expect(sizedBox(truth, p, 180, 0.4)).toEqual(silhouetteBox(truth, p, 180, 0.4));
  expect(resizeHeightPx(p, { x: 999, y: 100 })).toBe(300);
  expect(resizeHeightPx(p, { x: 0, y: 500 })).toBe(4);
});

it('one reference: fits the width so the box matches, leaving the quad alone', () => {
  const s = make(trapezoid);
  const [o] = observe([400]);
  const r = fitFloor(s, [o]);
  if ('error' in r) throw new Error(r.error);
  expect(r.mode).toBe('width');
  expect(r.scale.quad).toEqual(s.quad);
  expect(silhouetteBox(r.scale, o.anchor, o.heightCm, 1).height).toBeCloseTo(o.heightPx, 3);
  expect(Math.abs(r.residuals[0])).toBeLessThan(1e-6);
});

it('one reference on a calibrated scale rescales the vertical reference instead', () => {
  const s = make(trapezoid, { verticalRef: { ...truth.verticalRef!, heightCm: 200 } });
  const [o] = observe([400]);
  const r = fitFloor(s, [o]);
  if ('error' in r) throw new Error(r.error);
  expect(silhouetteBox(r.scale, o.anchor, o.heightCm, 1).height).toBeCloseTo(o.heightPx, 3);
});

it('several depths: recovers the heights of a known scene from a wrongly shaped floor', () => {
  const obs = observe([350, 420, 490]);
  const r = fitFloor(make(wide), obs);
  if ('error' in r) throw new Error(r.error);
  expect(r.mode).toBe('calibrated');
  obs.forEach(o => expect(Math.abs(silhouetteBox(r.scale, o.anchor, o.heightCm, 1).height - o.heightPx)).toBeLessThan(1));
  r.residuals.forEach(x => expect(Math.abs(x)).toBeLessThan(0.01));
  expect(r.scale.verticalRef?.label).toBe('Estimated from characters');
});

it('same-depth anchors fall back to the width fit', () => {
  const o = observe([400]);
  const r = fitFloor(make(trapezoid), [o[0], { ...o[0], anchor: { x: 330, y: 400.2 } }]);
  if ('error' in r) throw new Error(r.error);
  expect(r.mode).toBe('same-depth');
});

it('reports an error when there are no standing references, or when no floor shape can fit', () => {
  expect(fitFloor(make(trapezoid), [])).toEqual({ error: expect.stringMatching(/at least one standing/i) });
  // Characters that grow towards the far side can never match a floor that recedes upwards.
  const impossible = [{ anchor: { x: 300, y: 350 }, heightCm: 180, heightPx: 400 }, { anchor: { x: 300, y: 490 }, heightCm: 180, heightPx: 20 }];
  expect('error' in fitFloor(make(trapezoid), impossible)).toBe(true);
});

it('the page always offers the estimate button, with and without a saved floor', async () => {
  const { mkdtempSync, mkdirSync, writeFileSync, rmSync } = await import('node:fs');
  const { tmpdir } = await import('node:os');
  const { join } = await import('node:path');
  const { routeEditor } = await import('../editor/app');
  const { routeActions } = await import('../editor/actions');
  const { EditorJobs } = await import('../editor/jobs');
  const root = mkdtempSync(join(tmpdir(), 'floor-fit-'));
  try {
    const loc = join(root, 'agent_docs/comic_notes/reference_images/location/apartment');
    mkdirSync(loc, { recursive: true });
    writeFileSync(join(loc, 'couch.png'), Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64'));
    const page = () => String(routeEditor(root, '/background-measurement?source=apartment%2Fcouch.png').body);
    expect(page()).toContain('Estimate Floor from Character Positions');
    const body = new URLSearchParams({ source: 'apartment/couch.png', q0x: '250', q0y: '300', q1x: '350', q1y: '300', q2x: '450', q2y: '500', q3x: '150', q3y: '500', widthCm: '200', depthCm: '150' }).toString();
    routeActions(new EditorJobs(root, {} as never), 'POST', '/background-measurement', body);
    expect(page()).toContain('Estimate Floor from Character Positions');
    const js = String(routeEditor(root, '/assets/floor-scale.js').body);
    expect(() => new Function(js)).not.toThrow();
  } finally { rmSync(root, { recursive: true, force: true }); }
});
