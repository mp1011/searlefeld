import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import sharp from 'sharp';
import { describe, expect, it, vi } from 'vitest';
import { applyForegroundMask, keyToAlpha, overlay } from '../stages/layers';
import type { Codex } from '../codex';
import { loadPanels, panelsTemplate, validatePanels, type Panel, type PanelCharacter } from '../panels';
import { readStatus, writeStatus } from '../status';
import type { StageContext } from '../stages';
import { characterFileName, characterLayerFileName, characterPrompt, characterStage, foregroundMaskFileName, foregroundMaskPrompt } from '../stages/character';

const who = (character: string, action: string, mood: string): PanelCharacter => ({ character, action, mood, dialogue: 'SECRET LINE' });
const panel = (characters: PanelCharacter[]): Panel => ({
  ...panelsTemplate('x.md').panels[0], style: 'inked', width: 50, height: 50, background: { mode: 'generate', description: 'room' }, characters,
});
const sheet = (s: string) => `/refs/${s}`;

describe('characterPrompt', () => {
  it('names background, characters, actions, moods, sheets, no-speech rule and destination, without dialogue', () => {
    const p = characterPrompt(panel([who('Roko', 'slouches', 'bored'), who('Max', 'waves', 'cheery')]), '/d/00_background.png', '/d/00_background_and_character.png', sheet);
    for (const s of ['/d/00_background.png', 'slouches', 'bored', 'waves', 'cheery', '/refs/character/roko/roko-turnaround-v1.png', '/refs/character/max/max-turnaround-v1.png', 'Do not include any speech', '#FF00FF', 'flat', '/d/00_background_and_character.png']) {
      expect(p).toContain(s);
    }
    expect(p).not.toContain('SECRET LINE');
  });

  it('describes an unknown character from text only', () => {
    const p = characterPrompt(panel([who('Zed', 'sits', 'calm')]), '/b.png', '/d.png', sheet);
    expect(p).toContain('Zed');
    expect(p).toContain('sits');
    expect(p).not.toContain('/refs/');
  });
});

const solid = (w: number, h: number, c: { r: number; g: number; b: number }) =>
  sharp({ create: { width: w, height: h, channels: 3, background: c } }).png().toBuffer();
const pixels = async (buf: Buffer | string) => (await sharp(buf).ensureAlpha().raw().toBuffer({ resolveWithObject: true }));
const px = (d: { data: Buffer; info: { width: number } }, x: number, y: number) => [...d.data.subarray((y * d.info.width + x) * 4, (y * d.info.width + x) * 4 + 4)];

async function keyedCharacter() {
  // 10x10 magenta with a red 4x4 square at (3,3)
  const square = await solid(4, 4, { r: 255, g: 0, b: 0 });
  return sharp(await solid(10, 10, { r: 255, g: 0, b: 255 })).composite([{ input: square, left: 3, top: 3 }]).png().toBuffer();
}

describe('layers', () => {
  it('keys magenta to transparent and keeps the square opaque', async () => {
    const d = await pixels(await keyAndCompositeInput(await keyedCharacter()));
    expect(px(d, 0, 0)[3]).toBe(0);
    expect(px(d, 4, 4)).toEqual([255, 0, 0, 255]);
  });

  it('gives an anti-aliased edge partial alpha without a pink tint', async () => {
    const edge = await solid(1, 1, { r: 255, g: 0, b: 128 });
    const [r, g, b, a] = px(await pixels(await keyToAlpha(edge)), 0, 0);
    expect(a).toBeGreaterThan(0);
    expect(a).toBeLessThan(255);
    expect(r).toBe(255);
    expect(g).toBe(0);
    expect(b).toBeLessThan(40);
  });

  it('overlays with the expected blend and leaves transparent areas equal to the background', async () => {
    const bg = await solid(2, 1, { r: 0, g: 100, b: 200 });
    const layer = await sharp(Buffer.from([255, 0, 0, 128, 0, 0, 0, 0]), { raw: { width: 2, height: 1, channels: 4 } }).png().toBuffer();
    const d = await pixels(await overlay(bg, layer));
    const [r, g, b] = px(d, 0, 0);
    expect(r).toBeGreaterThanOrEqual(127);
    expect(r).toBeLessThanOrEqual(129);
    expect(g).toBeGreaterThanOrEqual(49);
    expect(g).toBeLessThanOrEqual(51);
    expect(b).toBeGreaterThanOrEqual(99);
    expect(b).toBeLessThanOrEqual(101);
    expect(px(d, 1, 0)).toEqual([0, 100, 200, 255]);
  });
});

const keyAndCompositeInput = (b: Buffer) => keyToAlpha(b);

function setup(panels: Panel[]) {
  const root = mkdtempSync(join(tmpdir(), 'comic-'));
  const comicDir = join(root, 'comic_src', '000_test');
  mkdirSync(comicDir, { recursive: true });
  writeFileSync(join(comicDir, 'panels.json'), JSON.stringify({ ...panelsTemplate('x.md'), panels }));
  return comicDir;
}

async function setupPngs(panels: Panel[]) {
  const comicDir = setup(panels);
  for (let i = 0; i < panels.length; i++) writeFileSync(join(comicDir, `0${i}_background.png`), await solid(10, 10, { r: 10, g: 20, b: 30 }));
  writeStatus(comicDir, { stage: 5, completed: [1, 2, 3, 4] });
  return comicDir;
}

function run(comicDir: string, answers: string[], codex: Codex) {
  const ctx: StageContext = { comicDir, status: readStatus(comicDir), codex, ask: async () => answers.shift() ?? 'q', log: () => {} };
  return characterStage(ctx);
}

