import { afterEach, expect, it } from 'vitest';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { EditorJobs } from '../editor/jobs';
import type { Codex } from '../codex';
import { routeActions } from '../editor/actions';

const roots: string[] = [];
afterEach(() => roots.splice(0).forEach(root => rmSync(root, { recursive: true, force: true })));
function setup(run: Codex['runNonInteractive']) {
  const root = mkdtempSync(join(tmpdir(), 'editor-jobs-')); roots.push(root);
  mkdirSync(join(root, 'agent_docs/comic_notes/situations'), { recursive: true });
  for (const name of ['one', 'two']) writeFileSync(join(root, `agent_docs/comic_notes/situations/${name}.md`), 'A situation');
  const codex: Codex = { runNonInteractive: run, runInteractive: async () => { throw new Error('interactive'); } };
  return { root, codex, jobs: new EditorJobs(root, codex) };
}
const source = 'agent_docs/comic_notes/situations/one.md';
function fill(dir: string) {
  const path = join(dir, 'panels.json');
  const panels = JSON.parse(readFileSync(path, 'utf8'));
  panels.title = 'New comic';
  panels.panels = [{ width: 100, height: 100, row: 0, column: 0, background: { description: 'An apartment' }, characters: [] }];
  writeFileSync(path, JSON.stringify(panels));
}
async function finished(jobs: EditorJobs, id: string) {
  for (let i = 0; i < 100 && jobs.get(id).state === 'running'; i++) await new Promise(resolve => setTimeout(resolve, 1));
  return jobs.get(id);
}
it('creates once, hides normalized used sources, serializes jobs, and persists Panel Review readiness', async () => {
  let release!: () => void; let calls = 0;
  const pending = new Promise<void>(resolve => { release = resolve; });
  const { jobs, root, codex } = setup(async dir => { calls++; await pending; fill(dir); return { exitCode: 0, output: '' }; });
  expect(jobs.situations()).toHaveLength(2);
  const job = jobs.start(source.replaceAll('/', '\\'));
  expect(jobs.start(source).id).toBe(job.id);
  expect(() => jobs.start('agent_docs/comic_notes/situations/two.md')).toThrow(/busy/i);
  expect(jobs.situations()).toEqual(['agent_docs/comic_notes/situations/two.md']);
  expect(jobs.get(job.id).state).toBe('running');
  release();
  expect((await finished(jobs, job.id)).state).toBe('succeeded');
  expect(calls).toBe(1);
  expect(JSON.parse(readFileSync(join(root, 'comic_src', job.comic, 'status.json'), 'utf8')).stage).toBe(3);
  const reopened = new EditorJobs(root, codex);
  expect(reopened.start(source).id).toBe(job.id);
  expect(calls).toBe(1);
  expect(readdirSync(join(root, 'comic_src'))).toHaveLength(1);
});
it('reports invalid generation and nonzero exits, then retries the same folder without duplicates', async () => {
  let mode = 'invalid'; let calls = 0;
  const { jobs, root } = setup(async dir => { calls++; if (mode === 'ok') fill(dir); return { exitCode: mode === 'exit' ? 1 : 0, output: 'runner failed' }; });
  const job = jobs.start(source);
  expect((await finished(jobs, job.id)).error).toMatch(/invalid/i);
  expect(calls).toBe(4);
  mode = 'exit'; jobs.retry(job.id);
  expect((await finished(jobs, job.id)).error).toMatch(/runner failed/);
  mode = 'ok';
  expect(jobs.retry(job.id).comic).toBe(job.comic);
  expect(jobs.retry(job.id).id).toBe(job.id);
  expect((await finished(jobs, job.id)).state).toBe('succeeded');
  expect(readdirSync(join(root, 'comic_src'))).toHaveLength(1);
});
it('rejects escaping sources before scaffolding', () => {
  const { jobs } = setup(async () => ({ exitCode: 0, output: '' }));
  expect(() => jobs.start('../secret.md')).toThrow();
});
it('renders selection, pending, failure and retry, with read-only refresh and a success redirect', async () => {
  let valid = false; let calls = 0;
  const { jobs } = setup(async dir => { calls++; if (valid) fill(dir); else throw new Error('offline'); return { exitCode: 0, output: '' }; });
  expect(String(routeActions(jobs, 'GET', '/').body)).toContain('Start New Comic');
  expect(String(routeActions(jobs, 'GET', '/new').body)).toContain(source);
  const response = routeActions(jobs, 'POST', '/jobs', new URLSearchParams({ source }).toString());
  expect(response.status).toBe(303);
  const path = response.location!;
  const job = jobs.list()[0];
  expect(routeActions(jobs, 'GET', `/comics/${job.comic}`).location).toBe(path);
  expect(String(routeActions(jobs, 'GET', path).body)).toContain('Generation is running');
  expect(String(routeActions(jobs, 'GET', path).body)).toContain('data-job-progress');
  expect(routeActions(jobs, 'POST', '/jobs', new URLSearchParams({ source }).toString()).location).toBe(path);
  await finished(jobs, job.id);
  expect(String(routeActions(jobs, 'GET', path).body)).toContain('offline');
  expect(String(routeActions(jobs, 'GET', '/new').body)).toContain('resume or retry');
  routeActions(jobs, 'GET', path); routeActions(jobs, 'HEAD', path);
  expect(calls).toBe(1);
  valid = true;
  expect(routeActions(jobs, 'POST', `${path}/retry`).location).toBe(path);
  await finished(jobs, job.id);
  const ready = routeActions(jobs, 'GET', path);
  expect(ready.location).toBe(`/comics/${job.comic}`);
  expect(String(routeActions(jobs, 'GET', ready.location!).body)).toContain('Panel Review');
  expect(String(routeActions(jobs, 'GET', ready.location!).body)).toContain('An apartment');
});
it('recovers interrupted jobs after server restart without automatically invoking Codex', async () => {
  const { root, jobs, codex } = setup(async () => { throw new Error('offline'); });
  const job = jobs.start(source);
  await finished(jobs, job.id);
  const path = join(root, 'comic_src', job.comic, 'editor-job.json');
  writeFileSync(path, JSON.stringify({ ...job, state: 'running' }));
  const reopened = new EditorJobs(root, codex);
  expect(reopened.get(job.id).state).toBe('failed');
  expect(reopened.get(job.id).error).toMatch(/Server stopped/);
  expect(reopened.start(source).id).toBe(job.id);
});

