import { afterEach, expect, it, vi } from 'vitest';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parseFloorEstimate } from '../editor/floorEstimate';
import { routeActions } from '../editor/actions';
import { EditorJobs } from '../editor/jobs';

const roots: string[] = [];
afterEach(() => roots.splice(0).forEach(r => rmSync(r, { recursive: true, force: true })));
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');
const good = {
  quad: [{ x: 250, y: 300 }, { x: 350, y: 300 }, { x: 450, y: 500 }, { x: 150, y: 500 }], widthCm: 200, depthCm: 150,
  verticalRef: { base: { x: 300, y: 300 }, top: { x: 300, y: 250 }, heightCm: 200, label: 'door' },
};
const URL_ = '/background-measurement?source=apartment%2Fcouch.png';

function fixture() {
  const root = mkdtempSync(join(tmpdir(), 'floor-estimate-')); roots.push(root);
  const loc = join(root, 'agent_docs/comic_notes/reference_images/location/apartment');
  mkdirSync(loc, { recursive: true });
  writeFileSync(join(loc, 'couch.png'), PNG);
  return { root, sidecar: join(loc, 'couch.scale.json'), draft: join(root, 'tmp/floor-estimates/apartment_couch.png.draft.json') };
}
/** A stub agent that writes each queued reply to the output path named in the prompt. */
const agent = (replies: string[]) => {
  let calls = 0;
  return { calls: () => calls, runNonInteractive: async (_d: string, prompt: string) => {
    const out = /Write ONLY a JSON object to (\S+?\.json)/.exec(prompt)![1];
    writeFileSync(out, replies[Math.min(calls++, replies.length - 1)]);
    return { exitCode: 0, output: '' };
  } };
};
const page = (jobs: EditorJobs) => String(routeActions(jobs, 'GET', URL_).body);
const start = (jobs: EditorJobs) => routeActions(jobs, 'POST', '/background-measurement/estimate', 'source=apartment%2Fcouch.png');

it('parses a well-formed reply into a quad, dimensions and reference, also inside a code fence', () => {
  const s = parseFloorEstimate(JSON.stringify(good), 'apartment/couch.png');
  expect(s).toMatchObject({ source: 'apartment/couch.png', widthCm: 200, depthCm: 150, origin: 'ai', verticalRef: { heightCm: 200, label: 'door' } });
  expect(s.quad[2]).toEqual({ x: 450, y: 500 });
  expect(parseFloorEstimate('```json\n' + JSON.stringify(good) + '\n```', 'a.png').depthCm).toBe(150);
});

it.each([
  ['three corners', JSON.stringify({ ...good, quad: good.quad.slice(0, 3) }), /four floor corners/],
  ['prose-wrapped junk', `Sure! Here you go: ${JSON.stringify(good)}`, /not valid JSON/],
  ['a self-intersecting quad', JSON.stringify({ ...good, quad: [good.quad[0], good.quad[1], good.quad[3], good.quad[2]] }), /convex/],
  ['a non-positive width', JSON.stringify({ ...good, widthCm: 0 }), /width/],
])('rejects %s with a message', (_, text, message) => {
  expect(() => parseFloorEstimate(text, 'a.png')).toThrow(message);
});

it('a valid estimate becomes an unsaved draft on the page, and saving it records origin ai', async () => {
  const { root, sidecar, draft } = fixture();
  const jobs = new EditorJobs(root, agent([JSON.stringify(good)]) as never);
  expect(page(jobs)).toContain('Estimate floor with AI');
  expect(start(jobs).status).toBe(303);
  await vi.waitFor(() => expect(jobs.estimates.running()).toBeUndefined());
  const html = page(jobs);
  expect(html).toContain('AI estimate — not saved');
  expect(html).toContain('value="450"'); expect(html).toContain('value="door"'); expect(html).toContain('name="origin" value="ai"');
  expect(existsSync(sidecar)).toBe(false);
  const form = new URLSearchParams({ source: 'apartment/couch.png', origin: 'ai', widthCm: '200', depthCm: '150', hasRef: '0' });
  good.quad.forEach((p, i) => { form.set(`q${i}x`, String(p.x)); form.set(`q${i}y`, String(p.y)); });
  expect(routeActions(jobs, 'POST', '/background-measurement', form.toString()).status).toBe(303);
  expect(JSON.parse(readFileSync(sidecar, 'utf8')).origin).toBe('ai');
  expect(existsSync(draft)).toBe(false);
  // Once a scale exists the estimate is not offered, and a later manual save is human.
  const after = page(jobs);
  expect(after).not.toContain('Estimate floor with AI'); expect(after).not.toContain('not saved');
  form.delete('origin');
  routeActions(jobs, 'POST', '/background-measurement', form.toString());
  expect(JSON.parse(readFileSync(sidecar, 'utf8')).origin).toBe('human');
});

it('retries invalid answers twice and then shows the error with no draft or sidecar', async () => {
  const { root, sidecar, draft } = fixture();
  const stub = agent(['not json', JSON.stringify({ ...good, quad: good.quad.slice(0, 3) }), 'still junk']);
  const jobs = new EditorJobs(root, stub as never);
  start(jobs);
  await vi.waitFor(() => expect(jobs.estimates.running()).toBeUndefined());
  expect(stub.calls()).toBe(3);
  const html = page(jobs);
  expect(html).toMatch(/role="alert">AI estimate failed:[^<]*not valid JSON/);
  expect(html).not.toContain('not saved');
  expect(existsSync(draft)).toBe(false); expect(existsSync(sidecar)).toBe(false);
});

it('recovers when a retry returns a valid answer', async () => {
  const { root, draft } = fixture();
  const stub = agent(['junk', JSON.stringify(good)]);
  const jobs = new EditorJobs(root, stub as never);
  start(jobs);
  await vi.waitFor(() => expect(jobs.estimates.running()).toBeUndefined());
  expect(stub.calls()).toBe(2); expect(existsSync(draft)).toBe(true);
});

it('refuses to start when a sidecar already exists, and the page has no button', () => {
  const { root, sidecar } = fixture();
  writeFileSync(sidecar, JSON.stringify({ source: 'apartment/couch.png', ...good, origin: 'human', updated: '' }));
  const jobs = new EditorJobs(root, agent([]) as never);
  expect(start(jobs).status).toBe(409);
  expect(page(jobs)).not.toContain('Estimate floor with AI');
});
