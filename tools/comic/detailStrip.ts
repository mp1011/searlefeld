import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import sharp from 'sharp';
import { fileDigest, writeFileAtomic } from './fsutil';
import { loadPanels } from './panels';
import { effectiveBackgroundName } from './adjustedBackground';
import { characterFileName } from './stages/character';
import {
  defaultComicLayout, FULL_BACKGROUND_FILE, FULL_BACKGROUND_LAYOUT_FILE, panelRect,
  readComicLayout, renderComicStitch, type FullBackgroundLayout, type Rect,
} from './stages/stitch';

export const FULL_DETAIL_ARTIFACT = 'full_detail.png';
export const ALL_CHARACTERS_ARTIFACT = 'all_characters.png';
export const detailInputFiles = (): string[] => [FULL_DETAIL_ARTIFACT, ALL_CHARACTERS_ARTIFACT, FULL_BACKGROUND_FILE, FULL_BACKGROUND_LAYOUT_FILE];

export function detailArtworkName(dir: string): string | undefined {
  return [FULL_DETAIL_ARTIFACT, ALL_CHARACTERS_ARTIFACT].find(name => existsSync(join(dir, name)));
}

export const sharedArtworkPath = (dir: string): string => join(dir, detailArtworkName(dir) ?? FULL_BACKGROUND_FILE);

/** Guard async image preparation against an overlapping panel save or full-background stitch. */
export function watchArtwork(dir: string, names: string[]): () => void {
  const digest = (name: string) => {
    const path = join(dir, name);
    return existsSync(path) ? fileDigest(path) : undefined;
  };
  const before = names.map(digest);
  return () => {
    if (names.some((name, i) => digest(name) !== before[i])) throw new Error('Comic artwork or layout changed while saving. Retry.');
  };
}

export async function assertCanvas(image: Buffer | string, layout: FullBackgroundLayout): Promise<void> {
  const { width, height } = await sharp(image).metadata();
  if (width !== layout.width || height !== layout.height) throw new Error('Shared artwork does not match the saved full comic layout.');
}

/** Copy RGBA rows directly so transparent pixels replace the old pixels too. */
export async function replaceRegions(canvas: Buffer | string, layers: { input: Buffer; rect: Rect }[]): Promise<Buffer> {
  const { data, info } = await sharp(canvas).toColourspace('srgb').ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  for (const { input, rect } of layers) {
    const region = await sharp(input).toColourspace('srgb').ensureAlpha().raw().toBuffer();
    const rowBytes = rect.width * info.channels;
    for (let row = 0; row < rect.height; row++) {
      const offset = ((rect.top + row) * info.width + rect.left) * info.channels;
      region.copy(data, offset, row * rowBytes, (row + 1) * rowBytes);
    }
  }
  return sharp(data, { raw: info }).png().toBuffer();
}

export const fitRegion = (source: Buffer | string, rect: Rect): Promise<Buffer> =>
  sharp(source).resize(rect.width, rect.height, { fit: 'fill' }).png().toBuffer();

const regionPixels = (source: Buffer | string, rect: Rect) =>
  sharp(source).extract(rect).toColourspace('srgb').ensureAlpha().raw().toBuffer();

async function savedPanelLayers(dir: string, layout: FullBackgroundLayout, skip?: number) {
  const layers: { input: Buffer; rect: Rect }[] = [];
  const sources = layout.panels.map((_, i) => join(dir, characterFileName(i)));
  for (const [i, panel] of layout.panels.entries()) {
    if (i === skip || !existsSync(sources[i])) continue;
    const rect = panelRect(panel);
    layers.push({ input: await fitRegion(sources[i], rect), rect });
  }
  return layers;
}

async function differsFromBackground(background: Buffer | string, { input, rect }: { input: Buffer; rect: Rect }): Promise<boolean> {
  const [art, clean] = await Promise.all([
    sharp(input).toColourspace('srgb').ensureAlpha().raw().toBuffer(),
    regionPixels(background, rect),
  ]);
  return !art.equals(clean);
}

