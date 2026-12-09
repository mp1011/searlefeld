import { afterEach, expect, it, vi } from 'vitest';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { runInNewContext } from 'node:vm';
import sharp from 'sharp';
import type { Codex, RunHooks } from '../codex';
import { UnreviewedImageLaunchError, withGenerationRules } from '../generationRules';
import { panelsTemplate } from '../panels';
import { COMIC_HEIGHT, COMIC_WIDTH, panelPixelSize } from '../stages/background';
import { ALL_CHARACTERS_ARTIFACT, placementFileName } from '../navigation';
import { generateReviewedImage } from '../reviewedImage';
import { EditorJobs } from '../editor/jobs';
import { routeActions } from '../editor/actions';
import { promptReviewView, type PreparedPrompt } from '../editor/promptReview';
import { escape } from '../editor/views';
import { finishReview } from './editorAccept';
import { prepareCharacterScene } from '../editor/characterScene';

const roots: string[] = [];
afterEach(() => {
  vi.unstubAllEnvs();
  roots.splice(0).forEach(root => rmSync(root, { recursive: true, force: true }));
});
type Payload = { userInstruction: string; attach: string[]; unresolved: string[] };
async function fixture(prepare?: (request: Payload, prompt: string, dir: string) => unknown, comic = '000_test') {
  const root = mkdtempSync(join(tmpdir(), 'prompt-review-')); roots.push(root);
  const dir = join(root, 'comic_src', comic); mkdirSync(dir, { recursive: true });
  const panels = panelsTemplate('scene.md');
  panels.panels = [{ ...panels.panels[0], width: 10, height: 10, row: 0, column: 0, characters: [{ character: 'Bea', action: 'sitting', mood: 'happy', dialogue: '' }] }];
  writeFileSync(join(dir, 'panels.json'), JSON.stringify({ ...panels, generation_rules: 'Keep the lamp blue.' }));
  writeFileSync(join(dir, 'status.json'), JSON.stringify({ stage: 5, completed: [3, 4] }));
  writeFileSync(join(dir, '00_character.json'), JSON.stringify({ characters: [{ stage: 'render', layerOrder: 0, prompt: 'match Panel 1' }] }));
  const size = panelPixelSize(panels.panels[0]);
  const png = await sharp({ create: { ...size, channels: 3, background: 'blue' } }).png().toBuffer();
  writeFileSync(join(dir, '00_background.png'), png);
  const calls: { prompt: string; generates?: string }[] = [];
  const codex: Codex = {
    runInteractive: async () => { throw new Error('unexpected interactive run'); },
    runNonInteractive: async (_dir, prompt, hooks) => {
      calls.push({ prompt, generates: hooks?.generates });
      if (prompt.startsWith('PREPARE IMAGE REQUEST ONLY.')) {
        const output = JSON.parse(/Write ONLY this JSON to (.+), with exactly these keys/.exec(prompt)![1]);
        const request: Payload = { userInstruction: 'Match the blue lamp in the Panel 1 image.', attach: [], unresolved: [] };
        writeFileSync(output, JSON.stringify(prepare ? prepare(request, prompt, dir) : request));
      } else {
        const payload = JSON.parse(prompt.slice(prompt.indexOf('{\n')));
        writeFileSync(payload.destination, png);
      }
      return { exitCode: 0, output: '' };
    },
  };
  const jobs = new EditorJobs(root, codex);
  return { root, dir, png, calls, codex, jobs, comic };
}
type Fixture = Awaited<ReturnType<typeof fixture>>;
it('uses available secondary character images for scene and individual character requests', async () => {
  const f = await fixture();
  const folder = join(f.root, 'agent_docs/comic_notes/reference_images/character/secondary/bea');
  mkdirSync(folder, { recursive: true });
  for (const name of ['full-body.png', 'expressions.png']) writeFileSync(join(folder, name), f.png);
  writeFileSync(join(folder, 'notes.json'), '{}');
  writeFileSync(join(f.dir, 'status.json'), JSON.stringify({ stage: 5, completed: [3, 4], accepted: { '4': [0] } }));
  const scene = prepareCharacterScene(f.root, f.comic, 1);
  expect(scene.inputs.map(input => input.path)).toEqual(expect.arrayContaining([join(folder, 'full-body.png'), join(folder, 'expressions.png')]));
  const request = await start(f);
  expect(request.inputs.map(input => input.path)).toEqual(expect.arrayContaining([join(folder, 'full-body.png'), join(folder, 'expressions.png')]));
  expect(request.inputs.map(input => input.path)).not.toContain(join(folder, 'notes.json'));
});
async function start(f: Fixture) {
  expect(routeActions(f.jobs, 'POST', `/comics/${f.comic}/character-render`, 'panel=1&character=0').status).toBe(303);
  await expect.poll(() => f.jobs.get(f.comic).state).not.toBe('running');
  expect(f.jobs.get(f.comic).error).toBeUndefined();
  expect(f.jobs.get(f.comic).state).toBe('awaiting_prompt_review');
  return f.jobs.get(f.comic).promptReview!.request;
}
const post = (f: Fixture, action: string, revision: string, extra: Record<string, string> = {}) => routeActions(f.jobs, 'POST', `/jobs/${f.comic}/prompt/${action}`, new URLSearchParams({ revision, ...extra }).toString());
const save = (f: Fixture, request: PreparedPrompt, prompt = request.prompt, paths = request.inputs.map(i => i.path), roles = request.inputs.map(i => i.role)) => {
  const form = new URLSearchParams({ revision: request.revision, prompt, options: JSON.stringify(request.options), unresolved: request.unresolved.join('\n') });
  paths.forEach((path, i) => { form.append('path', path); form.append('role', roles[i]); });
  return routeActions(f.jobs, 'POST', `/jobs/${f.comic}/prompt/save`, form.toString());
};

