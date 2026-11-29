import { afterEach, expect, it } from 'vitest';
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import sharp from 'sharp';
import { characterReference } from '../stages/character_references';
import { panelsTemplate } from '../panels';
import { EditorJobs } from '../editor/jobs';
import { panelPixelSize } from '../stages/background';
import type { Codex } from '../codex';
import { withPreparedPrompt } from './promptReviewAgent';
import { promptReviewView } from '../editor/promptReview';
import { jobPanelSection } from '../editor/progressView';

const roots: string[] = [];
afterEach(() => roots.splice(0).forEach(r => rmSync(r, { recursive: true, force: true })));
const solid = (w: number, h: number, v: number, alpha = 1) => sharp({ create: { width: w, height: h, channels: 4, background: { r: v, g: v, b: v, alpha } } }).png().toBuffer();

type Branch = 'onepass' | 'extracted';
async function fixture(branch: Branch) {
  const root = mkdtempSync(join(tmpdir(), 'tweak-review-')); roots.push(root);
  const dir = join(root, 'comic_src/000_test'); mkdirSync(dir, { recursive: true });
  const panels = panelsTemplate('scene.md');
  panels.panels = [{ ...panels.panels[0], width: 10, height: 10, row: 0, column: 0, characters: [{ character: 'Ailan', action: 'a', mood: 'm', dialogue: '' }] }];
  writeFileSync(join(dir, 'panels.json'), JSON.stringify(panels));
  writeFileSync(join(dir, 'status.json'), JSON.stringify({ stage: 5, completed: [3, 4], accepted: { '3': [0], '4': [0] } }));
  writeFileSync(join(dir, '00_character.json'), JSON.stringify({ characters: [{ layerOrder: 0, prompt: 'hi', stage: 'render', ...(branch === 'extracted' ? { image: 'extracted' } : {}) }] }));
  const size = panelPixelSize(panels.panels[0]);
  writeFileSync(join(dir, '00_background.png'), await solid(size.width, size.height, 20));
  const approved = join(dir, branch === 'extracted' ? '00_character_ailan_extracted.png' : '00_character_ailan_onepass.png');
  writeFileSync(approved, await solid(size.width, size.height, 77, branch === 'extracted' ? 0.5 : 1));
  const sheet = join(root, 'agent_docs/comic_notes/reference_images', characterReference('Ailan')!.sheet);
  mkdirSync(dirname(sheet), { recursive: true }); writeFileSync(sheet, 'x');
  const state = { generated: [] as string[], wrongSize: false, missingOutput: false };
  const codex: Codex = {
    runNonInteractive: async (_d, prompt, hooks) => {
      state.generated.push(prompt);
      if (state.missingOutput) return { exitCode: 0, output: 'The console reference is missing from the attachments.' };
      writeFileSync(hooks!.generates!, state.wrongSize ? await solid(7, 5, 5, 0.5) : await solid(size.width, size.height, 200, 0.5));
      return { exitCode: 0, output: '' };
    },
    runInteractive: async () => { throw new Error('no'); },
  } as Codex;
  return { root, dir, size, approved, state, jobs: new EditorJobs(root, withPreparedPrompt(codex)) };
}

it('reports the agent explanation when generation exits successfully without an image', async () => {
  const f = await fixture('onepass');
  const before = readFileSync(f.approved);
  f.state.missingOutput = true;
  f.jobs.tweakCharacter('000_test', 1, 0, 'match the console');
  const r = await review(f);
  f.jobs.submitPromptReview('000_test', r.request.revision);
  await expect.poll(() => f.jobs.get('000_test').state, { timeout: 15000 }).toBe('failed');
  expect(f.jobs.get('000_test').error).toContain('No image was saved to staging');
  const reloaded = new EditorJobs(f.root, {} as Codex).get('000_test');
  expect(jobPanelSection(reloaded)).toContain('The console reference is missing from the attachments.');
  expect(jobPanelSection(reloaded)).toContain('<summary>Agent output</summary>');
  expect(readFileSync(f.approved).equals(before)).toBe(true);
});
type Fixture = Awaited<ReturnType<typeof fixture>>;
const review = async (f: Fixture) => {
  await expect.poll(() => f.jobs.get('000_test').state, { timeout: 15000 }).not.toBe('running');
  const job = f.jobs.get('000_test');
  expect(job.error ?? '').toBe('');
  expect(job.state).toBe('awaiting_prompt_review');
  return job.promptReview!;
};
const files = (f: Fixture) => readdirSync(f.dir).filter(n => n !== 'editor-job.json').sort();

