import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { placementFileName } from '../navigation';
import { confinedFile } from './app';
import { panelModifierUrl } from './imageModification';
import { measureHref, savedMeasure, splitMeasurable } from './characterMeasure';
import { measuredEntry } from './characterGuide';
import { readCharacterRecord, renderImageName } from './characterStore';
import { escape } from './views';

interface PromptPanelState {
  root: string;
  comicDir: string;
  base: string;
  comicName: string;
  panelNumber: number;
  characters: { character: string }[];
  /** Index of the selected character; undefined or -1 means "All". */
  only?: number;
  /** Whether the whole-panel scene image exists. */
  sceneImage?: boolean;
}

/** The shared character generation form. Posts to the dispatcher route. */
export function characterPromptPanel(s: PromptPanelState): string {
  const index = s.only !== undefined && s.only >= 0 && s.characters[s.only] ? s.only : -1;
  let has: boolean, needMeasure = false;
  if (index >= 0) {
    const name = s.characters[index].character, panel = s.panelNumber - 1;
    const real = readCharacterRecord(s.comicDir, panel, s.characters.length).characters[index];
    if (real.stage !== 'render') return '';
    const file = renderImageName(s.comicDir, panel, name, real.image);
    has = existsSync(join(s.comicDir, file));
    needMeasure = !confinedFile(s.comicDir, placementFileName(panel))
      && splitMeasurable(s.root, s.characters).measurable.some(m => m.name === name)
      && !measuredEntry(savedMeasure(s.root, s.comicDir, panel, s.characters), name);
  } else has = !!s.sceneImage;
  const ids = `<input type="hidden" name="panel" value="${s.panelNumber}">${index >= 0 ? `<input type="hidden" name="character" value="${index}">` : ''}`;
  const link = needMeasure ? ` <a href="${measureHref(s.comicName, s.panelNumber)}" data-needs-measure>Measure panel ${s.panelNumber} first</a>` : '';
  const modifier = s.sceneImage
    ? `<a href="${escape(panelModifierUrl(s.comicName, s.panelNumber))}" role="button">Open in Image Modifier</a>`
    : '<button type="button" disabled title="Generate panel artwork first">Open in Image Modifier</button>';
  return `<form method="post" action="${s.base}/character-generate" class="prompt-panel">${ids}<label>Prompt<textarea name="tweak" rows="1" placeholder="Describe what you want"></textarea></label><div class="row"><label><input type="checkbox" name="context" value="1"${has ? '' : ' disabled'}> Use Existing Image as Context</label><button name="generation" value="advanced"${needMeasure ? ' disabled' : ''}>Generate (advanced)</button><button name="generation" value="basic">Generate (basic)</button>${modifier}${link}</div></form>`;
}
