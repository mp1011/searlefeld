import { settle } from './editorAccept';
import { afterEach, expect, it } from 'vitest';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import sharp from 'sharp';
import { panelsTemplate } from '../panels';
import { EditorJobs } from '../editor/jobs';
import { routeActions } from '../editor/actions';
import { revision } from '../editor/panelEditor';
import { sceneRecord } from '../uiCharacter';
import { fileDigest } from '../fsutil';
import { readStatus } from '../status';
import { loadFont, metrics, wrapText } from '../stages/bubbles';

const roots: string[] = [];
afterEach(() => roots.splice(0).forEach(r => rmSync(r, { recursive: true, force: true })));

type Box = Record<string, number>;

async function fixture(style: 'inked' | 'sketch' = 'inked') {
  const root = mkdtempSync(join(tmpdir(), 'editor-positions-')); roots.push(root);
  const dir = join(root, 'comic_src/000_test'); mkdirSync(dir, { recursive: true });
  const panels = panelsTemplate('scene.md');
  const panel = { ...panels.panels[0], style, width: 50, height: 100, row: 0, column: 0, characters: [
    { character: 'Second', action: '', mood: '', dialogue: 'First line' },
    { character: 'First', action: '', mood: '', dialogue: 'Second line' },
  ] };
  panels.panels = [panel, { ...panel, column: 1 }];
  writeFileSync(join(dir, 'panels.json'), JSON.stringify(panels));
  writeFileSync(join(dir, 'status.json'), JSON.stringify({ stage: 6, completed: [3, 4, 5], accepted: { '3': [0, 1], '4': [0, 1], '5': [0, 1], '6': [0, 1] } }));
  const bg = await sharp({ create: { width: 800, height: 800, channels: 3, background: 'red' } }).png().toBuffer();
  for (const i of ['00', '01']) {
    writeFileSync(join(dir, `${i}_background_and_character.png`), bg);
    writeFileSync(join(dir, sceneRecord(Number(i))), JSON.stringify({ mode: 'ui-full-scene', digest: fileDigest(join(dir, `${i}_background_and_character.png`)) }));
  }
  const jobs = new EditorJobs(root, { runInteractive: async () => { throw new Error('interactive'); }, runNonInteractive: async () => { throw new Error('no codex'); } });
  const token = () => new URLSearchParams({ panel: '1', stage: '6', revision: revision(readFileSync(join(dir, 'panels.json'), 'utf8')) });
  const generate = async () => {
    routeActions(jobs, 'POST', '/comics/000_test/speech', token().toString());
    await settle(jobs, '000_test');
  };
  const saved = () => JSON.parse(readFileSync(join(dir, 'panels.json'), 'utf8')).panels[0].bubbles as { speaker: string; box: Box; tail: Box }[];
  const page = () => String(routeActions(jobs, 'GET', '/comics/000_test?panel=1&stage=6').body);
  /** A form that places each bubble at the given box. */
  const edit = (boxes: Box[], speakers = saved().map(b => b.speaker), tails?: { x: number; y: number }[]) => {
    const form = token(); form.set('bubbleCount', String(boxes.length));
    boxes.forEach((b, i) => {
      form.set(`bubble.${i}.speaker`, speakers[i]);
      for (const k of ['x', 'y', 'width', 'height']) form.set(`bubble.${i}.${k}`, String(b[k]));
      form.set(`bubble.${i}.tailX`, String(tails ? tails[i].x : b.x + 10)); form.set(`bubble.${i}.tailY`, String(tails ? tails[i].y : b.y + b.height + 20));
    });
    return form.toString();
  };
  const alphaAt = async (file: string, x: number, y: number) => {
    const { data, info } = await sharp(readFileSync(join(dir, file))).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
    return data[(y * info.width + x) * info.channels + 3];
  };
  return { root, dir, jobs, generate, saved, page, edit, alphaAt };
}

it('offers Edit Speech Positions only for an inked panel with an image and saved bubbles', async () => {
  const f = await fixture();
  expect(f.page()).not.toContain('Edit Speech Positions');
  await f.generate();
  expect(f.page()).toContain('Edit Speech Positions');
  const editor = String(routeActions(f.jobs, 'GET', '/comics/000_test?panel=1&stage=6&positions=1').body);
  expect(editor).toContain('Confirm Adjustments');
  expect(editor).toContain('name="bubble.1.width"');
  rmSync(join(f.dir, '00_background_and_character.png'));
  expect(f.page()).not.toContain('Edit Speech Positions');
  const sketch = await fixture('sketch');
  expect(sketch.page()).not.toContain('Edit Speech Positions');
});

