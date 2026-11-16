import { afterEach, expect, it } from 'vitest';
import { existsSync, mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import sharp from 'sharp';
import { panelsTemplate } from '../panels';
import { routeEditor } from '../editor/app';
import { routeCropAction } from '../editor/actions';
import { EditorJobs } from '../editor/jobs';

const roots: string[] = [];
afterEach(() => roots.splice(0).forEach(r => rmSync(r, { recursive: true, force: true })));
const solid = (w: number, h: number, c: { r: number; g: number; b: number; alpha?: number }) => ({ create: { width: w, height: h, channels: 4 as const, background: { ...c, alpha: c.alpha ?? 1 } } });

/** Sharp-edged source with two layers (a red and a green square), and a saved crop record when `saved`. */
async function fixture(saved = true) {
  const root = mkdtempSync(join(tmpdir(), 'layers-')); roots.push(root);
  const dir = join(root, 'comic_src/000_test'); mkdirSync(dir, { recursive: true });
  const loc = join(root, 'agent_docs/comic_notes/reference_images/location/apartment'); mkdirSync(loc, { recursive: true });
  const square = async (color: { r: number; g: number; b: number }) => sharp(solid(10, 10, color)).png().toBuffer();
  // Layers are cutouts of the source, so the source holds both squares.
  await sharp(solid(100, 50, { r: 5, g: 5, b: 5 })).composite([{ input: await square({ r: 255, g: 0, b: 0 }), left: 10, top: 20 }, { input: await square({ r: 0, g: 255, b: 0 }), left: 70, top: 20 }]).png().toFile(join(loc, 'door.png'));
  const ld = join(root, 'agent_docs/comic_notes/reference_images/location_layers/apartment/door'); mkdirSync(ld, { recursive: true });
  for (const [slug, order, left, color] of [['a', 1, 10, { r: 255, g: 0, b: 0 }], ['b', 2, 70, { r: 0, g: 255, b: 0 }]] as const) {
    await sharp(solid(100, 50, { r: 0, g: 0, b: 0, alpha: 0 })).composite([{ input: await sharp(solid(10, 10, color)).png().toBuffer(), left, top: 20 }]).png().toFile(join(ld, `${slug}.png`));
    writeFileSync(join(ld, `${slug}.json`), JSON.stringify({ source: 'apartment/door.png', name: slug, order, region: { x: 0, y: 0, width: 100, height: 50 }, prompt: '', created: '' }));
  }
  const panels = panelsTemplate('scene.md');
  panels.panels = [{ ...panels.panels[0], width: 50, height: 25, row: 0, column: 0, background: { mode: 'generate', description: 'x', reference: 'location/apartment/door.png' } }];
  writeFileSync(join(dir, 'panels.json'), JSON.stringify(panels));
  writeFileSync(join(dir, 'status.json'), JSON.stringify({ stage: 4, completed: [1, 2, 3], accepted: { '3': [0] } }));
  if (saved) writeFileSync(join(dir, '00_background.json'), JSON.stringify({ source: 'apartment/door.png', region: { x: 0, y: 0, width: 100, height: 50 }, blur: { a: 1 } }));
  return { root, dir, jobs: new EditorJobs(root, {} as never) };
}
const page = (root: string) => String(routeEditor(root, '/comics/000_test?panel=1&stage=4&edit=layers').body);
const raw = async (buf: Buffer) => (await sharp(buf).ensureAlpha().raw().toBuffer({ resolveWithObject: true }));

it('renders one image, one blur input per layer, Apply and Cancel', async () => {
  const { root } = await fixture();
  const html = page(root);
  const start = html.indexOf('class="layers-editor"'); const editor = html.slice(start, html.indexOf('</form></div>', start));
  expect(editor.match(/<img /g)).toHaveLength(1);
  expect(html).toContain('data-live-preview');
  expect(html).toContain('name="blur:a"'); expect(html).toContain('name="blur:b"');
  expect(html).toMatch(/name="blur:a"[^>]*value="1"/);
  expect(html).toContain('action="/comics/000_test/layers"');
  expect(html).toContain('>Apply<'); expect(html).toMatch(/class="cancel" href="\/comics\/000_test\?panel=1&amp;stage=4"/);
  expect(html).not.toContain('data-region-image');
});

it('asks for a crop first when none is saved', async () => {
  const { root } = await fixture(false);
  const html = page(root);
  expect(html).toContain('edit=crop'); expect(html).not.toContain('name="blur:a"');
});

it('preview with {a:0,b:8} differs from {0,0} only where layer b is', async () => {
  const { jobs, dir } = await fixture();
  const get = (q: Record<string, string>) => routeCropAction(jobs, 'GET', `/comics/000_test/layers-preview?${new URLSearchParams({ panel: '1', ...q })}`);
  const flat = await get({ 'blur:a': '0', 'blur:b': '0' }); const blurred = await get({ 'blur:a': '0', 'blur:b': '8' });
  expect(flat?.status).toBe(200); expect(flat?.type).toBe('image/png');
  const x = await raw(flat!.body as Buffer), y = await raw(blurred!.body as Buffer);
  const w = x.info.width; let changed = 0;
  for (let i = 0; i < x.data.length; i += 4) if (!x.data.subarray(i, i + 4).equals(y.data.subarray(i, i + 4))) { changed++; expect((i / 4) % w).toBeGreaterThan(w * 0.5); }
  expect(changed).toBeGreaterThan(0);
  expect(JSON.parse(readFileSync(join(dir, '00_background.json'), 'utf8')).blur).toEqual({ a: 1 }); // nothing persisted
  expect(existsSync(join(dir, '00_background.png'))).toBe(false);
});

it('Apply stores the submitted blur map and re-renders; the crop is kept', async () => {
  const { jobs, dir } = await fixture();
  const res = await routeCropAction(jobs, 'POST', '/comics/000_test/layers', new URLSearchParams({ panel: '1', 'blur:a': '0', 'blur:b': '6' }).toString());
  expect(res?.status).toBe(303); expect(res?.location).toBe('/comics/000_test?panel=1&stage=4');
  const record = JSON.parse(readFileSync(join(dir, '00_background.json'), 'utf8'));
  expect(record.blur).toEqual({ a: 0, b: 6 }); expect(record.region).toEqual({ x: 0, y: 0, width: 100, height: 50 });
  expect(await sharp(join(dir, '00_background.png')).metadata()).toMatchObject({ width: 1200, height: 600 });
});

it('Apply rejects bad values or a missing crop without writing', async () => {
  const { jobs, dir } = await fixture();
  const res = await routeCropAction(jobs, 'POST', '/comics/000_test/layers', new URLSearchParams({ panel: '1', 'blur:a': '-3' }).toString());
  expect(res?.status).toBe(400);
  expect(JSON.parse(readFileSync(join(dir, '00_background.json'), 'utf8')).blur).toEqual({ a: 1 });
  const none = await fixture(false);
  expect((await routeCropAction(none.jobs, 'POST', '/comics/000_test/layers', 'panel=1'))?.status).toBe(400);
});
