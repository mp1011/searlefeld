import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { runInNewContext } from 'node:vm';
import sharp from 'sharp';
import { afterEach, expect, it } from 'vitest';
import { REFERENCE_DIR } from '../characterSizes';
import { cropScale, scaleSidecar, silhouetteBox, type FloorScale } from '../floorScale';
import { routeEditorRequest } from '../editor/actions';
import { EditorJobs } from '../editor/jobs';
import type { Codex } from '../codex';
import type { Generation } from './cliReviewCodex';
import { panelsTemplate } from '../panels';
import { poseCutoutRef } from '../editor/poseGeneration';
import { panelPixelSize } from '../stages/background';

const roots: string[] = [];
afterEach(() => roots.splice(0).forEach(root => rmSync(root, { recursive: true, force: true })));

const room = 'apartment/nested/room & desk.png';
const other = 'other.jpg';
const scale: FloorScale = {
  source: room, origin: 'human', updated: '', widthCm: 200, depthCm: 200,
  quad: [{ x: 70, y: 85 }, { x: 130, y: 85 }, { x: 185, y: 155 }, { x: 15, y: 155 }],
};

it('discovers structured secondary characters, saves their sizes and uses their own pose reference', async () => {
  const calls: Generation['request'][] = [];
  const cutout = await sharp(Buffer.from('<svg width="10" height="20"><rect width="5" height="20" fill="red"/></svg>')).png().toBuffer();
  const codex = {
    async runNonInteractive(_dir: string, prompt: string) {
      const input = JSON.parse(prompt.slice(prompt.indexOf('{\n'))) as Generation['request'];
      calls.push(input);
      writeFileSync(input.destination, cutout);
      return { exitCode: 0, output: '' };
    },
  } as Codex;
  const { root, write, png, request, get } = await fixture(codex);
  const sizesFile = 'character/character_sizes.json';
  write(sizesFile, { characters: { Max: { standingCm: 185 }, Ailan: { standingCm: 175, sittingCm: 127 } } });
  for (const stance of ['standing', 'sitting']) write(`character/ailan/ailan-measure-${stance}.png`, png);
  write('character/ailan/ailan-turnaround-v1.png', png);
  for (const [comic, names] of [['000_first', ['micah', '', 'chinese_room']], ['001_second', ['MICAH', 'Bea', 'Chinese Room']]] as const) {
    const dir = join(root, 'comic_src', comic);
    mkdirSync(dir, { recursive: true });
    const panels = panelsTemplate('scene.md');
    panels.panels[0].background.description = 'Harold sits on the bench.';
    panels.panels[0].characters = names.map(character => ({ character, action: '', mood: '', dialogue: '' }));
    writeFileSync(join(dir, 'panels.json'), JSON.stringify(panels));
  }

  const sizes = await get('/character-sizes');
  expect(sizes.match(/name="character" value="micah"/g)).toHaveLength(1);
  expect(sizes).toContain('name="character" value="bea"');
  expect(sizes).not.toMatch(/Harold|Chinese Room/i);
  const micahForm = [...sizes.matchAll(/<form[^>]+action="\/character-sizes\/save"[^>]*>[^]*?<\/form>/g)]
    .find(([form]) => form.includes('name="character" value="micah"'))?.[0];
  expect(micahForm).toMatch(/name="standingCm"[^>]*value="175"/);
  expect(micahForm).toMatch(/name="sittingCm"[^>]*value="127"/);
  const sizeAction = '/character-sizes/save';
  expect((await request('POST', sizeAction, { character: 'micah', standingCm: '-1', sittingCm: '120' })).status).toBe(400);
  expect(JSON.parse(readFileSync(join(root, REFERENCE_DIR, sizesFile), 'utf8')).characters).not.toHaveProperty('Micah');
  expect((await request('POST', sizeAction, { character: 'micah', standingCm: '180', sittingCm: '120' })).status).toBe(303);
  expect(JSON.parse(readFileSync(join(root, REFERENCE_DIR, sizesFile), 'utf8')).characters.Micah).toMatchObject({ standingCm: 180, sittingCm: 120 });

  const list = collection(room);
  const draft = await get(addLink(await get(list)));
  const fields = { ...placement, character: 'micah' };
  expect(draft).toContain('<option value="micah">Micah</option>');
  expect((await request('POST', formAction(draft), fields)).status).toBe(303);
  const card = pathOf(await get(list), /href="([^"]+)">Reading &amp; notes<\/a>/);
  const reopened = await get(card);
  expect(reopened).toContain('value="micah" selected');
  const script = await get('/assets/measure.js');
  const { href, height } = preview(script, reopened).silhouette();
  expect(href).toContain('/character/ailan/ailan-measure-sitting.png');
  expect(Number(height)).toBeCloseTo(silhouetteBox(scale, { x: Number(fields.x0), y: Number(fields.y0) }, 120, 0.5).height);
  expect(preview(script, reopened, { ...fields, stance: 'standing' }).silhouette().href).toContain('/character/ailan/ailan-measure-standing.png');
  const generate = pathOf(reopened, /formaction="([^"]+)">Generate<\/button>/);
  const missing = await request('POST', generate, fields);
  expect(missing.status).toBe(409);
  expect(String(missing.body)).toContain('micah-turnaround-v1.png');
  expect(calls).toHaveLength(0);
  write('character/secondary/harold/harold-full-body.png', png);
  write('character/secondary/micah/micah-full-body-v1.png', png);
  write('character/secondary/micah/micah-expressions-v1.png', png);
  write('character/secondary/micah/micah-full-body-v1.prompt.json', { prompt: 'sidecar' });
  write('character/micah/micah-measure-standing.png', png);
  expect((await request('POST', generate, fields)).status).toBe(200);
  expect(calls[0].inputs.map(image => basename(image.path))).toEqual([
    basename(room), 'micah-expressions-v1.png', 'micah-full-body-v1.png',
  ]);
  write('character/micah/micah-turnaround-v1.png', png);
  expect((await request('POST', generate, fields)).status).toBe(200);
  expect(calls[1].inputs.map(image => basename(image.path))).toEqual([basename(room), 'micah-turnaround-v1.png']);
});

