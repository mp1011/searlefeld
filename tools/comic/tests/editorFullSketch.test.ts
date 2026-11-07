import { afterEach, expect, it } from 'vitest';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import sharp from 'sharp';
import { panelsTemplate } from '../panels';
import { EditorJobs } from '../editor/jobs';
import { routeActions } from '../editor/actions';
import { readStatus } from '../status';

const roots: string[] = [];
afterEach(() => roots.splice(0).forEach(r => rmSync(r, { recursive: true, force: true })));
const solid = (colour: string) => sharp({ create: { width: 40, height: 40, channels: 3, background: colour } }).png().toBuffer();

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
  const calls: string[] = [];
  const codex = { runInteractive: async () => { throw new Error('interactive'); }, runNonInteractive: async (_: string, prompt: string) => {
    calls.push(prompt);
    writeFileSync(/Store the result as a PNG in (.+)\.$/m.exec(prompt)![1], await solid('green'));
    return { exitCode: 0, output: '' };
  } };
  const jobs = new EditorJobs(root, codex);
  const settle = async () => { for (let i = 0; i < 400 && jobs.get('000_test').state === 'running'; i++) await new Promise(r => setTimeout(r, 5)); };
  return { root, dir, jobs, calls, settle, status };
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
  await f.settle();
  expect(f.jobs.get('000_test').state).toBe('succeeded');
  expect(f.calls).toHaveLength(2);
  expect(f.calls[0]).toContain('Room 0'); expect(f.calls[0]).toContain('Line 0');
  expect(f.calls[1]).toContain('Room 1');
  const preview = await sharp(readFileSync(join(f.dir, 'comic_preview_sketch.png'))).metadata();
  expect(preview.width).toBeGreaterThan(0);
  expect(readFileSync(join(f.dir, 'comic_full.png'), 'utf8')).toBe('real');
  expect(existsSync(join(f.dir, '00_background_character_speech.png'))).toBe(false);
  expect(readFileSync(join(f.dir, 'status.json'), 'utf8')).toBe(f.status);
  expect(readStatus(f.dir).completed).not.toContain(7);
  const html = String(routeActions(f.jobs, 'GET', '/comics/000_test?stage=7').body);
  expect(html).toContain('comic_preview_sketch.png');
});

it('fails without writing a preview when a panel sketch fails', async () => {
  const f = await fixture();
  f.jobs.codex.runNonInteractive = async () => ({ exitCode: 1, output: 'boom' });
  routeActions(f.jobs, 'POST', '/comics/000_test/preview-sketch');
  await f.settle();
  expect(f.jobs.get('000_test').state).toBe('failed');
  expect(existsSync(join(f.dir, 'comic_preview_sketch.png'))).toBe(false);
});
