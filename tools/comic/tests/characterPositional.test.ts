import { afterEach, expect, it } from 'vitest';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { characterReference } from '../stages/character_references';
import sharp from 'sharp';
import { panelsTemplate } from '../panels';
import { EditorJobs } from '../editor/jobs';
import { routeActions } from '../editor/actions';
import { settle } from './editorAccept';
import { extractTransparentLayer, placeholderLayerName, positionalImageName, positionalPrompt } from '../editor/characterPositional';
import { readCharacterRecord } from '../editor/characterStore';
import type { Codex } from '../codex';

const roots: string[] = [];
afterEach(() => roots.splice(0).forEach(r => rmSync(r, { recursive: true, force: true })));

const solid = (w: number, h: number, blob?: { x: number; y: number; w: number; h: number }) => {
  const data = Buffer.alloc(w * h * 3, 200);
  if (blob) for (let y = blob.y; y < blob.y + blob.h; y++) for (let x = blob.x; x < blob.x + blob.w; x++) { const i = (y * w + x) * 3; data[i] = 255; data[i + 1] = 0; data[i + 2] = 255; }
  return sharp(data, { raw: { width: w, height: h, channels: 3 } }).png().toBuffer();
};

const cutout = (w: number, h: number, blob: { x: number; y: number; w: number; h: number }) => {
  const data = Buffer.alloc(w * h * 4, 0);
  for (let y = blob.y; y < blob.y + blob.h; y++) for (let x = blob.x; x < blob.x + blob.w; x++) data.set([10, 200, 30, 255], (y * w + x) * 4);
  return sharp(data, { raw: { width: w, height: h, channels: 4 } }).png().toBuffer();
};

it('positional prompt adds the optional extra direction only when given', () => {
  const panel = panelsTemplate('s.md').panels[0];
  panel.characters = [{ character: 'Ailan', action: 'a', mood: 'm', dialogue: '' }];
  const entry = { layerOrder: 0, drawRegion: { x: 1, y: 2, w: 3, h: 4 }, prompt: '' };
  const make = (extra?: string) => positionalPrompt(panel, 0, entry, 'bg.png', [], 'out.png', s => s, extra);
  expect(make('looking left')).toContain('"looking left"');
  expect(make()).not.toContain('Additional direction');
});

it('recovers character pixels the agent erased: gaps filled, edges kept, pixels taken from the original render', async () => {
  const w = 40, h = 40, orig = Buffer.alloc(w * h * 3, 200);
  for (let y = 10; y < 30; y++) for (let x = 10; x < 30; x++) orig.set([10, 200, 30], (y * w + x) * 3);
  const original = await sharp(orig, { raw: { width: w, height: h, channels: 3 } }).png().toBuffer();
  const cut = Buffer.alloc(w * h * 4, 0); // agent kept the character but erased a hole and its right-hand edge
  for (let y = 10; y < 30; y++) for (let x = 10; x < 26; x++) if (!(x >= 16 && x < 20 && y >= 16 && y < 20)) cut.set([10, 200, 30, 255], (y * w + x) * 4);
  const { layer, box } = await extractTransparentLayer(await sharp(cut, { raw: { width: w, height: h, channels: 4 } }).png().toBuffer(), original);
  const { data } = await sharp(layer).raw().toBuffer({ resolveWithObject: true });
  const px = (x: number, y: number) => [...data.subarray((y * w + x) * 4, (y * w + x) * 4 + 4)];
  expect(px(17, 17)).toEqual([10, 200, 30, 255]); // erased hole restored
  expect(px(28, 20)).toEqual([10, 200, 30, 255]); // erased edge within the margin restored
  expect(px(0, 0)[3]).toBe(0); expect(px(39, 39)[3]).toBe(0);
  expect(box.x).toBeLessThanOrEqual(10); expect(box.x + box.w).toBeGreaterThanOrEqual(30);
});

it('errors when the cutout is fully transparent', async () => {
  const empty = await sharp(Buffer.alloc(10 * 10 * 4, 0), { raw: { width: 10, height: 10, channels: 4 } }).png().toBuffer();
  await expect(extractTransparentLayer(empty, empty)).rejects.toThrow(/transparent/);
});

it('prompt carries the region and layer order, draws in normal colour, and forbids shadows/background changes', () => {
  const panel = panelsTemplate('s.md').panels[0];
  panel.characters = [{ character: 'Ailan', action: 'a', mood: 'm', dialogue: '' }];
  const text = positionalPrompt(panel, 0, { layerOrder: 3, drawRegion: { x: 11, y: 22, w: 33, h: 44 }, prompt: 'wave' }, 'bg.png', [{ name: 'Couch', order: 4, path: 'couch.png' }], 'out.png', s => s);
  expect(text).not.toMatch(/magenta/i); expect(text).toMatch(/do not draw shadows/i);
  for (const part of ['x=11', 'y=22', 'width=33', 'height=44', 'layer order 3', 'couch.png', '"wave"']) expect(text).toContain(part);
});

