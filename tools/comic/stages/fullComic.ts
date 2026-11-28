import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import sharp, { type OverlayOptions } from 'sharp';
import { ALL_CHARACTERS_ARTIFACT } from '../navigation';
import { loadPanels, type Panel } from '../panels';
import { bubbleTexts, defaultBubbles, loadFont, reconcileBubbles, renderBubblesLayer, speakers } from './bubbles';
import { COMIC_HEIGHT, COMIC_WIDTH, panelPixelSize } from './background';
import { layoutPanels } from './stitch';

/** The saved bubbles, or (for a panel never lettered) the default placement; never written back to panels.json. */
function panelBubbles(panel: Panel, size: { width: number; height: number }) {
  const font = loadFont();
  if (panel.bubbles?.length) return reconcileBubbles(panel, size, font);
  return speakers(panel).length ? defaultBubbles(panel, size, font) : [];
}

/**
 * Letters every panel over `all_characters.png` at its strip rectangle and returns the PNG (the strip's exact size).
 * The artwork file is only read. Balloons live in panel pixels (panels.json) and are scaled to the rectangle.
 */
export async function renderFullComic(comicDir: string): Promise<Buffer> {
  const base = join(comicDir, ALL_CHARACTERS_ARTIFACT);
  if (!existsSync(base)) throw new Error(`${ALL_CHARACTERS_ARTIFACT} not found. Generate Panel Detail artwork first.`);
  const { panels } = loadPanels(readFileSync(join(comicDir, 'panels.json'), 'utf8'));
  const art = await sharp(base).metadata();
  if (art.width !== COMIC_WIDTH || art.height !== COMIC_HEIGHT) throw new Error(`${ALL_CHARACTERS_ARTIFACT} does not match the comic canvas (${COMIC_WIDTH}×${COMIC_HEIGHT}).`);
  const rects = layoutPanels(panels, COMIC_WIDTH, COMIC_HEIGHT);
  const layers: OverlayOptions[] = [];
  for (const [i, panel] of panels.entries()) {
    if (panel.style === 'sketch') continue;
    const size = panelPixelSize(panel);
    const all = panelBubbles(panel, size);
    const texts = bubbleTexts(panel, all);
    const bubbles = all.filter((_, k) => texts[k]);
    if (!bubbles.length) continue;
    const r = rects[i];
    const layer = await sharp(await renderBubblesLayer(panel, bubbles, size)).resize(r.width, r.height, { fit: 'fill' }).png().toBuffer();
    layers.push({ input: layer, left: r.left, top: r.top });
  }
  return sharp(base).ensureAlpha().composite(layers).png().toBuffer();
}
