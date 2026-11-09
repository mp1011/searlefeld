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

const roots: string[] = [];
afterEach(() => roots.splice(0).forEach(r => rmSync(r, { recursive: true, force: true })));
const solid = (colour: string) => sharp({ create: { width: 400, height: 400, channels: 3, background: colour } }).png().toBuffer();

async function fixture() {
  const root = mkdtempSync(join(tmpdir(), 'editor-sketch-')); roots.push(root);
  const dir = join(root, 'comic_src/000_test'); mkdirSync(dir, { recursive: true });
  const panels = panelsTemplate('scene.md');
  panels.panels = [{ ...panels.panels[0], width: 100, height: 100, row: 0, column: 0, background: { mode: 'generate', description: 'A cosy loft' },
    characters: [{ character: 'Roko', action: 'sits on the sofa', mood: 'calm', dialogue: 'Hello there friend' }] }];
  const text = JSON.stringify(panels);
  writeFileSync(join(dir, 'panels.json'), text);
  const status = JSON.stringify({ stage: 6, completed: [3, 4, 5], accepted: { '3': [0], '4': [0] } });
  writeFileSync(join(dir, 'status.json'), status);
  writeFileSync(join(dir, '00_background.png'), await solid('red'));
  writeFileSync(join(dir, '00_background_and_character.png'), await solid('red'));
  const bg = readFileSync(join(dir, '00_background.png'));
  const calls: string[] = [];
  const codex = { runInteractive: async () => { throw new Error('interactive'); }, runNonInteractive: async (_: string, prompt: string) => {
    calls.push(prompt);
    const dest = /Store the result as a PNG in (.+)\.$/m.exec(prompt)![1];
    writeFileSync(dest, await solid('green'));
    return { exitCode: 0, output: '' };
  } };
  const jobs = new EditorJobs(root, codex);
  const body = (stage: number, scope: string) => new URLSearchParams({ panel: '1', stage: String(stage), scope, revision: revision(text) }).toString();
  const settle = async () => { for (let i = 0; i < 400 && jobs.get('000_test').state === 'running'; i++) await new Promise(r => setTimeout(r, 5)); };
  return { root, dir, jobs, calls, body, settle, status, bg };
}

it('offers both sketch actions at the character and speech stages, but not Background', async () => {
  const { root } = await fixture();
  for (const stage of [5, 6]) {
    const html = String(routeEditor(root, `/comics/000_test?panel=1&stage=${stage}`).body);
    expect(html).toContain('Generate Preview Sketch (stage only)');
    expect(html).toContain('Generate Preview Sketch (all stages)');
    expect(html).toContain('/comics/000_test/sketch');
  }
  expect(String(routeEditor(root, '/comics/000_test?panel=1&stage=4').body)).not.toContain('Preview Sketch');
});

it('stage-only sketch at Character omits speech; all-stages includes it', async () => {
  const f = await fixture();
  expect(routeActions(f.jobs, 'POST', '/comics/000_test/sketch', f.body(5, 'stage')).status).toBe(303);
  await f.settle();
  expect(f.calls[0]).toContain('A cosy loft');
  expect(f.calls[0]).toContain('Roko');
  expect(f.calls[0]).not.toContain('Hello there friend');
  expect(f.calls[0]).toContain('100% faithful');
  f.jobs.reject('000_test');
  routeActions(f.jobs, 'POST', '/comics/000_test/sketch', f.body(5, 'all'));
  await f.settle();
  expect(f.calls[1]).toContain('Roko');
  expect(f.calls[1]).toContain('Hello there friend');
});

it('saves a sketch as the stage panel image, keeping the previous one, with no sketch file', async () => {
  const f = await fixture();
  routeActions(f.jobs, 'POST', '/comics/000_test/sketch', f.body(5, 'stage'));
  await f.settle();
  expect(f.jobs.get('000_test').state).toBe('succeeded');
  expect(readFileSync(join(f.dir, '00_background_and_character.png')).equals(f.bg)).toBe(false);
  expect(readFileSync(join(f.dir, '00_background_and_character_previous.png')).equals(f.bg)).toBe(true);
  expect(existsSync(join(f.dir, '00_background_and_character_sketch.png'))).toBe(false);
  expect(readFileSync(join(f.dir, 'status.json'), 'utf8')).toBe(f.status);
  expect(routeActions(f.jobs, 'GET', '/jobs/000_test').location).toBe('/comics/000_test?panel=1&stage=5');
});

it('an all-stages sketch at the Character stage becomes the character image', async () => {
  const f = await fixture();
  routeActions(f.jobs, 'POST', '/comics/000_test/sketch', f.body(5, 'all'));
  await f.settle();
  expect(existsSync(join(f.dir, '00_background_and_character.png'))).toBe(true);
  expect(existsSync(join(f.dir, '00_sketch.png'))).toBe(false);
});
