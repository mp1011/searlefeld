import { describe, expect, it } from 'vitest';
import { loadPanels, panelsTemplate, validatePanels } from '../panels';
import { loadFont, metrics, reconcileBubbles, tailPoints } from '../stages/bubbles';
import { parseSuggestions, suggestPositionsPrompt } from '../stages/suggestBubbles';
import { validateBubbleEdits } from '../editor/speechPositions';

const size = { width: 800, height: 800 };
const box = { x: 100, y: 100, width: 300, height: 100 };

describe('tail with a mouth', () => {
  const { tailLength } = metrics(size);
  const pts = (tail: { x: number; y: number }, mouth: { x: number; y: number }) => tailPoints({ speaker: 'A', box, tail, mouth }, 24, 16, size);
  it('starts at the tail point on the nearest edge, whatever the mouth', () => {
    const [a1, b1] = pts({ x: 200, y: 260 }, { x: 250, y: 600 });
    const [a2, b2] = pts({ x: 200, y: 260 }, { x: 700, y: 700 });
    expect([a1, b1]).toEqual([a2, b2]);
    expect(a1[1]).toBe(box.y + box.height - 1);
    expect((a1[0] + b1[0]) / 2).toBe(200);
  });
  it('points the tip toward the mouth', () => {
    const [base1, base2, tip] = pts({ x: 250, y: 260 }, { x: 700, y: 260 });
    expect(tip[0]).toBeGreaterThan((base1[0] + base2[0]) / 2);
    const [, , down] = pts({ x: 250, y: 260 }, { x: 250, y: 700 });
    expect(down[0]).toBeCloseTo(250);
    expect(down[1]).toBeCloseTo(box.y + box.height - 1 + tailLength);
  });
  it('moving only the mouth never moves the base', () => {
    const bases = [{ x: 250, y: 600 }, { x: 600, y: 300 }, { x: 10, y: 900 }].map((m) => pts({ x: 250, y: 260 }, m).slice(0, 2));
    expect(bases[1]).toEqual(bases[0]);
    expect(bases[2]).toEqual(bases[0]);
  });
});

describe('mouth in the data set', () => {
  const panel = () => {
    const p = panelsTemplate('s.md').panels[0];
    p.characters = [{ character: 'Alpha', action: '', mood: '', dialogue: 'Hi' }];
    return p;
  };
  it('validates an optional mouth point', () => {
    const p = panel();
    p.bubbles = [{ speaker: 'Alpha', box, tail: { x: 1, y: 1 }, mouth: { x: 10, y: 20 } }];
    const doc = panelsTemplate('s.md'); doc.panels = [p];
    expect(() => loadPanels(JSON.stringify(doc))).not.toThrow();
    (p.bubbles[0] as any).mouth = { x: 'a', y: 2 };
    expect(validatePanels(doc as any).length ?? 1).toBeGreaterThan(0);
  });
  it('reconcile keeps the mouth', () => {
    const p = panel();
    p.bubbles = [{ speaker: 'Alpha', box: { x: 900, y: 100, width: 300, height: 100 }, tail: { x: 1, y: 1 }, mouth: { x: 10, y: 20 } }];
    expect(reconcileBubbles(p, size, loadFont())[0].mouth).toEqual({ x: 10, y: 20 });
  });
  it('edits keep the mouth', () => {
    const saved = [{ speaker: 'Alpha', box, tail: { x: 250, y: 300 }, mouth: { x: 250, y: 500 } }];
    expect(validateBubbleEdits(saved, saved, size)[0].mouth).toEqual({ x: 250, y: 500 });
  });
  it('suggestions may name the mouth; the suggested tail point stays the tail', () => {
    const p = panel();
    const json = JSON.stringify([{ speaker: 'Alpha', box, tail: { x: 250, y: 260 }, mouth: { x: 250, y: 600 } }]);
    const [b] = parseSuggestions(json, p, size, loadFont());
    expect(b.mouth).toEqual({ x: 250, y: 600 });
    expect(b.tail.y).toBeGreaterThan(b.box.y + b.box.height - 1);
  });
  it('the prompt asks for the mouth', () => {
    expect(suggestPositionsPrompt(panel(), 'a.png', size, 'o.json')).toContain('"mouth"');
  });
  it('metrics still scale', () => expect(metrics(size).tailLength).toBeGreaterThan(0));
});

describe('a tail point already on the box edge', () => {
  it('stays on that edge', () => {
    const tp = (tail: { x: number; y: number }) => tailPoints({ speaker: 'A', box, tail, mouth: { x: 700, y: 600 } }, 24, 16, size);
    const right = tp({ x: box.x + box.width, y: 150 });
    expect(right[0][0]).toBe(box.x + box.width - 1);
    expect(right[1][0]).toBe(box.x + box.width - 1);
    const left = tp({ x: box.x, y: 150 });
    expect(left[0][0]).toBe(box.x + 1);
    expect(tp({ x: 250, y: box.y })[0][1]).toBe(box.y + 1);
    expect(tp({ x: 250, y: box.y + box.height })[0][1]).toBe(box.y + box.height - 1);
  });
});
