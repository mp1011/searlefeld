import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import sharp from 'sharp';
import { describe, expect, it, vi } from 'vitest';
import type { Codex } from '../codex';
import { panelsTemplate, type Panel, type PanelCharacter } from '../panels';
import { readStatus, writeStatus } from '../status';
import type { StageContext } from '../stages';
import { speechFileName, speechLayerFileName, speechPrompt, speechStage } from '../stages/speech';

const who = (character: string, dialogue: string): PanelCharacter => ({ character, action: 'a', mood: 'm', dialogue });
const panel = (characters: PanelCharacter[]): Panel => ({
  ...panelsTemplate('x.md').panels[0], width: 50, height: 50, background: { mode: 'generate', description: 'room' }, characters,
});

describe('speechPrompt', () => {
  it('includes both lines verbatim in order, the guide, destination and key colour', () => {
    const p = speechPrompt(panel([who('Roko', 'Ugh, Mondays.'), who('Max', 'It is Tuesday!')]), '/d/00_c.png', '/d/00_speech.png');
    expect(p).toContain('Roko: "Ugh, Mondays."');
    expect(p.indexOf('Max: "It is Tuesday!"')).toBeGreaterThan(p.indexOf('Roko: "Ugh, Mondays."'));
    expect(p).toContain('/d/00_c.png');
    expect(p).toContain('/d/00_speech.png');
    expect(p).toContain('#FF00FF');
    expect(p).toContain('flat');
  });
});

const solid = (w: number, h: number, c: { r: number; g: number; b: number }) =>
  sharp({ create: { width: w, height: h, channels: 3, background: c } }).png().toBuffer();
const pixels = (buf: Buffer | string) => sharp(buf).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
const px = (d: { data: Buffer; info: { width: number } }, x: number, y: number) =>
  [...d.data.subarray((y * d.info.width + x) * 4, (y * d.info.width + x) * 4 + 4)];

async function setup(panels: Panel[]) {
  const root = mkdtempSync(join(tmpdir(), 'comic-'));
  const comicDir = join(root, 'comic_src', '000_test');
  mkdirSync(comicDir, { recursive: true });
  writeFileSync(join(comicDir, 'panels.json'), JSON.stringify({ ...panelsTemplate('x.md'), panels }));
  for (let i = 0; i < panels.length; i++) {
    writeFileSync(join(comicDir, `0${i}_background_and_character.png`), await solid(10, 10, { r: 10, g: 20, b: 30 }));
  }
  writeStatus(comicDir, { stage: 6, completed: [1, 2, 3, 4, 5] });
  return comicDir;
}

function run(comicDir: string, answers: string[], codex: Codex, log: string[] = []) {
  const ctx: StageContext = { comicDir, status: readStatus(comicDir), codex, ask: async () => answers.shift() ?? 'q', log: (m) => log.push(m) };
  return speechStage(ctx);
}

describe('speechStage', () => {
  it('writes a transparent layer and an identical composite without Codex when nobody speaks, and advances', async () => {
    const comicDir = await setup([panel([who('Roko', '')])]);
    const codex: Codex = { runNonInteractive: vi.fn(async () => ({ exitCode: 0, output: '' })), runInteractive: vi.fn(async () => 0) };
    const status = await run(comicDir, ['y'], codex);
    expect(codex.runNonInteractive).not.toHaveBeenCalled();
    const layer = await pixels(join(comicDir, speechLayerFileName(0)));
    expect(layer.data.every((v, i) => i % 4 !== 3 || v === 0)).toBe(true);
    expect((await pixels(join(comicDir, speechFileName(0)))).data)
      .toEqual((await pixels(join(comicDir, '00_background_and_character.png'))).data);
    expect(status.stage).toBe(7);
  });

  it('keys the bubble layer, composites it over the character image, shows dialogue and advances', async () => {
    const comicDir = await setup([panel([who('Roko', 'Hello there')]), panel([who('Max', 'Bye now')])]);
    const bubble = await sharp(await solid(10, 10, { r: 255, g: 0, b: 255 }))
      .composite([{ input: await solid(4, 4, { r: 255, g: 255, b: 255 }), left: 3, top: 3 }]).png().toBuffer();
    const codex: Codex = {
      runNonInteractive: vi.fn(async (_d: string, prompt: string) => {
        writeFileSync(/in (.+_speech\.png)\./.exec(prompt)![1], bubble);
        return { exitCode: 0, output: '' };
      }),
      runInteractive: vi.fn(async () => 0),
    };
    const log: string[] = [];
    const status = await run(comicDir, ['y', 'y'], codex, log);
    expect(codex.runNonInteractive).toHaveBeenCalledTimes(2);
    const layer = await pixels(join(comicDir, speechLayerFileName(1)));
    expect(px(layer, 0, 0)[3]).toBe(0);
    expect(px(layer, 4, 4)).toEqual([255, 255, 255, 255]);
    const comp = await pixels(join(comicDir, speechFileName(1)));
    expect(px(comp, 0, 0)).toEqual([10, 20, 30, 255]);
    expect(px(comp, 4, 4)).toEqual([255, 255, 255, 255]);
    expect(log.join('\n')).toContain('Roko: "Hello there"');
    expect(log.join('\n')).toContain('Max: "Bye now"');
    expect(status.stage).toBe(7);
    expect(readStatus(comicDir).accepted?.['6']).toEqual([0, 1]);
  });
});
