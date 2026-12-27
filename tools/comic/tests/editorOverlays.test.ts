import { afterEach, expect, it, vi } from 'vitest';
import * as fs from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import sharp from 'sharp';
import { routeEditorRequest } from '../editor/actions';
import { EditorJobs } from '../editor/jobs';
import { compositeOverlay } from '../editor/overlayComposite';
import { overlayPreviewFile } from '../editor/overlayJobs';
import { fileDigest } from '../fsutil';
import { panelsTemplate } from '../panels';
import { prepareCharacterScene } from '../editor/characterScene';
import { prepareOnepass } from '../editor/characterOnepass';
import { readStatus } from '../status';
import { sceneRecord, validScene } from '../uiCharacter';
import { settle } from './editorAccept';
import { reviewCodex } from './sketchReviewCodex';

vi.mock('node:fs', { spy: true });

const roots: string[] = [];
afterEach(() => {
  vi.restoreAllMocks();
  for (const root of roots.splice(0)) fs.rmSync(root, { recursive: true, force: true });
});
const comic = '000_calls';
const base = `/comics/${comic}`;
const scene = '00_background_and_character.png';
const box = { x: '10', y: '15', width: '40', height: '40', style: 'bordered' };
const image = (background: string, width = 80, height = 80) =>
  sharp({ create: { width, height, channels: 4, background } }).png().toBuffer();
const pixel = async (bytes: Buffer, left: number, top: number) =>
  [...await sharp(bytes).ensureAlpha().extract({ left, top, width: 1, height: 1 }).raw().toBuffer()];
const pixels = (bytes: Buffer) => sharp(bytes).ensureAlpha().raw().toBuffer();

async function fixture() {
  const root = fs.mkdtempSync(join(tmpdir(), 'editor-overlays-'));
  roots.push(root);
  const dir = join(root, 'comic_src', comic);
  fs.mkdirSync(dir, { recursive: true });
  const read = (file: string) => fs.readFileSync(join(dir, file));
  const write = (file: string, bytes: Buffer | string) => fs.writeFileSync(join(dir, file), bytes);
  const detail = await image('blue');
  const sibling = await image('green');
  const panels = panelsTemplate('call.md');
  const bubbles = [{ speaker: 'Max', box: { x: 2, y: 2, width: 40, height: 20 }, tail: { x: 15, y: 30 } }];
  panels.panels = [
    { ...panels.panels[0], width: 50, height: 100, row: 0, column: 0, bubbles,
      characters: [{ character: 'Max', action: '', mood: '', dialogue: 'Hi!' }] },
    { ...panels.panels[0], width: 50, height: 100, row: 0, column: 1, characters: [] },
  ];
  write('panels.json', JSON.stringify(panels));
  write('status.json', JSON.stringify({ stage: 8, completed: [3, 4, 5, 6, 7], accepted: { '3': [0, 1], '4': [0, 1], '5': [0, 1], '6': [0, 1] } }));
  write(scene, detail);
  write(sceneRecord(0), JSON.stringify({ mode: 'ui-full-scene', digest: fileDigest(join(dir, scene)) }));
  write('01_background_and_character.png', sibling);
  write(sceneRecord(1), JSON.stringify({ mode: 'ui-full-scene', digest: fileDigest(join(dir, '01_background_and_character.png')) }));
  write('00_background_character_speech.png', detail);
  write('00_speech.png', await image('transparent'));
  write('01_background_character_speech.png', sibling);
  write('full_background.json', JSON.stringify({ width: 164, height: 80, panels: [
    { panel: 1, x: 0, y: 0, width: 80, height: 80 }, { panel: 2, x: 84, y: 0, width: 80, height: 80 },
  ] }));
  const background = await image('white', 164, 80);
  write('full_background.png', background);
  write('full_detail.png', await sharp(background).composite([{ input: detail, left: 0, top: 0 }, { input: sibling, left: 84, top: 0 }]).png().toBuffer());
  const reference = 'agent_docs/comic_notes/reference_images/max.png';
  fs.mkdirSync(join(root, reference, '..'), { recursive: true });
  fs.writeFileSync(join(root, reference), await image('orange'));
  let color = 'red';
  const runnerState = { fail: false };
  const runner = reviewCodex(() => image(color), runnerState);
  const jobs = new EditorJobs(root, runner.codex);
  const get = (path: string) => routeEditorRequest(jobs, 'GET', path);
  const post = (action: string, values: URLSearchParams | Record<string, string>) => {
    const form = new URLSearchParams(values);
    form.set('panel', '1');
    return routeEditorRequest(jobs, 'POST', `${base}/overlays/${action}`, form.toString());
  };
  const draft = () => jobs.overlays.read(dir, 1)!;
  const submit = () => {
    const { request } = draft();
    const fields = new URLSearchParams({ revision: request.revision, prompt: request.prompt, options: JSON.stringify(request.options) });
    for (const input of request.inputs) { fields.append('path', input.path); fields.append('role', input.role); }
    return post('submit', fields);
  };
  const generate = async (nextColor = 'red', fields = box) => {
    color = nextColor;
    expect((await post('prepare', { ...fields, instructions: `Max answering the phone. ${reference}` })).status).toBe(303);
    expect((await submit()).status).toBe(303);
    await expect.poll(() => draft()?.preview?.id ?? draft()?.error).toMatch(/^[\da-f-]{36}$/);
  };
  return { root, dir, jobs, read, write, detail, sibling, runner, runnerState, draft, get, post, submit, generate };
}

