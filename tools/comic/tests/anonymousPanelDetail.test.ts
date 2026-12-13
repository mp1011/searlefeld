import { afterEach, expect, it } from 'vitest';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import sharp from 'sharp';
import { EditorJobs } from '../editor/jobs';
import { routeEditorRequest } from '../editor/actions';
import { placementFileName } from '../navigation';
import { panelsTemplate } from '../panels';
import { reviewCodex } from './sketchReviewCodex';

const roots: string[] = [];
afterEach(() => roots.splice(0).forEach(root => rmSync(root, { recursive: true, force: true })));
const id = '000_test';
const image = (background: string, size = 24) => sharp({ create: { width: size, height: size, channels: 3, background } }).png().toBuffer();

async function fixture() {
  const root = mkdtempSync(join(tmpdir(), 'anonymous-detail-'));
  roots.push(root);
  const dir = join(root, 'comic_src', id);
  const library = join(root, 'agent_docs/comic_notes/reference_images/character/background/anonymous');
  mkdirSync(dir, { recursive: true });
  mkdirSync(library, { recursive: true });
  const comic = panelsTemplate('scene.md');
  comic.panels = [{ ...comic.panels[0], width: 100, height: 100, characters: [] }];
  const background = await image('white', 2400);
  const basis = await image('blue');
  writeFileSync(join(dir, 'panels.json'), JSON.stringify(comic));
  writeFileSync(join(dir, 'status.json'), JSON.stringify({ stage: 5, completed: [3, 4], accepted: { 3: [0], 4: [0] } }));
  writeFileSync(join(dir, '00_background.png'), background);
  const placement = join(dir, placementFileName(0));
  const record = placement.replace(/\.png$/, '.json');
  writeFileSync(placement, basis);
  const commit = (instructions = 'Read the menu') => writeFileSync(record, JSON.stringify({ source: 'room.png', positions: [], anonymous: [
    { id: 'one', identifier: 'guest', stance: 'stand', anchor: { x: 100, y: 200 }, heightPx: 120, layerOrder: 0, instructions },
    { id: 'two', identifier: 'guest', stance: 'sit', anchor: { x: 300, y: 400 }, heightPx: 80, layerOrder: 2, instructions: 'Sip tea' },
  ] }));
  commit();
  const standing = join(library, 'guest_stand.png');
  const sitting = join(library, 'guest_sit.png');
  writeFileSync(standing, await image('red'));
  writeFileSync(sitting, await image('lime'));
  let submitted: Buffer[] = [];
  const launcher = reviewCodex(async () => {
    submitted = launcher.generated.at(-1)!.inputs.map(input => readFileSync(input.path));
    return background;
  });
  const jobs = new EditorJobs(root, launcher.codex);
  const post = (path: string, fields: Record<string, string>) => routeEditorRequest(jobs, 'POST', path, new URLSearchParams(fields).toString());
  const start = (generation = 'advanced', extra = {}) => post(`/comics/${id}/character-generate`, { panel: '1', generation, ...extra });
  const state = async (expected: string) => {
    await expect.poll(() => jobs.get(id).state).toBe(expected);
    return jobs.get(id);
  };
  const submit = (revision: string) => post(`/jobs/${id}/prompt/submit`, { revision });
  return { dir, jobs, commit, record, standing, sitting, start, state, submit, launcher, basis, background, submitted: () => submitted };
}

it.each(['advanced', 'basic'])('renders both anonymous instances and their stance art in %s Panel Detail', async generation => {
  const f = await fixture();
  expect(await f.start(generation)).toMatchObject({ status: 303 });
  if (generation === 'advanced') {
    const job = await f.state('awaiting_prompt_review');
    const { request } = job.promptReview!;
    expect(readFileSync(request.inputs[0].path)).toEqual(f.basis);
    expect(await f.submit(request.revision)).toMatchObject({ status: 303 });
    await f.state('succeeded');
  } else {
    await f.state('awaiting_review');
    await f.jobs.settleGenerated(id, 'accept');
    await f.state('succeeded');
  }
  const { prompt, inputs } = f.launcher.generated[0];
  expect(prompt).toMatch(/replace every anonymous placeholder cutout with a newly drawn character/i);
  expect(prompt).toMatch(/Background with Characters fixes the position and on-screen size of each anonymous character/i);
  expect(prompt).toMatch(/exact bottom-center anchor \(x=100, y=200\), full-figure height 120 px/i);
  expect(prompt).toMatch(/exact bottom-center anchor \(x=300, y=400\), full-figure height 80 px/i);
  expect(prompt).not.toMatch(/use the Background with Characters as the edit target/i);
  expect(prompt).toMatch(/guest.*standing.*100.*200.*120.*layer 0.*Read the menu/i);
  expect(prompt).toMatch(/guest.*sitting.*300.*400.*80.*layer 2.*Sip tea/i);
  expect(f.submitted()[0]).toEqual(f.basis);
  const sheet = f.submitted()[inputs.findIndex(input => input.role.startsWith('Character Reference:'))];
  const pixel = async (left: number) => [...await sharp(sheet).extract({ left, top: 600, width: 1, height: 1 }).removeAlpha().raw().toBuffer()];
  expect(await pixel(600)).toEqual([255, 0, 0]);
  expect(await pixel(1800)).toEqual([0, 255, 0]);
});

it('uses the committed position and size when revising published Panel Detail', async () => {
  const f = await fixture();
  writeFileSync(join(f.dir, '00_background_and_character.png'), f.background);
  expect(await f.start('advanced', { context: '1', tweak: 'Add warmer lighting' })).toMatchObject({ status: 303 });
  const { promptReview } = await f.state('awaiting_prompt_review');
  const { request } = promptReview!;
  expect(readFileSync(request.inputs[0].path).equals(f.basis)).toBe(true);
  expect(request.inputs.some(input => input.role.includes('previous image'))).toBe(true);
  expect(request.prompt).toMatch(/# Scope\n[^\n]*Anonymous placements[^\n]*position and on-screen size/i);
  expect(request.prompt).toMatch(/Read the menu[^]*Sip tea[^]*Add warmer lighting/);
  expect(await f.submit(request.revision)).toMatchObject({ status: 303 });
  await f.state('succeeded');
});

it.each(['instructions', 'replaced artwork', 'removed artwork'])('rejects a reviewed request after %s changes', async change => {
  const f = await fixture();
  await f.start();
  const job = await f.state('awaiting_prompt_review');
  if (change === 'instructions') f.commit('Check the clock');
  if (change === 'replaced artwork') writeFileSync(f.sitting, await image('yellow'));
  if (change === 'removed artwork') rmSync(f.sitting);
  const result = await f.submit(job.promptReview!.request.revision);
  expect(result.status).toBe(409);
  expect(String(result.body)).toMatch(change === 'removed artwork' ? /Place Characters.*recommit/i : /changed.*prepare a new image request/i);
  expect(f.launcher.generated).toHaveLength(0);
});

it('reports a missing committed cutout during preparation and lets pose-only records proceed', async () => {
  const f = await fixture();
  rmSync(f.standing);
  await f.start();
  const failed = await f.state('failed');
  expect(failed.error).toMatch(/guest.*standing.*Place Characters.*recommit/i);
  writeFileSync(f.record, JSON.stringify({ source: 'room.png', positions: [{ id: 'pose', anchor: { x: 20, y: 30 } }] }));
  await f.start();
  const { promptReview } = await f.state('awaiting_prompt_review');
  expect(promptReview!.request.prompt).not.toContain('Anonymous placements');
  expect(readFileSync(promptReview!.request.inputs[0].path)).toEqual(f.basis);
});
