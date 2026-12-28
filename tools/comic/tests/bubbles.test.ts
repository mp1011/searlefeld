import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import sharp from 'sharp';
import { describe, expect, it, vi } from 'vitest';
import type { Codex } from '../codex';
import { loadPanels, panelsTemplate, validatePanels, type Panel, type PanelCharacter } from '../panels';
import { readStatus, writeStatus } from '../status';
import type { StageContext } from '../stages';
import { buildBubblesSvg, clampTail, fitFontSize, defaultBubbles, tailPoints, loadFont, metrics, textWidth, wrapText } from '../stages/bubbles';
import { speechFileName, speechLayerFileName, speechStage } from '../stages/speech';

const who = (character: string, dialogue: string): PanelCharacter => ({ character, action: 'a', mood: 'm', dialogue });
const panel = (characters: PanelCharacter[]): Panel => ({
  ...panelsTemplate('x.md').panels[0], width: 100, height: 100, style: 'inked', background: { mode: 'generate', description: 'room' }, characters,
});
const SIZE = { width: 400, height: 300 };

describe('text layout', () => {
  const font = loadFont();
  const { fontSize } = metrics(SIZE);
  it('omits the trail-off marker and draws successively smaller glyphs across lines', () => {
    const bubble = { speaker: 'Roko', box: { x: 10, y: 10, width: 300, height: 120 }, tail: { x: 30, y: 150 } };
    const draw = vi.spyOn(font, 'getPath');
    try {
      buildBubblesSvg([{ bubble, text: 'Hi $TRAILOFF AA\nAA' }], SIZE, font);
      const glyphs = draw.mock.calls.filter(([text]) => text.trim());
      expect(glyphs.map(([text]) => text.trim())).toEqual(['Hi', 'A', 'A', 'A', 'A']);
      const sizes = glyphs.map(([, , , size]) => size!);
      expect(sizes.every((size, index) => index === 0 || size < sizes[index - 1])).toBe(true);
      expect(sizes.at(-1)).toBeLessThanOrEqual(sizes[0] * 0.1);
      expect(glyphs[3][2]).toBeGreaterThan(glyphs[2][2]!);
      expect(glyphs[3][2]! - glyphs[2][2]!).toBeLessThan(sizes[0] * 1.2);
      expect(glyphs[0][1]).toBe(bubble.box.x + metrics(SIZE).pad);
      expect(glyphs[3][1]).toBe(glyphs[0][1]);
    } finally {
      draw.mockRestore();
    }
  });
  it('wrapped lines rejoin to exactly the input', () => {
    const text = "Ugh, Mondays. It's  truly the WORST day; isn't it?";
    expect(wrapText(font, text, fontSize, 120).join(' ')).toBe(text);
  });
  it('wraps long text onto more lines than short text, and every line fits', () => {
    const short = wrapText(font, 'Hi there', fontSize, 150);
    const long = wrapText(font, 'This is a much longer line of dialogue that needs wrapping', fontSize, 150);
    expect(long.length).toBeGreaterThan(short.length);
    for (const l of long) expect(textWidth(font, l, fontSize)).toBeLessThanOrEqual(150);
  });
});

