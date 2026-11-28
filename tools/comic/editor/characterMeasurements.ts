import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import sharp, { type OverlayOptions } from 'sharp';
import { writeFileAtomic } from '../fsutil';
import { readMeasure } from '../measureStore';
import { loadPanels } from '../panels';
import { panelPixelSize } from '../stages/background';
import { FULL_BACKGROUND_FILE, FULL_BACKGROUND_LAYOUT_FILE, type FullBackgroundLayout } from '../stages/stitch';
import { silhouettePath } from '../characterSizes';
import { splitMeasurable } from './characterMeasure';

export const CHARACTER_MEASUREMENTS_FILE = 'character_measurements.png';
const TINT = { r: 255, g: 0, b: 200 };

/**
 * Rebuilds `character_measurements.png` from the clean `full_background.png` and every panel's saved
 * placement (panel pixels, translated by the saved panel rectangle). Returns false when there is no
 * full background or layout yet, in which case nothing is written.
 */
export async function renderCharacterMeasurements(root: string, comicDir: string): Promise<boolean> {
  const backgroundPath = join(comicDir, FULL_BACKGROUND_FILE), layoutPath = join(comicDir, FULL_BACKGROUND_LAYOUT_FILE);
  if (!existsSync(backgroundPath) || !existsSync(layoutPath)) return false;
  const layout = JSON.parse(readFileSync(layoutPath, 'utf8')) as FullBackgroundLayout;
  const { panels } = loadPanels(readFileSync(join(comicDir, 'panels.json'), 'utf8'));
  const layers: OverlayOptions[] = [];
  for (const [index, panel] of panels.entries()) {
    const rect = layout.panels.find(p => p.panel === index + 1);
    if (!rect) continue;
    const { measurable } = splitMeasurable(root, panel.characters);
    const record = readMeasure(comicDir, index, measurable.map(m => m.name));
    if (!record) continue;
    const full = panelPixelSize(panel), sx = rect.width / full.width, sy = rect.height / full.height;
    for (const entry of record.characters) {
      const size = measurable.find(m => m.name === entry.name)?.size;
      if (!size) continue;
      const w = Math.max(1, Math.round(entry.box.w * sx)), h = Math.max(1, Math.round(entry.box.h * sy));
      const left = Math.round(entry.box.x * sx), top = Math.round(entry.box.y * sy);
      const { data } = await sharp(silhouettePath(root, size, entry.pose)).resize(w, h, { fit: 'fill' }).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
      for (let k = 0; k < data.length; k += 4) { data[k] = TINT.r; data[k + 1] = TINT.g; data[k + 2] = TINT.b; data[k + 3] = Math.round(data[k + 3] * 0.65); }
      // Clip to the panel rectangle so one panel's guide never spills into its neighbour.
      const cx = Math.max(0, -left), cy = Math.max(0, -top);
      const cw = Math.min(w, rect.width - left) - cx, ch = Math.min(h, rect.height - top) - cy;
      if (cw <= 0 || ch <= 0) continue;
      layers.push({ input: await sharp(data, { raw: { width: w, height: h, channels: 4 } }).extract({ left: cx, top: cy, width: cw, height: ch }).png().toBuffer(), left: rect.x + left + cx, top: rect.y + top + cy });
    }
  }
  const out = await sharp(readFileSync(backgroundPath)).removeAlpha().composite(layers).png().toBuffer();
  writeFileAtomic(join(comicDir, CHARACTER_MEASUREMENTS_FILE), out);
  return true;
}
