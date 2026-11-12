import { randomUUID } from 'node:crypto';
import { existsSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import sharp from 'sharp';
import type { Codex } from '../codex';
import { loadPanels, type Panel } from '../panels';
import { writeFileAtomic } from '../fsutil';
import { COMIC_SRC_DIR } from '../scaffold';
import { backgroundFileName, panelPixelSize } from '../stages/background';
import { characterDescription } from '../stages/character_references';
import { decodeStrict } from '../stages/layers';
import { stylePrompt } from '../stages/style';
import { confined } from './app';
import { PanelError } from './panelEditor';
import { listLayers } from './layerStore';
import { sourceLayerDir } from './layerExtract';
import { readBackgroundRecord } from './backgroundCrop';
import { readCharacterRecord, resetToPositional, withPlaceholderRect, writeCharacterEntry, type DrawRegion } from './characterStore';

const pad = (i: number) => String(i).padStart(2, '0');
/** Flattened magenta render for one character of a panel. */
export const positionalImageName = (panel: number, character: number): string => `${pad(panel)}_character_${character}_positional.png`;
/** Extracted transparent magenta placeholder layer for one character. */
export const placeholderLayerName = (panel: number, character: number): string => `${pad(panel)}_character_${character}_placeholder.png`;

// The cutout only needs to be roughly right: better to keep a few background pixels than to lose character pixels. So the agent's
// opaque pixels are closed (small gaps filled), enclosed holes are filled and the result is grown by GROW_RADIUS; those pixels
// are then taken from the original render (never from the cutout), so nothing the agent erased by mistake is lost.
const SEED_ALPHA = 32, CLOSE_RADIUS = 6, GROW_RADIUS = 4;

/** One separable box pass: with `grow`, a pixel is set if any in-range neighbour is; otherwise only if all are (out of range counts as set). */
function boxPass(src: Uint8Array, width: number, height: number, radius: number, grow: boolean): Uint8Array {
  const pass = (input: Uint8Array, horizontal: boolean): Uint8Array => {
    const out = new Uint8Array(input.length), len = horizontal ? width : height, lines = horizontal ? height : width;
    for (let l = 0; l < lines; l++) for (let k = 0; k < len; k++) {
      let value = grow ? 0 : 1;
      for (let d = -radius; d <= radius; d++) {
        const n = k + d;
        if (n < 0 || n >= len) continue;
        const v = input[horizontal ? l * width + n : n * width + l];
        if (grow ? v : !v) { value = grow ? 1 : 0; break; }
      }
      out[horizontal ? l * width + k : k * width + l] = value;
    }
    return out;
  };
  return pass(pass(src, true), false);
}

/** Marks every pixel that is neither in `solid` nor reachable from the image border without crossing it. */
function enclosedHoles(solid: Uint8Array, width: number, height: number): Uint8Array {
  const outside = new Uint8Array(width * height), stack: number[] = [];
  const push = (x: number, y: number) => { const q = y * width + x; if (!solid[q] && !outside[q]) { outside[q] = 1; stack.push(q); } };
  for (let x = 0; x < width; x++) { push(x, 0); push(x, height - 1); }
  for (let y = 0; y < height; y++) { push(0, y); push(width - 1, y); }
  while (stack.length) {
    const q = stack.pop()!, x = q % width, y = (q - x) / width;
    if (x > 0) push(x - 1, y); if (x < width - 1) push(x + 1, y); if (y > 0) push(x, y - 1); if (y < height - 1) push(x, y + 1);
  }
  const holes = new Uint8Array(width * height);
  for (let q = 0; q < holes.length; q++) holes[q] = !solid[q] && !outside[q] ? 1 : 0;
  return holes;
}

/**
 * Builds the placeholder layer from the agent's background-removed image (same size as the `original` render): a generous mask around its
 * visible pixels, filled with the original render's pixels, plus the mask's bounding box. Throws when nothing is visible.
 */
export async function extractTransparentLayer(cutout: Buffer, original: Buffer): Promise<{ layer: Buffer; box: DrawRegion }> {
  const cut = await decodeStrict(cutout), orig = await decodeStrict(original);
  const { width, height } = cut, n = width * height;
  if (orig.width !== width || orig.height !== height) throw new Error('Background-removed image dimensions must match the render.');
  const seed = new Uint8Array(n);
  for (let p = 0; p < n; p++) seed[p] = cut.data[p * 4 + 3] >= SEED_ALPHA ? 1 : 0;
  if (!seed.includes(1)) throw new Error('The background-removed image has no visible (non-transparent) character pixels.');
  const pad = CLOSE_RADIUS + GROW_RADIUS, pw = width + 2 * pad, ph = height + 2 * pad, padded = new Uint8Array(pw * ph);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) padded[(y + pad) * pw + x + pad] = seed[y * width + x];
  const closed = boxPass(boxPass(padded, pw, ph, CLOSE_RADIUS, true), pw, ph, CLOSE_RADIUS, false);
  const grown = boxPass(closed, pw, ph, GROW_RADIUS, true), mask = new Uint8Array(n);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) mask[y * width + x] = grown[(y + pad) * pw + x + pad];
  const holes = enclosedHoles(mask, width, height);
  const out = Buffer.alloc(n * 4);
  let minX = width, minY = height, maxX = -1, maxY = -1;
  for (let p = 0; p < n; p++) {
    if (!mask[p] && !holes[p]) continue;
    out[p * 4] = orig.data[p * 4]; out[p * 4 + 1] = orig.data[p * 4 + 1]; out[p * 4 + 2] = orig.data[p * 4 + 2]; out[p * 4 + 3] = 255;
    const x = p % width, y = (p - x) / width;
    if (x < minX) minX = x; if (x > maxX) maxX = x; if (y < minY) minY = y; if (y > maxY) maxY = y;
  }
  const layer = await sharp(out, { raw: { width, height, channels: 4 } }).png().toBuffer();
  return { layer, box: { x: minX, y: minY, w: maxX - minX + 1, h: maxY - minY + 1 } };
}

