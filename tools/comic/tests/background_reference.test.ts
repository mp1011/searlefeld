import { describe, expect, it } from 'vitest';
import { cropBox, parseCropHint } from '../stages/background_reference';

describe('cropBox', () => {
  it('centres the largest window at the target aspect ratio without a hint', () => {
    expect(cropBox({ width: 400, height: 200 }, { width: 100, height: 100 })).toEqual({ left: 100, top: 0, width: 200, height: 200 });
  });
  it('honours a hint and clamps it inside the source', () => {
    expect(cropBox({ width: 400, height: 200 }, { width: 100, height: 100 }, { left: 0.1, top: 0, width: 0.25 }))
      .toEqual({ left: 40, top: 0, width: 100, height: 100 });
    expect(cropBox({ width: 400, height: 200 }, { width: 100, height: 100 }, { left: 0.9, top: 0.9, width: 0.9 }))
      .toEqual({ left: 200, top: 0, width: 200, height: 200 });
  });
});

describe('parseCropHint', () => {
  it('takes the last valid object from chatty output', () => {
    expect(parseCropHint('thinking {"a":1}\n{"left":0.1,"top":0.2,"width":0.5}\ndone')).toEqual({ left: 0.1, top: 0.2, width: 0.5 });
    expect(parseCropHint('no json here')).toBeUndefined();
  });
});