it.each(['render', 'tweak'])('uses the committed panel for a single-character %s and rejects stale acceptance', async action => {
  const f = await fixture();
  const background = await sharp({ create: { width: 12, height: 8, channels: 3, background: 'white' } }).png().toBuffer();
  writeFileSync(join(f.dir, 'full_background.png'), background);
  writeFileSync(join(f.dir, 'full_background.json'), JSON.stringify({
    width: 12, height: 8, panels: [{ panel: 1, x: 1, y: 1, width: 9, height: 6 }],
  }));
  const placement = await sharp(f.png).tint('green').png().toBuffer();
  const path = join(f.dir, placementFileName(0));
  writeFileSync(path, placement);
  if (action === 'tweak') {
    writeFileSync(join(f.dir, '00_character_bea_onepass.png'), f.png);
    expect(routeActions(f.jobs, 'POST', `/comics/${f.comic}/character-tweak`, 'panel=1&character=0&tweak=More+detail').status).toBe(303);
    await expect.poll(() => f.jobs.get(f.comic).state).toBe('awaiting_prompt_review');
  } else await start(f);
  const { request } = f.jobs.get(f.comic).promptReview!;
  expect(readFileSync(request.inputs[0].path)).toEqual(placement);
  expect(readFileSync(request.inputs[1].path)).toEqual(background);
  expect(request.inputs[0].role).toMatch(/committed placement/i);
  expect(request.prompt).toContain('visible pose, position, and scale');
  expect(request.prompt).not.toMatch(/measurement|placement guide/i);
  if (action === 'tweak') {
    expect(readFileSync(request.inputs[2].path)).toEqual(f.png);
    expect(request.prompt).toContain('Previous image: supplies the appearance to revise.');
  }
  expect(post(f, 'submit', request.revision).status).toBe(303);
  await expect.poll(() => f.jobs.get(f.comic).generated).toBeDefined();
  const command = f.calls.find(call => call.generates)!.prompt;
  const submitted = JSON.parse(command.slice(command.indexOf('{\n')));
  expect(readFileSync(submitted.attach[0].path)).toEqual(placement);

  writeFileSync(path, f.png);
  await expect(f.jobs.settleGenerated(f.comic, 'accept')).rejects.toThrow(/placement.*changed/i);
  expect(existsSync(join(f.dir, 'full_detail.png'))).toBe(false);
});

it('prepares without generation, shows full editable prompt and working previews, and submits the exact saved request once', async () => {
  const f = await fixture(), r = await start(f);
  expect(f.calls).toHaveLength(1); expect(f.calls[0].generates).toBeUndefined();
  expect(f.calls[0].prompt).toContain('Keep the lamp blue.');
  expect(JSON.parse(/Available finished panel images \(open one only if the request needs it\): (.+)/.exec(f.calls[0].prompt)![1])).toContainEqual({ panel: 1, path: join(f.dir, '00_background.png') });
  const view = String(routeActions(f.jobs, 'GET', `/jobs/${f.comic}`).body);
  for (const part of ['Full Prompt', 'Refresh Prompt', 'Generate Image', escape(r.prompt), 'name="prompt"', 'name="path"', 'name="role"', r.destination, 'Available panel images']) expect(view).toContain(part);
  expect(r.prompt).toContain('# Panel'); expect(r.prompt).toContain('General Instructions'); expect(r.prompt).toContain('Keep the lamp blue.');
  expect(r.prompt).toContain('Match the blue lamp in the Panel 1 image.'); expect(r.prompt).not.toContain('03_image_gen.md'); expect(r.prompt).not.toContain(f.dir);
  const src = /<img src="([^"?]+)[^"]*" alt="scene/.exec(view)![1];
  const preview = routeActions(f.jobs, 'GET', src);
  expect(preview.status).toBe(200); expect(preview.body).toEqual(f.png);
  const replacement = join(f.dir, 'reference.png'); writeFileSync(replacement, f.png);
  expect(save(f, r, 'User approved: draw a smaller smile, preserve everything else.', [replacement], ['scene and identity']).status).toBe(303);
  const saved = f.jobs.get(f.comic).promptReview!.request;
  expect(saved.revision).not.toBe(r.revision); expect(f.calls).toHaveLength(1);
  expect(post(f, 'submit', r.revision).status).toBe(409);
  expect(post(f, 'submit', saved.revision).status).toBe(303);
  expect(post(f, 'submit', saved.revision).status).toBe(303);
  await expect.poll(() => f.jobs.get(f.comic).generated).toBeDefined();
  expect(readFileSync(join(f.dir, f.jobs.get(f.comic).generated!.image))).toEqual(f.png);
  expect(post(f, 'submit', saved.revision).status).toBe(303);
  await finishReview(f.jobs, f.comic);
  expect(f.calls).toHaveLength(2);
  const executed = JSON.parse(f.calls[1].prompt.slice(f.calls[1].prompt.indexOf('{\n')));
  expect(executed).toEqual({ prompt: saved.prompt, attach: [{ path: replacement, role: 'scene and identity' }], available: saved.available!.map(({ path, role }) => ({ path, role })), options: saved.options, destination: f.calls[1].generates });
  expect(executed.destination).not.toBe(saved.destination);
  expect(saved.prompt).toBe('User approved: draw a smaller smile, preserve everything else.');
  expect(existsSync(join(f.dir, '00_character_bea_onepass.png'))).toBe(true);
  expect(JSON.parse(readFileSync(join(f.dir, '00_character.json'), 'utf8')).characters[0].stage).toBe('render');
  expect(existsSync(r.inputs[0].path)).toBe(false);
});

