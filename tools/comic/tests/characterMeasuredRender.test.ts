import { afterEach, expect, it } from 'vitest';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import sharp from 'sharp';
import { characterReference } from '../stages/character_references';
import { panelsTemplate } from '../panels';
import { panelPixelSize } from '../stages/background';
import { EditorJobs } from '../editor/jobs';
import { routeActions, routeCropAction } from '../editor/actions';
import { settle } from './editorAccept';
import { onepassPrompt } from '../editor/characterOnepass';
import { tweakCharacterImage } from '../editor/characterTweak';
import { composeGuide, placementClause, sizeLookup } from '../editor/characterGuide';
import { guideImageName, removeMeasure, writeMeasure, type MeasureRecord } from '../measureStore';
import type { Codex } from '../codex';
import { withPreparedPrompt } from './promptReviewAgent';

const roots: string[] = [];
afterEach(() => roots.splice(0).forEach(r => rmSync(r, { recursive: true, force: true })));
const REF = 'agent_docs/comic_notes/reference_images';
const record = (): MeasureRecord => ({ updated: 'now', characters: [
  { name: 'Max', pose: 'standing', anchor: { x: 30, y: 90 }, box: { x: 20, y: 40, w: 20, h: 50 }, heightPx: 50 },
  { name: 'Roko', pose: 'sitting', anchor: { x: 80, y: 90 }, box: { x: 70, y: 60, w: 20, h: 30 }, heightPx: 30 }] });

async function fixture(measured: boolean) {
  const root = mkdtempSync(join(tmpdir(), 'measured-render-')); roots.push(root);
  const dir = join(root, 'comic_src/000_test'); mkdirSync(dir, { recursive: true });
  const panels = panelsTemplate('scene.md');
  const c = (character: string) => ({ character, action: 'a', mood: 'm', dialogue: '' });
  panels.panels = [{ ...panels.panels[0], width: 10, height: 10, row: 0, column: 0, characters: [c('Max'), c('Roko'), c('Chinese Room')] }];
  writeFileSync(join(dir, 'panels.json'), JSON.stringify(panels));
  writeFileSync(join(dir, 'status.json'), JSON.stringify({ stage: 5, completed: [3, 4], accepted: { '3': [0], '4': [0] } }));
  writeFileSync(join(dir, '00_character.json'), JSON.stringify({ characters: panels.panels[0].characters.map(() => ({ layerOrder: 0, prompt: 'hi', stage: 'render' })) }));
  const size = panelPixelSize(panels.panels[0]);
  await sharp({ create: { width: size.width, height: size.height, channels: 3, background: { r: 10, g: 10, b: 10 } } }).png().toFile(join(dir, '00_background.png'));
  mkdirSync(join(root, REF, 'character'), { recursive: true });
  writeFileSync(join(root, REF, 'character/character_sizes.json'), JSON.stringify({ characters: { Max: { standingCm: 180, sittingCm: 130 }, Roko: { standingCm: 190, sittingCm: 140 } } }));
  for (const slug of ['max', 'roko']) {
    mkdirSync(join(root, REF, 'character', slug), { recursive: true });
    for (const pose of ['standing', 'sitting']) await sharp({ create: { width: 10, height: 20, channels: 4, background: { r: 0, g: 0, b: 255, alpha: 1 } } }).png().toFile(join(root, REF, `character/${slug}/${slug}-measure-${pose}.png`));
  }
  for (const n of ['Max', 'Roko', 'Chinese Room']) {
    const ref = characterReference(n);
    if (ref) { const sheet = join(root, REF, ref.sheet); mkdirSync(dirname(sheet), { recursive: true }); writeFileSync(sheet, 'x'); }
  }
  if (measured) writeMeasure(dir, 0, record());
  const prompts: string[] = [];
  const codex: Codex = {
    runNonInteractive: async (_d, prompt) => { prompts.push(prompt); writeFileSync(/Store the result as a PNG in (.+)\./.exec(prompt)![1], await sharp({ create: { width: size.width, height: size.height, channels: 3, background: 'red' } }).png().toBuffer()); return { exitCode: 0, output: '' }; },
    runInteractive: async () => { throw new Error('no'); },
  } as Codex;
  return { root, dir, size, prompts, jobs: new EditorJobs(root, withPreparedPrompt(codex)) };
}
type Fixture = Awaited<ReturnType<typeof fixture>>;
const page = (f: Fixture, who = 'max') => String(routeActions(f.jobs, 'GET', `/comics/000_test?panel=1&stage=5&character=${who}`).body);
const panelOf = (f: Fixture) => JSON.parse(readFileSync(join(f.dir, 'panels.json'), 'utf8')).panels[0];

