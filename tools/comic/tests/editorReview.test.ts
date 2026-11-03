import { afterEach, expect, it } from 'vitest';
import { existsSync, mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import sharp from 'sharp';
import { panelsTemplate } from '../panels';
import { EditorJobs } from '../editor/jobs';
import { routeActions } from '../editor/actions';
import { revision } from '../editor/panelEditor';
import { routeEditor } from '../editor/app';
import { validCharacter } from '../characterValidity';

const roots: string[] = [];
afterEach(() => roots.splice(0).forEach(r => rmSync(r, { recursive: true, force: true })));
const waitReview = async (jobs: EditorJobs) => {
  for (let i = 0; i < 400 && jobs.get('000_test').state === 'running'; i++) await new Promise(r => setTimeout(r, 5));
  return jobs.get('000_test');
};
async function fixture(cast = false) {
  const root = mkdtempSync(join(tmpdir(), 'editor-review-')); roots.push(root);
  const dir = join(root, 'comic_src/000_test'); mkdirSync(dir, { recursive: true });
  const red = await sharp({ create: { width: 800, height: 800, channels: 3, background: 'red' } }).png().toBuffer();
  const blue = await sharp({ create: { width: 800, height: 800, channels: 3, background: 'blue' } }).png().toBuffer();
  const panels = panelsTemplate('scene.md');
  panels.panels = [{ ...panels.panels[0], width: 100, height: 100, row: 0, column: 0, background: { mode: 'generate', description: 'A room' }, characters: cast ? [{ character: 'Guest', action: 'standing', mood: 'happy', dialogue: '' }] : [] }];
  writeFileSync(join(dir, 'panels.json'), JSON.stringify(panels));
  writeFileSync(join(dir, 'status.json'), JSON.stringify({ stage: 4, completed: [3], accepted: { '3': [0], '4': [0], '5': [0] } }));
  writeFileSync(join(dir, '00_background.png'), red);
  const calls: string[] = [];
  const codex = { runInteractive: async () => { throw new Error('interactive'); }, runNonInteractive: async (_: string, prompt: string) => {
    calls.push(prompt);
    const target = /Store the result as a PNG in (.+?)\.?$/m.exec(prompt)?.[1] ?? /(\S*_background\.png)/.exec(prompt)![1];
    writeFileSync(target, blue);
    return { exitCode: 0, output: '' };
  } };
  return { root, dir, red, blue, jobs: new EditorJobs(root, codex), codex, calls };
}
const form = (dir: string) => new URLSearchParams({ panel: '1', revision: revision(readFileSync(join(dir, 'panels.json'), 'utf8')) }).toString();
const status = (dir: string) => readFileSync(join(dir, 'status.json'), 'utf8');

it('holds a background candidate, shows it with Accept/Reject, and publishes only on Accept', async () => {
  const { dir, red, blue, jobs, codex } = await fixture();
  const approvals = status(dir);
  routeActions(jobs, 'POST', '/comics/000_test/background', form(dir));
  const job = await waitReview(jobs);
  expect(job.state).toBe('awaiting_review');
  expect(readFileSync(join(dir, '00_background.png'))).toEqual(red);
  const page = String(routeActions(jobs, 'GET', '/jobs/000_test').body);
  expect(page).toContain('/accept"'); expect(page).toContain('/reject"');
  const src = /<img id="candidate-image" src="([^"?]+)/.exec(page)![1];
  expect(routeEditor(jobs.root, src).body).toEqual(blue);
  expect(() => jobs.background('000_test', 1)).toThrow(/busy/i);
  // Held across a restart.
  const reopened = new EditorJobs(jobs.root, codex);
  expect(reopened.get('000_test').state).toBe('awaiting_review');
  const res = routeActions(reopened, 'POST', '/jobs/000_test/accept');
  expect(res.status).toBe(303); expect(res.location).toBe('/comics/000_test?panel=1&stage=4');
  expect(readFileSync(join(dir, '00_background.png'))).toEqual(blue);
  expect(existsSync(join(dir, '.candidates/background-1'))).toBe(false);
  expect(status(dir)).toBe(approvals);
  expect(routeActions(reopened, 'POST', '/jobs/000_test/accept').status).toBe(303);
  expect(reopened.get('000_test')).toMatchObject({ state: 'succeeded', resolution: 'accepted' });
  expect(readFileSync(join(dir, '00_background.png'))).toEqual(blue);
});

it('Reject discards the candidate, keeps the artifact and approvals, and allows a new generation', async () => {
  const { dir, red, jobs, calls } = await fixture();
  const approvals = status(dir);
  routeActions(jobs, 'POST', '/comics/000_test/background', form(dir));
  await waitReview(jobs);
  const res = routeActions(jobs, 'POST', '/jobs/000_test/reject');
  expect(res.status).toBe(303); expect(res.location).toContain('/comics/000_test');
  expect(routeActions(jobs, 'POST', '/jobs/000_test/reject').status).toBe(303);
  expect(readFileSync(join(dir, '00_background.png'))).toEqual(red);
  expect(existsSync(join(dir, '.candidates/background-1'))).toBe(false);
  expect(status(dir)).toBe(approvals);
  expect(jobs.get('000_test').resolution).toBe('rejected');
  routeActions(jobs, 'POST', '/comics/000_test/background', form(dir));
  expect((await waitReview(jobs)).state).toBe('awaiting_review');
  expect(calls).toHaveLength(2);
});

