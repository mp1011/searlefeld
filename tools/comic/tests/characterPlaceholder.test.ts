import { afterEach, expect, it } from 'vitest';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import sharp from 'sharp';
import { panelsTemplate } from '../panels';
import { EditorJobs } from '../editor/jobs';
import { routeEditor } from '../editor/app';
import { routeActions, routeCropAction } from '../editor/actions';
import { LOCATION_DIR } from '../editor/layerSplitterView';
import { layerPaths, type LayerRecord } from '../editor/layerExtract';
import { dragRect, placeholderPreview } from '../editor/characterPlaceholder';
import { placeholderLayerName, positionalImageName } from '../editor/characterPositional';
import { panelPixelSize } from '../stages/background';
import { readCharacterRecord } from '../editor/characterStore';

const roots: string[] = [];
afterEach(() => roots.splice(0).forEach(r => rmSync(r, { recursive: true, force: true })));

const bounds = { width: 100, height: 80 };
const rect = { x: 10, y: 20, w: 30, h: 40 };

it('dragging by (dx,dy) moves the rect and keeps it inside the panel', () => {
  expect(dragRect(rect, 'move', 5, -7, bounds)).toEqual({ x: 15, y: 13, w: 30, h: 40 });
  expect(dragRect(rect, 'move', -500, 500, bounds)).toEqual({ x: 0, y: 40, w: 30, h: 40 });
  expect(dragRect(rect, 'move', 500, -500, bounds)).toEqual({ x: 70, y: 0, w: 30, h: 40 });
});

it('a corner handle changes width and height independently; edges change one axis', () => {
  expect(dragRect(rect, 'se', 10, -5, bounds)).toEqual({ x: 10, y: 20, w: 40, h: 35 });
  expect(dragRect(rect, 'nw', -5, 8, bounds)).toEqual({ x: 5, y: 28, w: 35, h: 32 });
  expect(dragRect(rect, 'e', 4, 99, bounds)).toEqual({ x: 10, y: 20, w: 34, h: 40 });
  expect(dragRect(rect, 'n', 99, -4, bounds)).toEqual({ x: 10, y: 16, w: 30, h: 44 });
});

it('resizing clamps to the panel and never collapses below 1x1', () => {
  expect(dragRect(rect, 'se', 999, 999, bounds)).toEqual({ x: 10, y: 20, w: 90, h: 60 });
  expect(dragRect(rect, 'nw', -999, -999, bounds)).toEqual({ x: 0, y: 0, w: 40, h: 60 });
  expect(dragRect(rect, 'e', -999, 0, bounds)).toEqual({ x: 10, y: 20, w: 1, h: 40 });
  expect(dragRect(rect, 's', 0, -999, bounds)).toEqual({ x: 10, y: 20, w: 30, h: 1 });
});

const px = (data: Buffer, w: number, x: number, y: number) => [...data.subarray((y * w + x) * 4, (y * w + x) * 4 + 4)];
const solid = (w: number, h: number, rgba: [number, number, number, number]) =>
  sharp({ create: { width: w, height: h, channels: 4, background: { r: rgba[0], g: rgba[1], b: rgba[2], alpha: rgba[3] / 255 } } }).png().toBuffer();

