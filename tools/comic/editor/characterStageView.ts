import { existsSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { escape } from './views';
import { CHARACTER_PHASES, characterPhaseNav, currentPhase, characterSlug, resolvePhase, type MenuCharacter } from './characterMain';
import { guideImageName } from '../measureStore';
import { guideExists, measuredEntry } from './characterGuide';
import { savedMeasure } from './characterMeasure';
import { canAccept, overlayImageName, layerOrderNames, readCharacterRecord, renderImageName, validLayerOrders } from './characterStore';

interface StageState {
  root: string;
  comicDir: string;
  base: string;
  comicName: string;
  panelNumber: number;
  characters: { character: string }[];
  /** Panel-sized background image URL; the rectangle is drawn over it. */
  image?: string;
  /** Edit page: restrict the view to this character index. */
  only?: number;
  /** Edit page: requested phase (1-based); falls back to the character's current phase when unreached. */
  phase?: number;
}

const versionOf = (dir: string, name: string): number => { try { return Math.floor(statSync(join(dir, name)).mtimeMs); } catch { return 0; } };
const hidden = (name: string, value: string | number) => `<input type="hidden" name="${name}" value="${escape(String(value))}">`;

/** URL of the image the single-character edit page currently displays, so "Show comparison" can use it as the left side. */
export function characterShownImage(s: StageState): string | undefined {
  if (s.only === undefined) return undefined;
  const record = readCharacterRecord(s.comicDir, s.panelNumber - 1, s.characters.length);
  const real = record.characters[s.only];
  if (!real) return undefined;
  const url = (name: string) => `/assets/comics/${encodeURIComponent(s.comicName)}/${name}?v=${versionOf(s.comicDir, name)}`;
  const file = renderImageName(s.comicDir, s.panelNumber - 1, s.characters[s.only].character, real.image);
  return existsSync(join(s.comicDir, file)) ? url(file) : undefined;
}

/** Measurement info for the selected character: the "Placed at" note and, when the guide PNG exists, its URL. Undefined unless measured. */
export function characterPlacement(s: StageState): { text: string; guideUrl?: string } | undefined {
  if (s.only === undefined || !s.characters[s.only]) return undefined;
  const name = s.characters[s.only].character;
  const measured = measuredEntry(savedMeasure(s.root, s.comicDir, s.panelNumber - 1, s.characters), name);
  if (!measured) return undefined;
  const guide = guideImageName(s.panelNumber - 1, name);
  return { text: `<p data-placed>Placed at ${Math.round(measured.heightPx)} px tall (${measured.pose}).</p>`, guideUrl: guideExists(s.comicDir, s.panelNumber - 1, name) ? `/assets/comics/${encodeURIComponent(s.comicName)}/${guide}?v=${versionOf(s.comicDir, guide)}` : undefined };
}

/** The selected character's latest image for the docked image region, or a placeholder when none exists. */
export function characterImageArt(s: StageState): string {
  const url = characterShownImage(s);
  return url ? `<img src="${escape(url)}" alt="Latest image for the current character" data-zoom>` : '<p class="placeholder">No image for this character yet.</p>';
}

/** Character Layer control for the selected character: saves the layer order without rendering. Empty unless more than one order is valid. */
export function characterLayerControl(s: StageState): string {
  if (s.only === undefined || !s.characters[s.only]) return '';
  const orders = validLayerOrders(s.root, s.comicDir, s.panelNumber - 1);
  if (orders.length < 2) return '';
  const current = readCharacterRecord(s.comicDir, s.panelNumber - 1, s.characters.length).characters[s.only].layerOrder;
  const names = layerOrderNames(s.root, s.comicDir, s.panelNumber - 1);
  const label = (o: number): string => o === 0 ? '0 (nothing in front)' : names.get(o) ? `${o} (${escape(names.get(o)!)})` : String(o);
  return `<form method="post" action="${s.base}/character-layer" class="character-layer">${hidden('panel', s.panelNumber)}${hidden('character', s.only)}<label>Character Layer<select name="layerOrder" data-autosubmit>${orders.map(o => `<option value="${o}"${o === current ? ' selected' : ''}>${label(o)}</option>`).join('')}</select></label></form>`;
}

/** Whether every character can be accepted (enables the menu's "Accept Characters"). */
export const canAcceptCharacters = (s: StageState): boolean => canAccept(readCharacterRecord(s.comicDir, s.panelNumber - 1, s.characters.length));

/** What the actions menu needs about the selected character (`s.only`). */
export function characterMenuInfo(s: StageState): MenuCharacter | undefined {
  if (s.only === undefined || !s.characters[s.only]) return undefined;
  const real = readCharacterRecord(s.comicDir, s.panelNumber - 1, s.characters.length).characters[s.only];
  const file = renderImageName(s.comicDir, s.panelNumber - 1, s.characters[s.only].character, real.image);
  const has = existsSync(join(s.comicDir, file));
  return { index: s.only, hasImage: has, extracted: has && file === overlayImageName(s.panelNumber - 1, s.characters[s.only].character), accepted: real.stage === 'approved' };
}

/** The Character stage: per character the Render phase (Render, Tweak, Extract, Accept) and the Accepted phase. */
export function characterStageView(s: StageState): string {
  const record = readCharacterRecord(s.comicDir, s.panelNumber - 1, s.characters.length);
  if (!s.characters.length) return '<p>This panel has no characters.</p>';
  return s.characters.map((c, i) => {
    if (s.only !== undefined && s.only !== i) return '';
    const real = record.characters[i];
    const phase = s.only !== undefined ? resolvePhase(real.stage, s.phase) : undefined;
    // Viewing an earlier phase shows that phase's UI without touching the saved record.
    const e = phase ? { ...real, stage: CHARACTER_PHASES[phase - 1].stage } : real;
    const nav = phase ? characterPhaseNav(real.stage, `${s.base}?panel=${s.panelNumber}&amp;stage=5&amp;character=${encodeURIComponent(characterSlug(c.character))}`, phase) : '';
    const title = nav + `<p class="character-title">Character ${i + 1}: ${escape(c.character)} <small>(${CHARACTER_PHASES[currentPhase(real.stage) - 1].label})</small></p>`;
    const url = (name: string) => `/assets/comics/${encodeURIComponent(s.comicName)}/${name}?v=${versionOf(s.comicDir, name)}`;
    const info = `<p>Layer order ${e.layerOrder}.</p><p>${escape(e.prompt)}</p>`;
    const file = renderImageName(s.comicDir, s.panelNumber - 1, c.character, real.image), has = existsSync(join(s.comicDir, file));
    const extracted = has && file === overlayImageName(s.panelNumber - 1, c.character);
    const caption = [e.stage === 'approved' ? 'Approved Character' : '', extracted ? 'Extracted version: the character, shadow and deformations lifted onto the source image. Regenerate to return to the one-pass version.' : ''].filter(Boolean).join(' ');
    const shown = s.only !== undefined ? (caption ? `<p class="character-caption">${caption}</p>` : '') : has ? `<figure><img data-zoom src="${escape(url(file))}" alt="Render for character ${i + 1}">${caption ? `<figcaption>${caption}</figcaption>` : ''}</figure>` : '';
    const measured = measuredEntry(savedMeasure(s.root, s.comicDir, s.panelNumber - 1, s.characters), c.character);
    // The "Placed at" note and guide image live in the image region (view switcher); the all-characters page keeps the note.
    const placed = measured && s.only === undefined ? characterPlacement({ ...s, only: i })!.text : '';
    // Render/Regenerate/Tweak live in the unified prompt panel (characterPromptPanel.ts).
    return `<div class="character-detail">${title}${info}${shown}${placed}</div>`;
  }).join('');
}