it('prompt: a measured character gets its box, height and the others; no measurement means no size clause', () => {
  const clause = placementClause(record(), 'Max', { width: 100, height: 100 }, '/g.png');
  for (const part of ['x=20, y=40, width=20, height=50', '50 px tall', 'Roko (sitting) x=70, y=60, width=20, height=30', '/g.png', 'placement and size guide only', 'do not copy']) expect(clause).toContain(part);
  expect(placementClause(record(), 'Chinese Room', { width: 100, height: 100 }, '/g.png')).toBe('');
  expect(placementClause(undefined, 'Max', { width: 100, height: 100 }, '/g.png')).toBe('');
});

it('prompt builder includes the placement text only when given', async () => {
  const f = await fixture(true);
  const panel = panelOf(f);
  expect(onepassPrompt(panel, 0, { layerOrder: 0, prompt: '' }, '/s.png', [], '/d.png', s => s, '', 'PLACEMENT-CLAUSE')).toContain('PLACEMENT-CLAUSE');
  expect(onepassPrompt(panel, 0, { layerOrder: 0, prompt: '' }, '/s.png', [], '/d.png', s => s)).not.toContain('Measured size');
});

it('guide image: silhouette tint inside the box, background untouched outside, others outlined', async () => {
  const f = await fixture(true);
  await sharp({ create: { width: 100, height: 100, channels: 3, background: { r: 10, g: 10, b: 10 } } }).png().toFile(join(f.dir, 'plain.png'));
  const png = await composeGuide(f.root, f.dir, join(f.dir, 'plain.png'), record(), 'Max', { width: 100, height: 100 }, sizeLookup(f.root, panelOf(f).characters));
  const { data, info } = await sharp(png).raw().toBuffer({ resolveWithObject: true });
  const at = (x: number, y: number) => Array.from(data.subarray((y * info.width + x) * info.channels, (y * info.width + x) * info.channels + 3));
  expect(info.width).toBe(100);
  expect(at(30, 60)[0]).toBeGreaterThan(100);
  expect(at(5, 5)).toEqual([10, 10, 10]); expect(at(50, 20)).toEqual([10, 10, 10]);
  expect(at(70, 75)[2]).toBeGreaterThan(100);
  expect(at(80, 75)).toEqual([10, 10, 10]);
});

it('Render in an unmeasured panel returns 409 pointing to Measure and starts no job; an unconfigured character renders without it', async () => {
  const f = await fixture(false);
  const r = routeActions(f.jobs, 'POST', '/comics/000_test/character-render', 'panel=1&character=0');
  expect(r.status).toBe(409); expect(String(r.body)).toContain('/measure?panel=1'); expect(f.prompts).toHaveLength(0);
  expect(f.jobs.list().length).toBe(0);
  expect(routeActions(f.jobs, 'POST', '/comics/000_test/character-generate', 'panel=1&character=0&tweak=x').status).toBe(409);
  expect(f.jobs.list().length).toBe(0);
  const html = page(f);
  expect(html).toContain('data-needs-measure');
  expect(html).toContain('value="advanced" disabled>Generate (advanced)</button>');
  expect(html).toContain('value="basic">Generate (basic)</button>');
  expect(routeActions(f.jobs, 'POST', '/comics/000_test/character-render', 'panel=1&character=2').status).toBe(303);
  await expect.poll(() => f.jobs.get('000_test').state, { timeout: 15000 }).not.toBe('running');
  await settle(f.jobs, '000_test');
  expect(f.prompts[0]).not.toContain('Measured size');
});

it('Render in a measured panel attaches the guide image; the page shows it; removing the measurement removes it', async () => {
  const f = await fixture(true);
  expect(routeActions(f.jobs, 'POST', '/comics/000_test/character-render', 'panel=1&character=0').status).toBe(303);
  await expect.poll(() => f.jobs.get('000_test').state, { timeout: 15000 }).not.toBe('running');
  expect(f.jobs.get('000_test').error ?? '').toBe('');
  await settle(f.jobs, '000_test');
  const guide = join(f.dir, guideImageName(0, 'Max'));
  expect(JSON.parse(/ATTACH: (.+)/.exec(f.prompts[0])![1]).map((i: { path: string; role: string }) => i.path)).toContain(guide); expect(f.prompts[0]).toContain('50 px tall'); expect(existsSync(guide)).toBe(true);
  const html = page(f);
  expect(html).toContain('Placed at 50 px tall'); expect(html).toContain('view=measure');
  expect(String(routeActions(f.jobs, 'GET', '/comics/000_test?panel=1&stage=5&character=max&view=measure').body)).toContain('00_character_max_guide.png');
  expect(html).not.toContain('data-needs-measure');
  removeMeasure(f.dir, 0);
  expect(existsSync(guide)).toBe(false);
});

