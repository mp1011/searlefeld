import { describe, expect, it } from 'vitest';
import { panelsTemplate, type Panel } from '../panels';
import { sketchPrompt } from '../stages/sketch';

const panel = (): Panel => ({
  ...panelsTemplate('x.md').panels[0], width: 50, height: 25,
  background: { mode: 'generate', description: 'a messy loft' },
  characters: [{ character: 'Roko', action: 'sits on the sofa', mood: 'calm', dialogue: 'Hello there' }],
});

describe('sketchPrompt', () => {
  it('describes the whole panel: size, background, characters and speech', () => {
    const p = sketchPrompt(panel(), '/s.png', (s) => `/sheets/${s}`);
    expect(p).toContain('1200x600');
    expect(p).toContain('a messy loft');
    expect(p).toContain('Roko');
    expect(p).toContain('sits on the sofa');
    expect(p).toContain('Hello there');
    expect(p).toContain('/s.png');
    expect(p).toContain('100% faithful');
  });
});