async function fixture(stage = 'positional', layerOrder = 1) {
  const root = mkdtempSync(join(tmpdir(), 'char-placeholder-')); roots.push(root);
  const source = 'apartment/a.png';
  mkdirSync(join(root, LOCATION_DIR, 'apartment'), { recursive: true });
  await sharp(await solid(40, 40, [0, 0, 255, 255])).toFile(join(root, LOCATION_DIR, source));
  // A fully opaque green layer of order 2 and a red one of order 1 (the character's own order).
  for (const [name, order, color] of [['Couch', 2, [0, 255, 0, 255]], ['Lamp', 1, [255, 0, 0, 255]]] as const) {
    const { dir, png, json } = layerPaths(root, source, name);
    mkdirSync(dir, { recursive: true });
    const record: LayerRecord = { source, name, order, region: { x: 0, y: 0, width: 40, height: 40 }, prompt: '', created: '2026-01-01T00:00:00.000Z' };
    writeFileSync(png, await solid(40, 40, [...color])); writeFileSync(json, JSON.stringify(record));
  }
  const dir = join(root, 'comic_src/000_test'); mkdirSync(dir, { recursive: true });
  const panels = panelsTemplate('scene.md');
  panels.panels = [{ ...panels.panels[0], width: 100, height: 100, row: 0, column: 0, characters: [{ character: 'Ailan', action: 'a', mood: 'm', dialogue: '' }] }];
  writeFileSync(join(dir, 'panels.json'), JSON.stringify(panels));
  writeFileSync(join(dir, 'status.json'), JSON.stringify({ stage: 5, completed: [3, 4], accepted: { '3': [0], '4': [0] } }));
  const size = panelPixelSize(panels.panels[0]);
  writeFileSync(join(dir, '00_background.png'), await solid(size.width, size.height, [200, 200, 200, 255]));
  writeFileSync(join(dir, '00_background.json'), JSON.stringify({ source, region: { x: 0, y: 0, width: 40, height: 40 }, blur: {} }));
  const start = { x: 10, y: 10, w: 20, h: 20 };
  const layer = await sharp({ create: { width: size.width, height: size.height, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } } })
    .composite([{ input: await solid(start.w, start.h, [255, 0, 255, 255]), left: start.x, top: start.y }]).png().toBuffer();
  writeFileSync(join(dir, placeholderLayerName(0, 0)), layer);
  writeFileSync(join(dir, '00_character.json'), JSON.stringify({ characters: [{ layerOrder, drawRegion: { x: 1, y: 1, w: 10, h: 10 }, prompt: '', stage, placeholderRect: start }] }));
  const jobs = new EditorJobs(root, { runNonInteractive: async () => { throw new Error('no agent'); }, runInteractive: async () => { throw new Error('no agent'); } });
  return { root, dir, jobs, size };
}
const body = (o: Record<string, string> = {}) => new URLSearchParams({ panel: '1', character: '0', x: '30', y: '40', width: '50', height: '25', ...o }).toString();

it('Commit Position redraws the positional image at the new position', async () => {
  const f = await fixture('positional', 2);
  expect((await routeCropAction(f.jobs, 'POST', '/comics/000_test/character-placeholder', body({ x: '40', y: '40', width: '10', height: '10' })))?.status).toBe(303);
  const { data, info } = await sharp(join(f.dir, positionalImageName(0, 0))).raw().toBuffer({ resolveWithObject: true });
  expect(px(data, info.width, 45, 45)).toEqual([255, 0, 255, 255]);
  expect(px(data, info.width, 15, 15)).toEqual([200, 200, 200, 255]);
});

it('a layer above the character order hides the overlapping placeholder pixels; one at or below does not', async () => {
  // Order 1 character: the order-2 green couch (full panel) covers the placeholder.
  const above = await fixture('positional', 1);
  const a = await sharp(await placeholderPreview(above.root, '000_test', 1, 0)).raw().toBuffer({ resolveWithObject: true });
  expect(px(a.data, a.info.width, 15, 15)).toEqual([0, 255, 0, 255]);
  // Order 2 character: no layer is above it (equal order does not hide), so the placeholder shows.
  const atOrBelow = await fixture('positional', 2);
  const b = await sharp(await placeholderPreview(atOrBelow.root, '000_test', 1, 0)).raw().toBuffer({ resolveWithObject: true });
  expect(px(b.data, b.info.width, 15, 15)).toEqual([255, 0, 255, 255]);
  expect(px(b.data, b.info.width, 2, 2)).toEqual([200, 200, 200, 255]);
});

it('previews an unsaved rect without writing anything', async () => {
  const f = await fixture('positional', 2);
  const before = readFileSync(join(f.dir, placeholderLayerName(0, 0)));
  const res = await routeCropAction(f.jobs, 'GET', '/comics/000_test/character-preview?panel=1&character=0&x=40&y=40&w=10&h=10');
  expect(res?.status).toBe(200);
  const { data, info } = await sharp(res!.body as Buffer).raw().toBuffer({ resolveWithObject: true });
  expect(px(data, info.width, 45, 45)).toEqual([255, 0, 255, 255]);
  expect(px(data, info.width, 15, 15)).toEqual([200, 200, 200, 255]);
  expect(readFileSync(join(f.dir, placeholderLayerName(0, 0))).equals(before)).toBe(true);
  expect((await routeCropAction(f.jobs, 'GET', '/comics/000_test/character-preview?panel=1&character=0&x=99999&y=0&w=50&h=10'))?.status).toBe(400);
});