async function fixture(codex = {} as Codex) {
  const root = mkdtempSync(join(tmpdir(), 'pose-editor-'));
  roots.push(root);
  const write = (path: string, data: Buffer | object) => {
    const file = join(root, REFERENCE_DIR, path);
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, Buffer.isBuffer(data) ? data : JSON.stringify(data));
  };
  const background = sharp({ create: { width: 200, height: 160, channels: 3, background: 'grey' } });
  const png = await background.clone().png().toBuffer();
  write(`location/${room}`, png);
  write(`location/${other}`, await background.jpeg().toBuffer());
  write('location/unmeasured.png', png);
  for (const source of [room, other]) write(`location/${scaleSidecar(source)}`, { ...scale, source });
  write('character/character_sizes.json', { characters: { Max: { standingCm: 185, sittingCm: 130 }, Roko: { standingCm: 195, sittingCm: 135 } } });
  const silhouette = await sharp({ create: { width: 10, height: 20, channels: 4, background: 'blue' } }).png().toBuffer();
  for (const slug of ['max', 'roko']) {
    for (const stance of ['standing', 'sitting']) write(`character/${slug}/${slug}-measure-${stance}.png`, silhouette);
    for (const kind of ['turnaround', 'expressions']) write(`character/${slug}/${slug}-${kind}-v1.png`, silhouette);
  }
  write('character/cast-height-reference-front-v2.png', silhouette);
  const foreground = await sharp(Buffer.from(
    '<svg width="200" height="160"><rect y="142" width="200" height="18" fill="yellow"/></svg>')).png().toBuffer();
  for (const [slug, name, order] of [['stool', 'Stool', 1], ['desk', 'Desk', 2]] as const) {
    const layer = `location_layers/${room.slice(0, -4)}/${slug}`;
    write(`${layer}.png`, foreground);
    write(`${layer}.json`, { source: room, name, order });
  }
  const request = (method: string, path: string, fields?: Record<string, string>) =>
    routeEditorRequest(new EditorJobs(root, codex), method, path, new URLSearchParams(fields).toString());
  return { root, write, png, request, get: async (path: string) => String((await request('GET', path)).body) };
}

