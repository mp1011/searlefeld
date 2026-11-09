import { afterEach, expect, it } from 'vitest';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import sharp from 'sharp';
import { panelsTemplate } from '../panels';
import { EditorJobs } from '../editor/jobs';
import { routeActions } from '../editor/actions';
import { revision } from '../editor/panelEditor';
import { routeEditor } from '../editor/app';

const roots: string[] = [];
afterEach(() => roots.splice(0).forEach(r => rmSync(r, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 })));
async function fixture(withImage = true) {
  const root = mkdtempSync(join(tmpdir(), 'editor-choose-ref-')); roots.push(root);
  const dir = join(root, 'comic_src/000_test'); mkdirSync(dir, { recursive: true });
  const red = await sharp({ create: { width: 800, height: 800, channels: 3, background: 'red' } }).png().toBuffer();
  mkdirSync(join(root, 'agent_docs/comic_notes/reference_images/location'), { recursive: true });
  writeFileSync(join(root, 'agent_docs/comic_notes/reference_images/location/x.png'), red);
  writeFileSync(join(root, 'agent_docs/comic_notes/reference_images/sheet.png'), red);
  writeFileSync(join(root, 'secret.png'), red);
  const panels = panelsTemplate('scene.md');
  panels.panels = [{ ...panels.panels[0], width: 100, height: 100, row: 0, column: 0, background: { mode: 'generate', description: 'A room' }, characters: [{ character: 'Guest', action: 'standing', mood: 'happy', dialogue: '' }] }];
  writeFileSync(join(dir, 'panels.json'), JSON.stringify(panels));
  writeFileSync(join(dir, 'status.json'), JSON.stringify({ stage: 6, completed: [3, 4, 5], accepted: { '3': [0], '4': [0], '5': [0] } }));
  if (withImage) for (const f of ['00_background.png', '00_character.png', '00_speech.png']) writeFileSync(join(dir, f), red);
  const calls: string[] = [];
  const codex = { runInteractive: async () => { throw new Error('interactive'); }, runNonInteractive: async (_: string, prompt: string) => {
    calls.push(prompt);
    writeFileSync(/Store the result as a PNG in (.+?)\.?$/m.exec(prompt)![1], red);
    return { exitCode: 0, output: '' };
  } };
  return { root, dir, codex, jobs: new EditorJobs(root, codex), calls };
}
const page = (root: string, stage: number, pick = true) => String(routeEditor(root, `/comics/000_test?panel=1&stage=${stage}${pick ? '&pick=1' : ''}`).body);
const choose = (jobs: EditorJobs, dir: string, stage: number, reference: string) =>
  routeActions(jobs, 'POST', '/comics/000_test/reference', new URLSearchParams({ panel: '1', stage: String(stage), reference, revision: revision(readFileSync(join(dir, 'panels.json'), 'utf8')) }).toString());

it('uses the agent-selected crop as the panel image when a reference is submitted', async () => {
  const { root, dir } = await fixture();
  const reference = join(root, 'agent_docs/comic_notes/reference_images/location/x.png');
  const blue = await sharp({ create: { width: 100, height: 100, channels: 3, background: 'blue' } }).png().toBuffer();
  await sharp({ create: { width: 200, height: 100, channels: 3, background: 'red' } })
    .composite([{ input: blue, left: 100, top: 0 }]).png().toFile(reference);
  const prompts: string[] = [];
  const jobs = new EditorJobs(root, {
    runInteractive: async () => { throw new Error('Unexpected interactive session'); },
    runNonInteractive: async (_, prompt) => {
      prompts.push(prompt);
      return { exitCode: 0, output: '{"left":0.5,"top":0,"width":0.5}' };
    },
  });

  // The observable is the submitted action's job and the pixels published to the stage.
  const response = choose(jobs, dir, 5, 'location/x.png');
  expect(response.status).toBe(303);
  expect(response.location).toBe('/jobs/000_test');
  for (let i = 0; i < 400 && jobs.get('000_test').state === 'running'; i++) await new Promise(r => setTimeout(r, 5));
  expect(jobs.get('000_test').state).toBe('succeeded');
  expect(prompts).toHaveLength(1);
  expect(prompts[0]).toContain(reference);
  expect(jobs.get('000_test').crop?.box).toEqual({ left: 100, top: 0, width: 100, height: 100 });
  const { data, info } = await sharp(join(dir, '00_background_and_character.png')).removeAlpha().raw().toBuffer({ resolveWithObject: true });
  expect({ width: info.width, height: info.height }).toEqual({ width: 800, height: 800 });
  expect([...data.subarray(0, 3)]).toEqual([0, 0, 255]);
});

