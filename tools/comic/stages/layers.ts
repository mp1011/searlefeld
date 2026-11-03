import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import sharp from 'sharp';

/** Flat background colour Codex is asked to draw characters on; absent from the cast and references. */
export const KEY_COLOR = { r: 255, g: 0, b: 255 };
export const KEY_COLOR_HEX = '#FF00FF';

// Colour distance from the key at or below which a pixel is fully transparent / at or above which it is opaque.
const CLEAR_BELOW = 40;
const OPAQUE_ABOVE = 200;

/** Replaces the key colour with transparency, softening and despilling anti-aliased edges. */
export async function keyToAlpha(input: Buffer): Promise<Buffer> {
  const { data, info } = await sharp(input).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  const out = Buffer.from(data);
  const key = [KEY_COLOR.r, KEY_COLOR.g, KEY_COLOR.b];
  for (let i = 0; i < out.length; i += 4) {
    if (out[i + 3] === 0) continue; // already transparent (e.g. a layer being re-keyed after a tweak)
    const dist = Math.hypot(out[i] - key[0], out[i + 1] - key[1], out[i + 2] - key[2]);
    const coverage = Math.min(1, Math.max(0, (dist - CLEAR_BELOW) / (OPAQUE_ABOVE - CLEAR_BELOW)));
    if (coverage === 0) {
      out[i] = out[i + 1] = out[i + 2] = out[i + 3] = 0;
      continue;
    }
    // The edge pixel is coverage*foreground + (1-coverage)*key; solve for the foreground.
    for (let c = 0; c < 3; c++) {
      out[i + c] = Math.round(Math.min(255, Math.max(0, (out[i + c] - (1 - coverage) * key[c]) / coverage)));
    }
    out[i + 3] = Math.round(out[i + 3] * coverage);
  }
  return sharp(out, { raw: { width: info.width, height: info.height, channels: 4 } }).png().toBuffer();
}

/** Alpha-composites the layer over the background; pixels where the layer is transparent are unchanged. */
export async function overlay(background: Buffer, layer: Buffer): Promise<Buffer> {
  const { width, height } = await sharp(background).metadata();
  const fitted = await sharp(layer).resize(width, height, { fit: 'fill' }).png().toBuffer();
  return sharp(background).composite([{ input: fitted }]).png().toBuffer();
}

/**
 * Draws the background back over the composite wherever the greyscale mask is white
 * (partial grey = partial coverage); elsewhere the composite is unchanged.
 */
export async function applyForegroundMask(composite: Buffer, background: Buffer, mask: Buffer): Promise<Buffer> {
  const { width, height } = await sharp(composite).metadata();
  const alpha = await sharp(mask).resize(width, height, { fit: 'fill' }).greyscale().extractChannel(0).raw().toBuffer();
  const rgb = await sharp(background).resize(width, height, { fit: 'fill' }).removeAlpha().raw().toBuffer();
  const cutout = await sharp(rgb, { raw: { width: width!, height: height!, channels: 3 } })
    .joinChannel(alpha, { raw: { width: width!, height: height!, channels: 1 } })
    .png().toBuffer();
  return sharp(composite).composite([{ input: cutout }]).png().toBuffer();
}

/** A fully transparent PNG the size of the given image. */
export async function transparentLike(image: Buffer): Promise<Buffer> {
  const { width, height } = await sharp(image).metadata();
  return sharp({ create: { width: width!, height: height!, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } } }).png().toBuffer();
}

/** Keys the character layer file in place, then writes background + layer to the composite path. */
export async function keyAndComposite(
  layerPath: string, backgroundPath: string, compositePath: string, maskPath?: string,
): Promise<void> {
  writeFileSync(layerPath, await keyToAlpha(readFileSync(layerPath)));
  await composite(layerPath, backgroundPath, compositePath, maskPath);
}

/** Writes background + (already keyed) layer, then the foreground mask over it if the mask file exists. */
export async function composite(
  layerPath: string, backgroundPath: string, compositePath: string, maskPath?: string,
): Promise<void> {
  const background = readFileSync(backgroundPath);
  let result = await overlay(background, readFileSync(layerPath));
  if (maskPath && existsSync(maskPath)) result = await applyForegroundMask(result, background, readFileSync(maskPath));
  writeFileSync(compositePath, result);
}

/** Decodes a PNG without resizing, orientation correction, profile transform, palette expansion or bit-depth reduction. */
export async function decodeStrict(bytes: Buffer) {
  const m = await sharp(bytes).metadata();
  if (m.format !== 'png' || m.space !== 'srgb' || m.depth !== 'uchar' ||
      ![3, 4].includes(m.channels as number) || m.isPalette || m.icc ||
      (m.bitsPerSample !== undefined && m.bitsPerSample !== 8) ||
      (m.pages ?? 1) !== 1 || (m.orientation ?? 1) !== 1) {
    throw new Error('Only single-frame, unrotated, unprofiled 8-bit RGB/RGBA PNG inputs are supported');
  }
  const { data, info } = await sharp(bytes).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  if (info.channels !== 4) throw new Error('Unsupported decoded pixel representation');
  return { data, width: info.width, height: info.height };
}
