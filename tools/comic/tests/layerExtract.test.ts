import { afterEach, expect, it } from 'vitest';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import sharp from 'sharp';
import { checkLayer, failedChecks } from '../editor/layerChecks';
import { extractLiteralLayer, layerFailures, layerPaths } from '../editor/layerExtract';
import { LOCATION_DIR, type SplitRequest } from '../editor/layerSplitterView';

const roots: string[] = [];
afterEach(() => roots.splice(0).forEach(r => rmSync(r, { recursive: true, force: true })));

const W = 40, H = 30, BOX = { x: 10, y: 5, width: 20, height: 20 };
const REQUEST: SplitRequest = { source: 'apartment/room.png', ...BOX, prompt: 'keep the lamp', name: 'Lamp', order: 2 };

/** Source: a flat colour with a distinct 8x8 "object" inside the box. */
const sourcePixels = () => {
  const data = Buffer.alloc(W * H * 4);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const object = x >= 14 && x < 22 && y >= 9 && y < 17;
    data.set(object ? [200, 40, 40, 255] : [30, 90, 160, 255], (y * W + x) * 4);
  }
  return data;
};
const png = (data: Buffer, width = W, height = H) => sharp(data, { raw: { width, height, channels: 4 } }).png().toBuffer();
/** A correct layer: only the object is visible, copied from the source. */
const goodLayer = () => {
  const src = sourcePixels(), out = Buffer.alloc(W * H * 4);
  for (let y = 9; y < 17; y++) for (let x = 14; x < 22; x++) out.set(src.subarray((y * W + x) * 4, (y * W + x) * 4 + 4), (y * W + x) * 4);
  return out;
};
const empty = () => Buffer.alloc(W * H * 4);

async function fixture() {
  const root = mkdtempSync(join(tmpdir(), 'layer-extract-')); roots.push(root);
  mkdirSync(join(root, LOCATION_DIR, 'apartment'), { recursive: true });
  const source = join(root, LOCATION_DIR, 'apartment/room.png');
  writeFileSync(source, await png(sourcePixels()));
  return { root, source };
}
const failures = async (source: string, root: string, data: Buffer, width = W, height = H) => {
  const path = join(root, 'candidate.png'); writeFileSync(path, await png(data, width, height));
  return failedChecks(await checkLayer(source, path, BOX)).map(c => c.name);
};

it('passes a correct layer', async () => {
  const { root, source } = await fixture();
  expect(await failures(source, root, goodLayer())).toEqual([]);
});

it('rejects a decodable WebP layer even when its transparency and pixels are correct', async () => {
  const { source } = await fixture();
  const candidate = await sharp(await png(goodLayer())).webp({ lossless: true }).toBuffer();
  expect(await layerFailures(source, candidate, BOX)).toEqual([
    { name: 'format', passed: false, detail: 'The result must be a PNG with an alpha channel.' },
  ]);
});

it('fails a wrong-size layer on size alone', async () => {
  const { root, source } = await fixture();
  expect(await failures(source, root, Buffer.alloc(10 * 10 * 4, 255), 10, 10)).toEqual(['size']);
});

it('fails a fully transparent layer', async () => {
  const { root, source } = await fixture();
  expect(await failures(source, root, empty())).toEqual(expect.arrayContaining(['not-empty', 'matches-source']));
});

it('fails a layer with pixels outside the region', async () => {
  const { root, source } = await fixture();
  const data = goodLayer(); data.set([30, 90, 160, 255], 0); // pixel (0,0) is outside BOX
  expect(await failures(source, root, data)).toEqual(['transparent-outside']);
});

it('fails a recoloured object', async () => {
  const { root, source } = await fixture();
  const data = goodLayer();
  for (let y = 9; y < 17; y++) for (let x = 14; x < 22; x++) data.set([20, 220, 20, 255], (y * W + x) * 4);
  expect(await failures(source, root, data)).toEqual(['matches-source']);
});

const layerDir = (root: string) => layerPaths(root, REQUEST.source, REQUEST.name).dir;
const saved = (root: string) => existsSync(layerDir(root)) ? readdirSync(layerDir(root)).sort() : [];

it('with a blank prompt, takes the rectangle literally without calling the agent', async () => {
  const { root } = await fixture();
  await extractLiteralLayer(root, { ...REQUEST, prompt: '   ' });
  expect(saved(root)).toEqual(['lamp.json', 'lamp.png']);
  const { data, info } = await sharp(join(layerDir(root), 'lamp.png')).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  expect([info.width, info.height]).toEqual([W, H]);
  const src = sourcePixels();
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const i = (y * W + x) * 4, inside = x >= BOX.x && x < BOX.x + BOX.width && y >= BOX.y && y < BOX.y + BOX.height;
    expect([...data.subarray(i, i + 4)]).toEqual(inside ? [...src.subarray(i, i + 4)] : [0, 0, 0, 0]);
  }
  const record = JSON.parse(readFileSync(join(layerDir(root), 'lamp.json'), 'utf8'));
  expect(record).toMatchObject({ region: BOX, prompt: '' });
});

it('rejects a duplicate layer name for the same source', async () => {
  const { root } = await fixture();
  await extractLiteralLayer(root, { ...REQUEST, prompt: '' });
  await expect(extractLiteralLayer(root, { ...REQUEST, prompt: '', name: 'LAMP' })).rejects.toThrow(/already exists/);
});