for (const branch of ['onepass', 'extracted'] as Branch[]) {
  it(`${branch}: tweak prepares for review with the previous image as the edit target and no generation until submission`, async () => {
    const f = await fixture(branch);
    const before = readFileSync(f.approved);
    f.jobs.tweakCharacter('000_test', 1, 0, 'bigger smile');
    const r = await review(f);
    expect(f.state.generated).toEqual([]);
    expect(r.request.prompt).toContain('bigger smile');
    if (branch === 'onepass') {
      expect(r.plan.inputs.map(i => i.role)).toEqual(expect.arrayContaining(['previous image', 'identity reference: Ailan']));
      expect(r.request.prompt).toMatch(/# Revision[\s\S]*# User Instruction\nbigger smile/);
    } else {
      expect(r.plan.inputs[0].role).toBe('edit target: previous character image');
      expect(r.plan.inputs.some(i => i.role === 'character identity reference')).toBe(true);
    }
    expect(readFileSync(f.approved).equals(before)).toBe(true);
  });

  it(`${branch}: cancel preserves the approved image and leaves no temporary files`, async () => {
    const f = await fixture(branch);
    const names = files(f), before = readFileSync(f.approved);
    f.jobs.tweakCharacter('000_test', 1, 0, 'bigger smile');
    const r = await review(f);
    f.jobs.cancelPromptReview('000_test', r.request.revision);
    expect(f.state.generated).toEqual([]);
    expect(files(f)).toEqual(names);
    expect(readFileSync(f.approved).equals(before)).toBe(true);
  });

  it(`${branch}: submitting sends the exact edited prompt once and publishes the result`, async () => {
    const f = await fixture(branch);
    const before = readFileSync(f.approved);
    f.jobs.tweakCharacter('000_test', 1, 0, 'bigger smile');
    const r = await review(f);
    const form = new URLSearchParams({ revision: r.request.revision, prompt: r.request.prompt + '\nEDITED-MARKER', options: JSON.stringify(r.request.options ?? {}), unresolved: '' });
    for (const i of r.request.inputs) { form.append('path', i.path); form.append('role', i.role); }
    f.jobs.savePromptReview('000_test', form);
    const saved = f.jobs.get('000_test').promptReview!;
    f.jobs.submitPromptReview('000_test', saved.request.revision);
    f.jobs.submitPromptReview('000_test', saved.request.revision);
    await expect.poll(() => f.jobs.get('000_test').state, { timeout: 15000 }).not.toBe('running');
    expect(f.jobs.get('000_test').error ?? '').toBe('');
    expect(readFileSync(f.approved).equals(before)).toBe(true); // Held until accepted.
    await f.jobs.settleGenerated('000_test', 'accept');
    expect(f.state.generated).toHaveLength(1);
    expect(f.state.generated[0]).toContain('EDITED-MARKER');
    expect(readFileSync(f.approved).equals(await solid(f.size.width, f.size.height, 200, 0.5))).toBe(true);
  });

  it(`${branch}: a wrong-sized result is held; resize makes no model call; a new tweak returns to review`, async () => {
    const f = await fixture(branch);
    const before = readFileSync(f.approved);
    f.state.wrongSize = true;
    f.jobs.tweakCharacter('000_test', 1, 0, 'bigger smile');
    const r = await review(f);
    f.jobs.submitPromptReview('000_test', r.request.revision);
    await expect.poll(() => f.jobs.get('000_test').generated, { timeout: 15000 }).toBeTruthy();
    expect(f.jobs.get('000_test').state).toBe('awaiting_prompt_review');
    expect(readFileSync(f.approved).equals(before)).toBe(true);
    await f.jobs.settleGenerated('000_test', 'resize');
    expect(f.state.generated).toHaveLength(1);
    expect((await sharp(readFileSync(f.approved)).metadata()).width).toBe(f.size.width);
    f.jobs.tweakCharacter('000_test', 1, 0, 'again');
    await review(f);
    expect(f.state.generated).toHaveLength(1);
  });

  it(`${branch}: changed character state after preparation is rejected at submission`, async () => {
    const f = await fixture(branch);
    f.jobs.tweakCharacter('000_test', 1, 0, 'bigger smile');
    const r = await review(f);
    writeFileSync(f.approved, await solid(f.size.width, f.size.height, 5, 0.5));
    expect(() => f.jobs.submitPromptReview('000_test', r.request.revision)).toThrow(/changed/);
    expect(f.state.generated).toEqual([]);
  });
}

const reviewHtml = (f: Fixture, jobs: EditorJobs) => promptReviewView(jobs.get('000_test').promptReview!.request, '000_test', f.root, f.dir);

it.each([true, false])('onepass: an explicit library image is attached when available (exists: %s)', async exists => {
  const f = await fixture('onepass');
  const reference = 'agent_docs/comic_notes/reference_images/objects/game console/back-v2.png';
  const path = join(f.root, reference);
  if (exists) {
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, await solid(10, 10, 80));
  }
  f.jobs.tweakCharacter('000_test', 1, 0, 'Match the console in "' + reference.replaceAll('/', '\\') + '".');
  const { request } = await review(f);
  const input = request.inputs.at(-1);
  expect(input).toMatchObject({ path, role: 'visual reference from user instruction' });
  expect(f.state.generated).toEqual([]);
  if (!exists) expect(input?.error).toContain('Image is missing');
  f.jobs.submitPromptReview('000_test', request.revision);
  await expect.poll(() => f.jobs.get('000_test').state).toBe('awaiting_prompt_review');
  expect(f.state.generated).toHaveLength(1);
  const attached = JSON.parse(/^ATTACH: (.+)$/m.exec(f.state.generated[0])![1]);
  const attachment = { path, role: 'visual reference from user instruction' };
  if (exists) expect(attached).toContainEqual(attachment);
  else {
    expect(attached).not.toContainEqual(attachment);
    expect(f.jobs.get('000_test').warning).toContain(path);
  }
});

