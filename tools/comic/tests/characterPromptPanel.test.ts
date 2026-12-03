import { afterEach, expect, it } from 'vitest';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import sharp from 'sharp';
import { characterReference } from '../stages/character_references';
import { panelsTemplate } from '../panels';
import { EditorJobs } from '../editor/jobs';
import { routeActions, routeCropAction } from '../editor/actions';
import { onepassImageName } from '../editor/characterStore';
import { characterFileName } from '../stages/character';
import { previousFileName } from '../staged';
import { validScene } from '../uiCharacter';
import type { Codex, RunHooks } from '../codex';
import { withPreparedPrompt } from './promptReviewAgent';

const roots: string[] = [];
afterEach(() => roots.splice(0).forEach(r => rmSync(r, { recursive: true, force: true })));

async function seeded() {
  const root = mkdtempSync(join(tmpdir(), 'prompt-panel-')); roots.push(root);
  const dir = join(root, 'comic_src/000_test'); mkdirSync(dir, { recursive: true });
  const panels = panelsTemplate('scene.md');
  panels.panels = [{ ...panels.panels[0], width: 100, height: 100, row: 0, column: 0, characters: [{ character: 'Ailan', action: 'a', mood: 'm', dialogue: '' }] }];
  writeFileSync(join(dir, 'panels.json'), JSON.stringify(panels));
  writeFileSync(join(dir, 'status.json'), JSON.stringify({ stage: 5, completed: [3, 4], accepted: { '3': [0], '4': [0] } }));
  writeFileSync(join(dir, '00_character.json'), JSON.stringify({ characters: [{ layerOrder: 0, prompt: '', stage: 'render' }] }));
  const sheet = join(root, 'agent_docs/comic_notes/reference_images', characterReference('Ailan')?.sheet ?? '');
  if (characterReference('Ailan')) { mkdirSync(dirname(sheet), { recursive: true }); writeFileSync(sheet, 'x'); }
  const png = await sharp({ create: { width: 64, height: 64, channels: 3, background: 'gray' } }).png().toBuffer();
  writeFileSync(join(dir, '00_background.png'), png);
  writeFileSync(join(dir, characterFileName(0)), png);
  writeFileSync(join(dir, onepassImageName(0, 'Ailan')), png);
  const codex = { runNonInteractive: async () => ({ exitCode: 0, output: '' }), runInteractive: async () => { throw new Error('no'); } } as Codex;
  return { root, dir, png, jobs: new EditorJobs(root, withPreparedPrompt(codex)) };
}
const post = (f: Awaited<ReturnType<typeof seeded>>, body: string) => routeActions(f.jobs, 'POST', '/comics/000_test/character-generate', body);
const job = (f: Awaited<ReturnType<typeof seeded>>) => f.jobs.list()[0];

