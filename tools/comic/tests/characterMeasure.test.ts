import { afterEach, expect, it } from 'vitest';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import sharp from 'sharp';
import { panelsTemplate } from '../panels';
import { EditorJobs } from '../editor/jobs';
import { routeCropAction } from '../editor/actions';
import { routeEditor } from '../editor/app';
import { silhouetteBox, type FloorScale } from '../floorScale';
import { measureJsonName, readMeasure, writeMeasure, type MeasureRecord } from '../measureStore';

const roots: string[] = [];
afterEach(() => roots.splice(0).forEach(r => rmSync(r, { recursive: true, force: true })));
const REF = 'agent_docs/comic_notes/reference_images';
const trapezoid: FloorScale['quad'] = [{ x: 500, y: 600 }, { x: 700, y: 600 }, { x: 900, y: 1000 }, { x: 300, y: 1000 }];
// Side edges meet at (600,400), so the horizon is y=400.
const scale = (over: Partial<FloorScale> = {}): FloorScale => ({ source: 'room.png', quad: trapezoid, widthCm: 200, depthCm: 200, origin: 'human', updated: 'x', ...over, verticalRef: over.verticalRef ?? { base: { x: 600, y: 600 }, top: { x: 600, y: 500 }, heightCm: 200, label: 'door' } });

async function fixture(opts: { scale?: boolean | FloorScale } = {}) {
  const root = mkdtempSync(join(tmpdir(), 'measure-')); roots.push(root);
  const dir = join(root, 'comic_src/000_test'); mkdirSync(dir, { recursive: true });
  const panels = panelsTemplate('scene.md');
  const c = (character: string) => ({ character, action: 'a', mood: 'm', dialogue: '' });
  panels.panels = [{ ...panels.panels[0], width: 50, height: 50, row: 0, column: 0, characters: [c('Max'), c('Roko'), c('Chinese Room')], background: { mode: 'reference', description: 'room', reference: '' } }];
  writeFileSync(join(dir, 'panels.json'), JSON.stringify(panels));
  writeFileSync(join(dir, 'status.json'), JSON.stringify({ stage: 5, completed: [1, 2, 3, 4], accepted: { '3': [0], '4': [0] } }));
  await sharp({ create: { width: 8, height: 8, channels: 3, background: 'red' } }).png().toFile(join(dir, '00_background.png'));
  writeFileSync(join(dir, '00_background.json'), JSON.stringify({ source: 'room.png', region: { x: 0, y: 0, width: 1200, height: 1200 }, blur: {} }));
  mkdirSync(join(root, REF, 'location'), { recursive: true });
  await sharp({ create: { width: 1200, height: 1200, channels: 3, background: 'grey' } }).png().toFile(join(root, REF, 'location/room.png'));
  if (opts.scale !== false) writeFileSync(join(root, REF, 'location/room.scale.json'), JSON.stringify(opts.scale && opts.scale !== true ? opts.scale : scale()));
  mkdirSync(join(root, REF, 'character'), { recursive: true });
  writeFileSync(join(root, REF, 'character/character_sizes.json'), JSON.stringify({ characters: { Max: { standingCm: 180, sittingCm: 130 }, Roko: { standingCm: 190, sittingCm: 140 } } }));
  for (const slug of ['max', 'roko']) {
    mkdirSync(join(root, REF, 'character', slug), { recursive: true });
    for (const pose of ['standing', 'sitting']) await sharp({ create: { width: 10, height: 20, channels: 4, background: { r: 0, g: 0, b: 255, alpha: 1 } } }).png().toFile(join(root, REF, `character/${slug}/${slug}-measure-${pose}.png`));
  }
  const jobs = new EditorJobs(root, { runNonInteractive: async () => { throw new Error('no agent'); }, runInteractive: async () => { throw new Error('no agent'); } });
  return { root, dir, jobs };
}
const post = (jobs: EditorJobs, fields: Record<string, string>) => routeCropAction(jobs, 'POST', '/comics/000_test/measure', new URLSearchParams({ panel: '1', ...fields }).toString());
const commit = (jobs: EditorJobs, over: Record<string, string> = {}) => post(jobs, { pose0: 'standing', x0: '400', y0: '900', pose1: 'standing', x1: '800', y1: '900', ...over });
const sample = (names: string[]): MeasureRecord => ({ updated: '2026-01-01T00:00:00Z', characters: names.map(name => ({ name, pose: 'standing', anchor: { x: 1, y: 2 }, box: { x: 0, y: 0, w: 3, h: 4 }, heightPx: 4 })) });

