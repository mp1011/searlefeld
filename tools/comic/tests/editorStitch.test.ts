import { settle } from './editorAccept';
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
import { layoutPanels } from '../stages/stitch';
import { COMIC_WIDTH, COMIC_HEIGHT } from '../stages/background';
const roots: string[] = [];
afterEach(() => roots.splice(0).forEach(r => rmSync(r, { recursive: true, force: true })));
async function fixture() {
  const root = mkdtempSync(join(tmpdir(), 'editor-stitch-')); roots.push(root);
  const dir = join(root, 'comic_src/000_test'); mkdirSync(dir, { recursive: true });
  const data = panelsTemplate('scene.md');
  data.panels = [0, 1].map(column => ({ ...data.panels[0], width: 50, height: 100, row: 0, column, characters: [] }));
  const text = JSON.stringify(data); writeFileSync(join(dir, 'panels.json'), text);
  writeFileSync(join(dir, 'status.json'), JSON.stringify({ stage: 6, completed: [3, 4, 5], accepted: { '3': [0, 1], '4': [0, 1], '5': [0, 1], '6': [0] } }));
  for (const [i, color] of ['red', 'blue'].entries()) {
    const image = await sharp({ create: { width: 20, height: 20, channels: 3, background: color } }).png().toBuffer();
    const prefix = String(i).padStart(2, '0');
    writeFileSync(join(dir, `${prefix}_background_and_character.png`), image);
    writeFileSync(join(dir, `${prefix}_background_character_speech.png`), image);
    writeFileSync(join(dir, sceneRecord(i)), JSON.stringify({ mode: 'ui-full-scene', digest: fileDigest(join(dir, `${prefix}_background_and_character.png`)) }));
  }
  const jobs = new EditorJobs(root, { runInteractive: async () => { throw Error('interactive'); }, runNonInteractive: async () => { throw Error('model'); } });
  return { root, dir, data, text, jobs };
}
it('automatically assembles after final Speech approval and serves the established layout on reopen', async () => {
  const { root, dir, data, text, jobs } = await fixture();
  const form = new URLSearchParams({ panel: '2', stage: '6', revision: revision(text) }).toString();
  expect(routeActions(jobs, 'POST', '/comics/000_test/approve', form).location).toBe('/comics/000_test?panel=0&stage=7');
  await settle(jobs, '000_test');
  expect(readStatus(dir).stage).toBe(8);
  expect(readStatus(dir).completed).toContain(7);
  const reopened = new EditorJobs(root, jobs.codex);
  const view = routeActions(reopened, 'GET', '/comics/000_test');
  expect(String(view.body)).toContain('Rebuild comic');
  const asset = routeActions(reopened, 'GET', '/assets/comics/000_test/comic_full.png');
  const { data: pixels, info } = await sharp(asset.body as Buffer).removeAlpha().raw().toBuffer({ resolveWithObject: true });
  expect([info.width, info.height]).toEqual([COMIC_WIDTH, COMIC_HEIGHT]);
  for (const [i, rect] of layoutPanels(data.panels, COMIC_WIDTH, COMIC_HEIGHT).entries()) {
    const offset = ((rect.top + 1) * info.width + rect.left + 1) * 3;
    expect([...pixels.subarray(offset, offset + 3)]).toEqual(i === 0 ? [255, 0, 0] : [0, 0, 255]);
  }
});
it('shows pending state and preserves previous output on failed rebuild, then retries', async () => {
  const { root, dir, jobs } = await fixture();
  expect(String(routeActions(jobs, 'GET', '/comics/000_test?stage=7').body)).toContain('Complete');
  writeFileSync(join(dir, 'status.json'), JSON.stringify({ stage: 7, completed: [6], accepted: { '5': [0, 1], '6': [0, 1] } }));
  writeFileSync(join(dir, 'comic_full.png'), 'previous');
  const missing = join(dir, '01_background_character_speech.png'); const image = readFileSync(missing); rmSync(missing);
  expect(routeActions(jobs, 'POST', '/comics/000_test/stitch').status).toBe(303);
  await expect.poll(() => jobs.get('000_test').state).toBe('failed');
  expect(jobs.get('000_test').error).toContain('Missing panel image');
  expect(readFileSync(join(dir, 'comic_full.png'), 'utf8')).toBe('previous');
  expect(readStatus(dir).completed).not.toContain(7);
  writeFileSync(missing, image);
  routeActions(jobs, 'POST', '/jobs/000_test/retry');
  await settle(jobs, '000_test');
  expect(readStatus(dir).stage).toBe(8);
});
it('walks the rendered editor actions from Panel Review through automatic assembly', async () => {
  const { dir, data, jobs } = await fixture();
  data.panels.forEach(panel => { panel.background = { mode: 'generate', description: 'room' }; });
  const text = JSON.stringify(data); writeFileSync(join(dir, 'panels.json'), text);
  writeFileSync(join(dir, 'status.json'), JSON.stringify({ stage: 3, completed: [1, 2] }));
  jobs.codex.runNonInteractive = async (_, prompt) => {
    const destination = /Store the result as a PNG in (.+)\.$/.exec(prompt)![1];
    await sharp({ create: { width: COMIC_WIDTH / 2, height: COMIC_HEIGHT, channels: 3, background: 'green' } }).png().toFile(destination);
    return { exitCode: 0, output: '' };
  };
  for (const stage of [3, 4, 5, 6]) for (const panel of [1, 2]) {
    const page = routeActions(jobs, 'GET', `/comics/000_test?panel=${panel}&stage=${stage}`);
    expect(page.status).toBe(200);
    const form = new URLSearchParams({ panel: String(panel), stage: String(stage), revision: revision(text) }).toString();
    if (stage === 4) { // The Background stage is manual: it offers no generate action, so the crop's PNG is written directly.
      expect(String(page.body)).not.toContain('/comics/000_test/background');
      await sharp({ create: { width: COMIC_WIDTH / 2, height: COMIC_HEIGHT, channels: 3, background: 'green' } }).png().toFile(join(dir, `0${panel - 1}_background.png`));
    }
    if (stage > 4) {
      const action = stage === 5 ? 'character' : 'speech';
      if (stage !== 5) expect(String(page.body)).toContain(`/comics/000_test/${action}`);
      expect(routeActions(jobs, 'POST', `/comics/000_test/${action}`, form).status).toBe(303);
      await settle(jobs, '000_test');
    }
    expect(routeActions(jobs, 'POST', '/comics/000_test/approve', form).status).toBe(303);
  }
  await settle(jobs, '000_test');
  expect(readStatus(dir).stage).toBe(8);
});
it('offers Rebuild comic and rebuilds from existing images after a panel approval is cleared', async () => {
  const { dir, jobs } = await fixture();
  writeFileSync(join(dir, 'status.json'), JSON.stringify({ stage: 6, completed: [3, 4, 5, 7], accepted: { '3': [0, 1], '4': [0, 1], '5': [0, 1], '6': [0] } }));
  writeFileSync(join(dir, 'comic_full.png'), 'previous');
  const html = String(routeActions(jobs, 'GET', '/comics/000_test?stage=7').body);
  expect(html).toContain('Rebuild comic');
  expect(html).toContain('/comics/000_test/stitch');
  routeActions(jobs, 'POST', '/comics/000_test/stitch');
  await settle(jobs, '000_test');
  expect(jobs.get('000_test').state).toBe('succeeded');
  expect(readFileSync(join(dir, 'comic_full.png'), 'utf8')).not.toBe('previous');
});
