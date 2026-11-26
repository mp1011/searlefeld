import { afterEach, expect, it } from 'vitest';
import { existsSync, readdirSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import sharp from 'sharp';
import { characterReference } from '../stages/character_references';
import { panelsTemplate } from '../panels';
import { EditorJobs } from '../editor/jobs';
import { routeActions } from '../editor/actions';
import { settle } from './editorAccept';
import { overlayComposite } from '../editor/extractCharacter';
import { extractedImageName, onepassImageName, overlayImageName, readCharacterRecord } from '../editor/characterStore';
import { panelPixelSize } from '../stages/background';
import type { Codex } from '../codex';
import { attachedScene, submitPreparedPrompt, withPreparedPrompt } from './promptReviewAgent';

const roots: string[] = [];
afterEach(() => roots.splice(0).forEach(r => rmSync(r, { recursive: true, force: true })));

const W = 240;
const solid = (v: number, alpha = 255) => sharp(Buffer.from(Array.from({ length: W * W }, () => [v, v, v, alpha]).flat()), { raw: { width: W, height: W, channels: 4 } }).png().toBuffer();
/** Opaque in the left half (value `v`), transparent in the right half. */
const half = (v: number) => sharp(Buffer.from(Array.from({ length: W * W }, (_, k) => (k % W < W / 2 ? [v, v, v, 255] : [0, 0, 0, 0])).flat()), { raw: { width: W, height: W, channels: 4 } }).png().toBuffer();
const rgba = async (b: Buffer) => (await sharp(b).ensureAlpha().raw().toBuffer());
const at = (raw: Buffer, x: number, y = 0) => Array.from(raw.subarray((y * W + x) * 4, (y * W + x) * 4 + 4));
const NAMES = ['Ailan', 'Bea'];

function fixture(agent: (dest: string, prompt: string) => Promise<void> = async () => undefined, stages: string[] = ['render']) {
  const root = mkdtempSync(join(tmpdir(), 'char-extract-')); roots.push(root);
  const dir = join(root, 'comic_src/000_test'); mkdirSync(dir, { recursive: true });
  const panels = panelsTemplate('scene.md');
  panels.panels = [{ ...panels.panels[0], width: 10, height: 10, row: 0, column: 0, characters: stages.map((_, k) => ({ character: NAMES[k], action: 'a', mood: 'm', dialogue: '' })) }];
  writeFileSync(join(dir, 'panels.json'), JSON.stringify(panels));
  writeFileSync(join(dir, 'status.json'), JSON.stringify({ stage: 5, completed: [3, 4], accepted: { '3': [0], '4': [0] } }));
  writeFileSync(join(dir, '00_character.json'), JSON.stringify({ characters: stages.map(s => ({ layerOrder: 0, drawRegion: { x: 1, y: 2, w: 3, h: 4 }, prompt: '', stage: s })) }));
  for (const n of NAMES) {
    const sheet = join(root, 'agent_docs/comic_notes/reference_images', characterReference(n)?.sheet ?? '');
    if (characterReference(n)) { mkdirSync(dirname(sheet), { recursive: true }); writeFileSync(sheet, 'x'); }
  }
  const size = panelPixelSize(panels.panels[0]);
  const codex: Codex = {
    runNonInteractive: async (_d, prompt) => { await agent(/Store the result as a PNG in (.+)\./.exec(prompt)![1], prompt); return { exitCode: 0, output: '' }; },
    runInteractive: async () => { throw new Error('no'); },
  } as Codex;
  return { root, dir, size, jobs: new EditorJobs(root, withPreparedPrompt(codex)) };
}
type F = ReturnType<typeof fixture>;
const page = (f: F) => String(routeActions(f.jobs, 'GET', '/comics/000_test?panel=1&stage=5&character=ailan').body);
const post = (f: F, route: string, body = 'panel=1&character=0') => routeActions(f.jobs, 'POST', `/comics/000_test/${route}`, body);
const runJob = async (f: F, route: string, body = 'panel=1&character=0') => {
  expect(post(f, route, body).status).toBe(303);
  await expect.poll(() => f.jobs.get('000_test').state, { timeout: 15000 }).not.toBe('running');
  await settle(f.jobs, '000_test');
};
async function seeded(agent?: (dest: string, prompt: string) => Promise<void>, stages?: string[]) {
  const f = fixture(agent, stages);
  writeFileSync(join(f.dir, '00_background.png'), await solid(20));
  writeFileSync(join(f.dir, onepassImageName(0, 'Ailan')), await solid(200));
  return f;
}

it('Extract writes the extracted file and an overlay equal to the source where transparent and the extracted pixels where opaque', async () => {
  const f = await seeded(async dest => { writeFileSync(dest, await half(250)); });
  expect(page(f)).toContain('Extract Current Character');
  await runJob(f, 'character-extract');
  expect(f.jobs.get('000_test').error ?? '').toBe('');
  expect(existsSync(join(f.dir, extractedImageName(0, 'Ailan')))).toBe(true);
  const overlay = await rgba(readFileSync(join(f.dir, overlayImageName(0, 'Ailan'))));
  expect(at(overlay, 1)).toEqual([250, 250, 250, 255]);
  expect(at(overlay, 210)).toEqual([20, 20, 20, 255]);
  expect(readCharacterRecord(f.dir, 0, 1).characters[0].image).toBe('extracted');
  const html = page(f);
  expect(html).toContain('00_character_ailan_overlay.png'); expect(html).toContain('Extracted version'); expect(html).toContain('Reposition Character'); expect(html).toContain('Accept Character');
});

it('front layers at or above the character order cover the extracted character', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'overlay-')); roots.push(dir);
  writeFileSync(join(dir, 'src.png'), await solid(20));
  writeFileSync(join(dir, 'ex.png'), await solid(250));
  writeFileSync(join(dir, 'front.png'), await half(5));
  const out = await rgba(await overlayComposite(join(dir, 'src.png'), join(dir, 'ex.png'), [join(dir, 'front.png')]));
  expect(at(out, 1)).toEqual([5, 5, 5, 255]);
  expect(at(out, 210)).toEqual([250, 250, 250, 255]);
});