describe('fitFontSize', () => {
  const font = loadFont();
  const { fontSize, pad } = metrics(SIZE);
  const text = 'This is a fairly long line of dialogue that needs room';
  const fits = (box: { width: number; height: number }, fs: number) =>
    wrapText(font, text, fs, box.width - 2 * pad).length * fs * 1.2 + 2 * pad <= box.height;
  it('grows the text to fill a roomy box, but only up to a cap', () => {
    const fs = fitFontSize(font, 'Hi', { width: 300, height: 120 }, SIZE);
    expect(fs).toBeGreaterThan(fontSize);
    expect(fs).toBeLessThanOrEqual(Math.floor(fontSize * 2.5));
    const box = { width: 300, height: 120 };
    const lines = wrapText(font, 'Hi', fs, box.width - 2 * pad);
    expect(lines.length * fs * 1.2 + 2 * pad).toBeLessThanOrEqual(box.height);
  });
  it('keeps the default size for a box the text just fits', () => {
    const lines = wrapText(font, text, fontSize, 400);
    const box = { width: Math.ceil(Math.max(...lines.map((l) => textWidth(font, l, fontSize)))) + 2 * pad, height: Math.ceil(lines.length * fontSize * 1.2) + 2 * pad };
    expect(fitFontSize(font, text, box, SIZE)).toBeGreaterThanOrEqual(fontSize);
  });
  it('shrinks to fit a small box', () => {
    const box = { width: 110, height: 50 };
    const fs = fitFontSize(font, text, box, SIZE);
    expect(fs).toBeLessThan(fontSize);
    expect(fits(box, fs)).toBe(true);
    expect(fits(box, fs + 1)).toBe(false);
  });
  it('has a floor so tiny boxes do not shrink the text to nothing', () => {
    expect(fitFontSize(font, text, { width: 40, height: 20 }, SIZE)).toBeGreaterThanOrEqual(6);
  });
});

describe('defaultBubbles', () => {
  it('stacks bubbles in reading order with downward tails toward each speaker', () => {
    const p = panel([who('Roko', 'Ugh, Mondays.'), who('Max', 'It is Tuesday!')]);
    const [a, b] = defaultBubbles(p, SIZE, loadFont());
    expect([a.speaker, b.speaker]).toEqual(['Roko', 'Max']);
    expect(b.box.y).toBeGreaterThan(a.box.y + a.box.height);
    for (const x of [a, b]) {
      expect(x.tail.y).toBeGreaterThan(x.box.y + x.box.height);
      expect(x.box.x).toBeGreaterThanOrEqual(0);
      expect(x.box.x + x.box.width).toBeLessThanOrEqual(SIZE.width);
    }
    expect(a.tail.x).toBeLessThan(b.tail.x);
  });
});

describe('panels.json bubbles', () => {
  const text = (bubbles?: unknown) => JSON.stringify({
    ...panelsTemplate('x.md'), panels: [{ ...panelsTemplate('x.md').panels[0], ...(bubbles ? { bubbles } : {}) }],
  });
  it('loads without bubbles', () => { expect(loadPanels(text()).panels[0].bubbles).toBeUndefined(); });
  it('rejects a negative width and a missing tail, naming the path', () => {
    const errors = validatePanels(text([{ speaker: 'A', box: { x: 0, y: 0, width: -5, height: 10 } }]));
    expect(errors).toContain('panels.panels[0].bubbles[0].box.width must be greater than 0 (got -5)');
    expect(errors).toContain('panels.panels[0].bubbles[0].tail must be an object');
  });
});

const solid = (w: number, h: number) => sharp({ create: { width: w, height: h, channels: 3, background: { r: 10, g: 20, b: 30 } } }).png().toBuffer();
const pixels = (buf: Buffer | string) => sharp(buf).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
const alphaAt = (d: { data: Buffer; info: { width: number } }, x: number, y: number) => d.data[(y * d.info.width + x) * 4 + 3];

async function setup(panels: Panel[]) {
  const comicDir = join(mkdtempSync(join(tmpdir(), 'comic-')), 'comic_src', '000_test');
  mkdirSync(comicDir, { recursive: true });
  writeFileSync(join(comicDir, 'panels.json'), JSON.stringify({ ...panelsTemplate('x.md'), panels }));
  for (let i = 0; i < panels.length; i++) writeFileSync(join(comicDir, `0${i}_background_and_character.png`), await solid(SIZE.width, SIZE.height));
  writeStatus(comicDir, { stage: 6, completed: [1, 2, 3, 4, 5] });
  return comicDir;
}
const run = (comicDir: string, codex: Codex) =>
  speechStage({ comicDir, status: readStatus(comicDir), codex, ask: async () => 'y', log: () => {} } as StageContext);
const fakeCodex = (): Codex => ({ runNonInteractive: vi.fn(async () => ({ exitCode: 0, output: '' })), runInteractive: vi.fn(async () => 0) });