it('store: a record reads back identically; a different character list or corrupt file reads as not measured', async () => {
  const { dir } = await fixture();
  writeMeasure(dir, 0, sample(['Max', 'Roko']));
  expect(readMeasure(dir, 0, ['Max', 'Roko'])).toEqual(sample(['Max', 'Roko']));
  expect(readMeasure(dir, 0, ['Max'])).toBeUndefined();
  expect(readMeasure(dir, 0, ['Max', 'Ailan'])).toBeUndefined();
  writeFileSync(join(dir, measureJsonName(0)), '{ nope');
  expect(readMeasure(dir, 0, ['Max', 'Roko'])).toBeUndefined();
  expect(readMeasure(dir, 1, ['Max'])).toBeUndefined();
});

it('commit: boxes match silhouetteBox and sitting is smaller than standing', async () => {
  const { dir, jobs } = await fixture();
  expect((await commit(jobs, { pose1: 'sitting', x1: '400', y1: '900' }))?.status).toBe(303);
  const saved = readMeasure(dir, 0, ['Max', 'Roko'])!;
  const expected = silhouetteBox(scale(), { x: 400, y: 900 }, 180, 0.5);
  expect(saved.characters[0]).toMatchObject({ name: 'Max', pose: 'standing', anchor: { x: 400, y: 900 } });
  expect(saved.characters[0].heightPx).toBeCloseTo(expected.height, 6);
  expect(saved.characters[0].box).toMatchObject({ x: expect.closeTo(expected.x, 6), w: expect.closeTo(expected.width, 6), h: expect.closeTo(expected.height, 6) });
  expect(saved.characters[1].pose).toBe('sitting');
  const roko = silhouetteBox(scale(), { x: 400, y: 900 }, 140, 0.5);
  expect(saved.characters[1].heightPx).toBeCloseTo(roko.height, 6);
  const standing = silhouetteBox(scale(), { x: 400, y: 900 }, 190, 0.5);
  expect(saved.characters[1].heightPx).toBeLessThan(standing.height);
});

it('commit: an anchor above the horizon is a 400 naming the character and writes nothing', async () => {
  const { dir, jobs } = await fixture();
  const res = await commit(jobs, { y1: '300' });
  expect(res?.status).toBe(400);
  expect(String(res?.body)).toContain('Roko');
  expect(existsSync(join(dir, measureJsonName(0)))).toBe(false);
});

it('view: without a scale sidecar links to the source measurement page and disables commit', async () => {
  const { jobs } = await fixture({ scale: false });
  const res = await routeCropAction(jobs, 'GET', '/comics/000_test/measure?panel=1');
  expect(String(res?.body)).toContain('href="/background-measurement?source=room.png"');
  expect(String(res?.body)).toMatch(/<button disabled>Commit positions/);
  expect((await post(jobs, { pose0: 'standing', x0: '1', y0: '1' }))?.status).toBe(409);
});

it('view: an uncalibrated scale warns but allows commit; skipped characters are listed', async () => {
  const s = scale(); delete s.verticalRef;
  const { jobs, dir } = await fixture({ scale: s });
  const html = String((await routeCropAction(jobs, 'GET', '/comics/000_test/measure?panel=1'))?.body);
  expect(html).toContain('data-estimated');
  expect(html).not.toMatch(/<button disabled>Commit/);
  expect(html).toContain('Chinese Room');
  expect(html).toContain('data-ms-pose="1"');
  expect((await commit(jobs))?.status).toBe(303);
  expect(existsSync(join(dir, measureJsonName(0)))).toBe(true);
});

it('stage 5 page shows Measure state; re-saving the stage 4 crop deletes the measurement', async () => {
  const { root, dir, jobs } = await fixture();
  const stage5 = () => String(routeEditor(root, '/comics/000_test?panel=1&stage=5').body);
  expect(stage5()).toContain('Not measured');
  await commit(jobs);
  expect(stage5()).toMatch(/Measured 20/);
  // Un-approved background: the crop keeps the editor on stage 5 so the page can be checked.
  writeFileSync(join(dir, 'status.json'), JSON.stringify({ stage: 5, completed: [1, 2, 3, 4], accepted: { '3': [0] } }));
  const crop = await routeCropAction(jobs, 'POST', '/comics/000_test/crop', new URLSearchParams({ panel: '1', source: 'room.png', x: '0', y: '0', width: '1200', height: '1200' }).toString());
  expect(crop?.status).toBe(303);
  expect(existsSync(join(dir, measureJsonName(0)))).toBe(false);
  expect(stage5()).toContain('Not measured');
  expect(readFileSync(join(dir, '00_background.json'), 'utf8')).toContain('room.png');
});
