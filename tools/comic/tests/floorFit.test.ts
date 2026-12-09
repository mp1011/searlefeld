import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { runInNewContext } from 'node:vm';
import { expect, it } from 'vitest';
import { routeActions } from '../editor/actions';
import { routeEditor } from '../editor/app';
import { FLOOR_SCALE_SCRIPT, readScale } from '../editor/floorScale';
import { EditorJobs } from '../editor/jobs';
import { fitFloor, resizeHeightPx, scaleFactor, silhouetteBox, sizedBox, type FloorScale } from '../floorScale';

type Q = FloorScale['quad'];
const trapezoid: Q = [{ x: 250, y: 300 }, { x: 350, y: 300 }, { x: 450, y: 500 }, { x: 150, y: 500 }];
const wide: Q = [{ x: 225, y: 300 }, { x: 375, y: 300 }, { x: 450, y: 500 }, { x: 150, y: 500 }];
const make = (quad: Q, over: Partial<FloorScale> = {}): FloorScale => ({ source: 'a/b.png', quad, widthCm: 200, depthCm: 150, origin: 'human', updated: '2026-01-01', ...over });
// Horizon is y=200; k = 150 / (100 * 300) px per cm per px of horizon distance.
const truth = make(trapezoid, { verticalRef: { base: { x: 300, y: 500 }, top: { x: 300, y: 350 }, heightCm: 100, label: 'x' } });
const observe = (anchors: number[], cm = 180) => anchors.map(y => ({ anchor: { x: 300, y }, heightCm: cm, heightPx: silhouetteBox(truth, { x: 300, y }, cm, 1).height }));

function measurementPreview(overrides: Record<string, string> = {}) {
  type Pointer = { clientY: number; clientX: number; pointerId: number; preventDefault(): void; stopPropagation(): void };
  class Element {
    children: Element[] = [];
    listeners: Record<string, (event?: Pointer) => void> = {};
    textContent = '';
    constructor(public tag = '', public value = '', public attributes: Record<string, string> = {}) {}
    set innerHTML(_value: string) { this.children = []; }
    appendChild(child: Element) { this.children.push(child); }
    getAttribute(name: string) { return this.attributes[name]; }
    setAttribute(name: string, value: unknown) { this.attributes[name] = String(value); }
    removeAttribute(name: string) { delete this.attributes[name]; }
    cloneNode() { return new Element(this.tag, this.value, { ...this.attributes }); }
    addEventListener(name: string, listener: (event?: Pointer) => void) { this.listeners[name] = listener; }
    setPointerCapture() {}
    getBoundingClientRect() { return { left: 0, top: 0, width: 600, height: 600 }; }
  }
  const fields = {
    q0x: '250', q0y: '300', q1x: '350', q1y: '300', q2x: '450', q2y: '500', q3x: '150', q3y: '500',
    widthCm: '200', depthCm: '150', characterScale: '', hasRef: '1', rbx: '300', rby: '500', rtx: '300', rty: '350', rcm: '100', rlabel: 'bench',
    ...overrides,
  };
  const inputs = Object.entries(fields).map(([name, value]) => new Element('input', value, { 'data-fs': name }));
  const svg = new Element('svg'), addCharacter = new Element('button'), refList = new Element('ul');
  const option = new Element('option', 'cast|standing', { 'data-url': '/cast.png', 'data-name': 'Cast', 'data-cm': '180' });
  const selectors = new Map([
    ['[data-floor-image]', { complete: true, naturalWidth: 600, naturalHeight: 600 }],
    ['[data-floor-svg]', svg], ['[data-ref-add]', addCharacter], ['[data-ref-list]', refList],
    ['[data-ref-select]', { options: [option], selectedIndex: 0 }], ['[data-ref-layer]', new Element('select', '0')],
  ]);
  const root = {
    querySelector: (selector: string) => selectors.get(selector) ?? new Element(),
    querySelectorAll: (selector: string) => selector === '[data-fs]' ? inputs : [],
    getAttribute: () => '50',
  };
  runInNewContext(FLOOR_SCALE_SCRIPT, {
    document: {
      addEventListener: (_name: string, init: () => void) => init(),
      querySelectorAll: () => [root],
      createElement: (tag: string) => new Element(tag),
      createElementNS: (_namespace: string, tag: string) => new Element(tag),
      createTextNode: () => new Element(),
    },
    Image: class {
      naturalWidth = 10;
      naturalHeight = 20;
      onload?: () => void;
      set src(_value: string) { this.onload?.(); }
    },
  });
  addCharacter.listeners.click();
  addCharacter.listeners.click();
  return {
    heights: () => svg.children.filter(child => child.tag === 'image').map(child => Number(child.attributes.height)),
    values: () => Object.fromEntries(inputs.map(input => [input.getAttribute('data-fs'), input.value])),
    resetFirst: () => {
      refList.children[0].children.find(child => child.textContent === 'Reset size')!.listeners.click();
    },
    resizeFirst: () => {
      const pointer = { clientX: 300, clientY: 120, pointerId: 1, preventDefault() {}, stopPropagation() {} };
      svg.children.find(child => child.tag === 'rect')!.listeners.pointerdown(pointer);
      svg.listeners.pointermove(pointer);
      svg.listeners.pointerup();
    },
    edit: (name: 'widthCm' | 'depthCm' | 'rcm', value: string) => {
      const field = inputs.find(input => input.getAttribute('data-fs') === name)!;
      field.value = value;
      field.listeners.input();
    },
  };
}

