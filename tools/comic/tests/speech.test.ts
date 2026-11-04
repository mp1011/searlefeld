import { describe, expect, it } from 'vitest';
import { panelsTemplate, type Panel } from '../panels';
import { dialogueLines } from '../stages/speech';

describe('dialogueLines', () => {
  it('lists spoken lines in order and skips silent characters', () => {
    const p: Panel = { ...panelsTemplate('x.md').panels[0], characters: [
      { character: 'Roko', action: '', mood: '', dialogue: 'Ugh.' },
      { character: 'Ailan', action: '', mood: '', dialogue: '' },
      { character: 'Max', action: '', mood: '', dialogue: 'Hi!' },
    ] };
    expect(dialogueLines(p)).toEqual(['Roko: "Ugh."', 'Max: "Hi!"']);
  });
});