it('the reposition page outlines the measured box', async () => {
  const f = await fixture(true);
  writeFileSync(join(f.dir, '00_character.json'), JSON.stringify({ characters: [{ layerOrder: 0, prompt: 'hi', stage: 'render', image: 'extracted' }, { layerOrder: 0, prompt: '', stage: 'render' }, { layerOrder: 0, prompt: '', stage: 'render' }] }));
  await sharp({ create: { width: f.size.width, height: f.size.height, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } } }).png().toFile(join(f.dir, '00_character_max_extracted.png'));
  const r = await routeCropAction(f.jobs, 'GET', '/comics/000_test/character-reposition?panel=1&character=0');
  expect(String(r!.body)).toContain('data-rp-measured data-box="20,40,20,50"');
});

it('tweaks give the agent the measured size: the one-pass tweak and the extracted-image tweak (rescaled by the transform)', async () => {
  const f = await fixture(true);
  const prompts: string[] = [];
  const codex = { runNonInteractive: async (_d: string, prompt: string) => { prompts.push(prompt); return { exitCode: 1, output: 'stop' }; } } as unknown as Codex;
  const png = () => sharp({ create: { width: f.size.width, height: f.size.height, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } } }).png().toBuffer();
  writeFileSync(join(f.dir, '00_character_max_onepass.png'), await png());
  await expect(tweakCharacterImage(f.root, '000_test', 1, 0, codex, 'bigger smile')).rejects.toThrow(/Tweak failed/);
  expect(prompts[0]).toContain('50 px tall'); expect(prompts[0]).toContain('x=20, y=40, width=20, height=50');
  writeFileSync(join(f.dir, '00_character.json'), JSON.stringify({ characters: [{ layerOrder: 0, prompt: 'hi', stage: 'render', image: 'extracted', transform: { dx: 0, dy: 0, scale: 0.5 } }, { layerOrder: 0, prompt: '', stage: 'render' }, { layerOrder: 0, prompt: '', stage: 'render' }] }));
  writeFileSync(join(f.dir, '00_character_max_extracted.png'), await png());
  await expect(tweakCharacterImage(f.root, '000_test', 1, 0, codex, 'bigger smile')).rejects.toThrow(/Tweak failed/);
  expect(prompts[1]).toContain('50 px tall'); expect(prompts[1]).toContain('100 px tall in this image');
});

it('a wrong-sized tweak is held with both sizes, then can be resized or accepted instead of failing outright', async () => {
  const f = await fixture(true);
  const solid = (w: number, h: number) => sharp({ create: { width: w, height: h, channels: 4, background: { r: 9, g: 9, b: 9, alpha: 1 } } }).png().toBuffer();
  const original = await solid(f.size.width, f.size.height);
  writeFileSync(join(f.dir, '00_character_max_onepass.png'), original);
  const codex = { runNonInteractive: async (_d: string, prompt: string) => { writeFileSync(/Store the result as a PNG in (.+)\./.exec(prompt)![1], await solid(7, 5)); return { exitCode: 0, output: '' }; } } as unknown as Codex;
  const { SizeMismatchError } = await import('../editor/characterOnepass');
  const { resolveTweakMismatch } = await import('../editor/characterTweak');
  const err = await tweakCharacterImage(f.root, '000_test', 1, 0, codex, 'bigger smile').catch(e => e);
  expect(err).toBeInstanceOf(SizeMismatchError);
  expect(err.actual).toEqual({ width: 7, height: 5 }); expect(err.expected).toEqual(f.size);
  expect(readFileSync(join(f.dir, '00_character_max_onepass.png')).equals(original)).toBe(true);
  await resolveTweakMismatch(f.root, '000_test', 1, 0, 'resize');
  const meta = await sharp(readFileSync(join(f.dir, '00_character_max_onepass.png'))).metadata();
  expect([meta.width, meta.height]).toEqual([f.size.width, f.size.height]);
  await tweakCharacterImage(f.root, '000_test', 1, 0, codex, 'again').catch(() => undefined);
  await resolveTweakMismatch(f.root, '000_test', 1, 0, 'accept');
  expect((await sharp(readFileSync(join(f.dir, '00_character_max_onepass.png'))).metadata()).width).toBe(7);
});
