import { expect, it } from 'vitest';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { repoPathForUrl, comparisonView } from '../editor/comparison';

it('maps asset URLs to repository-relative paths that resolve from the repo root', () => {
  const ref = repoPathForUrl('/assets/references/character/a%20b/sheet.png?v=1');
  expect(ref).toBe('agent_docs/comic_notes/reference_images/character/a b/sheet.png');
  expect(repoPathForUrl('/assets/comics/000_x/00_background.png?v=2')).toBe('comic_src/000_x/00_background.png');
  expect(repoPathForUrl(undefined)).toBeUndefined();
  expect(existsSync(resolve('agent_docs/comic_notes/reference_images'))).toBe(true);
});

it('shows the selected image path in the reference panel', () => {
  const html = comparisonView([{ id: 'x', label: 'X', url: '/assets/comics/000_x/00_background.png?v=1' }], '/comics/000_x', 1, 4, new URLSearchParams());
  expect(html).toContain('<code id="comparison-path">comic_src/000_x/00_background.png</code>');
});
