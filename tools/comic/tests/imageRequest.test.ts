import { expect, it } from 'vitest';
import { parseAdditions, renderImagePrompt, templatePreparationPrompt, withUserInstruction, type ImageRequestFields } from '../editor/imageRequest';
import type { PreparedPrompt } from '../editor/promptReview';
import { generationPrompt } from '../reviewedImage';

const fields = (over: Partial<ImageRequestFields> = {}): ImageRequestFields => ({
  operation: 'render', panelNumber: 2, comicTitle: 'Paperclips', panelDescription: 'A tidy lounge.', panelWidth: 50, panelHeight: 40, imageWidth: 800, imageHeight: 600,
  characters: [{ name: 'Roko', action: 'slouching', mood: 'bored', look: 'tall, horned' }], otherCharacters: [{ name: 'Max', posture: 'sitting', x: 10, y: 20, width: 30, height: 40 }],
  placement: { name: 'Roko', posture: 'standing', x: 1, y: 2, width: 3, height: 4, feetX: 5, feetY: 6 }, frontLayers: [{ label: 'table', order: 3 }],
  comicRules: 'Keep the lamp blue.', userInstruction: '', ...over,
});

it('renders every section of the template, states the precedence and shows no image paths', () => {
  const text = renderImagePrompt(fields());
  for (const part of ['panel 2 of the comic "Paperclips"', '1. **User Instruction**', '2. **Composition**', '3. **Panel** and **Characters**', '4. **General Instructions**', '# Attached Images', '# Panel', 'A tidy lounge.', '50% of the page wide', '**Action:** slouching', '**Mood:** bored', '**Look:** tall, horned',
    'Other character measurements', 'Max (sitting)', 'box x=1, y=2, 3x4 px', 'feet at (5, 6)', 'table (layer 3)', '# General Instructions', 'Keep the lamp blue.', 'Roko\'s two main crown horns', '# User Instruction', 'None. Follow', '# Output', '800x600 px PNG']) expect(text).toContain(part);
  expect(text).not.toMatch(/[A-Za-z]:\\|\.png|03_image_gen/);
  expect(text).not.toContain('Chinese Room is only');
});

it('directs Panel Detail renders and revisions to preserve the background while allowing physical interactions', () => {
  for (const operation of ['render', 'tweak'] as const) {
    const prompt = renderImagePrompt(fields({ operation, subject: 'scene', committedPlacement: true }));
    expect(prompt).toContain('## Preserve the background unless change is necessary\nRefine the characters in the Background with Characters');
    expect(prompt).toContain('only where a character or a prop physically affects them');
    expect(prompt).not.toMatch(/Keep the scene unchanged|No characters other than|of the page wide/);
    expect(prompt).toContain('# Output\n- 800x600 px PNG');
  }
});

it('leaves out sections that do not apply', () => {
  const text = renderImagePrompt(fields({ placement: undefined, frontLayers: [], otherCharacters: [], characters: [{ name: 'Max', action: 'a', mood: 'm' }] }));
  for (const gone of ['Other characters', 'In front of the character', 'translucent silhouette', 'crown horns']) expect(text).not.toContain(gone);
});

it('preparation may only restate the instruction, add questions and promote available images', () => {
  expect(parseAdditions({ userInstruction: 'x', attach: ['/a.png'], unresolved: [] }, ['/a.png']).attach).toEqual(['/a.png']);
  expect(() => parseAdditions({ userInstruction: 'x', attach: [], unresolved: [], prompt: 'rewritten' }, [])).toThrow(/prompt/);
  expect(() => parseAdditions({ userInstruction: 'x', attach: ['/other.png'], unresolved: [] }, ['/a.png'])).toThrow(/not available/);
  expect(withUserInstruction(renderImagePrompt(fields()), 'Match the consoles.')).toContain('# User Instruction\nMatch the consoles.\n\n# Output');
});