it('selects generated poses from each crop source and drags them independently in panel space', async () => {
  const { root, write, png, request, get } = await fixture();
  const dir = join(root, 'comic_src/000_test');
  mkdirSync(dir, { recursive: true });
  const template = panelsTemplate('scene.md');
  template.panels = [room, other, 'unmeasured.png'].map((_, column) => ({
    ...template.panels[0], width: 25, height: 25, row: 0, column, characters: [],
  }));
  writeFileSync(join(dir, 'panels.json'), JSON.stringify(template));
  writeFileSync(join(dir, 'status.json'), JSON.stringify({ stage: 4, completed: [1, 2, 3], navigation: { stage: 3, epoch: 0 } }));
  writeFileSync(join(dir, 'full_background.png'), png);
  const region = { x: 20, y: 10, width: 140, height: 140 };
  const size = panelPixelSize(template.panels[0]);
  const cropped = await sharp(png).extract({ left: region.x, top: region.y, width: region.width, height: region.height })
    .resize(size.width, size.height).png().toBuffer();
  for (const [i, source] of [room, other, 'unmeasured.png'].entries()) {
    writeFileSync(join(dir, `0${i}_background.png`), cropped);
    writeFileSync(join(dir, `0${i}_background.json`), JSON.stringify({ source, region, blur: {} }));
  }
  const library = `location/${room}.poses.json`;
  const pose = { character: 'roko', stance: 'sitting', layerOrder: 1, anchor: { x: 110, y: 130 }, description: '' };
  const reading = { ...pose, name: 'Reading & notes', id: 'f83348f0-6168-4aaa-a0ed-65a0b3e36a00' };
  const standing = { ...pose, name: 'Standing aside', id: 'f83348f0-6168-4aaa-a0ed-65a0b3e36a01', layerOrder: 0, anchor: { x: 55, y: 125 } };
  const draft = { ...pose, name: 'Draft without art', id: 'f83348f0-6168-4aaa-a0ed-65a0b3e36a02' };
  const otherPose = { ...pose, name: 'Other room only', id: 'f83348f0-6168-4aaa-a0ed-65a0b3e36a03' };
  write(library, [reading, standing, draft]);
  write(`location/${other}.poses.json`, [otherPose]);
  for (const [item, background] of [[reading, 'red'], [standing, 'green']] as const) {
    const cutout = await sharp({ create: { width: 10, height: 20, channels: 4, background } }).png().toBuffer();
    write(poseCutoutRef(room, item.id, item.character), cutout);
  }
  write(poseCutoutRef(other, otherPose.id, otherPose.character), png);

  const open = await request('POST', '/comics/000_test/navigate', { to: 'next', panel: '1' });
  expect(open.status).toBe(303);
  const first = await get(open.location!);
  expect(first).toContain('aria-current="step">5. Place Characters');
  expect(first).toContain('<h2>Place Characters · Panel 1</h2>');
  expect(first).toContain('Reading &amp; notes');
  expect(first).toContain('Standing aside');
  expect(first).not.toContain('Draft without art');
  expect(first).not.toContain('Other room only');
  const stage = preview(String((await request('GET', '/assets/measure.js')).body), first);
  expect(stage.images()).toEqual([]);
  stage.select(0, true);
  stage.select(1, true);
  const [back, foreground, front] = stage.images();
  expect(back.href).toContain(poseCutoutRef(room, reading.id, reading.character));
  expect(foreground.href).toContain('/desk.png');
  expect(front.href).toContain(poseCutoutRef(room, standing.id, standing.character));
  const k = size.width / region.width;
  expect(Number(foreground.x)).toBeCloseTo(-region.x * k);
  expect(Number(foreground.y)).toBeCloseTo(-region.y * k);
  expect(Number(foreground.width)).toBeCloseTo(200 * k);
  expect(Number(foreground.height)).toBeCloseTo(160 * k);
  const box = silhouetteBox(cropScale(scale, region, size), { x: 90 * k, y: 120 * k }, 135, 0.5);
  expect(Number(back.x)).toBeCloseTo(box.x);
  expect(Number(back.height)).toBeCloseTo(box.height);
  stage.drag(80, 89, { startX: 72, startY: 83 });
  const [moved, sameForeground, sameFront] = stage.images();
  expect(Number(moved.x)).toBeGreaterThan(Number(back.x));
  expect(Number(moved.height)).toBeGreaterThan(Number(back.height));
  expect(sameForeground).toEqual(foreground);
  expect(sameFront).toEqual(front);
  stage.select(0, false);
  expect(stage.images()).toEqual([front]);
  const second = await get('/comics/000_test?panel=2&stage=8');
  expect(second).toContain('Other room only');
  expect(second).not.toContain('Reading &amp; notes');
  expect(await get('/comics/000_test?panel=3&stage=8')).toContain('No poses created');
  expect(JSON.parse(readFileSync(join(root, REFERENCE_DIR, library), 'utf8'))).toEqual([reading, standing, draft]);
});

const collection = (source: string) => `/pose-editor?source=${encodeURIComponent(source)}`;
const pathOf = (html: string, pattern: RegExp) => html.match(pattern)?.[1]?.replaceAll('&amp;', '&') ?? '';
const addLink = (html: string) => pathOf(html, /href="([^"]+)">Add Pose<\/a>/);
const formAction = (html: string) => pathOf(html, /<form method="post" action="([^"]+)"/);
const placement = { name: 'Reading & notes', character: 'roko', stance: 'sitting', layerOrder: '1', x0: '123.4', y0: '145.6', description: 'Looks toward the window.\nOne hand on the desk.' };