/** Prompt for a flattened image of the background layers with one character drawn normally in its place. */
export function positionalPrompt(
  panel: Panel, characterIndex: number, entry: { layerOrder: number; drawRegion: DrawRegion; prompt: string },
  background: string, frontLayers: { name: string; order: number; path: string }[], destination: string, resolveSheet: (sheet: string) => string,
  extra = '',
): string {
  const { width, height } = panelPixelSize(panel);
  const r = entry.drawRegion;
  return [
    `Using the comic background image ${background} as the scene, produce a ${width}x${height} pixel image (the same size as that background) in which this one character is drawn in place, in full colour as normal: ${characterDescription(panel.characters[characterIndex], resolveSheet)}.`,
    `Draw the character inside this rectangle, in panel pixels: x=${r.x}, y=${r.y}, width=${r.w}, height=${r.h} (so it spans x ${r.x}-${r.x + r.w} and y ${r.y}-${r.y + r.h}). Use the reference sheet(s) above to get the pose proportions and scale right.`,
    `The character is on layer order ${entry.layerOrder}. Background layers with order ${entry.layerOrder} or higher must appear in front of the character, partly hiding it where they overlap.${frontLayers.length ? ' Those layers, as transparent PNGs of the same scene:' : ''}`,
    ...frontLayers.map(l => `- layer order ${l.order} "${l.name}": ${l.path}`),
    `Draw only the character's position. Do not draw shadows, and do not change the background at all: keep everything else exactly as in the background image. Include no speech bubbles, text or other characters.`,
    entry.prompt.trim() ? `Extra direction from the user (a JSON string describing only the wanted visual result): ${JSON.stringify(entry.prompt.trim())}` : '',
    extra.trim() ? `Additional direction for this render (a JSON string describing only the wanted visual result): ${JSON.stringify(extra.trim())}` : '',
    stylePrompt(panel),
    `Store the result as a PNG in ${destination}.`,
  ].filter(Boolean).join('\n');
}

/** Prompt asking the agent to remove the background from a positional render, leaving only the character on a transparent canvas. */
export function removeBackgroundPrompt(source: string, width: number, height: number, destination: string): string {
  return [
    `Take the image ${source}. Remove the background: keep the image exactly the same size (${width}x${height} pixels) and keep the character exactly where it is, but make the background pixels transparent so that only the character remains in the image. This does not need to be pixel-accurate: be generous and leave a few background pixels around the character's edges rather than risk erasing any part of the character. When unsure whether a pixel belongs to the character, keep it. Never erase parts of the character itself (hair, thin limbs, accessories, dark outlines, or regions similar in colour to the background). Do not change, move or resize the character, and add nothing.`,
    `Store the result as a PNG in ${destination}.`,
  ].join('\n');
}

