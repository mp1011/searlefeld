import { afterEach, expect, it } from 'vitest';
import { existsSync, mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import sharp from 'sharp';
import { panelsTemplate } from '../panels';
import { EditorJobs } from '../editor/jobs';
import { routeActions } from '../editor/actions';
import { revision } from '../editor/panelEditor';

const roots: string[] = [];
afterEach(() => roots.splice(0).forEach(r => rmSync(r, { recursive: true, force: true })));
const settle = async (jobs: EditorJobs) => {
  for (let i = 0; i < 400 && (jobs.get('000_test').state === 'running' || jobs.get('000_test').tweaking); i++) await new Promise(r => setTimeout(r, 5));
  return jobs.get('000_test');
};
const png = (color: string, size = 800) => sharp({ create: { width: size, height: size, channels: 3, background: color } }).png().toBuffer();

async function fixture(tweakOutput: (temp: string) => Promise<void> | void = async t => writeFileSync(t, await png('green'))) {
  const root = mkdtempSync(join(tmpdir(), 'editor-tweak-')); roots.push(root);
  const dir = join(root, 'comic_src/000_test'); mkdirSync(dir, { recursive: true });
  const [red, blue, green] = [await png('red'), await png('blue'), await png('green')];
  const panels = panelsTemplate('scene.md');
  panels.panels = [{ ...panels.panels[0], width: 100, height: 100, row: 0, column: 0, background: { mode: 'generate', description: 'A room' }, characters: [] }];
  writeFileSync(join(dir, 'panels.json'), JSON.stringify(panels));
  writeFileSync(join(dir, 'status.json'), JSON.stringify({ stage: 4, completed: [3], accepted: { '3': [0] } }));
  writeFileSync(join(dir, '00_background.png'), red);
  const prompts: string[] = [];
  const codex = { runInteractive: async () => { throw new Error('interactive'); }, runNonInteractive: async (_: string, prompt: string) => {
    prompts.push(prompt);
    if (prompt.includes('TWEAK REQUEST')) {
      await tweakOutput(/exactly the same pixel dimensions to: (.+)$/m.exec(prompt)![1]);
    } else writeFileSync(/Store the result as a PNG in (.+?)\.?$/m.exec(prompt)![1], blue);
    return { exitCode: 0, output: '' };
  } };
  const jobs = new EditorJobs(root, codex);
  const form = new URLSearchParams({ panel: '1', revision: revision(readFileSync(join(dir, 'panels.json'), 'utf8')) }).toString();
  routeActions(jobs, 'POST', '/comics/000_test/background', form);
  await settle(jobs);
  const candidate = join(dir, '.candidates/background-1/00_background.png');
  return { dir, jobs, prompts, red, blue, green, candidate, codex };
}
const tweakForm = (request: string) => new URLSearchParams({ request }).toString();

it('tweaks the candidate with a prompt carrying original prompt, path and request; artifact unchanged until Accept', async () => {
  const { dir, jobs, prompts, red, green, candidate } = await fixture();
  const res = routeActions(jobs, 'POST', '/jobs/000_test/tweak', tweakForm('make the lamp blue'));
  expect(res.status).toBe(303);
  expect(String(routeActions(jobs, 'GET', '/jobs/000_test').body)).toMatch(/Tweaking|Tweak 1/);
  const job = await settle(jobs);
  expect(job.state).toBe('awaiting_review');
  const prompt = prompts[1];
  expect(prompt).toContain('A room'); expect(prompt).toContain(candidate); expect(prompt).toContain('make the lamp blue');
  const page = String(routeActions(jobs, 'GET', '/jobs/000_test').body);
  expect(page).toContain('Tweak 1'); expect(page).toContain('/accept"'); expect(page).toContain('/reject"'); expect(page).toContain('/tweak"');
  expect(readFileSync(candidate)).toEqual(green);
  expect(readFileSync(join(dir, '00_background.png'))).toEqual(red);
  routeActions(jobs, 'POST', '/jobs/000_test/accept');
  expect(readFileSync(join(dir, '00_background.png'))).toEqual(green);
});

it('Tweak then Reject leaves the original artifact', async () => {
  const { dir, jobs, red } = await fixture();
  routeActions(jobs, 'POST', '/jobs/000_test/tweak', tweakForm('x'));
  await settle(jobs);
  routeActions(jobs, 'POST', '/jobs/000_test/reject');
  expect(readFileSync(join(dir, '00_background.png'))).toEqual(red);
  expect(existsSync(join(dir, '.candidates/background-1'))).toBe(false);
});

it('rejects an empty tweak with a readable error and starts no job', async () => {
  const { jobs, prompts } = await fixture();
  const res = routeActions(jobs, 'POST', '/jobs/000_test/tweak', tweakForm('   '));
  expect(res.status).toBe(409); expect(String(res.body)).toContain('Describe the changes');
  expect(prompts).toHaveLength(1);
  expect(jobs.get('000_test').state).toBe('awaiting_review');
});

it('keeps the previous candidate and offers retry when the tweak fails or has wrong dimensions', async () => {
  let mode: 'throw' | 'size' | 'ok' = 'throw';
  const f = await fixture(async t => { if (mode === 'throw') throw new Error('agent crashed'); writeFileSync(t, await png('green', mode === 'size' ? 100 : 800)); });
  routeActions(f.jobs, 'POST', '/jobs/000_test/tweak', tweakForm('make it <b>bigger</b>'));
  await settle(f.jobs);
  let page = String(routeActions(f.jobs, 'GET', '/jobs/000_test').body);
  expect(page).toContain('agent crashed'); expect(page).toContain('Retry tweak'); expect(page).toContain('/reject"'); expect(page).toContain('/accept"');
  expect(page).not.toContain('<b>bigger</b>'); expect(page).toContain('&lt;b&gt;bigger&lt;/b&gt;');
  expect(readFileSync(f.candidate)).toEqual(f.blue);
  mode = 'size';
  routeActions(f.jobs, 'POST', '/jobs/000_test/tweak', tweakForm('again'));
  await settle(f.jobs);
  expect(f.jobs.get('000_test').error).toContain('100x100');
  expect(readFileSync(f.candidate)).toEqual(f.blue);
  mode = 'ok';
  routeActions(f.jobs, 'POST', '/jobs/000_test/tweak', tweakForm('again'));
  await settle(f.jobs);
  expect(f.jobs.get('000_test').error).toBeUndefined();
  expect(readFileSync(f.candidate)).toEqual(f.green);
});

it('escapes HTML in tweak text shown in the prompt list', async () => {
  const { jobs } = await fixture();
  routeActions(jobs, 'POST', '/jobs/000_test/tweak', tweakForm('<script>alert(1)</script>'));
  await settle(jobs);
  const page = String(routeActions(jobs, 'GET', '/jobs/000_test').body);
  expect(page).not.toContain('<script>alert'); expect(page).toContain('&lt;script&gt;');
});

it('offers Tweak and prompts with no generation prompt for mechanical candidates', async () => {
  const { jobs, prompts, dir, codex } = await fixture();
  const reopened = new EditorJobs(jobs.root, codex);
  expect(String(routeActions(reopened, 'GET', '/jobs/000_test').body)).toContain('/tweak"');
  routeActions(reopened, 'POST', '/jobs/000_test/tweak', tweakForm('brighter'));
  await settle(reopened);
  expect(prompts).toHaveLength(2);
  expect(existsSync(dir)).toBe(true);
});