it('front layers larger than the panel are cropped to the background region before covering the character', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'overlay-')); roots.push(dir);
  writeFileSync(join(dir, 'src.png'), await solid(20));
  writeFileSync(join(dir, 'ex.png'), await solid(250));
  const big = 2 * W; // layer in full-source coordinates; the panel shows its right half (x 240..479)
  const layer = Buffer.from(Array.from({ length: big * big }, (_, k) => (k % big >= W && k % big < W + W / 2 ? [5, 5, 5, 255] : [0, 0, 0, 0])).flat());
  await sharp(layer, { raw: { width: big, height: big, channels: 4 } }).png().toFile(join(dir, 'front.png'));
  const out = await rgba(await overlayComposite(join(dir, 'src.png'), join(dir, 'ex.png'), [join(dir, 'front.png')], {}, { x: W, y: 0, width: W, height: big }));
  expect(at(out, 1)).toEqual([5, 5, 5, 255]);
  expect(at(out, 210)).toEqual([250, 250, 250, 255]);
});

it('overlayComposite accepts a position and scale', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'overlay-')); roots.push(dir);
  writeFileSync(join(dir, 'src.png'), await solid(20));
  writeFileSync(join(dir, 'ex.png'), await solid(250));
  const out = await rgba(await overlayComposite(join(dir, 'src.png'), join(dir, 'ex.png'), [], { dx: 5, dy: 0, scale: 0.5 }));
  expect(at(out, 2)).toEqual([20, 20, 20, 255]);
  expect(at(out, 6, 1)).toEqual([250, 250, 250, 255]);
});

it('an opaque or wrong-sized extraction fails the job and keeps the previous files', async () => {
  let mode: 'opaque' | 'small' = 'opaque';
  const f = await seeded(async dest => { writeFileSync(dest, mode === 'opaque' ? await solid(9) : await sharp({ create: { width: 3, height: 3, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } } }).png().toBuffer()); });
  const before = readFileSync(join(f.dir, onepassImageName(0, 'Ailan')));
  for (const m of ['opaque', 'small'] as const) {
    mode = m;
    post(f, 'character-extract');
    await submitPreparedPrompt(f.jobs, '000_test');
    await expect.poll(() => f.jobs.get('000_test').state, { timeout: 15000 }).toBe('failed');
    expect(f.jobs.get('000_test').error).toMatch(m === 'opaque' ? /no transparency/ : /dimensions/);
    expect(readFileSync(join(f.dir, onepassImageName(0, 'Ailan'))).equals(before)).toBe(true);
    expect(existsSync(join(f.dir, overlayImageName(0, 'Ailan')))).toBe(false);
  }
});

it('accepting after extraction approves the overlay, which becomes the next character\'s source', async () => {
  const sources: number[] = [];
  const f = await seeded(async (dest, prompt) => {
    if (prompt.includes('ATTACH: ')) sources.push((await rgba(readFileSync(attachedScene(prompt))))[0]);
    writeFileSync(dest, await half(250));
  }, ['render', 'render']);
  await runJob(f, 'character-extract');
  expect(post(f, 'character-image-accept').status).toBe(303);
  expect(readCharacterRecord(f.dir, 0, 2).characters[0]).toMatchObject({ stage: 'approved', approvedImage: overlayImageName(0, 'Ailan') });
  await runJob(f, 'character-render', 'panel=1&character=1');
  expect(sources).toEqual([200, 250]); // the extraction's one-pass source, then the overlay as the next character's scene
});

