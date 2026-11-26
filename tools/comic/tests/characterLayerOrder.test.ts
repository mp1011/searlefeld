import { afterEach, describe, expect, it } from 'vitest';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { panelsTemplate } from '../panels';
import { EditorJobs } from '../editor/jobs';
import { routeActions } from '../editor/actions';
import { LOCATION_DIR } from '../editor/layerSplitterView';
import { layerPaths, type LayerRecord } from '../editor/layerExtract';
import { frontLayerPaths } from '../editor/extractCharacter';
import { readCharacterRecord, saveLayerOrder } from '../editor/characterStore';

const roots: string[] = [];
afterEach(() => roots.splice(0).forEach(r => rmSync(r, { recursive: true, force: true })));
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');
const SOURCE = 'apartment/a.png';

function fixture() {
  const root = mkdtempSync(join(tmpdir(), 'char-layerorder-')); roots.push(root);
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
const form = (o: Record<string, string>) => new URLSearchParams({ panel: '1', character: '0', layerOrder: '1', ...o });
const get = (f: ReturnType<typeof fixture>, q = '') => String(routeActions(f.jobs, 'GET', `/comics/000_test?panel=1&stage=5&character=ailan${q}`).body);

it.each([['fractional', '1.5'], ['unknown', '9'], ['negative', '-1']])('rejects a %s layer order and writes nothing', (_n, layerOrder) => {
  const f = fixture();
  expect(() => saveLayerOrder(f.root, '000_test', form({ layerOrder }))).toThrow();
  expect(readCharacterRecord(f.dir, 0, 2).characters[0].layerOrder).toBe(0);
});

it('saves a valid layer order without changing the stage', () => {
  const f = fixture();
  saveLayerOrder(f.root, '000_test', form({ layerOrder: '2' }));
  expect(readCharacterRecord(f.dir, 0, 2).characters.map(c => [c.layerOrder, c.stage])).toEqual([[2, 'render'], [0, 'render']]);
});

it('a new character opens straight in Render: no Pre-Render phase, region drawing or confirm button', () => {
  const f = fixture();
  const page = get(f);
  expect(page).toContain('1. Render'); expect(page).toContain('2. Accepted');
  expect(page).toContain('name="layerOrder"'); expect(page).toContain('name="tweak"');
  for (const gone of ['Pre-Render', 'Confirm', 'data-region-image', 'Positional', 'Full Render']) expect(page).not.toContain(gone);
  expect(page).toContain('action="/comics/000_test/character-generate"');
});

it('the layer order dropdown shows layer names beside the numbers', () => {
  const page = get(fixture());
  expect(page).toContain('>1 (Lamp)</option>');
  expect(page).toContain('>2 (Couch)</option>');
  expect(page).toContain('>0 (nothing in front)</option>');
});

it('the character is drawn in front of the selected layer: only higher layers cover it', () => {
  const f = fixture();
  const names = (order: number) => frontLayerPaths(f.root, f.dir, 0, order).map(p => (p.match(/(Couch|Lamp)/i) ?? [])[0]?.toLowerCase());
  expect(names(0)).toEqual([]);
  expect(names(1)).toEqual(['couch']);
  expect(names(2)).toEqual([]);
});

it('a legacy pre-render record loads as render', () => {
  const f = fixture();
  writeFileSync(f.file, JSON.stringify({ characters: [{ layerOrder: 1, drawRegion: { x: 1, y: 1, w: 1, h: 1 }, prompt: 'p', stage: 'pre-render' }] }));
  const [c] = readCharacterRecord(f.dir, 0, 2).characters;
  expect(c).toEqual({ layerOrder: 1, prompt: 'p', stage: 'render' });
  expect(routeActions(f.jobs, 'GET', '/comics/000_test?panel=1&stage=5&character=ailan').status).toBe(200);
});

describe('POST /character-layer', () => {
  const post = (f: ReturnType<typeof fixture>, jobs: EditorJobs, order: string) => routeActions(jobs, 'POST', '/comics/000_test/character-layer', new URLSearchParams({ panel: '1', character: '0', layerOrder: order }).toString());
  it('saves a valid order, redirects to the character view and starts no job', () => {
    const f = fixture(); const jobs = f.jobs;
    const res = post(f, jobs, '2');
    expect(res.status).toBe(303);
    expect(res.location).toContain('stage=5&character=');
    expect(readCharacterRecord(f.dir, 0, 2).characters[0].layerOrder).toBe(2);
    expect(jobs.list()).toEqual([]);
  });
  it('rejects an invalid order with 422 and leaves the record unchanged', () => {
    const f = fixture(); const jobs = f.jobs;
    expect(post(f, jobs, '9').status).toBe(422);
    expect(readCharacterRecord(f.dir, 0, 2).characters[0].layerOrder).toBe(0);
    expect(jobs.list()).toEqual([]);
  });
});