it('POST a valid rect persists it, restretches the layer and the page shows it; invalid returns 400 and changes nothing', async () => {
  const f = await fixture();
  const res = await routeCropAction(f.jobs, 'POST', '/comics/000_test/character-placeholder', body());
  expect(res?.status).toBe(303);
  expect(readCharacterRecord(f.dir, 0, 1).characters[0].placeholderRect).toEqual({ x: 30, y: 40, w: 50, h: 25 });
  const { data, info } = await sharp(join(f.dir, placeholderLayerName(0, 0))).raw().toBuffer({ resolveWithObject: true });
  expect(px(data, info.width, 50, 50)).toEqual([255, 0, 255, 255]);
  expect(px(data, info.width, 15, 15)).toEqual([0, 0, 0, 0]);
  const page = String(routeActions(f.jobs, 'GET', '/comics/000_test?panel=1&stage=5&character=ailan&phase=2&adjust=1').body);
  expect(page).toContain('value="50"'); expect(page).toContain('Commit Position'); expect(page).toContain('data-placeholder-rect');
  const main = String(routeActions(f.jobs, 'GET', '/comics/000_test?panel=1&stage=5&character=ailan').body);
  expect(main).toContain('Reposition Character'); expect(main).not.toContain('data-placeholder-rect'); expect(main).not.toContain('Save placeholder');

  const before = readFileSync(join(f.dir, '00_character.json'));
  for (const bad of [{ x: '99999', width: '50' }, { width: '0' }, { y: '-1' }, { height: 'abc' }]) {
    expect((await routeCropAction(f.jobs, 'POST', '/comics/000_test/character-placeholder', body(bad)))?.status).toBe(400);
  }
  expect(readFileSync(join(f.dir, '00_character.json')).equals(before)).toBe(true);
});

it('confirm moves the stage to full, and the user can go back to Positional or Pre-Render', async () => {
  const f = await fixture();
  const post = (path: string) => routeActions(f.jobs, 'POST', `/comics/000_test/${path}`, 'panel=1&character=0');
  expect(post('character-positional-back').status).toBe(409);
  expect(post('character-positional-confirm').status).toBe(303);
  expect(readCharacterRecord(f.dir, 0, 1).characters[0].stage).toBe('full');
  expect(post('character-positional-confirm').status).toBe(303); // already confirmed: no-op
  expect(readCharacterRecord(f.dir, 0, 1).characters[0].stage).toBe('full');
  expect(String(routeActions(f.jobs, 'GET', '/comics/000_test?panel=1&stage=5&character=ailan').body)).not.toContain('Return to');
  expect(post('character-positional-back').status).toBe(303);
  expect(readCharacterRecord(f.dir, 0, 1).characters[0].stage).toBe('positional');
  post('character-positional-confirm'); post('character-back');
  expect(readCharacterRecord(f.dir, 0, 1).characters[0].stage).toBe('pre-render');
});

it('committing a position from the Full Render phase returns the character to Positional and drops its full render; Pre-Render is refused', async () => {
  const f = await fixture('full');
  writeFileSync(join(f.dir, '00_character_0_full.png'), 'stale');
  expect((await routeCropAction(f.jobs, 'POST', '/comics/000_test/character-placeholder', body()))?.status).toBe(303);
  expect(readCharacterRecord(f.dir, 0, 1).characters[0].stage).toBe('positional');
  expect(existsSync(join(f.dir, '00_character_0_full.png'))).toBe(false);
  const g = await fixture('pre-render');
  expect((await routeCropAction(g.jobs, 'POST', '/comics/000_test/character-placeholder', body()))?.status).toBe(409);
});

it('serves the client script as an external file', () => {
  const res = routeEditor(tmpdir(), '/assets/character-placeholder.js');
  expect(res.status).toBe(200); expect(String(res.body)).toContain('function dragRect');
});
