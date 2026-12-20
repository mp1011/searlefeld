import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { runInNewContext } from 'node:vm';
import sharp from 'sharp';
import { afterEach, expect, it } from 'vitest';
import { REFERENCE_DIR } from '../characterSizes';
import type { Codex } from '../codex';
import { routeEditorRequest } from '../editor/actions';
import { EditorJobs } from '../editor/jobs';
import { poseCutoutRef } from '../editor/poseGeneration';
import { scaleSidecar } from '../floorScale';
import { panelsTemplate } from '../panels';
import { panelPixelSize } from '../stages/background';

const roots: string[] = [];
afterEach(() => roots.splice(0).forEach(root => rmSync(root, { recursive: true, force: true })));

const source = 'hall.png';
const identifier = 'visitor';
const library = 'character/background/anonymous';
const url = '/comics/000_test?panel=1&stage=8';
const action = '/comics/000_test/placements';
const standing = {
  id: 'placement-1', identifier, stance: 'stand', layerOrder: 1,
  anchor: { x: 50, y: 100 }, heightPx: 60, instructions: 'Wait & look <left>.',
};
const sitting = {
  ...standing, id: 'placement-2', stance: 'sit', layerOrder: 0,
  anchor: { x: 100, y: 100 }, heightPx: 40, instructions: 'Read a book.',
};

async function fixture(withLayers = true) {
  const root = mkdtempSync(join(tmpdir(), 'panel-anonymous-'));
  roots.push(root);
  const dir = join(root, 'comic_src/000_test');
  const write = (file: string, data: Buffer | object) => {
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, Buffer.isBuffer(data) ? data : JSON.stringify(data));
  };
  const ref = (path: string, data: Buffer | object) => write(join(root, REFERENCE_DIR, path), data);
  const template = panelsTemplate('scene.md');
  const panel = { ...template.panels[0], width: 25, height: 25, characters: [] };
  const { width, height } = panelPixelSize(panel);
  const png = (svg: string) => sharp(Buffer.from(svg)).png().toBuffer();
  const background = await sharp({ create: { width, height, channels: 3, background: 'grey' } }).png().toBuffer();
  ref('location/' + source, background);
  ref(`${library}/visitor_stand.png`, await png('<svg width="10" height="20"><rect width="8" height="20" fill="red"/></svg>'));
  ref(`${library}/visitor_sit.png`, await png('<svg width="20" height="10"><rect width="18" height="10" fill="blue"/></svg>'));
  if (withLayers) {
    ref('location_layers/hall/back.png', await png(`<svg width="${width}" height="${height}"><rect y="80" width="${width}" height="20" fill="yellow"/></svg>`));
    ref('location_layers/hall/back.json', { source, name: 'Bench', order: 1 });
    ref('location_layers/hall/front.png', await png(`<svg width="${width}" height="${height}"><rect y="80" width="${width}" height="20" fill="lime"/></svg>`));
    ref('location_layers/hall/front.json', { source, name: 'Rail', order: 2 });
  }
  write(join(dir, 'panels.json'), { ...template, panels: [panel] });
  write(join(dir, 'status.json'), { stage: 4, completed: [1, 2, 3], navigation: { stage: 4, epoch: 0 } });
  write(join(dir, '00_background.png'), background);
  write(join(dir, '00_background.json'), { source, region: { x: 0, y: 0, width, height } });
  const jobs = new EditorJobs(root, {} as Codex);
  const get = async (path = url) => String((await routeEditorRequest(jobs, 'GET', path)).body);
  const commit = (anonymous?: unknown[], positions: unknown[] = []) => routeEditorRequest(jobs, 'POST', action,
    new URLSearchParams({ panel: '1', positions: JSON.stringify(positions),
      ...(anonymous && { anonymous: JSON.stringify(anonymous) }) }).toString());
  const image = () => readFileSync(join(dir, '00_character_placement.png'));
  const record = () => readFileSync(join(dir, '00_character_placement.json'), 'utf8');
  const pixels = async () => {
    const data = await sharp(image()).removeAlpha().raw().toBuffer();
    return (x: number, y: number) => [...data.subarray((y * width + x) * 3, (y * width + x) * 3 + 3)];
  };
  return { get, commit, pixels, image, record, background, ref, width, height };
}

