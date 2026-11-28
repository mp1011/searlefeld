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
import { backgroundFileName, COMIC_WIDTH, COMIC_HEIGHT } from '../stages/background';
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

it('builds and retries the full background while a character image awaits review', async () => {
  const { root, dir, data, jobs: initialJobs } = await fixture();
  const comic = '/comics/000_test';
  const tab = `${comic}?panel=0&stage=7`;
  const reviewPath = '/jobs/000_test';
  const reviewFile = join(dir, 'editor-job.json');
  const review = JSON.stringify({ id: '000_test', comic: '000_test', source: data.source, kind: 'character', panel: 1, state: 'awaiting_review' });
  writeFileSync(reviewFile, review);
  const jobs = new EditorJobs(root, initialJobs.codex);
  expect(jobs.get('000_test').state).toBe('awaiting_review');
  const status = readFileSync(join(dir, 'status.json'), 'utf8');
  writeFileSync(join(dir, 'comic_full.png'), 'published strip');
  writeFileSync(join(dir, 'comic_preview_sketch.png'), 'sketch preview');
  const layout = [
    { row: 0, column: 0, width: 40, height: 30 },
    { row: 0, column: 1, width: 60, height: 40 },
    { row: 1, column: 0, width: 100, height: 60 },
  ];
  data.panels = layout.map(panel => ({ ...data.panels[0], ...panel }));
  writeFileSync(join(dir, 'panels.json'), JSON.stringify(data));
  const saveBackground = (index: number, background: string) => sharp({ create: { width: 20, height: 20, channels: 3, background } })
    .png().toFile(join(dir, backgroundFileName(index)));
  await Promise.all(['red', 'blue', 'lime'].map((color, i) => saveBackground(i, color)));

  const page = String(routeActions(jobs, 'GET', tab).body);
  const action = /<form method="post" action="([^"]+)"><button>Generate Full Background<\/button>/.exec(page)?.[1];
  expect(action).toBe(`${comic}/full-background`);
  const progress = (editor: EditorJobs, path: string) => JSON.parse(String(routeActions(editor, 'GET', `${path}/progress`).body)).state;
  const generate = async () => {
    const response = routeActions(jobs, 'POST', action!);
    expect(response.status).toBe(303);
    expect(response.location).not.toBe(reviewPath);
    expect(routeActions(jobs, 'POST', action!).location).toBe(response.location);
    await expect.poll(() => progress(jobs, response.location!)).toBe('succeeded');
    expect(routeActions(jobs, 'GET', response.location!).location).toBe(tab);
    expect(routeActions(jobs, 'GET', `${comic}?panel=1&stage=5`).location).toBe(`${reviewPath}?panel=1&stage=5`);
    expect(() => jobs.stitch('000_test')).toThrow('Editor busy');
  };
  const previewUrl = (html: string) => /<img src="([^"]+)" alt="Full comic background" data-zoom>/.exec(html)?.[1];
  const decode = async (url: string) => {
    const asset = routeActions(jobs, 'GET', url);
    expect(asset.type).toBe('image/png');
    const bytes = asset.body as Buffer;
    const { data: raw, info } = await sharp(bytes).removeAlpha().raw().toBuffer({ resolveWithObject: true });
    expect([info.width, info.height]).toEqual([COMIC_WIDTH, COMIC_HEIGHT]);
    const pixel = (x: number, y: number) => [...raw.subarray((y * info.width + x) * 3, (y * info.width + x) * 3 + 3)];
    return { bytes, pixel };
  };

  await generate();
  const firstUrl = previewUrl(String(routeActions(jobs, 'GET', tab).body));
  expect(firstUrl).toMatch(/^\/assets\/comics\/000_test\/full_background\.png\?v=/);
  const first = await decode(firstUrl!);
  const saved = JSON.parse(readFileSync(join(dir, 'full_background.json'), 'utf8'));
  const expectedRects = layoutPanels(data.panels, COMIC_WIDTH, COMIC_HEIGHT);
  expect(saved.panels).toEqual(expectedRects.map((r, i) => ({ panel: i + 1, x: r.left, y: r.top, width: r.width, height: r.height })));
  for (const [i, color] of [[255, 0, 0], [0, 0, 255], [0, 255, 0]].entries()) {
    const r = saved.panels[i];
    const { data: crop } = await sharp(first.bytes).extract({ left: r.x, top: r.y, width: r.width, height: r.height }).removeAlpha().raw().toBuffer({ resolveWithObject: true });
    for (let p = 0; p < crop.length; p += 3) if (crop[p] !== color[0] || crop[p + 1] !== color[1] || crop[p + 2] !== color[2]) throw new Error(`panel ${i + 1} crop is not uniform`);
  }
  const splitX = COMIC_WIDTH * 0.4;
  const splitY = COMIC_HEIGHT * 0.4;
  const shortBottom = COMIC_HEIGHT * 0.3;
  expect(first.pixel(4, 4)).toEqual([255, 0, 0]);
  expect(first.pixel(splitX - 5, shortBottom - 5)).toEqual([255, 0, 0]);
  expect(first.pixel(splitX + 4, 4)).toEqual([0, 0, 255]);
  expect(first.pixel(COMIC_WIDTH - 5, splitY - 5)).toEqual([0, 0, 255]);
  expect(first.pixel(4, splitY + 4)).toEqual([0, 255, 0]);
  expect(first.pixel(COMIC_WIDTH - 5, COMIC_HEIGHT - 5)).toEqual([0, 255, 0]);
  for (const [x, y] of [[3, 4], [splitX - 4, 4], [splitX + 3, 4], [4, shortBottom - 4], [4, splitY + 3], [splitX + 4, splitY - 4], [COMIC_WIDTH - 4, COMIC_HEIGHT - 5]]) {
    expect(first.pixel(x, y)).toEqual([255, 255, 255]);
  }

  await saveBackground(0, 'magenta');
  await generate();
  const reopened = new EditorJobs(root, jobs.codex);
  const refreshed = previewUrl(String(routeActions(reopened, 'GET', tab).body));
  expect(refreshed).toBeDefined();
  expect(refreshed).not.toBe(firstUrl);
  const latest = await decode(refreshed!);
  expect(latest.pixel(4, 4)).toEqual([255, 0, 255]);

  rmSync(join(dir, backgroundFileName(1)));
  const failed = routeActions(reopened, 'POST', action!);
  expect(failed.status).toBe(303);
  await expect.poll(() => progress(reopened, failed.location!)).toBe('failed');
  const failurePage = String(routeActions(reopened, 'GET', failed.location!).body);
  expect(failurePage).toMatch(/role="alert">[^<]*Panel 2 \(01_background\.png\)/);
  expect(previewUrl(failurePage)).toBe(refreshed);
  expect((await decode(refreshed!)).bytes).toEqual(latest.bytes);
  expect(routeActions(reopened, 'GET', tab).location).toBe(failed.location);
  expect(routeActions(reopened, 'GET', `${comic}?panel=2&stage=4`).status).toBe(200);
  await saveBackground(1, 'yellow');
  const retry = routeActions(reopened, 'POST', `${failed.location}/retry`);
  expect(retry.status).toBe(303);
  await expect.poll(() => progress(reopened, retry.location!)).toBe('succeeded');
  expect(routeActions(reopened, 'GET', retry.location!).location).toBe(tab);
  const retried = previewUrl(String(routeActions(reopened, 'GET', tab).body));
  expect((await decode(retried!)).pixel(splitX + 4, 4)).toEqual([255, 255, 0]);
  expect(readFileSync(join(dir, 'comic_full.png'), 'utf8')).toBe('published strip');
  expect(readFileSync(join(dir, 'comic_preview_sketch.png'), 'utf8')).toBe('sketch preview');
  expect(readFileSync(join(dir, 'status.json'), 'utf8')).toBe(status);
  expect(readFileSync(reviewFile, 'utf8')).toBe(review);
  expect(reopened.get('000_test').state).toBe('awaiting_review');
  expect(() => reopened.stitch('000_test')).toThrow('Editor busy');
});
