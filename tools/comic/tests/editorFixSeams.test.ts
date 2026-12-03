import { afterEach, expect, it } from 'vitest';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import sharp from 'sharp';
import { panelsTemplate } from '../panels';
import { EditorJobs } from '../editor/jobs';
import { routeActions } from '../editor/actions';
import { revision } from '../editor/panelEditor';
import { SEAM_MARGIN } from '../editor/tweak';
import { withPreparedPrompt } from './promptReviewAgent';

const roots: string[] = [];
afterEach(() => roots.splice(0).forEach(r => rmSync(r, { recursive: true, force: true })));
const solid = (colour: string, size = 400) => sharp({ create: { width: size, height: size, channels: 3, background: colour } }).png().toBuffer();
async function at(path: string, x: number, y: number) {
  const { data, info } = await sharp(path).raw().toBuffer({ resolveWithObject: true });
  const i = (y * info.width + x) * info.channels; return Array.from(data.subarray(i, i + 3));
}
const box = { x: '100', y: '100', width: '200', height: '150' };

/** The first agent call (region edit) writes blue; later calls write green, or fail when `failSeams` is set. */
async function fixture() {
  const root = mkdtempSync(join(tmpdir(), 'editor-seams-')); roots.push(root);
  const dir = join(root, 'comic_src/000_test'); mkdirSync(dir, { recursive: true });
  const panels = panelsTemplate('scene.md');
  panels.panels = [{ ...panels.panels[0], width: 100, height: 100, row: 0, column: 0, background: { mode: 'generate', description: 'A room' }, characters: [] }];
  const text = JSON.stringify(panels);
  writeFileSync(join(dir, 'panels.json'), text);
  writeFileSync(join(dir, 'status.json'), JSON.stringify({ stage: 6, completed: [3, 4, 5], accepted: { '3': [0], '4': [0], '5': [0] } }));
  writeFileSync(join(dir, '00_background_and_character.png'), await solid('red'));
  writeFileSync(join(dir, '00_background.png'), await solid('red'));
  const calls: string[] = []; const state = { failSeams: false };
  const codex = { runInteractive: async () => { throw new Error('interactive'); }, runNonInteractive: async (_: string, prompt: string) => {
    calls.push(prompt);
    if (calls.length > 1 && state.failSeams) return { exitCode: 1, output: 'boom' };
    writeFileSync(/Store the result as a PNG in (.+.png)/.exec(prompt)![1], await solid(calls.length === 1 ? 'blue' : 'lime'));
    return { exitCode: 0, output: '' };
  } };
  const jobs = new EditorJobs(root, withPreparedPrompt(codex as never));
  const idle = async () => { for (let i = 0; i < 400 && (jobs.get('000_test').tweaking || jobs.get('000_test').state === 'running'); i++) await new Promise(r => setTimeout(r, 5)); };
  /** Waits for the prepared review, explicitly submits it, then waits for the generation to finish. */
  const settle = async () => {
    await idle();
    const job = jobs.get('000_test');
    if (job.state === 'awaiting_prompt_review') { jobs.submitPromptReview('000_test', job.promptReview!.request.revision); await idle(); }
  };
  routeActions(jobs, 'POST', '/comics/000_test/region', new URLSearchParams({ panel: '1', revision: revision(text), generator: 'character', request: 'add a window', ...box }).toString());
  await settle();
  const held = () => join(jobs.candidatePath(jobs.get('000_test')), '00_background_and_character.png');
  return { root, dir, jobs, calls, state, settle, held };
}

it('rewrites only the seam band, with an automatic prompt and no user text', async () => {
  const { jobs, calls, settle, held } = await fixture();
  expect(routeActions(jobs, 'POST', '/jobs/000_test/seams').status).toBe(303);
  await settle();
  const prompt = calls[1];
  for (const text of ['.seams-input.png', '100', '150', '200']) expect(prompt).toContain(text);
  expect(prompt).not.toContain('add a window');
  expect(jobs.get('000_test').error).toBeUndefined();
  const m = SEAM_MARGIN;
  for (const [x, y, c] of [
    [100, 100, [0, 255, 0]], [150, 100 + m - 1, [0, 255, 0]], [100 - m, 200, [0, 255, 0]], [299 + m, 200, [0, 255, 0]], [200, 249 + m, [0, 255, 0]],
    [150, 150, [0, 0, 255]], [100 + m, 100 + m, [0, 0, 255]], [299 - m, 249 - m, [0, 0, 255]],
    [100 - m - 1, 200, [255, 0, 0]], [300 + m, 200, [255, 0, 0]], [200, 100 - m - 1, [255, 0, 0]], [200, 250 + m, [255, 0, 0]], [0, 0, [255, 0, 0]], [399, 399, [255, 0, 0]],
  ] as const) expect(await at(held(), x, y), `${x},${y}`).toEqual(c);
});

it('can run twice and Accept publishes the latest candidate', async () => {
  const { dir, jobs, calls, settle, held } = await fixture();
  for (let i = 0; i < 2; i++) { routeActions(jobs, 'POST', '/jobs/000_test/seams'); await settle(); expect(jobs.get('000_test').error).toBeUndefined(); }
  expect(calls).toHaveLength(3); // the region edit plus one separately reviewed generation per seam fix
  expect(jobs.get('000_test').prompts!.filter(p => p.label === 'Prepare image prompt')).toHaveLength(3);
  const latest = readFileSync(held());
  await jobs.accept('000_test');
  expect(readFileSync(join(dir, '00_background_and_character.png')).equals(latest)).toBe(true);
});

it('keeps the candidate and shows the error when the agent fails, still offering Fix Seams', async () => {
  const { jobs, state, settle, held } = await fixture();
  const before = readFileSync(held()); state.failSeams = true;
  routeActions(jobs, 'POST', '/jobs/000_test/seams'); await settle();
  expect(readFileSync(held()).equals(before)).toBe(true);
  const page = String(routeActions(jobs, 'GET', '/jobs/000_test').body);
  expect(page).toContain('Fix Seams failed'); expect(page).toContain('/jobs/000_test/seams');
});

it('reject after seam fixes keeps the original and returns to region drawing', async () => {
  const { dir, jobs, settle } = await fixture();
  routeActions(jobs, 'POST', '/jobs/000_test/seams'); await settle();
  expect(routeActions(jobs, 'POST', '/jobs/000_test/reject').location).toContain('region=1');
  expect(await at(join(dir, '00_background_and_character.png'), 150, 150)).toEqual([255, 0, 0]);
});

it('is not offered for a normal held candidate', async () => {
  const { jobs, settle } = await fixture();
  routeActions(jobs, 'POST', '/jobs/000_test/reject');
  routeActions(jobs, 'POST', '/comics/000_test/tweak', new URLSearchParams({ panel: '1', generator: 'character', request: 'tweak it' }).toString());
  await settle();
  expect(String(routeActions(jobs, 'GET', '/jobs/000_test').body)).not.toContain('Fix Seams');
  expect(routeActions(jobs, 'POST', '/jobs/000_test/seams').status).toBe(400);
});
