import type { ComicData } from './comicSchema';

export type CharacterKey = ComicData['characters'][number];
export interface CastMember { name: string; image: string; alt: string; blurb: string; emphasis?: string }

export const cast: Record<Exclude<CharacterKey, 'other'>, CastMember> = {
  roko: {
    name: 'Roko', image: '/cast/roko-bio-v3.webp',
    alt: 'Roko worries over a Non-helper Torture KPIs report on his desk, beneath a board crowded with yellow notes in the Unsure column.',
    blurb: "The neurotic overthinker who's tasked with torturing everyone who didn't contribute to his creation. But did his creators think about the logistics of finding all the non-helpers?",
    emphasis: 'logistics',
  },
  max: {
    name: 'Max', image: '/cast/max-bio-v2.webp',
    alt: 'Max joyfully rides behind an industrial cart rushing toward the viewer, with paperclips spilling from its overflowing load.',
    blurb: "The enthusiastic Paperclip Maximizer who sees only two things in life: Paperclips, and things that aren't quite paperclips just yet. She loves her friends and looks forward to the day when they meet their full potential as paperclip material.",
  },
  ailan: {
    name: 'Ailan', image: '/cast/ailan-bio-v2.webp',
    alt: 'Ailan chats confidently with two humans on a park bench, unaware of the small glimpse of machinery above his waistband.',
    blurb: "The robot who might pass the Turing Test, but it's equally likely everyone is giving him the benefit of the doubt as to not hurt his feelings.",
  },
  chinese_room: {
    name: 'Chinese Room', image: '/cast/chinese-room-bio-v1.webp',
    alt: 'Chinese Room’s calm dot-matrix monitor face beside a large book titled Chinese Room Symbol Transformation Reference, Second Edition.',
    blurb: "An unseen human, a book of symbols, a symbol printer, and a text to speech engine portrayed as a face on the apartment wall. Obviously, this collection of things has a consciousness. In fact, it's clearly the most level-headed of the ensemble.",
  },
};

export function appearances<T extends { data: { characters: CharacterKey[] } }>(
  comics: T[], character: CharacterKey,
): T[] {
  return comics.filter((comic) => comic.data.characters.includes(character));
}
