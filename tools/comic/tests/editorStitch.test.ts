import { settle } from './editorAccept';
import { afterEach, expect, it } from 'vitest';
import { mkdtempSync, mkdirSync, readdirSync, writeFileSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import sharp from 'sharp';
import { panelsTemplate } from '../panels';
import { EditorJobs } from '../editor/jobs';
import { routeActions, routeEditorRequest } from '../editor/actions';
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

it('exports one ordered PNG per row from the Full Comic form and replaces the set on retry', async () => {
  const { dir, data, jobs } = await fixture();
  const panel = data.panels[0];
  data.panels = [
    { ...panel, row: 4, width: 100, height: 60 },
    { ...panel, row: 1, column: 1, height: 40, style: 'sketch' },
    { ...panel, row: 1, column: 0, height: 30 },
  ];
  const saveLayout = () => writeFileSync(join(dir, 'panels.json'), JSON.stringify(data));
  saveLayout();
  writeFileSync(join(dir, '01_color.png'), readFileSync(join(dir, '00_background_character_speech.png')));
  const left = join(dir, '02_background_character_speech.png');
  const blue = readFileSync(join(dir, '01_background_character_speech.png'));
  writeFileSync(left, blue);

  const tab = '/comics/000_test?panel=0&stage=7';
  const view = await routeEditorRequest(jobs, 'GET', tab);
  const action = /<form method="post" action="([^"]+)"><button>Generate Carosel Images<\/button>/.exec(String(view.body))?.[1];
  expect(action).toBe('/comics/000_test/carosel');
  const exportRows = () => routeEditorRequest(jobs, 'POST', action!);
  const folder = join(dir, 'carosel');
  const rowFile = (i: string) => join(folder, `row_${i}.png`);
  const output = await exportRows();
  expect(output.status).toBe(303);
  expect(output.location).toBe(action);
  expect(readdirSync(folder).sort()).toEqual(['row_00.png', 'row_01.png']);

  const decode = async (index: string) => {
    const { data: pixels, info } = await sharp(rowFile(index)).removeAlpha().raw().toBuffer({ resolveWithObject: true });
    return { size: [info.width, info.height], pixel(x: number, y: number) {
      const offset = (y * info.width + x) * 3;
      return [...pixels.subarray(offset, offset + 3)];
    } };
  };
  const first = await decode('00');
  const second = await decode('01');
  expect(first.size).toEqual([COMIC_WIDTH, COMIC_HEIGHT * 0.4]);
  expect(second.size).toEqual([COMIC_WIDTH, COMIC_HEIGHT * 0.6]);
  expect(first.pixel(10, 10)).toEqual([0, 0, 255]);
  expect(first.pixel(COMIC_WIDTH / 2 + 10, 10)).toEqual([255, 0, 0]);
  expect(first.pixel(COMIC_WIDTH / 2, 10)).toEqual([255, 255, 255]);
  expect(first.pixel(10, COMIC_HEIGHT * 0.35)).toEqual([255, 255, 255]);
  expect(second.pixel(COMIC_WIDTH - 10, 10)).toEqual([255, 0, 0]);

  const previous = [readFileSync(rowFile('00')), readFileSync(rowFile('01'))];
  rmSync(left);
  const failure = await exportRows();
  expect(failure.status).toBe(409);
  expect(String(failure.body)).toContain('02_background_character_speech.png');
  expect([readFileSync(rowFile('00')), readFileSync(rowFile('01'))]).toEqual(previous);

  data.panels = [{ ...panel, width: 100 }];
  saveLayout();
  writeFileSync(join(folder, 'notes.txt'), 'keep');
  expect((await exportRows()).status).toBe(303);
  expect(readdirSync(folder).sort()).toEqual(['notes.txt', 'row_00.png']);
});

