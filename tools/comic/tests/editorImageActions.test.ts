import { afterEach, expect, it } from 'vitest';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync } from 'node:fs';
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
async function fixture(withImage: boolean) {
  const root = mkdtempSync(join(tmpdir(), 'editor-actions-')); roots.push(root);
  const dir = join(root, 'comic_src/000_test'); mkdirSync(dir, { recursive: true });
  const red = await sharp({ create: { width: 800, height: 800, channels: 3, background: 'red' } }).png().toBuffer();
  const panels = panelsTemplate('scene.md');
  panels.panels = [{ ...panels.panels[0], width: 100, height: 100, row: 0, column: 0, background: { mode: 'generate', description: 'A room' }, characters: [] }];
  writeFileSync(join(dir, 'panels.json'), JSON.stringify(panels));
  writeFileSync(join(dir, 'status.json'), JSON.stringify({ stage: 6, completed: [3, 4, 5], accepted: { '3': [0], '4': [0], '5': [0] } }));
  if (withImage) writeFileSync(join(dir, '00_background.png'), red);
  const calls: string[] = [];
  const codex = { runInteractive: async () => { throw new Error('interactive'); }, runNonInteractive: async (_: string, prompt: string) => {
    calls.push(prompt);
    writeFileSync(/Store the result as a PNG in (.+?)\.?$/m.exec(prompt)![1], red);
    return { exitCode: 0, output: '' };
  } };
  return { dir, jobs: new EditorJobs(root, codex), calls };
}
const page = (jobs: EditorJobs, stage: number) => String(routeEditor(jobs.root, `/comics/000_test?panel=1&stage=${stage}`).body);

it('offers Generate Image when the stage has no image', async () => {
  const { jobs } = await fixture(false);
  const html = page(jobs, 4);
  expect(html).toContain('Generate Image');
  expect(html).not.toContain('Regenerate');
  expect(html).toContain('name="instructions"');
});

it('offers Regenerate Image (discard current) when the stage has an image', async () => {
  const { jobs } = await fixture(true);
  const html = page(jobs, 4);
  expect(html).toContain('Regenerate Image (discard current)');
  expect(html).not.toContain('Generate Image');
  expect(html).toContain('name="instructions"');
});

it.each([5, 6])('uses the same action menu for stage %i', async stage => {
  const { jobs } = await fixture(false);
  expect(page(jobs, stage)).toContain('Generate Image');
});

it('returns to the editor after generating and does not give the current image to the agent', async () => {
  const { dir, jobs, calls } = await fixture(true);
  const body = new URLSearchParams({ panel: '1', revision: revision(readFileSync(join(dir, 'panels.json'), 'utf8')) }).toString();
  routeActions(jobs, 'POST', '/comics/000_test/background', body);
  for (let i = 0; i < 400 && jobs.get('000_test').state === 'running'; i++) await new Promise(r => setTimeout(r, 5));
  expect(jobs.get('000_test').state).toBe('succeeded');
  expect(routeActions(jobs, 'GET', '/jobs/000_test').location).toBe('/comics/000_test?panel=1&stage=4');
  const html = String(routeEditor(jobs.root, '/comics/000_test?panel=1&stage=4').body);
  expect(html).toContain('class="phases"'); expect(html).toContain('aria-label="Comparison"'); expect(html).toContain('aria-label="Panels"');
  expect(html).not.toContain('/accept"'); expect(html).not.toContain('/reject"');
  expect(calls[0]).not.toContain(join(dir, '00_background.png'));
  expect(calls[0]).not.toContain('00_background.png');
});