it('opens from Panel Detail and can continue to Speech without starting or saving an overlay', async () => {
  const f = await fixture();
  const status = JSON.parse(f.read('status.json').toString());
  const before = { ...status, stage: 5, navigation: { stage: 5, epoch: 0 }, accepted: { ...status.accepted, '5': [0] }, completed: [3, 4] };
  f.write('status.json', JSON.stringify(before));
  expect((await f.get(`${base}?panel=1&stage=5`)).body).toContain('/overlays?panel=1');
  expect((await f.get(`${base}/overlays?panel=1`)).body).toContain('Continue to Speech');
  expect((await f.get(`${base}?panel=1&stage=6`)).body).toContain('Edit dialogue');
  expect((await f.get(`${base}/overlays?panel=2`)).status).toBe(409);
  expect(f.draft()).toBeUndefined();
  expect(f.runner.generated).toHaveLength(0);
  expect(readStatus(f.dir)).toEqual(before);
});

it('saves the Panel Detail checkbox, keeps the speaker in Speech, and sends only the expression sheet to the overlay runner', async () => {
  const f = await fixture();
  const detailUrl = `${base}?panel=1&stage=5`;
  const page = async () => String((await f.get(detailUrl)).body);
  const checkbox = /<input type="checkbox" name="overlayOnly" value="0"([^>]*)>/;
  const save = async (checked: boolean) => {
    const revision = (await page()).match(/name="revision" value="([^"]+)"/)![1];
    const fields = new URLSearchParams({ panel: '1', revision, ...(checked ? { overlayOnly: '0' } : {}) });
    expect(await routeEditorRequest(f.jobs, 'POST', `${base}/overlay-characters`, fields.toString()))
      .toMatchObject({ status: 303, location: detailUrl });
  };
  expect((await page()).match(checkbox)?.[1]).toBe('');
  await save(true);
  expect((await page()).match(checkbox)?.[1]).toBe(' checked');

  f.write('00_background.png', f.detail);
  const plan = prepareCharacterScene(f.root, comic, 1);
  expect(plan.prompt).not.toContain('Max');
  expect(plan.inputs.some(({ role }) => role.startsWith('identity reference'))).toBe(false);
  await expect(prepareOnepass(f.root, comic, 1, 0)).rejects.toThrow('Overlay Only');
  expect((await f.get(`${base}?panel=1&stage=6&positions=1`)).body).toContain('Max');

  const reference = join(f.root, 'agent_docs/comic_notes/reference_images/character/max/max-expressions-v1.png');
  fs.mkdirSync(join(reference, '..'), { recursive: true });
  fs.writeFileSync(reference, await image('orange'));
  fs.writeFileSync(join(reference, '../max-turnaround-v1.png'), await image('yellow'));
  expect((await f.post('prepare', { ...box, instructions: 'Max answering the phone' })).status).toBe(303);
  expect((await f.submit()).status).toBe(303);
  await expect.poll(() => f.runner.generated[0]?.inputs.map(({ path }) => path)).toEqual([reference]);
  await expect.poll(() => f.draft()?.state).toBe('candidate');

  await save(false);
  expect((await page()).match(checkbox)?.[1]).toBe('');
  expect(prepareCharacterScene(f.root, comic, 1).prompt).toContain('Max');
});

