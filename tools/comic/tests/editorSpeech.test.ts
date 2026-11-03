import { settle } from './editorAccept';
import { createHash } from 'node:crypto';
import { afterEach, expect, it } from 'vitest';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import sharp from 'sharp';
import { panelsTemplate } from '../panels';
import { EditorJobs } from '../editor/jobs';
import { routeActions } from '../editor/actions';
import { revision } from '../editor/panelEditor';
import { sceneRecord } from '../uiCharacter';
import { fileDigest } from '../fsutil';
import { readStatus } from '../status';
const roots: string[] = [];
afterEach(() => roots.splice(0).forEach(r => rmSync(r, { recursive: true, force: true })));
async function fixture(silent = false) {
  const root = mkdtempSync(join(tmpdir(), 'editor-speech-')); roots.push(root);
  const dir = join(root, 'comic_src/000_test'); mkdirSync(dir, { recursive: true });
  const panels = panelsTemplate('scene.md');
  panels.panels = [{ ...panels.panels[0], width: 100, height: 100, row: 0, column: 0, characters: silent ? [] : [
    { character: 'Second', action: '', mood: '', dialogue: 'First line' },
    { character: 'First', action: '', mood: '', dialogue: 'Second line' },
  ] }];
  const text = JSON.stringify(panels); writeFileSync(join(dir, 'panels.json'), text);
  writeFileSync(join(dir, 'status.json'), JSON.stringify({ stage: 6, completed: [3, 4, 5], accepted: { '3': [0], '4': [0], '5': [0] } }));
  const bg = await sharp({ create: { width: 800, height: 800, channels: 3, background: 'red' } }).png().toBuffer();
  writeFileSync(join(dir, '00_background_and_character.png'), bg);
  writeFileSync(join(dir, sceneRecord(0)), JSON.stringify({ mode: 'ui-full-scene', digest: fileDigest(join(dir, '00_background_and_character.png')) }));
  writeFileSync(join(dir, 'comic_full.png'), 'keep');
  const form = new URLSearchParams({ panel: '1', stage: '6', revision: revision(text) }).toString();
  return { root, dir, bg, form };
}
it.each([false, true])('generates and approves speech (silent=%s)', async silent => {
  const { root, dir, bg, form } = await fixture(silent);
  let calls = 0;
  const jobs = new EditorJobs(root, { runInteractive: async () => { throw new Error('interactive'); }, runNonInteractive: async (_, prompt) => {
    calls++;
    expect(prompt.indexOf('Second: "First line"')).toBeLessThan(prompt.indexOf('First: "Second line"'));
    const layer = await sharp({ create: { width: 800, height: 800, channels: 3, background: '#FF00FF' } }).composite([{ input: await sharp({ create: { width: 10, height: 10, channels: 3, background: 'white' } }).png().toBuffer(), left: 0, top: 0 }]).png().toBuffer();
    writeFileSync(/Store the result as a PNG in (.+)\.$/.exec(prompt)![1], layer);
    return { exitCode: 0, output: '' };
  } });
  expect(routeActions(jobs, 'POST', '/comics/000_test/speech', form).status).toBe(303);
  await settle(jobs, '000_test');
  expect(calls).toBe(silent ? 0 : 1);
  const pixels = await sharp(readFileSync(join(dir, '00_background_character_speech.png'))).removeAlpha().raw().toBuffer();
  const expected = silent ? bg : await sharp(bg).composite([{ input: await sharp({ create: { width: 10, height: 10, channels: 3, background: 'white' } }).png().toBuffer(), left: 0, top: 0 }]).png().toBuffer();
  expect(createHash('sha256').update(pixels).digest('hex')).toBe(createHash('sha256').update(await sharp(expected).removeAlpha().raw().toBuffer()).digest('hex'));
  expect(readStatus(dir).accepted?.['6']).toBeUndefined();
  expect(routeActions(jobs, 'GET', '/jobs/000_test').location).toContain('stage=6');
  expect(String(routeActions(jobs, 'GET', '/comics/000_test?panel=1&stage=6').body)).toContain('Regenerate Image (discard current)');
  expect(routeActions(jobs, 'POST', '/comics/000_test/approve', form).location).toBe('/comics/000_test?panel=0&stage=7');
  expect(readStatus(dir).editorSelection).toEqual({ stage: 7, panel: 0 });
  expect(readStatus(dir).accepted?.['6']).toEqual([0]);
  await settle(jobs, '000_test');
  expect(readStatus(dir).completed).toContain(7);
});
it('preserves output on failure, deduplicates, retries and rejects missing prerequisites', async () => {
  const { root, dir, bg, form } = await fixture();
  writeFileSync(join(dir, '00_background_character_speech.png'), bg);
  let calls = 0, release!: () => void;
  const gate = new Promise<void>(r => { release = r; });
  const jobs = new EditorJobs(root, { runInteractive: async () => { throw new Error('interactive'); }, runNonInteractive: async (_, prompt) => {
    calls++; if (calls === 1) { await gate; return { exitCode: 1, output: 'offline' }; }
    writeFileSync(/Store the result as a PNG in (.+)\.$/.exec(prompt)![1], bg);
    return { exitCode: 0, output: '' };
  } });
  for (let i = 0; i < 2; i++) expect(routeActions(jobs, 'POST', '/comics/000_test/speech', form).status).toBe(303);
  await expect.poll(() => calls).toBe(1);
  expect(routeActions(jobs, 'POST', '/comics/000_test/approve', form).status).toBe(409);
  release(); await expect.poll(() => jobs.get('000_test').state).toBe('failed');
  expect(readFileSync(join(dir, '00_background_character_speech.png'))).toEqual(bg);
  expect(readStatus(dir).accepted?.['6']).toBeUndefined();
  routeActions(jobs, 'POST', '/jobs/000_test/retry');
  await settle(jobs, '000_test');
  writeFileSync(join(dir, '00_background_and_character.png'), 'changed');
  expect(routeActions(jobs, 'POST', '/comics/000_test/approve', form).status).toBe(422);
  routeActions(jobs, 'POST', '/comics/000_test/speech', form);
  await expect.poll(() => jobs.get('000_test').state).toBe('failed');
  expect(jobs.get('000_test').error).toContain('character scene');
  expect(calls).toBe(2);
});

