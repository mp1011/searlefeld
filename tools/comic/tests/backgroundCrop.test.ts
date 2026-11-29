import { afterEach, expect, it } from 'vitest';
import { existsSync, mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import sharp from 'sharp';
import { panelsTemplate } from '../panels';
import { lockedRect, validateRegion } from '../editor/cropMath';
import { renderCrop } from '../editor/backgroundCrop';
import { routeEditor } from '../editor/app';
import { routeActions, routeCropAction } from '../editor/actions';
import { EditorJobs } from '../editor/jobs';
import { revision } from '../editor/panelEditor';
import { readStatus } from '../status';

const roots: string[] = [];
afterEach(() => roots.splice(0).forEach(r => rmSync(r, { recursive: true, force: true })));
const image = { width: 100, height: 60 };

it('locks a drag to the aspect ratio and clamps it inside the image in every direction', () => {
  const check = (a: { x: number; y: number }, b: { x: number; y: number }, ratio: number) => {
    const r = lockedRect(a, b, image, ratio);
    expect(r.x).toBeGreaterThanOrEqual(0); expect(r.y).toBeGreaterThanOrEqual(0);
    expect(r.x + r.width).toBeLessThanOrEqual(image.width); expect(r.y + r.height).toBeLessThanOrEqual(image.height);
    expect(Math.abs(r.width / r.height - ratio)).toBeLessThan(0.1);
    return r;
  };
  expect(check({ x: 10, y: 10 }, { x: 30, y: 15 }, 2)).toMatchObject({ x: 10, y: 10, width: 20, height: 10 });
  expect(check({ x: 50, y: 40 }, { x: 30, y: 38 }, 2)).toMatchObject({ x: 30, y: 30, width: 20, height: 10 });
  expect(check({ x: 50, y: 40 }, { x: 45, y: 10 }, 1)).toMatchObject({ x: 20, y: 10, width: 30, height: 30 });
  expect(check({ x: 10, y: 10 }, { x: 15, y: 50 }, 1)).toMatchObject({ x: 10, y: 10, width: 40, height: 40 });
  check({ x: 80, y: 50 }, { x: 200, y: 200 }, 1); // drag past the corner
  check({ x: 5, y: 5 }, { x: -50, y: -50 }, 4 / 3);
});

it('validates region bounds and aspect', () => {
  const target = { width: 400, height: 200 };
  expect(validateRegion({ x: 0, y: 0, width: 40, height: 20 }, image, target)).toBeUndefined();
  expect(validateRegion({ x: 70, y: 0, width: 40, height: 20 }, image, target)).toMatch(/inside/);
  expect(validateRegion({ x: 0, y: 0, width: 40, height: 40 }, image, target)).toMatch(/aspect/);
  expect(validateRegion({ x: 0, y: 0, width: 0, height: 0 }, image, target)).toMatch(/Drag/);
});

async function quadrants(path: string) {
  const px = (c: [number, number, number]) => ({ create: { width: 10, height: 10, channels: 3 as const, background: { r: c[0], g: c[1], b: c[2] } } });
  const [tl, tr, bl, br] = await Promise.all([[255, 0, 0], [0, 255, 0], [0, 0, 255], [255, 255, 0]].map(c => sharp(px(c as [number, number, number])).png().toBuffer()));
  await sharp({ create: { width: 20, height: 20, channels: 3, background: 'black' } })
    .composite([{ input: tl, left: 0, top: 0 }, { input: tr, left: 10, top: 0 }, { input: bl, left: 0, top: 10 }, { input: br, left: 10, top: 10 }]).png().toFile(path);
}

it('renders a crop at the panel size with the expected pixels', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'crop-')); roots.push(dir);
  await quadrants(join(dir, 's.png'));
  await renderCrop(join(dir, 's.png'), { x: 10, y: 0, width: 10, height: 10 }, { width: 8, height: 8 }, join(dir, 'o.png'));
  const { data, info } = await sharp(join(dir, 'o.png')).removeAlpha().raw().toBuffer({ resolveWithObject: true });
  expect(info).toMatchObject({ width: 8, height: 8 });
  for (let i = 0; i < data.length; i += 3) expect([...data.slice(i, i + 3)]).toEqual([0, 255, 0]);
});

async function fixture() {
  const root = mkdtempSync(join(tmpdir(), 'crop-route-')); roots.push(root);
  const dir = join(root, 'comic_src/000_test'); mkdirSync(dir, { recursive: true });
  const loc = join(root, 'agent_docs/comic_notes/reference_images/location/apartment'); mkdirSync(loc, { recursive: true });
  await quadrants(join(loc, 'door.png'));
  await quadrants(join(root, 'agent_docs/comic_notes/reference_images/outside.png'));
  const panels = panelsTemplate('scene.md');
  panels.panels = [{ ...panels.panels[0], width: 50, height: 25, row: 0, column: 0, background: { mode: 'generate', description: 'x', reference: 'location/apartment/door.png' } }];
  const text = JSON.stringify(panels);
  writeFileSync(join(dir, 'panels.json'), text);
  writeFileSync(join(dir, 'status.json'), JSON.stringify({ stage: 4, completed: [1, 2, 3], accepted: { '3': [0] } }));
  return { root, dir, jobs: new EditorJobs(root, {} as never), text };
}
const body = (over: Record<string, string> = {}) => new URLSearchParams({ panel: '1', source: 'apartment/door.png', x: '0', y: '0', width: '20', height: '10', ...over }).toString();

