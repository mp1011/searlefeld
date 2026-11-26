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

import { withPreparedPrompt, submitPreparedPrompt } from './promptReviewAgent';
const roots: string[] = [];
afterEach(() => roots.splice(0).forEach(r => rmSync(r, { recursive: true, force: true })));
const waitReview = async (jobs: EditorJobs) => {
  await submitPreparedPrompt(jobs, '000_test');
  for (let i = 0; i < 400 && jobs.get('000_test').state === 'running'; i++) await new Promise(r => setTimeout(r, 5));
  return jobs.get('000_test');
};
async function fixture(cast = false) {
  const root = mkdtempSync(join(tmpdir(), 'editor-review-')); roots.push(root);
  const dir = join(root, 'comic_src/000_test'); mkdirSync(dir, { recursive: true });
  const red = await sharp({ create: { width: 2400, height: 2400, channels: 3, background: 'red' } }).png().toBuffer();
  const blue = await sharp({ create: { width: 2400, height: 2400, channels: 3, background: 'blue' } }).png().toBuffer();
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
  return { root, dir, red, blue, jobs: new EditorJobs(root, withPreparedPrompt(codex as never)), codex, calls };
}
const form = (dir: string) => new URLSearchParams({ panel: '1', revision: revision(readFileSync(join(dir, 'panels.json'), 'utf8')) }).toString();
const status = (dir: string) => readFileSync(join(dir, 'status.json'), 'utf8');

it('saves a regenerated character scene immediately, keeps the previous one and returns to the editor', async () => {
  const { dir, red, blue, jobs } = await fixture();
  writeFileSync(join(dir, '00_background.png'), blue);
  writeFileSync(join(dir, '00_background_and_character.png'), red);
  writeFileSync(join(dir, 'status.json'), JSON.stringify({ stage: 5, completed: [3, 4], accepted: { '3': [0], '4': [0], '5': [0] } }));
  const approvals = status(dir);
  routeActions(jobs, 'POST', '/comics/000_test/character', form(dir));
  const job = await waitReview(jobs);
  expect(job).toMatchObject({ state: 'succeeded', resolution: 'accepted' });
  expect(readFileSync(join(dir, '00_background_and_character.png'))).toEqual(blue);
  expect(readFileSync(join(dir, '00_background_and_character_previous.png'))).toEqual(red);
  expect(existsSync(join(dir, '.candidates/character-1'))).toBe(false);
  expect(status(dir)).toBe(approvals);
  const res = routeActions(jobs, 'GET', '/jobs/000_test');
  expect(res.status).toBe(303); expect(res.location).toBe('/comics/000_test?panel=1&stage=5');
  const page = String(routeEditor(jobs.root, '/comics/000_test?panel=1&stage=5').body);
  expect(page).not.toContain('/accept"'); expect(page).not.toContain('/reject"');
  expect(page).not.toContain('Tweak Image');
});

it.each([true, false])('publishes a character scene (cast=%s) and speech immediately', async cast => {
  const { dir, blue, jobs } = await fixture(cast);
  writeFileSync(join(dir, '00_background.png'), blue);
  routeActions(jobs, 'POST', '/comics/000_test/character', form(dir));
  expect((await waitReview(jobs)).state).toBe('succeeded');
  expect(readFileSync(join(dir, '00_background_and_character.png'))).toEqual(blue);
  expect(await validCharacter(dir, 0)).toBe(true);
  routeActions(jobs, 'POST', '/comics/000_test/speech', form(dir));
  expect((await waitReview(jobs)).state).toBe('succeeded');
  expect(existsSync(join(dir, '00_background_character_speech.png'))).toBe(true);
});

it('shows a running panel job inside the comic editor with the Compare pane, keeping the query across redirects', async () => {
  const { jobs } = await fixture();
  routeActions(jobs, 'POST', '/comics/000_test/character', form(join(jobs.root, 'comic_src/000_test')));
  const running = routeActions(jobs, 'GET', '/jobs/000_test?compare=background');
  expect(String(running.body)).toContain('aria-label="Comparison"');
  expect(String(running.body)).toContain('aria-label="Panels"');
  expect(String(running.body)).toContain('class="spinner"');
  expect(routeActions(jobs, 'GET', '/comics/000_test?compare=background&panel=1&stage=5').location).toBe('/jobs/000_test?compare=background&panel=1&stage=5');
  await waitReview(jobs);
  expect(routeActions(jobs, 'GET', '/jobs/000_test?full=1&compare=background').status).toBe(303);
});
