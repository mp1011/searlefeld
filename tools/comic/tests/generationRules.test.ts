import { mkdtempSync, writeFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import sharp from 'sharp';
import { describe, expect, it } from 'vitest';
import type { Codex, RunHooks } from '../codex';
import { UnreviewedImageLaunchError, withGenerationRules } from '../generationRules';
import { validatePanels, panelsTemplate } from '../panels';

function setup(rules?: string) {
  const dir = mkdtempSync(join(tmpdir(), 'rules-'));
  writeFileSync(join(dir, 'panels.json'), JSON.stringify({ ...panelsTemplate('x.md'), ...(rules ? { generation_rules: rules } : {}) }));
  return dir;
}
function fake(verdicts: string[], invalid = false) {
  const prompts: string[] = [];
  const hooksSeen: (RunHooks | undefined)[] = [];
  const codex: Codex = {
    runInteractive: async () => 0,
    async runNonInteractive(_dir, prompt, hooks) {
      prompts.push(prompt); hooksSeen.push(hooks);
      if (prompt.startsWith('Open and look')) return { exitCode: 0, output: verdicts.shift() ?? 'RULES: PASS' };
      if (hooks?.generates) {
        const png = await sharp({ create: { width: 1, height: 1, channels: 3, background: 'blue' } }).png().toBuffer();
        writeFileSync(hooks.generates, invalid ? png.subarray(0, 32) : png);
      }
      return { exitCode: 0, output: '' };
    },
  };
  return { codex, prompts, hooksSeen };
}

describe('generation rules and the execution boundary', () => {
  it('validates generation_rules as an optional string', () => {
    expect(validatePanels(JSON.stringify({ ...panelsTemplate('x'), generation_rules: 3 }))).toContain('panels.generation_rules must be a string');
    expect(validatePanels(JSON.stringify(panelsTemplate('x')))).toEqual([]);
  });
  it('rejects an image launch without a submitted request before launching anything', async () => {
    const dir = setup('no hats'); const { codex, prompts } = fake([]);
    await expect(withGenerationRules(codex).runNonInteractive(dir, 'draw', { generates: join(dir, 'a.png') })).rejects.toBeInstanceOf(UnreviewedImageLaunchError);
    expect(prompts).toEqual([]);
    expect(existsSync(join(dir, 'a.png'))).toBe(false);
  });
  it('forwards the approved prompt and hooks exactly, with no rules appended', async () => {
    const dir = setup(); const { codex, prompts, hooksSeen } = fake([]);
    const hooks = { generates: join(dir, 'a.png'), reviewed: 'rev1' };
    await withGenerationRules(codex).runNonInteractive(dir, 'draw', hooks);
    expect(prompts).toEqual(['draw']);
    expect(hooksSeen[0]).toEqual(hooks);
  });
  it('judges the image text-only after generation and appends nothing to the prompt', async () => {
    const dir = setup('no hats'); const { codex, prompts, hooksSeen } = fake(['RULES: PASS']);
    const warnings: string[] = [];
    await withGenerationRules(codex, m => warnings.push(m)).runNonInteractive(dir, 'draw', { generates: join(dir, 'a.png'), reviewed: 'rev1' });
    expect(prompts).toHaveLength(2);
    expect(prompts[0]).toBe('draw');
    expect(hooksSeen[1]?.generates).toBeUndefined();
    expect(hooksSeen[1]?.reviewed).toBeUndefined();
    expect(warnings).toEqual([]);
  });
  it('on a failed verdict keeps the image, never regenerates, and reports it', async () => {
    const dir = setup('no hats'); const { codex, prompts } = fake(['RULES: FAIL hat']);
    const warnings: string[] = [];
    await withGenerationRules(codex, m => warnings.push(m)).runNonInteractive(dir, 'draw', { generates: join(dir, 'a.png'), reviewed: 'rev1' });
    expect(prompts).toHaveLength(2); // one generation, one verdict
    expect(warnings).toHaveLength(1);
    expect(existsSync(join(dir, 'a.png'))).toBe(true);
  });
  it('passes text-only calls straight through', async () => {
    const dir = setup('no hats'); const { codex, prompts } = fake([]);
    await withGenerationRules(codex).runNonInteractive(dir, 'describe');
    expect(prompts).toEqual(['describe']);
  });
  it('never asks for a verdict on an invalid PNG', async () => {
    const dir = setup('no hats'); const { codex, prompts } = fake([], true);
    await withGenerationRules(codex).runNonInteractive(dir, 'draw', { generates: join(dir, 'a.png'), reviewed: 'rev1' });
    expect(prompts).toEqual(['draw']);
  });
});
