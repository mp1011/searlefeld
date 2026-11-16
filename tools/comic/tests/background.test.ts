import { existsSync, mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import sharp from 'sharp';
import { describe, expect, it, vi } from 'vitest';
import type { Codex } from '../codex';
import { panelsTemplate, type Panel } from '../panels';
import { readStatus, writeStatus } from '../status';
import type { StageContext } from '../stages';
import { backgroundFileName, panelPixelSize } from '../stages/background';
import { backgroundStage } from '../stages/backgroundStage';

const panel = (width = 50, height = 50): Panel => ({
  ...panelsTemplate('x.md').panels[0], width, height, style: 'inked',
  background: { mode: 'generate', reference: '', description: 'a room' },
});

describe('background helpers', () => {
  it('derives pixel size from the percentages and names files with two digits', () => {
    expect(panelPixelSize(panel(50, 25))).toEqual({ width: 1200, height: 600 });
    expect(backgroundFileName(3)).toBe('03_background.png');
  });
});

/** A Codex that fails the test if the stage touches the agent at all. */
const forbiddenCodex = (): Codex => ({
  runNonInteractive: vi.fn(async () => { throw new Error('the Background stage must not call the agent'); }),
  runInteractive: vi.fn(async () => { throw new Error('the Background stage must not call the agent'); }),
});

async function setup(withRecord: boolean) {
  const root = mkdtempSync(join(tmpdir(), 'comic-'));
  const comicDir = join(root, 'comic_src', '000_test');
  mkdirSync(comicDir, { recursive: true });
  const loc = join(root, 'agent_docs/comic_notes/reference_images/location/apartment');
  mkdirSync(loc, { recursive: true });
  await sharp({ create: { width: 400, height: 200, channels: 3, background: '#336699' } }).png().toFile(join(loc, 'door.png'));
  writeFileSync(join(comicDir, 'panels.json'), JSON.stringify({ ...panelsTemplate('x.md'), panels: [panel()] }));
  if (withRecord) writeFileSync(join(comicDir, '00_background.json'), JSON.stringify({ source: 'apartment/door.png', region: { x: 0, y: 0, width: 200, height: 200 }, blur: {} }));
  writeStatus(comicDir, { stage: 4, completed: [1, 2, 3] });
  return { comicDir };
}

function run(comicDir: string, answers: string[], codex: Codex) {
  const ctx: StageContext = { comicDir, status: readStatus(comicDir), codex, ask: async () => answers.shift() ?? 'q', log: () => {} };
  return backgroundStage(ctx);
}

describe('backgroundStage', () => {
  it('renders the PNG from the saved background.json and never calls the agent', async () => {
    const { comicDir } = await setup(true);
    const codex = forbiddenCodex();
    const next = await run(comicDir, ['y'], codex);
    const meta = await sharp(join(comicDir, '00_background.png')).metadata();
    expect([meta.width, meta.height]).toEqual([1200, 1200]);
    expect(codex.runNonInteractive).not.toHaveBeenCalled();
    expect(codex.runInteractive).not.toHaveBeenCalled();
    expect(next.stage).toBe(5);
    expect(next.completed).toContain(4);
  });

  it('stops without an image when a panel has no saved crop, and does not call the agent', async () => {
    const { comicDir } = await setup(false);
    const codex = forbiddenCodex();
    const next = await run(comicDir, ['q'], codex);
    expect(existsSync(join(comicDir, '00_background.png'))).toBe(false);
    expect(codex.runNonInteractive).not.toHaveBeenCalled();
    expect(next.stage).toBe(4);
  });
});