it('walks speech panels, persists reopening, and regenerates without removing approval', async () => {
  const { root, dir, bg } = await fixture(true);
  const panels = JSON.parse(readFileSync(join(dir, 'panels.json'), 'utf8'));
  panels.panels[0].width = 50;
  panels.panels.push({ ...panels.panels[0], column: 1 });
  const text = JSON.stringify(panels); writeFileSync(join(dir, 'panels.json'), text);
  writeFileSync(join(dir, '01_background_and_character.png'), bg);
  writeFileSync(join(dir, sceneRecord(1)), JSON.stringify({ mode: 'ui-full-scene', digest: fileDigest(join(dir, '01_background_and_character.png')) }));
  writeFileSync(join(dir, 'status.json'), JSON.stringify({ stage: 6, completed: [3, 4, 5], accepted: { '3': [0, 1], '4': [0, 1], '5': [0, 1] } }));
  const jobs = new EditorJobs(root, { runInteractive: async () => { throw new Error('interactive'); }, runNonInteractive: async () => { throw new Error('silent'); } });
  for (const panel of [1, 2]) {
    const form = new URLSearchParams({ panel: String(panel), stage: '6', revision: revision(text) }).toString();
    routeActions(jobs, 'POST', '/comics/000_test/speech', form);
    await settle(jobs, '000_test');
    const result = routeActions(jobs, 'POST', '/comics/000_test/approve', form);
    expect(result.location).toBe(panel === 1 ? '/comics/000_test?panel=2&stage=6' : '/comics/000_test?panel=0&stage=7');
  }
  await settle(jobs, '000_test');
  const reopened = new EditorJobs(root, jobs.codex);
  expect(String(routeActions(reopened, 'GET', '/comics/000_test').body)).toContain('<h2>Full Comic</h2>');
  routeActions(reopened, 'POST', '/comics/000_test/speech', 'panel=1');
  await settle(reopened, '000_test');
  expect(readStatus(dir).accepted?.['6']).toEqual([0, 1]);
});

