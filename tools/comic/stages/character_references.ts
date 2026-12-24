import type { PanelCharacter } from '../panels';

export interface CharacterReference {
  /** Path relative to agent_docs/comic_notes/reference_images/. */
  sheet: string;
  /** Separate facial-expression sheet, when the identity sheet does not already provide it. */
  expressions?: string;
  /** One-line look summary, used alongside the sheet. */
  look: string;
}

/** Add a row to give a character a reference sheet. */
export const CHARACTER_REFERENCES: Record<string, CharacterReference> = {
  roko: {
    sheet: 'character/roko/roko-turnaround-v1.png', expressions: 'character/roko/roko-expressions-v1.png',
    look: 'tallest of the cast, horned with a dragon-like silhouette and mechanical face, habitual slouch',
  },
  max: {
    sheet: 'character/max/max-turnaround-v1.png', expressions: 'character/max/max-expressions-v1.png',
    look: 'mid-height feminine robot with paperclip earrings and a paperclip necklace',
  },
  ailan: {
    sheet: 'character/ailan/ailan-human-turnaround-v1.png', expressions: 'character/ailan/ailan-expressions-v1.png',
    look: 'shortest of the cast, human presentation with robotic details',
  },
  'chinese room': {
    sheet: 'character/chinese_room/chinese-room-dot-matrix-expressions-v2.png',
    look: 'appears only as the wall monitor showing a dot-matrix face; no free-standing body',
  },
};

export const CAST_HEIGHT_REFERENCE = 'character/cast-height-reference-front-v2.png';

export const castKey = (name: string) => name.normalize('NFKD').toLowerCase()
  .replace(/\p{M}/gu, '').replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-|-$/g, '');

export function characterReference(name: string): CharacterReference | undefined {
  const key = castKey(name);
  return Object.entries(CHARACTER_REFERENCES).find(([label]) => castKey(label) === key)?.[1];
}

/** One prompt line for a character; dialogue is deliberately never included. */
export function characterDescription(c: PanelCharacter, resolveSheet: (sheet: string) => string): string {
  const ref = characterReference(c.character);
  const parts = [`${c.character.trim()}: action: ${c.action.trim() || 'none'}; mood: ${c.mood.trim() || 'neutral'}`];
  if (ref) parts.push(`look: ${ref.look}; reference sheet: ${resolveSheet(ref.sheet)}`);
  return parts.join('; ');
}
