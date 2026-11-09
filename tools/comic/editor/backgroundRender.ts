import { existsSync } from 'node:fs';
import { writeFile } from 'node:fs/promises';
import sharp from 'sharp';
import { PanelError } from './panelEditor';
import type { CropRegion } from './cropMath';

/** Largest blur (gaussian sigma, in source pixels) the slider offers. */
export const MAX_BLUR = 20;

export interface BlurLayer { slug: string; order: number; path: string }

/** Parses and validates blur amounts: every slug must be known (or the base key) and every value a finite number in 0..MAX_BLUR. */
export function validateBlur(values: Record<string, unknown>, knownSlugs: string[]): Record<string, number> {
  const out: Record<string, number> = {};
  for (const [slug, raw] of Object.entries(values)) {
    if (slug !== BASE_KEY && !knownSlugs.includes(slug)) throw new PanelError(`Unknown layer "${slug}".`, 400);
    const text = typeof raw === 'string' ? raw.trim() : raw;
    const value = typeof text === 'number' ? text : text === '' ? NaN : Number(text);
    if (!Number.isFinite(value) || value < 0 || value > MAX_BLUR) throw new PanelError(`Blur for "${slug}" must be a number from 0 to ${MAX_BLUR}.`, 400);
    out[slug] = value;
  }
  return out;
}

/** Blur key for the source image itself (layer 0). Not a valid layer slug, so it can never clash with one. */
export const BASE_KEY = '_base';

/**
 * Renders the panel-sized background PNG: blurs the source (layer 0) and each layer, draws the layers in ascending
 * order over the blurred source, then crops and scales. With no blur anywhere this is exactly the plain crop. No AI involved.
 */
export async function renderBackgroundBuffer(
  sourcePath: string, region: CropRegion, target: { width: number; height: number },
  layers: BlurLayer[], blur: Record<string, unknown>,
): Promise<Buffer> {
  const amount = (slug: string) => { const v = Number(blur[slug]); return Number.isFinite(v) && v > 0 ? Math.min(v, MAX_BLUR) : 0; };
  const used = layers.filter(l => existsSync(l.path)).sort((a, b) => a.order - b.order);
  const baseSigma = amount(BASE_KEY);
  if (!baseSigma && !used.some(l => amount(l.slug) > 0)) {
    return sharp(sourcePath).extract({ left: region.x, top: region.y, width: region.width, height: region.height }).resize(target.width, target.height, { fit: 'fill' }).png().toBuffer();
  }
  // libvips needs sigma >= 0.3; the slider's 0 is handled as "untouched".
  let baseImage = sharp(sourcePath).ensureAlpha();
  if (baseSigma > 0) baseImage = baseImage.blur(Math.max(baseSigma, 0.3));
  const base = await baseImage.png().toBuffer();
  const { width, height } = await sharp(base).metadata();
  const overlays = [];
  for (const layer of used) {
    const sigma = amount(layer.slug);
    let image = sharp(layer.path).ensureAlpha().resize(width, height, { fit: 'fill' });
    if (sigma > 0) image = image.blur(Math.max(sigma, 0.3));
    overlays.push({ input: await image.png().toBuffer() });
  }
  const flat = await sharp(base).composite(overlays).png().toBuffer();
  return sharp(flat).extract({ left: region.x, top: region.y, width: region.width, height: region.height })
    .resize(target.width, target.height, { fit: 'fill' }).png().toBuffer();
}

export async function renderBackground(
  sourcePath: string, region: CropRegion, target: { width: number; height: number },
  layers: BlurLayer[], blur: Record<string, unknown>, destination: string,
): Promise<void> {
  await writeFile(destination, await renderBackgroundBuffer(sourcePath, region, target, layers, blur));
}
