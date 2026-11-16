import { afterEach, expect, it } from 'vitest';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync, utimesSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { panelsTemplate } from '../panels';
import { EditorJobs } from '../editor/jobs';
import { routeActions } from '../editor/actions';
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

it('accepts the most recent individual scene unchanged without a generation job or panel approval', () => {
  const f = fixture(['render', 'render']);
  const a = join(f.dir, onepassImageName(0, 'Ailan'));
  const b = join(f.dir, onepassImageName(0, 'Bea'));
  writeFileSync(a, 'newest cumulative scene');
  writeFileSync(b, 'older scene');
  utimesSync(a, 200, 200); utimesSync(b, 100, 100);
  const response = post(f, 'character-panel-image-accept', 'panel=1');
  expect(response.status).toBe(303);
  expect(response.location).toBe('/comics/000_test?panel=1&stage=5');
  expect(readFileSync(join(f.dir, '00_background_and_character.png'))).toEqual(readFileSync(a));
  expect(validScene(f.dir, 0)).toBe(true);
  expect(f.jobs.list()).toHaveLength(0);
  expect(readStatus(f.dir).accepted?.['5'] ?? []).not.toContain(0);
});

it('uses the current overlay and refuses missing character images without replacing the panel', () => {
  const f = fixture(['render']);
  const target = join(f.dir, '00_background_and_character.png');
  writeFileSync(target, 'existing panel');
  rmSync(join(f.dir, onepassImageName(0, 'Ailan')));
  expect(post(f, 'character-panel-image-accept', 'panel=1').status).toBe(400);
  expect(readFileSync(target, 'utf8')).toBe('existing panel');
  writeFileSync(join(f.dir, '00_character.json'), JSON.stringify({ characters: [{ ...entry('render'), image: 'extracted' }] }));
  writeFileSync(join(f.dir, overlayImageName(0, 'Ailan')), 'positioned scene');
  expect(post(f, 'character-panel-image-accept', 'panel=1').status).toBe(303);
  expect(readFileSync(target, 'utf8')).toBe('positioned scene');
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
  expect(existsSync(join(f.dir, onepassImageName(0, 'Ailan')))).toBe(false);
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
  expect(String(routeActions(g.jobs, 'GET', '/comics/000_test?panel=1&stage=5&character=ailan').body)).toContain('Accept Characters');
  post(g, 'character-back');
  expect(readStatus(g.dir).accepted?.['5'] ?? []).not.toContain(0);
  expect(existsSync(join(g.dir, onepassImageName(0, 'Ailan')))).toBe(false);
});

it('a panel with no characters can be accepted directly', () => {
  const f = fixture([]);
  expect(post(f, 'character-accept', 'panel=1').status).toBe(303);
  expect(readStatus(f.dir).accepted?.['5']).toEqual([0]);
  expect(readFileSync(join(f.dir, 'status.json'), 'utf8')).toContain('"5"');
});
