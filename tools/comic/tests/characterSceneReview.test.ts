import { afterEach, expect, it } from 'vitest';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import sharp from 'sharp';
import { characterReference } from '../stages/character_references';
import { panelsTemplate } from '../panels';
import { prepareCharacterScene } from '../editor/characterScene';
import { EditorJobs } from '../editor/jobs';
import { placementFileName } from '../navigation';
import { routeEditorRequest } from '../editor/actions';
import type { Codex } from '../codex';
import { withPreparedPrompt } from './promptReviewAgent';
import { reviewCodex } from './sketchReviewCodex';

const roots: string[] = [];
afterEach(() => roots.splice(0).forEach(r => rmSync(r, { recursive: true, force: true })));
const solid = (v: number, size = 100) => sharp({ create: { width: size, height: size, channels: 3, background: { r: v, g: v, b: v } } }).png().toBuffer();
const ID = '000_test';

async function fixture(cast = true) {
  const root = mkdtempSync(join(tmpdir(), 'scene-review-')); roots.push(root);
  const dir = join(root, 'comic_src/000_test'); mkdirSync(dir, { recursive: true });
  const panels = panelsTemplate('scene.md');
  panels.panels = [{ ...panels.panels[0], width: 100, height: 100, row: 0, column: 0, characters: cast ? [{ character: 'Ailan', action: 'a', mood: 'm', dialogue: '' }] : [] }];
  writeFileSync(join(dir, 'panels.json'), JSON.stringify(panels));
  writeFileSync(join(dir, 'status.json'), JSON.stringify({ stage: 5, completed: [3, 4], accepted: { '3': [0], '4': [0] } }));
  const bg = await sharp({ create: { width: 2400, height: 2400, channels: 3, background: 'red' } }).png().toBuffer();
  writeFileSync(join(dir, '00_background.png'), bg);
  const sheet = join(root, 'agent_docs/comic_notes/reference_images', characterReference('Ailan')!.sheet);
  mkdirSync(dirname(sheet), { recursive: true }); writeFileSync(sheet, 'x');
  const state = { generated: [] as string[], fail: false, wrongSize: false, render: undefined as Buffer | undefined, bg };
  const codex = {
    runNonInteractive: async (_d: string, prompt: string) => {
      state.generated.push(prompt);
      if (state.fail) return { exitCode: 1, output: 'offline' };
      const out = /(?:Store the result as a PNG in |Save the adjusted image as a PNG with exactly the same pixel dimensions to: )(.+?)\.?$/m.exec(prompt)![1];
      writeFileSync(out, state.render ?? (state.wrongSize ? await solid(9, 50) : /# Revision/.test(prompt) ? await solid(200) : bg));
      return { exitCode: 0, output: '' };
    },
    runInteractive: async () => { throw new Error('no'); },
  } as unknown as Codex;
  return { root, dir, state, bg, jobs: new EditorJobs(root, withPreparedPrompt(codex)) };
}
type F = Awaited<ReturnType<typeof fixture>>;
const waitState = async (f: F, state: string) => { await expect.poll(() => f.jobs.get(ID).state, { timeout: 15000 }).toBe(state); return f.jobs.get(ID); };
const files = (f: F) => readdirSync(f.dir).filter(n => n !== 'editor-job.json').sort();


const sceneFile = (f: F) => join(f.dir, '00_background_and_character.png');

it.each(['chinese_room', 'Chinese-Room', 'Chinese Room'])('uses the monitor reference for %s in the panel detail prompt', async name => {
  const f = await fixture();
  const path = join(f.dir, 'panels.json');
  const panels = JSON.parse(readFileSync(path, 'utf8'));
  panels.panels[0].characters.push({ character: name, action: 'looks surprised', mood: '', dialogue: '' });
  writeFileSync(path, JSON.stringify(panels));
  writeFileSync(join(f.dir, placementFileName(0)), f.bg);

  const request = prepareCharacterScene(f.root, ID, 1);
  expect(request.inputs).toContainEqual({
    path: join(f.root, 'agent_docs/comic_notes/reference_images/character/chinese_room/chinese-room-dot-matrix-expressions-v2.png'),
    role: `identity reference: ${name}`,
  });
  expect(request.prompt).toContain('Chinese Room is only the wall monitor');
});

it.each([
  { generation: 'advanced', scriptedCast: true },
  { generation: 'basic', scriptedCast: true },
  { generation: 'advanced', scriptedCast: false },
])('uses the committed placement for $generation whole-panel generation (scripted cast: $scriptedCast)', async ({ generation, scriptedCast }) => {
  const f = await fixture(scriptedCast);
  const placement = await solid(123);
  writeFileSync(join(f.dir, placementFileName(0)), placement);
  let submittedBasis: Buffer | undefined;
  const launcher = reviewCodex(async () => {
    submittedBasis = readFileSync(launcher.generated[0].inputs[0].path);
    return f.bg;
  });
  f.jobs = new EditorJobs(f.root, launcher.codex);
  const form = new URLSearchParams({ panel: '1', generation });
  expect(await routeEditorRequest(f.jobs, 'POST', `/comics/${ID}/character-generate`, form.toString())).toMatchObject({ status: 303 });
  if (generation === 'advanced') {
    await expect.poll(() => f.jobs.get(ID).state, { timeout: 15000 }).not.toBe('running');
    const job = f.jobs.get(ID);
    expect(job.state).toBe('awaiting_prompt_review');
    const { request } = job.promptReview!;
    expect(readFileSync(request.inputs[0].path)).toEqual(placement);
    expect(readFileSync(request.inputs[1].path)).toEqual(f.bg);
    const page = await routeEditorRequest(f.jobs, 'GET', '/jobs/' + ID);
    expect(String(page.body)).toContain('data-reference-slot="basis"');
    expect(String(page.body)).toContain('data-reference-slot="clean-background"');
    f.jobs.submitPromptReview(ID, request.revision);
    await waitState(f, 'succeeded');
  } else {
    await waitState(f, 'awaiting_review');
    await f.jobs.settleGenerated(ID, 'accept');
  }
  expect(launcher.generated[0].inputs[0].role).toMatch(/placement/i);
  expect(submittedBasis).toEqual(placement);
  expect(launcher.generated[0].prompt).toMatch(/panel description.*pose/i);
  expect(launcher.generated[0].prompt).toMatch(/couch.*position.*size/i);
  expect(launcher.generated[0].prompt).toMatch(/each character.*position.*size/i);
  expect(launcher.generated[0].prompt).not.toMatch(/measurement|placement guide/i);
  expect(readFileSync(sceneFile(f))).toEqual(f.bg);
});

it('attaches a repository-relative previous image to a basic panel detail request', async () => {
  const f = await fixture(false);
  const filename = '00_background_and_character_previous.png';
  const reference = `comic_src\\${ID}\\${filename}`;
  writeFileSync(join(f.dir, filename), await solid(123));
  writeFileSync(sceneFile(f), f.bg);
  writeFileSync(join(f.dir, placementFileName(0)), f.bg);
  const launcher = reviewCodex(async () => f.bg);
  f.jobs = new EditorJobs(f.root, launcher.codex);
  const form = new URLSearchParams({ panel: '1', generation: 'basic', context: '1', tweak: `Restore the background from \`${reference}\`.` });

  expect(await routeEditorRequest(f.jobs, 'POST', `/comics/${ID}/character-generate`, form.toString())).toMatchObject({ status: 303 });
  await waitState(f, 'awaiting_review');
  expect(launcher.generated[0].inputs).toContainEqual(expect.objectContaining({ role: expect.stringContaining(filename) }));
});

it('blocks publication when the placement is recommitted after preparing the whole-panel request', async () => {
  const f = await fixture();
  const path = join(f.dir, placementFileName(0));
  writeFileSync(path, await solid(123));
  const replacement = await solid(222);
  const launcher = reviewCodex(async () => {
    writeFileSync(path, replacement);
    return f.bg;
  });
  f.jobs = new EditorJobs(f.root, launcher.codex);
  f.jobs.background(ID, 1, 'character');
  const { request } = (await waitState(f, 'awaiting_prompt_review')).promptReview!;
  f.jobs.submitPromptReview(ID, request.revision);
  expect((await waitState(f, 'failed')).error).toMatch(/placement.*changed/i);
  expect(launcher.generated).toHaveLength(1);
  expect(existsSync(sceneFile(f))).toBe(false);
});

it('scene render: prepares for review with no generation, then submit publishes only after generation', async () => {
  const f = await fixture();
  f.jobs.background(ID, 1, 'character');
  const job = await waitState(f, 'awaiting_prompt_review');
  expect(f.state.generated).toEqual([]);
  expect(job.promptReview!.flow).toBe('scene');
  const roles = job.promptReview!.plan.inputs.map(i => i.role);
  expect(roles[0]).toContain('background');
  expect(roles).toContain('identity reference: Ailan');
  expect(job.promptReview!.request.prompt).toContain('# Characters');
  expect(job.promptReview!.request.destination).toBe(job.promptReview!.plan.destination);
  expect(existsSync(sceneFile(f))).toBe(false);
  f.jobs.submitPromptReview(ID, job.promptReview!.request.revision);
  expect(existsSync(sceneFile(f))).toBe(false); // prompt approval alone publishes nothing
  await waitState(f, 'succeeded');
  expect(f.state.generated).toHaveLength(1);
  expect(readFileSync(sceneFile(f))).toEqual(f.bg); // image saved on generation; stage approval stays separate
  expect(JSON.parse(readFileSync(join(f.dir, 'status.json'), 'utf8')).accepted['5']).toBeUndefined();
});

it('scene render: cancel leaves the published scene and folder untouched', async () => {
  const f = await fixture();
  writeFileSync(sceneFile(f), 'previous');
  const names = files(f);
  f.jobs.background(ID, 1, 'character');
  const job = await waitState(f, 'awaiting_prompt_review');
  expect(job.promptReview!.plan.inputs.some(i => i.role === 'previous image')).toBe(false); // no instruction: the scene is only available
  expect(job.promptReview!.request.available!.some(i => i.path === sceneFile(f))).toBe(true);
  f.jobs.cancelPromptReview(ID, job.promptReview!.request.revision);
  expect(f.state.generated).toEqual([]);
  expect(files(f)).toEqual(names);
  expect(readFileSync(sceneFile(f), 'utf8')).toBe('previous');
  expect(f.jobs.get(ID).state).toBe('succeeded');
});

it('scene render: failed generation fails the job, publishes nothing, and a retry needs a new review', async () => {
  const f = await fixture();
  f.jobs.background(ID, 1, 'character');
  let job = await waitState(f, 'awaiting_prompt_review');
  f.state.fail = true;
  f.jobs.submitPromptReview(ID, job.promptReview!.request.revision);
  await waitState(f, 'failed');
  expect(existsSync(sceneFile(f))).toBe(false);
  expect(files(f).filter(n => n.endsWith('.character.png'))).toEqual([]);
  f.state.fail = false;
  f.jobs.retry(ID);
  job = await waitState(f, 'awaiting_prompt_review');
  expect(f.state.generated).toHaveLength(1);
  expect(job.promptReview!.flow).toBe('scene');
});

it.each(['white', 'black'])('reviews a 4:1 scene with %s bars before fitting the panel', async background => {
  const f = await fixture();
  const path = join(f.dir, 'panels.json');
  const panels = JSON.parse(readFileSync(path, 'utf8'));
  panels.panels[0].height = 25;
  writeFileSync(path, JSON.stringify(panels));
  writeFileSync(join(f.dir, '00_background.png'), await sharp(f.bg).resize(2400, 600).png().toBuffer());
  f.state.render = await sharp({ create: { width: 2172, height: 543, channels: 3, background: 'red' } })
    .extend({ top: 91, bottom: 90, left: 0, right: 0, background }).png().toBuffer();
  f.jobs.background(ID, 1, 'character');
  const job = await waitState(f, 'awaiting_prompt_review');
  f.jobs.submitPromptReview(ID, job.promptReview!.request.revision);
  await expect.poll(() => f.jobs.get(ID).generated?.digest).toBeTruthy();
  const page = await routeEditorRequest(f.jobs, 'GET', '/jobs/' + ID);
  expect(page.body).toContain('Adjust crop');
  expect(page.body).toContain('exceeds the generator');
  const digest = f.jobs.get(ID).generated!.digest!;
  const form = new URLSearchParams({ digest, left: '0', top: '182', width: '2172', height: '543' });
  await expect(f.jobs.settleGenerated(ID, 'crop', form)).rejects.toThrow(/inside/);
  expect(existsSync(sceneFile(f))).toBe(false);
  form.set('top', '91');
  expect(await routeEditorRequest(f.jobs, 'POST', '/jobs/' + ID + '/generated/crop', form.toString())).toMatchObject({ status: 303 });
  const { data, info } = await sharp(sceneFile(f)).removeAlpha().raw().toBuffer({ resolveWithObject: true });
  expect(info).toMatchObject({ width: 2400, height: 600 });
  expect([...data.subarray(0, 3), ...data.subarray(-3)]).toEqual([255, 0, 0, 255, 0, 0]);
});

it('scene render: wrong-sized output is resized to the panel before publication', async () => {
  const f = await fixture();
  f.jobs.background(ID, 1, 'character');
  const job = await waitState(f, 'awaiting_prompt_review');
  f.state.wrongSize = true;
  f.jobs.submitPromptReview(ID, job.promptReview!.request.revision);
  await waitState(f, 'succeeded');
  expect(f.state.generated).toHaveLength(1);
  const { data, info } = await sharp(sceneFile(f)).raw().toBuffer({ resolveWithObject: true });
  expect(info).toMatchObject({ width: 2400, height: 2400 });
  expect(data[0]).toBe(9);
});

it('scene render: an empty cast stays mechanical with no review or generation', async () => {
  const f = await fixture(false);
  f.jobs.background(ID, 1, 'character');
  await expect.poll(() => f.jobs.get(ID).state).not.toBe('running');
  expect(f.jobs.get(ID).state).not.toBe('awaiting_prompt_review');
  expect(f.state.generated).toEqual([]);
  expect(readFileSync(sceneFile(f))).toEqual(f.bg);
});

async function withScene() {
  const f = await fixture();
  writeFileSync(sceneFile(f), await solid(10));
  return f;
}
const candidateFile = (f: F) => join(f.dir, '.candidates/character-1/00_background_and_character.png');
const leftovers = (f: F) => readdirSync(f.dir).filter(n => /candidate-input|candidate-tweak/.test(n));

it('candidate tweak: prepares for review with the held candidate as edit target, then replaces it only after submission', async () => {
  const f = await withScene();
  const published = readFileSync(sceneFile(f));
  f.jobs.tweakImage(ID, 1, 'character', 'warmer light');
  const job = await waitState(f, 'awaiting_prompt_review');
  expect(f.state.generated).toEqual([]);
  expect(job.promptReview!.flow).toBe('candidate');
  expect(job.promptReview!.plan.inputs[0].role).toBe('previous image');
  expect(job.promptReview!.request.prompt).toContain('# Revision');
  expect(job.promptReview!.plan.inputs.map(i => i.role)).toEqual(expect.arrayContaining(['approved scene (currently published)', 'background', 'identity reference: Ailan']));
  expect(job.promptReview!.request.prompt).toContain('warmer light');
  expect(readFileSync(sceneFile(f))).toEqual(published);
  f.jobs.submitPromptReview(ID, job.promptReview!.request.revision);
  await expect.poll(() => f.jobs.get(ID).state).toBe('succeeded');
  expect(f.state.generated).toHaveLength(1);
  expect((await sharp(sceneFile(f)).raw().toBuffer())[0]).toBe(200);
  expect(leftovers(f)).toEqual([]);
});

it('candidate tweak: cancel keeps the held candidate and published scene unchanged', async () => {
  const f = await withScene();
  const published = readFileSync(sceneFile(f));
  f.jobs.tweakImage(ID, 1, 'character', 'warmer light');
  const job = await waitState(f, 'awaiting_prompt_review');
  const held = readFileSync(candidateFile(f));
  f.jobs.cancelPromptReview(ID, job.promptReview!.request.revision);
  const after = f.jobs.get(ID);
  expect(after.state).toBe('awaiting_review');
  expect(after.tweaking).toBeFalsy();
  expect(readFileSync(candidateFile(f))).toEqual(held);
  expect(readFileSync(sceneFile(f))).toEqual(published);
  expect(leftovers(f)).toEqual([]);
  expect(f.state.generated).toEqual([]);
});

it('candidate tweak: failed or wrong-sized generation keeps the candidate, and the next tweak is reviewed again', async () => {
  const f = await withScene();
  f.jobs.tweakImage(ID, 1, 'character', 'warmer light');
  let job = await waitState(f, 'awaiting_prompt_review');
  const held = readFileSync(candidateFile(f));
  f.state.wrongSize = true;
  f.jobs.submitPromptReview(ID, job.promptReview!.request.revision);
  await waitState(f, 'awaiting_review');
  expect(f.jobs.get(ID).error).toContain('previous image is unchanged');
  expect(readFileSync(candidateFile(f))).toEqual(held);
  expect(f.state.generated).toHaveLength(1);
  expect(leftovers(f)).toEqual([]);
  f.state.wrongSize = false;
  f.jobs.tweak(ID, 'try again');
  job = await waitState(f, 'awaiting_prompt_review');
  expect(f.state.generated).toHaveLength(1); // no second generation without a new review
  expect(job.promptReview!.request.prompt).toContain('try again');
});

it('candidate tweak: a stale revision cannot be submitted or cancelled', async () => {
  const f = await withScene();
  f.jobs.tweakImage(ID, 1, 'character', 'warmer light');
  await waitState(f, 'awaiting_prompt_review');
  expect(() => f.jobs.submitPromptReview(ID, 'stale')).toThrow(/stale/);
  expect(() => f.jobs.cancelPromptReview(ID, 'stale')).toThrow(/stale/);
  expect(f.state.generated).toEqual([]);
});
