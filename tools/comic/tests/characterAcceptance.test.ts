import { afterEach, expect, it } from 'vitest';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync, utimesSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { panelsTemplate } from '../panels';
import { EditorJobs } from '../editor/jobs';
import { routeActions, routeCropAction } from '../editor/actions';
import sharp from 'sharp';
import { renderFullComic } from '../stages/fullComic';
import { generatePanelSpeech, speechFileName } from '../stages/speech';
import { stitchFullBackground } from '../detailStrip';
import { writeCharacterRecord } from '../editor/characterScene';
import { canAccept, onepassImageName, overlayImageName, readCharacterRecord, type CharacterEntry } from '../editor/characterStore';
import { validScene } from '../uiCharacter';
import { readStatus } from '../status';
import type { Codex } from '../codex';

const roots: string[] = [];
afterEach(() => roots.splice(0).forEach(r => rmSync(r, { recursive: true, force: true })));

const entry = (stage: CharacterEntry['stage'], k = 0): CharacterEntry => ({ layerOrder: 0, prompt: '', stage, drawRegion: { x: 0, y: 0, w: 5, h: 5 }, ...(stage === 'approved' ? { approvedImage: onepassImageName(0, 'Ailan') } : {}) });

function fixture(stages: CharacterEntry['stage'][]) {
  const root = mkdtempSync(join(tmpdir(), 'char-accept-')); roots.push(root);
  const dir = join(root, 'comic_src/000_test'); mkdirSync(dir, { recursive: true });
  const panels = panelsTemplate('scene.md');
  panels.panels = [{ ...panels.panels[0], width: 10, height: 10, row: 0, column: 0, characters: stages.map((_, k) => ({ character: k ? 'Bea' : 'Ailan', action: 'a', mood: 'm', dialogue: '' })) }];
  writeFileSync(join(dir, 'panels.json'), JSON.stringify(panels));
  writeFileSync(join(dir, 'status.json'), JSON.stringify({ stage: 5, completed: [3, 4], accepted: { '3': [0], '4': [0] } }));
  writeFileSync(join(dir, '00_character.json'), JSON.stringify({ characters: stages.map(entry) }));
  stages.forEach((s, k) => { if (s === 'render' || s === 'approved') writeFileSync(join(dir, onepassImageName(0, k ? 'Bea' : 'Ailan')), 'x'); });
  return { dir, jobs: new EditorJobs(root, {} as Codex) };
}
const post = (f: ReturnType<typeof fixture>, route: string, body = 'panel=1&character=0') => routeActions(f.jobs, 'POST', `/comics/000_test/${route}`, body);

const acceptPanelImage = (f: ReturnType<typeof fixture>) => routeCropAction(f.jobs, 'POST', '/comics/000_test/character-panel-image-accept', 'panel=1');

it('accepts the most recent individual scene unchanged without a generation job or panel approval', async () => {
  const f = fixture(['render', 'render']);
  const a = join(f.dir, onepassImageName(0, 'Ailan'));
  const b = join(f.dir, onepassImageName(0, 'Bea'));
  writeFileSync(a, 'newest cumulative scene');
  writeFileSync(b, 'older scene');
  utimesSync(a, 200, 200); utimesSync(b, 100, 100);
  const response = await acceptPanelImage(f);
  expect(response?.status).toBe(303);
  expect(response?.location).toBe('/comics/000_test?panel=1&stage=5');
  expect(readFileSync(join(f.dir, '00_background_and_character.png'))).toEqual(readFileSync(a));
  expect(validScene(f.dir, 0)).toBe(true);
  expect(f.jobs.list()).toHaveLength(0);
  expect(readStatus(f.dir).accepted?.['5'] ?? []).not.toContain(0);
});

it('uses the current overlay and refuses missing character images without replacing the panel', async () => {
  const f = fixture(['render']);
  const target = join(f.dir, '00_background_and_character.png');
  writeFileSync(target, 'existing panel');
  rmSync(join(f.dir, onepassImageName(0, 'Ailan')));
  expect((await acceptPanelImage(f))?.status).toBe(400);
  expect(readFileSync(target, 'utf8')).toBe('existing panel');
  writeFileSync(join(f.dir, '00_character.json'), JSON.stringify({ characters: [{ ...entry('render'), image: 'extracted' }] }));
  writeFileSync(join(f.dir, overlayImageName(0, 'Ailan')), 'positioned scene');
  expect((await acceptPanelImage(f))?.status).toBe(303);
  expect(readFileSync(target, 'utf8')).toBe('positioned scene');
});

