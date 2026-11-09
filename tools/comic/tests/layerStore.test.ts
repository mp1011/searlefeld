import { afterEach, expect, it } from 'vitest';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { routeEditor } from '../editor/app';
import { routeActions } from '../editor/actions';
import { EditorJobs } from '../editor/jobs';
import { LOCATION_DIR } from '../editor/layerSplitterView';
import { layerPaths, type LayerRecord } from '../editor/layerExtract';
import { deleteLayer, listLayers, updateLayer } from '../editor/layerStore';

const roots: string[] = [];
afterEach(() => roots.splice(0).forEach(r => rmSync(r, { recursive: true, force: true })));
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');

function addLayer(root: string, source: string, name: string, order: number) {
  const { dir, png, json } = layerPaths(root, source, name);
  mkdirSync(dir, { recursive: true });
  const record: LayerRecord = { source, name, order, region: { x: 1, y: 2, width: 3, height: 4 }, prompt: 'p', created: '2026-01-01T00:00:00.000Z' };
  writeFileSync(png, PNG); writeFileSync(json, JSON.stringify(record));
  return { png, json };
}
function fixture() {
  const root = mkdtempSync(join(tmpdir(), 'layer-store-')); roots.push(root);
  const loc = join(root, LOCATION_DIR);
  mkdirSync(join(loc, 'apartment'), { recursive: true });
  writeFileSync(join(loc, 'apartment/a.png'), PNG); writeFileSync(join(loc, 'apartment/b.png'), PNG);
  addLayer(root, 'apartment/a.png', 'Couch', 2);
  addLayer(root, 'apartment/a.png', 'Lamp', 1);
  addLayer(root, 'apartment/b.png', 'Rug', 1);
  return root;
}

it('lists only the layers of the given source, lowest order first', () => {
  const root = fixture();
  expect(listLayers(root, 'apartment/a.png').map(l => [l.name, l.order])).toEqual([['Lamp', 1], ['Couch', 2]]);
  expect(listLayers(root, 'apartment/b.png').map(l => l.name)).toEqual(['Rug']);
  expect(listLayers(root, '../escape.png')).toEqual([]);
});

it('updates name and order in the JSON, keeping the PNG/JSON pair', () => {
  const root = fixture();
  updateLayer(root, 'apartment/a.png', 'lamp', 'Floor lamp', '5');
  const { json, png } = layerPaths(root, 'apartment/a.png', 'Lamp');
  expect(JSON.parse(readFileSync(json, 'utf8'))).toMatchObject({ name: 'Floor lamp', order: 5, region: { x: 1, y: 2, width: 3, height: 4 } });
  expect(existsSync(png)).toBe(true);
});

it.each([['duplicate name (any case)', 'COUCH', '1'], ['empty name', ' ', '1'], ['decimal order', 'Lamp', '1.5'], ['order 0', 'Lamp', '0'], ['text order', 'Lamp', 'x']])('rejects %s', (_, name, order) => {
  const root = fixture();
  expect(() => updateLayer(root, 'apartment/a.png', 'lamp', name, order)).toThrow();
  expect(listLayers(root, 'apartment/a.png').find(l => l.slug === 'lamp')).toMatchObject({ name: 'Lamp', order: 1 });
});

it('allows keeping the same name while changing order', () => {
  const root = fixture();
  updateLayer(root, 'apartment/a.png', 'lamp', 'lamp', '9');
  expect(listLayers(root, 'apartment/a.png').find(l => l.slug === 'lamp')).toMatchObject({ name: 'lamp', order: 9 });
});

it('deletes both files and leaves other layers alone', () => {
  const root = fixture();
  const { png, json } = layerPaths(root, 'apartment/a.png', 'Lamp');
  deleteLayer(root, 'apartment/a.png', 'lamp');
  expect(existsSync(png)).toBe(false); expect(existsSync(json)).toBe(false);
  expect(listLayers(root, 'apartment/a.png').map(l => l.name)).toEqual(['Couch']);
  expect(() => deleteLayer(root, 'apartment/a.png', 'lamp')).toThrow(/no longer exists/);
});

const jobsFor = (root: string) => new EditorJobs(root, {} as never);
const body = (res: { body: string | Buffer }) => String(res.body);
const form = (o: Record<string, string>) => new URLSearchParams(o).toString();

it('shows the selected source layers with names, orders, outlines and an empty state', () => {
  const root = fixture();
  const page = body(routeEditor(root, '/layer-splitter?source=apartment%2Fa.png'));
  expect(page).toContain('value="Lamp"'); expect(page).toContain('value="Couch"');
  expect(page).not.toContain('value="Rug"');
  expect(page).toContain('data-layer-box="1,2,3,4"');
  expect(page).toContain('/assets/references/location_layers/apartment/a/lamp.png');
  rmSync(layerPaths(root, 'apartment/b.png', 'Rug').dir, { recursive: true });
  expect(body(routeEditor(root, '/layer-splitter?source=apartment%2Fb.png'))).toContain('No layers have been extracted');
});

it('serves a layer thumbnail', () => {
  const res = routeEditor(fixture(), '/assets/references/location_layers/apartment/a/lamp.png');
  expect(res.status).toBe(200); expect(res.type).toBe('image/png');
});

it('POST update then GET reflects the change; a clash is reported', () => {
  const root = fixture(), jobs = jobsFor(root);
  const ok = routeActions(jobs, 'POST', '/layer-splitter/layers/update', form({ source: 'apartment/a.png', slug: 'lamp', name: 'Torch', order: '7' }));
  expect(ok.status).toBe(303);
  const page = body(routeActions(jobs, 'GET', String(ok.location)));
  expect(page).toContain('value="Torch"'); expect(page).toContain('value="7"');
  const bad = routeActions(jobs, 'POST', '/layer-splitter/layers/update', form({ source: 'apartment/a.png', slug: 'lamp', name: 'couch', order: '1' }));
  expect(bad.status).toBe(409); expect(body(bad)).toContain('role="alert"');
});

it('POST delete asks for confirmation first, then deletes', () => {
  const root = fixture(), jobs = jobsFor(root);
  const data = { source: 'apartment/a.png', slug: 'lamp' };
  const ask = routeActions(jobs, 'POST', '/layer-splitter/layers/delete', form(data));
  expect(ask.status).toBe(200); expect(body(ask)).toContain('name="confirm"');
  expect(listLayers(root, 'apartment/a.png')).toHaveLength(2);
  const done = routeActions(jobs, 'POST', '/layer-splitter/layers/delete', form({ ...data, confirm: '1' }));
  expect(done.status).toBe(303);
  expect(body(routeActions(jobs, 'GET', String(done.location)))).not.toContain('value="Lamp"');
});

it('offers Layer / Original / Layer + Original view buttons per layer, wired by the page script', () => {
  const root = fixture();
  const page = body(routeEditor(root, '/layer-splitter?source=apartment%2Fa.png'));
  expect(page.match(/data-view-mode="layer"/g)).toHaveLength(2);
  for (const label of ['>Layer<', '>Original<', '>Layer + Original<']) expect(page).toContain(label);
  expect(page).toContain('src="/assets/references/location/apartment/a.png"');
  const script = body(routeEditor(root, '/assets/layer-splitter.js'));
  expect(script).toContain('data-view-mode'); expect(script).toContain("'both'");
});