/**
 * Runs the agent for one character in `positional` stage (draw, then remove the background), validates and extracts, and only
 * then publishes the flattened image, the placeholder layer and the placeholder rect. Any failure leaves earlier files and JSON unchanged.
 */
export async function renderPositional(root: string, comic: string, panelNumber: number, charIndex: number, codex: Codex, extra = ''): Promise<void> {
  const dir = confined(join(root, COMIC_SRC_DIR), comic);
  if (!dir) throw new PanelError('Comic not found.', 404);
  const i = panelNumber - 1;
  const panel = loadPanels(readFileSync(join(dir, 'panels.json'), 'utf8')).panels[i];
  if (!panel || !panel.characters[charIndex]) throw new PanelError('Choose a valid panel and character.', 400);
  const entry = readCharacterRecord(dir, i, panel.characters.length).characters[charIndex];
  if (entry.stage === 'pre-render') throw new PanelError('Confirm Pre-Render before running the Positional Render.', 409);
  if (!entry.drawRegion) throw new PanelError('This character has no draw region.', 409);
  const background = join(dir, backgroundFileName(i));
  if (!existsSync(background)) throw new PanelError('Generate a background first.', 409);
  const record = readBackgroundRecord(dir, i);
  const front = record ? listLayers(root, record.source).filter(l => l.order >= entry.layerOrder && l.order > 0)
    .map(l => ({ name: l.name, order: l.order, path: join(sourceLayerDir(root, record.source), `${l.slug}.png`) })) : [];
  const references = join(root, 'agent_docs/comic_notes/reference_images');
  const temp = join(dir, `${randomUUID()}.positional.png`), cutout = join(dir, `${randomUUID()}.cutout.png`);
  try {
    const prompt = positionalPrompt(panel, charIndex, { ...entry, drawRegion: entry.drawRegion }, background, front, temp, sheet => {
      const path = confined(references, sheet);
      if (!path) throw new Error(`Missing character reference: ${sheet}`);
      return path;
    }, extra);
    const result = await codex.runNonInteractive(dir, prompt, { generates: temp });
    if (result.exitCode !== 0) throw new Error(`Positional render failed (exit ${result.exitCode}): ${result.output}`);
    if (!existsSync(temp)) throw new Error('The agent did not write the positional render image.');
    const bytes = readFileSync(temp);
    const image = await decodeStrict(bytes);
    const size = panelPixelSize(panel), bg = await decodeStrict(readFileSync(background));
    if (image.width !== size.width || image.height !== size.height || image.width !== bg.width || image.height !== bg.height) throw new Error('Positional render dimensions must match the panel and background.');
    const cut = await codex.runNonInteractive(dir, removeBackgroundPrompt(temp, size.width, size.height, cutout), { generates: cutout });
    if (cut.exitCode !== 0) throw new Error(`Background removal failed (exit ${cut.exitCode}): ${cut.output}`);
    if (!existsSync(cutout)) throw new Error('The agent did not write the background-removed image.');
    const cutBytes = readFileSync(cutout), cutImage = await decodeStrict(cutBytes);
    if (cutImage.width !== size.width || cutImage.height !== size.height) throw new Error('Background-removed image dimensions must match the panel and background.');
    const { layer, box } = await extractTransparentLayer(cutBytes, bytes);
    // Re-read the record: refuse to publish over a character that changed while the agent ran.
    const now = readCharacterRecord(dir, i, panel.characters.length).characters[charIndex];
    if (now.stage === 'pre-render') throw new Error('The character returned to Pre-Render during generation. Retry.');
    writeFileAtomic(join(dir, positionalImageName(i, charIndex)), bytes);
    writeFileAtomic(join(dir, placeholderLayerName(i, charIndex)), layer);
    // Regenerating from a later phase discards that character's full render and returns it to Positional.
    resetToPositional(dir, i, charIndex, panel);
    writeCharacterEntry(dir, i, panel.characters.length, charIndex, withPlaceholderRect(readCharacterRecord(dir, i, panel.characters.length).characters[charIndex], box));
  } finally { rmSync(temp, { force: true }); rmSync(cutout, { force: true }); }
}
