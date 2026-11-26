import { afterEach, expect, it } from 'vitest';
import { dirname } from 'node:path';
import { characterReference } from '../stages/character_references';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import sharp from 'sharp';
import { panelsTemplate } from '../panels';
import { EditorJobs } from '../editor/jobs';
import { routeActions, routeCropAction } from '../editor/actions';
import { overlayComposite } from '../editor/extractCharacter';
import { boxOf, dragBox, transformOf } from '../editor/characterReposition';
import { extractedImageName, overlayImageName, readCharacterRecord } from '../editor/characterStore';
import { settle } from './editorAccept';
import { withPreparedPrompt } from './promptReviewAgent';
import type { Codex } from '../codex';

const roots: string[] = [];
afterEach(() => roots.splice(0).forEach(r => rmSync(r, { recursive: true, force: true })));

const W = 240;
const img = (px: (x: number, y: number) => number[]) => sharp(Buffer.from(Array.from({ length: W * W }, (_, k) => px(k % W, Math.floor(k / W))).flat()), { raw: { width: W, height: W, channels: 4 } }).png().toBuffer();
/** Transparent except an opaque 4x4 block at (2,2). */
const block = () => img((x, y) => x >= 2 && x < 6 && y >= 2 && y < 6 ? [250, 250, 250, 255] : [0, 0, 0, 0]);
const solid = (v: number) => img(() => [v, v, v, 255]);
const raw = (b: Buffer) => sharp(b).ensureAlpha().raw().toBuffer();
const at = (r: Buffer, x: number, y: number) => Array.from(r.subarray((y * W + x) * 4, (y * W + x) * 4 + 4));

it('overlayComposite scales then moves the block, clips at the edges, and leaves the original spot as source', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'rp-')); roots.push(dir);
  writeFileSync(join(dir, 'src.png'), await solid(20)); writeFileSync(join(dir, 'ex.png'), await block());
  const out = await raw(await overlayComposite(join(dir, 'src.png'), join(dir, 'ex.png'), [], { dx: 10, dy: 5, scale: 2 }));
  // block (2..5) scaled x2 -> (4..11), moved -> x 14..21, y 9..16
  expect(at(out, 16, 11)[0]).toBeGreaterThan(240); expect(at(out, 19, 14)[0]).toBeGreaterThan(240);
  expect(at(out, 24, 16)).toEqual([20, 20, 20, 255]); expect(at(out, 11, 9)).toEqual([20, 20, 20, 255]);
  expect(at(out, 2, 2)).toEqual([20, 20, 20, 255]);
  const clipped = await raw(await overlayComposite(join(dir, 'src.png'), join(dir, 'ex.png'), [], { dx: -3, dy: 0, scale: 1 }));
  expect(at(clipped, 0, 2)).toEqual([250, 250, 250, 255]); expect(at(clipped, 3, 2)).toEqual([20, 20, 20, 255]);
  const gone = await raw(await overlayComposite(join(dir, 'src.png'), join(dir, 'ex.png'), [], { dx: 500, dy: 0, scale: 1 }));
  expect(at(gone, 2, 2)).toEqual([20, 20, 20, 255]);
});

it('drag maths keeps aspect ratio and the opposite corner, and transform round-trips', () => {
  const bbox = { x: 2, y: 2, w: 4, h: 4 };
  expect(dragBox({ x: 10, y: 10, w: 20, h: 10 }, 'se', 10, 99, 1, 100)).toEqual({ x: 10, y: 10, w: 30, h: 15 });
  expect(dragBox({ x: 10, y: 10, w: 20, h: 10 }, 'nw', 10, 0, 1, 100)).toEqual({ x: 20, y: 15, w: 10, h: 5 });
  const t = { dx: 10, dy: 5, scale: 2 };
  expect(transformOf(bbox, boxOf(bbox, t))).toEqual(t);
});

function fixture() {
  const root = mkdtempSync(join(tmpdir(), 'rp-route-')); roots.push(root);
  const dir = join(root, 'comic_src/000_test'); mkdirSync(dir, { recursive: true });
  const panels = panelsTemplate('scene.md');
  panels.panels = [{ ...panels.panels[0], width: 10, height: 10, row: 0, column: 0, characters: [{ character: 'Ailan', action: 'a', mood: 'm', dialogue: '' }] }];
  writeFileSync(join(dir, 'panels.json'), JSON.stringify(panels));
  const sheet = join(root, 'agent_docs/comic_notes/reference_images', characterReference('Ailan')?.sheet ?? '');
  if (characterReference('Ailan')) { mkdirSync(dirname(sheet), { recursive: true }); writeFileSync(sheet, 'x'); }
  writeFileSync(join(dir, 'status.json'), JSON.stringify({ stage: 5, completed: [3, 4], accepted: { '3': [0], '4': [0] } }));
  const codex = { runNonInteractive: async (_d: string, prompt: string) => { writeFileSync(/Store the result as a PNG in (.+)\./.exec(prompt)![1], await block()); return { exitCode: 0, output: '' }; }, runInteractive: async () => { throw new Error('no'); } } as unknown as Codex;
  return { dir, jobs: new EditorJobs(root, withPreparedPrompt(codex)) };
}
async function seeded() {
  const f = fixture();
  writeFileSync(join(f.dir, '00_background.png'), await solid(20));
  writeFileSync(join(f.dir, '00_character_ailan_onepass.png'), await solid(200));
  writeFileSync(join(f.dir, '00_character.json'), JSON.stringify({ characters: [{ layerOrder: 0, drawRegion: { x: 1, y: 2, w: 3, h: 4 }, prompt: '', stage: 'render' }] }));
  return f;
}
type F = Awaited<ReturnType<typeof seeded>>;
const form = (extra = '') => `panel=1&character=0${extra}`;
const render = (f: F) => String(routeActions(f.jobs, 'GET', '/comics/000_test?panel=1&stage=5&character=ailan').body);
const extract = async (f: F) => {
  expect(routeActions(f.jobs, 'POST', '/comics/000_test/character-extract', form()).status).toBe(303);
  await expect.poll(() => f.jobs.get('000_test').state, { timeout: 15000 }).not.toBe('running');
  await settle(f.jobs, '000_test');
};
const save = (f: F, extra: string) => routeCropAction(f.jobs, 'POST', '/comics/000_test/character-reposition', form(extra));

