import { afterEach, expect, it } from 'vitest';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import sharp from 'sharp';
import { panelsTemplate } from '../panels';
import { EditorJobs } from '../editor/jobs';
import { routeActions } from '../editor/actions';
import { readStatus } from '../status';
import { reviewCodex } from './sketchReviewCodex';

/**
 * Preview sketches go through real action routes with a recording launcher: every panel is its own prepared,
 * reviewed and explicitly submitted request, and nothing is published until every panel has been generated.
 */
const roots: string[] = [];
afterEach(() => roots.splice(0).forEach(r => rmSync(r, { recursive: true, force: true })));
const solid = (colour: string) => sharp({ create: { width: 40, height: 40, channels: 3, background: colour } }).png().toBuffer();
const ID = '000_test';

async function fixture() {
  const root = mkdtempSync(join(tmpdir(), 'editor-fullsketch-')); roots.push(root);
  const dir = join(root, 'comic_src/000_test'); mkdirSync(dir, { recursive: true });
  const data = panelsTemplate('scene.md');
  data.panels = [0, 1].map(column => ({ ...data.panels[0], width: 50, height: 100, row: 0, column,
    background: { mode: 'generate' as const, description: `Room ${column}` }, characters: [{ character: 'Roko', action: 'sits', mood: 'calm', dialogue: `Line ${column}` }] }));
  writeFileSync(join(dir, 'panels.json'), JSON.stringify(data));
  const status = JSON.stringify({ stage: 3, completed: [1, 2] });
  writeFileSync(join(dir, 'status.json'), status);
  writeFileSync(join(dir, 'comic_full.png'), 'real');
  const state = { fail: false };
  const { codex, prepared, generated } = reviewCodex(() => solid('green'), state);
  const jobs = new EditorJobs(root, codex as never);
  const idle = async () => { for (let i = 0; i < 400 && jobs.get(ID).state === 'running'; i++) await new Promise(r => setTimeout(r, 5)); };
  const review = () => jobs.get(ID).promptReview!;
  const submit = async (edits: Record<string, string> = {}) => {
    const form = new URLSearchParams({ revision: review().request.revision, prompt: review().request.prompt, options: '{}', unresolved: '' });
    for (const i of review().request.inputs) { form.append('path', i.path); form.append('role', i.role); }
    for (const [k, v] of Object.entries(edits)) form.set(k, v);
    const result = routeActions(jobs, 'POST', `/jobs/${ID}/prompt/submit`, form.toString());
    await idle();
    return result;
  };
  const settle = async () => { await idle(); while (jobs.get(ID).state === 'awaiting_prompt_review') await submit(); };
  return { root, dir, jobs, prepared, generated, state, settle, idle, review, submit, status };
}

it('offers the button on the Full Comic page even before approval', async () => {
  const { jobs } = await fixture();
  const html = String(routeActions(jobs, 'GET', '/comics/000_test?stage=7').body);
  expect(html).toContain('Generate Preview Sketch');
  expect(html).toContain('/comics/000_test/preview-sketch');
});

it('sketches every panel (all stages), stitches a preview, and leaves real artifacts and status alone', async () => {
  const f = await fixture();
  expect(routeActions(f.jobs, 'POST', '/comics/000_test/preview-sketch').status).toBe(303);
  await f.idle();
  expect(f.generated).toHaveLength(0); // Preparation never generates.
  await f.settle();
  expect(f.jobs.get(ID).state).toBe('succeeded');
  expect(f.generated).toHaveLength(2);
  expect(f.generated[0].prompt).toContain('Room 0'); expect(f.generated[0].prompt).toContain('Line 0');
  expect(f.generated[1].prompt).toContain('Room 1');
  const preview = await sharp(readFileSync(join(f.dir, 'comic_preview_sketch.png'))).metadata();
  expect(preview.width).toBeGreaterThan(0);
  expect(readFileSync(join(f.dir, 'comic_full.png'), 'utf8')).toBe('real');
  expect(existsSync(join(f.dir, '00_background_character_speech.png'))).toBe(false);
  expect(readFileSync(join(f.dir, 'status.json'), 'utf8')).toBe(f.status);
  expect(readStatus(f.dir).completed).not.toContain(7);
  expect(existsSync(join(f.dir, '.candidates', 'preview-sketch'))).toBe(false);
  expect(String(routeActions(f.jobs, 'GET', '/comics/000_test?stage=7').body)).toContain('comic_preview_sketch.png');
});