it('the generation run attaches the attach list, opens available images only on need and stops otherwise', () => {
  const request: PreparedPrompt = { revision: 'r', prompt: 'P', inputs: [{ path: '/s.png', role: 'scene' }], available: [{ path: '/p.png', role: 'panel 1' }], options: {}, destination: '/d.png', unresolved: [] };
  const text = generationPrompt(request);
  expect(text).toContain('attaching every image in "attach"'); expect(text).toContain('stop and report'); expect(text).toContain('do not add it yourself');
  expect(JSON.parse(text.slice(text.indexOf('{\n')))).toEqual({ prompt: 'P', attach: [{ path: '/s.png', role: 'scene' }], available: [{ path: '/p.png', role: 'panel 1' }], options: {}, destination: '/d.png' });
});

it('character extraction asks the image-generation tool to draw the subject on a transparent background', () => {
  const text = renderImagePrompt(fields({ operation: 'extract', subject: 'Roko', userInstruction: 'keep the contact shadow' }));
  for (const part of ['Use your image-generation tool to draw the image', '# Extraction\nDraw only Roko', 'fully transparent', '# General Instructions', '# User Instruction\nkeep the contact shadow', '# Output', 'alpha channel', 'Background: fully transparent.']) expect(text).toContain(part);
  for (const gone of ['# Panel', '# Characters', '# Composition', '# Revision', 'Other characters', 'Keep the scene unchanged', 'crown horns', 'opaque scene']) expect(text).not.toContain(gone);
  expect(text).not.toMatch(/[A-Za-z]:\\|\.png|03_image_gen/);
});

it('region, seam, sketch, preview and silhouette each render their own section and no scene-drawing ones', () => {
  const base = fields({ placement: undefined, frontLayers: [], otherCharacters: [], region: { x: 10, y: 20, width: 30, height: 40 } });
  const sections: [ImageRequestFields['operation'], string, string[]][] = [
    ['region', '# Region', ['The attached mask', 'identical to the attached image']],
    ['seams', '# Seams', ['border between that region', '24 pixels']],
    ['sketch', '# Sketch', ['rough "sketch"', '# Characters']],
    ['preview', '# Sketch', ['rough "sketch"']],
    ['silhouette', '# Silhouette', ['plain white background', 'turnaround sheet']],
  ];
  const all = ['# Region', '# Seams', '# Sketch', '# Silhouette', '# Extraction', '# Revision', '# Composition'];
  for (const [operation, heading, parts] of sections) {
    const text = renderImagePrompt(fields({ ...base, operation, scope: 'all', subject: 'Roko', pose: 'standing' }));
    expect(text).toContain(heading); for (const p of parts) expect(text, operation).toContain(p);
    for (const other of all.filter(h => h !== heading)) expect(text, `${operation} has ${other}`).not.toContain(other);
    expect(text).toContain('# User Instruction'); expect(withUserInstruction(text, 'X')).toContain('# User Instruction\nX\n\n# Output');
    expect(text).not.toMatch(/[A-Za-z]:\|\.png/);
  }
  const speech = renderImagePrompt(fields({ ...base, operation: 'sketch', scope: 'all', characters: [{ name: 'Roko', action: 'a', mood: 'm', dialogue: 'Hello there' }] }));
  expect(speech).toContain('"Hello there"');
  expect(renderImagePrompt(fields({ ...base, operation: 'sketch', scope: 'character', characters: [{ name: 'Roko', action: 'a', mood: 'm', dialogue: 'Hello there' }] }))).not.toContain('Hello there');
});