it('finds the expression sheet for a secondary character without attaching their turnaround', async () => {
  const f = await fixture();
  const panels = JSON.parse(f.read('panels.json').toString());
  panels.panels[0].characters[0] = { character: 'Large Marge', overlayOnly: true, action: '', mood: '', dialogue: 'Hi!' };
  f.write('panels.json', JSON.stringify(panels));
  const refs = join(f.root, 'agent_docs/comic_notes/reference_images/character/secondary/large_marge');
  fs.mkdirSync(refs, { recursive: true });
  fs.writeFileSync(join(refs, 'expressions.png'), await image('orange'));
  fs.writeFileSync(join(refs, 'turnaround.png'), await image('yellow'));
  expect((await f.post('prepare', { ...box, instructions: 'Answering the phone' })).status).toBe(303);
  expect(f.draft().request.inputs.map(({ path }) => path)).toEqual([join(refs, 'expressions.png')]);
});

it('reviews references, refreshes placement locally, stacks applies and rebuilds Speech over the saved art', async () => {
  const f = await fixture();
  await f.generate();
  expect(f.runner.generated[0].prompt).toContain('Max answering the phone');
  expect(f.runner.generated[0].prompt).toContain('40:40');
  expect(f.runner.generated[0].inputs.map(({ path }) => path)).toEqual([join(f.root, 'agent_docs/comic_notes/reference_images/max.png')]);
  const moved = { ...box, x: '15', style: 'faded' };
  expect((await f.post('apply', { ...moved, version: f.draft().version })).status).toBe(409);
  expect((await f.post('preview', { ...moved, version: f.draft().version })).status).toBe(303);
  expect(f.runner.generated).toHaveLength(1);
  const reviewed = f.read(overlayPreviewFile(f.draft().preview!.id));
  expect((await f.post('apply', { ...moved, version: f.draft().version })).status).toBe(303);
  expect(f.read(scene)).toEqual(reviewed);
  expect(validScene(f.dir, 0)).toBe(true);
  expect(f.draft()).toBeUndefined();
  expect(readStatus(f.dir).accepted).toMatchObject({ '5': [0, 1], '6': [1] });
  expect(fs.existsSync(join(f.dir, '00_speech.png'))).toBe(false);
  expect(f.read('01_background_character_speech.png')).toEqual(f.sibling);

  const second = { ...box, x: '35', y: '30' };
  await f.generate('yellow', second);
  expect((await f.post('apply', { ...second, version: f.draft().version })).status).toBe(303);
  const composite = f.read(scene);
  expect(await pixel(composite, 40, 40)).toEqual([255, 255, 0, 255]);
  expect(await pixel(composite, 26, 36)).toEqual(await pixel(reviewed, 26, 36));
  expect(await pixel(composite, 26, 36)).not.toEqual(await pixel(f.detail, 26, 36));
  const strip = f.read('full_detail.png');
  expect(await sharp(strip).extract({ left: 0, top: 0, width: 80, height: 80 }).raw().toBuffer()).toEqual(await pixels(composite));
  expect(await pixel(strip, 81, 40)).toEqual([255, 255, 255, 255]);
  expect(await pixel(strip, 90, 40)).toEqual(await pixel(f.sibling, 6, 40));

  const before = JSON.parse(f.read('panels.json').toString()).panels[0].bubbles[0];
  expect((await routeEditorRequest(f.jobs, 'POST', `${base}/speech`, 'panel=1')).status).toBe(303);
  await settle(f.jobs, comic);
  expect(await pixel(f.read('00_background_character_speech.png'), 52, 54)).toEqual([255, 255, 0, 255]);
  expect(await pixel(f.read('full_comic.png'), 52, 54)).toEqual([255, 255, 0, 255]);
  expect(JSON.parse(f.read('panels.json').toString()).panels[0].bubbles[0]).toMatchObject({ speaker: before.speaker, tail: before.tail });
});

