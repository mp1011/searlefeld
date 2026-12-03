import { afterEach, expect, it } from 'vitest';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import sharp from 'sharp';
import { panelsTemplate } from '../panels';
import { renderFullComic } from '../stages/fullComic';
import { COMIC_HEIGHT, COMIC_WIDTH } from '../stages/background';
import { layoutPanels } from '../stages/stitch';

const roots: string[] = [];
afterEach(() => roots.splice(0).forEach(r => rmSync(r, { recursive: true, force: true })));

async function fixture() {
  const dir = mkdtempSync(join(tmpdir(), 'full-comic-')); roots.push(dir);
  const t = panelsTemplate('scene.md');
  const base = t.panels[0];
  const talker = [{ character: 'Max', action: '', mood: '', dialogue: 'Hello there everyone' }];
  const panels = [
    { ...base, row: 0, column: 0, width: 50, height: 50, characters: talker },
    { ...base, row: 0, column: 1, width: 50, height: 50, characters: [{ character: 'Roko', action: '', mood: '', dialogue: 'Hi' }] },
    { ...base, row: 1, column: 0, width: 100, height: 50, characters: [{ character: 'Roko', action: '', mood: '', dialogue: '' }] },
  ];
  t.panels = panels;
  const save = () => writeFileSync(join(dir, 'panels.json'), JSON.stringify(t));
  save();
  const art = await sharp({ create: { width: COMIC_WIDTH, height: COMIC_HEIGHT, channels: 3, background: '#3366aa' } }).png().toBuffer();
  writeFileSync(join(dir, 'all_characters.png'), art);
  const rects = layoutPanels(t.panels, COMIC_WIDTH, COMIC_HEIGHT);
  const region = async (png: Buffer, i: number) => sharp(png).extract(rects[i]).ensureAlpha().raw().toBuffer();
  return { dir, t, save, art, region, rects };
}

it('letters over all_characters.png at the strip size without modifying it', async () => {
  const f = await fixture();
  const out = await renderFullComic(f.dir);
  const meta = await sharp(out).metadata();
  expect([meta.width, meta.height]).toEqual([COMIC_WIDTH, COMIC_HEIGHT]);
  expect(readFileSync(join(f.dir, 'all_characters.png')).equals(f.art)).toBe(true);
  expect((await f.region(out, 0)).equals(await f.region(f.art, 0))).toBe(false); // lettered
  expect((await f.region(out, 2)).equals(await f.region(f.art, 2))).toBe(true); // silent panel is the bare artwork
});

it('moving or removing one panel\'s balloon leaves other panels pixel-identical and reveals the artwork', async () => {
  const f = await fixture();
  const before = await renderFullComic(f.dir);
  const panel0 = f.t.panels[0] as any;
  const [first] = panel0.bubbles ?? [];
  expect(first).toBeUndefined(); // defaults are used in memory only
  f.t.panels[0].characters = [{ character: 'Max', action: '', mood: '', dialogue: '' }]; // balloon removed
  f.save();
  const after = await renderFullComic(f.dir);
  expect((await f.region(after, 0)).equals(await f.region(f.art, 0))).toBe(true); // artwork revealed
  expect((await f.region(after, 1)).equals(await f.region(before, 1))).toBe(true); // other panel unchanged
});

it('fails readably without a shared strip or full background', async () => {
  const f = await fixture();
  rmSync(join(f.dir, 'all_characters.png'));
  await expect(renderFullComic(f.dir)).rejects.toThrow(/full_detail\.png/);
});

it('letters the canonical strip at the saved panel rectangles', async () => {
  const f = await fixture();
  const panels = [
    { panel: 3, x: 10, y: 10, width: 35, height: 35 },
    { panel: 1, x: 55, y: 10, width: 35, height: 35 },
    { panel: 2, x: 100, y: 10, width: 35, height: 35 },
  ];
  writeFileSync(join(f.dir, 'full_background.json'), JSON.stringify({ width: 145, height: 55, panels }));
  const art = await sharp({ create: { width: 145, height: 55, channels: 4, background: '#428000' } }).png().toBuffer();
  writeFileSync(join(f.dir, 'full_detail.png'), art);
  const out = await renderFullComic(f.dir);
  const crop = (png: Buffer, { x, y, width, height }: typeof panels[number]) =>
    sharp(png).extract({ left: x, top: y, width, height }).raw().toBuffer();
  expect(await crop(out, panels[0])).toEqual(await crop(art, panels[0]));
  expect(await crop(out, panels[1])).not.toEqual(await crop(art, panels[1]));
  expect(await crop(out, panels[2])).not.toEqual(await crop(art, panels[2]));
  const gutter = { panel: 0, x: 45, y: 0, width: 10, height: 55 };
  expect(await crop(out, gutter)).toEqual(await crop(art, gutter));
});