export async function readSharedArtwork(dir: string, layout: FullBackgroundLayout): Promise<Buffer> {
  const base = readFileSync(sharedArtworkPath(dir));
  await assertCanvas(base, layout);
  if (detailArtworkName(dir)) return base;
  const layers = await savedPanelLayers(dir, layout);
  return layers.length ? replaceRegions(base, layers) : base;
}

/** Prepare the shared update before publishing a panel scene. Older workspaces can gain a strip at their first stitch. */
export async function preparePanelDetail(dir: string, i: number, image: Buffer): Promise<() => void> {
  const info = loadPanels(readFileSync(join(dir, 'panels.json'), 'utf8'));
  const check = watchArtwork(dir, ['panels.json', ...detailInputFiles(), ...info.panels.map((_, j) => characterFileName(j))]);
  const base = sharedArtworkPath(dir);
  if (!existsSync(base)) return check;
  const layout = readComicLayout(dir, info.panels);
  await assertCanvas(base, layout);
  const hasDetail = detailArtworkName(dir) !== undefined;
  const layers = hasDetail ? [] : await savedPanelLayers(dir, layout, i);
  const rect = panelRect(layout.panels[i]);
  layers.push({ input: await fitRegion(image, rect), rect });
  if (!hasDetail && !(await Promise.all(layers.map(layer => differsFromBackground(base, layer)))).some(Boolean)) return check;
  const detail = await replaceRegions(base, layers);
  return () => {
    check();
    writeFileAtomic(join(dir, FULL_DETAIL_ARTIFACT), detail);
  };
}

/** Rebase speech-free panel regions on the new background and preserve its gutters. */
export async function stitchFullBackground(dir: string): Promise<void> {
  const { panels } = loadPanels(readFileSync(join(dir, 'panels.json'), 'utf8'));
  const backgrounds = panels.map((_, i) => effectiveBackgroundName(dir, i));
  const check = watchArtwork(dir, ['panels.json', ...detailInputFiles(), ...backgrounds, ...panels.map((_, i) => characterFileName(i))]);
  const layout = defaultComicLayout(panels);
  const oldBackground = join(dir, FULL_BACKGROUND_FILE);
  const oldDetail = detailArtworkName(dir);
  const background = await renderComicStitch(dir, panels, layout, (_, i) => backgrounds[i]);
  const layers = [];
  if (oldDetail) {
    const oldLayout = readComicLayout(dir, panels, true);
    const source = join(dir, oldDetail);
    await assertCanvas(source, oldLayout);
    for (const [i, p] of oldLayout.panels.slice(0, panels.length).entries()) {
      const before = panelRect(p);
      if (existsSync(oldBackground)) {
        const [art, clean] = await Promise.all([regionPixels(source, before), regionPixels(oldBackground, before)]);
        if (art.equals(clean)) continue;
      }
      const rect = panelRect(layout.panels[i]);
      const crop = await sharp(source).extract(before).png().toBuffer();
      layers.push({ input: await fitRegion(crop, rect), rect });
    }
  } else {
    for (const layer of await savedPanelLayers(dir, layout)) {
      if (await differsFromBackground(background, layer)) layers.push(layer);
    }
  }
  const detail = oldDetail || layers.length ? await replaceRegions(background, layers) : undefined;
  check();
  if (backgrounds.some((name, i) => name !== effectiveBackgroundName(dir, i))) {
    throw new Error('Accepted backgrounds changed during stitching. Retry.');
  }
  layout.backgroundDigests = backgrounds.map(name => fileDigest(join(dir, name)));
  writeFileAtomic(oldBackground, background);
  writeFileAtomic(join(dir, FULL_BACKGROUND_LAYOUT_FILE), JSON.stringify(layout, null, 2) + '\n');
  if (detail) writeFileAtomic(join(dir, FULL_DETAIL_ARTIFACT), detail);
}
