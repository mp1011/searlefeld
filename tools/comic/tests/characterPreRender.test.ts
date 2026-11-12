import { afterEach, expect, it } from 'vitest';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { panelsTemplate } from '../panels';
import { EditorJobs } from '../editor/jobs';
import { routeActions } from '../editor/actions';
import { LOCATION_DIR } from '../editor/layerSplitterView';
import { layerPaths, type LayerRecord } from '../editor/layerExtract';
import { confirmPreRender, readCharacterRecord, returnToPreRender, saveCharacterInputs } from '../editor/characterStore';

const roots: string[] = [];
afterEach(() => roots.splice(0).forEach(r => rmSync(r, { recursive: true, force: true })));
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');
const SOURCE = 'apartment/a.png';

function fixture() {
  const root = mkdtempSync(join(tmpdir(), 'char-prerender-')); roots.push(root);
  mkdirSync(join(root, LOCATION_DIR, 'apartment'), { recursive: true });
  writeFileSync(join(root, LOCATION_DIR, SOURCE), PNG);
  for (const [name, order] of [['Couch', 2], ['Lamp', 1]] as const) {
    const { dir, png, json } = layerPaths(root, SOURCE, name);
    mkdirSync(dir, { recursive: true });
    const record: LayerRecord = { source: SOURCE, name, order, region: { x: 0, y: 0, width: 1, height: 1 }, prompt: '', created: '2026-01-01T00:00:00.000Z' };
    writeFileSync(png, PNG); writeFileSync(json, JSON.stringify(record));
  }
  const dir = join(root, 'comic_src/000_test'); mkdirSync(dir, { recursive: true });
  const panels = panelsTemplate('scene.md');
  panels.panels = [{ ...panels.panels[0], width: 100, height: 100, row: 0, column: 0, characters: [
    { character: 'Ailan', action: 'a', mood: 'm', dialogue: '' }, { character: 'Bea', action: 'b', mood: 'm', dialogue: '' }] }];
  writeFileSync(join(dir, 'panels.json'), JSON.stringify(panels));
  writeFileSync(join(dir, 'status.json'), JSON.stringify({ stage: 5, completed: [3, 4], accepted: { '3': [0], '4': [0] } }));
  writeFileSync(join(dir, '00_background.png'), PNG);
  writeFileSync(join(dir, '00_background.json'), JSON.stringify({ source: SOURCE, region: { x: 0, y: 0, width: 1, height: 1 }, blur: {} }));
  const jobs = new EditorJobs(root, { runNonInteractive: async () => { throw new Error('no agent'); }, runInteractive: async () => { throw new Error('no agent'); } });
  return { root, dir, jobs, file: join(dir, '00_character.json') };
}
const form = (o: Record<string, string>) => new URLSearchParams({ panel: '1', character: '0', layerOrder: '1', prompt: 'wave', x: '10', y: '20', width: '30', height: '40', ...o });

it.each([
  ['outside the panel', { x: '1000', width: '500' }],
  ['zero size', { width: '0' }],
  ['negative', { x: '-5' }],
  ['non-integer', { y: '1.5' }],
  ['partial region', { height: '' }],
  ['fractional layer order', { layerOrder: '1.5' }],
  ['unknown layer order', { layerOrder: '9' }],
])('rejects %s and writes nothing', (_n, bad) => {
  const f = fixture();
  expect(() => saveCharacterInputs(f.root, '000_test', form(bad))).toThrow();
  expect(existsSync(f.file)).toBe(false);
});

it('saves and reloads the same values per character', () => {
  const f = fixture();
  saveCharacterInputs(f.root, '000_test', form({}));
  saveCharacterInputs(f.root, '000_test', form({ character: '1', layerOrder: '0', prompt: 'sit', x: '0', y: '0', width: '5', height: '6' }));
  expect(readCharacterRecord(f.dir, 0, 2).characters).toEqual([
    { layerOrder: 1, drawRegion: { x: 10, y: 20, w: 30, h: 40 }, prompt: 'wave', stage: 'pre-render' },
    { layerOrder: 0, drawRegion: { x: 0, y: 0, w: 5, h: 6 }, prompt: 'sit', stage: 'pre-render' },
  ]);
});

it('refuses confirm without a region, then confirms and preserves values on return', () => {
  const f = fixture();
  saveCharacterInputs(f.root, '000_test', form({ x: '', y: '', width: '', height: '' }));
  expect(() => confirmPreRender(f.root, '000_test', form({ x: '', y: '', width: '', height: '' }))).toThrow();
  expect(readCharacterRecord(f.dir, 0, 2).characters[0].stage).toBe('pre-render');
  saveCharacterInputs(f.root, '000_test', form({}));
  confirmPreRender(f.root, '000_test', form({}));
  const confirmed = readCharacterRecord(f.dir, 0, 2).characters[0];
  expect(confirmed.stage).toBe('positional');
  returnToPreRender(f.root, '000_test', form({}));
  expect(readCharacterRecord(f.dir, 0, 2).characters[0]).toEqual({ ...confirmed, stage: 'pre-render' });
});