it('refresh, restart, editing and cancellation never launch generation and retained inputs survive until cancel', async () => {
  const f = await fixture(), r = await start(f);
  const restarted = new EditorJobs(f.root, f.codex); f.jobs = restarted;
  expect(restarted.get(f.comic).state).toBe('awaiting_prompt_review');
  expect(existsSync(r.inputs[0].path)).toBe(true);
  expect(routeActions(f.jobs, 'GET', `/jobs/${f.comic}`).status).toBe(200);
  expect(post(f, 'cancel', r.revision).status).toBe(303);
  expect(f.calls).toHaveLength(1); expect(existsSync(r.inputs[0].path)).toBe(false);
  expect(existsSync(join(f.dir, '00_character_bea_onepass.png'))).toBe(false);
});

it('changed image contents require saving and reviewing a fresh revision', async () => {
  const f = await fixture(), r = await start(f);
  writeFileSync(r.inputs[0].path, await sharp(f.png).tint('red').png().toBuffer());
  expect(post(f, 'submit', r.revision).status).toBe(409); expect(f.calls).toHaveLength(1);
  expect(save(f, r).status).toBe(303);
  const fresh = f.jobs.get(f.comic).promptReview!.request;
  expect(fresh.inputs[0].digest).not.toBe(r.inputs[0].digest);
  expect(post(f, 'submit', r.revision).status).toBe(409);
  expect(post(f, 'submit', fresh.revision).status).toBe(303);
  await finishReview(f.jobs, f.comic);
});

it('missing and ambiguous cross-panel references remain editable and block submission until explicitly resolved', async () => {
  const f = await fixture(r => ({ ...r, unresolved: ['Panel 2 has multiple possible stages. Choose a stage image.'] }));
  const r = await start(f);
  expect(post(f, 'submit', r.revision).status).toBe(409);
  const missing = join(f.dir, '01_character.png');
  expect(save(f, r, r.prompt, [...r.inputs.map(i => i.path), missing], [...r.inputs.map(i => i.role), 'match Panel 2']).status).toBe(303);
  const view = String(routeActions(f.jobs, 'GET', `/jobs/${f.comic}`).body);
  expect(view).toContain('Choose a stage image.'); expect(view).toContain('Image is missing');
  writeFileSync(missing, f.png);
  const cur = f.jobs.get(f.comic).promptReview!.request;
  expect(save(f, { ...cur, unresolved: [] }).status).toBe(303);
  const fresh = f.jobs.get(f.comic).promptReview!.request;
  expect(post(f, 'submit', fresh.revision).status).toBe(303);
  await finishReview(f.jobs, f.comic);
  expect(f.calls).toHaveLength(2);
});

it('warns about a missing panel render reference and generates with the remaining attachments', async () => {
  const f = await fixture(request => ({ ...request, missingReferences: ['the Panel 3 layout image'] }));
  const r = await start(f);
  const missing = join(f.root, 'agent_docs/comic_notes/reference_images/handheld-reference.png');
  mkdirSync(dirname(missing), { recursive: true });
  writeFileSync(missing, f.png);
  expect(save(f, r, r.prompt, [...r.inputs.map(i => i.path), missing], [...r.inputs.map(i => i.role), 'handheld reference']).status).toBe(303);
  const review = f.jobs.get(f.comic).promptReview!.request;
  rmSync(missing);
  const reviewPage = String(routeActions(f.jobs, 'GET', `/jobs/${f.comic}`).body);
  expect(reviewPage).toContain('Missing reference images');
  expect(reviewPage).toContain('handheld-reference.png');
  expect(reviewPage).toContain('the Panel 3 layout image');
  expect(reviewPage).toContain('/prompt/submit">Generate Image');
  const form = new URLSearchParams({ revision: review.revision, prompt: review.prompt, options: JSON.stringify(review.options), unresolved: '' });
  for (const { path, role } of review.inputs) {
    form.append('path', path);
    form.append('role', role);
  }
  expect(routeActions(f.jobs, 'POST', `/jobs/${f.comic}/prompt/submit`, form.toString()).status).toBe(303);
  await expect.poll(() => f.jobs.get(f.comic).generated).toBeDefined();
  expect(f.calls).toHaveLength(2);
  const execution = JSON.parse(f.calls[1].prompt.slice(f.calls[1].prompt.indexOf('{\n')));
  expect(execution.attach).toEqual(r.inputs.map(({ path, role }) => ({ path, role })));
  const page = String(routeActions(f.jobs, 'GET', `/jobs/${f.comic}`).body);
  expect(page).toContain('Missing reference images');
  expect(page).toContain('handheld-reference.png');
  expect(page).toContain('Accept image');
});

it('malformed preparation fails without generating or publishing artwork', async () => {
  // Rewriting a code-filled section (the whole prompt) is rejected, not silently accepted.
  const f = await fixture(() => ({ prompt: 'incomplete' }));
  routeActions(f.jobs, 'POST', `/comics/${f.comic}/character-render`, 'panel=1&character=0');
  await expect.poll(() => f.jobs.get(f.comic).state).toBe('failed');
  expect(f.calls).toHaveLength(1);
  expect(existsSync(join(f.dir, '00_character_bea_onepass.png'))).toBe(false);
});

