import { describe, expect, it } from 'vitest';
import { exitsFullscreen, nextFullscreen } from '../src/lib/fullscreen';

describe('nextFullscreen', () => {
  it('enters on desktop', () => expect(nextFullscreen(false, true)).toBe(true));
  it('exits on second click', () => expect(nextFullscreen(true, true)).toBe(false));
  it('never enters when unavailable', () => expect(nextFullscreen(false, false)).toBe(false));
  it('forces exit if it becomes unavailable while active', () => expect(nextFullscreen(true, false)).toBe(false));
});

describe('exitsFullscreen', () => {
  it('Escape exits when active', () => expect(exitsFullscreen('Escape', true)).toBe(true));
  it('ignores Escape when inactive', () => expect(exitsFullscreen('Escape', false)).toBe(false));
  it('ignores other keys', () => expect(exitsFullscreen('a', true)).toBe(false));
});