it('commits the panel preview, restores moved poses, and advances after an empty panel is committed', async () => {
  const { root, write, png, request, get } = await fixture();
  const dir = join(root, 'comic_src/000_test');
  mkdirSync(dir, { recursive: true });
  const template = panelsTemplate('scene.md');
  template.panels = [0, 1].map(column => ({
    ...template.panels[0], width: 25, height: 25, row: 0, column, characters: [],
  }));
  writeFileSync(join(dir, 'panels.json'), JSON.stringify(template));
  writeFileSync(join(dir, 'status.json'), JSON.stringify({ stage: 4, completed: [1, 2, 3] }));
  const region = { x: 20, y: 10, width: 140, height: 140 };
  const size = panelPixelSize(template.panels[0]);
  const background = await sharp(png).resize(size.width, size.height).png().toBuffer();
  writeFileSync(join(dir, 'full_background.png'), background);
  for (const [i, source] of [room, 'unmeasured.png'].entries()) {
    writeFileSync(join(dir, `0${i}_background.png`), background);
    writeFileSync(join(dir, `0${i}_background.json`), JSON.stringify({ source, region, blur: {} }));
  }
  const poses = [25, 52].map((x, i) => ({
    id: `f83348f0-6168-4aaa-a0ed-65a0b3e36a0${i}`, name: `Pose ${i}`, character: 'roko',
    stance: 'sitting', layerOrder: i === 0 ? 1 : 0, anchor: { x, y: 150 }, description: '',
  }));
  write(`location/${room}.poses.json`, poses);
  const cutoutFile = (i: number) => poseCutoutRef(room, poses[i].id, poses[i].character);
  for (const [i, colour] of ['red', 'blue'].entries()) {
    write(cutoutFile(i), await sharp({ create: { width: 10, height: 20, channels: 4, background: colour } }).png().toBuffer());
  }
  const url = (panel: number) => `/comics/000_test?panel=${panel}&stage=8`;
  const action = (html: string) => pathOf(html, /<form method="post" action="([^"]+)" data-ms-placement-form/);
  const next = () => request('POST', '/comics/000_test/navigate', { to: 'next', panel: '2' });
  const script = await get('/assets/measure.js');
  const render = (html: string) => preview(script, html);
  const first = await get(url(1));
  expect(first).toContain('Commit positions for panels 1, 2.');
  let stage = render(first);
  stage.select(0, true);
  stage.select(1, true);
  const commit = () => request('POST', action(first), { panel: '1', positions: stage.placement() });
  expect(await commit()).toMatchObject({ status: 303, location: url(1) });
  const image = '00_character_placement.png', record = '00_character_placement.json';
  const saved = () => readFileSync(join(dir, image));
  const savedRecord = () => readFileSync(join(dir, record));
  const sample = async () => {
    const { data, info } = await sharp(saved()).removeAlpha().raw().toBuffer({ resolveWithObject: true });
    expect(info).toMatchObject(size);
    return (x: number, y: number) => {
      const offset = (Math.floor((y - region.y) * size.height / region.height) * size.width
        + Math.floor((x - region.x) * size.width / region.width)) * info.channels;
      return [...data.subarray(offset, offset + 3)];
    };
  };
  const before = await sample();
  expect(before(20, 125)).toEqual([255, 0, 0]);
  expect(before(20, 145)).toEqual([255, 255, 0]);
  expect(before(42, 125)).toEqual([0, 0, 255]);
  expect(before(42, 145)).toEqual([0, 0, 255]);
  expect(before(110, 125)).toEqual([128, 128, 128]);
  expect((await request('GET', `/assets/comics/000_test/${image}`)).body).toEqual(saved());
  const reopened = render(await get(url(1)));
  expect(reopened.images()).toEqual(stage.images());
  stage = reopened;
  const oldRecord = savedRecord();
  stage.drag(55, 65, { startX: 15, startY: 65 });
  expect(await commit()).toMatchObject({ status: 303 });
  expect(savedRecord()).not.toEqual(oldRecord);
  expect((await sample())(20, 125)).toEqual([128, 128, 128]);
  expect(render(await get(url(1))).images()).toEqual(stage.images());

  const committedImage = saved(), committedRecord = savedRecord();
  const originalCutout = readFileSync(join(root, REFERENCE_DIR, cutoutFile(0)));
  write(cutoutFile(0), Buffer.from('corrupt PNG'));
  stage.drag(65, 65, { startX: 55, startY: 65 });
  expect(await commit()).toMatchObject({ status: 409 });
  expect(saved()).toEqual(committedImage);
  expect(savedRecord()).toEqual(committedRecord);
  write(cutoutFile(0), originalCutout);
  expect(render(await get(url(1))).placement()).toBe(JSON.stringify(JSON.parse(committedRecord.toString()).positions));

  writeFileSync(join(dir, 'character_measurements.png'), png);
  const blocked = await next();
  expect(blocked.status).toBe(409);
  expect(blocked.body).toContain('Commit positions for panel 2.');
  const empty = await get(url(2));
  expect(empty).toContain('<p role="status">Commit positions for panel 2.</p>');
  expect(empty).toContain('<button title="Next: Panel Detail" disabled>');
  expect(empty).toContain('No poses created');
  expect(await request('POST', action(empty), { panel: '2', positions: '[]' })).toMatchObject({ status: 303, location: url(2) });
  expect(readFileSync(join(dir, '01_character_placement.png'))).toEqual(background);
  const ready = await get(url(2));
  expect(ready).toContain('aria-current="step">5. Place Characters');
  expect(ready).toContain('<button title="Next: Panel Detail">');
  expect(ready).not.toContain('Commit positions for panel 2.');
  expect(await next()).toMatchObject({ status: 303, location: '/comics/000_test?panel=2&stage=5' });
});