it.each([5, 6])('shows Choose Reference Image at stage %i with and without an image', async stage => {
  for (const withImage of [false, true]) {
    const { root } = await fixture(withImage);
    expect(page(root, stage, false)).toContain('Choose Reference Image');
    expect(page(root, stage)).toContain('<select name="reference"');
    expect(page(root, stage)).toContain('location/x.png');
    expect(page(root, stage)).toContain('class="reference-preview"');
  }
});

it('offers no reference picker at the manual Background stage', async () => {
  const { root } = await fixture();
  expect(page(root, 4, false)).not.toContain('Choose Reference Image');
  expect(page(root, 4)).not.toContain('<select name="reference"');
});

it('rejects a choice outside the reference library and stores nothing', async () => {
  const { dir, jobs } = await fixture();
  const before = readFileSync(join(dir, 'panels.json'), 'utf8');
  for (const bad of ['../../secret.png', '../../../secret.png', 'nope.png']) {
    const res = choose(jobs, dir, 5, bad); expect(res.status).toBe(400);
  }
  expect(readFileSync(join(dir, 'panels.json'), 'utf8')).toBe(before);
  expect(() => readFileSync(join(dir, 'stage-references.json'))).toThrow();
});

it('refuses to set a reference at the manual Background stage', async () => {
  const { dir, jobs } = await fixture();
  const before = readFileSync(join(dir, 'panels.json'), 'utf8');
  expect(choose(jobs, dir, 4, 'location/x.png').status).toBe(400);
  expect(readFileSync(join(dir, 'panels.json'), 'utf8')).toBe(before);
  expect(jobs.list()).toHaveLength(0);
});

it('names the character reference in prompts, survives restart, and can be cleared', async () => {
  const { root, dir, codex, jobs, calls } = await fixture();
  expect(choose(jobs, dir, 5, 'sheet.png').status).toBe(303);
  expect(page(root, 5)).toContain('Current reference: <strong>sheet.png</strong>');
  expect(page(root, 5)).toContain('Chosen reference · sheet.png');
  const restarted = new EditorJobs(root, codex);
  expect(page(restarted.root, 5)).toContain('Current reference: <strong>sheet.png</strong>');
  const run = async () => { for (let i = 0; i < 400 && restarted.get('000_test').state === 'running'; i++) await new Promise(r => setTimeout(r, 5)); };
  restarted.background('000_test', 1, 'character'); await run();
  expect(calls.length).toBeGreaterThan(0);
  expect(calls[0]).toContain('sheet.png');
  restarted.reject('000_test');
  choose(restarted, dir, 5, '');
  calls.length = 0;
  restarted.background('000_test', 1, 'character'); await run();
  expect(calls.length).toBeGreaterThan(0);
  expect(calls[0]).not.toContain('USER-CHOSEN REFERENCE');
  expect(page(root, 5)).toContain('No reference chosen.');
});

it('shows an optional instructions box in the reference picker', async () => {
  const { root } = await fixture();
  expect(page(root, 5)).toMatch(/action="[^"]*\/reference"><[^]*?<textarea name="instructions"[^>]*><\/textarea><\/label><button>Use selected reference/);
});

it('passes the user instructions and the existing crop to the agent when re-cropping', async () => {
  const { root, dir } = await fixture();
  const reference = join(root, 'agent_docs/comic_notes/reference_images/location/x.png');
  await sharp({ create: { width: 200, height: 100, channels: 3, background: 'red' } }).png().toFile(reference);
  const prompts: string[] = [];
  const jobs = new EditorJobs(root, {
    runInteractive: async () => { throw new Error('Unexpected interactive session'); },
    runNonInteractive: async (_, prompt) => { prompts.push(prompt); return { exitCode: 0, output: '{"left":0.5,"top":0,"width":0.5}' }; },
  });
  const submit = (extra: Record<string, string>) => routeActions(jobs, 'POST', '/comics/000_test/reference', new URLSearchParams({ panel: '1', stage: '5', reference: 'location/x.png', revision: revision(readFileSync(join(dir, 'panels.json'), 'utf8')), ...extra }).toString());
  const settle = async () => { for (let i = 0; i < 400 && jobs.get('000_test').state === 'running'; i++) await new Promise(r => setTimeout(r, 5)); };
  submit({}); await settle();
  expect(prompts[0]).not.toContain('earlier crop');
  jobs.accept('000_test');
  submit({ instructions: 'zoom out a little' }); await settle();
  expect(prompts[1]).toContain('zoom out a little');
  expect(prompts[1]).toContain('An earlier crop used {"left":0.5,"top":0,"width":0.5}');
});
