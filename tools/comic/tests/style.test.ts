import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { Codex } from '../codex';
import { panelsTemplate, validatePanels, type Panel } from '../panels';
import { readStatus, writeStatus } from '../status';
import type { StageContext } from '../stages';
import { backgroundPrompt, tweakPrompt } from '../stages/background';
import { characterPrompt } from '../stages/character';
import { enforceStyle, ensureStyle, stylePrompt, verifyPrompt } from '../stages/style';

const panel = (style?: 'sketch' | 'inked'): Panel => ({
  ...panelsTemplate('x.md').panels[0], style, width: 50, height: 50,
  background: { mode: 'generate', description: 'room' },
  characters: [{ character: 'Roko', action: 'sits', mood: 'calm', dialogue: '' }],
});

describe('style prompts', () => {
  it('adds the sketch instruction to background and character prompts, but not for inked', () => {
    expect(backgroundPrompt(panel('sketch'), '/d.png')).toContain('sketch');
    expect(characterPrompt(panel('sketch'), '/b.png', '/d.png', (s) => s)).toContain('100% faithful');
    expect(stylePrompt(panel('inked'))).toBeUndefined();
    expect(backgroundPrompt(panel('inked'), '/d.png')).not.toContain('sketch');
  });

  it('validates the style field', () => {
    const bad = JSON.stringify({ source: 's', title: 't', panels: [{ ...panel(), style: 'cartoon' }] });
    expect(validatePanels(bad).join()).toContain('style must be');
  });
});

describe('ensureStyle', () => {
  const setup = (style?: 'sketch' | 'inked') => {
    const comicDir = join(mkdtempSync(join(tmpdir(), 'comic-')), 'comic_src', '000_test');
    mkdirSync(comicDir, { recursive: true });
    writeFileSync(join(comicDir, 'panels.json'), JSON.stringify({ ...panelsTemplate('x.md'), panels: [panel(style)] }));
    writeStatus(comicDir, { stage: 4, completed: [] });
    return comicDir;
  };
  const ctx = (comicDir: string, answers: string[]): StageContext => ({
    comicDir, status: readStatus(comicDir), codex: {} as Codex, ask: async () => answers.shift() ?? '1', log: () => {},
  });
  const saved = (dir: string) => JSON.parse(readFileSync(join(dir, 'panels.json'), 'utf8')).panels[0].style;

  it('saves the choice to panels.json', async () => {
    const dir = setup();
    await ensureStyle(ctx(dir, ['2']), 0);
    expect(saved(dir)).toBe('sketch');
  });

  it('does not ask when a style is already set', async () => {
    const dir = setup('inked');
    await ensureStyle(ctx(dir, ['2']), 0);
    expect(saved(dir)).toBe('inked');
  });
});

describe('enforceStyle', () => {
  const run = async (style: 'sketch' | 'inked', verdicts: string[]) => {
    const prompts: string[] = [];
    const codex: Codex = {
      runNonInteractive: async (_d, prompt) => {
        prompts.push(prompt);
        return { exitCode: 0, output: prompt === verifyPrompt('/i.png') ? (verdicts.shift() ?? '') : '' };
      },
      runInteractive: async () => 0,
    };
    const ctx: StageContext = { comicDir: '.', status: { stage: 5, completed: [] }, codex, ask: async () => '', log: () => {} };
    return { result: await enforceStyle(ctx, panel(style), '/i.png'), prompts };
  };

  it('passes without a redraw when the check passes', async () => {
    const { result, prompts } = await run('sketch', ['STYLE: PASS']);
    expect(result).toBeUndefined();
    expect(prompts).toHaveLength(1);
  });

  it('redraws once on a fail, then passes', async () => {
    const { result, prompts } = await run('sketch', ['STYLE: FAIL', 'STYLE: PASS']);
    expect(result).toBeUndefined();
    expect(prompts[1]).toContain('Redraw the image /i.png');
  });

  it('reports an error when still failing after the redraw', async () => {
    expect((await run('sketch', ['STYLE: FAIL', 'STYLE: FAIL'])).result).toContain('still not in sketch style');
  });

  it('does nothing for inked', async () => {
    expect((await run('inked', [])).prompts).toHaveLength(0);
  });
});

describe('verifyPrompt', () => {
  it('is lenient, failing only clearly finished images', () => {
    const p = verifyPrompt('/i.png');
    expect(p).toContain('lenient');
    expect(p).not.toContain('no colour fills, texture or shading anywhere');
    expect(p).toContain('STYLE: PASS');
  });
});

describe('sketch scope', () => {
  it('keeps the style in character and adjustment prompts without contradicting the layout', () => {
    const p = characterPrompt(panel('sketch'), '/b.png', '/d.png', (s) => s);
    expect(p).not.toContain('keeping the background unchanged');
    expect(p).toContain('entire image');
    expect(tweakPrompt('/i.png', panel('sketch'))).toContain('sketch');
    expect(tweakPrompt('/i.png', panel('inked'))).not.toContain('sketch');
  });
});
