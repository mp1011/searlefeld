import { afterEach, expect, it, vi } from 'vitest';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import sharp from 'sharp';
import { silhouettePath, CHARACTER_SIZES_FILE, REFERENCE_DIR } from '../characterSizes';
import { routeActions } from '../editor/actions';
import { EditorJobs } from '../editor/jobs';
import { SIZES_WORK_DIR } from '../editor/characterSizes';

const roots: string[] = [];
afterEach(() => roots.splice(0).forEach(r => rmSync(r, { recursive: true, force: true })));
const config = { characters: { Ailan: { standingCm: 175, sittingCm: 126 }, Max: { standingCm: 183 } } };

const figure = () => sharp({ create: { width: 40, height: 50, channels: 3, background: '#ffffff' } })
  .composite([{ input: { create: { width: 10, height: 20, channels: 3, background: '#222222' } }, left: 12, top: 8 }]).png().toBuffer();
const turnaroundPng = () => sharp({ create: { width: 30, height: 12, channels: 3, background: '#cccccc' } }).png().toBuffer();

async function fixture() {
  const root = mkdtempSync(join(tmpdir(), 'size-review-')); roots.push(root);
  const char = join(root, REFERENCE_DIR, 'character');
  for (const n of ['ailan', 'max']) { mkdirSync(join(char, n), { recursive: true }); writeFileSync(join(char, n, `${n}-turnaround-v1.png`), await turnaroundPng()); }
  writeFileSync(join(root, REFERENCE_DIR, CHARACTER_SIZES_FILE), JSON.stringify(config));
  return root;
}

/** Recording launcher: preparation writes a structured request; generation writes the figure to the destination. */
function launcher(opts: { generateExit?: number } = {}) {
  const calls: { kind: 'prepare' | 'generate'; prompt: string }[] = [];
  const codex = { runNonInteractive: async (_dir: string, prompt: string) => {
    if (prompt.startsWith('PREPARE IMAGE REQUEST ONLY')) {
      calls.push({ kind: 'prepare', prompt });
      const out = JSON.parse(/Write ONLY this JSON to (.+), with exactly these keys/.exec(prompt)![1]) as string;
      writeFileSync(out, JSON.stringify({ userInstruction: '', attach: [], unresolved: [] }));
      return { exitCode: 0, output: '' };
    }
    calls.push({ kind: 'generate', prompt });
    if (opts.generateExit) return { exitCode: opts.generateExit, output: 'boom' };
    const sent = JSON.parse(prompt.slice(prompt.indexOf('{\n'))) as { destination: string };
    writeFileSync(sent.destination, await figure());
    return { exitCode: 0, output: '' };
  } };
  return { codex, calls };
}
const revisionOf = (html: string) => /name="revision" value="([^"]+)"/.exec(html)![1];

async function prepared(root: string, l = launcher(), slug = 'ailan', pose = 'standing') {
  const jobs = new EditorJobs(root, l.codex as never);
  const res = routeActions(jobs, 'POST', '/character-sizes/generate', `character=${slug}&pose=${pose}`);
  expect(res.status).toBe(303);
  const id = jobs.sizes.running()!.id;
  await vi.waitFor(() => expect(jobs.sizes.get(id).state).toBe('awaiting_prompt_review'));
  const page = String(routeActions(jobs, 'GET', `/character-sizes/jobs/${id}`).body);
  return { jobs, id, page, revision: revisionOf(page), l };
}
const form = (revision: string, prompt: string, inputs: [string, string][]) =>
  new URLSearchParams([['revision', revision], ['prompt', prompt], ...inputs.flatMap(([p, r]) => [['path', p], ['role', r]]), ['options', '{}'], ['unresolved', '']]).toString();
const turnaroundOf = (root: string, n: string) => join(root, REFERENCE_DIR, 'character', n, `${n}-turnaround-v1.png`);
const kinds = (l: ReturnType<typeof launcher>) => l.calls.map(c => c.kind);

it('generate only prepares: zero generation runs, an editable review with a working preview', async () => {
  const root = await fixture();
  const { page, l, jobs } = await prepared(root);
  expect(kinds(l)).toEqual(['prepare']);
  expect(l.calls[0].prompt).toContain('Do not generate');
  expect(page).toContain('<textarea name="prompt"'); expect(page).toContain('# Silhouette'); expect(page).toContain('Generate reviewed image');
  expect(page).toContain('/assets/references/character/ailan/ailan-turnaround-v1.png'); expect(page).toContain('30x12 px');
  expect(existsSync(silhouettePath(root, { slug: 'ailan' }, 'standing'))).toBe(false);
  expect(String(routeActions(jobs, 'GET', '/character-sizes').body)).toContain('Review it');
});

