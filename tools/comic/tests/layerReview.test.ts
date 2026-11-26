import { afterEach, expect, it } from 'vitest';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import sharp from 'sharp';
import { EditorJobs } from '../editor/jobs';
import { routeActions } from '../editor/actions';
import { layerPaths } from '../editor/layerExtract';
import { LOCATION_DIR } from '../editor/layerSplitterView';
import { reviewCodex } from './sketchReviewCodex';

const roots: string[] = [];
afterEach(() => roots.splice(0).forEach(r => rmSync(r, { recursive: true, force: true })));

const W = 40, H = 30, BOX = { x: 10, y: 5, width: 20, height: 20 };
const SOURCE = 'apartment/room.png';
const sourcePixels = () => {
  const data = Buffer.alloc(W * H * 4);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) data.set(x >= 14 && x < 22 && y >= 9 && y < 17 ? [200, 40, 40, 255] : [30, 90, 160, 255], (y * W + x) * 4);
  return data;
};
const png = (data: Buffer) => sharp(data, { raw: { width: W, height: H, channels: 4 } }).png().toBuffer();
const goodLayer = () => {
  const src = sourcePixels(), out = Buffer.alloc(W * H * 4);
  for (let y = 9; y < 17; y++) for (let x = 14; x < 22; x++) out.set(src.subarray((y * W + x) * 4, (y * W + x) * 4 + 4), (y * W + x) * 4);
  return out;
};

async function fixture(results: Buffer[] = [goodLayer()]) {
  const root = mkdtempSync(join(tmpdir(), 'layer-review-')); roots.push(root);
  mkdirSync(join(root, LOCATION_DIR, 'apartment'), { recursive: true });
  const source = join(root, LOCATION_DIR, SOURCE);
  writeFileSync(source, await png(sourcePixels()));
  let n = 0;
  const { codex, prepared, generated } = reviewCodex(() => png(results[Math.min(n++, results.length - 1)]));
  const build = () => new EditorJobs(root, codex as never);
  const jobs = build();
  const form = (extra: Record<string, string> = {}) => new URLSearchParams({ source: SOURCE, ...Object.fromEntries(Object.entries(BOX).map(([k, v]) => [k, String(v)])), prompt: 'keep the lamp', name: 'Lamp', order: '2', ...extra }).toString();
  const start = (extra: Record<string, string> = {}) => routeActions(jobs, 'POST', '/layer-splitter', form(extra));
  const idOf = (location?: string) => location!.split('/').pop()!;
  const settle = async (j = jobs) => { for (let i = 0; i < 400 && ['preparing', 'running'].includes(j.layers.running()?.state ?? ''); i++) await new Promise(r => setTimeout(r, 5)); };
  const revisionOf = (id: string, j = jobs) => j.layers.get(id).review!.request.revision;
  const post = (id: string, action: string, body: Record<string, string>) => routeActions(jobs, 'POST', `/layer-splitter/jobs/${id}/prompt/${action}`, new URLSearchParams(body).toString());
  const dir = layerPaths(root, SOURCE, 'Lamp').dir;
  const saved = () => existsSync(dir) ? readdirSync(dir).sort() : [];
  return { root, source, jobs, build, prepared, generated, start, idOf, settle, revisionOf, post, saved };
}

it('prepares a reviewable request without generating, shows previews, then submits the exact request on explicit submission', async () => {
  const f = await fixture();
  const id = f.idOf(f.start().location);
  await f.settle();
  expect(f.prepared).toHaveLength(1);
  expect(f.generated).toHaveLength(0);
  const page = String(routeActions(f.jobs, 'GET', `/layer-splitter/jobs/${id}`).body);
  expect(page).toContain('Review layer extraction request');
  expect(page).toContain('Generate reviewed image');
  expect(page).toContain('x 10, y 5, 20x20 px');
  expect(page).toContain('/assets/references/location/apartment/room.png');
  expect(page).toContain(`${W}x${H} px`); // actual prepared input dimensions
  // Refresh (GET) never submits.
  routeActions(f.jobs, 'GET', `/layer-splitter/jobs/${id}`);
  expect(f.generated).toHaveLength(0);
  // Edit prompt and ordered inputs, save, submit.
  const review = f.jobs.layers.get(id).review!.request;
  const edited = { revision: review.revision, prompt: 'EDITED PROMPT keep only the lamp', path: f.source, role: 'edited role', options: '{"quality":"high"}', unresolved: '' };
  expect(f.post(id, 'save', edited).status).toBe(303);
  expect(f.generated).toHaveLength(0);
  const saved = f.jobs.layers.get(id).review!.request;
  expect(saved.prompt).toBe('EDITED PROMPT keep only the lamp');
  f.post(id, 'submit', { ...edited, revision: saved.revision });
  await f.settle();
  expect(f.generated).toHaveLength(1);
  expect(f.generated[0]).toMatchObject({ prompt: 'EDITED PROMPT keep only the lamp', inputs: [{ path: f.source, role: 'edited role' }], options: { quality: 'high' } });
  expect(f.generated[0].destination).not.toBe(saved.destination);
  expect(f.saved()).toEqual(['lamp.json', 'lamp.png']);
  expect(f.jobs.layers.get(id).state).toBe('succeeded');
});