it('places repeated instances at different depths, then restores both sets of controls', async () => {
  const { get, commit, pixels, record, width, height } = await fixture();
  const script = await get('/assets/measure.js');
  const html = await get();
  expect(html.match(/<select data-ms-anonymous-add>(.*?)<\/select>/)?.[1]).toContain('<option value="visitor">visitor</option>');
  expect(await commit([standing, sitting])).toMatchObject({ status: 303, location: url });
  expect(JSON.parse(record())).toEqual({ source, positions: [], anonymous: [standing, sitting] });
  const pixel = await pixels();
  expect(pixel(50, 60)).toEqual([255, 0, 0]);
  expect(pixel(50, 90)).toEqual([0, 255, 0]);
  expect(pixel(100, 90)).toEqual([0, 0, 255]);
  const reopened = preview(script, await get(), width, height);
  expect(reopened.controls()).toEqual([
    { stance: 'stand', layer: '1', instructions: standing.instructions },
    { stance: 'sit', layer: '0', instructions: sitting.instructions },
  ]);
  expect(reopened.images().map(({ x, y, width, height }) => ({ x, y, width, height }))).toEqual([
    { x: '35', y: '40', width: '30', height: '60' },
    { x: '0', y: '0', width: String(width), height: String(height) },
    { x: '60', y: '60', width: '80', height: '40' },
  ]);
});

it('adds, changes, drags, resizes and removes placements through the served preview script', async () => {
  const { get, commit, record, width, height } = await fixture();
  const stage = preview(await get('/assets/measure.js'), await get(), width, height);
  stage.add();
  stage.add();
  stage.edit(1, 'stance', 'sit');
  stage.edit(1, 'layer', '1');
  stage.edit(1, 'instructions', 'Reading & waiting');
  const original = stage.entries()[1];
  // Preview viewport is half panel size. Move on the panel and drag its top grip up.
  stage.drag(stage.images()[0], 10, -5);
  stage.drag(stage.handles()[1], 0, -10);
  const after = stage.entries()[1];
  expect(after.anchor).toEqual({ x: original.anchor.x + 20, y: original.anchor.y - 10 });
  expect(after.heightPx).toBe(original.heightPx + 20);
  expect(after).toMatchObject({ stance: 'sit', layerOrder: 1, instructions: 'Reading & waiting' });
  expect(stage.images()[0]).toMatchObject({
    href: expect.stringContaining('visitor_sit.png'),
    x: String(after.anchor.x - after.heightPx), y: String(after.anchor.y - after.heightPx),
    width: String(after.heightPx * 2), height: String(after.heightPx),
  });
  expect(stage.images()[1].href).toContain('/front.png');
  stage.remove(0);
  expect(stage.entries()).toEqual([after]);
  expect(await commit(stage.entries())).toMatchObject({ status: 303 });
  expect(JSON.parse(record()).anonymous).toEqual([{
    id: after.id, identifier, stance: after.stance, layerOrder: after.layerOrder,
    anchor: after.anchor, heightPx: after.heightPx, instructions: after.instructions,
  }]);
});