it('changed scene metadata rejects the prepared request and requires re-preparation', async () => {
  const f = await fixture(), r = await start(f);
  const panels = JSON.parse(readFileSync(join(f.dir, 'panels.json'), 'utf8')); panels.panels[0].characters[0].action = 'standing';
  writeFileSync(join(f.dir, 'panels.json'), JSON.stringify(panels));
  expect(post(f, 'submit', r.revision).status).toBe(409);
  expect(f.calls).toHaveLength(1);
});

it('Generate with unsaved form edits saves a fresh review and waits for another explicit submission', async () => {
  const f = await fixture(), r = await start(f);
  const form = new URLSearchParams({ revision: r.revision, prompt: 'Unsaved user text', options: '{"transparent_background":false}', unresolved: '' });
  r.inputs.forEach(i => { form.append('path', i.path); form.append('role', i.role); });
  form.append('path', ''); form.append('role', '');
  expect(routeActions(f.jobs, 'POST', `/jobs/${f.comic}/prompt/submit`, form.toString()).status).toBe(303);
  const saved = f.jobs.get(f.comic).promptReview!.request;
  expect(saved.prompt).toBe('Unsaved user text'); expect(saved.options).toEqual({ transparent_background: false });
  expect(saved.revision).not.toBe(r.revision); expect(f.calls).toHaveLength(1);
  const unchanged = new URLSearchParams(form); unchanged.set('revision', saved.revision);
  expect(routeActions(f.jobs, 'POST', `/jobs/${f.comic}/prompt/submit`, unchanged.toString()).status).toBe(303);
  await finishReview(f.jobs, f.comic); expect(f.calls).toHaveLength(2);
});

it('cross-panel catalogs and selected paths are confined to the current comic, including with another comic on disk', async () => {
  const f = await fixture();
  const other = join(f.root, 'comic_src', '999_other'); mkdirSync(other, { recursive: true });
  writeFileSync(join(other, '00_character.png'), f.png);
  const r = await start(f);
  const catalog = JSON.parse(/Available finished panel images \(open one only if the request needs it\): (.+)/.exec(f.calls[0].prompt)![1]);
  expect(catalog).toEqual([{ panel: 1, path: join(f.dir, '00_background.png') }]);
  expect(save(f, r, r.prompt, [join(other, '00_character.png')], ['match Panel 1']).status).toBe(422);
  expect(f.jobs.get(f.comic).promptReview!.request.revision).toBe(r.revision); expect(f.calls).toHaveLength(1);
  const second = await fixture(undefined, '017_another'); await start(second);
  const secondCatalog = JSON.parse(/Available finished panel images \(open one only if the request needs it\): (.+)/.exec(second.calls[0].prompt)![1]);
  expect(secondCatalog).toEqual([{ panel: 1, path: join(second.dir, '00_background.png') }]);
});

it('cancelling regeneration preserves the previous render, extraction and character records', async () => {
  const f = await fixture();
  const files = ['00_character_bea_onepass.png', '00_character_bea_extracted.png', '00_character_bea_overlay.png'];
  files.forEach(file => writeFileSync(join(f.dir, file), f.png));
  const record = readFileSync(join(f.dir, '00_character.json'));
  const r = await start(f);
  expect(post(f, 'cancel', r.revision).status).toBe(303);
  files.forEach(file => expect(readFileSync(join(f.dir, file))).toEqual(f.png));
  expect(readFileSync(join(f.dir, '00_character.json'))).toEqual(record);
  expect(f.calls).toHaveLength(1);
});

it('a failed generation retries through a new preparation and review rather than generating automatically', async () => {
  const f = await fixture();
  const original = f.codex.runNonInteractive;
  const imageCalls: string[] = [];
  f.codex.runNonInteractive = async (dir, prompt, hooks) => {
    if (!hooks?.reviewed) return original(dir, prompt, hooks);
    imageCalls.push(hooks.reviewed);
    return { exitCode: 0, output: '', imageHandoff: {
      revision: hooks.reviewed, method: 'agent-copy-local-png', destinationPresent: false, agentReport: { status: 'tool_unavailable' },
    } };
  };
  const r = await start(f);
  post(f, 'submit', r.revision);
  await expect.poll(() => f.jobs.get(f.comic).state).toBe('failed');
  const view = String(routeActions(f.jobs, 'GET', `/jobs/${f.comic}`).body);
  expect(view).toContain('The agent reported that the image tool is unavailable.');
  expect(existsSync(r.inputs[0].path)).toBe(false);
  expect(routeActions(f.jobs, 'POST', `/jobs/${f.comic}/retry`).status).toBe(303);
  await expect.poll(() => f.jobs.get(f.comic).state).toBe('awaiting_prompt_review');
  expect(f.jobs.get(f.comic).promptReview!.request.revision).not.toBe(r.revision);
  expect(f.calls).toHaveLength(2); // Two preparation runs.
  expect(imageCalls).toEqual([r.revision]);
});

