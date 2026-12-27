import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { detailCast, loadPanels, type Panel } from '../panels';
import { readGenerationRules } from '../generationRules';
import { panelPixelSize } from '../stages/background';
import { characterReference } from '../stages/character_references';
import { stylePrompt } from '../stages/style';
import { renderImagePrompt, type ImageOperation, type ImageRequestFields } from './imageRequest';
import { panelImageCatalog, type PromptInput } from './promptReview';

export function panelVisualFields(panel: Panel) {
  return {
    panelDescription: panel.background.description,
    characters: detailCast(panel).map(c => ({ name: c.character, action: c.action, mood: c.mood, look: characterReference(c.character)?.look })),
    style: stylePrompt(panel),
    restrictCast: panel.characters.some(c => c.overlayOnly),
  };
}

/** Template fields for a whole-panel request (every named character, no measured placement), filled from `panels.json`. */
export function panelRequestFields(dir: string, panelNumber: number, operation: ImageOperation, subject: string, userInstruction: string): ImageRequestFields {
  const loaded = loadPanels(readFileSync(join(dir, 'panels.json'), 'utf8')), panel = loaded.panels[panelNumber - 1];
  const size = panelPixelSize(panel);
  const { panelDescription, characters, style, restrictCast } = panelVisualFields(panel);
  return {
    operation, subject, panelNumber, comicTitle: loaded.title, panelDescription, panelWidth: panel.width, panelHeight: panel.height,
    imageWidth: size.width, imageHeight: size.height,
    characters, restrictCast,
    otherCharacters: [], frontLayers: [],
    comicRules: [readGenerationRules(dir), style].filter(Boolean).join('\n'),
    userInstruction: userInstruction.trim(),
  };
}

/** Finished panel images not already attached: the run may open one only if it needs it. */
export function availablePanelImages(dir: string, attached: Pick<PromptInput, 'path'>[]): Pick<PromptInput, 'path' | 'role'>[] {
  const taken = new Set(attached.map(x => x.path));
  return panelImageCatalog(dir).filter(p => !taken.has(p.path)).map(p => ({ path: p.path, role: `panel reference: panel ${p.panel}, ${p.path.slice(dir.length + 1)}` }));
}

export { renderImagePrompt };
