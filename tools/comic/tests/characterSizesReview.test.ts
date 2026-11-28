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
function launcher(opts: { generateExit?: number; beforeGeneration?: () => void } = {}) {
  const calls: { kind: 'prepare' | 'generate'; prompt: string }[] = [];
  const codex = { runNonInteractive: async (_dir: string, prompt: string) => {
    if (prompt.startsWith('PREPARE IMAGE REQUEST ONLY')) {
      calls.push({ kind: 'prepare', prompt });
      const out = JSON.parse(/Write ONLY this JSON to (.+), with exactly these keys/.exec(prompt)![1]) as string;
      writeFileSync(out, JSON.stringify({ userInstruction: '', attach: [], unresolved: [] }));
      return { exitCode: 0, output: '' };
    }
    calls.push({ kind: 'generate', prompt });
    opts.beforeGeneration?.();
    if (opts.generateExit) return { exitCode: opts.generateExit, output: 'boom' };
    const sent = JSON.parse(prompt.slice(prompt.indexOf('{\n'))) as { destination: string };
    writeFileSync(sent.destination, await figure());
    return { exitCode: 0, output: '' };
  } };
  return { codex, calls };
}
const kinds = (l: ReturnType<typeof launcher>) => l.calls.map(c => c.kind);

it('keeps the published silhouette when generation fails', async () => {
  const root = await fixture();
  const target = silhouettePath(root, { slug: 'ailan' }, 'standing');
  mkdirSync(join(target, '..'), { recursive: true });
  writeFileSync(target, 'old');
  const l = launcher({ generateExit: 2 });
  const jobs = new EditorJobs(root, l.codex as never);
  expect(routeActions(jobs, 'POST', '/character-sizes/generate', 'character=ailan&pose=standing').status).toBe(303);
  const id = jobs.sizes.running()!.id;
  expect(routeActions(jobs, 'POST', '/character-sizes/generate', 'character=max&pose=standing').status).toBe(409);
  await vi.waitFor(() => expect(jobs.sizes.get(id).state).toBe('failed'));
  expect(readFileSync(target, 'utf8')).toBe('old');
  expect(kinds(l)).toEqual(['prepare', 'generate']);
  expect(readdirSync(join(root, SIZES_WORK_DIR)).filter(f => f.endsWith('.png'))).toEqual([]);
});

it('blocks publication when the turnaround changes during generation', async () => {
  const root = await fixture();
  const l = launcher({ beforeGeneration: () => {
    writeFileSync(join(root, REFERENCE_DIR, 'character', 'ailan', 'ailan-turnaround-v1.png'), 'changed');
  } });
  const jobs = new EditorJobs(root, l.codex as never);
  routeActions(jobs, 'POST', '/character-sizes/generate', 'character=ailan&pose=standing');
  const id = jobs.sizes.running()!.id;
  await vi.waitFor(() => expect(jobs.sizes.get(id).state).toBe('failed'));
  expect(jobs.sizes.get(id).error).toContain('changed');
  expect(existsSync(silhouettePath(root, { slug: 'ailan' }, 'standing'))).toBe(false);
});

it('generates a silhouette from the initial POST alone', async () => {
  const root = await fixture();
  const l = launcher();
  const jobs = new EditorJobs(root, l.codex as never);
  expect(routeActions(jobs, 'POST', '/character-sizes/generate', 'character=ailan&pose=standing').status).toBe(303);
  const id = jobs.sizes.running()!.id;
  await vi.waitFor(() => expect(jobs.sizes.get(id).state).toBe('succeeded'));
  expect(kinds(l)).toEqual(['prepare', 'generate']);
  const target = silhouettePath(root, { slug: 'ailan' }, 'standing');
  expect((await sharp(target).metadata()).height).toBe(20);
  const sidecar = JSON.parse(readFileSync(target.replace('.png', '.prompt.json'), 'utf8'));
  expect(sidecar.inputs[0].path).toBe('character/ailan/ailan-turnaround-v1.png');
});