it('retries a retained save after restart and holds the original bytes for review', async () => {
  const f = await fixture(), request = await start(f);
  const approved = join(f.dir, '00_character_bea_onepass.png');
  const previous = await sharp(f.png).tint('red').png().toBuffer();
  writeFileSync(approved, previous);
  const run = f.codex.runNonInteractive;
  let launches = 0;
  f.codex.runNonInteractive = async (dir, prompt, hooks) => {
    if (hooks?.reviewed) {
      launches++;
      mkdirSync(request.destination);
    }
    return run(dir, prompt, hooks);
  };
  post(f, 'submit', request.revision);
  await expect.poll(() => f.jobs.get(f.comic).state).toBe('failed');
  f.jobs = new EditorJobs(f.root, f.codex);
  expect(String(routeActions(f.jobs, 'GET', `/jobs/${f.comic}`).body)).toContain('Retry image save');
  expect(post(f, 'recover', request.revision).status).toBe(303);
  expect(post(f, 'recover', request.revision).status).toBe(303);
  await expect.poll(() => f.jobs.get(f.comic).state).toBe('failed');
  expect(readFileSync(approved)).toEqual(previous);
  rmdirSync(request.destination);
  expect(post(f, 'recover', 'stale-revision').status).toBe(409);
  expect(post(f, 'recover', request.revision).status).toBe(303);
  await expect.poll(() => f.jobs.get(f.comic).state).toBe('awaiting_prompt_review');
  expect(readFileSync(join(f.dir, f.jobs.get(f.comic).generated!.image))).toEqual(f.png);
  expect(readFileSync(approved)).toEqual(previous);
  expect(launches).toBe(1);
});

it.each(['missing', 'changed input', 'changed source', 'terminated'] as const)('blocks recovery for %s and cleans the pending request on discard', async mode => {
  const f = await fixture(), request = await start(f);
  const run = f.codex.runNonInteractive;
  let staged = '';
  f.codex.runNonInteractive = async (dir, prompt, hooks) => {
    if (hooks?.reviewed) {
      staged = hooks.generates!;
      mkdirSync(request.destination);
    }
    return run(dir, prompt, hooks);
  };
  post(f, 'submit', request.revision);
  await expect.poll(() => f.jobs.get(f.comic).state).toBe('failed');
  rmdirSync(request.destination);
  if (mode === 'missing') {
    rmSync(staged);
    expect(String(routeActions(f.jobs, 'GET', `/jobs/${f.comic}`).body)).toContain('The retained image is no longer accessible.');
  }
  if (mode === 'changed input') writeFileSync(request.inputs[0].path, await sharp(f.png).tint('red').png().toBuffer());
  if (mode === 'changed source') {
    const path = join(f.dir, 'panels.json');
    writeFileSync(path, readFileSync(path, 'utf8') + '\n');
  }
  if (mode === 'terminated') {
    expect(post(f, 'recover', request.revision).status).toBe(303);
    expect(routeActions(f.jobs, 'POST', `/jobs/${f.comic}/terminate`).status).toBe(303);
    await expect.poll(() => f.jobs.get(f.comic).state).toBe('succeeded');
  } else {
    expect(post(f, 'recover', request.revision).status).toBe(409);
    expect(post(f, 'discard-save', request.revision).status).toBe(303);
  }
  expect(f.calls.filter(call => call.generates)).toHaveLength(1);
  expect(f.jobs.get(f.comic).generated).toBeUndefined();
  expect(existsSync(request.inputs[0].path)).toBe(false);
  expect(existsSync(staged)).toBe(false);
  expect(JSON.parse(readFileSync(join(dirname(staged), 'result.json'), 'utf8')).outcome).toBe('discarded');
});

it.each([true, false])('recovers only agent-reported artifacts inside the matching Codex thread (%s)', async matchingThread => {
  const f = await fixture(), request = await start(f);
  const codexHome = join(f.root, 'codex-home');
  vi.stubEnv('CODEX_HOME', codexHome);
  const threadId = '01a16158-5717-75f0-9f44-1a74c36b1ca5';
  const thread = join(codexHome, 'generated_images', matchingThread ? threadId : 'different-thread');
  mkdirSync(thread, { recursive: true });
  const artifactPath = join(thread, 'original.png');
  writeFileSync(artifactPath, f.png);
  const launches: string[] = [];
  f.codex.runNonInteractive = async (_dir, _prompt, hooks) => {
    launches.push(hooks!.reviewed!);
    return { exitCode: 0, output: '', imageHandoff: {
      revision: hooks!.reviewed!, method: 'agent-copy-local-png', threadId, destinationPresent: false,
      agentReport: { status: 'save_failed', artifactPath },
    } };
  };
  expect(post(f, 'submit', request.revision).status).toBe(303);
  await expect.poll(() => f.jobs.get(f.comic).state).toBe('failed');
  f.jobs = new EditorJobs(f.root, f.codex);
  expect(post(f, 'recover', request.revision).status).toBe(matchingThread ? 303 : 409);
  if (matchingThread) {
    await expect.poll(() => f.jobs.get(f.comic).state).toBe('awaiting_prompt_review');
    expect(readFileSync(join(f.dir, f.jobs.get(f.comic).generated!.image))).toEqual(f.png);
  }
  expect(readFileSync(artifactPath)).toEqual(f.png);
  expect(launches).toEqual([request.revision]);
});

