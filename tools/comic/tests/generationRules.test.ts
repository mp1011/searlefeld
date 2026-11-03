import { mkdtempSync, writeFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { Codex } from '../codex';
import { withGenerationRules } from '../generationRules';
import { validatePanels, panelsTemplate } from '../panels';

function setup(rules?: string) {
  const dir = mkdtempSync(join(tmpdir(), 'rules-'));
  writeFileSync(join(dir, 'panels.json'), JSON.stringify({ ...panelsTemplate('x.md'), ...(rules ? { generation_rules: rules } : {}) }));
  return dir;
}
function fake(verdicts: string[]) {
  const prompts: string[] = [];
  const codex: Codex = {
    runInteractive: async () => 0,
    async runNonInteractive(_dir, prompt, hooks) {
      prompts.push(prompt);
      if (prompt.startsWith('Open and look')) return { exitCode: 0, output: verdicts.shift() ?? 'RULES: PASS' };
      if (hooks?.generates) writeFileSync(hooks.generates, 'img');
      return { exitCode: 0, output: '' };
    },
  };
  return { codex, prompts };
}

describe('generation rules', () => {
  it('validates generation_rules as an optional string', () => {
    expect(validatePanels(JSON.stringify({ ...panelsTemplate('x'), generation_rules: 3 }))).toContain('panels.generation_rules must be a string');
    expect(validatePanels(JSON.stringify(panelsTemplate('x')))).toEqual([]);
  });
  it('leaves prompts alone without rules', async () => {
    const dir = setup(); const { codex, prompts } = fake([]);
    await withGenerationRules(codex).runNonInteractive(dir, 'draw', { generates: join(dir, 'a.png') });
    expect(prompts).toEqual(['draw']);
  });
  it('adds rules and reviews once when they pass', async () => {
    const dir = setup('no hats'); const { codex, prompts } = fake(['RULES: PASS']);
    await withGenerationRules(codex).runNonInteractive(dir, 'draw', { generates: join(dir, 'a.png') });
    expect(prompts).toHaveLength(2);
    expect(prompts[0]).toContain('EXTREMELY IMPORTANT');
    expect(prompts[0]).toContain('no hats');
  });
  it('regenerates once on failure and then passes silently', async () => {
    const dir = setup('no hats'); const { codex, prompts } = fake(['RULES: FAIL hat', 'RULES: PASS']);
    const warnings: string[] = [];
    await withGenerationRules(codex, m => warnings.push(m)).runNonInteractive(dir, 'draw', { generates: join(dir, 'a.png') });
    expect(prompts).toHaveLength(4);
    expect(warnings).toEqual([]);
  });
  it('keeps the image and warns after a second failure', async () => {
    const dir = setup('no hats'); const { codex, prompts } = fake(['RULES: FAIL', 'RULES: FAIL']);
    const warnings: string[] = [];
    await withGenerationRules(codex, m => warnings.push(m)).runNonInteractive(dir, 'draw', { generates: join(dir, 'a.png') });
    expect(prompts).toHaveLength(4);
    expect(warnings).toHaveLength(1);
    expect(existsSync(join(dir, 'a.png'))).toBe(true);
  });
});
