import { afterEach, expect, it } from 'vitest';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import sharp from 'sharp';
import { panelsTemplate } from '../panels';
import { convertWorkspace, CONVERSION_MANIFEST } from '../convertWorkspace';
import { readStatus } from '../status';
import { canAdvance } from '../navigation';
import { stitchComic } from '../stages/stitch';
import { speechFileName } from '../stages/speech';

const roots: string[] = [];
afterEach(() => roots.splice(0).forEach(r => rmSync(r, { recursive: true, force: true })));
const solid = (color: string, width = 1200, height = 2400) => sharp({ create: { width, height, channels: 4, background: color } }).png().toBuffer();
const pixels = async (file: string) => (await sharp(file).ensureAlpha().raw().toBuffer({ resolveWithObject: true }));

async function fixture(options: { artwork?: boolean[] } = {}) {
  const root = mkdtempSync(join(tmpdir(), 'convert-')); roots.push(root);
  const dir = join(root, 'comic_src/000_test'); mkdirSync(dir, { recursive: true });
  const data = panelsTemplate('scene.md');
  data.panels = [0, 1].map(column => ({ ...data.panels[0], width: 50, height: 100, row: 0, column, characters: [] }));
  writeFileSync(join(dir, 'panels.json'), JSON.stringify(data));
  writeFileSync(join(dir, 'status.json'), JSON.stringify({ stage: 8, completed: [1, 2, 3, 4, 5, 6, 7] }));
  for (const [i, color] of ['#336699', '#993366'].entries()) {
    const n = String(i).padStart(2, '0');
    writeFileSync(join(dir, `${n}_background.png`), await solid(color));
    writeFileSync(join(dir, `${n}_background.json`), JSON.stringify({ source: 'a.png', region: { x: 0, y: 0, width: 10, height: 10 } }));
    if (options.artwork?.[i] ?? true) {
      writeFileSync(join(dir, `${n}_background_and_character.png`), await solid(i ? '#22aa22' : '#aa2222'));
      writeFileSync(join(dir, speechFileName(i)), await solid(i ? '#22aa22' : '#aa2222'));
    }
  }
  return { root, dir };
}
async function withFinalTouch(dir: string) {
  await stitchComic(dir, { names: speechFileName, output: 'plain.png' });
  const plain = await sharp(join(dir, 'plain.png')).png().toBuffer(); rmSync(join(dir, 'plain.png'));
  const touched = await sharp(plain).composite([{ input: await solid('#ffff00', 30, 30), left: 100, top: 100 }]).png().toBuffer();
  writeFileSync(join(dir, 'comic_full.png'), touched);
}

it('preserves a finished strip pixel for pixel, including final touches, and opens at Speech', async () => {
  const { root, dir } = await fixture(); await withFinalTouch(dir);
  const before = await pixels(join(dir, 'comic_full.png'));
  const report = await convertWorkspace(root, dir);
  expect(report.published).toEqual(expect.arrayContaining(['full_background.png', 'full_background.json', 'character_measurements.png', 'full_detail.png', 'full_comic.png']));
  expect((await pixels(join(dir, 'full_comic.png'))).data.equals(before.data)).toBe(true);
  expect((await pixels(join(dir, 'comic_full.png'))).data.equals(before.data)).toBe(true);
  const art = await pixels(join(dir, 'full_detail.png'));
  const at = (x: number, y: number) => [...art.data.subarray((y * art.info.width + x) * 4, (y * art.info.width + x) * 4 + 3)];
  expect(at(110, 110)).toEqual([0xaa, 0x22, 0x22]);
  expect(at(600, 1000)).toEqual([0xaa, 0x22, 0x22]);
  expect(readStatus(dir).navigation?.stage).toBe(6);

});

