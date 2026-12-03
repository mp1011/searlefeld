import { afterEach, expect, it } from 'vitest';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import sharp from 'sharp';
import { panelsTemplate } from '../panels';
import { EditorJobs } from '../editor/jobs';
import { routeActions, routeCropAction } from '../editor/actions';
import { revision } from '../editor/panelEditor';
import { returnToStage } from '../navigation';
import { silhouetteBox, type FloorScale } from '../floorScale';

const roots: string[] = [];
afterEach(() => roots.splice(0).forEach(r => rmSync(r, { recursive: true, force: true })));
const REF = 'agent_docs/comic_notes/reference_images';
const scale: FloorScale = { source: 'room.png', quad: [{ x: 500, y: 600 }, { x: 700, y: 600 }, { x: 900, y: 1000 }, { x: 300, y: 1000 }], widthCm: 200, depthCm: 200, origin: 'human', updated: 'x',
  verticalRef: { base: { x: 600, y: 600 }, top: { x: 600, y: 500 }, heightCm: 200, label: 'door' } };
const RECTS = [{ panel: 1, x: 4, y: 4, width: 1192, height: 1192 }, { panel: 2, x: 4, y: 1204, width: 1192, height: 1192 }];

async function fixture() {
  const root = mkdtempSync(join(tmpdir(), 'measurements-')); roots.push(root);
  const dir = join(root, 'comic_src/000_test'); mkdirSync(dir, { recursive: true });
  const template = panelsTemplate('scene.md');
  const mk = (row: number) => ({ ...template.panels[0], width: 50, height: 50, row, column: 0, characters: [{ character: 'Max', action: 'a', mood: 'm', dialogue: '' }], background: { mode: 'reference' as const, description: 'room', reference: '' } });
  template.panels = [mk(0), mk(1)];
  writeFileSync(join(dir, 'panels.json'), JSON.stringify(template));
  writeFileSync(join(dir, 'status.json'), JSON.stringify({ stage: 5, completed: [1, 2, 3, 4], accepted: { '3': [0, 1], '4': [0, 1] } }));
  for (const i of [0, 1]) {
    await sharp({ create: { width: 8, height: 8, channels: 3, background: 'red' } }).png().toFile(join(dir, `0${i}_background.png`));
    writeFileSync(join(dir, `0${i}_background.json`), JSON.stringify({ source: 'room.png', region: { x: 0, y: 0, width: 1200, height: 1200 }, blur: {} }));
  }
  await sharp({ create: { width: 2400, height: 2400, channels: 3, background: { r: 120, g: 120, b: 120 } } }).png().toFile(join(dir, 'full_background.png'));
  writeFileSync(join(dir, 'full_background.json'), JSON.stringify({ width: 2400, height: 2400, panels: RECTS }));
  mkdirSync(join(root, REF, 'location'), { recursive: true });
  await sharp({ create: { width: 1200, height: 1200, channels: 3, background: 'grey' } }).png().toFile(join(root, REF, 'location/room.png'));
  writeFileSync(join(root, REF, 'location/room.scale.json'), JSON.stringify(scale));
  mkdirSync(join(root, REF, 'character/max'), { recursive: true });
  writeFileSync(join(root, REF, 'character/character_sizes.json'), JSON.stringify({ characters: { Max: { standingCm: 180, sittingCm: 130 } } }));
  for (const pose of ['standing', 'sitting']) await sharp({ create: { width: 10, height: 20, channels: 4, background: { r: 0, g: 0, b: 255, alpha: 1 } } }).png().toFile(join(root, REF, `character/max/max-measure-${pose}.png`));
  const jobs = new EditorJobs(root, { runNonInteractive: async () => { throw new Error('no agent'); }, runInteractive: async () => { throw new Error('no agent'); } });
  return { dir, jobs };
}
const commit = (jobs: EditorJobs, panel: number, x: number, y: number) =>
  routeCropAction(jobs, 'POST', '/comics/000_test/measure', new URLSearchParams({ panel: String(panel), pose0: 'standing', x0: String(x), y0: String(y) }).toString());
const pixels = async (file: string) => (await sharp(file).removeAlpha().raw().toBuffer({ resolveWithObject: true }));
const at = (img: { data: Buffer; info: { width: number } }, x: number, y: number) => [...img.data.subarray((y * img.info.width + x) * 3, (y * img.info.width + x) * 3 + 3)];

