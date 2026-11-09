import { afterEach, expect, it, vi } from 'vitest';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { routeEditor } from '../editor/app';
import { routeActions } from '../editor/actions';
import { EditorJobs } from '../editor/jobs';
import { REGION_MATH } from '../editor/regionView';

const roots: string[] = [];
afterEach(() => roots.splice(0).forEach(r => rmSync(r, { recursive: true, force: true })));
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');

function fixture() {
  const root = mkdtempSync(join(tmpdir(), 'editor-splitter-')); roots.push(root);
  const loc = join(root, 'agent_docs/comic_notes/reference_images/location');
  mkdirSync(join(loc, 'apartment'), { recursive: true }); mkdirSync(join(loc, 'street'), { recursive: true });
  writeFileSync(join(loc, 'apartment/a.png'), PNG); writeFileSync(join(loc, 'street/b.png'), PNG);
  writeFileSync(join(loc, 'street/notes.txt'), 'x');
  writeFileSync(join(root, 'agent_docs/comic_notes/reference_images/outside.png'), PNG);
  return root;
}
const form = (over: Record<string, string> = {}) => new URLSearchParams({
  source: 'apartment/a.png', x: '1', y: '2', width: '30', height: '40', prompt: 'a lamp', name: 'lamp', order: '1', ...over,
}).toString();
const post = (root: string, body: string) => routeActions(new EditorJobs(root, {} as never), 'POST', '/layer-splitter', body);

it('links the splitter from the index', () => {
  const body = String(routeEditor(fixture(), '/').body);
  expect(body).toContain('href="/layer-splitter"');
});

it('lists nested location images in a select, skipping non-images', () => {
  const res = routeEditor(fixture(), '/layer-splitter');
  const html = String(res.body);
  expect(res.status).toBe(200);
  expect(html).toContain('<select');
  expect(html).toContain('apartment/a.png'); expect(html).toContain('street/b.png');
  expect(html).not.toContain('notes.txt'); expect(html).not.toContain('outside.png');
  expect(html).toContain('data-region-image'); expect(html).toContain('name="order"'); expect(html).toContain('name="name"');
  expect(String(routeEditor(fixture(), '/assets/layer-splitter.js').body)).toContain('change');
});

it('accepts a valid request and redirects to its extraction page', async () => {
  const root = fixture();
  const jobs = new EditorJobs(root, { runNonInteractive: async () => ({ exitCode: 1, output: 'nope' }) } as never);
  const res = routeActions(jobs, 'POST', '/layer-splitter', form());
  expect(res.status).toBe(303);
  const id = String(res.location).split('/').pop()!;
  await vi.waitFor(() => expect(jobs.layers.get(id).state).toBe('failed'));
  expect(String(routeActions(jobs, 'GET', String(res.location)).body)).toContain('No layer was saved');
});

it.each([
  ['no rectangle', { width: '', height: '' }],
  ['zero-size rectangle', { width: '0' }],
  ['empty name', { name: '  ' }],
  ['missing order', { order: '' }],
  ['non-integer order', { order: '1.5' }],
  ['text order', { order: 'abc' }],
  ['background order 0', { order: '0' }],
  ['parent path', { source: '../x.png' }],
  ['outside location dir', { source: '../outside.png' }],
  ['non-image', { source: 'street/notes.txt' }],
  ['missing source', { source: '' }],
])('rejects %s with a message', (_, over) => {
  const res = post(fixture(), form(over));
  expect(res.status).toBe(400);
  expect(String(res.body)).toContain('role="alert"');
});

it('converts drag points to a source-pixel box', () => {
  const { regionBox } = new Function(`${REGION_MATH}; return { regionBox };`)() as { regionBox: (a: { x: number; y: number }, b: { x: number; y: number }) => Record<string, number> };
  expect(regionBox({ x: 50, y: 20 }, { x: 10, y: 60 })).toEqual({ x: 10, y: 20, width: 40, height: 40 });
});

it('shows a spinner with agent output and terminate while extracting, and survives navigating away', async () => {
  const root = fixture();
  let release!: () => void;
  const jobs = new EditorJobs(root, { runNonInteractive: async (_d: string, _p: string, hooks: { onOutput?: (c: string) => void; signal?: AbortSignal }) => {
    hooks.onOutput?.('drawing...\n');
    await new Promise<void>(r => { release = r; hooks.signal?.addEventListener('abort', () => r()); });
    return { exitCode: 1, output: '' };
  } } as never);
  const res = routeActions(jobs, 'POST', '/layer-splitter', form());
  const id = String(res.location).split('/').pop()!;
  await vi.waitFor(() => expect(jobs.layers.progress(id).output).toBe('drawing...\n'));
  const page = String(routeActions(jobs, 'GET', String(res.location)).body);
  expect(page).toContain('data-open-agent-output'); expect(page).toContain('Terminate Session');
  expect(page).toContain(`data-progress-url="/layer-splitter/jobs/${id}/progress"`);
  const back = String(routeActions(jobs, 'GET', '/layer-splitter').body);
  expect(back).toContain('data-open-agent-output'); expect(back).toContain('data-region-image');
  expect(JSON.parse(String(routeActions(jobs, 'GET', `/layer-splitter/jobs/${id}/progress`).body))).toMatchObject({ busy: true, output: 'drawing...\n' });
  expect(String(routeEditor(root, '/assets/layer-splitter.js').body)).not.toContain('location.reload');
  expect(routeActions(jobs, 'POST', `/layer-splitter/jobs/${id}/terminate`).status).toBe(303);
  await vi.waitFor(() => expect(jobs.layers.progress(id).busy).toBe(false));
  expect(jobs.layers.get(id).state).toBe('failed');
  expect(String(routeActions(jobs, 'GET', '/layer-splitter').body)).not.toContain('data-open-agent-output');
  release?.();
});