it('saves moved and resized boxes, re-renders, and clears only this panel approval', async () => {
  const f = await fixture();
  await f.generate();
  const [first] = f.saved();
  const oldCenter = { x: first.box.x + Math.floor(first.box.width / 2), y: first.box.y + Math.floor(first.box.height / 2) };
  expect(await f.alphaAt('00_speech.png', oldCenter.x, oldCenter.y)).toBe(255);
  const moved = [{ x: 100, y: 500, width: 300, height: 120 }, { x: 420, y: 300, width: 300, height: 130 }];
  const res = routeActions(f.jobs, 'POST', '/comics/000_test/speech-positions', f.edit(moved));
  expect(res.status).toBe(303);
  await settle(f.jobs, '000_test');
  expect(f.saved().map(b => b.box)).toEqual(moved);
  expect(await f.alphaAt('00_speech.png', 120, 560)).toBe(255);
  expect(await f.alphaAt('00_speech.png', oldCenter.x, oldCenter.y)).toBe(0);
  expect(readStatus(f.dir).accepted?.['6']).toEqual([1]);
});

it.each([
  ['past the panel edge', (b: Box[]) => { b[0].x = 700; }, 'past the panel edge'],
  ['zero size', (b: Box[]) => { b[0].width = 0; }, 'no size'],
  ['too small', (b: Box[]) => { b[0].height = 5; }, 'too small'],
])('rejects a box %s and changes nothing', async (_name, change, message) => {
  const f = await fixture();
  await f.generate();
  const before = readFileSync(join(f.dir, 'panels.json'), 'utf8');
  const layer = readFileSync(join(f.dir, '00_speech.png'));
  const boxes = f.saved().map(b => ({ ...b.box }));
  change(boxes);
  const res = routeActions(f.jobs, 'POST', '/comics/000_test/speech-positions', f.edit(boxes));
  expect(res.status).toBe(422);
  expect(String(res.body)).toContain(message);
  expect(readFileSync(join(f.dir, 'panels.json'), 'utf8')).toBe(before);
  expect(readFileSync(join(f.dir, '00_speech.png'))).toEqual(layer);
  expect(readStatus(f.dir).accepted?.['6']).toEqual([0, 1]);
});

it('rejects a speaker or bubble count that does not match the saved bubbles', async () => {
  const f = await fixture();
  await f.generate();
  const before = readFileSync(join(f.dir, 'panels.json'), 'utf8');
  const boxes = f.saved().map(b => ({ ...b.box }));
  const wrongSpeaker = routeActions(f.jobs, 'POST', '/comics/000_test/speech-positions', f.edit(boxes, ['Nobody', 'First']));
  expect(wrongSpeaker.status).toBe(422);
  expect(String(wrongSpeaker.body)).toContain('Nobody');
  const wrongCount = routeActions(f.jobs, 'POST', '/comics/000_test/speech-positions', f.edit(boxes.slice(0, 1)));
  expect(wrongCount.status).toBe(422);
  expect(String(wrongCount.body)).toContain('Expected 2 bubbles');
  expect(readFileSync(join(f.dir, 'panels.json'), 'utf8')).toBe(before);
});

it('serves a live preview from the shared drawing code', async () => {
  const f = await fixture();
  await f.generate();
  const data = f.saved().map(b => ({ box: { ...b.box, x: 300 }, tail: b.tail }));
  const res = routeActions(f.jobs, 'GET', `/comics/000_test/speech-preview?panel=1&boxes=${encodeURIComponent(JSON.stringify(data))}`);
  expect(res.type).toBe('image/svg+xml');
  expect(String(res.body)).toContain('<svg');
  expect(String(res.body)).toContain('x="300"');
  expect(String(routeActions(f.jobs, 'GET', '/assets/speech-positions.js').body)).toContain('pointerdown');
});

it('re-wraps text onto more lines when the box gets narrower', () => {
  const font = loadFont();
  const { fontSize, pad } = metrics({ width: 800, height: 800 });
  const text = 'This is a fairly long line of dialogue';
  expect(wrapText(font, text, fontSize, 200 - 2 * pad).length).toBeGreaterThan(wrapText(font, text, fontSize, 600 - 2 * pad).length);
});

