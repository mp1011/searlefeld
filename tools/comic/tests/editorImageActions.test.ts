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
  if (withImage) for (const f of ['00_background.png', '00_background_and_character.png']) writeFileSync(join(dir, f), red);
  const calls: string[] = [];
  const codex = { runInteractive: async () => { throw new Error('interactive'); }, runNonInteractive: async (_: string, prompt: string) => {
    calls.push(prompt);
    writeFileSync(/Store the result as a PNG in (.+?)\.?$/m.exec(prompt)![1], red);
    return { exitCode: 0, output: '' };
  } };
  return { dir, jobs: new EditorJobs(root, codex), calls };
}
const page = (jobs: EditorJobs, stage: number) => String(routeEditor(jobs.root, `/comics/000_test?panel=1&stage=${stage}`).body);

it('offers no Generate, Regenerate or instructions control on the Character stage', async () => {
  for (const withImage of [false, true]) {
    const { jobs } = await fixture(withImage);
    const html = page(jobs, 5);
    expect(html).not.toContain('Generate Image'); expect(html).not.toContain('Regenerate'); expect(html).not.toContain('name="instructions"');
  }
});

it('offers the action menu at stage 6', async () => {
  const { jobs } = await fixture(false);
  expect(page(jobs, 6)).toContain('Generate Image');
});