it('shows spinner, escaped prompts and agent mode while running; error, retry and prompts without spinner when failed; old job files render', async () => {
  let release!: () => void; let fail = false;
  const pending = new Promise<void>(resolve => { release = resolve; });
  const { jobs, root, codex } = setup(async () => { await pending; if (fail) return { exitCode: 2, output: 'boom' }; return { exitCode: 0, output: '' }; });
  const job = jobs.start(source);
  const running = routeActions(jobs, 'GET', `/jobs/${job.id}`).body;
  expect(running).toContain('class="spinner"');
  expect(running).toContain('generated by the agent');
  expect(running).toContain('A situation'.slice(0, 0) + 'Prompt 1');
  expect(JSON.parse(readFileSync(join(root, 'comic_src', job.id, 'editor-job.json'), 'utf8')).prompts).toHaveLength(1);
  fail = true; release();
  const done = await finished(jobs, job.id);
  expect(done.state).toBe('failed');
  const failed = routeActions(jobs, 'GET', `/jobs/${job.id}`).body;
  expect(failed).not.toContain('class="spinner"');
  expect(failed).toContain('Codex exited 2');
  expect(failed).toContain('/retry');
  expect(failed).toContain('Prompt 1');
  const path = join(root, 'comic_src', job.id, 'editor-job.json');
  const old = JSON.parse(readFileSync(path, 'utf8')); delete old.prompts; delete old.mode;
  writeFileSync(path, JSON.stringify(old));
  const reopened = new EditorJobs(root, codex);
  expect(routeActions(reopened, 'GET', `/jobs/${job.id}`).body).toContain('/retry');
});
it('escapes prompt text', async () => {
  const { jobs } = setup(async () => new Promise(() => {}));
  const job = jobs.start(source);
  (jobs as any).jobs.get(job.id).prompts = [{ label: 'P', text: '<script>x</script>' }];
  const body = routeActions(jobs, 'GET', `/jobs/${job.id}`).body;
  expect(body).toContain('&lt;script&gt;x&lt;/script&gt;');
  expect(body).not.toContain('<script>x');
});
