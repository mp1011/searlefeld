import { afterEach, expect, it } from 'vitest';
import { existsSync, mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import sharp from 'sharp';
import { panelsTemplate } from '../panels';
import { renderBackground, validateBlur, BASE_KEY } from '../editor/backgroundRender';
import { renderCrop } from '../editor/backgroundCrop';
import { routeEditor } from '../editor/app';
import { routeCropAction } from '../editor/actions';
import { EditorJobs } from '../editor/jobs';

const roots: string[] = [];
afterEach(() => roots.splice(0).forEach(r => rmSync(r, { recursive: true, force: true })));
const tmp = () => { const d = mkdtempSync(join(tmpdir(), 'blur-')); roots.push(d); return d; };
const raw = async (path: string) => sharp(path).ensureAlpha().raw().toBuffer({ resolveWithObject: true });

const solid = (w: number, h: number, c: { r: number; g: number; b: number; alpha?: number }) => ({ create: { width: w, height: h, channels: 4 as const, background: { ...c, alpha: c.alpha ?? 1 } } });
/** Transparent layer with one opaque square in the middle. */
async function squareLayer(path: string, color: { r: number; g: number; b: number }, left = 20, top = 20) {
  const sq = await sharp(solid(10, 10, color)).png().toBuffer();
  await sharp(solid(50, 50, { r: 0, g: 0, b: 0, alpha: 0 })).composite([{ input: sq, left, top }]).png().toFile(path);
}
const target = { width: 50, height: 50 };
const full = { x: 0, y: 0, width: 50, height: 50 };

it('blur 0 renders identically to the plain crop', async () => {
  const dir = tmp();
  await sharp(solid(50, 50, { r: 10, g: 20, b: 30 })).png().toFile(join(dir, 's.png'));
  await squareLayer(join(dir, 'l.png'), { r: 255, g: 0, b: 0 });
  await renderCrop(join(dir, 's.png'), full, target, join(dir, 'plain.png'));
  await renderBackground(join(dir, 's.png'), full, target, [{ slug: 'l', order: 1, path: join(dir, 'l.png') }], { l: 0 }, join(dir, 'out.png'));
  expect((await raw(join(dir, 'out.png'))).data.equals((await raw(join(dir, 'plain.png'))).data)).toBe(true);
});

it('blur above 0 softens the object edge and leaves far pixels unchanged', async () => {
  const dir = tmp();
  await sharp(solid(50, 50, { r: 0, g: 0, b: 255, alpha: 0 })).png().toFile(join(dir, 's.png'));
  await squareLayer(join(dir, 'l.png'), { r: 255, g: 0, b: 0 });
  await renderBackground(join(dir, 's.png'), full, target, [{ slug: 'l', order: 1, path: join(dir, 'l.png') }], { l: 3 }, join(dir, 'out.png'));
  const { data, info } = await raw(join(dir, 'out.png'));
  const alpha = (x: number, y: number) => data[(y * info.width + x) * 4 + 3];
  expect(alpha(19, 25)).toBeGreaterThan(0); expect(alpha(19, 25)).toBeLessThan(255); // just outside the square
  expect(alpha(25, 25)).toBeGreaterThan(200); // inside
  expect(alpha(2, 2)).toBe(0); expect(alpha(47, 47)).toBe(0); // far away
});

it('composites layers in ascending order', async () => {
  const dir = tmp();
  await sharp(solid(50, 50, { r: 0, g: 0, b: 0 })).png().toFile(join(dir, 's.png'));
  await squareLayer(join(dir, 'red.png'), { r: 255, g: 0, b: 0 });
  await squareLayer(join(dir, 'green.png'), { r: 0, g: 255, b: 0 });
  const centre = async (layers: { slug: string; order: number; path: string }[]) => {
    await renderBackground(join(dir, 's.png'), full, target, layers, { red: 0.5, green: 0.5 }, join(dir, 'o.png'));
    const { data, info } = await raw(join(dir, 'o.png')); const i = (25 * info.width + 25) * 4; return [data[i], data[i + 1]];
  };
  const red = { slug: 'red', path: join(dir, 'red.png') }, green = { slug: 'green', path: join(dir, 'green.png') };
  expect(await centre([{ ...red, order: 1 }, { ...green, order: 2 }])).toEqual([0, 255]);
  expect(await centre([{ ...red, order: 2 }, { ...green, order: 1 }])).toEqual([255, 0]);
});

it('validates blur values', () => {
  expect(validateBlur({ a: '2.5', b: 0 }, ['a', 'b'])).toEqual({ a: 2.5, b: 0 });
  for (const bad of [{ z: '1' }, { a: '-1' }, { a: 'abc' }, { a: '' }, { a: '999' }, { a: 'Infinity' }]) expect(() => validateBlur(bad, ['a'])).toThrow();
});

async function fixture(withLayers: boolean) {
  const root = tmp();
  const dir = join(root, 'comic_src/000_test'); mkdirSync(dir, { recursive: true });
  const loc = join(root, 'agent_docs/comic_notes/reference_images/location/apartment'); mkdirSync(loc, { recursive: true });
  await sharp(solid(100, 50, { r: 5, g: 5, b: 5 })).png().toFile(join(loc, 'door.png'));
  await sharp(solid(100, 50, { r: 5, g: 5, b: 5 })).png().toFile(join(loc, 'plain.png'));
  if (withLayers) {
    const ld = join(root, 'agent_docs/comic_notes/reference_images/location_layers/apartment/door'); mkdirSync(ld, { recursive: true });
    for (const [slug, order] of [['lamp', 1], ['chair', 2]] as const) {
      await sharp(solid(100, 50, { r: 0, g: 0, b: 0, alpha: 0 })).composite([{ input: await sharp(solid(10, 10, { r: 255, g: 0, b: 0 })).png().toBuffer(), left: 40, top: 20 }]).png().toFile(join(ld, `${slug}.png`));
      writeFileSync(join(ld, `${slug}.json`), JSON.stringify({ source: 'apartment/door.png', name: slug, order, region: { x: 0, y: 0, width: 100, height: 50 }, prompt: '', created: '' }));
    }
  }
  const panels = panelsTemplate('scene.md');
  panels.panels = [{ ...panels.panels[0], width: 50, height: 25, row: 0, column: 0, background: { mode: 'generate', description: 'x', reference: 'location/apartment/door.png' } }];
  writeFileSync(join(dir, 'panels.json'), JSON.stringify(panels));
  writeFileSync(join(dir, 'status.json'), JSON.stringify({ stage: 4, completed: [1, 2, 3], accepted: { '3': [0] } }));
  return { root, dir, jobs: new EditorJobs(root, {} as never) };
}
const post = (jobs: EditorJobs, over: Record<string, string> = {}, source = 'apartment/door.png') =>
  routeCropAction(jobs, 'POST', '/comics/000_test/crop', new URLSearchParams({ panel: '1', source, x: '0', y: '0', width: '80', height: '40', ...over }).toString());

it('lists a slider per layer for a source with layers, none otherwise', async () => {
  const { root } = await fixture(true);
  const html = String(routeEditor(root, '/comics/000_test?panel=1&stage=4&edit=crop').body);
  expect(html).toContain('name="blur:lamp"'); expect(html).toContain('name="blur:chair"');
  expect(html.match(/data-blur-for="apartment\/door.png"[^>]*>/)![0]).not.toContain('disabled');
  const none = await fixture(false);
  const noneHtml = String(routeEditor(none.root, '/comics/000_test?panel=1&stage=4&edit=crop').body);
  expect(noneHtml).not.toContain('name="blur:lamp"'); expect(noneHtml).toContain('name="blur:_base"'); // only the base image is blurrable
  expect(noneHtml).toContain('data-live-preview');
});

it('saves valid blur amounts in background.json and re-renders', async () => {
  const { dir, jobs } = await fixture(true);
  expect((await post(jobs, { 'blur:lamp': '4', 'blur:chair': '0' }))?.status).toBe(303);
  expect(JSON.parse(readFileSync(join(dir, '00_background.json'), 'utf8')).blur).toEqual({ lamp: 4, chair: 0 });
  expect(await sharp(join(dir, '00_background.png')).metadata()).toMatchObject({ width: 1200, height: 600 });
  const { root: r2, dir: d2, jobs: j2 } = await fixture(false);
  expect((await post(j2))?.status).toBe(303);
  expect(JSON.parse(readFileSync(join(d2, '00_background.json'), 'utf8')).blur).toEqual({}); void r2;
});

it('rejects unknown slugs and bad values without writing', async () => {
  const { dir, jobs } = await fixture(true);
  for (const bad of [{ 'blur:nope': '1' }, { 'blur:lamp': '-2' }, { 'blur:lamp': 'abc' }, { 'blur:lamp': '' }]) {
    expect((await post(jobs, bad))?.status, JSON.stringify(bad)).toBe(400);
    expect(existsSync(join(dir, '00_background.json'))).toBe(false);
    expect(existsSync(join(dir, '00_background.png'))).toBe(false);
  }
});

it('blurs the base image (layer 0) too', async () => {
  const dir = tmp();
  const sq = await sharp(solid(10, 10, { r: 255, g: 0, b: 0 })).png().toBuffer();
  await sharp(solid(50, 50, { r: 0, g: 0, b: 0 })).composite([{ input: sq, left: 20, top: 20 }]).png().toFile(join(dir, 's.png'));
  await renderBackground(join(dir, 's.png'), full, target, [], { [BASE_KEY]: 3 }, join(dir, 'out.png'));
  const { data, info } = await raw(join(dir, 'out.png'));
  const red = (x: number, y: number) => data[(y * info.width + x) * 4];
  expect(red(19, 25)).toBeGreaterThan(0); expect(red(19, 25)).toBeLessThan(255);
  expect(red(2, 2)).toBe(0);
  expect(validateBlur({ [BASE_KEY]: '4' }, [])).toEqual({ [BASE_KEY]: 4 });
});

const previewGet = (jobs: EditorJobs, params: Record<string, string>) =>
  routeCropAction(jobs, 'GET', `/comics/000_test/crop-preview?${new URLSearchParams({ panel: '1', source: 'apartment/door.png', x: '0', y: '0', width: '80', height: '40', ...params })}`);

it('live preview returns a scaled PNG for unsaved values and writes nothing', async () => {
  const { dir, jobs } = await fixture(true);
  const res = await previewGet(jobs, { 'blur:lamp': '4', 'blur:_base': '2' });
  expect(res?.status).toBe(200); expect(res?.type).toBe('image/png');
  expect(await sharp(res!.body as Buffer).metadata()).toMatchObject({ width: 640, height: 320 });
  expect(existsSync(join(dir, '00_background.json'))).toBe(false);
  expect(existsSync(join(dir, '00_background.png'))).toBe(false);
  expect((await previewGet(jobs, { 'blur:nope': '1' }))?.status).toBe(400);
  expect((await previewGet(jobs, { width: '0' }))?.status).toBe(400);
});