/** Runs the served measurement script with a scaled viewport and observable SVG and form fields. */
function preview(script: string, html: string, fields?: typeof placement) {
  type Event = { pointerId?: number; clientX?: number; clientY?: number; preventDefault?: () => void; target?: Element };
  class Element {
    value = '';
    checked = false;
    style = {};
    children: Element[] = [];
    attributes: Record<string, string> = {};
    listeners: Record<string, (event: Event) => void> = {};
    set innerHTML(_value: string) { this.children = []; }
    appendChild(child: Element) { this.children.push(child); }
    setAttribute(name: string, value: unknown) { this.attributes[name] = String(value); }
    addEventListener(name: string, listener: (event: Event) => void) { this.listeners[name] = listener; }
    setPointerCapture(_id: number) {}
    getBoundingClientRect() { return { left: 10, top: 20, width: 100, height: 80 }; }
  }
  const svg = new Element(), x = new Element(), y = new Element();
  x.value = html.match(/name="x0"[^>]*value="([^"]+)"/)?.[1] ?? '';
  y.value = html.match(/name="y0"[^>]*value="([^"]+)"/)?.[1] ?? '';
  const control = (value: string) => Object.assign(new Element(), { value });
  const selected = (name: string) => html.match(new RegExp(`<select name="${name}"[^>]*>(.*?)</select>`))![1]
    .match(/value="([^"]+)" selected/)![1];
  const selectors = new Map([['[data-ms-svg]', svg], ['[data-ms-x="0"]', x], ['[data-ms-y="0"]', y]]);
  if (html.includes('data-ms-pose-form')) {
    selectors.set('[data-ms-character]', control(fields?.character ?? selected('character')));
    selectors.set('[data-ms-layer]', control(fields?.layerOrder ?? selected('layerOrder')));
    selectors.set('[data-ms-pose="0"]', control(fields?.stance ?? selected('stance')));
  }
  for (const [, index, checked] of html.matchAll(/data-ms-select="(\d+)"( checked)?/g)) {
    selectors.set(`[data-ms-select="${index}"]`, Object.assign(new Element(), { checked: !!checked }));
  }
  const positions = new Element();
  if (html.includes('data-ms-positions')) {
    selectors.set('[data-ms-positions]', positions);
    selectors.set('[data-ms-commit]', new Element());
  }
  const config = html.match(/data-config="([^"]+)"/)?.[1].replaceAll('&quot;', '"').replaceAll('&amp;', '&');
  expect(config).toBeTruthy();
  const doc = {
    addEventListener: (_event: string, init: () => void) => init(),
    querySelectorAll: () => [{ getAttribute: () => config, querySelector: (selector: string) => selectors.get(selector) }],
    createElementNS: () => new Element(),
  };
  runInNewContext(script, { document: doc, Image: class {
    naturalWidth = 10;
    naturalHeight = 20;
    onload?: () => void;
    set src(value: string) {
      if (value.includes('location_layers/')) { this.naturalWidth = 200; this.naturalHeight = 160; }
      this.onload?.();
    }
  } });
  const stance = selectors.get('[data-ms-pose="0"]');
  stance?.listeners.change({ target: stance });
  const position = () => ({ x0: String(x.value), y0: String(y.value) });
  const drag = (clientX = 71.7, clientY = 92.8, { startX = clientX, startY = clientY } = {}) => {
    svg.children[0].listeners.pointerdown({ pointerId: 1, clientX: startX, clientY: startY, preventDefault() {} });
    svg.listeners.pointermove({ pointerId: 1, clientX, clientY });
    const moved = position();
    svg.listeners.lostpointercapture({ pointerId: 1 });
    return moved;
  };
  return {
    drag,
    select: (index: number, checked: boolean) => {
      const checkbox = selectors.get(`[data-ms-select="${index}"]`)!;
      checkbox.checked = checked;
      checkbox.listeners.change({ target: checkbox });
    },
    position,
    placement: () => positions.value,
    silhouette: () => svg.children[0].attributes,
    foreground: () => svg.children[2]?.attributes.href,
    images: () => svg.children.filter(child => child.attributes.href).map(child => child.attributes),
  };
}

