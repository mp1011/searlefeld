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
import type { Codex } from '../codex';
import { settle } from './editorAccept';

const roots: string[] = [];
afterEach(() => roots.splice(0).forEach(r => rmSync(r, { recursive: true, force: true })));

async function fixture(write: ((out: string) => void) | undefined) {
  const root = mkdtempSync(join(tmpdir(), 'editor-suggest-')); roots.push(root);
  const dir = join(root, 'comic_src/000_test'); mkdirSync(dir, { recursive: true });
  const panels = panelsTemplate('scene.md');
  panels.panels = [{ ...panels.panels[0], style: 'inked', width: 100, height: 100, row: 0, column: 0, characters: [
    { character: 'Alpha', action: '', mood: '', dialogue: 'Hello "there"' },
    { character: 'Beta', action: '', mood: '', dialogue: 'Hi back' },
  ] }];
  writeFileSync(join(dir, 'panels.json'), JSON.stringify(panels));
  writeFileSync(join(dir, 'status.json'), JSON.stringify({ stage: 6, completed: [3, 4, 5], accepted: { '3': [0], '4': [0], '5': [0], '6': [0] } }));
  const bg = await sharp({ create: { width: 800, height: 800, channels: 3, background: 'red' } }).png().toBuffer();
  writeFileSync(join(dir, '00_background_and_character.png'), bg);
  writeFileSync(join(dir, sceneRecord(0)), JSON.stringify({ mode: 'ui-full-scene', digest: fileDigest(join(dir, '00_background_and_character.png')) }));
  const prompts: string[] = [];
  const codex: Codex = { runInteractive: async () => 0, runNonInteractive: async (_cwd, prompt) => {
    prompts.push(prompt);
    const out = /Write a JSON file to: (.+)/.exec(prompt)![1].trim();
    write?.(out);
    return { exitCode: 0, output: '' };
  } };
  const jobs = new EditorJobs(root, codex);
  const panelsText = () => readFileSync(join(dir, 'panels.json'), 'utf8');
  const run = async () => {
    const form = new URLSearchParams({ panel: '1', stage: '6', revision: revision(panelsText()) });
    const res = routeActions(jobs, 'POST', '/comics/000_test/suggest-positions', form.toString());
    if (res.status !== 303) return res;
    await expect.poll(() => jobs.get('000_test').state).not.toBe('running');
    return res;
  };
  const alphaAt = async (file: string, x: number, y: number) => {
    const { data, info } = await sharp(readFileSync(join(dir, file))).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
    return data[(y * info.width + x) * info.channels + 3];
  };
  return { dir, jobs, prompts, run, panelsText, alphaAt, saved: () => JSON.parse(panelsText()).panels[0].bubbles };
}

const entry = (speaker: string, box: object, tail: object) => ({ speaker, box, tail });

it('saves valid suggestions, re-renders the layer and clears the approval', async () => {
  const f = await fixture(out => writeFileSync(out, JSON.stringify([
    entry('Alpha', { x: 400, y: 500, width: 300, height: 120 }, { x: 450, y: 700 }),
    entry('Beta', { x: 50, y: 50, width: 300, height: 120 }, { x: 100, y: 300 }),
  ])));
  await f.run();
  expect(f.jobs.get('000_test').error).toBeUndefined();
  expect(f.jobs.get('000_test').state).toBe('succeeded');
  const bubbles = f.saved();
  expect(bubbles.map((b: any) => b.speaker)).toEqual(['Alpha', 'Beta']);
  expect(bubbles[0].box).toMatchObject({ x: 400, y: 500, width: 300 });
  expect(bubbles[0].tail).toEqual({ x: 450, y: 700 });
  expect(bubbles[1].box).toMatchObject({ x: 50, y: 50 });
  expect(await f.alphaAt('00_speech.png', 550, 560)).toBe(255);
  expect(readStatus(f.dir).accepted?.['6'] ?? []).not.toContain(0);
  expect(readStatus(f.dir).accepted?.['5']).toContain(0);
});

it('clamps out-of-bounds coordinates', async () => {
  const f = await fixture(out => writeFileSync(out, JSON.stringify([
    entry('Alpha', { x: 700, y: -40, width: 300, height: 120 }, { x: 5000, y: -5 }),
    entry('Beta', { x: 50, y: 50, width: 300, height: 120 }, { x: 100, y: 300 }),
  ])));
  await f.run();
  const [a] = f.saved();
  expect(a.box.x + a.box.width).toBeLessThanOrEqual(800);
  expect(a.box.y).toBeGreaterThanOrEqual(0);
  expect(a.tail.x).toBeLessThan(800);
  expect(a.tail.y).toBeGreaterThanOrEqual(0);
});

for (const [label, write] of [
  ['invalid JSON', (out: string) => writeFileSync(out, 'not json')],
  ['wrong speakers', (out: string) => writeFileSync(out, JSON.stringify([entry('Alpha', { x: 1, y: 1, width: 300, height: 100 }, { x: 5, y: 5 }), entry('Gamma', { x: 1, y: 1, width: 300, height: 100 }, { x: 5, y: 5 })]))],
  ['a missing entry', (out: string) => writeFileSync(out, JSON.stringify([entry('Alpha', { x: 1, y: 1, width: 300, height: 100 }, { x: 5, y: 5 })]))],
  ['no file', undefined],
] as const) {
  it(`reports ${label} and changes nothing`, async () => {
    const f = await fixture(write);
    const before = f.panelsText(), statusBefore = readFileSync(join(f.dir, 'status.json'), 'utf8');
    await f.run();
    const job = f.jobs.get('000_test');
    expect(job.state).toBe('failed');
    expect(job.error).toBeTruthy();
    expect(f.panelsText()).toBe(before);
    expect(readFileSync(join(f.dir, 'status.json'), 'utf8')).toBe(statusBefore);
  });
}

it('names the image, panel size and every line in the prompt', async () => {
  const f = await fixture(out => writeFileSync(out, '[]'));
  await f.run();
  const prompt = f.prompts[0];
  expect(prompt).toContain(join(f.dir, '00_background_and_character.png'));
  expect(prompt).toContain('800x800');
  expect(prompt).toContain(JSON.stringify('Hello "there"'));
  expect(prompt).toContain(JSON.stringify('Hi back'));
  expect(prompt.indexOf('Alpha')).toBeLessThan(prompt.indexOf('Beta'));
});

it('is offered on the Speech stage only when there is something to suggest', async () => {
  const f = await fixture(undefined);
  const html = String(routeActions(f.jobs, 'GET', '/comics/000_test?panel=1&stage=6').body);
  expect(html).toContain('Suggest positions');
  expect(html).toContain('/comics/000_test/suggest-positions');
});