it('recovers a partly drawn strip: panels without artwork show the background and gaps are reported', async () => {
  const { root, dir } = await fixture({ artwork: [true, false] });
  const report = await convertWorkspace(root, dir);
  expect(existsSync(join(dir, 'full_comic.png'))).toBe(false);
  expect(report.gaps.join('\n')).toContain('No finished character artwork for panel(s) 2');
  const art = await pixels(join(dir, 'full_detail.png'));
  const at = (x: number) => [...art.data.subarray((1000 * art.info.width + x) * 4, (1000 * art.info.width + x) * 4 + 3)];
  expect(at(600)).toEqual([0xaa, 0x22, 0x22]);
  expect(at(1800)).toEqual([0x99, 0x33, 0x66]);
  expect(readStatus(dir).navigation?.stage).toBe(5);
});

it('keeps a background-only conversion at Panel Detail', async () => {
  const { root, dir } = await fixture({ artwork: [false, false] });
  const report = await convertWorkspace(root, dir);
  expect(report.navigationStage).toBe(5);
  expect(existsSync(join(dir, 'full_background.png'))).toBe(true);
  expect(existsSync(join(dir, 'full_detail.png'))).toBe(false);
  expect(canAdvance(dir).ok).toBe(false);
});

it('publishes nothing when the inputs cannot be converted, and leaves no staging behind', async () => {
  const { root, dir } = await fixture(); rmSync(join(dir, '01_background.png'));
  const report = await convertWorkspace(root, dir);
  expect(report.published).toEqual([]);
  expect(existsSync(join(dir, '.convert-staging'))).toBe(false);
  expect(existsSync(join(dir, 'full_detail.png'))).toBe(false);
});

it('is safe to rerun after interruption and never overwrites an edited conversion', async () => {
  const { root, dir } = await fixture();
  mkdirSync(join(dir, '.convert-staging')); writeFileSync(join(dir, '.convert-staging/half.png'), 'x'); writeFileSync(join(dir, 'full_detail.png.tmp'), 'x');
  await convertWorkspace(root, dir);
  expect(existsSync(join(dir, 'full_detail.png.tmp'))).toBe(false);
  const again = await convertWorkspace(root, dir);
  expect(again.published).toEqual([]);
  expect(again.unchanged).toContain('full_detail.png');
  // The user paints on the converted artwork; a rerun keeps it.
  const edited = await solid('#00ffff', 2400, 2400);
  writeFileSync(join(dir, 'full_detail.png'), edited);
  const third = await convertWorkspace(root, dir);
  expect(third.kept).toEqual(['full_detail.png']);
  expect(readFileSync(join(dir, 'full_detail.png')).equals(edited)).toBe(true);
  // A crash after recording intent but before publishing leaves a file the manifest still recognises.
  rmSync(join(dir, 'character_measurements.png'));
  expect((await convertWorkspace(root, dir)).published).toEqual(['character_measurements.png']);
  expect(JSON.parse(readFileSync(join(dir, CONVERSION_MANIFEST), 'utf8')).written['full_background.png']).toHaveLength(1);
});

it('keeps a pre-existing artifact it did not write', async () => {
  const { root, dir } = await fixture();
  const mine = await solid('#123456', 2400, 2400); writeFileSync(join(dir, 'full_background.png'), mine);
  const report = await convertWorkspace(root, dir);
  expect(report.kept).toContain('full_background.png');
  expect(readFileSync(join(dir, 'full_background.png')).equals(mine)).toBe(true);
});

it('migrates an edited legacy strip and preserves the newer canonical edit on rerun', async () => {
  const { root, dir } = await fixture();
  const legacy = await solid('#123456', 2400, 2400);
  writeFileSync(join(dir, 'all_characters.png'), legacy);
  expect((await convertWorkspace(root, dir)).published).toContain('full_detail.png');
  expect(readFileSync(join(dir, 'full_detail.png'))).toEqual(legacy);
  const newer = await solid('#abcdef', 2400, 2400);
  writeFileSync(join(dir, 'full_detail.png'), newer);
  expect((await convertWorkspace(root, dir)).kept).toContain('full_detail.png');
  expect(readFileSync(join(dir, 'full_detail.png'))).toEqual(newer);
  expect(readFileSync(join(dir, 'all_characters.png'))).toEqual(legacy);
});