it('links from Image Creator and lists only measured backgrounds, including nested paths', async () => {
  const { get, request } = await fixture();
  expect(await get('/')).toContain('href="/pose-editor">Pose Editor</a>');
  const catalog = await get('/pose-editor');
  expect(catalog).toContain(`href="${collection(room)}"`);
  expect(catalog).toContain(`href="${collection(other)}"`);
  expect(catalog).not.toContain('unmeasured.png');
  expect((await request('GET', collection('unmeasured.png'))).status).toBe(404);
  expect(await get(collection(other))).toContain('Add Pose');
});

it('shows the saved character and foreground in the pose card, using generated artwork when available', async () => {
  const cutout = await sharp(Buffer.from('<svg width="10" height="20"><rect width="5" height="20" fill="red"/></svg>')).png().toBuffer();
  const codex = {
    async runNonInteractive(_dir: string, prompt: string) {
      const input = JSON.parse(prompt.slice(prompt.indexOf('{\n'))) as Generation['request'];
      writeFileSync(input.destination, cutout);
      return { exitCode: 0, output: '' };
    },
  } as Codex;
  const { get, request } = await fixture(codex);
  const list = collection(room);
  const draft = await get(addLink(await get(list)));
  await request('POST', formAction(draft), placement);
  const script = await get('/assets/measure.js');
  const catalog = await get(list);
  const card = pathOf(catalog, /href="([^"]+)">Reading &amp; notes<\/a>/);
  const renderCard = (html: string) => preview(script, html.match(/<article>.*?<\/article>/s)?.[0] ?? '');
  const editor = await get(card);
  const fallback = renderCard(catalog).images();
  expect(fallback).toEqual(preview(script, editor).images());
  expect(fallback[0].href).toContain('roko-measure-sitting.png');
  expect(fallback[1].href).toContain('/desk.png');

  const generate = pathOf(editor, /formaction="([^"]+)">Generate<\/button>/);
  expect((await request('POST', generate, placement)).status).toBe(200);
  const generated = renderCard(await get(list)).images();
  expect(generated).toEqual(preview(script, await get(card)).images());
  expect((await request('GET', generated[0].href)).body).toEqual(cutout);
});

it('previews a generated cutout at different depths and only restores saved placements', async () => {
  const cutout = await sharp(Buffer.from('<svg width="10" height="20"><rect width="5" height="20" fill="red"/></svg>')).png().toBuffer();
  let generations = 0;
  const codex = {
    async runNonInteractive(_dir: string, prompt: string) {
      generations++;
      const input = JSON.parse(prompt.slice(prompt.indexOf('{\n'))) as Generation['request'];
      writeFileSync(input.destination, cutout);
      return { exitCode: 0, output: '' };
    },
  } as Codex;
  const { get, request } = await fixture(codex);
  const list = collection(room);
  const draft = await get(addLink(await get(list)));
  const precise = { ...placement, x0: '123.456', y0: '145.678' };
  expect((await request('POST', formAction(draft), precise)).status).toBe(303);
  const card = pathOf(await get(list), /href="([^"]+)">Reading &amp; notes<\/a>/);
  const editor = await get(card);
  const generate = pathOf(editor, /formaction="([^"]+)">Generate<\/button>/);
  expect((await request('POST', generate, precise)).status).toBe(200);
  const script = await get('/assets/measure.js');
  const render = (html: string) => preview(script, html);
  const opened = await get(card);
  const previewed = render(opened);
  const original = previewed.silhouette();
  const { href } = original;
  expect((await request('GET', href)).body).toEqual(cutout);
  expect((await request('POST', formAction(opened), { ...placement, ...previewed.position() })).status).toBe(303);
  expect(render(await get(card)).silhouette()).toEqual(original);

  const checkPlacement = ({ x0, y0 }: ReturnType<typeof previewed.position>) => {
    const expected = silhouetteBox(scale, { x: Number(x0), y: Number(y0) }, 135, 0.5);
    const actual = previewed.silhouette();
    for (const key of ['x', 'y', 'width', 'height'] as const) expect(Number(actual[key])).toBeCloseTo(expected[key]);
    expect(actual.href).toBe(href);
    expect(previewed.foreground()).toContain('/desk.png');
    return actual;
  };
  const far = previewed.drag(55, 65);
  expect(far).toEqual({ x0: '90', y0: '90' });
  const farImage = checkPlacement(far);
  expect((await request('POST', formAction(opened), { ...placement, ...far })).status).toBe(303);

  const near = previewed.drag();
  expect(near).toEqual({ x0: placement.x0, y0: placement.y0 });
  const nearImage = checkPlacement(near);
  expect(Number(nearImage.height)).toBeGreaterThan(Number(farImage.height));
  const reopened = await get(card);
  expect(render(reopened).silhouette()).toEqual(farImage);
  expect(render(reopened).foreground()).toBe(previewed.foreground());

  const afterReopen = render(reopened);
  expect(afterReopen.drag()).toEqual(near);
  expect((await request('POST', formAction(reopened), { ...placement, ...afterReopen.position() })).status).toBe(303);
  const saved = render(await get(card));
  expect(saved.silhouette()).toEqual(nearImage);
  expect(saved.foreground()).toBe(previewed.foreground());
  expect((await request('GET', saved.silhouette().href)).body).toEqual(cutout);
  expect(generations).toBe(1);
});