it('edited prompt and ordered inputs reach generation unchanged; sidecar records the submitted values', async () => {
  const root = await fixture();
  const { jobs, id, revision, l } = await prepared(root, undefined, 'ailan', 'sitting');
  const turn = turnaroundOf(root, 'ailan'), other = turnaroundOf(root, 'max');
  const base = `/character-sizes/jobs/${id}/prompt`;
  const body = form(revision, 'EDITED PROMPT', [[other, 'extra'], [turn, 'identity']]);
  routeActions(jobs, 'POST', `${base}/save`, body);
  const saved = jobs.sizes.get(id).review!;
  expect(saved.request.prompt).toBe('EDITED PROMPT');
  expect(routeActions(jobs, 'POST', `${base}/submit`, `revision=${saved.request.revision}`).status).toBe(303);
  await vi.waitFor(() => expect(jobs.sizes.get(id).state).toBe('succeeded'));
  const gen = l.calls.filter(c => c.kind === 'generate');
  expect(gen).toHaveLength(1);
  const payload = JSON.parse(gen[0].prompt.slice(gen[0].prompt.indexOf('{\n')));
  expect(payload).toMatchObject({ prompt: 'EDITED PROMPT', attach: [{ path: other, role: 'extra' }, { path: turn, role: 'identity' }], available: [], options: {} });
  expect(payload.destination).not.toBe(saved.request.destination);
  const target = silhouettePath(root, { slug: 'ailan' }, 'sitting');
  expect((await sharp(target).metadata()).height).toBe(20);
  const sidecar = JSON.parse(readFileSync(target.replace('.png', '.prompt.json'), 'utf8'));
  expect(sidecar.prompt).toBe('EDITED PROMPT');
  expect(sidecar.inputs).toEqual([{ path: 'character/max/max-turnaround-v1.png', role: 'extra' }, { path: 'character/ailan/ailan-turnaround-v1.png', role: 'identity' }]);
  expect(existsSync(saved.request.destination)).toBe(false);
});

it('a changed submit form saves for re-review instead of generating; duplicate submit starts one run; stale revision rejected', async () => {
  const root = await fixture();
  const { jobs, id, revision, l } = await prepared(root);
  const base = `/character-sizes/jobs/${id}/prompt/submit`;
  routeActions(jobs, 'POST', base, form(revision, 'CHANGED', [[turnaroundOf(root, 'ailan'), 'identity']]));
  expect(jobs.sizes.get(id).state).toBe('awaiting_prompt_review');
  expect(kinds(l)).toEqual(['prepare']);
  const next = jobs.sizes.get(id).review!.request.revision;
  expect(next).not.toBe(revision);
  expect(routeActions(jobs, 'POST', base, `revision=${revision}`).status).toBe(409);
  routeActions(jobs, 'POST', base, `revision=${next}`);
  routeActions(jobs, 'POST', base, `revision=${next}`);
  await vi.waitFor(() => expect(jobs.sizes.get(id).state).toBe('succeeded'));
  expect(kinds(l)).toEqual(['prepare', 'generate']);
  expect(routeActions(jobs, 'POST', base, 'revision=old').status).toBe(409);
});

it('cancel leaves the published silhouette and sidecar untouched and generates nothing', async () => {
  const root = await fixture();
  const target = silhouettePath(root, { slug: 'ailan' }, 'standing');
  mkdirSync(join(target, '..'), { recursive: true });
  writeFileSync(target, 'old'); writeFileSync(target.replace('.png', '.prompt.json'), '{"old":1}');
  const { jobs, id, revision, l } = await prepared(root);
  routeActions(jobs, 'POST', `/character-sizes/jobs/${id}/prompt/cancel`, `revision=${revision}`);
  expect(jobs.sizes.get(id).state).toBe('cancelled');
  expect(readFileSync(target, 'utf8')).toBe('old'); expect(readFileSync(target.replace('.png', '.prompt.json'), 'utf8')).toBe('{"old":1}');
  expect(kinds(l)).toEqual(['prepare']);
  expect(jobs.sizes.running()).toBeUndefined();
});