it.each([
  { operation: 'render', measured: true, excluded: ['Max', 'Ailan'], names: 'Max and Ailan' },
  { operation: 'render', measured: false, excluded: ['Max'], names: 'Max' },
  { operation: 'tweak', measured: true, excluded: ['Max'], names: 'Max' },
  { operation: 'tweak', measured: false, excluded: ['Max', 'Ailan'], names: 'Max and Ailan' },
] as const)('scopes a $operation to the selected character with measured=$measured', ({ operation, measured, excluded, names }) => {
  const f = fields({ operation, subject: 'Roko', excludedCharacters: [...excluded], panelDescription: 'Roko plays while Max watches him.',
    userInstruction: 'Remove Max and copy Ailan from Panel 1.' });
  const basis = measured ? 'Panel Basis Image' : 'Scene image';
  if (measured) f.panelBounds = { left: 10, top: 20, width: 800, height: 600 };
  else { f.placement = undefined; f.otherCharacters = []; }
  const prompt = renderImagePrompt(f);
  const scope = prompt.split('# Scope\n')[1]?.split('\n\nWhen instructions conflict')[0] ?? '';
  expect(scope).toContain(`Roko is the only character to ${operation === 'render' ? 'add' : 'revise'}`);
  expect(scope).toContain(`Keep every other character visible in the ${basis} in the complete output scene`);
  expect(scope).toContain('appearance, pose, position and props');
  expect(scope).toContain(`Do not add ${names} if absent from the ${basis}`);
  expect(prompt).toContain('1. **Scope**');
  expect(prompt).toContain('# User Instruction\nRemove Max and copy Ailan from Panel 1.');
  expect(prompt).toContain('Background: the full opaque scene.');
  expect(prompt).not.toMatch(/\bdraw only\b|\bdo not draw\b/i);
  expect(prompt).toContain(measured ? 'Full Comic: supplies continuity across panels' : 'Scene: supplies the existing cast');
  expect(prompt.includes('Other character measurements')).toBe(measured);
  if (measured) expect(prompt).toContain('These boxes guide relative scale. The Panel Basis Image determines which characters are present.');
});

it('preserves the basis cast even when the selected character has no listed castmates', () => {
  const prompt = renderImagePrompt(fields({ subject: 'Roko', excludedCharacters: [], otherCharacters: [] }));
  expect(prompt).toContain('Keep every other character visible in the Scene image');
  expect(prompt).toContain('Do not introduce any other characters');
});

it('a whole-panel request has no scope restriction', () => {
  const text = renderImagePrompt(fields({ otherCharacters: [] }));
  for (const gone of ['# Scope', 'draws only', 'Do not draw']) expect(text).not.toContain(gone);
});

it('preparation resolves other panels as continuity references within the cast scope', () => {
  const f = fields({ operation: 'tweak', subject: 'Roko', excludedCharacters: ['Max'], userInstruction: 'match panel 1' });
  const text = templatePreparationPrompt(f, renderImagePrompt(f), [], [], '/out.json');
  expect(text).toContain('Roko is the only character to revise');
  expect(text).toContain('Use other panels as continuity references');
  expect(text).toContain('Keep other characters already visible in the Scene image and leave absent characters out.');
  expect(text).not.toMatch(/\bdraws? only\b|\bdo not draw\b/i);
});

it('layers are numbered in priority order and the previous image cannot override a revision or the scene', () => {
  const text = renderImagePrompt(fields({ operation: 'tweak', subject: 'Roko', excludedCharacters: ['Max'], userInstruction: 'adjust Roko so his back is aligned with the couch' }));
  const order = ['1. **Scope**', '2. **User Instruction** and **Revision**', '3. **Composition**', '4. **Panel** and **Characters**', '5. **General Instructions**'].map(h => text.indexOf(h));
  expect(order.every(i => i > 0)).toBe(true); expect([...order].sort((a, b) => a - b)).toEqual(order);
  for (const part of ['only the starting point', 'connected body parts', 'scene decides perspective', 'technical and always apply', 'Previous image: supplies the starting character; it does not fix the pose or camera angle', 'Placement guide: supplies position and scale only, not appearance', 'Identity references: supply', 'continuity (props, design, setting), not camera angle or body orientation']) expect(text).toContain(part);
  const first = renderImagePrompt(fields());
  expect(first).not.toContain('Previous image'); expect(first).not.toContain('**Revision**');
  expect(renderImagePrompt(fields({ placement: undefined }))).not.toContain('Placement guide');
});