it('the review shows one template prompt with Extraction and a transparent Output, written by code except the instruction', async () => {
  const f = await fixture();
  const id = f.idOf(f.start().location);
  await f.settle();
  const { prompt } = f.jobs.layers.get(id).review!.request;
  for (const part of ['# Extraction', 'the "Lamp" layer', 'x=10, y=5, 20 pixels wide and 20 pixels high', '# General Instructions', '# User Instruction\nkeep the lamp\n\n# Output', 'Background: fully transparent.']) expect(prompt).toContain(part);
  for (const gone of ['# Panel', '# Characters', '# Composition', 'opaque scene']) expect(prompt).not.toContain(gone);
  expect(f.prepared[0]).toContain('You may NOT rewrite it.');
  expect(String(routeActions(f.jobs, 'GET', `/layer-splitter/jobs/${id}`).body).match(/<textarea name="prompt"/g)).toHaveLength(1);
});

it('cancel generates and publishes nothing', async () => {
  const f = await fixture();
  const id = f.idOf(f.start().location);
  await f.settle();
  f.post(id, 'cancel', { revision: f.revisionOf(id) });
  expect(f.jobs.layers.get(id).state).toBe('cancelled');
  expect(f.generated).toHaveLength(0);
  expect(f.saved()).toEqual([]);
  expect(readdirSync(join(f.root, 'tmp/layer-splitter')).filter(n => n.endsWith('.png'))).toEqual([]);
  expect(f.jobs.layers.running()).toBeUndefined();
});

it('rejects duplicate and stale submissions', async () => {
  const f = await fixture();
  const id = f.idOf(f.start().location);
  await f.settle();
  const revision = f.revisionOf(id);
  expect(f.post(id, 'submit', { revision: 'nope' }).status).toBe(409);
  expect(f.post(id, 'submit', { revision }).status).toBe(303);
  expect(f.post(id, 'submit', { revision }).status).toBe(303);
  await f.settle();
  expect(f.generated).toHaveLength(1);
});

it('rejects a changed source and a name taken since preparation', async () => {
  const f = await fixture();
  const id = f.idOf(f.start().location);
  await f.settle();
  writeFileSync(f.source, await png(Buffer.alloc(W * H * 4, 9)));
  expect(f.post(id, 'submit', { revision: f.revisionOf(id) }).status).toBe(409);
  expect(f.generated).toHaveLength(0);
});

it('rejects submission once the layer name is taken', async () => {
  const f = await fixture();
  const id = f.idOf(f.start().location);
  await f.settle();
  const revision = f.revisionOf(id);
  // Name conflicts are also re-checked at submission.
  mkdirSync(layerPaths(f.root, SOURCE, 'Lamp').dir, { recursive: true });
  writeFileSync(layerPaths(f.root, SOURCE, 'Lamp').json, JSON.stringify({ name: 'Lamp' }));
  expect(f.post(id, 'submit', { revision }).status).toBe(409);
  expect(f.generated).toHaveLength(0);
});

it('refresh or a restarted job manager never submits and loses the pending review', async () => {
  const f = await fixture();
  const id = f.idOf(f.start().location);
  await f.settle();
  const restarted = f.build();
  expect(routeActions(restarted, 'GET', `/layer-splitter/jobs/${id}`).status).toBe(404);
  expect(routeActions(restarted, 'POST', `/layer-splitter/jobs/${id}/prompt/submit`, `revision=${f.revisionOf(id)}`).status).toBe(404);
  expect(restarted.layers.running()).toBeUndefined();
  expect(f.generated).toHaveLength(0);
});

it('a failed check yields a newly prepared correction for review, not an automatic retry', async () => {
  const f = await fixture([Buffer.alloc(W * H * 4), goodLayer()]); // empty result first
  const id = f.idOf(f.start().location);
  await f.settle();
  const first = f.revisionOf(id);
  f.post(id, 'submit', { revision: first });
  await f.settle();
  expect(f.generated).toHaveLength(1); // no automatic second generation
  expect(f.prepared).toHaveLength(2);
  expect(f.prepared[1]).toContain('PREVIOUS ATTEMPT');
  const job = f.jobs.layers.get(id);
  expect(job.state).toBe('awaiting_prompt_review');
  expect(f.saved()).toEqual([]);
  expect(String(routeActions(f.jobs, 'GET', `/layer-splitter/jobs/${id}`).body)).toContain('correction 1');
  // The old revision is stale; the new one needs its own explicit submission.
  expect(f.post(id, 'submit', { revision: first }).status).toBe(409);
  expect(f.post(id, 'submit', { revision: f.revisionOf(id) }).status).toBe(303);
  await f.settle();
  expect(f.generated).toHaveLength(2);
  expect(f.saved()).toEqual(['lamp.json', 'lamp.png']);
});

it('blank text stays mechanical: no preparation, no review, no generation', async () => {
  const f = await fixture();
  const id = f.idOf(f.start({ prompt: '   ' }).location);
  for (let i = 0; i < 200 && f.jobs.layers.get(id).state === 'running'; i++) await new Promise(r => setTimeout(r, 5));
  expect(f.jobs.layers.get(id).state).toBe('succeeded');
  expect(f.prepared).toHaveLength(0);
  expect(f.generated).toHaveLength(0);
  expect(f.saved()).toEqual(['lamp.json', 'lamp.png']);
  expect(readFileSync(layerPaths(f.root, SOURCE, 'Lamp').json, 'utf8')).toContain('"prompt": ""');
});

it('only one extraction at a time, including one awaiting review', async () => {
  const f = await fixture();
  f.start();
  await f.settle();
  expect(f.start({ name: 'Other' }).status).toBe(409);
});
