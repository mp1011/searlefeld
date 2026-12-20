import { afterEach, expect, it } from 'vitest';
import { copyFileSync, mkdtempSync, mkdirSync, readFileSync, writeFileSync, rmSync } from 'node:fs';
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

/** Same fixture, but panel 1 has a character so the per-character page renders. */
async function characterFixture() {
  const root = await fixture();
  const file = join(root, 'comic_src/000_test/panels.json');
  const panels = JSON.parse(readFileSync(file, 'utf8'));
  panels.panels[0].characters = [{ character: 'Roko', action: 'stands', mood: 'calm', dialogue: '' }];
  writeFileSync(file, JSON.stringify(panels));
  copyFileSync(join(root, 'comic_src/000_test/00_background.png'), join(root, 'comic_src/000_test/00_character_roko_onepass.png'));
  return root;
}
const regionPositions = (html: string) => ['image', 'prompt', 'controls'].map(r => html.indexOf(`data-region="${r}"`));

it.each([['panel=1&stage=5', false], ['panel=1&stage=5&character=roko', true]])('stage 5 (%s) renders the docked workspace regions in order', async (query, withCharacter) => {
  const html = render(withCharacter ? await characterFixture() : await fixture(), query);
  expect(html).toContain('class="stage-view character-workspace"');
  const [image, prompt, controls] = regionPositions(html);
  expect(image).toBeGreaterThan(0);
  expect(prompt).toBeGreaterThan(image);
  expect(controls).toBeGreaterThan(prompt);
  const art = html.indexOf('data-zoom', image);
  expect(art).toBeGreaterThan(image);
  expect(art).toBeLessThan(prompt);
  expect(zoomable(images(html.slice(image, prompt))[0])).toBe(true);
  const approve = html.indexOf(withCharacter ? 'Approve Panel Character' : 'Approve Panel Detail');
  expect(approve).toBeGreaterThan(controls);
  if (!withCharacter) {
    expect(html).not.toContain('popovertarget="character-actions"');
    expect(html).toContain('<button disabled>Approve Panel Detail</button>');
  }
});

it('stage 4 does not use the character workspace', async () => {
  expect(render(await fixture(), 'panel=1&stage=4')).not.toContain('class="stage-view character-workspace"');
});

it('stage 6 does not use the character workspace', async () => {
  const root = await fixture();
  writeFileSync(join(root, 'comic_src/000_test/status.json'), JSON.stringify({ stage: 6, completed: [3, 4, 5], accepted: { '3': [0, 1], '4': [0, 1], '5': [0, 1] } }));
  const html = render(root, 'panel=1&stage=6');
  expect(html).toContain('Approve Panel 1 speech');
  expect(html).not.toContain('class="stage-view character-workspace"');
});

const imageRegion = (html: string) => html.slice(html.indexOf('data-region="image"'), html.indexOf('data-region="prompt"'));
it('Panel Detail shows the whole panel and supports existing character links without a selector', async () => {
  const root = await characterFixture();
  const all = render(root, 'panel=1&stage=5');
  expect(imageRegion(all)).toContain('00_background_and_character.png');
  expect(all).not.toContain('<select name="character"');
  expect(all).not.toContain('>Edit ');
  const roko = render(root, 'panel=1&stage=5&character=roko');
  expect(imageRegion(roko)).toContain('00_character_roko_onepass.png');
  expect(roko).not.toContain('<select name="character"');
  const unknown = render(root, 'panel=1&stage=5&character=nobody');
  expect(imageRegion(unknown)).toContain('00_background_and_character.png');
  expect(unknown).not.toContain('<select name="character"');
});

/** Image view switcher (subtask 03). */
const measureRecord = { updated: 'now', characters: [{ name: 'Roko', pose: 'standing', anchor: { x: 30, y: 60 }, box: { x: 20, y: 10, w: 20, h: 50 }, heightPx: 50 }] };
async function measuredFixture(withGuide: boolean) {
  const root = await characterFixture();
  const dir = join(root, 'comic_src/000_test');
  writeFileSync(join(dir, '00_measure.json'), JSON.stringify(measureRecord));
  const REF = join(root, 'agent_docs/comic_notes/reference_images/character');
  mkdirSync(join(REF, 'roko'), { recursive: true });
  writeFileSync(join(REF, 'character_sizes.json'), JSON.stringify({ characters: { Roko: { standingCm: 190, sittingCm: 140 } } }));
  for (const pose of ['standing', 'sitting']) copyFileSync(join(dir, '00_background.png'), join(REF, `roko/roko-measure-${pose}.png`));
  if (withGuide) copyFileSync(join(dir, '00_background.png'), join(dir, '00_character_roko_guide.png'));
  return root;
}
const active = (html: string) => (imageRegion(html).match(/<a [^>]*aria-current="true"[^>]*>(\w+)</) ?? [])[1];
it('view=background shows the background asset', async () => {
  const html = render(await characterFixture(), 'panel=1&stage=5&character=roko&view=background');
  expect(imageRegion(html)).toContain('00_background.png'); expect(imageRegion(html)).not.toContain('onepass');
  expect(active(html)).toBe('Background');
});
it('view=measure shows the guide and keeps the Placed at note', async () => {
  const html = render(await measuredFixture(true), 'panel=1&stage=5&character=roko&view=measure');
  expect(imageRegion(html)).toContain('00_character_roko_guide.png'); expect(imageRegion(html)).toContain('Placed at 50 px tall');
  expect(active(html)).toBe('Measurement');
});
it('view=measure without a guide disables Measurement and falls back to Current', async () => {
  const html = render(await measuredFixture(false), 'panel=1&stage=5&character=roko&view=measure');
  expect(imageRegion(html)).toContain('00_character_roko_onepass.png');
  expect(imageRegion(html)).toMatch(/<span class="disabled"[^>]*>Measurement</);
  expect(active(html)).toBe('Current');
});
it('the default view is Current', async () => {
  const html = render(await characterFixture(), 'panel=1&stage=5&character=roko');
  expect(imageRegion(html)).toContain('onepass'); expect(active(html)).toBe('Current');
  expect(zoomable(images(imageRegion(html))[0])).toBe(true);
});
it('with full=1 the comparison left image matches the shown view', async () => {
  const html = render(await measuredFixture(true), 'panel=1&stage=5&character=roko&view=measure&full=1');
  expect(/<img id="full-panel"[^>]*>/.exec(html)![0]).toContain('00_character_roko_guide.png');
});
