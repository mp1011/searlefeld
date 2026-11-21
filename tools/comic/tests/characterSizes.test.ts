import { afterEach, expect, it, vi } from 'vitest';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import sharp from 'sharp';
import { loadCharacterSizes, parseCharacterSizes, silhouettePath, CHARACTER_SIZES_FILE, REFERENCE_DIR } from '../characterSizes';
import { makeMeasureSilhouette, SILHOUETTE_COLOR } from '../editor/characterSizes';
import { routeEditor } from '../editor/app';
import { routeActions } from '../editor/actions';
import { EditorJobs } from '../editor/jobs';

const roots: string[] = [];
afterEach(() => roots.splice(0).forEach(r => rmSync(r, { recursive: true, force: true })));
const config = { characters: { Ailan: { standingCm: 175, sittingCm: 126 }, Max: { standingCm: 183 } } };

function fixture(cfg: unknown = config) {
  const root = mkdtempSync(join(tmpdir(), 'char-sizes-')); roots.push(root);
  const char = join(root, REFERENCE_DIR, 'character');
  mkdirSync(join(char, 'ailan'), { recursive: true }); mkdirSync(join(char, 'max'), { recursive: true });
  writeFileSync(join(root, REFERENCE_DIR, CHARACTER_SIZES_FILE), typeof cfg === 'string' ? cfg : JSON.stringify(cfg));
  return root;
}
const withTurnarounds = (root: string) => {
  for (const n of ['ailan', 'max']) writeFileSync(join(root, REFERENCE_DIR, 'character', n, `${n}-turnaround-v1.png`), 'x');
  return root;
};
/** Dark figure (10x20 box) on white, with margins. */
const figure = () => sharp({ create: { width: 40, height: 50, channels: 3, background: '#ffffff' } })
  .composite([{ input: { create: { width: 10, height: 20, channels: 3, background: '#222222' } }, left: 12, top: 8 }]).png().toBuffer();

it('loads heights, defaulting the sitting height to 0.72 x standing', () => {
  const sizes = loadCharacterSizes(fixture());
  expect(sizes.map(s => [s.name, s.standingCm, s.sittingCm])).toEqual([['Ailan', 175, 126], ['Max', 183, 132]]);
});

it('the shipped config lists the three measurable cast members', () => {
  expect(loadCharacterSizes(process.cwd()).map(s => [s.name, s.standingCm, s.sittingCm])).toEqual([['Ailan', 175, 126], ['Max', 183, 132], ['Roko', 191, 138]]);
});

it.each([
  ['negative standing height', { characters: { Bea: { standingCm: -3 } } }],
  ['missing standing height', { characters: { Bea: {} } }],
  ['zero sitting height', { characters: { Bea: { standingCm: 170, sittingCm: 0 } } }],
])('rejects %s with an error naming the character', (_, cfg) => {
  expect(() => parseCharacterSizes(JSON.stringify(cfg))).toThrow(/Bea/);
});

it('rejects a config without characters', () => { expect(() => parseCharacterSizes('{}')).toThrow(/characters/); });

it('post-processing trims to the figure and fills it with one opaque colour on transparency', async () => {
  const png = await makeMeasureSilhouette(await figure());
  const { data, info } = await sharp(png).raw().toBuffer({ resolveWithObject: true });
  expect([info.width, info.height, info.channels]).toEqual([10, 20, 4]);
  for (let i = 0; i < data.length; i += 4) expect([data[i], data[i + 1], data[i + 2], data[i + 3]]).toEqual([SILHOUETTE_COLOR.r, SILHOUETTE_COLOR.g, SILHOUETTE_COLOR.b, 255]);
  const trimmed = await sharp(await makeMeasureSilhouette(await sharp({ create: { width: 9, height: 9, channels: 3, background: '#fff' } }).composite([{ input: { create: { width: 3, height: 5, channels: 3, background: '#000' } }, left: 2, top: 1 }]).png().toBuffer())).raw().toBuffer({ resolveWithObject: true });
  expect([trimmed.info.width, trimmed.info.height]).toEqual([3, 5]);
});