/** A preparation agent that settles (or fails to settle) a "match Panel 1" reference. */
function resolvingJobs(f: Fixture, resolve: boolean) {
  const base = withPreparedPrompt({ runNonInteractive: async () => ({ exitCode: 0, output: '' }), runInteractive: async () => { throw new Error('no'); } } as Codex);
  const panel1 = join(f.dir, '00_background.png');
  return new EditorJobs(f.root, { ...base, async runNonInteractive(dir, prompt, hooks) {
    if (prompt.startsWith('PREPARE IMAGE REQUEST ONLY.') && prompt.includes('You may NOT rewrite it.')) {
      const output = JSON.parse(/Write ONLY this JSON to (.+), with exactly these keys/.exec(prompt)![1]);
      writeFileSync(output, JSON.stringify(resolve
        ? { userInstruction: 'Match the game consoles in the attached Panel 1 image.', attach: [panel1], unresolved: [] }
        : { userInstruction: 'match Panel 1', attach: [], unresolved: ['Which image is "Panel 1"?'] }));
      return { exitCode: 0, output: '' };
    }
    return base.runNonInteractive(dir, prompt, hooks);
  } } as Codex);
}

it('onepass: a cross-panel reference is resolved into an attached panel image with a role and a restated instruction', async () => {
  const f = await fixture('onepass');
  const jobs = resolvingJobs(f, true);
  jobs.tweakCharacter('000_test', 1, 0, 'match Panel 1');
  await expect.poll(() => jobs.get('000_test').state, { timeout: 15000 }).toBe('awaiting_prompt_review');
  const { request } = jobs.get('000_test').promptReview!;
  const panel1 = join(f.dir, '00_background.png');
  expect(request.inputs.find(i => i.path === panel1)?.role).toMatch(/^panel reference: panel 1/);
  expect(request.available!.some(i => i.path === panel1)).toBe(false);
  expect(request.prompt).toMatch(/# Revision[\s\S]*# User Instruction\nMatch the game consoles in the attached Panel 1 image\.\n\n# Output/);
  expect(request.prompt).not.toContain('{"');
  const html = reviewHtml(f, jobs);
  expect(html).toContain('panel reference: panel 1');
  expect(html).not.toMatch(/<button formaction="[^"]*\/submit" disabled/);
});

it('onepass: an unresolved reference blocks submission until the user resolves it', async () => {
  const f = await fixture('onepass');
  const jobs = resolvingJobs(f, false);
  jobs.tweakCharacter('000_test', 1, 0, 'match Panel 1');
  await expect.poll(() => jobs.get('000_test').state, { timeout: 15000 }).toBe('awaiting_prompt_review');
  const { request } = jobs.get('000_test').promptReview!;
  expect(request.unresolved).toEqual(['Which image is "Panel 1"?']);
  expect(reviewHtml(f, jobs)).toMatch(/<button formaction="[^"]*\/submit" disabled/);
  expect(() => jobs.submitPromptReview('000_test', request.revision)).toThrow(/Resolve/);
  expect(f.state.generated).toEqual([]);
});
