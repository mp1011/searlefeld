import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { Codex } from '../codex';
import { panelsTemplate, type Panel } from '../panels';
import type { StageContext } from '../stages';
import { offerPanelSketch, sketchFileName, sketchPrompt, sketchTweakPrompt } from '../stages/sketch';

const panel = (): Panel => ({
  ...panelsTemplate('x.md').panels[0], width: 50, height: 25,
  background: { mode: 'generate', description: 'a messy loft' },
  characters: [{ character: 'Roko', action: 'sits on the sofa', mood: 'calm', dialogue: 'Hello there' }],
});

describe('sketchPrompt', () => {
  it('describes the whole panel: size, background, characters and speech', () => {
    const p = sketchPrompt(panel(), '/s.png', (s) => `/sheets/${s}`);
    expect(p).toContain('400x200');
    expect(p).toContain('a messy loft');
    expect(p).toContain('Roko');
    expect(p).toContain('sits on the sofa');
    expect(p).toContain('Hello there');
    expect(p).toContain('/s.png');
    expect(p).toContain('100% faithful');
  });

  it('tweak prompt targets the sketch', () => {
    expect(sketchTweakPrompt('/s.png')).toContain('/s.png');
  });
});

describe('offerPanelSketch', () => {
  const setup = (answers: string[], writes = true) => {
    const comicDir = join(mkdtempSync(join(tmpdir(), 'comic-')), 'comic_src', '000_test');
    mkdirSync(comicDir, { recursive: true });
    writeFileSync(join(comicDir, 'panels.json'), JSON.stringify({ ...panelsTemplate('x.md'), panels: [panel()] }));
    const prompts: string[] = [];
    const interactive: string[] = [];
    const codex: Codex = {
      runNonInteractive: async (_d, prompt) => {
        prompts.push(prompt);
        if (writes) writeFileSync(join(comicDir, sketchFileName(0)), 'png');
        return { exitCode: 0, output: '' };
      },
      runInteractive: async (_d, prompt) => { interactive.push(prompt); return 0; },
    };
    const ctx: StageContext = {
      comicDir, status: { stage: 4, completed: [] }, codex, ask: async () => answers.shift() ?? 'n', log: () => {},
    };
    return { ctx, comicDir, prompts, interactive };
  };

  it('does nothing when the user says no', async () => {
    const { ctx, prompts } = setup(['n']);
    await offerPanelSketch(ctx, 0);
    expect(prompts).toHaveLength(0);
  });

  it('generates and keeps the sketch when accepted', async () => {
    const { ctx, comicDir, prompts } = setup(['y', '1']);
    await offerPanelSketch(ctx, 0);
    expect(prompts).toHaveLength(1);
    expect(existsSync(join(comicDir, sketchFileName(0)))).toBe(true);
  });

  it('deletes the sketch when rejected', async () => {
    const { ctx, comicDir } = setup(['y', '2']);
    await offerPanelSketch(ctx, 0);
    expect(existsSync(join(comicDir, sketchFileName(0)))).toBe(false);
  });

  it('regenerates after panels.json edits, and tweaks interactively', async () => {
    const { ctx, prompts, interactive } = setup(['y', '3', '4', '', '1']);
    await offerPanelSketch(ctx, 0);
    expect(interactive).toHaveLength(1);
    expect(prompts).toHaveLength(2);
  });

  it('does not ask again when a sketch already exists', async () => {
    const { ctx, comicDir, prompts } = setup(['y']);
    writeFileSync(join(comicDir, sketchFileName(0)), 'png');
    await offerPanelSketch(ctx, 0);
    expect(prompts).toHaveLength(0);
    expect(readFileSync(join(comicDir, sketchFileName(0)), 'utf8')).toBe('png');
  });
});
