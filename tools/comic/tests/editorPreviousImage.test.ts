import { afterEach, expect, it } from 'vitest';
import { existsSync, mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import sharp from 'sharp';
import { reviewCodex } from './sketchReviewCodex';
import { panelsTemplate } from '../panels';
import { EditorJobs } from '../editor/jobs';
import { routeActions } from '../editor/actions';
import { routeEditor } from '../editor/app';
import { revision } from '../editor/panelEditor';

const roots: string[] = [];
afterEach(() => roots.splice(0).forEach(root => rmSync(root, { recursive: true, force: true })));

const pixel = async (path: string) => Array.from((await sharp(path).raw().toBuffer()).subarray(0, 3));
const RED = [255, 0, 0], BLUE = [0, 0, 255], GREEN = [0, 128, 0];

function setup() {
  const root = mkdtempSync(join(tmpdir(), 'editor-previous-')); roots.push(root);
  const dir = join(root, 'comic_src/000_test'); mkdirSync(dir, { recursive: true });
  const panels = panelsTemplate('scene.md');
  panels.panels = [{ ...panels.panels[0], width: 100, height: 100, row: 0, column: 0, background: { mode: 'generate', description: 'Room' } }];
  const text = JSON.stringify(panels);
  writeFileSync(join(dir, 'panels.json'), text);
  writeFileSync(join(dir, 'status.json'), JSON.stringify({ stage: 5, completed: [3, 4], accepted: { '3': [0], '4': [0] } }));
  let colour = 'red';
  const jobs = new EditorJobs(root, reviewCodex(() => sharp({ create: { width: 800, height: 800, channels: 3, background: colour } }).png().toBuffer()).codex as never);
  const generate = async (c: string) => {
    colour = c;
    const form = new URLSearchParams({ panel: '1', revision: revision(text), stage: '5', scope: 'stage' }).toString();
    routeActions(jobs, 'POST', '/comics/000_test/sketch', form);
    for (let i = 0; i < 200 && jobs.get('000_test').state === 'running'; i++) await new Promise(r => setTimeout(r, 5));
    routeActions(jobs, 'POST', '/jobs/000_test/prompt/submit', new URLSearchParams({ revision: jobs.get('000_test').promptReview!.request.revision }).toString());
    for (let i = 0; i < 200 && jobs.get('000_test').state === 'running'; i++) await new Promise(r => setTimeout(r, 5));
  };
  return { root, dir, jobs, generate };
}

it('keeps exactly one previous version when a candidate replaces a stage image', async () => {
  const { dir, jobs, generate } = setup();
  await generate('red'); jobs.accept('000_test');
  expect(existsSync(join(dir, '00_background_and_character_previous.png'))).toBe(false);
  await generate('blue'); jobs.accept('000_test');
  expect(await pixel(join(dir, '00_background_and_character.png'))).toEqual(BLUE);
  expect(await pixel(join(dir, '00_background_and_character_previous.png'))).toEqual(RED);
  await generate('green'); jobs.accept('000_test');
  expect(await pixel(join(dir, '00_background_and_character.png'))).toEqual(GREEN);
  expect(await pixel(join(dir, '00_background_and_character_previous.png'))).toEqual(BLUE);
});

it('keeps only the last version as previous across repeated generations', async () => {
  const { dir, generate } = setup();
  await generate('red'); await generate('blue'); await generate('green');
  expect(await pixel(join(dir, '00_background_and_character.png'))).toEqual(GREEN);
  expect(await pixel(join(dir, '00_background_and_character_previous.png'))).toEqual(BLUE);
});

it('offers a Previous version comparison only when the file exists', async () => {
  const { root, jobs, generate } = setup();
  await generate('red'); jobs.accept('000_test');
  expect(String(routeEditor(root, '/comics/000_test?panel=1&stage=5').body)).not.toContain('Previous version');
  await generate('blue'); jobs.accept('000_test');
  const html = String(routeEditor(root, '/comics/000_test?panel=1&stage=5').body);
  expect(html).toContain('Previous version');
  const url = /data-url="([^"]*00_background_and_character_previous\.png[^"]*)"/.exec(html)![1];
  const served = routeEditor(root, url.split('?')[0]);
  expect(served.status).toBe(200);
  expect(Array.from((await sharp(served.body as Buffer).raw().toBuffer()).subarray(0, 3))).toEqual(RED);
});