it('reviews each panel separately; edits reach generation unchanged and nothing publishes early', async () => {
  const f = await fixture();
  routeActions(f.jobs, 'POST', '/comics/000_test/preview-sketch');
  await f.idle();
  expect(f.prepared).toHaveLength(1);
  expect(f.review().request.prompt).toContain('Room 0');
  const edited = `${f.review().request.prompt}\nDraw it extra rough.`;
  const first = f.review().request.revision;
  await f.submit({ prompt: edited }); // A changed review is saved for another look, not generated.
  expect(f.generated).toHaveLength(0);
  expect(f.review().request.revision).not.toBe(first);
  await f.submit();
  expect(f.generated).toHaveLength(1);
  expect(f.generated[0].prompt).toBe(edited);
  expect(f.jobs.get(ID).state).toBe('awaiting_prompt_review'); // Panel two awaits its own review.
  expect(f.prepared).toHaveLength(2);
  expect(f.review().request.prompt).toContain('Room 1');
  expect(existsSync(join(f.dir, '00_preview_sketch.png'))).toBe(false);
  expect(existsSync(join(f.dir, 'comic_preview_sketch.png'))).toBe(false);
  await f.submit();
  expect(f.generated).toHaveLength(2);
  expect(f.jobs.get(ID).state).toBe('succeeded');
  expect(existsSync(join(f.dir, '00_preview_sketch.png'))).toBe(true);
  expect(existsSync(join(f.dir, '01_preview_sketch.png'))).toBe(true);
});

it('rejects a stale revision without a second generation', async () => {
  const f = await fixture();
  routeActions(f.jobs, 'POST', '/comics/000_test/preview-sketch');
  await f.idle();
  const stale = f.review().request.revision;
  await f.submit();
  const again = routeActions(f.jobs, 'POST', `/jobs/${ID}/prompt/submit`, new URLSearchParams({ revision: stale }).toString());
  expect(again.status).toBe(409);
  expect(f.generated).toHaveLength(1);
});

it('cancel and failure keep published preview files and clean the temporary panels', async () => {
  const f = await fixture();
  writeFileSync(join(f.dir, '00_preview_sketch.png'), 'old0'); writeFileSync(join(f.dir, 'comic_preview_sketch.png'), 'oldfull');
  routeActions(f.jobs, 'POST', '/comics/000_test/preview-sketch');
  await f.idle(); await f.submit();
  expect(existsSync(join(f.dir, '.candidates', 'preview-sketch', '00_preview_sketch.png'))).toBe(true);
  const cancel = routeActions(f.jobs, 'POST', `/jobs/${ID}/prompt/cancel`, new URLSearchParams({ revision: f.review().request.revision }).toString());
  expect(cancel.status).toBe(303);
  expect(existsSync(join(f.dir, '.candidates', 'preview-sketch'))).toBe(false);
  expect(readFileSync(join(f.dir, '00_preview_sketch.png'), 'utf8')).toBe('old0');
  expect(readFileSync(join(f.dir, 'comic_preview_sketch.png'), 'utf8')).toBe('oldfull');
  expect(f.jobs.get(ID).state).toBe('succeeded');
  routeActions(f.jobs, 'POST', '/comics/000_test/preview-sketch');
  await f.idle(); f.state.fail = true; await f.submit();
  expect(f.jobs.get(ID).state).toBe('failed');
  expect(readFileSync(join(f.dir, '00_preview_sketch.png'), 'utf8')).toBe('old0');
  expect(readFileSync(join(f.dir, 'comic_preview_sketch.png'), 'utf8')).toBe('oldfull');
  expect(existsSync(join(f.dir, '.candidates', 'preview-sketch'))).toBe(false);
});

it('a restart never auto-submits a pending panel review', async () => {
  const f = await fixture();
  routeActions(f.jobs, 'POST', '/comics/000_test/preview-sketch');
  await f.idle();
  const again = new EditorJobs(f.root, f.jobs.codex);
  expect(again.get(ID).state).toBe('awaiting_prompt_review');
  expect(f.generated).toHaveLength(0);
});

it('a changed source after preparation is rejected before generation', async () => {
  const f = await fixture();
  routeActions(f.jobs, 'POST', '/comics/000_test/preview-sketch');
  await f.idle();
  writeFileSync(join(f.dir, 'panels.json'), readFileSync(join(f.dir, 'panels.json'), 'utf8').replace('Room 0', 'Room zero'));
  expect((await f.submit()).status).toBe(409);
  expect(f.generated).toHaveLength(0);
});

it('fails without writing a preview when a panel sketch fails', async () => {
  const f = await fixture();
  f.state.fail = true;
  routeActions(f.jobs, 'POST', '/comics/000_test/preview-sketch');
  await f.settle();
  expect(f.jobs.get(ID).state).toBe('failed');
  expect(existsSync(join(f.dir, 'comic_preview_sketch.png'))).toBe(false);
});