it('clips saved poses and anonymous placements at the panel edges and restores their anchors', async () => {
  const { get, commit, ref, record, pixels, image, width, height } = await fixture(false);
  const id = 'f83348f0-6168-4aaa-a0ed-65a0b3e36a00';
  const anchor = { x: 30, y: 50 };
  ref('location/' + scaleSidecar(source), {
    source, widthCm: width, depthCm: height, quad: [{ x: 0, y: 0 }, { x: width, y: 0 }, { x: width, y: height }, { x: 0, y: height }],
  });
  ref('character/character_sizes.json', { characters: { Roko: { standingCm: 195, sittingCm: 135 } } });
  ref('location/hall.png.poses.json', [{ id, name: 'Roko waits', character: 'roko', stance: 'standing', layerOrder: 0, anchor, description: '' }]);
  ref(poseCutoutRef(source, id, 'roko'), await sharp({ create: { width: 10, height: 20, channels: 4, background: 'magenta' } }).png().toBuffer());
  expect(await commit([sitting], [{ id, anchor }])).toMatchObject({ status: 303 });
  const script = await get('/assets/measure.js');
  const stage = preview(script, await get(), width, height);
  stage.drag(stage.images()[0], -20, 0);
  stage.drag(stage.images()[1], (width + 10 - sitting.anchor.x) / 2, (height + 10 - sitting.anchor.y) / 2);
  const positions = [{ id, anchor: { x: -10, y: 50 } }];
  const croppedSitting = { ...sitting, anchor: { x: width + 10, y: height + 10 } };
  expect(stage.positions()).toEqual(positions);
  expect(stage.entries()).toEqual([expect.objectContaining(croppedSitting)]);
  expect(await commit(stage.entries(), stage.positions())).toMatchObject({ status: 303 });
  expect(JSON.parse(record())).toMatchObject({ positions, anonymous: [croppedSitting] });
  expect(await sharp(image()).metadata()).toMatchObject({ width, height });
  const pixel = await pixels();
  expect(pixel(0, 0)).toEqual([255, 0, 255]);
  expect(pixel(width - 1, height - 1)).toEqual([0, 0, 255]);
  const reopened = preview(script, await get(), width, height);
  expect(reopened.positions()).toEqual(positions);
  expect(reopened.entries()).toEqual([expect.objectContaining(croppedSitting)]);
  expect(reopened.images()).toEqual(stage.images());

  reopened.drag(reopened.images()[0], -width, 0);
  expect(reopened.positions()).toEqual(positions);
  reopened.drag(reopened.handles()[0], 0, 20);
  expect(reopened.entries()[0].heightPx).toBe(sitting.heightPx);

  const moves = reopened.moveHandles();
  expect(moves).toHaveLength(2);
  for (const { cx, cy, r } of moves) {
    expect(Number(cx) - Number(r)).toBeGreaterThan(0);
    expect(Number(cx) + Number(r)).toBeLessThan(width);
    expect(Number(cy) - Number(r)).toBeGreaterThan(0);
    expect(Number(cy) + Number(r)).toBeLessThan(height);
  }
  reopened.drag(moves[0], 10, 0);
  reopened.drag(reopened.moveHandles()[1], -10, -10);
  expect(reopened.positions()).toEqual([{ id, anchor: { x: 10, y: 50 } }]);
  expect(reopened.entries()[0].anchor).toEqual({ x: width - 10, y: height - 10 });
});

it('keeps a side-cropped anonymous cutout reachable after switching to a narrower stance', async () => {
  const { get, commit, width, height } = await fixture(false);
  const anchor = { x: -25, y: 100 };
  expect(await commit([{ ...sitting, anchor }])).toMatchObject({ status: 303 });
  const stage = preview(await get('/assets/measure.js'), await get(), width, height);
  stage.edit(0, 'stance', 'stand');
  expect(stage.entries()[0]).toMatchObject({ stance: 'stand', anchor: { x: 0, y: 100 } });
  expect(await commit(stage.entries())).toMatchObject({ status: 303 });
});

