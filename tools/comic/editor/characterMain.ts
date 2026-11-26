import { escape } from './views';

export interface CharacterMainState {
  base: string;
  token: string;
  hiddenStage: string;
  panel: number;
  /** The latest generated character image for the panel, if any. */
  image?: string;
  characters: { character: string }[];
  /** The background stage is approved for this panel. */
  backgroundApproved: boolean;
  approved: boolean;
  /** Every character can be accepted (enables the panel-level "Accept Characters"). */
  canAcceptAll?: boolean;
  /** Link to the Measure page and the saved measurement's timestamp, when measured. */
  measure?: { href: string; measuredAt?: string };
}

/** URL-safe identifier of a character name, used as the `character` query value of the edit page. */
export const characterSlug = (name: string): string => name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');

/** Finds the panel character addressed by a `character` query slug. */
export const findCharacterIndex = (characters: { character: string }[], slug: string): number => characters.findIndex(c => characterSlug(c.character) === slug);

/** The phases of one character's image, in order; each maps to a stored render stage. */
export const CHARACTER_PHASES: { label: string; stage: 'render' | 'approved' }[] = [
  { label: 'Render', stage: 'render' }, { label: 'Accepted', stage: 'approved' },
];

/** 1-based phase a character has reached. */
export const currentPhase = (stage: string): number => CHARACTER_PHASES.findIndex(p => p.stage === stage) + 1;

/** The requested phase when reached, otherwise the character's current phase. */
export const resolvePhase = (stage: string, requested?: number): number => {
  const current = currentPhase(stage);
  return requested !== undefined && Number.isInteger(requested) && requested >= 1 && requested <= current ? requested : current;
};

/** Phase buttons: reached phases are links (`href` + `&phase=n`), unreached ones disabled spans. */
export function characterPhaseNav(stage: string, href: string, selected: number): string {
  const current = currentPhase(stage);
  return `<nav class="phase-nav">${CHARACTER_PHASES.map((p, i) => i + 1 > current
    ? `<span class="disabled" aria-disabled="true">${i + 1}. ${p.label}</span>`
    : `<a role="button" href="${href}&amp;phase=${i + 1}"${i + 1 === selected ? ' aria-current="page"' : ''}>${i + 1}. ${p.label}</a>`).join('')}</nav>`;
}

export type ImageView = 'background' | 'measure' | 'current';

/** Resolves the requested `view` to one whose image exists; anything else falls back to Current. */
export const resolveImageView = (requested: string | null, available: Record<ImageView, boolean>): ImageView =>
  (requested === 'background' || requested === 'measure') && available[requested] ? requested : 'current';

/** Background / Measurement / Current buttons for the image region; a button without an image is disabled. */
export function imageSwitcherView(s: { href: string; view: ImageView; available: Record<ImageView, boolean> }): string {
  const labels: [ImageView, string][] = [['background', 'Background'], ['measure', 'Measurement'], ['current', 'Current']];
  return `<nav class="image-switcher" aria-label="Image view">${labels.map(([v, label]) => !s.available[v]
    ? `<span class="disabled" aria-disabled="true">${label}</span>`
    : `<a role="button" href="${s.href}&amp;view=${v}"${v === s.view ? ' aria-current="true"' : ''}>${label}</a>`).join('')}</nav>`;
}

/** Submits the enclosing form when a `select[data-autosubmit]` changes (no inline scripts under the CSP). */
export const AUTOSUBMIT_SCRIPT = `document.addEventListener('change', function (e) { var t = e.target; if (t && t.matches && t.matches('select[data-autosubmit]') && t.form) t.form.submit(); });`;

/** Current Character control: "All" plus one option per character; choosing one reloads the page with `character=<slug>`. `selected` is the character index, or -1 for All. */
export function characterSelectorView(s: { base: string; panel: number; characters: { character: string }[]; selected: number; view?: ImageView }): string {
  const options = [`<option value=""${s.selected < 0 ? ' selected' : ''}>All</option>`, ...s.characters.map((c, i) => `<option value="${escape(characterSlug(c.character))}"${i === s.selected ? ' selected' : ''}>${escape(c.character)}</option>`)].join('');
  return `<form method="get" action="${s.base}" class="character-selector"><input type="hidden" name="panel" value="${s.panel}"><input type="hidden" name="stage" value="5">${s.view && s.view !== 'current' ? `<input type="hidden" name="view" value="${s.view}">` : ''}<label>Current Character<select name="character" data-autosubmit>${options}</select></label></form>`;
}

/** The selected character's state, as far as the actions menu needs it. */
export interface MenuCharacter {
  index: number;
  hasImage: boolean;
  /** The current image is the extracted version. */
  extracted: boolean;
  /** The character reached the Accepted phase. */
  accepted: boolean;
}

/**
 * Native popover actions menu: panel-level actions for the selection. With "All": Measure, Accept Panel and the
 * panel-level accepts. With a character: Measure, Extract, Accept Character, Reposition (when extracted), Back to Render (when accepted).
 */
export function characterActionsMenu(s: CharacterMainState & { character?: MenuCharacter }): string {
  const c = s.character;
  const ids = c ? `<input type="hidden" name="panel" value="${s.panel}"><input type="hidden" name="character" value="${c.index}">` : '';
  const post = (action: string, label: string, fields: string, disabled = false) => `<li><form method="post" action="${s.base}/${action}">${fields}<button${disabled ? ' disabled' : ''}>${label}</button></form></li>`;
  const measure = s.measure ? `<li><a href="${s.measure.href}">Measure Characters<small data-measure-state>${s.measure.measuredAt ? `Measured ${escape(s.measure.measuredAt)}` : 'Not measured'}</small></a></li>` : '';
  const approveDisabled = !(s.image && s.backgroundApproved);
  const divider = '<li class="actions-divider" aria-hidden="true"></li>';
  const approve = divider + post('approve', c ? 'Approve Panel Character' : 'Accept Panel', s.token + s.hiddenStage, approveDisabled) + (s.approved ? '<li class="actions-status"><small>Character scene approved.</small></li>' : '');
  const items = c
    ? [measure,
      post('character-extract', 'Extract Current Character', ids, !c.hasImage),
      c.accepted ? post('character-back', 'Back to Render', ids) : post('character-image-accept', 'Accept Character', ids, !c.hasImage),
      c.extracted && !c.accepted ? `<li><a href="${s.base}/character-reposition?panel=${s.panel}&amp;character=${c.index}">Reposition Character</a></li>` : '',
      approve]
    : [measure, approve,
      post('character-panel-image-accept', 'Accept Panel Character Image', s.token),
      post('character-accept', 'Accept Characters', `<input type="hidden" name="panel" value="${s.panel}">`, !(s.canAcceptAll ?? true))];
  return `<div class="actions-menu"><button type="button" class="actions-toggle" popovertarget="character-actions" aria-label="Actions"><span aria-hidden="true">☰</span> Actions</button><div class="actions-popover" id="character-actions" popover="auto"><ul aria-label="Panel actions">${items.join('')}</ul></div></div>`;
}

/** Stage 5 main page: current panel image (the selector and actions menu are placed by the caller). */
export function characterMainView(s: CharacterMainState): { art: string; controls: string } {
  const art = s.image ? `<img src="${escape(s.image)}" alt="Current stage artwork" data-zoom>` : '<p class="placeholder">No artwork for this phase yet.</p>';
  return { art, controls: '' };
}