it('reopens the saved placement, keeps identity on rename, and scopes cards to their background', async () => {
  const { get, request } = await fixture();
  const list = collection(room);
  const empty = await get(list);
  expect(empty).toContain('No saved poses');
  const draft = await get(addLink(empty));
  const script = await get('/assets/measure.js');
  const draftPreview = preview(script, draft, placement);
  const initialHeight = draftPreview.silhouette().height;
  const anchor = draftPreview.drag();
  expect(anchor).toEqual({ x0: placement.x0, y0: placement.y0 });
  expect(draftPreview.silhouette().height).not.toBe(initialHeight);
  expect(draftPreview.foreground()).toContain('/desk.png');
  const first = await request('POST', formAction(draft), { ...placement, ...anchor });
  expect(first).toMatchObject({ status: 303, location: list });
  expect(await request('POST', formAction(draft), placement)).toMatchObject({ status: 303, location: list });
  const firstList = await get(list);
  const card = pathOf(firstList, /href="([^"]+)">Reading &amp; notes<\/a>/);
  expect(card).toBeTruthy();
  expect(firstList.match(/>Reading &amp; notes<\/a>/g)).toHaveLength(1);
  const reopened = await get(card);
  expect(reopened).toContain('value="Reading &amp; notes"');
  for (const option of ['roko', 'sitting', '1']) expect(reopened).toContain(`value="${option}" selected`);
  expect(reopened).toContain(`>\n${placement.description}</textarea>`);
  expect(reopened).toMatch(/name="x0"[^>]*value="123\.4"/);
  expect(reopened).toMatch(/name="y0"[^>]*value="145\.6"/);
  const reopenedPreview = preview(script, reopened, placement);
  expect(reopenedPreview.silhouette()).toEqual(draftPreview.silhouette());
  expect(reopenedPreview.foreground()).toBe(draftPreview.foreground());
  const second = await get(addLink(firstList));
  expect(await request('POST', formAction(second), { ...placement, name: 'Waiting', character: 'max', stance: 'standing', x0: '90' })).toMatchObject({ status: 303, location: list });
  expect(await request('POST', formAction(reopened), { ...placement, name: 'Reading again' })).toMatchObject({ status: 303, location: list });
  const renamed = await get(list);
  expect(pathOf(renamed, /href="([^"]+)">Reading again<\/a>/)).toBe(card);
  expect(renamed).not.toContain('Reading &amp; notes');
  const waiting = await get(pathOf(renamed, /href="([^"]+)">Waiting<\/a>/));
  expect(waiting).toContain('value="max" selected');
  expect(waiting).toMatch(/name="x0"[^>]*value="90"/);
  const otherList = await get(collection(other));
  expect(otherList).toContain('No saved poses');
  expect((await request('GET', card.replace(encodeURIComponent(room), other))).status).toBe(404);
});