it('resizes an anonymous cutout beyond both panel dimensions and restores its full size', async () => {
  const { get, commit, pixels, image, record, width, height } = await fixture(false);
  const anchor = { x: width / 2, y: height };
  expect(await commit([{ ...sitting, anchor }])).toMatchObject({ status: 303 });
  const script = await get('/assets/measure.js');
  const stage = preview(script, await get(), width, height);
  const heightPx = height + 30;
  stage.drag(stage.handles()[0], 0, (sitting.heightPx - heightPx) / 2);
  const oversized = { ...sitting, anchor, heightPx };
  expect(stage.entries()).toEqual([expect.objectContaining(oversized)]);
  expect(stage.images()[0]).toMatchObject({
    x: String(anchor.x - heightPx), y: '-30', width: String(heightPx * 2), height: String(heightPx),
  });
  expect(await commit(stage.entries())).toMatchObject({ status: 303 });
  expect(JSON.parse(record()).anonymous).toEqual([oversized]);
  expect(await sharp(image()).metadata()).toMatchObject({ width, height });
  const pixel = await pixels();
  expect(pixel(0, 0)).toEqual([0, 0, 255]);
  expect(pixel(width - 1, height - 1)).toEqual([0, 0, 255]);
  const reopened = preview(script, await get(), width, height);
  expect(reopened.images()).toEqual(stage.images());
  reopened.drag(reopened.handles()[0], 0, 5);
  expect(reopened.entries()[0].heightPx).toBe(heightPx - 10);
});

it('keeps the saved image and record after invalid submissions or unavailable artwork', async () => {
  const { commit, image, record, background, ref } = await fixture(false);
  expect(await commit()).toMatchObject({ status: 303 });
  expect(image()).toEqual(background);
  expect(JSON.parse(record())).toEqual({ source, positions: [] });
  expect(await commit([sitting])).toMatchObject({ status: 303 });
  const savedImage = image(), savedRecord = record();
  for (const invalid of [
    { ...sitting, identifier: 'unknown' }, { ...sitting, stance: 'crawl' },
    { ...sitting, layerOrder: 1 }, { ...sitting, anchor: { x: -100, y: 100 } },
    { ...sitting, heightPx: 3 }, { ...sitting, heightPx: Number.MAX_VALUE },
  ]) expect(await commit([invalid])).toMatchObject({ status: 400 });
  expect(await commit([sitting, sitting])).toMatchObject({ status: 400 });
  expect(await commit([{ ...sitting, version: 'stale' }])).toMatchObject({ status: 409 });
  ref(`${library}/visitor_sit.png`, Buffer.from('corrupt'));
  expect(await commit([sitting])).toMatchObject({ status: 409, body: expect.stringContaining('visitor') });
  expect(image()).toEqual(savedImage);
  expect(record()).toEqual(savedRecord);
});

it('rejects artwork replaced during an in-flight commit and accepts a retry', async () => {
  const { commit, image, record, pixels, ref } = await fixture(false);
  expect(await commit([sitting])).toMatchObject({ status: 303 });
  const previousImage = image(), previousRecord = record();
  const replacement = await sharp({ create: { width: 20, height: 10, channels: 4, background: 'lime' } }).png().toBuffer();
  const updated = { ...sitting, instructions: 'Put the book down.' };
  const pending = commit([updated]);
  // Let the router snapshot the inputs before replacing the art during Sharp rendering.
  await Promise.resolve();
  ref(`${library}/visitor_sit.png`, replacement);
  expect(await pending).toMatchObject({ status: 409, body: expect.stringContaining('changed while saving') });
  expect(record()).toBe(previousRecord);
  expect(image()).toEqual(previousImage);
  expect(await commit([updated])).toMatchObject({ status: 303 });
  expect((await pixels())(100, 90)).toEqual([0, 255, 0]);
});