it.each([
  ['missing', 'No image was saved', 'missing-output', 'not-run', 'not-run'],
  ['unreadable staging', 'Could not read the staged image', 'read-failed', 'not-run', 'not-run'],
  ['truncated', 'invalid PNG', 'invalid-png', 'invalid', 'not-run'],
  ['damaged pixels', 'invalid PNG', 'invalid-png', 'invalid', 'not-run'],
  ['jpeg', 'invalid PNG', 'invalid-png', 'invalid', 'not-run'],
  ['blocked destination', 'Could not transfer the validated PNG', 'save-failed', 'valid', 'failed'],
])('reports %s on the editor job and preserves the approved render', async (mode, diagnosis, outcome, validation, save) => {
  const f = await fixture();
  const approved = join(f.dir, '00_character_bea_onepass.png');
  const original = await sharp(f.png).tint('red').png().toBuffer();
  writeFileSync(approved, original);
  const request = await start(f);
  const run = f.codex.runNonInteractive;
  let staged = '';
  f.codex.runNonInteractive = async (dir, prompt, hooks) => {
    if (!hooks?.generates) return run(dir, prompt, hooks);
    staged = hooks.generates;
    if (mode === 'blocked destination') mkdirSync(request.destination);
    if (mode === 'unreadable staging') mkdirSync(staged);
    else if (mode !== 'missing') {
      const bytes = mode === 'jpeg' ? await sharp(f.png).jpeg().toBuffer()
        : mode === 'truncated' ? f.png.subarray(0, f.png.length - 16) : Buffer.from(f.png);
      if (mode === 'damaged pixels') bytes[bytes.indexOf('IDAT') + 4] ^= 0xff;
      writeFileSync(staged, bytes);
    }
    return { exitCode: 0, output: '' };
  };
  expect(post(f, 'submit', request.revision).status).toBe(303);
  await expect.poll(() => f.jobs.get(f.comic).state).toBe('failed');
  expect(String(routeActions(f.jobs, 'GET', `/jobs/${f.comic}`).body)).toContain(diagnosis);
  expect(readFileSync(approved)).toEqual(original);
  expect(JSON.parse(readFileSync(join(dirname(staged), 'result.json'), 'utf8'))).toMatchObject({
    revision: request.revision, stagePath: staged, destination: request.destination, outcome, validation, save,
  });
  if (mode === 'blocked destination') expect(readFileSync(staged)).toEqual(f.png);
});

it('previews every prepared input and preserves their order and roles at submission', async () => {
  const f = await fixture((r, _p, dir) => ({ ...r, attach: [join(dir, '00_identity.png'), join(dir, '00_placement.png')] }));
  for (const file of ['00_identity.png', '00_placement.png', '00_other.png']) writeFileSync(join(f.dir, file), f.png);
  const r = await start(f);
  expect(r.inputs.map(i => i.path.split(/[\\/]/).pop())).toEqual(expect.arrayContaining(['00_identity.png', '00_placement.png']));
  expect(r.available!.map(i => i.path.split(/[\\/]/).pop())).toContain('00_other.png');
  expect(r.available!.map(i => i.path.split(/[\\/]/).pop())).not.toContain('00_identity.png');
  const view = String(routeActions(f.jobs, 'GET', `/jobs/${f.comic}`).body);
  const previews = [...view.matchAll(/<img src="([^"?]+)[^"]*" alt="((?!Previous image)[^"]+)" data-zoom/g)];
  expect(previews.map(p => p[2])).toEqual([...r.inputs, ...r.available!].map(i => i.role));
  for (const preview of previews) expect(routeActions(f.jobs, 'GET', preview[1]).body).toEqual(f.png);
  post(f, 'submit', r.revision);
  await finishReview(f.jobs, f.comic);
  const executed = JSON.parse(f.calls[1].prompt.slice(f.calls[1].prompt.indexOf('{\n')));
  expect(executed.attach).toEqual(r.inputs.map(({ path, role }) => ({ path, role })));
  const restarted = new EditorJobs(f.root, f.codex); f.jobs = restarted;
  expect(post(f, 'submit', r.revision).status).toBe(303); expect(f.calls).toHaveLength(2);
});

it('a missing canonical character reference is shown as a warning and left out of generation', async () => {
  const f = await fixture();
  const panels = JSON.parse(readFileSync(join(f.dir, 'panels.json'), 'utf8')); panels.panels[0].characters[0].character = 'Ailan';
  writeFileSync(join(f.dir, 'panels.json'), JSON.stringify(panels));
  const r = await start(f);
  const identity = r.inputs.find(i => i.role === 'identity reference: Ailan')!;
  expect(identity.error).toBeDefined();
  const page = String(routeActions(f.jobs, 'GET', `/jobs/${f.comic}`).body);
  expect(page).toContain('Image is missing and will be skipped.');
  expect(post(f, 'submit', r.revision).status).toBe(303);
  await finishReview(f.jobs, f.comic);
  const executed = JSON.parse(f.calls[1].prompt.slice(f.calls[1].prompt.indexOf('{\n')));
  expect(executed.attach).not.toContainEqual({ path: identity.path, role: identity.role });
});

it('execution boundary: the editor generation route launches only with the submitted revision; unsubmitted and legacy image calls launch nothing', async () => {
  const f = await fixture(), r = await start(f);
  const launches: { prompt: string; hooks?: RunHooks }[] = [];
  const recording: Codex = { runInteractive: f.codex.runInteractive, runNonInteractive: async (dir, prompt, hooks) => {
    if (prompt.startsWith('Open and look')) return { exitCode: 0, output: 'RULES: FAIL lamp is red' };
    launches.push({ prompt, hooks });
    return f.codex.runNonInteractive(dir, prompt, hooks);
  } };
  const warnings: string[] = [];
  const gated = withGenerationRules(recording, m => warnings.push(m));
  // Unsupported callers: an image declared without a submitted revision never reaches the launcher.
  for (const hooks of [{ generates: r.destination }, { generates: r.destination, reviewed: '' }]) {
    await expect(gated.runNonInteractive(f.dir, 'draw', hooks)).rejects.toBeInstanceOf(UnreviewedImageLaunchError);
  }
  expect(launches).toEqual([]);
  f.jobs = new EditorJobs(f.root, gated);
  const restored = f.jobs.get(f.comic).promptReview!.request;
  expect(post(f, 'submit', restored.revision).status).toBe(303);
  await finishReview(f.jobs, f.comic);
  expect(launches).toHaveLength(1);
  expect(launches[0].hooks).toMatchObject({ generates: f.calls.at(-1)?.generates, reviewed: restored.revision });
  expect(launches[0].hooks?.generates).not.toBe(restored.destination);
  // The failed rules verdict is reported but nothing is regenerated or deleted automatically.
  expect(warnings).toHaveLength(1);
  expect(existsSync(join(f.dir, '00_character_bea_onepass.png'))).toBe(true);
});