it('generation failure keeps the published files and offers no automatic retry', async () => {
  const root = await fixture();
  const target = silhouettePath(root, { slug: 'ailan' }, 'standing');
  mkdirSync(join(target, '..'), { recursive: true });
  writeFileSync(target, 'old');
  const { jobs, id, revision, l } = await prepared(root, launcher({ generateExit: 2 }));
  routeActions(jobs, 'POST', `/character-sizes/jobs/${id}/prompt/submit`, `revision=${revision}`);
  await vi.waitFor(() => expect(jobs.sizes.get(id).state).toBe('failed'));
  expect(readFileSync(target, 'utf8')).toBe('old');
  expect(kinds(l)).toEqual(['prepare', 'generate']);
  expect(String(routeActions(jobs, 'GET', `/character-sizes/jobs/${id}`).body)).toContain('unchanged');
  expect(readdirSync(join(root, SIZES_WORK_DIR)).filter(f => f.endsWith('.png'))).toEqual([]);
});

it('a replaced turnaround or changed size configuration blocks submission', async () => {
  const root = await fixture();
  const a = await prepared(root);
  writeFileSync(turnaroundOf(root, 'ailan'), await sharp({ create: { width: 8, height: 8, channels: 3, background: '#000' } }).png().toBuffer());
  expect(String(routeActions(a.jobs, 'POST', `/character-sizes/jobs/${a.id}/prompt/submit`, `revision=${a.revision}`).body)).toMatch(/changed/);
  expect(kinds(a.l)).toEqual(['prepare']);
  const root2 = await fixture();
  const b = await prepared(root2);
  writeFileSync(join(root2, REFERENCE_DIR, CHARACTER_SIZES_FILE), JSON.stringify({ characters: { Ailan: { standingCm: 170 }, Max: { standingCm: 183 } } }));
  expect(String(routeActions(b.jobs, 'POST', `/character-sizes/jobs/${b.id}/prompt/submit`, `revision=${b.revision}`).body)).toMatch(/changed/);
  expect(kinds(b.l)).toEqual(['prepare']);
});

it('a missing reviewed input blocks submission', async () => {
  const root = await fixture();
  const a = await prepared(root);
  rmSync(turnaroundOf(root, 'ailan'));
  expect(routeActions(a.jobs, 'POST', `/character-sizes/jobs/${a.id}/prompt/submit`, `revision=${a.revision}`).status).toBeGreaterThanOrEqual(400);
  expect(kinds(a.l)).toEqual(['prepare']);
});

it('GET refresh never submits, and a reconstructed manager has no pending review', async () => {
  const root = await fixture();
  const { jobs, id, l } = await prepared(root);
  routeActions(jobs, 'GET', `/character-sizes/jobs/${id}`); routeActions(jobs, 'GET', '/character-sizes');
  expect(kinds(l)).toEqual(['prepare']);
  const fresh = new EditorJobs(root, l.codex as never);
  expect(fresh.sizes.running()).toBeUndefined();
  expect(routeActions(fresh, 'GET', `/character-sizes/jobs/${id}`).status).toBe(404);
  expect(routeActions(fresh, 'POST', `/character-sizes/jobs/${id}/prompt/submit`, 'revision=x').status).toBe(404);
  expect(kinds(l)).toEqual(['prepare']);
});

it('a regenerate prepares a fresh review rather than reusing the old one', async () => {
  const root = await fixture();
  const first = await prepared(root);
  routeActions(first.jobs, 'POST', `/character-sizes/jobs/${first.id}/prompt/cancel`, `revision=${first.revision}`);
  expect(routeActions(first.jobs, 'POST', '/character-sizes/generate', 'character=ailan&pose=standing').status).toBe(303);
  await vi.waitFor(() => expect(first.jobs.sizes.running()?.state).toBe('awaiting_prompt_review'));
  expect(first.jobs.sizes.running()!.review!.request.revision).not.toBe(first.revision);
  expect(kinds(first.l)).toEqual(['prepare', 'prepare']);
});

it('start rejects while another job is active, and when the turnaround is missing', async () => {
  const root = await fixture();
  const { jobs } = await prepared(root);
  expect(routeActions(jobs, 'POST', '/character-sizes/generate', 'character=max&pose=standing').status).toBe(409);
  const root2 = await fixture();
  rmSync(turnaroundOf(root2, 'max'));
  const l = launcher();
  expect(routeActions(new EditorJobs(root2, l.codex as never), 'POST', '/character-sizes/generate', 'character=max&pose=standing').status).toBe(404);
  expect(l.calls).toEqual([]);
});
