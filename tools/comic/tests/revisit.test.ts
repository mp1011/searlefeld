import { describe, expect, it } from 'vitest';
import { existsSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { clearStaleFiles, offerRevisit, revisitPanel, revisitStage } from '../revisit';
import type { Status } from '../status';

const status: Status = {
  stage: 6,
  completed: [1, 2, 3, 4, 5],
  accepted: { '4': [0, 1, 2], '5': [0, 1, 2] },
};

const answers = (...a: string[]) => async () => a.shift() ?? '';

describe('revisitStage', () => {
  it('rewinds to the stage and forgets its and later progress', () => {
    expect(revisitStage(status, 5)).toEqual({ stage: 5, completed: [1, 2, 3, 4], accepted: { '4': [0, 1, 2] } });
  });
});

describe('revisitPanel', () => {
  it('un-accepts one panel in that and later per-panel stages only', () => {
    expect(revisitPanel(status, 4, 1)).toEqual({
      stage: 4,
      completed: [1, 2, 3],
      accepted: { '4': [0, 2], '5': [0, 2] },
    });
  });
});

describe('offerRevisit', () => {
  it('continues unchanged on empty input', async () => {
    expect(await offerRevisit(status, answers(''))).toBe(status);
  });

  it('does not prompt before any stage is approved', async () => {
    const early: Status = { stage: 2, completed: [1] };
    expect(await offerRevisit(early, async () => { throw new Error('asked'); })).toBe(early);
  });

  it('revisits a whole non-panel stage', async () => {
    expect((await offerRevisit(status, answers('r', '2'))).stage).toBe(3);
  });

  it('revisits a single panel of a per-panel stage', async () => {
    const next = await offerRevisit(status, answers('r', '3', '3'));
    expect(next).toEqual(revisitPanel(status, 4, 1));
  });

  it('offers panels accepted so far in the stage in progress', async () => {
    const mid: Status = { stage: 4, completed: [1, 2, 3], accepted: { '4': [0, 1] } };
    // stages offered: 2, 3, 4 -> pick 3rd; options are panels only -> pick 2nd (panel 1)
    expect(await offerRevisit(mid, answers('r', '3', '2'))).toEqual({ stage: 4, completed: [1, 2, 3], accepted: { '4': [0] } });
  });

  it('revisits a whole per-panel stage', async () => {
    expect((await offerRevisit(status, answers('r', '3', '1'))).stage).toBe(4);
  });
});

describe('clearStaleFiles', () => {
  const names = (i: number) => {
    const n = String(i).padStart(2, '0');
    return ['background', 'character', 'background_and_character', 'foreground_mask', 'speech', 'background_character_speech'].map((x) => `${n}_${x}.png`);
  };
  it('revisiting stage 5 removes dependent layers and composites but keeps the background', () => {
    const dir = mkdtempSync(join(tmpdir(), 'revisit-'));
    for (const f of [...names(0), ...names(1)]) writeFileSync(join(dir, f), 'x');
    clearStaleFiles(dir, 5, 2);
    for (const i of [0, 1]) {
      const [bg, ...rest] = names(i);
      expect(existsSync(join(dir, bg))).toBe(true);
      for (const f of rest) expect(existsSync(join(dir, f))).toBe(false);
    }
  });
  it('a single panel leaves other panels untouched', () => {
    const dir = mkdtempSync(join(tmpdir(), 'revisit-'));
    for (const f of [...names(0), ...names(1)]) writeFileSync(join(dir, f), 'x');
    clearStaleFiles(dir, 6, 2, 1);
    expect(existsSync(join(dir, names(1)[5]))).toBe(false);
    expect(existsSync(join(dir, names(1)[2]))).toBe(true);
    expect(existsSync(join(dir, names(0)[5]))).toBe(true);
  });
});