it('lists reference images, writes json and a panel-size PNG on a valid crop, and restores it', async () => {
  const { root, dir, jobs } = await fixture();
  const first = String(routeEditor(root, '/comics/000_test?panel=1&stage=4&edit=crop').body);
  expect(first).toContain('<select'); expect(first).toContain('apartment/door.png'); expect(first.match(/data-region-source>.*?<\/select>/)![0]).not.toContain('outside.png');
  expect(first).toContain('data-aspect="1200:600"');
  const res = await routeCropAction(jobs, 'POST', '/comics/000_test/crop', body({ x: '2', y: '3', width: '16', height: '8' }));
  expect(res?.status).toBe(303);
  expect(JSON.parse(readFileSync(join(dir, '00_background.json'), 'utf8'))).toEqual({ source: 'apartment/door.png', region: { x: 2, y: 3, width: 16, height: 8 }, blur: {} });
  expect(await sharp(join(dir, '00_background.png')).metadata()).toMatchObject({ width: 1200, height: 600 });
  const again = String(routeEditor(root, '/comics/000_test?panel=1&stage=4&edit=crop').body);
  expect(again).toContain('<option value="apartment/door.png" data-url');
  expect(again).toMatch(/selected/);
  for (const [k, v] of [['x', '2'], ['y', '3'], ['width', '16'], ['height', '8']]) expect(again).toMatch(new RegExp(`data-region-field="${k}" value="${v}"`));
});

it('rejects invalid crops without writing anything', async () => {
  const { dir, jobs } = await fixture();
  const cases: Record<string, string>[] = [{ source: '' }, { source: '../outside.png' }, { source: '../../outside.png' }, { x: '15' }, { height: '10', width: '10' }, { width: '' }, { panel: '9' }];
  for (const c of cases) {
    const res = await routeCropAction(jobs, 'POST', '/comics/000_test/crop', body(c));
    expect(res?.status, JSON.stringify(c)).toBe(400);
    expect(existsSync(join(dir, '00_background.json'))).toBe(false);
    expect(existsSync(join(dir, '00_background.png'))).toBe(false);
  }
  expect((await routeCropAction(jobs, 'POST', '/comics/nope/crop', body()))?.status).toBe(404);
  expect(await routeCropAction(jobs, 'GET', '/comics/000_test/crop')).toBeUndefined();
  expect(routeActions(jobs, 'GET', '/comics/000_test?panel=1&stage=4').status).toBe(200);
});

it('recrops a background while keeping later-stage artwork, measurements, and approvals', async () => {
  const { dir, jobs } = await fixture();
  const saved = { '00_measure.json': 'positions', 'full_background.png': 'stitched', 'character_measurements.png': 'guide', 'all_characters.png': 'art', 'full_comic.png': 'lettered' };
  for (const [name, content] of Object.entries(saved)) writeFileSync(join(dir, name), content);
  writeFileSync(join(dir, 'status.json'), JSON.stringify({
    stage: 7, completed: [1, 2, 3, 4, 5, 6],
    accepted: { '3': [0], '4': [0], '5': [0], '6': [0] },
    navigation: { stage: 2, epoch: 1 },
  }));
  const crop = (x: string, y: string) => routeCropAction(jobs, 'POST', '/comics/000_test/crop', body({ x, y, width: '8', height: '4' }));
  expect((await crop('0', '0'))?.status).toBe(303);
  const before = readFileSync(join(dir, '00_background.png'));
  expect((await crop('10', '0'))?.status).toBe(303);
  expect(readFileSync(join(dir, '00_background.png')).equals(before)).toBe(false);
  for (const [name, content] of Object.entries(saved)) expect(readFileSync(join(dir, name), 'utf8'), name).toBe(content);
  expect(readStatus(dir)).toMatchObject({
    completed: [1, 2, 3, 5, 6], accepted: { '3': [0], '4': [], '5': [0], '6': [0] },
  });
});

it('lays the crop page out as reference | preview with inputs below and Apply/Cancel', async () => {
  const { root } = await fixture();
  const html = String(routeEditor(root, '/comics/000_test?panel=1&stage=4&edit=crop').body);
  const at = (needle: string) => html.indexOf(needle);
  expect(at('data-region-image')).toBeGreaterThan(0);
  expect(at('data-live-preview')).toBeGreaterThan(at('data-region-image'));
  for (const k of ['x', 'y', 'width', 'height']) expect(at(`data-region-field="${k}"`)).toBeGreaterThan(at('data-live-preview'));
  expect(html).toContain('>Apply</button>');
  expect(html).toMatch(/<a [^>]*href="\/comics\/000_test\?panel=1&amp;stage=4"[^>]*>Cancel<\/a>/);
});

it('previews an unsaved crop without writing, and invalid preview writes nothing', async () => {
  const { dir, jobs } = await fixture();
  const ok = await routeCropAction(jobs, 'GET', `/comics/000_test/crop-preview?${body({ width: '16', height: '8' })}`);
  expect(ok?.status).toBe(200);
  expect((await routeCropAction(jobs, 'GET', `/comics/000_test/crop-preview?${body({ x: '15' })}`))?.status).toBe(400);
  expect(existsSync(join(dir, '00_background.json'))).toBe(false);
  expect(existsSync(join(dir, '00_background.png'))).toBe(false);
});
