import { afterEach, expect, it } from 'vitest';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { panelsTemplate } from '../panels';
import { EditorJobs } from '../editor/jobs';
import { routeActions } from '../editor/actions';
import { canAccept, fullImageName, readCharacterRecord, type CharacterEntry } from '../editor/characterStore';
import { readStatus } from '../status';
import type { Codex } from '../codex';

const roots: string[] = [];
afterEach(() => roots.splice(0).forEach(r => rmSync(r, { recursive: true, force: true })));

const entry = (stage: CharacterEntry['stage']): CharacterEntry => ({ layerOrder: 0, prompt: '', stage, drawRegion: { x: 0, y: 0, w: 5, h: 5 }, placeholderRect: { x: 0, y: 0, w: 5, h: 5 } });

function fixture(stages: CharacterEntry['stage'][]) {
  const root = mkdtempSync(join(tmpdir(), 'char-accept-')); roots.push(root);
  const dir = join(root, 'comic_src/000_test'); mkdirSync(dir, { recursive: true });
  const panels = panelsTemplate('scene.md');
  panels.panels = [{ ...panels.panels[0], width: 10, height: 10, row: 0, column: 0, characters: stages.map(() => ({ character: 'Ailan', action: 'a', mood: 'm', dialogue: '' })) }];
  writeFileSync(join(dir, 'panels.json'), JSON.stringify(panels));
  writeFileSync(join(dir, 'status.json'), JSON.stringify({ stage: 5, completed: [3, 4], accepted: { '3': [0], '4': [0] } }));
  writeFileSync(join(dir, '00_character.json'), JSON.stringify({ characters: stages.map(entry) }));
  stages.forEach((s, k) => { if (s === 'full' || s === 'approved') writeFileSync(join(dir, fullImageName(0, k)), 'x'); });
  return { dir, jobs: new EditorJobs(root, {} as Codex) };
}
const post = (f: ReturnType<typeof fixture>, route: string, body = 'panel=1&character=0') => routeActions(f.jobs, 'POST', `/comics/000_test/${route}`, body);

it('canAccept: false with any non-approved, true when all approved or none', () => {
  expect(canAccept({ characters: [entry('approved'), entry('full')] })).toBe(false);
  expect(canAccept({ characters: [entry('approved'), entry('approved')] })).toBe(true);
  expect(canAccept({ characters: [] })).toBe(true);
});

it('going back from approved clears the full render and later characters\' renders', () => {
  const f = fixture(['approved', 'approved']);
  expect(post(f, 'character-positional-back').status).toBe(303);
  const rec = readCharacterRecord(f.dir, 0, 2).characters;
  expect(rec.map(c => c.stage)).toEqual(['positional', 'full']);
  expect(existsSync(join(f.dir, fullImageName(0, 0)))).toBe(false);
  expect(existsSync(join(f.dir, fullImageName(0, 1)))).toBe(false);
});

it('accept is refused with an unapproved character, recorded when all approved, and revoked by going back', () => {
  const f = fixture(['approved', 'full']);
  expect(post(f, 'character-accept', 'panel=1').status).toBe(400);
  expect(readStatus(f.dir).accepted?.['5'] ?? []).toEqual([]);
  const g = fixture(['approved']);
  expect(post(g, 'character-accept', 'panel=1').status).toBe(303);
  expect(readStatus(g.dir).accepted?.['5']).toEqual([0]);
  expect(String(routeActions(g.jobs, 'GET', '/comics/000_test?panel=1&stage=5&character=ailan').body)).toContain('Accept Characters');
  post(g, 'character-back');
  expect(readStatus(g.dir).accepted?.['5'] ?? []).not.toContain(0);
  expect(existsSync(join(g.dir, fullImageName(0, 0)))).toBe(false);
});

it('a panel with no characters can be accepted directly', () => {
  const f = fixture([]);
  expect(post(f, 'character-accept', 'panel=1').status).toBe(303);
  expect(readStatus(f.dir).accepted?.['5']).toEqual([0]);
  expect(readFileSync(join(f.dir, 'status.json'), 'utf8')).toContain('"5"');
});
