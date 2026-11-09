import { afterEach, expect, it } from 'vitest';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import sharp from 'sharp';
import { panelsTemplate } from '../panels';
import { EditorJobs } from '../editor/jobs';
import { routeActions } from '../editor/actions';
import { revision } from '../editor/panelEditor';

const roots: string[] = [];
afterEach(() => roots.splice(0).forEach(root => rmSync(root, { recursive: true, force: true })));

async function fixture() {
  const root = mkdtempSync(join(tmpdir(), 'editor-background-')); roots.push(root);
  const dir = join(root, 'comic_src/000_test'); mkdirSync(dir, { recursive: true });
  const panels = panelsTemplate('scene.md');
  panels.panels = [{ ...panels.panels[0], width: 100, height: 100, row: 0, column: 0, background: { mode: 'generate', description: 'a room', reference: '' } }];
  const text = JSON.stringify(panels);
  writeFileSync(join(dir, 'panels.json'), text);
  writeFileSync(join(dir, 'status.json'), JSON.stringify({ stage: 4, completed: [1, 2, 3], accepted: { '3': [0] } }));
  await sharp({ create: { width: 8, height: 8, channels: 3, background: 'red' } }).png().toFile(join(dir, '00_background.png'));
  let calls = 0;
  const jobs = new EditorJobs(root, { runNonInteractive: async () => { calls++; throw new Error('agent must not run'); }, runInteractive: async () => { calls++; throw new Error('agent must not run'); } });
  return { root, dir, jobs, text, calls: () => calls };
}

it('shows no Generate, Tweak, Edit Region, sketch or reference-picker control on the Background stage', async () => {
  const { jobs } = await fixture();
  for (const url of ['/comics/000_test?panel=1&stage=4', '/comics/000_test?panel=1&stage=4&region=1']) {
    const page = String(routeActions(jobs, 'GET', url).body);
    expect(page).toContain('Approve Panel 1 background');
    for (const gone of ['Generate Image', 'Regenerate Image', 'Tweak Image', 'Edit Region', 'Preview Sketch', 'Choose Reference Image', 'name="instructions"', '/comics/000_test/background"', '/comics/000_test/tweak"', '/comics/000_test/region"']) expect(page).not.toContain(gone);
  }
});

it('rejects every agent route for stage 4 without starting a job', async () => {
  const { jobs, text, calls } = await fixture();
  const rev = revision(text);
  const post = (path: string, fields: Record<string, string>) => routeActions(jobs, 'POST', `/comics/000_test/${path}`, new URLSearchParams({ panel: '1', revision: rev, ...fields }).toString());
  expect(post('background', { stage: '4' }).status).toBe(400);
  expect(post('tweak', { generator: 'background', request: 'warmer' }).status).toBe(400);
  expect(post('region', { generator: 'background', request: 'x', x: '0', y: '0', width: '4', height: '4' }).status).toBe(400);
  expect(post('reference', { stage: '4', reference: 'room.png' }).status).toBe(400);
  expect(post('sketch', { stage: '4', scope: 'stage' }).status).toBe(400);
  expect(jobs.list()).toEqual([]);
  expect(calls()).toBe(0);
  expect(readFileSync(join(jobs.root, 'comic_src/000_test/panels.json'), 'utf8')).toBe(text);
});
