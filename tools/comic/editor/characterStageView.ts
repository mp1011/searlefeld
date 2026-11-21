import { existsSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { escape } from './views';
import { CHARACTER_PHASES, characterPhaseNav, currentPhase, characterSlug, resolvePhase } from './characterMain';
import { guideImageName } from '../measureStore';
import { guideExists, measuredEntry } from './characterGuide';
import { savedMeasure, splitMeasurable, measureHref } from './characterMeasure';
import { canAccept, onepassImageName, overlayImageName, layerOrderNames, readCharacterRecord, validLayerOrders, type CharacterImageKind } from './characterStore';

/** The Render-phase image to show: the overlay when the extracted version is current and present, else the one-pass image. */
const renderImageName = (dir: string, panel: number, character: string, image?: CharacterImageKind): string =>
  image === 'extracted' && existsSync(join(dir, overlayImageName(panel, character))) ? overlayImageName(panel, character) : onepassImageName(panel, character);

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

/** The Character stage: per character the Render phase (Render, Tweak, Extract, Accept) and the Accepted phase. */
export function characterStageView(s: StageState): string {
  const record = readCharacterRecord(s.comicDir, s.panelNumber - 1, s.characters.length);
  const orders = validLayerOrders(s.root, s.comicDir, s.panelNumber - 1);
  const names = layerOrderNames(s.root, s.comicDir, s.panelNumber - 1);
  const orderLabel = (o: number): string => o === 0 ? '0 (nothing in front)' : names.get(o) ? `${o} (${escape(names.get(o)!)})` : String(o);
  const accept = `<form method="post" action="${s.base}/character-accept">${hidden('panel', s.panelNumber)}<button${canAccept(record) ? '' : ' disabled'}>Accept Characters</button></form>`;
  if (!s.characters.length) return `<p>This panel has no characters.</p>${accept}`;
  return accept + s.characters.map((c, i) => {
    if (s.only !== undefined && s.only !== i) return '';
    const real = record.characters[i];
    const phase = s.only !== undefined ? resolvePhase(real.stage, s.phase) : undefined;
    // Viewing an earlier phase shows that phase's UI without touching the saved record.
    const e = phase ? { ...real, stage: CHARACTER_PHASES[phase - 1].stage } : real;
    const ids = hidden('panel', s.panelNumber) + hidden('character', i);
    const nav = phase ? characterPhaseNav(real.stage, `${s.base}?panel=${s.panelNumber}&amp;stage=5&amp;character=${encodeURIComponent(characterSlug(c.character))}`, phase) : '';
    const title = nav + `<legend>Character ${i + 1}: ${escape(c.character)} <small>(${CHARACTER_PHASES[currentPhase(real.stage) - 1].label})</small></legend>`;
    const url = (name: string) => `/assets/comics/${encodeURIComponent(s.comicName)}/${name}?v=${versionOf(s.comicDir, name)}`;
    const info = `<p>Layer order ${e.layerOrder}.</p><p>${escape(e.prompt)}</p>`;
    const file = renderImageName(s.comicDir, s.panelNumber - 1, c.character, real.image), has = existsSync(join(s.comicDir, file));
    const extracted = has && file === overlayImageName(s.panelNumber - 1, c.character);
    const caption = [e.stage === 'approved' ? 'Approved Character' : '', extracted ? 'Extracted version: the character, shadow and deformations lifted onto the source image. Regenerate to return to the one-pass version.' : ''].filter(Boolean).join(' ');
    const shown = has ? `<figure><img data-zoom src="${escape(url(file))}" alt="Render for character ${i + 1}">${caption ? `<figcaption>${caption}</figcaption>` : ''}</figure>` : '';
    const measurable = splitMeasurable(s.root, s.characters).measurable.some(m => m.name === c.character);
    const measured = measuredEntry(savedMeasure(s.root, s.comicDir, s.panelNumber - 1, s.characters), c.character);
    const guideName = guideImageName(s.panelNumber - 1, c.character);
    const placed = measured ? `<p data-placed>Placed at ${Math.round(measured.heightPx)} px tall (${measured.pose}).</p>${guideExists(s.comicDir, s.panelNumber - 1, c.character) ? `<figure><img data-zoom src="${escape(url(guideName))}" alt="Placement guide for character ${i + 1}"><figcaption>Placement guide: the silhouette used for size and position.</figcaption></figure>` : ''}` : '';
    const needMeasure = measurable && !measured;
    const renderButton = needMeasure ? `<button disabled>${has ? 'Regenerate' : 'Render'}</button> <a href="${measureHref(s.comicName, s.panelNumber)}" data-needs-measure>Measure panel ${s.panelNumber} first</a>` : `<button>${has ? 'Regenerate' : 'Render'}</button>`;
    const controls = e.stage === 'render'
      ? `<form method="post" action="${s.base}/character-render">${ids}${orders.length > 1 ? `<label>Layer order<select name="layerOrder">${orders.map(o => `<option value="${o}"${o === e.layerOrder ? ' selected' : ''}>${orderLabel(o)}</option>`).join('')}</select></label>` : ''}<label>Prompt (optional)<textarea name="tweak" placeholder="Describe what you want from this render"></textarea></label>${renderButton}</form>`
        + (has ? `<form method="post" action="${s.base}/character-tweak">${ids}<label>Tweak prompt<textarea name="tweak" required placeholder="Describe how to change this ${extracted ? 'extracted character' : 'image'}"></textarea></label><button>Tweak</button></form>` : '')
        + (has ? `<form method="post" action="${s.base}/character-extract">${ids}<button>Extract Character</button></form>` : '')
        + (extracted ? `<a role="button" href="${s.base}/character-reposition?panel=${s.panelNumber}&amp;character=${i}">Reposition Character</a>` : '')
        + (has ? `<form method="post" action="${s.base}/character-image-accept">${ids}<button>Accept Character Image</button></form>` : '')
      : `<form method="post" action="${s.base}/character-back">${ids}<button>Back to Render</button></form>`;
    return `<fieldset>${title}${info}${shown}${placed}${controls}</fieldset>`;
  }).join('');
}