describe('characterStage', () => {
  it('writes a transparent layer and a background copy without calling Codex for a panel with no characters', async () => {
    const comicDir = await setupPngs([panel([])]);
    const codex: Codex = { runNonInteractive: vi.fn(async () => ({ exitCode: 0, output: '' })), runInteractive: vi.fn(async () => 0) };
    const status = await run(comicDir, ['y'], codex);
    expect(codex.runNonInteractive).not.toHaveBeenCalled();
    const layer = await pixels(join(comicDir, characterLayerFileName(0)));
    expect(layer.data.every((v, i) => i % 4 !== 3 || v === 0)).toBe(true);
    expect((await pixels(join(comicDir, characterFileName(0)))).data).toEqual((await pixels(join(comicDir, '00_background.png'))).data);
    expect(status.stage).toBe(6);
  });

  it('keys the Codex output into a layer, composites it over the untouched background and advances', async () => {
    const comicDir = await setupPngs([panel([who('Roko', 'a', 'b')]), panel([who('Max', 'c', 'd')])]);
    const keyed = await keyedCharacter();
    const codex: Codex = {
      runNonInteractive: vi.fn(async (_d: string, prompt: string) => {
        writeFileSync(/in (.+_character\.png)\./.exec(prompt)![1], keyed);
        return { exitCode: 0, output: '' };
      }),
      runInteractive: vi.fn(async () => 0),
    };
    const status = await run(comicDir, ['y', 'y'], codex);
    expect(codex.runNonInteractive).toHaveBeenCalledTimes(2);
    const layer = await pixels(join(comicDir, characterLayerFileName(1)));
    expect(px(layer, 0, 0)[3]).toBe(0);
    expect(px(layer, 4, 4)).toEqual([255, 0, 0, 255]);
    const composite = await pixels(join(comicDir, characterFileName(1)));
    expect(px(composite, 0, 0)).toEqual([10, 20, 30, 255]);
    expect(px(composite, 4, 4)).toEqual([255, 0, 0, 255]);
    expect(status.stage).toBe(6);
    expect(readStatus(comicDir).accepted?.['5']).toEqual([0, 1]);
  });
});

describe('foreground mask', () => {
  const withForeground = (fg: string | undefined): Panel => ({ ...panel([who('Roko', 'a', 'b')]), background: { mode: 'generate', description: 'room', foreground: fg } });
  // left half of the 10x10 image is white (covered), right half black
  const halfMask = () => sharp(Buffer.from(Array.from({ length: 100 }, (_, i) => (i % 10 < 5 ? 255 : 0))), { raw: { width: 10, height: 10, channels: 1 } }).png().toBuffer();

  it('lets the background win inside the mask and the character win outside it', async () => {
    const bg = await solid(10, 10, { r: 0, g: 0, b: 255 });
    const comp = await overlay(bg, await keyToAlpha(await keyedCharacter())); // red square at x 3..6
    const d = await pixels(await applyForegroundMask(comp, bg, await halfMask()));
    expect(px(d, 4, 4)).toEqual([0, 0, 255, 255]);
    expect(px(d, 5, 4)).toEqual([255, 0, 0, 255]);
    expect(px(d, 6, 4)).toEqual([255, 0, 0, 255]);
  });

  it('is a no-op for an all-black mask', async () => {
    const bg = await solid(10, 10, { r: 0, g: 0, b: 255 });
    const comp = await overlay(bg, await keyToAlpha(await keyedCharacter()));
    const black = await solid(10, 10, { r: 0, g: 0, b: 0 });
    expect((await pixels(await applyForegroundMask(comp, bg, black))).data).toEqual((await pixels(comp)).data);
  });

  it('loads panels with and without foreground and rejects a malformed value', () => {
    const base = panelsTemplate('x.md');
    const text = (fg: unknown) => JSON.stringify({ ...base, panels: [{ ...base.panels[0], background: { description: '', foreground: fg } }] });
    expect(loadPanels(text('sofa back')).panels[0].background.foreground).toBe('sofa back');
    expect(loadPanels(text(undefined)).panels[0].background.foreground).toBeUndefined();
    expect(validatePanels(text(5)).join()).toContain('background.foreground must be a string');
  });

  it('prompts for a black/white mask of the named objects', () => {
    const p = foregroundMaskPrompt(withForeground('sofa back'), '/d/00_background.png', '/d/00_foreground_mask.png');
    for (const s of ['sofa back', 'white', 'black', '/d/00_background.png', '/d/00_foreground_mask.png']) expect(p).toContain(s);
  });

  it('stage generates the mask and the composite reflects it; no foreground means no mask step', async () => {
    const comicDir = await setupPngs([withForeground('sofa back'), withForeground(undefined)]);
    const keyed = await keyedCharacter();
    const mask = await halfMask();
    const codex: Codex = {
      runNonInteractive: vi.fn(async (_d: string, prompt: string) => {
        const m = /in (.+_foreground_mask\.png)\./.exec(prompt);
        if (m) writeFileSync(m[1], mask);
        else writeFileSync(/in (.+_character\.png)\./.exec(prompt)![1], keyed);
        return { exitCode: 0, output: '' };
      }),
      runInteractive: vi.fn(async () => 0),
    };
    await run(comicDir, ['y', 'y'], codex);
    expect(codex.runNonInteractive).toHaveBeenCalledTimes(3);
    expect(existsSync(join(comicDir, foregroundMaskFileName(1)))).toBe(false);
    const masked = await pixels(join(comicDir, characterFileName(0)));
    expect(px(masked, 4, 4)).toEqual([10, 20, 30, 255]);
    expect(px(masked, 5, 4)).toEqual([255, 0, 0, 255]);
    const plain = await pixels(join(comicDir, characterFileName(1)));
    expect(px(plain, 4, 4)).toEqual([255, 0, 0, 255]);
  });
});
