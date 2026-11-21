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

/** Stage 5 main page: current panel image, an Edit link per character, Accept and Approve. */
export function characterMainView(s: CharacterMainState): { art: string; controls: string } {
  const art = s.image ? `<img src="${escape(s.image)}" alt="Current stage artwork" data-zoom>` : '<p class="placeholder">No artwork for this phase yet.</p>';
  const edits = s.characters.map(c => `<a role="button" href="${s.base}?panel=${s.panel}&amp;stage=5&amp;character=${encodeURIComponent(characterSlug(c.character))}">Edit ${escape(c.character)}</a>`).join('');
  const composite = `<form method="post" action="${s.base}/character-panel-image-accept">${s.token}<button>Accept Character Image</button></form>`;
  const approve = `<form method="post" action="${s.base}/approve" class="approve">${s.token}${s.hiddenStage}<button${s.image && s.backgroundApproved ? '' : ' disabled'}>Approve Panel Character</button>${s.approved ? '<span>Character scene approved.</span>' : ''}</form>`;
  const measure = s.measure ? `<p data-measure-state>${s.measure.measuredAt ? `Measured ${escape(s.measure.measuredAt)}` : 'Not measured'}</p><a role="button" href="${s.measure.href}">Measure</a>` : '';
  return { art, controls: `<div class="character-actions">${measure}${edits}${composite}${approve}</div>` };
}
