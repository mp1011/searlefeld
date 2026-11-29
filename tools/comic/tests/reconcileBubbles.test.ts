import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import sharp from 'sharp';
import { afterEach, describe, expect, it } from 'vitest';
import { loadPanels, panelsTemplate, type Panel, type PanelCharacter } from '../panels';
import { savePanel, revision } from '../editor/panelEditor';
import { bubbleTexts, defaultBubbles, loadFont, reconcileBubbles, speakers } from '../stages/bubbles';
import { ensureBubbles } from '../stages/speech';

const who = (character: string, dialogue: string): PanelCharacter => ({ character, action: 'a', mood: 'm', dialogue });
const base = panelsTemplate('x.md').panels[0];
const mk = (characters: PanelCharacter[], bubbles?: Panel['bubbles']): Panel => ({ ...base, width: 100, height: 100, row: 0, column: 0, style: 'inked', background: { mode: 'generate', description: 'room' }, characters, ...(bubbles ? { bubbles } : {}) });
const SIZE = { width: 400, height: 300 };
const font = loadFont();
const placed = (p: Panel) => defaultBubbles(p, SIZE, font).map((b, i) => ({ ...b, box: { ...b.box, x: 50 + i * 20, y: 100 + i * 60 } }));

describe('reconcileBubbles', () => {
  it('keeps the box as the user set it when text grows (the font shrinks instead)', () => {
    const before = mk([who('A', 'Hi'), who('B', 'Yo')]);
    const bubbles = placed(before);
    const after = mk([who('A', 'This is a much, much longer line of dialogue that will not fit in the old box at all, really.'), who('B', 'Yo')], bubbles);
    const out = reconcileBubbles(after, SIZE, font);
    expect(JSON.stringify(out)).toBe(JSON.stringify(bubbles));
  });
  it("splits a character's dialogue on blank lines into separate bubbles", () => {
    const p = mk([who('A', 'One\n\nTwo\n \n\nThree\nstill three'), who('B', 'Yo')]);
    expect(speakers(p).map(s => [s.speaker, s.text])).toEqual([['A', 'One'], ['A', 'Two'], ['A', 'Three\nstill three'], ['B', 'Yo']]);
    const bubbles = reconcileBubbles(p, SIZE, font);
    expect(bubbles.map(b => b.speaker)).toEqual(['A', 'A', 'A', 'B']);
    expect(bubbleTexts(p, bubbles)).toEqual(['One', 'Two', 'Three\nstill three', 'Yo']);
    const moved = bubbles.map((b, i) => ({ ...b, box: { ...b.box, x: 10 + i } }));
    expect(reconcileBubbles({ ...p, bubbles: moved }, SIZE, font).map(b => b.box.x)).toEqual([10, 11, 12, 13]);
  });
  it('adds a default bubble for a new speaker without touching existing ones', () => {
    const two = mk([who('A', 'Hi'), who('B', 'Yo')]);
    const bubbles = placed(two);
    const three = mk([who('A', 'Hi'), who('B', 'Yo'), who('C', 'Hey')], bubbles);
    const out = reconcileBubbles(three, SIZE, font);
    expect(out).toHaveLength(3);
    expect(JSON.stringify(out.slice(0, 2))).toBe(JSON.stringify(bubbles));
    expect(out[2]).toEqual(defaultBubbles(three, SIZE, font)[2]);
  });
  it('drops bubbles for removed, cleared or renamed speakers', () => {
    const bubbles = placed(mk([who('A', 'Hi'), who('B', 'Yo')]));
    expect(reconcileBubbles(mk([who('B', 'Yo')], bubbles), SIZE, font).map(b => b.speaker)).toEqual(['B']);
    expect(reconcileBubbles(mk([who('A', ''), who('B', 'Yo')], bubbles), SIZE, font).map(b => b.speaker)).toEqual(['B']);
    const renamed = reconcileBubbles(mk([who('Z', 'Hi'), who('B', 'Yo')], bubbles), SIZE, font);
    expect(renamed.map(b => b.speaker)).toEqual(['Z', 'B']);
    expect(renamed[0].box).toEqual(defaultBubbles(mk([who('Z', 'Hi'), who('B', 'Yo')]), SIZE, font)[0].box);
  });
  it('matches repeated speakers by order of appearance', () => {
    const bubbles = placed(mk([who('A', 'one'), who('A', 'two')]));
    const out = reconcileBubbles(mk([who('A', 'one'), who('A', 'two')], bubbles), SIZE, font);
    expect(out[1].box).toEqual(bubbles[1].box);
  });
});

const roots: string[] = [];
afterEach(() => roots.splice(0).forEach(r => rmSync(r, { recursive: true, force: true })));
async function fixture() {
  const root = mkdtempSync(join(tmpdir(), 'reconcile-')); roots.push(root);
  const dir = join(root, 'comic_src', '000_test'); mkdirSync(dir, { recursive: true });
  const panel = mk([who('A', 'Hi'), who('B', 'Yo')]);
  const bubbles = [...placed(panel), { speaker: 'Ghost', box: { x: 1, y: 1, width: 50, height: 40 }, tail: { x: 5, y: 80 } }];
  const panels = { ...panelsTemplate('x.md'), panels: [{ ...panel, bubbles }] };
  writeFileSync(join(dir, 'panels.json'), JSON.stringify(panels));
  writeFileSync(join(dir, 'status.json'), JSON.stringify({ stage: 6, completed: [] }));
  writeFileSync(join(dir, '00_background_and_character.png'), await sharp({ create: { width: SIZE.width, height: SIZE.height, channels: 3, background: 'red' } }).png().toBuffer());
  const saved = () => loadPanels(readFileSync(join(dir, 'panels.json'), 'utf8')).panels[0];
  return { root, dir, saved, bubbles };
}

describe('persistence', () => {
  it('ensureBubbles removes a stale hand-edited bubble', async () => {
    const f = await fixture();
    expect(await ensureBubbles(f.dir, 0)).toBe(true);
    expect(f.saved().bubbles!.map(b => b.speaker)).toEqual(['A', 'B']);
    expect(JSON.stringify(f.saved().bubbles)).toBe(JSON.stringify(f.bubbles.slice(0, 2)));
    expect(await ensureBubbles(f.dir, 0)).toBe(false);
  });
  it('preserves saved bubbles during Panel Review and reconciles them when Speech is rebuilt', async () => {
    const f = await fixture();
    const text = readFileSync(join(f.dir, 'panels.json'), 'utf8');
    const p = f.saved();
    const form = new URLSearchParams({ panel: '1', revision: revision(text), title: 'T', width: '100', height: '100', row: '0', column: '0', mode: p.background.mode, reference: p.background.reference ?? '', description: p.background.description, foreground: p.background.foreground ?? '', characterCount: '2' });
    form.set('character.0.character', 'A'); form.set('character.0.action', 'a'); form.set('character.0.mood', 'm'); form.set('character.0.dialogue', 'Hi');
    form.set('character.1.character', 'B'); form.set('character.1.action', 'a'); form.set('character.1.mood', 'm'); form.set('character.1.dialogue', '');
    savePanel(f.root, '000_test', form);
    expect(f.saved().characters[1].dialogue).toBe('');
    expect(f.saved().bubbles).toEqual(f.bubbles);
    expect(await ensureBubbles(f.dir, 0)).toBe(true);
    expect(f.saved().bubbles!.map(b => b.speaker)).toEqual(['A']);
    expect(f.saved().bubbles![0]).toEqual(f.bubbles[0]);
  });
});