it('saves a moved tail tip; a tip inside the body is pushed out and one outside the panel is clamped', async () => {
  const f = await fixture();
  await f.generate();
  const boxes = f.saved().map(b => ({ ...b.box }));
  const tails = [{ x: boxes[0].x + boxes[0].width + 100, y: boxes[0].y + Math.floor(boxes[0].height / 2) }, { x: boxes[1].x + 20, y: boxes[1].y + 10 }];
  expect(routeActions(f.jobs, 'POST', '/comics/000_test/speech-positions', f.edit(boxes, undefined, tails)).status).toBe(303);
  await settle(f.jobs, '000_test');
  const [a, b] = f.saved();
  expect(a.tail).toEqual(tails[0]);
  const outside = b.tail.x <= b.box.x || b.tail.x >= b.box.x + b.box.width || b.tail.y <= b.box.y || b.tail.y >= b.box.y + b.box.height;
  expect(outside).toBe(true);
  expect(await f.alphaAt('00_speech.png', boxes[0].x + boxes[0].width + 5, boxes[0].y + Math.floor(boxes[0].height / 2))).toBe(255);
  routeActions(f.jobs, 'POST', '/comics/000_test/speech-positions', f.edit(boxes, undefined, [{ x: 5000, y: -40 }, tails[1]]));
  await settle(f.jobs, '000_test');
  expect(f.saved()[0].tail).toEqual({ x: 799, y: 0 });
});

it('offers a tail handle and tail fields, and the script keeps the tip fixed when a bubble moves', async () => {
  const f = await fixture();
  await f.generate();
  const editor = String(routeActions(f.jobs, 'GET', '/comics/000_test?panel=1&stage=6&positions=1').body);
  expect(editor).toContain('data-sp-tail="1"');
  expect(editor).toContain('name="bubble.0.tailX"');
  const script = String(routeActions(f.jobs, 'GET', '/assets/speech-positions.js').body);
  expect(script).not.toContain('tailX: b.tailX +');
});

it('offers a mouth handle and mouth fields, and saves an edited mouth', async () => {
  const f = await fixture();
  await f.generate();
  const editor = String(routeActions(f.jobs, 'GET', '/comics/000_test?panel=1&stage=6&positions=1').body);
  expect(editor).toContain('data-sp-mouth="1"');
  expect(editor).toContain('name="bubble.0.mouthX"');
  expect(String(routeActions(f.jobs, 'GET', '/assets/speech-positions.js').body)).toContain('data-sp-mouth');
  const boxes = f.saved().map(b => ({ ...b.box }));
  const form = new URLSearchParams(f.edit(boxes));
  form.set('bubble.0.mouthX', '300'); form.set('bubble.0.mouthY', '5000');
  form.set('bubble.1.mouthX', '10'); form.set('bubble.1.mouthY', '20');
  expect(routeActions(f.jobs, 'POST', '/comics/000_test/speech-positions', form.toString()).status).toBe(303);
  await settle(f.jobs, '000_test');
  const [a, b] = f.saved() as any[];
  expect(a.mouth).toEqual({ x: 300, y: 799 });
  expect(b.mouth).toEqual({ x: 10, y: 20 });
});

it('the live preview angles the tail toward the mouth without moving where it starts', async () => {
  const f = await fixture();
  await f.generate();
  const preview = (mouth: { x: number; y: number }) => {
    const data = f.saved().map(b => ({ box: { ...b.box }, tail: { x: b.box.x + 50, y: b.box.y + b.box.height + 30 }, mouth }));
    return String(routeActions(f.jobs, 'GET', `/comics/000_test/speech-preview?panel=1&boxes=${encodeURIComponent(JSON.stringify(data))}`).body);
  };
  const tails = (svg: string) => [...svg.matchAll(/<polygon points="([^"]+)"/g)].map(m => m[1].split(' ').map(p => p.split(',').map(Number)));
  const left = tails(preview({ x: 0, y: 700 }))[0], right = tails(preview({ x: 799, y: 700 }))[0];
  expect(left[0]).toEqual(right[0]);
  expect(left[1]).toEqual(right[1]);
  expect(left[2][0]).toBeLessThan(right[2][0]);
});

it('saves a tail start snapped onto the bubble edge when there is a mouth', async () => {
  const f = await fixture();
  await f.generate();
  const boxes = f.saved().map(b => ({ ...b.box }));
  const form = new URLSearchParams(f.edit(boxes, undefined, boxes.map(b => ({ x: b.x + 20, y: b.y + b.height + 40 }))));
  form.set('bubble.0.mouthX', '300'); form.set('bubble.0.mouthY', '700');
  form.set('bubble.1.mouthX', '300'); form.set('bubble.1.mouthY', '700');
  routeActions(f.jobs, 'POST', '/comics/000_test/speech-positions', form.toString());
  await settle(f.jobs, '000_test');
  const [a] = f.saved();
  expect(a.tail).toEqual({ x: boxes[0].x + 20, y: boxes[0].y + boxes[0].height });
});
