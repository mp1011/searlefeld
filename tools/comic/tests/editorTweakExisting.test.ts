import { afterEach, expect, it } from 'vitest';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import sharp from 'sharp';
import { panelsTemplate } from '../panels';
import { EditorJobs } from '../editor/jobs';
import { routeActions } from '../editor/actions';
import { revision } from '../editor/panelEditor';
import { routeEditor } from '../editor/app';

import { withPreparedPrompt, submitPreparedPrompt } from './promptReviewAgent';
const roots: string[] = [];
afterEach(() => roots.splice(0).forEach(r => rmSync(r, { recursive: true, force: true })));
const solid = (colour: string, size = 800) => sharp({ create: { width: size, height: size, channels: 3, background: colour } }).png().toBuffer();
const pixel = async (path: string) => Array.from((await sharp(path).raw().toBuffer()).subarray(0, 3));

async function fixture(withImage: boolean, outputSize = 800) {
  const root = mkdtempSync(join(tmpdir(), 'editor-tweak-')); roots.push(root);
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
    writeFileSync(/Store the result as a PNG in (.+)\.$/m.exec(prompt)![1], await solid('blue', outputSize));
    return { exitCode: 0, output: '' };
  } };
  const jobs = new EditorJobs(root, withPreparedPrompt(codex as never));
  const body = (request: string) => new URLSearchParams({ panel: '1', revision: revision(text), generator: 'character', request }).toString();
  const settle = async () => { for (let i = 0; i < 400 && (jobs.get('000_test').tweaking || jobs.get('000_test').state === 'running'); i++) await new Promise(r => setTimeout(r, 5)); };
  const submit = async () => { await expect.poll(() => jobs.get('000_test').state).toBe('awaiting_prompt_review'); jobs.submitPromptReview('000_test', jobs.get('000_test').promptReview!.request.revision); await settle(); };
  return { root, dir, jobs, calls, body, settle, submit };
}

it('offers no Tweak Image control on the Character stage, with or without an image', async () => {
  for (const withImage of [false, true]) {
    const html = String((routeEditor((await fixture(withImage)).root, '/comics/000_test?panel=1&stage=5')).body);
    expect(html).not.toContain('Tweak Image'); expect(html).not.toContain('/comics/000_test/tweak');
  }
});

it('rejects an empty tweak request without starting a job', async () => {
  const { jobs, body, calls } = await fixture(true);
  const response = routeActions(jobs, 'POST', '/comics/000_test/tweak', body('   '));
  expect(response.status).toBeGreaterThanOrEqual(400); expect(response.status).toBeLessThan(500);
  expect(jobs.list()).toHaveLength(0); expect(calls).toHaveLength(0);
});

it('rejects a tweak when there is no image', async () => {
  const { jobs, body } = await fixture(false);
  expect(routeActions(jobs, 'POST', '/comics/000_test/tweak', body('warmer')).status).toBe(409);
  expect(jobs.list()).toHaveLength(0);
});

it('saves the tweaked image immediately and keeps the previous one', async () => {
  const { dir, jobs, body, calls, settle, submit } = await fixture(true);
  const response = routeActions(jobs, 'POST', '/comics/000_test/tweak', body('make the lamp warmer'));
  expect(response.status).toBe(303);
  await settle(); await submit();
  expect(JSON.parse(/ATTACH: (.+)/.exec(calls[0])![1])[0].role).toBe('previous image');
  expect(calls[0]).toContain('# Revision');
  expect(calls[0]).toContain('# User Instruction\nmake the lamp warmer');
  expect(calls[0]).not.toContain(JSON.stringify('make the lamp warmer'));
  expect(jobs.get('000_test').state).toBe('succeeded');
  expect(await pixel(join(dir, '00_background_and_character.png'))).toEqual([0, 0, 255]);
  expect(await pixel(join(dir, '00_background_and_character_previous.png'))).toEqual([255, 0, 0]);
});

it('reports a size mismatch and leaves files unchanged', async () => {
  const { dir, jobs, body, settle, submit } = await fixture(true, 400);
  routeActions(jobs, 'POST', '/comics/000_test/tweak', body('warmer'));
  await settle(); await submit();
  expect(jobs.get('000_test')).toMatchObject({ state: 'awaiting_review' });
  expect(jobs.get('000_test').error).toContain('400x400');
  expect(await pixel(join(dir, '00_background_and_character.png'))).toEqual([255, 0, 0]);
  expect(existsSync(join(dir, '00_background_and_character_previous.png'))).toBe(false);
  expect(readFileSync(join(dir, '00_background_and_character.png')).length).toBeGreaterThan(0);
});
