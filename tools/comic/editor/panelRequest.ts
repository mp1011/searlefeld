import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { loadPanels } from '../panels';
import { readGenerationRules } from '../generationRules';
import { panelPixelSize } from '../stages/background';
import { characterReference } from '../stages/character_references';
import { stylePrompt } from '../stages/style';
import { renderImagePrompt, type ImageOperation, type ImageRequestFields } from './imageRequest';
import { panelImageCatalog, type PromptInput } from './promptReview';

/** Template fields for a whole-panel request (every named character, no measured placement), filled from `panels.json`. */
export function panelRequestFields(dir: string, panelNumber: number, operation: ImageOperation, subject: string, userInstruction: string): ImageRequestFields {
  const loaded = loadPanels(readFileSync(join(dir, 'panels.json'), 'utf8')), panel = loaded.panels[panelNumber - 1];
  const size = panelPixelSize(panel);
  return {
    operation, subject, panelNumber, comicTitle: loaded.title, panelDescription: panel.background.description, panelWidth: panel.width, panelHeight: panel.height,
    imageWidth: size.width, imageHeight: size.height,
    characters: panel.characters.filter(c => c.character.trim()).map(c => ({ name: c.character, action: c.action, mood: c.mood, look: characterReference(c.character)?.look })),
    otherCharacters: [], frontLayers: [],
    comicRules: [readGenerationRules(dir), stylePrompt(panel)].filter(Boolean).join('\n'),
    userInstruction: userInstruction.trim(),
  };
}

/** Finished panel images not already attached: the run may open one only if it needs it. */
export function availablePanelImages(dir: string, attached: Pick<PromptInput, 'path'>[]): Pick<PromptInput, 'path' | 'role'>[] {
  const taken = new Set(attached.map(x => x.path));
  return panelImageCatalog(dir).filter(p => !taken.has(p.path)).map(p => ({ path: p.path, role: `panel reference: panel ${p.panel}, ${p.path.slice(dir.length + 1)}` }));
}

export { renderImagePrompt };