describe('speechStage (code-drawn)', () => {
  it('draws opaque default bubbles, saves them in order, and makes no Codex call', async () => {
    const comicDir = await setup([panel([who('Roko', 'Ugh, Mondays.'), who('Max', 'It is Tuesday!')])]);
    const codex = fakeCodex();
    const status = await run(comicDir, codex);
    expect(codex.runNonInteractive).not.toHaveBeenCalled();
    expect(codex.runInteractive).not.toHaveBeenCalled();
    const saved = loadPanels(readFileSync(join(comicDir, 'panels.json'), 'utf8')).panels[0].bubbles!;
    expect(saved.map((b) => b.speaker)).toEqual(['Roko', 'Max']);
    for (const b of saved) expect(b.tail.y).toBeGreaterThan(b.box.y + b.box.height);
    const layer = await pixels(join(comicDir, speechLayerFileName(0)));
    expect(layer.info).toMatchObject(SIZE);
    for (const b of saved) {
      expect(alphaAt(layer, Math.round(b.box.x + b.box.width / 2), Math.round(b.box.y + 6))).toBe(255);
      expect(alphaAt(layer, Math.round(b.box.x + 20), Math.round(b.box.y + b.box.height / 2))).toBe(255);
    }
    expect(alphaAt(layer, SIZE.width - 1, SIZE.height - 1)).toBe(0);
    expect(status.stage).toBe(7);
    await pixels(join(comicDir, speechFileName(0)));
  });

  it('writes a transparent layer and an identical composite when nobody speaks', async () => {
    const comicDir = await setup([panel([who('Roko', '')])]);
    await run(comicDir, fakeCodex());
    const layer = await pixels(join(comicDir, speechLayerFileName(0)));
    expect(layer.data.every((v, i) => i % 4 !== 3 || v === 0)).toBe(true);
    expect((await pixels(join(comicDir, speechFileName(0)))).data).toEqual((await pixels(join(comicDir, '00_background_and_character.png'))).data);
    expect(loadPanels(readFileSync(join(comicDir, 'panels.json'), 'utf8')).panels[0].bubbles).toBeUndefined();
  });
});

describe('buildBubblesSvg', () => {
  it('emits only plain decimal numbers in path data (no exponent notation that truncates rendering)', () => {
    const p = panel([who('Roko', 'Ugh, Mondays. Why does everything always break right now?')]);
    const font = loadFont();
    const svg = buildBubblesSvg(defaultBubbles(p, SIZE, font).map((bubble) => ({ bubble, text: p.characters[0].dialogue })), SIZE, font);
    expect(svg).not.toMatch(/\d[eE][-+]?\d/);
  });
});

describe('tail geometry', () => {
  const box = { x: 100, y: 100, width: 200, height: 100 };
  const { fontSize } = metrics(SIZE);
  const radius = Math.round(fontSize * 1.1), half = Math.round(fontSize * 0.7);
  const base = (tip: { x: number; y: number }) => tailPoints({ speaker: 'a', box, tail: tip }, radius, half, SIZE).slice(0, 2);
  it.each([
    ['above', { x: 200, y: 10 }, (p: number[]) => p[1] === 101],
    ['below', { x: 200, y: 290 }, (p: number[]) => p[1] === 199],
    ['left', { x: 5, y: 150 }, (p: number[]) => p[0] === 101],
    ['right', { x: 395, y: 150 }, (p: number[]) => p[0] === 299],
  ])('puts the base on the %s edge for a tip in that direction', (_n, tip, onEdge) => {
    for (const p of base(tip)) expect(onEdge(p)).toBe(true);
  });
  it('pushes a tip inside the body just outside the nearest edge, and keeps tips in the panel', () => {
    const t = clampTail(box, { x: 290, y: 150 }, SIZE);
    expect(t.x).toBeGreaterThan(box.x + box.width);
    expect(clampTail(box, { x: -50, y: 9999 }, SIZE)).toEqual({ x: 0, y: SIZE.height - 1 });
  });
});
