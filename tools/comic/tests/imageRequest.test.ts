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
    'Other characters (scale only)', 'Max (sitting)', 'box x=1, y=2, 3x4 px', 'feet at (5, 6)', 'table (layer 3)', '# General Instructions', 'Keep the lamp blue.', 'Roko\'s two main crown horns', '# User Instruction', 'None. Follow', '# Output', '800x600 px PNG']) expect(text).toContain(part);
  expect(text).not.toMatch(/[A-Za-z]:\\|\.png|03_image_gen/);
  expect(text).not.toContain('Chinese Room is only');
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

it('extraction renders only the extraction, general rules, instruction and a transparent output', () => {
  for (const operation of ['extract', 'layer'] as const) {
    const text = renderImagePrompt(fields({ operation, subject: 'Roko', region: { x: 10, y: 5, width: 20, height: 20 }, userInstruction: 'keep the lamp' }));
    for (const part of ['# Extraction', 'Roko', 'fully transparent', '# General Instructions', '# User Instruction\nkeep the lamp', '# Output', 'alpha channel', 'Background: fully transparent.']) expect(text).toContain(part);
    for (const gone of ['# Panel', '# Characters', '# Composition', '# Revision', 'Other characters', 'Keep the scene unchanged', 'crown horns', 'opaque scene']) expect(text).not.toContain(gone);
    expect(text).not.toMatch(/[A-Za-z]:\|\.png|03_image_gen/);
  }
  expect(renderImagePrompt(fields({ operation: 'layer', region: { x: 10, y: 5, width: 20, height: 20 }, failedChecks: ['size: wrong'] }))).toMatch(/x=10, y=5, 20 pixels wide and 20 pixels high[\s\S]*PREVIOUS ATTEMPT[\s\S]*- size: wrong/);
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

it('a one-character render or revision of a shared panel draws only that character, above every other instruction', () => {
  for (const operation of ['render', 'tweak'] as const) {
    const text = renderImagePrompt(fields({ operation, subject: 'Roko', excludedCharacters: ['Max'], panelDescription: 'Roko plays while Max watches him.' }));
    expect(text).toContain('panel 2 of the comic "Paperclips" that draws only Roko');
    const scope = text.indexOf('# Scope'), precedence = text.indexOf('When instructions conflict'), panel = text.indexOf('# Panel');
    expect(scope).toBeGreaterThan(0); expect(scope).toBeLessThan(precedence); expect(precedence).toBeLessThan(panel);
    const scopeText = text.slice(scope, precedence);
    for (const part of ['Draw only Roko', 'Do not draw Max', 'User Instruction', 'Panel description', 'attached panel image']) expect(scopeText).toContain(part);
    expect(text.slice(panel, text.indexOf('# Characters'))).toContain('describes the whole finished panel; this image adds only Roko');
    expect(text.slice(text.indexOf('# General Instructions'))).toContain('- Do not draw Max');
  }
});

it('a whole-panel request has no scope restriction', () => {
  const text = renderImagePrompt(fields({ excludedCharacters: [], otherCharacters: [] }));
  for (const gone of ['# Scope', 'draws only', 'Do not draw']) expect(text).not.toContain(gone);
});

it('preparation restates references to other panels in terms of the drawn character only', () => {
  const f = fields({ operation: 'tweak', subject: 'Roko', excludedCharacters: ['Max'], userInstruction: 'match panel 1' });
  const text = templatePreparationPrompt(f, renderImagePrompt(f), [], [], '/out.json');
  expect(text).toContain('This request draws only Roko');
  expect(text).toContain('never ask for Max');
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
