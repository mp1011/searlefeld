import { afterEach, expect, it } from 'vitest';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import sharp from 'sharp';
import { panelsTemplate } from '../panels';
import { routeEditor } from '../editor/app';

const roots: string[] = [];
afterEach(() => roots.splice(0).forEach(r => rmSync(r, { recursive: true, force: true })));

async function fixture(withImage: boolean) {
  const root = mkdtempSync(join(tmpdir(), 'bg-main-')); roots.push(root);
  const dir = join(root, 'comic_src/000_test'); mkdirSync(dir, { recursive: true });
  const loc = join(root, 'agent_docs/comic_notes/reference_images/location/apartment'); mkdirSync(loc, { recursive: true });
  const png = await sharp({ create: { width: 8, height: 8, channels: 3, background: 'red' } }).png().toBuffer();
  writeFileSync(join(loc, 'door.png'), png);
  const panels = panelsTemplate('scene.md');
  panels.panels = [{ ...panels.panels[0], width: 100, height: 100, row: 0, column: 0, background: { mode: 'generate', description: 'x', reference: '' } }];
  writeFileSync(join(dir, 'panels.json'), JSON.stringify(panels));
  writeFileSync(join(dir, 'status.json'), JSON.stringify({ stage: 4, completed: [1, 2, 3], accepted: { '3': [0] } }));
  if (withImage) writeFileSync(join(dir, '00_background.png'), png);
  return root;
}
const page = (root: string, query = '') => String(routeEditor(root, `/comics/000_test?panel=1&stage=4${query}`).body);
const stageView = (html: string) => html.slice(html.indexOf('<div class="stage-view">'), html.indexOf('</section>'));

it('shows one image and three ordered buttons on the main page, with the reference selector only in Edit Crop', async () => {
  const root = await fixture(true);
  const html = stageView(page(root));
  const art = html.slice(0, html.indexOf('class="stage-controls"'));
  expect(art.match(/<img\b/g)).toHaveLength(1);
  expect(html).not.toMatch(/<select\b[^>]*\bname="source"/);
  expect(page(root, '&edit=crop')).toMatch(/<select\b[^>]*\bname="source"[^>]*\bdata-region-source/);
  expect(html).not.toContain('data-region-rect');
  expect(html).not.toContain('data-blur-slider');
  expect(html).not.toContain('Flattened preview');
  const labels = ['Edit Crop', 'Edit Layers', 'Approve Panel Background'].map(l => html.indexOf(l, art.length));
  expect(labels.every(i => i > 0)).toBe(true);
  expect([...labels].sort((a, b) => a - b)).toEqual(labels);
  expect(html).toContain('stage=4&amp;edit=crop"');
  expect(html).toContain('stage=4&amp;edit=layers"');
});

it('without a generated background shows no image and a disabled Approve', async () => {
  const html = stageView(page(await fixture(false)));
  expect(html).not.toMatch(/<img\b/);
  expect(html).toContain('Edit Crop');
  expect(html).toMatch(/<button disabled>Approve Panel Background/);
});
