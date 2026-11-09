import { afterEach, expect, it } from 'vitest';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import sharp from 'sharp';
import { panelsTemplate } from '../panels';
import { routeEditor } from '../editor/app';

const roots: string[] = [];
afterEach(() => roots.splice(0).forEach(r => rmSync(r, { recursive: true, force: true })));

/** Two panels, both with a background, so the sidebar shows thumbnails and stage 4 shows artwork. */
async function fixture() {
  const root = mkdtempSync(join(tmpdir(), 'editor-layout-')); roots.push(root);
  const dir = join(root, 'comic_src/000_test'); mkdirSync(dir, { recursive: true });
  const red = await sharp({ create: { width: 64, height: 64, channels: 3, background: 'red' } }).png().toBuffer();
  const panels = panelsTemplate('scene.md');
  const panel = { ...panels.panels[0], width: 50, height: 100, row: 0, background: { mode: 'generate' as const, description: 'A room' }, characters: [] };
  panels.panels = [{ ...panel, column: 0 }, { ...panel, column: 1 }];
  writeFileSync(join(dir, 'panels.json'), JSON.stringify(panels));
  writeFileSync(join(dir, 'status.json'), JSON.stringify({ stage: 5, completed: [3, 4], accepted: { '3': [0, 1], '4': [0, 1] } }));
  writeFileSync(join(dir, '00_background.png'), red);
  writeFileSync(join(dir, '01_background.png'), red);
  writeFileSync(join(dir, '00_background_and_character.png'), red);
  writeFileSync(join(dir, '01_background_and_character.png'), red);
  return root;
}
const render = (root: string, query: string) => String(routeEditor(root, `/comics/000_test?${query}`).body);
const images = (html: string) => html.match(/<img\b[^>]*>/g) ?? [];
const zoomable = (tag: string) => /\sdata-zoom[\s>=]/.test(tag);

it('shows the stage artwork before the image action menu so it is visible without scrolling', async () => {
  const html = render(await fixture(), 'panel=1&stage=5');
  const art = html.indexOf('alt="Current stage artwork"');
  const actions = html.indexOf('class="image-actions"');
  expect(art).toBeGreaterThan(-1);
  expect(actions).toBeGreaterThan(-1);
  expect(art).toBeLessThan(actions);
});

it('shows the region drawing image before the image action menu', async () => {
  const html = render(await fixture(), 'panel=1&stage=5&region=1');
  expect(html.indexOf('data-region-image')).toBeGreaterThan(-1);
  expect(html.indexOf('data-region-image')).toBeLessThan(html.indexOf('class="image-actions"'));
});

it('marks only viewer images as zoomable: never the sidebar panel thumbnails', async () => {
  const html = render(await fixture(), 'panel=1&stage=4');
  const sidebar = html.slice(html.indexOf('<aside class="panels"'), html.indexOf('</aside>'));
  const thumbs = images(sidebar);
  expect(thumbs).toHaveLength(2);
  expect(thumbs.filter(zoomable)).toEqual([]);
  const tags = images(html);
  expect(zoomable(tags.find(t => t.includes('alt="Current stage artwork"'))!)).toBe(true);
  expect(zoomable(tags.find(t => t.includes('id="comparison-image"'))!)).toBe(true);
});

it('does not mark the region drawing image as zoomable', async () => {
  const html = render(await fixture(), 'panel=1&stage=4&region=1');
  expect(zoomable(images(html).find(t => t.includes('data-region-image'))!)).toBe(false);
});