it('generates directly, keeps artwork through failure, and reopens the successful refinement', async () => {
  const calls: Generation['request'][] = [];
  const pending = Promise.withResolvers<void>();
  const started = Promise.withResolvers<void>();
  const cutout = (colour: string) => sharp(Buffer.from(
    `<svg width="10" height="20"><rect width="5" height="20" fill="${colour}"/></svg>`)).png().toBuffer();
  const first = await cutout('red'), replacement = await cutout('lime');
  const opaque = await sharp(first).flatten({ background: '#fff' }).png().toBuffer();
  const codex = {
    async runNonInteractive(_dir: string, prompt: string) {
      expect(prompt).toMatch(/^GENERATE IMAGE\./);
      const input = JSON.parse(prompt.slice(prompt.indexOf('{\n'))) as Generation['request'];
      calls.push(input);
      if (calls.length === 2) {
        started.resolve();
        await pending.promise;
        throw new Error('Generator unavailable');
      }
      writeFileSync(input.destination, [first, undefined, replacement, opaque][calls.length - 1]!);
      return { exitCode: 0, output: '' };
    },
  } as Codex;
  const { get, request } = await fixture(codex);
  const list = collection(room);
  const draft = await get(addLink(await get(list)));
  await request('POST', formAction(draft), placement);
  const card = pathOf(await get(list), /href="([^"]+)">Reading &amp; notes<\/a>/);
  const editor = await get(card);
  const generate = (html: string) => pathOf(html, /formaction="([^"]+)">Generate<\/button>/);
  const script = await get('/assets/measure.js');
  const render = (html: string) => preview(script, html, placement);
  const generateAction = generate(editor);
  expect(generateAction).toBeTruthy();
  const fields = { ...placement, description: 'Latest description: look over the left shoulder.' };
  const generated = await request('POST', generateAction, { ...fields, useExisting: '1' });
  expect(generated.status).toBe(200);
  const generatedHtml = String(generated.body);
  expect(calls).toHaveLength(1);
  expect(calls[0].inputs.map(image => basename(image.path))).toEqual([
    basename(room), 'roko-turnaround-v1.png', 'roko-expressions-v1.png', 'cast-height-reference-front-v2.png',
  ]);
  expect(calls[0].options).toMatchObject({ transparent_background: true });
  for (const detail of ['Roko', 'sitting', '123.4', '145.6', 'layer order 1', 'viewing angle', 'transparent PNG', 'only Roko', fields.description]) {
    expect(calls[0].prompt).toContain(detail);
  }
  const drawn = render(generatedHtml);
  const { href, x, y, width, height } = drawn.silhouette();
  expect(drawn.foreground()).toContain('/desk.png');
  expect(Number(x) + Number(width) / 2).toBeCloseTo(Number(placement.x0));
  expect(Number(y) + Number(height)).toBeCloseTo(Number(placement.y0));
  expect(drawn.silhouette().opacity).toBe('1');
  expect((await request('GET', href)).body).toEqual(first);
  const backgroundUrl = pathOf(generatedHtml, /data-ms-image src="([^"]+)"/);
  const images = [{ href: backgroundUrl, width: '200', height: '160', x: '0', y: '0', opacity: '1' }, ...drawn.images()];
  const embedded = await Promise.all(images.map(async image => {
    const body = (await request('GET', image.href)).body as Buffer;
    return `<image x="${image.x ?? 0}" y="${image.y ?? 0}" width="${image.width}" height="${image.height}" opacity="${image.opacity ?? 1}" preserveAspectRatio="none" xlink:href="data:image/png;base64,${body.toString('base64')}"/>`;
  }));
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="200" height="160">${embedded.join('')}</svg>`;
  const composite = await sharp(Buffer.from(svg)).removeAlpha().raw().toBuffer();
  const pixel = (x: number, y: number) => {
    const offset = (Math.round(y) * 200 + Math.round(x)) * 3;
    return [...composite.subarray(offset, offset + 3)];
  };
  const paintedX = Number(x) + Number(width) / 4, clearX = Number(x) + Number(width) * 0.75;
  const middleY = Number(y) + Number(height) / 2;
  expect(pixel(paintedX, middleY)).toEqual([255, 0, 0]);
  expect(pixel(clearX, middleY)).toEqual([128, 128, 128]);
  expect(pixel(paintedX, 143)).toEqual([255, 255, 0]);

  const revised = { ...fields, description: 'Tilt the head a little higher.' };
  const running = request('POST', generate(generatedHtml), { ...revised, useExisting: '1' });
  await started.promise;
  expect(calls[1].inputs.slice(0, -1)).toEqual(calls[0].inputs);
  expect(calls[1].inputs.at(-1)?.role).toMatch(/existing pose/i);
  expect(calls[1].prompt).toContain(revised.description);
  expect((await request('GET', render(await get(card)).silhouette().href)).body).toEqual(first);
  expect((await request('POST', generate(generatedHtml), revised)).status).toBe(409);
  expect(calls).toHaveLength(2);
  pending.resolve();
  const failed = await running;
  expect(String(failed.body)).toContain('Generator unavailable');
  expect((await request('GET', render(String(failed.body)).silhouette().href)).body).toEqual(first);
  const retried = await request('POST', generate(String(failed.body)), revised);
  expect(retried.status).toBe(200);
  expect(calls[2].inputs).toEqual(calls[0].inputs);
  const retriedHtml = String(retried.body);
  expect((await request('GET', render(retriedHtml).silhouette().href)).body).toEqual(replacement);
  const rejected = await request('POST', generate(retriedHtml), revised);
  const rejectedHtml = String(rejected.body);
  expect(rejected.status).toBe(409);
  expect(rejectedHtml).toContain('must contain visible artwork and transparent pixels');
  expect((await request('GET', render(rejectedHtml).silhouette().href)).body).toEqual(replacement);
  expect(await request('POST', formAction(rejectedHtml), revised)).toMatchObject({ status: 303, location: list });
  expect((await request('GET', render(await get(card)).silhouette().href)).body).toEqual(replacement);
});