it('Render page offers Reposition Character only once extracted; the editor starts at the saved transform', async () => {
  const f = await seeded();
  expect(render(f)).not.toContain('Reposition Character');
  await extract(f);
  expect(render(f)).toContain('Reposition Character');
  expect((await save(f, '&dx=10&dy=5&scale=2'))?.status).toBe(303);
  const view = await routeCropAction(f.jobs, 'GET', '/comics/000_test/character-reposition?panel=1&character=0');
  const html = String(view?.body);
  expect(view?.status).toBe(200);
  expect(html).toContain('data-rp-box'); expect(html).toContain('name="dx" type="number" step="1" value="10"'); expect(html).toContain('name="scale" type="number" step="0.01" value="2"'); expect(html).toContain('data-bbox="2,2,4,4"');
});

it('saving stores the transform, rebuilds the overlay, never touches the extracted file, and Accept approves the overlay', async () => {
  const f = await seeded(); await extract(f);
  const extractedBefore = readFileSync(join(f.dir, extractedImageName(0, 'Ailan'))), overlayBefore = readFileSync(join(f.dir, overlayImageName(0, 'Ailan')));
  const res = await save(f, '&dx=10&dy=5&scale=2');
  expect(res?.status).toBe(303); expect(res?.location).toContain('character=ailan');
  expect(readCharacterRecord(f.dir, 0, 1).characters[0].transform).toEqual({ dx: 10, dy: 5, scale: 2 });
  expect(readFileSync(join(f.dir, extractedImageName(0, 'Ailan'))).equals(extractedBefore)).toBe(true);
  const overlay = readFileSync(join(f.dir, overlayImageName(0, 'Ailan')));
  expect(overlay.equals(overlayBefore)).toBe(false);
  expect((await sharp(overlay).metadata()).width).toBe(W);
  expect(render(f)).toContain('00_character_ailan_overlay.png');
  routeActions(f.jobs, 'POST', '/comics/000_test/character-image-accept', form());
  expect(readCharacterRecord(f.dir, 0, 1).characters[0].approvedImage).toBe(overlayImageName(0, 'Ailan'));
});

it('invalid transforms and non-extracted characters are rejected without changes', async () => {
  const f = await seeded();
  expect((await save(f, '&dx=1&dy=1&scale=2'))?.status).toBe(409);
  await extract(f);
  const before = readFileSync(join(f.dir, overlayImageName(0, 'Ailan')));
  for (const bad of ['&dx=a&dy=1&scale=2', '&dx=1&dy=1&scale=0', '&dx=1&dy=1&scale=99', '&dx=1&dy=1']) expect((await save(f, bad))?.status).toBe(400);
  expect(readFileSync(join(f.dir, overlayImageName(0, 'Ailan'))).equals(before)).toBe(true);
  expect(readCharacterRecord(f.dir, 0, 1).characters[0].transform).toBeUndefined();
});

it('a new extraction or one-pass re-render resets the transform', async () => {
  const f = await seeded(); await extract(f);
  const plain = readFileSync(join(f.dir, overlayImageName(0, 'Ailan')));
  await save(f, '&dx=10&dy=5&scale=2');
  expect(readFileSync(join(f.dir, overlayImageName(0, 'Ailan'))).equals(plain)).toBe(false);
  await extract(f);
  expect(readCharacterRecord(f.dir, 0, 1).characters[0].transform).toBeUndefined();
  expect(readFileSync(join(f.dir, overlayImageName(0, 'Ailan'))).equals(plain)).toBe(true);
  await save(f, '&dx=10&dy=5&scale=2');
  routeActions(f.jobs, 'POST', '/comics/000_test/character-render', form());
  await expect.poll(() => f.jobs.get('000_test').state, { timeout: 15000 }).not.toBe('running');
  await settle(f.jobs, '000_test');
  expect(readCharacterRecord(f.dir, 0, 1).characters[0].transform).toBeUndefined();
});