function fixture(agent: (dest: string, prompt: string) => Promise<void>) {
  const root = mkdtempSync(join(tmpdir(), 'char-pos-')); roots.push(root);
  const dir = join(root, 'comic_src/000_test'); mkdirSync(dir, { recursive: true });
  const panels = panelsTemplate('scene.md');
  panels.panels = [{ ...panels.panels[0], width: 10, height: 10, row: 0, column: 0, characters: [{ character: 'Ailan', action: 'a', mood: 'm', dialogue: '' }] }];
  writeFileSync(join(dir, 'panels.json'), JSON.stringify(panels));
  writeFileSync(join(dir, 'status.json'), JSON.stringify({ stage: 5, completed: [3, 4], accepted: { '3': [0], '4': [0] } }));
  writeFileSync(join(dir, '00_character.json'), JSON.stringify({ characters: [{ layerOrder: 0, drawRegion: { x: 1, y: 1, w: 10, h: 10 }, prompt: 'hi', stage: 'positional' }] }));
  const sheet = join(root, 'agent_docs/comic_notes/reference_images', characterReference('Ailan')!.sheet);
  mkdirSync(dirname(sheet), { recursive: true }); writeFileSync(sheet, 'x');
  const prompts: string[] = [];
  const codex: Codex = {
    runNonInteractive: async (_d, prompt) => { prompts.push(prompt); await agent(/Store the result as a PNG in (.+)\./.exec(prompt)![1], prompt); return { exitCode: 0, output: '' }; },
    runInteractive: async () => { throw new Error('no'); },
  } as Codex;
  return { root, dir, jobs: new EditorJobs(root, codex), prompts };
}
const bgSize = async (dir: string) => { const m = await sharp(join(dir, '00_background.png')).metadata(); return [m.width!, m.height!]; };

it('renders, extracts, publishes and can re-render; a bad size changes nothing', async () => {
  let size = 0;
  const f = fixture(async (dest, prompt) => { const [w, h] = size ? [size, size] : await bgSize(f.dir); writeFileSync(dest, /Remove the background/.test(prompt) ? await cutout(w, h, { x: 30, y: 40, w: 10, h: 20 }) : await solid(w, h)); });
  const { panelPixelSize } = await import('../stages/background');
  const px = panelPixelSize(JSON.parse(readFileSync(join(f.dir, 'panels.json'), 'utf8')).panels[0]);
  writeFileSync(join(f.dir, '00_background.png'), await solid(px.width, px.height));
  const redirect = routeActions(f.jobs, 'POST', '/comics/000_test/character-render', 'panel=1&character=0');
  expect(redirect.status).toBe(303);
  await expect.poll(() => f.jobs.get('000_test').state, { timeout: 15000 }).not.toBe('running');
  expect(f.jobs.get('000_test').error ?? '').toBe('');
  await settle(f.jobs, '000_test');
  expect(f.prompts[0]).toContain('x=1'); expect(f.prompts).toHaveLength(2); expect(f.prompts[1]).toMatch(/Remove the background/);
  const rect = readCharacterRecord(f.dir, 0, 1).characters[0].placeholderRect;
  expect(rect.x).toBeLessThanOrEqual(30); expect(rect.y).toBeLessThanOrEqual(40);
  expect(rect.x + rect.w).toBeGreaterThanOrEqual(40); expect(rect.y + rect.h).toBeGreaterThanOrEqual(60);
  expect(existsSync(join(f.dir, positionalImageName(0, 0)))).toBe(true);
  expect(existsSync(join(f.dir, placeholderLayerName(0, 0)))).toBe(true);
  const page = String(routeActions(f.jobs, 'GET', '/comics/000_test?panel=1&stage=5&character=ailan').body);
  expect(page).toContain('Regenerate'); expect(page).toContain('name="tweak"'); expect(page).toContain('Confirm Positional');
  expect(page).not.toContain('Placeholder layer'); expect(page).not.toContain('Return to'); expect(page.match(/<figure>/g)).toHaveLength(1);

  // Regenerating from the Full Render phase returns the character to Positional and drops its full render.
  const rec = readCharacterRecord(f.dir, 0, 1);
  writeFileSync(join(f.dir, '00_character.json'), JSON.stringify({ characters: [{ ...rec.characters[0], stage: 'full' }] }));
  writeFileSync(join(f.dir, '00_character_0_full.png'), 'stale');
  f.jobs.positional('000_test', 1, 0, 'face left');
  await expect.poll(() => f.jobs.get('000_test').state, { timeout: 15000 }).not.toBe('running');
  expect(f.jobs.get('000_test').error ?? '').toBe('');
  expect(readCharacterRecord(f.dir, 0, 1).characters[0].stage).toBe('positional');
  expect(existsSync(join(f.dir, '00_character_0_full.png'))).toBe(false);
  expect(f.prompts.some(p => p.includes('"face left"'))).toBe(true);

  const before = [positionalImageName(0, 0), placeholderLayerName(0, 0), '00_character.json'].map(n => readFileSync(join(f.dir, n)));
  size = 7;
  f.jobs.positional('000_test', 1, 0);
  await expect.poll(() => f.jobs.get('000_test').state, { timeout: 15000 }).toBe('failed');
  expect(f.jobs.get('000_test').error).toMatch(/dimensions/);
  const after = [positionalImageName(0, 0), placeholderLayerName(0, 0), '00_character.json'].map(n => readFileSync(join(f.dir, n)));
  after.forEach((b, i) => expect(b.equals(before[i])).toBe(true));
});