it('keeps automatic heights calibrated while region edits rescale a manual fit target', () => {
  const preview = measurementPreview();
  preview.resizeFirst();
  expect(preview.heights()).toEqual([280, 180]);
  preview.edit('widthCm', '800');
  expect(preview.heights()).toEqual([140, 180]);
  preview.edit('depthCm', '600');
  expect(preview.heights()).toEqual([70, 180]);
  preview.edit('rcm', '200');
  expect(preview.heights()).toEqual([70, 90]);
  preview.resetFirst();
  expect(preview.heights()).toEqual([90, 90]);
});

it.each(['0', '1'])('keeps the correct silhouette size after saving and reopening (vertical reference %s)', hasRef => withMeasurementPage(({ page, save, root, source }) => {
  const fields = () => Object.fromEntries(Array.from(page().matchAll(/<input [^>]*data-fs="([^"]+)"[^>]*>/g), ([input, name]) => [
    name, input.match(/\bvalue="([^"]*)"/)?.[1] ?? '',
  ]));
  expect(save(measurementPreview({ hasRef }).values()).status).toBe(303);
  if (hasRef === '1') {
    const legacy = { ...readScale(root, source)!, characterScale: 4.8 };
    writeFileSync(join(root, 'agent_docs/comic_notes/reference_images/location/apartment/couch.scale.json'), JSON.stringify(legacy));
    expect(silhouetteBox(legacy, legacy.verticalRef!.base, 180, 0.5).height).toBeCloseTo(270);
  }
  const preview = measurementPreview(fields());
  const initialHeight = preview.heights()[0];
  if (hasRef === '1') expect(initialHeight).toBeCloseTo(180);
  preview.edit('widthCm', '800');
  expect(preview.heights()[0]).toBeCloseTo(hasRef === '1' ? initialHeight : initialHeight / 2);
  preview.edit('depthCm', '300');
  expect(save(preview.values()).status).toBe(303);
  const savedScale = readScale(root, source)!;
  const expected = silhouetteBox(savedScale, { x: 300, y: 400 }, 180, 0.5).height;
  expect(expected).toBeCloseTo(hasRef === '1' ? initialHeight : initialHeight / Math.sqrt(8));
  if (hasRef === '1') expect(savedScale.characterScale).toBeUndefined();
  expect(preview.heights()).toEqual([expected, expected]);
  expect(measurementPreview(fields()).heights()).toEqual([expected, expected]);
}));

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

function withMeasurementPage(test: (fixture: {
  root: string;
  source: string;
  page: () => string;
  save: (fields: Record<string, string>) => ReturnType<typeof routeActions>;
}) => void) {
  const root = mkdtempSync(join(tmpdir(), 'floor-fit-'));
  try {
    const loc = join(root, 'agent_docs/comic_notes/reference_images/location/apartment');
    mkdirSync(loc, { recursive: true });
    writeFileSync(join(loc, 'couch.png'), Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64'));
    const source = 'apartment/couch.png';
    const page = () => String(routeEditor(root, `/background-measurement?source=${encodeURIComponent(source)}`).body);
    const jobs = new EditorJobs(root, {} as never);
    const save = (fields: Record<string, string>) =>
      routeActions(jobs, 'POST', '/background-measurement', new URLSearchParams({ ...fields, source }).toString());
    test({ root, source, page, save });
  } finally { rmSync(root, { recursive: true, force: true }); }
}

it('the page always offers the estimate button, with and without a saved floor', () => withMeasurementPage(({ root, page, save }) => {
  expect(page()).toContain('Estimate Floor from Character Positions');
  save(measurementPreview().values());
  expect(page()).toContain('Estimate Floor from Character Positions');
  const js = String(routeEditor(root, '/assets/floor-scale.js').body);
  expect(() => new Function(js)).not.toThrow();
}));