it('accepting without extracting still approves the one-pass image', async () => {
  const f = await seeded();
  expect(post(f, 'character-image-accept').status).toBe(303);
  expect(readCharacterRecord(f.dir, 0, 1).characters[0].approvedImage).toBe(onepassImageName(0, 'Ailan'));
});

it('regenerating the one-pass render removes the extracted and overlay files and shows the one-pass image', async () => {
  const f = await seeded(async dest => { writeFileSync(dest, await half(250)); });
  await runJob(f, 'character-extract');
  await runJob(f, 'character-render');
  expect(existsSync(join(f.dir, extractedImageName(0, 'Ailan')))).toBe(false);
  expect(existsSync(join(f.dir, overlayImageName(0, 'Ailan')))).toBe(false);
  expect(readCharacterRecord(f.dir, 0, 1).characters[0].image).toBeUndefined();
  const html = page(f);
  expect(html).toContain('00_character_ailan_onepass.png'); expect(html).not.toContain('Extracted version');
});

const reviewed = async (f: F) => {
  expect(post(f, 'character-extract').status).toBe(303);
  await expect.poll(() => f.jobs.get('000_test').state, { timeout: 15000 }).toBe('awaiting_prompt_review');
  return f.jobs.get('000_test').promptReview!;
};
const snapshot = (f: F) => Object.fromEntries(readdirSync(f.dir).filter(n => n !== 'editor-job.json').sort().map(n => [n, readFileSync(join(f.dir, n)).toString('base64')]));

it('extraction prepares for review without generating, shows the source as edit target, and cancel changes nothing', async () => {
  const prompts: string[] = [];
  const f = await seeded(async (dest, prompt) => { prompts.push(prompt); writeFileSync(dest, await half(250)); });
  const before = snapshot(f);
  const r = await reviewed(f);
  expect(prompts).toEqual([]);
  expect(r.plan.inputs[0].role).toMatch(/edit target/);
  expect(r.request.destination).toBe(r.plan.destination);
  f.jobs.cancelPromptReview('000_test', r.request.revision);
  expect(prompts).toEqual([]);
  expect(snapshot(f)).toEqual(before);
});

it('extraction review shows the template with Extraction and a transparent Output, and no scene-drawing sections', async () => {
  const f = await seeded(async dest => { writeFileSync(dest, await half(250)); });
  const { prompt } = (await reviewed(f)).request;
  for (const part of ['# Extraction', 'Draw only Ailan', '# General Instructions', '# User Instruction\nNone.', 'Background: fully transparent.']) expect(prompt).toContain(part);
  for (const gone of ['# Panel', '# Characters', '# Composition', 'opaque scene']) expect(prompt).not.toContain(gone);
});

it('extraction submits the edited prompt exactly once and publishes only afterwards', async () => {
  const prompts: string[] = [];
  const f = await seeded(async (dest, prompt) => { prompts.push(prompt); writeFileSync(dest, await half(250)); });
  const r = await reviewed(f);
  expect(existsSync(join(f.dir, extractedImageName(0, 'Ailan')))).toBe(false);
  const form = new URLSearchParams({ revision: r.request.revision, prompt: r.request.prompt + ' EDITED-MARKER', options: '{}', unresolved: '' });
  for (const i of r.request.inputs) { form.append('path', i.path); form.append('role', i.role); }
  f.jobs.savePromptReview('000_test', form);
  const rev = f.jobs.get('000_test').promptReview!.request.revision;
  f.jobs.submitPromptReview('000_test', rev); f.jobs.submitPromptReview('000_test', rev);
  await expect.poll(() => f.jobs.get('000_test').state, { timeout: 15000 }).not.toBe('running');
  expect(prompts).toHaveLength(1);
  expect(prompts[0]).toContain('EDITED-MARKER');
  expect(existsSync(join(f.dir, extractedImageName(0, 'Ailan')))).toBe(true);
});

it('a changed one-pass source after preparation is rejected, and a retry after failure needs a new review', async () => {
  const prompts: string[] = [];
  const f = await seeded(async (dest, prompt) => { prompts.push(prompt); writeFileSync(dest, await solid(9)); });
  const r = await reviewed(f);
  writeFileSync(join(f.dir, onepassImageName(0, 'Ailan')), await solid(150));
  expect(() => f.jobs.submitPromptReview('000_test', r.request.revision)).toThrow(/changed/);
  f.jobs.cancelPromptReview('000_test', r.request.revision);
  const r2 = await reviewed(f);
  f.jobs.submitPromptReview('000_test', r2.request.revision);
  await expect.poll(() => f.jobs.get('000_test').state, { timeout: 15000 }).toBe('failed');
  expect(prompts).toHaveLength(1);
  await reviewed(f);
  expect(prompts).toHaveLength(1);
});