it('publishes a legacy panel edit at the saved coordinates and rebases detail when the background is stitched again', async () => {
  const f = fixture(['render']);
  const path = (name: string) => join(f.dir, name);
  const data = JSON.parse(readFileSync(path('panels.json'), 'utf8'));
  data.panels = [0, 1, 2].map(column => ({ ...data.panels[0], width: 30, height: 50, column }));
  writeFileSync(path('panels.json'), JSON.stringify(data));
  const rects = [12, 40, 68].map((x, i) => ({ panel: i + 1, x, y: 14, width: 20, height: 30 }));
  writeFileSync(path('full_background.json'), JSON.stringify({ width: 100, height: 80, panels: [...rects].reverse() }));
  const png = (r: number, width = 20, height = 30) => sharp({ create: { width, height, channels: 3, background: { r, g: 0, b: 0 } } }).png().toBuffer();
  const clean = await png(24, 100, 80);
  const legacy = await sharp(clean).composite([{ input: await png(100), left: 40, top: 14 }]).png().toBuffer();
  writeFileSync(path('full_background.png'), clean);
  writeFileSync(path('all_characters.png'), legacy);
  writeFileSync(path('00_background_character_speech.png'), await png(250));
  writeFileSync(path(onepassImageName(0, 'Ailan')), await png(172));
  expect((await acceptPanelImage(f))?.status).toBe(303);
  const detail = readFileSync(path('full_detail.png'));
  const expected = await sharp(legacy).composite([{ input: await png(172), left: 12, top: 14 }]).png().toBuffer();
  const raw = (art: Buffer) => sharp(art).ensureAlpha().raw().toBuffer();
  expect(await raw(detail)).toEqual(await raw(expected));
  expect(await raw(await renderFullComic(f.dir))).toEqual(await raw(detail));
  expect(readFileSync(path('all_characters.png'))).toEqual(legacy);

  for (const i of [1, 2]) {
    writeFileSync(path(`0${i}_background_and_character.png`), await png(24));
    writeCharacterRecord(f.dir, i);
  }
  const status = readStatus(f.dir);
  status.accepted = { ...status.accepted, '5': [0, 1, 2] };
  writeFileSync(path('status.json'), JSON.stringify(status));
  await generatePanelSpeech({ comicDir: f.dir, status, codex: {} as Codex, ask: async () => '', log: () => {} }, 1);
  expect(await raw(readFileSync(path(speechFileName(1))))).toEqual(await raw(await png(100)));
  expect(await raw(readFileSync(path('full_comic.png')))).toEqual(await raw(detail));

  for (let i = 0; i < 3; i++) writeFileSync(path(`0${i}_background.png`), await png(45));
  await stitchFullBackground(f.dir);
  const rebuilt = path('full_detail.png');
  const redAt = async (left: number) => (await sharp(rebuilt).extract({ left, top: 100, width: 1, height: 1 }).raw().toBuffer())[0];
  expect(await redAt(100)).toBe(172);
  expect(await redAt(800)).toBe(100);
  expect(await redAt(1500)).toBe(45);
  expect(await redAt(0)).toBe(255);
});

it('canAccept: false with any non-approved, true when all approved or none', () => {
  expect(canAccept({ characters: [entry('approved'), entry('render')] })).toBe(false);
  expect(canAccept({ characters: [entry('approved'), entry('approved')] })).toBe(true);
  expect(canAccept({ characters: [] })).toBe(true);
});

it('going back from approved clears the one-pass image and later characters\' renders', () => {
  const f = fixture(['approved', 'approved']);
  expect(post(f, 'character-back').status).toBe(303);
  const rec = readCharacterRecord(f.dir, 0, 2).characters;
  expect(rec.map(c => c.stage)).toEqual(['render', 'render']);
  expect(existsSync(join(f.dir, onepassImageName(0, 'Ailan')))).toBe(true);
  expect(existsSync(join(f.dir, onepassImageName(0, 'Bea')))).toBe(false);
  expect(rec[1].approvedImage).toBeUndefined();
});

it('accept is refused with an unapproved character, recorded when all approved, and revoked by going back', () => {
  const f = fixture(['approved', 'render']);
  expect(post(f, 'character-accept', 'panel=1').status).toBe(400);
  expect(readStatus(f.dir).accepted?.['5'] ?? []).toEqual([]);
  const g = fixture(['approved']);
  expect(post(g, 'character-accept', 'panel=1').status).toBe(303);
  expect(readStatus(g.dir).accepted?.['5']).toEqual([0]);
  expect(String(routeActions(g.jobs, 'GET', '/comics/000_test?panel=1&stage=5').body)).toContain('Accept Characters');
  post(g, 'character-back');
  expect(readStatus(g.dir).accepted?.['5'] ?? []).not.toContain(0);
  expect(existsSync(join(g.dir, onepassImageName(0, 'Ailan')))).toBe(true);
});

it('a panel with no characters can be accepted directly', () => {
  const f = fixture([]);
  expect(post(f, 'character-accept', 'panel=1').status).toBe(303);
  expect(readStatus(f.dir).accepted?.['5']).toEqual([0]);
  expect(readFileSync(join(f.dir, 'status.json'), 'utf8')).toContain('"5"');
});