it('refuses to publish when panels.json changed after generation', async () => {
  const { dir, red, jobs } = await fixture();
  routeActions(jobs, 'POST', '/comics/000_test/background', form(dir));
  await waitReview(jobs);
  writeFileSync(join(dir, 'panels.json'), readFileSync(join(dir, 'panels.json'), 'utf8').replace('A room', 'Other room'));
  const res = routeActions(jobs, 'POST', '/jobs/000_test/accept');
  expect(res.status).toBe(409); expect(String(res.body)).toContain('panels.json changed');
  expect(readFileSync(join(dir, '00_background.png'))).toEqual(red);
  expect(jobs.get('000_test').state).toBe('awaiting_review');
  expect(routeActions(jobs, 'POST', '/jobs/000_test/reject').status).toBe(303);
});

it.each([true, false])('holds and publishes a character scene (cast=%s), then holds speech', async cast => {
  const { dir, blue, jobs } = await fixture(cast);
  const panel = JSON.parse(readFileSync(join(dir, 'panels.json'), 'utf8')).panels[0];
  writeFileSync(join(dir, '00_background.png'), blue);
  routeActions(jobs, 'POST', '/comics/000_test/character', form(dir));
  expect((await waitReview(jobs)).state).toBe('awaiting_review');
  expect(existsSync(join(dir, '00_background_and_character.png'))).toBe(false);
  routeActions(jobs, 'POST', '/jobs/000_test/accept');
  expect(readFileSync(join(dir, '00_background_and_character.png'))).toEqual(blue);
  expect(await validCharacter(dir, 0)).toBe(true);
  routeActions(jobs, 'POST', '/comics/000_test/speech', form(dir));
  expect((await waitReview(jobs)).state).toBe('awaiting_review');
  expect(existsSync(join(dir, '00_background_character_speech.png'))).toBe(false);
  routeActions(jobs, 'POST', '/jobs/000_test/reject');
  expect(existsSync(join(dir, '00_background_character_speech.png'))).toBe(false);
  routeActions(jobs, 'POST', '/comics/000_test/speech', form(dir));
  await waitReview(jobs);
  routeActions(jobs, 'POST', '/jobs/000_test/accept');
  expect(existsSync(join(dir, '00_background_character_speech.png'))).toBe(true);
});

it('shows a panel job inside the comic editor with the Compare pane, keeping the query across redirects', async () => {
  const { jobs } = await fixture();
  routeActions(jobs, 'POST', '/comics/000_test/background', form(join(jobs.root, 'comic_src/000_test')));
  const running = routeActions(jobs, 'GET', '/jobs/000_test?compare=background');
  expect(String(running.body)).toContain('aria-label="Comparison"');
  expect(String(running.body)).toContain('aria-label="Panels"');
  expect(String(running.body)).toContain('class="spinner"');
  expect(routeActions(jobs, 'GET', '/comics/000_test?compare=background&panel=1&stage=4').location).toBe('/jobs/000_test?compare=background&panel=1&stage=4');
  await waitReview(jobs);
  const review = String(routeActions(jobs, 'GET', '/jobs/000_test?full=1&compare=background').body);
  expect(review).toContain('aria-label="Comparison"');
  expect(review).toContain('/accept"'); expect(review).toContain('/reject"'); expect(review).toContain('/tweak"');
  // Full-size comparison pits the candidate against the reference.
  expect(/id="full-panel"[^>]*src="[^"]*\.candidates/.test(review)).toBe(true);
});

it('passes optional extra instructions to the agent prompt and shows the field on the generate form', async () => {
  const { dir, jobs, calls } = await fixture();
  expect(String(routeEditor(jobs.root, '/comics/000_test?panel=1&stage=4').body)).toContain('name="instructions"');
  routeActions(jobs, 'POST', '/comics/000_test/background', `${form(dir)}&instructions=${encodeURIComponent('make the lamp "warm"')}`);
  await waitReview(jobs);
  expect(calls[0]).toContain('ADDITIONAL USER INSTRUCTIONS');
  expect(calls[0]).toContain(JSON.stringify('make the lamp "warm"'));
  expect(jobs.get('000_test').prompts![0].text).toContain('make the lamp');
  routeActions(jobs, 'POST', '/jobs/000_test/reject');
  routeActions(jobs, 'POST', '/comics/000_test/background', form(dir));
  await waitReview(jobs);
  expect(calls[1]).not.toContain('ADDITIONAL USER INSTRUCTIONS');
});