it('saving inputs from a later stage returns to Pre-Render and erases later-stage data and files', () => {
  const f = fixture();
  saveCharacterInputs(f.root, '000_test', form({}));
  confirmPreRender(f.root, '000_test', form({}));
  const stale = ['00_character_0_positional.png', '00_character_0_placeholder.png', '00_character_0_full.png'].map(n => join(f.dir, n));
  stale.forEach(p => writeFileSync(p, PNG));
  const entry = readCharacterRecord(f.dir, 0, 2).characters[0];
  writeFileSync(f.file, JSON.stringify({ characters: [{ ...entry, stage: 'approved', placeholderRect: { x: 1, y: 1, w: 2, h: 2 } }, { layerOrder: 0, prompt: '', stage: 'pre-render' }] }));
  expect(() => saveCharacterInputs(f.root, '000_test', form({ prompt: 'changed' }))).not.toThrow();
  expect(readCharacterRecord(f.dir, 0, 2).characters[0]).toEqual({ layerOrder: 1, drawRegion: { x: 10, y: 20, w: 30, h: 40 }, prompt: 'changed', stage: 'pre-render' });
  stale.forEach(p => expect(existsSync(p)).toBe(false));
});

it('confirming a stage redirects to that character\'s edit page, not the main page', () => {
  const f = fixture();
  routeActions(f.jobs, 'POST', '/comics/000_test/character-inputs', form({}).toString());
  const r = routeActions(f.jobs, 'POST', '/comics/000_test/character-confirm', form({}).toString());
  expect(r.status).toBe(303);
  expect(r.location).toBe('/comics/000_test?panel=1&stage=5&character=ailan');
});

it('edit page phase nav: reached phases link, later ones disabled; earlier phase view keeps saved data', () => {
  const f = fixture();
  saveCharacterInputs(f.root, '000_test', form({}));
  confirmPreRender(f.root, '000_test', form({}));
  const saved = readFileSync(f.file, 'utf8');
  const get = (q = '') => String(routeActions(f.jobs, 'GET', `/comics/000_test?panel=1&stage=5&character=ailan${q}`).body);
  const current = get();
  expect(current).toMatch(/<a role="button" href="[^"]*phase=1"/);
  expect(current).toMatch(/<a role="button" href="[^"]*phase=2"/);
  expect(current).toMatch(/<span class="disabled"[^>]*>3\. Full Render/);
  expect(current).toMatch(/<span class="disabled"[^>]*>4\. Accepted/);
  expect(current).not.toContain('name="layerOrder"');
  const first = get('&phase=1');
  expect(first).toContain('name="layerOrder"');
  expect(first).not.toContain('Character 2: Bea');
  expect(readFileSync(f.file, 'utf8')).toBe(saved);
  expect(get('&phase=4')).toBe(current);
  expect(get('&phase=abc')).toBe(current);
});

it('Character stage lists both characters with controls and no generate/tweak buttons; POST persists', () => {
  const f = fixture();
  const get = () => String(routeActions(f.jobs, 'GET', '/comics/000_test?panel=1&stage=5&character=ailan').body);
  const page = get();
  expect(page).toContain('Ailan');
  expect(page.match(/Confirm Pre-Render/g)).toHaveLength(1); // edit page is scoped to the one character
  expect(page).toContain('name="layerOrder"'); expect(page).toContain('name="prompt"'); expect(page).toContain('data-region-image');
  expect(page).not.toContain('Save inputs');
  for (const gone of ['Generate Image', 'Regenerate Image', 'Tweak Image', 'Edit Region', 'Preview Sketch']) expect(page).not.toContain(gone);
  const ok = routeActions(f.jobs, 'POST', '/comics/000_test/character-inputs', form({}).toString());
  expect(ok.status).toBe(303);
  expect(get()).toContain('value="wave"'.replace('value="wave"', '>wave</textarea>'));
  expect(routeActions(f.jobs, 'POST', '/comics/000_test/character-inputs', form({ layerOrder: '9' }).toString()).status).toBe(400);
  expect(routeActions(f.jobs, 'POST', '/comics/000_test/character-inputs', form({ width: '9999' }).toString()).status).toBe(400);
  expect(routeActions(f.jobs, 'POST', '/comics/000_test/character-confirm', form({ character: '1', x: '', y: '', width: '', height: '' }).toString()).status).toBe(400);
  expect(routeActions(f.jobs, 'POST', '/comics/000_test/character-confirm', form({}).toString()).status).toBe(303);
  expect(get()).not.toContain('Return to Pre-Render');
  expect(readFileSync(f.file, 'utf8')).toContain('"prompt": "wave"');
  expect(readFileSync(f.file, 'utf8')).toContain('positional');
});
