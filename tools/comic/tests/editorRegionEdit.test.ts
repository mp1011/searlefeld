import { afterEach, expect, it } from 'vitest';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import sharp from 'sharp';
import { panelsTemplate } from '../panels';
import { EditorJobs } from '../editor/jobs';
import { routeActions } from '../editor/actions';
import { revision } from '../editor/panelEditor';
import { routeEditor } from '../editor/app';

const roots: string[] = [];
afterEach(() => roots.splice(0).forEach(r => rmSync(r, { recursive: true, force: true })));
const solid = (colour: string, size = 400) => sharp({ create: { width: size, height: size, channels: 3, background: colour } }).png().toBuffer();
async function at(path: string, x: number, y: number) {
  const { data, info } = await sharp(path).raw().toBuffer({ resolveWithObject: true });
  const i = (y * info.width + x) * info.channels; return Array.from(data.subarray(i, i + 3));
}

async function fixture(withImage = true, outputSize = 400) {
  const root = mkdtempSync(join(tmpdir(), 'editor-region-')); roots.push(root);
  const dir = join(root, 'comic_src/000_test'); mkdirSync(dir, { recursive: true });
  const panels = panelsTemplate('scene.md');
  panels.panels = [{ ...panels.panels[0], width: 100, height: 100, row: 0, column: 0, background: { mode: 'generate', description: 'A room' }, characters: [] }];
  const text = JSON.stringify(panels);
  writeFileSync(join(dir, 'panels.json'), text);
  writeFileSync(join(dir, 'status.json'), JSON.stringify({ stage: 6, completed: [3, 4, 5], accepted: { '3': [0], '4': [0], '5': [0] } }));
  writeFileSync(join(dir, '00_background.png'), await solid('red'));
  if (withImage) writeFileSync(join(dir, '00_background_and_character.png'), await solid('red'));
  const calls: string[] = [];
  const codex = { runInteractive: async () => { throw new Error('interactive'); }, runNonInteractive: async (_: string, prompt: string) => {
    calls.push(prompt);
    writeFileSync(/Save the adjusted image as a PNG with exactly the same pixel dimensions to: (.+)$/m.exec(prompt)![1], await solid('blue', outputSize));
    return { exitCode: 0, output: '' };
  } };
  const jobs = new EditorJobs(root, codex);
  const body = (box: Record<string, string>, request = 'add a window') => new URLSearchParams({ panel: '1', revision: revision(text), generator: 'character', request, ...box }).toString();
  const settle = async () => { for (let i = 0; i < 400 && (jobs.get('000_test').tweaking || jobs.get('000_test').state === 'running'); i++) await new Promise(r => setTimeout(r, 5)); };
  return { root, dir, jobs, calls, body, settle };
}
const box = { x: '100', y: '100', width: '200', height: '150' };

it('offers Edit Region only when an image exists, and shows the drawing step', async () => {
  const none = await fixture(false);
  expect(String(routeEditor(none.root, '/comics/000_test?panel=1&stage=5').body)).not.toContain('Edit Region');
  const some = await fixture();
  const html = String(routeEditor(some.root, '/comics/000_test?panel=1&stage=5').body);
  expect(html).toContain('Edit Region'); expect(html).toContain('region=1');
  const draw = String(routeEditor(some.root, '/comics/000_test?panel=1&stage=5&region=1').body);
  expect(draw).toContain('data-region-image'); expect(draw).toContain('name="x"'); expect(draw).toContain('/comics/000_test/region');
  expect(String(routeEditor(some.root, '/assets/region.js').body)).toContain('pointerdown');
});

it('pastes only the region and names image, box and request in the prompt', async () => {
  const { dir, jobs, body, calls, settle } = await fixture();
  expect(routeActions(jobs, 'POST', '/comics/000_test/region', body(box)).status).toBe(303);
  await settle();
  for (const text of [join(dir, '00_background_and_character.png'), '100', '150', '200', JSON.stringify('add a window'), 'exactly the same pixel dimensions']) expect(calls[0]).toContain(text);
  expect(await at(join(dir, '00_background_and_character.png'), 150, 150)).toEqual([255, 0, 0]);
  const held = join(jobs.candidatePath(jobs.get('000_test')), '00_background_and_character.png');
  for (const [x, y, colour] of [[0, 0, [255, 0, 0]], [399, 399, [255, 0, 0]], [99, 100, [255, 0, 0]], [100, 99, [255, 0, 0]], [100, 100, [0, 0, 255]], [299, 249, [0, 0, 255]], [300, 249, [255, 0, 0]], [299, 250, [255, 0, 0]]] as const)
    expect(await at(held, x, y)).toEqual(colour);
  jobs.accept('000_test');
  expect(await at(join(dir, '00_background_and_character.png'), 100, 100)).toEqual([0, 0, 255]);
  expect(await at(join(dir, '00_background_and_character_previous.png'), 100, 100)).toEqual([255, 0, 0]);
});

it('rejects out-of-bounds and empty regions without starting a job', async () => {
  const { jobs, body, calls } = await fixture();
  for (const bad of [{ ...box, x: '300' }, { ...box, width: '0' }, { ...box, y: '-5' }, { ...box, width: '' }, { ...box, height: '10.5' }]) {
    const response = routeActions(jobs, 'POST', '/comics/000_test/region', body(bad));
    expect(response.status).toBeGreaterThanOrEqual(400); expect(response.status).toBeLessThan(500);
  }
  expect(routeActions(jobs, 'POST', '/comics/000_test/region', body(box, '  ')).status).toBe(400);
  expect(jobs.list()).toHaveLength(0); expect(calls).toHaveLength(0);
});

it('reject keeps the original and preselects the previous box', async () => {
  const { root, dir, jobs, body, settle } = await fixture();
  routeActions(jobs, 'POST', '/comics/000_test/region', body(box));
  await settle();
  const response = routeActions(jobs, 'POST', '/jobs/000_test/reject');
  expect(response.location).toContain('region=1');
  expect(await at(join(dir, '00_background_and_character.png'), 150, 150)).toEqual([255, 0, 0]);
  const html = String(routeEditor(root, response.location!).body);
  for (const name of ['x', 'y', 'width', 'height']) expect(html).toContain(`data-region-field="${name}" value="${box[name as keyof typeof box]}"`);
  expect(html).toContain('add a window');
});

it('fails with a size error and leaves the original unchanged', async () => {
  const { dir, jobs, body, settle } = await fixture(true, 200);
  routeActions(jobs, 'POST', '/comics/000_test/region', body(box));
  await settle();
  expect(jobs.get('000_test').error).toContain('200x200');
  expect(await at(join(dir, '00_background_and_character.png'), 150, 150)).toEqual([255, 0, 0]);
});