it('post-processing rejects an all-white image', async () => {
  await expect(makeMeasureSilhouette(await sharp({ create: { width: 4, height: 4, channels: 3, background: '#fff' } }).png().toBuffer())).rejects.toThrow(/no figure/);
});

it('page shows names, heights, a missing placeholder and an img when the file exists', () => {
  const root = fixture();
  writeFileSync(silhouettePath(root, { slug: 'ailan' }, 'standing'), 'png');
  const res = routeEditor(root, '/character-sizes');
  const html = String(res.body);
  expect(res.status).toBe(200);
  expect(html).toContain('Ailan'); expect(html).toContain('Max'); expect(html).toContain('175 cm'); expect(html).toContain('132 cm');
  expect(html).toContain('/assets/references/character/ailan/ailan-measure-standing.png');
  expect(html.match(/<img/g)).toHaveLength(1);
  expect(html.match(/Silhouette missing/g)).toHaveLength(3);
  expect(html).toContain('>Regenerate<'); expect(html).toContain('>Generate<');
  expect(String(routeEditor(root, '/').body)).toContain('href="/character-sizes"');
});

it('an invalid config shows a readable error instead of crashing', () => {
  const res = routeEditor(fixture({ characters: { Bea: { standingCm: -1 } } }), '/character-sizes');
  expect(String(res.body)).toMatch(/role="alert"[^>]*>[^<]*Bea/);
});

it('generate route runs the agent, then writes the processed silhouette and sidecar', async () => {
  const root = withTurnarounds(fixture());
  const prompts: string[] = [];
  const codex = { runNonInteractive: async (_dir: string, prompt: string) => {
    prompts.push(prompt);
    writeFileSync(/Save the PNG to: (.+)$/m.exec(prompt)![1], await figure());
    return { exitCode: 0, output: '' };
  } };
  const jobs = new EditorJobs(root, codex as never);
  const res = routeActions(jobs, 'POST', '/character-sizes/generate', 'character=ailan&pose=standing');
  expect(res.status).toBe(303);
  await vi.waitFor(() => expect(jobs.sizes.running()).toBeUndefined());
  const target = silhouettePath(root, { slug: 'ailan' }, 'standing');
  expect(existsSync(target)).toBe(true);
  expect((await sharp(target).metadata()).height).toBe(20);
  expect(JSON.parse(readFileSync(target.replace('.png', '.prompt.json'), 'utf8')).inputs[0].path).toContain('ailan-turnaround');
  expect(prompts[0]).toContain('standing');
});

it('a failing agent saves nothing and the page offers the job error', async () => {
  const root = withTurnarounds(fixture());
  const jobs = new EditorJobs(root, { runNonInteractive: async () => ({ exitCode: 1, output: 'nope' }) } as never);
  const res = routeActions(jobs, 'POST', '/character-sizes/generate', 'character=max&pose=sitting');
  await vi.waitFor(() => expect(jobs.sizes.running()).toBeUndefined());
  expect(existsSync(silhouettePath(root, { slug: 'max' }, 'sitting'))).toBe(false);
  const id = [...(jobs.sizes as unknown as { jobs: Map<string, unknown> }).jobs.keys()][0];
  expect(String(routeActions(jobs, 'GET', `/character-sizes/jobs/${id}`).body)).toContain('Nothing was saved');
  expect(res.location).toBe('/character-sizes');
});

it('generate rejects an unknown character or pose', () => {
  const jobs = new EditorJobs(fixture(), {} as never);
  expect(routeActions(jobs, 'POST', '/character-sizes/generate', 'character=nobody&pose=standing').status).toBe(404);
  expect(routeActions(jobs, 'POST', '/character-sizes/generate', 'character=ailan&pose=flying').status).toBe(400);
});
