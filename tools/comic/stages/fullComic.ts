import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import sharp, { type OverlayOptions } from 'sharp';
import { FULL_DETAIL_ARTIFACT, readSharedArtwork, sharedArtworkPath } from '../detailStrip';
import { loadPanels, type Panel } from '../panels';
import { bubbleTexts, defaultBubbles, loadFont, reconcileBubbles, renderBubblesLayer, speakers } from './bubbles';
import { panelPixelSize } from './background';
import { panelRect, readComicLayout } from './stitch';

/** The saved bubbles, or (for a panel never lettered) the default placement; never written back to panels.json. */
function panelBubbles(panel: Panel, size: { width: number; height: number }) {
  const font = loadFont();
  if (panel.bubbles?.length) return reconcileBubbles(panel, size, font);
  return speakers(panel).length ? defaultBubbles(panel, size, font) : [];
}

/**
 * Letters every panel over the speech-free strip at its saved rectangle and returns a strip-sized PNG.
 * The artwork file is only read. Balloons live in panel pixels (panels.json) and are scaled to the rectangle.
 */
export async function renderFullComic(comicDir: string): Promise<Buffer> {
  const path = sharedArtworkPath(comicDir);
  if (!existsSync(path)) throw new Error(`${FULL_DETAIL_ARTIFACT} not found. Generate Panel Detail artwork first.`);
  const { panels } = loadPanels(readFileSync(join(comicDir, 'panels.json'), 'utf8'));
  const layout = readComicLayout(comicDir, panels);
  const base = await readSharedArtwork(comicDir, layout);
  const layers: OverlayOptions[] = [];
  for (const [i, panel] of panels.entries()) {
    if (panel.style === 'sketch') continue;
    const size = panelPixelSize(panel);
    const all = panelBubbles(panel, size);
    const texts = bubbleTexts(panel, all);
    const bubbles = all.filter((_, k) => texts[k]);
    if (!bubbles.length) continue;
    const r = panelRect(layout.panels[i]);
    const layer = await sharp(await renderBubblesLayer(panel, bubbles, size)).resize(r.width, r.height, { fit: 'fill' }).png().toBuffer();
    layers.push({ input: layer, left: r.left, top: r.top });
  }
  return sharp(base).ensureAlpha().composite(layers).png().toBuffer();
}
