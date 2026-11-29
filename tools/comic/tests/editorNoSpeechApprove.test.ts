import { afterEach, expect, it } from 'vitest';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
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

async function fixture(dialogues: string[]) {
  const root = mkdtempSync(join(tmpdir(), 'editor-nospeech-')); roots.push(root);
  const dir = join(root, 'comic_src/000_test'); mkdirSync(dir, { recursive: true });
  const panels = panelsTemplate('scene.md');
  panels.panels = dialogues.map((d, i) => ({ ...panels.panels[0], style: 'inked' as const, width: Math.floor(100 / dialogues.length), height: 100, row: 0, column: i,
    characters: [{ character: d ? 'Alpha' : '', action: '', mood: '', dialogue: d }] }));
  writeFileSync(join(dir, 'panels.json'), JSON.stringify(panels));
  writeFileSync(join(dir, 'status.json'), JSON.stringify({ stage: 5, completed: [3, 4], accepted: { '3': dialogues.map((_, i) => i), '4': dialogues.map((_, i) => i) } }));
  const img = await sharp({ create: { width: 200, height: 200, channels: 3, background: 'blue' } }).png().toBuffer();
  dialogues.forEach((_, i) => {
    const n = String(i).padStart(2, '0');
    writeFileSync(join(dir, `${n}_background_and_character.png`), img);
    writeFileSync(join(dir, sceneRecord(i)), JSON.stringify({ mode: 'ui-full-scene', digest: fileDigest(join(dir, `${n}_background_and_character.png`)) }));
  });
  const jobs = new EditorJobs(root, { runInteractive: async () => 0, runNonInteractive: async () => ({ exitCode: 0, output: '' }) });
  const approve = (panel: number) => routeActions(jobs, 'POST', '/comics/000_test/approve',
    new URLSearchParams({ panel: String(panel), stage: '5', revision: revision(readFileSync(join(dir, 'panels.json'), 'utf8')) }).toString());
  return { dir, approve };
}

it('uses the character image as the panel image and approves speech for a panel with no speech', async () => {
  const f = await fixture(['', 'Hello']);
  expect(f.approve(1).status).toBe(303);
  const status = readStatus(f.dir);
  expect(status.accepted?.['5']).toEqual([0]);
  expect(status.accepted?.['6']).toEqual([0]);
  const out = join(f.dir, '00_background_character_speech.png');
  expect(readFileSync(out).equals(readFileSync(join(f.dir, '00_background_and_character.png')))).toBe(true);
});

it('leaves speech to be generated and approved for a panel with dialogue', async () => {
  const f = await fixture(['', 'Hello']);
  f.approve(2);
  const status = readStatus(f.dir);
  expect(status.accepted?.['5']).toEqual([1]);
  expect(status.accepted?.['6']).toBeUndefined();
  expect(existsSync(join(f.dir, '01_background_character_speech.png'))).toBe(false);
});

it('preserves an existing Speech render when reapproving a now-silent character scene', async () => {
  const f = await fixture(['']);
  const layer = join(f.dir, '00_speech.png');
  const composite = join(f.dir, '00_background_character_speech.png');
  writeFileSync(layer, 'existing layer');
  writeFileSync(composite, 'existing composite');
  expect(f.approve(1).status).toBe(303);
  expect(readFileSync(layer, 'utf8')).toBe('existing layer');
  expect(readFileSync(composite, 'utf8')).toBe('existing composite');
  expect(readStatus(f.dir).accepted?.['6']).toBeUndefined();
});

it('completes the speech stage when every panel is done', async () => {
  const f = await fixture(['', '']);
  f.approve(1); f.approve(2);
  const status = readStatus(f.dir);
  expect(status.completed).toEqual(expect.arrayContaining([5, 6]));
  expect(status.stage).toBeGreaterThanOrEqual(7);
});