it('rejects a stale preview and rolls back a partial save before retrying', async () => {
  const f = await fixture();
  await f.generate();
  const changed = await image('purple');
  f.write(scene, changed);
  f.write(sceneRecord(0), JSON.stringify({ mode: 'ui-full-scene', digest: fileDigest(join(f.dir, scene)) }));
  expect((await f.post('apply', { ...box, version: f.draft().version })).status).toBe(409);
  expect(f.read(scene)).toEqual(changed);
  expect((await f.post('preview', { ...box, version: f.draft().version })).status).toBe(303);
  const layout = JSON.parse(f.read('full_background.json').toString());
  layout.panels[0].x = 1;
  f.write('full_background.json', JSON.stringify(layout));
  expect((await f.post('apply', { ...box, version: f.draft().version })).status).toBe(409);
  expect((await f.post('preview', { ...box, version: f.draft().version })).status).toBe(303);
  const original = fs.renameSync;
  const strip = f.read('full_detail.png');
  const status = f.read('status.json');
  const speech = f.read('00_background_character_speech.png');
  const rename = vi.mocked(fs.renameSync).getMockImplementation() ?? original;
  vi.mocked(fs.renameSync).mockImplementation((source, destination) => {
    if (String(source).endsWith('.next') && destination === join(f.dir, 'full_detail.png')) throw new Error('Simulated strip save failure');
    rename(source, destination);
  });
  try { expect((await f.post('apply', { ...box, version: f.draft().version })).status).toBe(409); }
  finally { vi.mocked(fs.renameSync).mockRestore(); }
  expect(f.read(scene)).toEqual(changed);
  expect(validScene(f.dir, 0)).toBe(true);
  expect(f.read('full_detail.png')).toEqual(strip);
  expect(f.read('status.json')).toEqual(status);
  expect(f.read('00_background_character_speech.png')).toEqual(speech);
  expect((await f.post('apply', { ...box, version: f.draft().version })).status).toBe(303);
});

it('leaves saved art and Speech alone after failed generation or discard', async () => {
  const f = await fixture();
  const status = f.read('status.json');
  f.runnerState.fail = true;
  expect((await f.post('prepare', { ...box, instructions: 'Portrait' })).status).toBe(303);
  expect((await f.submit()).status).toBe(303);
  await expect.poll(() => f.draft().state).toBe('failed');
  expect(f.read(scene)).toEqual(f.detail);
  f.runnerState.fail = false;
  expect((await f.submit()).status).toBe(303);
  await expect.poll(() => f.draft()?.preview?.id ?? f.draft()?.error).toMatch(/^[\da-f-]{36}$/);
  expect((await f.post('discard', { version: f.draft().version })).status).toBe(303);
  expect(f.read(scene)).toEqual(f.detail);
  expect(f.read('status.json')).toEqual(status);
  expect(f.read('00_background_character_speech.png')).toEqual(f.detail);
});

it('draws an inset border and feathers a faded overlay within its rectangle', async () => {
  const base = await image('blue');
  const art = await image('red');
  const rect = { left: 10, top: 10, width: 60, height: 60 };
  const bordered = await compositeOverlay(base, art, rect, 'bordered');
  const faded = await compositeOverlay(base, art, rect, 'faded');
  expect(await pixel(bordered, 9, 40)).toEqual([0, 0, 255, 255]);
  expect(await pixel(bordered, 10, 40)).toEqual([37, 35, 42, 255]);
  expect(await pixel(faded, 40, 40)).toEqual([255, 0, 0, 255]);
  const transition = await pixel(faded, 40, 15);
  expect(transition[0]).toBeGreaterThan(0);
  expect(transition[2]).toBeGreaterThan(0);
  expect(await pixel(faded, 40, 9)).toEqual([0, 0, 255, 255]);
});
