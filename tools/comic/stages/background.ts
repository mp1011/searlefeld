import { existsSync } from 'node:fs';
import { isAbsolute, resolve } from 'node:path';
import type { Panel } from '../panels';
import { stylePrompt } from './style';

export const BACKGROUND_STAGE = 4;

/** Total comic area in pixels; panel width/height percentages are applied to this. */
export const COMIC_WIDTH = 2400;
export const COMIC_HEIGHT = 2400;
/** Pixels of empty space between adjacent panels (and twice the outer border) in the stitched comic. */
export const GUTTER = 8;

export function panelPixelSize(panel: Panel): { width: number; height: number } {
  return {
    width: Math.round((COMIC_WIDTH * panel.width) / 100),
    height: Math.round((COMIC_HEIGHT * panel.height) / 100),
  };
}

export function backgroundFileName(index: number): string {
  return `${String(index).padStart(2, '0')}_background.png`;
}

export function tweakPrompt(imagePath: string, panel?: Panel): string {
  const style = panel && stylePrompt(panel);
  return `Work with the user to adjust the image ${imagePath}. The user will specify what they want to change. Save the edited image over the same path.`
    + (style ? ` The image must stay in this style: ${style}` : '');
}

/** References may be absolute, repo-relative, or relative to the shared reference images. */
export function resolveReference(repoRoot: string, reference: string): string {
  if (isAbsolute(reference)) return reference;
  const candidates = [
    resolve(repoRoot, reference),
    resolve(repoRoot, 'agent_docs', 'comic_notes', 'reference_images', reference),
  ];
  return candidates.find(existsSync) ?? candidates[0];
}