it('stage 5 review uses the docked tabbed layout, other flows keep the old one', async () => {
  const f = await fixture(), r = await start(f);
  const view = String(routeActions(f.jobs, 'GET', `/jobs/${f.comic}`).body);
  const order = ['data-region="image"', 'role="tablist"', 'id="review-prompt"', 'id="review-refs"', 'data-region="controls"'].map(s => view.indexOf(s));
  expect(order.every(i => i >= 0)).toBe(true); expect([...order].sort((a, b) => a - b)).toEqual(order);
  for (const part of ['Refresh Prompt', 'Generate Image', 'Copy to clipboard', 'Cancel', '/assets/prompt-review.js']) expect(view).toContain(part);
  expect(view).not.toContain('Save review edits');
  expect(view).not.toMatch(/<button form="prompt-review-form" formaction="[^"]+" disabled/);
  expect(String(routeActions(f.jobs, 'GET', '/assets/prompt-review.js').body)).toContain('clipboard');
  const old = promptReviewView(r, f.comic, f.root, f.dir);
  expect(old).toContain('Save review edits / refresh inputs'); expect(old).not.toContain('prompt-review-dock');
  const blocked = promptReviewView({ ...r, unresolved: ['which?'] }, f.comic, f.root, f.dir, '', { layout: 'docked' });
  expect(blocked).toMatch(/formaction="[^"]+\/submit" disabled/);
  expect(save(f, r).status).toBe(303);
  expect(post(f, 'submit', f.jobs.get(f.comic).promptReview!.request.revision).status).toBe(303);
  await finishReview(f.jobs, f.comic);
  expect(f.calls).toHaveLength(2);
});

it('docked review shows four reference buttons and puts available panel images in a third tab', async () => {
  const f = await fixture((r, _p, dir) => ({ ...r, attach: [join(dir, '00_identity.png')] }));
  for (const file of ['00_identity.png', '00_other.png']) writeFileSync(join(f.dir, file), f.png);
  const r = await start(f);
  const html = String(routeActions(f.jobs, 'GET', `/jobs/${f.comic}`).body);
  const refs = /<div class="tabpanel" role="tabpanel" id="review-refs"[^>]*>([\s\S]*?)<\/div>/.exec(html)![1];
  expect([...refs.matchAll(/<button[^>]*data-reference-slot[^>]*>([^<]+)<\/button>/g)].map(m => m[1]))
    .toEqual(['Basis', 'Measurement', 'Character', 'Object']);
  const buttons = [...refs.matchAll(/data-reference-slot="([^"]+)" aria-pressed="([^"]+)"/g)].map(([, slot, pressed]) => ({
    slot, pressed, click: () => {}, getAttribute: () => slot,
    addEventListener(_event: string, handler: () => void) { this.click = handler; },
    setAttribute(_key: string, value: string) { this.pressed = value; },
  }));
  const rows = [...refs.matchAll(/data-reference-item="([^"]+)"( hidden)?/g)].map(([, slot, hidden]) => ({
    slot, hidden: !!hidden, getAttribute: () => slot,
  }));
  const dock = {
    querySelector: () => null,
    querySelectorAll: (selector: string) => selector === '[data-reference-slot]' ? buttons : selector === '[data-reference-item]' ? rows : [],
  };
  runInNewContext(String(routeActions(f.jobs, 'GET', '/assets/prompt-review.js').body), { document: { querySelector: () => dock } });
  expect(rows.filter(row => !row.hidden).map(row => row.slot)).toEqual(['basis']);
  for (const button of buttons.toReversed()) {
    button.click();
    expect(rows.filter(row => !row.hidden).map(row => row.slot)).toContain(button.slot);
    expect(rows.filter(row => !row.hidden).every(row => row.slot === button.slot)).toBe(true);
    expect(buttons.filter(other => other.pressed === 'true')).toEqual([button]);
  }
  expect([...refs.matchAll(/name="path"/g)]).toHaveLength(r.inputs.length + 2);
  expect(refs).not.toContain('Available panel images');
  expect(html).toContain('aria-controls="review-available"');
  const available = /id="review-available"[^>]*>([\s\S]*?)<\/div>/.exec(html)![1];
  expect([...available.matchAll(/<img\b/g)]).toHaveLength(r.available!.length);
  expect(available).toContain('00_other.png');
});

it('refuses to launch an image request with six attachments', async () => {
  const f = await fixture(), request = await start(f);
  const launch = vi.fn();
  await expect(generateReviewedImage(f.dir, { ...request, inputs: Array(6).fill(request.inputs[0]) }, launch, () => {}))
    .rejects.toThrow('Use at most 5 reference images');
  expect(launch).not.toHaveBeenCalled();
  expect(existsSync(join(f.dir, 'logs', 'reviewed-images'))).toBe(false);
});