it('character without context starts a one-pass job carrying the prompt', async () => {
  const f = await seeded();
  const r = post(f, 'panel=1&character=0&tweak=warm+light');
  expect(r.status).toBe(303); expect(r.location).toMatch(/^\/jobs\//);
  expect(job(f).onepass).toBeTruthy(); expect(job(f).tweakImage).toBeFalsy();
  expect(JSON.stringify(job(f))).toContain('warm light');
});

it('character with context starts a tweak job carrying the prompt', async () => {
  const f = await seeded();
  const r = post(f, 'panel=1&character=0&context=1&tweak=red+hair');
  expect(r.status).toBe(303);
  expect(job(f).tweakImage).toBeTruthy(); expect(job(f).onepass).toBeFalsy();
  expect(JSON.stringify(job(f))).toContain('red hair');
});

it('All without context starts the whole-panel character job with the prompt as instructions', async () => {
  const f = await seeded();
  const r = post(f, 'panel=1&tweak=more+shadow&generation=advanced');
  expect(r.status).toBe(303);
  expect(job(f).kind).toBe('character'); expect(job(f).instructions).toBe('more shadow');
});

it('context with an empty prompt is rejected with 422 and creates no job', async () => {
  const f = await seeded();
  for (const body of ['panel=1&character=0&context=1&tweak=+', 'panel=1&context=1']) {
    expect(post(f, body).status).toBe(422);
  }
  expect(f.jobs.list()).toHaveLength(0);
});

it('stage 5 renders the checkbox and both generation buttons', async () => {
  const f = await seeded();
  for (const url of ['/comics/000_test?panel=1&stage=5&character=ailan', '/comics/000_test?panel=1&stage=5']) {
    const html = String(routeActions(f.jobs, 'GET', url).body);
    expect(html).toContain('Use Existing Image as Context');
    expect(html).toMatch(/name="generation" value="advanced"[^>]*>Generate \(advanced\)/);
    expect(html).toMatch(/name="generation" value="basic"[^>]*>Generate \(basic\)/);
    for (const gone of ['>Tweak<', '>Render<', '>Regenerate<']) expect(html).not.toContain(gone);
  }
});

it.each([
  { scope: 'panel', context: false, settle: 'resize' },
  { scope: 'panel', context: true, settle: 'discard', failFirst: true },
  { scope: 'character', context: false, settle: 'discard' },
  { scope: 'character', context: true, settle: 'accept' },
])('basic $scope generation (context $context) goes straight to image and supports $settle', async ({ scope, context, settle, failFirst }) => {
  const f = await seeded();
  const single = scope === 'character';
  const current = join(f.dir, single ? onepassImageName(0, 'Ailan') : characterFileName(0));
  const background = join(f.dir, '00_background.png');
  const reference = join(f.dir, 'user-supplied.png');
  writeFileSync(reference, f.png);
  const tweak = !context ? 'warmer light' : single
    ? `Match the face in "${reference}"`
    : 'Match the character reference';
  const generated = await sharp({ create: { width: 48, height: 36, channels: 3, background: 'blue' } }).png().toBuffer();
  const commands: string[] = [];
  const calls: string[] = [];
  const inputs: string[][] = [];
  const codex = {
    async runNonInteractive(_dir: string, prompt: string, hooks?: RunHooks) {
      commands.push(prompt);
      const request = JSON.parse(prompt.slice(prompt.indexOf('{\n')));
      calls.push(request.prompt);
      inputs.push(request.inputs.map((input: { path: string }) => input.path));
      if (failFirst && calls.length === 1) return { exitCode: 1, output: 'Offline' };
      if (hooks?.generates) writeFileSync(hooks.generates, generated);
      return { exitCode: 0, output: '' };
    },
  } as Codex;
  f.jobs = new EditorJobs(f.root, codex);
  const body = new URLSearchParams({ panel: '1', tweak, generation: 'basic', ...(single ? { character: '0' } : {}), ...(context ? { context: '1' } : {}) });
  expect(post(f, body.toString()).status).toBe(303);
  await expect.poll(() => job(f).state).not.toBe('running');
  if (failFirst) {
    expect(job(f).state).toBe('failed');
    expect(readFileSync(current)).toEqual(f.png);
    expect(routeActions(f.jobs, 'POST', '/jobs/000_test/retry').status).toBe(303);
    await expect.poll(() => job(f).state).not.toBe('running');
  }
  const prompt = context
    ? `Modify the image "${current}" with the following changes: ${tweak}. If you need to reposition a character, refer to "${background}" to see what was behind the character. The new image should be 2400 x 2400.`
    : `Create a 2400 x 2400 image, based on "${background}", with the following additions: ${tweak}`;
  expect(job(f)).toMatchObject({ state: 'awaiting_review' });
  const attempts = failFirst ? 2 : 1;
  expect(calls).toHaveLength(attempts);
  for (const call of calls) {
    if (!single) {
      expect(call).toBe(prompt);
      continue;
    }
    const [scope, instruction] = call.split('\n\n');
    expect(scope).toContain('Add or revise only Ailan.');
    expect(scope).toContain(`Use the ${context ? 'image to modify' : 'panel background'} to determine who is present.`);
    expect(scope).toContain('Return the complete scene, keeping every other character already visible there');
    expect(scope).toContain('Leave other characters absent from that scene out of the output.');
    expect(instruction).toBe(prompt);
  }
  expect(inputs).toEqual(Array(attempts).fill(context ? [current, background] : [background]));
  for (const command of commands) {
    expect(command.startsWith('GENERATE BASIC IMAGE.')).toBe(true);
    expect(command).toContain('Attach any additional reference images explicitly supplied by path in the prompt.');
    expect(command).toContain('Proceed with the supplied images even if the prompt mentions a reference without giving its path.');
    expect(command).not.toContain('missing_attachment');
  }
  expect(readFileSync(current)).toEqual(f.png);
  const held = job(f).generated!.image;

  f.jobs = new EditorJobs(f.root, codex);
  const html = String(routeActions(f.jobs, 'GET', '/jobs/000_test').body);
  expect(html).toContain('Accept image');
  expect(html).toContain('Resize and Accept Image');
  expect(html).toContain('Discard image');
  expect(html).not.toContain('name="prompt"');
  expect(routeActions(f.jobs, 'GET', `/assets/comics/000_test/${held}`).body).toEqual(generated);
  if (failFirst) {
    writeFileSync(background, generated);
    expect((await routeCropAction(f.jobs, 'POST', '/jobs/000_test/generated/accept'))?.status).toBe(409);
    expect(readFileSync(current)).toEqual(f.png);
  }
  const result = await routeCropAction(f.jobs, 'POST', `/jobs/000_test/generated/${settle}`);
  expect(result?.status).toBe(303);
  expect(job(f).state).toBe('succeeded');
  expect(existsSync(join(f.dir, held))).toBe(false);
  if (settle === 'resize') {
    expect(await sharp(current).metadata()).toMatchObject({ width: 2400, height: 2400 });
    expect(validScene(f.dir, 0)).toBe(true);
    expect(readFileSync(join(f.dir, previousFileName(characterFileName(0))))).toEqual(f.png);
  } else expect(readFileSync(current)).toEqual(settle === 'accept' ? generated : f.png);
});