/** Drives the served script with a scaled SVG viewport and observes controls, images and form data. */
function preview(script: string, html: string, W: number, H: number) {
  type Pointer = { pointerId: number; clientX: number; clientY: number; preventDefault(): void };
  class Element {
    value = '';
    attrs: Record<string, string> = {};
    children: Element[] = [];
    style = {};
    events = new Map<string, (e?: Pointer) => void>();
    constructor(readonly parent?: Element, readonly tag = '') {}
    set innerHTML(_value: string) { this.children = []; }
    setAttribute(key: string, value: string) { this.attrs[key] = String(value); }
    addEventListener(event: string, listener: (e?: Pointer) => void) { this.events.set(event, listener); }
    appendChild(child: Element) { this.children.push(child); }
    remove() { this.parent!.children.splice(this.parent!.children.indexOf(this), 1); }
    setPointerCapture() {}
    getBoundingClientRect() { return { left: 0, top: 0, width: W / 2, height: H / 2 }; }
  }
  const svg = new Element(), rowList = new Element(), add = new Element(), field = new Element(), poses = new Element();
  const selectors = new Map<string, unknown>([
    ['[data-ms-svg]', svg], ['[data-ms-anonymous-add]', add], ['[data-ms-anonymous-rows]', rowList],
    ['[data-ms-anonymous]', field], ['[data-ms-positions]', poses], ['[data-ms-commit]', new Element()],
  ]);
  for (const [, index, checked] of html.matchAll(/data-ms-select="(\d+)"( checked)?/g)) {
    selectors.set(`[data-ms-select="${index}"]`, Object.assign(new Element(), { checked: Boolean(checked) }));
  }
  const rowSelector = (name: string) => `[data-ms-anonymous-${name}]`;
  function cloneRow() {
    const row = new Element(rowList);
    const controls = new Map(['stance', 'layer', 'instructions', 'error', 'remove'].map(name => [rowSelector(name), new Element()]));
    controls.set('legend', new Element());
    return Object.assign(row, { querySelector: (selector: string) => controls.get(selector)! });
  }
  selectors.set(rowSelector('row'), { content: { firstElementChild: { cloneNode: cloneRow } } });
  const config = html.match(/data-measure data-config="([^"]+)"/)?.[1]
    .replaceAll('&quot;', '"').replaceAll('&#39;', "'").replaceAll('&lt;', '<').replaceAll('&gt;', '>').replaceAll('&amp;', '&');
  expect(config).toBeTruthy();
  const document = {
    addEventListener: (_event: string, init: () => void) => init(),
    querySelectorAll: () => [{ getAttribute: () => config, querySelector: (name: string) => selectors.get(name) }],
    createElementNS: (_ns: string, tag: string) => new Element(undefined, tag),
  };
  runInNewContext(script, { document, crypto: { randomUUID }, Image: class {
    naturalWidth = 10;
    naturalHeight = 20;
    onload?: () => void;
    set src(url: string) {
      if (url.includes('_sit.png')) { this.naturalWidth = 20; this.naturalHeight = 10; }
      if (url.includes('location_layers/')) { this.naturalWidth = W; this.naturalHeight = H; }
      this.onload?.();
    }
  } });
  const control = (row: Element, name: string) => (row as ReturnType<typeof cloneRow>).querySelector(rowSelector(name));
  return {
    add: () => { add.value = identifier; add.events.get('change')!(); },
    controls: () => rowList.children.map(row => Object.fromEntries(['stance', 'layer', 'instructions'].map(name => [name, control(row, name).value]))),
    edit: (index: number, name: string, value: string) => {
      const input = control(rowList.children[index], name);
      input.value = value;
      input.events.get(name === 'instructions' ? 'input' : 'change')!();
    },
    remove: (index: number) => control(rowList.children[index], 'remove').events.get('click')!(),
    entries: () => JSON.parse(field.value) as (typeof standing & { version: string })[],
    positions: () => JSON.parse(poses.value),
    images: () => svg.children.filter(child => child.tag === 'image').map(child => child.attrs),
    handles: () => svg.children.filter(child => child.tag === 'circle' && !('data-ms-move' in child.attrs)).map(child => child.attrs),
    moveHandles: () => svg.children.filter(child => 'data-ms-move' in child.attrs).map(child => child.attrs),
    drag: (attrs: Record<string, string>, dx: number, dy: number) => {
      const pointer = { pointerId: 1, clientX: 30, clientY: 30, preventDefault() {} };
      svg.children.find(child => child.attrs === attrs)!.events.get('pointerdown')!(pointer);
      svg.events.get('pointermove')!({ ...pointer, clientX: pointer.clientX + dx, clientY: pointer.clientY + dy });
      svg.events.get('lostpointercapture')!(pointer);
    },
  };
}