it('reviews exported rows and only replaces the selected row with the approved 16:9 edit', async () => {
  const { dir, jobs } = await fixture();
  const review = '/comics/000_test/carosel';
  const folder = join(dir, 'carosel');
  mkdirSync(folder);
  const makeRow = async (index: number, width: number, height: number) => {
    const path = join(folder, `row_0${index}.png`);
    const pixels = Buffer.from(Array.from({ length: width * height }, (_, i) => [i % width, Math.floor(i / width), 0]).flat());
    await sharp(pixels, { raw: { width, height, channels: 3 } }).png().toFile(path);
    return path;
  };
  const [cropRow, resizeRow, readyRow] = await Promise.all([makeRow(0, 64, 30), makeRow(1, 64, 50), makeRow(2, 64, 36)]);
  const original = [cropRow, resizeRow, readyRow].map(file => readFileSync(file));

  const response = await routeEditorRequest(jobs, 'GET', review);
  expect(response.status).toBe(200);
  const html = String(response.body);
  const rows = [...html.matchAll(/<section[ >][\s\S]*?<\/section>/g)].map(match => match[0]);
  expect(rows).toHaveLength(3);
  expect(rows.map(row => /<p>[^<]*\b(\d+:\d+)<\/p>/.exec(row)?.[1])).toEqual(['32:15', '32:25', '16:9']);
  const asset = await routeEditorRequest(jobs, 'GET', /<img src="([^"]+)"/.exec(rows[0])![1]);
  expect(asset.type).toBe('image/png');
  expect(asset.body).toEqual(original[0]);
  expect(rows[2]).not.toContain('Approve crop');
  expect(rows[2]).not.toContain('Approve resize');
  expect([cropRow, resizeRow, readyRow].map(file => readFileSync(file))).toEqual(original);

  const approve = (row: string, mode: string, fields: Record<string, string> = {}) => {
    const form = [...row.matchAll(/<form method="post" action="([^"]+)">([\s\S]*?)<\/form>/g)]
      .find(match => match[2].includes(`name="mode" value="${mode}"`))!;
    const revision = /name="revision" value="([^"]+)"/.exec(form[2])![1];
    return routeEditorRequest(jobs, 'POST', form[1], new URLSearchParams({ mode, revision, ...fields }).toString());
  };
  expect((await approve(rows[0], 'crop', { x: '17', y: '3' })).status).toBe(400);
  expect(readFileSync(cropRow)).toEqual(original[0]);
  expect((await approve(rows[0], 'crop', { x: '13', y: '3' })).location).toBe(review);
  const expected = await sharp(original[0]).extract({ left: 13, top: 3, width: 48, height: 27 }).raw().toBuffer();
  expect(await sharp(cropRow).raw().toBuffer()).toEqual(expected);
  expect((await approve(rows[0], 'resize')).status).toBe(409);
  expect(readFileSync(resizeRow)).toEqual(original[1]);
  expect((await approve(rows[1], 'resize')).location).toBe(review);
  const resized = await sharp(resizeRow).raw().toBuffer({ resolveWithObject: true });
  expect([resized.info.width, resized.info.height]).toEqual([64, 36]);
  expect(resized.data[1]).toBeLessThan(2);
  expect(resized.data[64 * 35 * 3 + 1]).toBeGreaterThan(47);
  expect(readFileSync(readyRow)).toEqual(original[2]);
  const reopened = await routeEditorRequest(jobs, 'GET', review);
  expect([...String(reopened.body).matchAll(/· 16:9<\/p>/g)]).toHaveLength(3);
});

it('saves a smaller crop positioned farther down a wide row', async () => {
  const { dir, jobs } = await fixture();
  const review = '/comics/000_test/carosel';
  const folder = join(dir, 'carosel');
  mkdirSync(folder);
  const row = join(folder, 'row_00.png');
  const source = await sharp(Buffer.from(Array.from({ length: 240 * 120 }, (_, i) => [i % 240, Math.floor(i / 240), 0]).flat()),
    { raw: { width: 240, height: 120, channels: 3 } }).png().toBuffer();
  writeFileSync(row, source);

  const html = String((await routeEditorRequest(jobs, 'GET', review)).body);
  const action = /<form method="post" action="([^"]+)"/.exec(html)![1];
  const revision = /name="revision" value="([^"]+)"/.exec(html)![1];
  const sizeField = /<input type="range" name="([^"]+)" data-region-size\b/.exec(html)![1];
  const submit = (units: string) => routeEditorRequest(jobs, 'POST', action,
    new URLSearchParams({ revision, mode: 'crop', [sizeField]: units, x: '28', y: '32' }).toString());
  expect((await submit('14')).status).toBe(400);
  expect(readFileSync(row)).toEqual(source);
  expect((await submit('8')).location).toBe(review);
  const expected = await sharp(source).extract({ left: 28, top: 32, width: 128, height: 72 }).raw().toBuffer();
  expect(await sharp(row).raw().toBuffer()).toEqual(expected);
});

it('saves the portion of a crop outside the source as white padding', async () => {
  const { dir, jobs } = await fixture();
  const review = '/comics/000_test/carosel';
  const folder = join(dir, 'carosel');
  mkdirSync(folder);
  const row = join(folder, 'row_00.png');
  const source = await sharp(Buffer.from(Array.from({ length: 64 * 30 }, (_, i) => [i % 64, Math.floor(i / 64), 0]).flat()),
    { raw: { width: 64, height: 30, channels: 3 } }).png().toBuffer();
  writeFileSync(row, source);

  const html = String((await routeEditorRequest(jobs, 'GET', review)).body);
  const padded = [...html.matchAll(/<form method="post" action="([^"]+)">([\s\S]*?)<\/form>/g)]
    .find(match => match[2].includes('name="mode" value="pad"'))!;
  const revision = /name="revision" value="([^"]+)"/.exec(padded[2])![1];
  const submit = (fields: Record<string, string>) => routeEditorRequest(jobs, 'POST', padded[1],
    new URLSearchParams({ revision, mode: 'pad', ...fields }).toString());
  expect((await submit({ units: '1', x: '0', y: '0' })).status).toBe(400);
  expect(readFileSync(row)).toEqual(source);
  // The 128 × 72 preview canvas places the 64 × 30 image at (32, 21).
  expect((await submit({ units: '5', x: '22', y: '16' })).location).toBe(review);
  const full = await sharp(row).raw().toBuffer({ resolveWithObject: true });
  const expected = await sharp(source).extend({ left: 10, top: 5, right: 6, bottom: 10, background: 'white' }).raw().toBuffer();
  expect([full.info.width, full.info.height]).toEqual([80, 45]);
  expect(full.data).toEqual(expected);

  writeFileSync(row, source);
  expect((await submit({ units: '4', x: '37', y: '17' })).location).toBe(review);
  const partial = await sharp(source).extract({ left: 5, top: 0, width: 59, height: 30 }).png().toBuffer();
  const mixed = await sharp(partial).extend({ left: 0, top: 4, right: 5, bottom: 2, background: 'white' }).raw().toBuffer();
  expect(await sharp(row).raw().toBuffer()).toEqual(mixed);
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