it('opens the measurement form directly from comic navigation and stays there after committing', async () => {
  const { dir, jobs } = await fixture();
  const comic = '/comics/000_test';
  returnToStage(dir, 3);
  const next = routeActions(jobs, 'POST', `${comic}/navigate`, 'to=next&panel=2');
  expect(next.status).toBe(303);
  const html = String(routeActions(jobs, 'GET', next.location!).body);
  const form = /<form method="post" action="([^"]+\/measure)">(.*?)<\/form>/.exec(html);
  expect(form?.[2]).toContain('Commit positions');
  expect(html).not.toContain('data-region="prompt"');
  expect(html).toContain('aria-current="step">4. Character Measurement');
  expect(String(routeActions(jobs, 'GET', comic).body)).toContain('Commit positions');

  const fields = new URLSearchParams();
  for (const [, name, value] of form![2].matchAll(/<input type="hidden" name="([^"]+)"[^>]* value="([^"]+)"/g)) fields.set(name, value);
  expect(fields.get('panel')).toBe('2');
  const saved = await routeCropAction(jobs, 'POST', form![1], fields.toString());
  expect(saved?.status).toBe(303);
  expect(saved?.location).toBe(next.location);
  expect(String(routeActions(jobs, 'GET', saved!.location!).body)).toContain('Measured ');
}, 60000);

it('renders every panel placement on the shared background and keeps the first when the second moves', async () => {
  const { dir, jobs } = await fixture();
  expect((await commit(jobs, 1, 600, 900))?.status).toBe(303);
  expect((await commit(jobs, 2, 300, 900))?.status).toBe(303);
  const out = join(dir, 'character_measurements.png');
  const box = (x: number, y: number) => silhouetteBox(scale, { x, y }, 180, 0.5);
  const b1 = box(600, 900), b2 = box(300, 900);
  const first = await pixels(out);
  const clean = [120, 120, 120];
  // Centre of each guide: panel origin + panel-pixel centre (panel pixels equal rect size + 8 gutter, close enough to be inside).
  const c1 = [Math.round(4 + b1.x + b1.width / 2), Math.round(4 + b1.y + b1.height / 2)], c2 = [Math.round(4 + b2.x + b2.width / 2), Math.round(1204 + b2.y + b2.height / 2)];
  expect(at(first, c1[0], c1[1])).not.toEqual(clean);
  expect(at(first, c2[0], c2[1])).not.toEqual(clean);
  const firstGuide = await sharp(out).extract({ left: 4, top: 4, width: 1192, height: 1192 }).raw().toBuffer();

  expect((await commit(jobs, 2, 900, 950))?.status).toBe(303);
  const second = await pixels(out);
  expect(at(second, c2[0], c2[1])).toEqual(clean);
  expect(await sharp(out).extract({ left: 4, top: 4, width: 1192, height: 1192 }).raw().toBuffer()).toEqual(firstGuide);
  const b3 = box(900, 950);
  expect(at(second, Math.round(4 + b3.x + b3.width / 2), Math.round(1204 + b3.y + b3.height / 2))).not.toEqual(clean);
}, 60000);

it('updates the stitched background and measurements in separate explicit steps', async () => {
  const { dir, jobs } = await fixture();
  const comic = '/comics/000_test';
  const navigate = (to: string) => routeActions(jobs, 'POST', `${comic}/navigate`, `to=${to}&panel=1`);
  const read = (name: string) => readFileSync(join(dir, name));
  expect((await commit(jobs, 1, 600, 900))?.status).toBe(303);
  const positions = read('00_measure.json');
  const guide = read('character_measurements.png');
  const background = read('full_background.png');
  const legacyDetail = await sharp({ create: { width: 2400, height: 2400, channels: 3, background: '#4080c0' } }).png().toBuffer();
  writeFileSync(join(dir, 'all_characters.png'), legacyDetail);
  expect(navigate('2').status).toBe(303);
  const crop = 'panel=1&source=room.png&x=0&y=0&width=1200&height=1200';
  expect((await routeCropAction(jobs, 'POST', `${comic}/crop`, crop))?.status).toBe(303);
  expect(read('00_measure.json')).toEqual(positions);
  expect(read('character_measurements.png')).toEqual(guide);
  expect(read('full_background.png')).toEqual(background);

  const approval = new URLSearchParams({ panel: '1', stage: '4', revision: revision(read('panels.json').toString()) });
  expect(routeActions(jobs, 'POST', `${comic}/approve`, approval.toString()).status).toBe(303);
  expect(navigate('next').location).toBe(`${comic}?panel=1&stage=7`);
  expect(routeActions(jobs, 'POST', `${comic}/full-background`).status).toBe(303);
  await expect.poll(() => jobs.get('full-background/000_test').state).toBe('succeeded');
  expect(read('full_background.png').equals(background)).toBe(false);
  expect(read('character_measurements.png')).toEqual(guide);
  expect(read('00_measure.json')).toEqual(positions);

  expect(navigate('next').location).toBe(`${comic}?panel=1&stage=8`);
  expect((await commit(jobs, 1, 900, 950))?.status).toBe(303);
  const updated = await pixels(join(dir, 'character_measurements.png'));
  expect(at(updated, 10, 10)).toEqual([128, 128, 128]);
  expect(read('00_measure.json').equals(positions)).toBe(false);
  expect(read('all_characters.png')).toEqual(legacyDetail);
  expect(at(await pixels(join(dir, 'full_detail.png')), 10, 10)).toEqual([64, 128, 192]);
}, 60000);
