import { describe, expect, it } from 'vitest';
import { offerRevisit, revisitPanel, revisitStage } from '../revisit';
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
