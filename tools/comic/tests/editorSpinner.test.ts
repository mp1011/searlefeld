import { afterEach, expect, it } from 'vitest';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { EditorJobs } from '../editor/jobs';
import type { Codex } from '../codex';
import { routeActions } from '../editor/actions';
import { routeEditor } from '../editor/app';

const roots: string[] = [];
afterEach(() => roots.splice(0).forEach(root => rmSync(root, { recursive: true, force: true })));
const source = 'agent_docs/comic_notes/situations/one.md';
function setup(run: Codex['runNonInteractive']) {
  const root = mkdtempSync(join(tmpdir(), 'editor-spinner-')); roots.push(root);
  mkdirSync(join(root, 'agent_docs/comic_notes/situations'), { recursive: true });
  writeFileSync(join(root, source), 'A situation');
  const codex: Codex = { runNonInteractive: run, runInteractive: async () => { throw new Error('interactive'); } };
  return { jobs: new EditorJobs(root, codex), root };
}
const wait = async (check: () => boolean) => { for (let i = 0; i < 200 && !check(); i++) await new Promise(r => setTimeout(r, 2)); };

it('streams agent output through the progress endpoint, with no meta-refresh header', async () => {
  let release!: () => void;
  const { jobs } = setup(async (_dir, _prompt, hooks) => { hooks?.onOutput?.('thinking...\n'); await new Promise<void>(r => { release = r; }); return { exitCode: 1, output: '' }; });
  const job = jobs.start(source);
  await wait(() => jobs.progress(job.id).output !== '');
  const page = routeActions(jobs, 'GET', `/jobs/${job.id}`);
  expect(page.refresh).toBeUndefined();
  expect(String(page.body)).toContain('data-open-agent-output');
  expect(String(page.body)).toContain('Terminate Session');
  const progress = routeActions(jobs, 'GET', `/jobs/${job.id}/progress`);
  expect(JSON.parse(String(progress.body))).toMatchObject({ busy: true, state: 'running', output: 'thinking...\n' });
  release();
  await wait(() => !jobs.progress(job.id).busy);
  expect(jobs.progress(job.id).busy).toBe(false);
});

it('terminate aborts the agent process, fails the job, and prevents further agent calls', async () => {
  let calls = 0; let aborted = false;
  const { jobs } = setup(async (_dir, _prompt, hooks) => {
    calls++;
    await new Promise<void>(r => hooks!.signal!.addEventListener('abort', () => { aborted = true; r(); }));
    return { exitCode: 1, output: 'killed' };
  });
  const job = jobs.start(source);
  await wait(() => calls === 1);
  const response = routeActions(jobs, 'POST', `/jobs/${job.id}/terminate`);
  expect(response.status).toBe(303);
  await wait(() => !jobs.progress(job.id).busy);
  expect(aborted).toBe(true);
  expect(jobs.get(job.id).state).toBe('failed');
  expect(jobs.get(job.id).error).toMatch(/terminated by user/i);
  expect(calls).toBe(1);
});

it('serves the spinner script', () => {
  const response = routeEditor('/nonexistent', '/assets/spinner.js');
  expect(response.status).toBe(200);
  expect(String(response.body)).toContain('/progress');
});