it('reviews and submits a Max render with a panel-sized measurement guide that preserves Roko’s placement outline', async () => {
  const f = await fixture(r => ({ ...r, userInstruction: "Match Max's pose in Panel 1." }), '002_when_youre_ready');
  const panelsPath = join(f.dir, 'panels.json');
  const panels = JSON.parse(readFileSync(panelsPath, 'utf8'));
  panels.panels[0].characters = [
    { character: 'max', action: 'plays a handheld game', mood: 'focused', dialogue: '' },
    { character: 'roko', action: 'sits beside Max', mood: 'relaxed', dialogue: '' },
  ];
  panels.generation_rules = ['character', 'objects'].map(group => `agent_docs/comic_notes/reference_images/${group}/sample`).join('\n');
  writeFileSync(panelsPath, JSON.stringify(panels));
  const canvas = (background: string) => sharp({ create: { width: COMIC_WIDTH, height: COMIC_HEIGHT, channels: 3, background } }).png().toBuffer();
  const latest = await canvas('green'), measurement = await canvas('pink');
  const output = await canvas('yellow');
  writeFileSync(join(f.dir, 'full_background.png'), await canvas('white'));
  writeFileSync(join(f.dir, ALL_CHARACTERS_ARTIFACT), latest);
  writeFileSync(join(f.dir, 'character_measurements.png'), measurement);
  const characterDir = join(f.root, 'agent_docs/comic_notes/reference_images/character');
  for (const name of ['max', 'roko']) {
    mkdirSync(join(characterDir, name), { recursive: true });
    for (const pose of ['sitting', 'standing']) {
      writeFileSync(join(characterDir, name, `${name}-measure-${pose}.png`), f.png);
    }
  }
  writeFileSync(join(characterDir, 'character_sizes.json'), JSON.stringify({
    characters: { max: { standingCm: 180 }, roko: { standingCm: 200 } },
  }));
  writeFileSync(join(f.dir, '00_measure.json'), JSON.stringify({
    updated: 'test',
    characters: ['max', 'roko'].map((name, i) => ({
      name, pose: 'sitting', anchor: { x: 45 + i * 80, y: 100 },
      box: { x: 20 + i * 80, y: 20, w: 50, h: 80 }, heightPx: 80,
    })),
  }));
  f.jobs = new EditorJobs(f.root, { ...f.codex, async runNonInteractive(dir, prompt, hooks) {
    const result = await f.codex.runNonInteractive(dir, prompt, hooks);
    if (hooks?.generates) writeFileSync(hooks.generates, output);
    return result;
  } });
  for (const group of ['character', 'objects']) {
    const folder = join(f.root, 'agent_docs/comic_notes/reference_images', group, 'sample');
    mkdirSync(folder, { recursive: true });
    for (const [index, background] of ['red', 'lime', 'blue'].entries()) {
      await sharp({ create: { width: 20, height: 20, channels: 3, background } }).png().toFile(join(folder, `${index}.png`));
    }
  }
  const request = await start(f);
  expect(request.prompt).toContain('max is the only character to add');
  expect(request.prompt).toContain('Keep every other character visible in the Panel Basis Image in the complete output scene');
  expect(request.prompt).toContain('Do not add roko if absent from the Panel Basis Image');
  expect(request.prompt).toContain('Full Comic: supplies continuity across panels');
  expect(request.prompt).toContain('The Panel Basis Image determines which characters are present');
  expect(request.prompt).toContain('Background: the full opaque scene.');
  expect(request.prompt).not.toMatch(/\bdraws? only\b|\bdo not draw\b/i);
  expect(request.inputs.map(input => input.role.split(':')[0])).toEqual([
    'Panel Basis Image', 'Full Comic', 'Character Measurement', 'Character Reference', 'Object Reference',
  ]);
  const review = String(routeActions(f.jobs, 'GET', `/jobs/${f.comic}`).body);
  expect(review).toContain(escape(request.prompt));
  const basis = await sharp(request.inputs[0].path).stats();
  expect(basis.channels.slice(0, 3).map(channel => channel.mean)).toEqual([0, 128, 0]);
  expect([...review.matchAll(/<button[^>]*data-reference-slot[^>]*>([^<]+)<\/button>/g)].map(match => match[1])).toEqual([
    'Panel Basis Image', 'Full Comic', 'Character Measurement', 'Character Reference', 'Object Reference',
  ]);
  expect(readFileSync(request.inputs[1].path)).toEqual(latest);
  const { width, height } = await sharp(request.inputs[0].path).metadata();
  const guide = await sharp(request.inputs[2].path).raw().toBuffer({ resolveWithObject: true });
  expect(guide.info).toMatchObject({ width, height });
  expect(request.prompt).toContain('Character Measurement: single-panel placement guide');
  const guidePixel = (x: number, y: number) => {
    const offset = (y * width + x) * guide.info.channels;
    return [...guide.data.subarray(offset, offset + 3)];
  };
  expect(guidePixel(40, 50)[0]).toBeGreaterThan(100); // Max's filled silhouette.
  expect(guidePixel(120, 50)).toEqual([0, 0, 255]); // The inside of Roko's box stays clear.
  expect(guidePixel(100, 19)[1]).toBeGreaterThan(100); // Roko's cyan dashed outline.
  for (const input of request.inputs.slice(3)) {
    const pixels = await sharp(input.path).stats();
    expect(pixels.channels.slice(0, 3).every(channel => channel.min === 0 && channel.max === 255)).toBe(true);
    expect(input.role).toMatch(/tile 3/i);
  }
  expect(post(f, 'submit', request.revision).status).toBe(303);
  await expect.poll(() => f.calls.filter(call => call.generates).length).toBe(1);
  const command = f.calls.find(call => call.generates)!.prompt;
  const submitted = JSON.parse(command.slice(command.indexOf('{\n')));
  expect(submitted.prompt).toBe(request.prompt);
  expect(submitted.attach).toEqual(request.inputs.map(({ path, role }) => ({ path, role })));
  await expect.poll(() => f.jobs.get(f.comic).generated).toBeDefined();
});
