import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { expect, it } from 'vitest';
import { CHARACTER_REFERENCES } from '../stages/character_references';

it.each(Object.entries(CHARACTER_REFERENCES))('resolves the canonical reference for %s', (_, reference) => {
  const file = fileURLToPath(new URL(`../../../agent_docs/comic_notes/reference_images/${reference.sheet}`, import.meta.url));
  expect(existsSync(file), `Missing character reference: ${reference.sheet}`).toBe(true);
});
