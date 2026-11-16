import { afterEach, expect, it } from 'vitest';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync, readFileSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import sharp from 'sharp';
import { panelsTemplate } from '../panels';
import { comparisonOptions } from '../editor/comparison';
import { routeEditor } from '../editor/app';
const roots: string[] = [];
afterEach(() => roots.splice(0).forEach(root => rmSync(root, { recursive: true, force: true })));
it('filters references by location and mapped cast, confines links, and browses without mutating editor state', async () => {
  const root = mkdtempSync(join(tmpdir(), 'comparison-')); roots.push(root);
  const refs = join(root, 'agent_docs/comic_notes/reference_images');
  const png = await sharp({ create: { width: 2, height: 2, channels: 4, background: 'red' } }).png().toBuffer();
  for (const file of ['location/home/a.png', 'location/home/b.png', 'location/cafe/c.png', 'character/max/max-turnaround-v1.png', 'character/roko/roko-turnaround-v1.png']) {
    mkdirSync(join(refs, file, '..'), { recursive: true }); writeFileSync(join(refs, file), png);
  }
  writeFileSync(join(root, 'secret.png'), png);
  symlinkSync(root, join(refs, 'location/home/escape'), 'junction');
  const data = panelsTemplate('scene.md');
  data.panels[0].background.reference = 'location/home/a.png';
  data.panels[0].characters = [{ character: ' MAX ', action: '', mood: '', dialogue: '' }];
  data.panels[1].background.reference = 'location/cafe/c.png';
  data.panels[1].characters = [{ character: 'Roko', action: '', mood: '', dialogue: '' }];
  const options = comparisonOptions(root, data.panels[0], '/background.png');
  expect(options.filter(o => o.url).map(o => o.id)).toEqual(['background', 'location/home/a.png', 'location/home/b.png', 'character/max/max-turnaround-v1.png']);
  const second = comparisonOptions(root, data.panels[1]);
  expect(second.filter(o => o.url).map(o => o.id)).toEqual(['location/cafe/c.png', 'character/roko/roko-turnaround-v1.png']);
  const dir = join(root, 'comic_src/000_test'); mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'panels.json'), JSON.stringify(data));
  writeFileSync(join(dir, 'status.json'), JSON.stringify({ stage: 6, completed: [], accepted: { '3': [0] } }));
  const before = ['panels.json', 'status.json'].map(f => readFileSync(join(dir, f), 'utf8'));
  const html = String(routeEditor(root, '/comics/000_test?panel=1&stage=5&compare=location%2Fhome%2Fb.png').body);
  expect(html).toContain('value="location/home/b.png" selected');
  expect(html).toContain('panel=1&amp;stage=5&amp;compare=');
  expect(html).toContain('Panel 1 · Character Generation');
  expect(routeEditor(root, '/assets/references/location/home/b.png').body).toEqual(png);
  expect(['panels.json', 'status.json'].map(f => readFileSync(join(dir, f), 'utf8'))).toEqual(before);
  const switched = String(routeEditor(root, '/comics/000_test?panel=2&stage=5&compare=location%2Fhome%2Fb.png').body);
  const section = switched.split('aria-label="Comparison"')[1];
  expect(section).not.toContain('value="location/home/b.png"');
  expect(section).not.toContain('b.png" selected');
});
it('reports absent, unmapped and missing references while preserving the panel view', () => {
  const root = mkdtempSync(join(tmpdir(), 'comparison-')); roots.push(root);
  const panel = panelsTemplate('scene.md').panels[0]; panel.background.reference = 'location/missing/a.png';
  panel.characters = [{ character: 'Guest', action: '', mood: '', dialogue: '' }, { character: 'Max', action: '', mood: '', dialogue: '' }];
  const options = comparisonOptions(root, panel);
  expect(options.every(o => !o.url)).toBe(true);
  expect(options.map(o => o.message).join(' ')).toMatch(/missing/i);
  expect(options.map(o => o.message).join(' ')).toMatch(/mapping/i);
  const dir = join(root, 'comic_src/000_missing'); mkdirSync(dir, { recursive: true });
  const data = panelsTemplate('scene.md'); data.panels[0] = panel;
  writeFileSync(join(dir, 'panels.json'), JSON.stringify(data));
  writeFileSync(join(dir, 'status.json'), JSON.stringify({ stage: 5, completed: [] }));
  const response = routeEditor(root, '/comics/000_missing?panel=1&stage=5&compare=unmapped%3AGuest');
  expect(response.status).toBe(200);
  expect(String(response.body)).toContain('No reference mapping for Guest');
  panel.background.reference = ''; panel.characters = [];
  const empty = comparisonOptions(root, panel);
  expect(empty.map(o => o.id)).toEqual(['background', 'location-empty', 'cast-empty']);
});

async function fullFixture() {
  const root = mkdtempSync(join(tmpdir(), 'comparison-')); roots.push(root);
  const refs = join(root, 'agent_docs/comic_notes/reference_images');
  const png = await sharp({ create: { width: 2, height: 2, channels: 4, background: 'red' } }).png().toBuffer();
  for (const file of ['location/home/a.png', 'location/home/b.png']) { mkdirSync(join(refs, file, '..'), { recursive: true }); writeFileSync(join(refs, file), png); }
  const data = panelsTemplate('scene.md'); data.panels[0].background.reference = 'location/home/a.png';
  const dir = join(root, 'comic_src/000_full'); mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'panels.json'), JSON.stringify(data));
  writeFileSync(join(dir, 'status.json'), JSON.stringify({ stage: 5, completed: [], accepted: { '3': [0] } }));
  return root;
}
it('swaps the preview immediately when a dropdown option is chosen', async () => {
  const root = await fullFixture();
  const html = String(routeEditor(root, '/comics/000_full?panel=1&stage=4').body);
  expect(html).toContain('data-url="/assets/references/location/home/b.png');
  expect(html).toContain('<script src="/assets/comparison.js" defer>');
  expect(html).not.toMatch(/\sonchange=|\sonclick=/);
  const script = routeEditor(root, '/assets/comparison.js');
  expect(script.type).toContain('javascript');
  expect(String(script.body)).toContain('comparison-image');
  expect(html).toContain('id="comparison-image"');
});
it('offers a full-size comparison with Back, Side by Side and Flip controls', async () => {
  const root = await fullFixture();
  const normal = String(routeEditor(root, '/comics/000_full?panel=1&stage=4&compare=location%2Fhome%2Fb.png').body);
  expect(normal).toContain('name="full" value="1"');
  const html = String(routeEditor(root, '/comics/000_full?panel=1&stage=4&compare=location%2Fhome%2Fb.png&full=1').body);
  expect(html).toContain('id="full-comparison"');
  expect(html).toContain('/assets/references/location/home/b.png');
  expect(html).toContain('href="/comics/000_full?panel=1&amp;stage=4&amp;compare=location%2Fhome%2Fb.png"');
  expect(html).toContain('Back');
  expect(html).toContain('Side by Side');
  expect(html).toContain('Flip');
  expect(html).toContain('role="dialog"');
  expect(html).toContain('data-full-mode="flip"');
  expect(html).not.toMatch(/\sonclick=/);
});

it('compares any two reference images on a standalone page, with full-size view', async () => {
  const root = await fullFixture();
  const refs = join(root, 'agent_docs/comic_notes/reference_images');
  writeFileSync(join(refs, 'notes.txt'), 'x');
  const page = routeEditor(root, '/references');
  expect(page.status).toBe(200);
  const html = String(page.body);
  expect(html).toContain('<select name="a"');
  expect(html).toContain('<select name="b"');
  expect(html).toContain('value="location/home/b.png"');
  expect(html).not.toContain('notes.txt');
  expect(html).not.toMatch(/\sonchange=|\sonclick=/);
  const picked = String(routeEditor(root, '/references?a=location%2Fhome%2Fa.png&b=location%2Fhome%2Fb.png').body);
  expect(picked).toContain('id="reference-a"');
  expect(picked).toContain('name="full" value="1"');
  const full = String(routeEditor(root, '/references?a=location%2Fhome%2Fa.png&b=location%2Fhome%2Fb.png&full=1').body);
  expect(full).toContain('id="full-comparison"');
  expect(full).toContain('/assets/references/location/home/a.png');
  expect(full).toContain('/assets/references/location/home/b.png');
  expect(full).toContain('data-full-mode="flip"');
  expect(full).toContain('href="/references?a=location%2Fhome%2Fa.png&amp;b=location%2Fhome%2Fb.png"');
  const bad = String(routeEditor(root, '/references?a=..%2F..%2Fsecret.png').body);
  expect(bad).not.toContain('secret.png');
});

it('serves a click-to-enlarge image viewer with Back, Full Size and Original Size controls', () => {
  const script = String(routeEditor('.', '/assets/comparison.js').body);
  expect(script).toContain('image-viewer');
  expect(script).toContain('data-viewer-back');
  expect(script).not.toContain('data-viewer-flip');
  expect(script).toContain('data-viewer-size="full"');
  expect(script).toContain('data-viewer-size="original"');
  expect(script).toContain('naturalWidth');
});

it('lists every reference image and comic png in a grouped menu', async () => {
  const root = await fullFixture();
  const refs = join(root, 'agent_docs/comic_notes/reference_images');
  const png = await sharp({ create: { width: 2, height: 2, channels: 4, background: 'blue' } }).png().toBuffer();
  mkdirSync(join(refs, 'prop'), { recursive: true }); writeFileSync(join(refs, 'prop/lamp.png'), png);
  const dir = join(root, 'comic_src/000_full');
  writeFileSync(join(dir, '01_background.png'), png); writeFileSync(join(dir, '00_speech.png'), png);
  const html = String(routeEditor(root, '/comics/000_full?panel=1&stage=4').body);
  expect(html).toContain('<optgroup label="Reference Images / location / home">');
  expect(html).toContain('<optgroup label="Reference Images / prop">');
  expect(html).toContain('value="ref:prop/lamp.png"');
  expect(html).toContain('<optgroup label="Comic Images / Panel 1">');
  expect(html).toContain('value="comic:00_speech.png"');
  expect(html).toContain('<optgroup label="Comic Images / Panel 2">');
  const picked = String(routeEditor(root, '/comics/000_full?panel=1&stage=4&compare=comic%3A01_background.png').body);
  expect(picked).toContain('value="comic:01_background.png" selected');
});

it('offers other panels of the same comic, at the current phase, as comparison images', async () => {
  const root = await fullFixture();
  const dir = join(root, 'comic_src/000_full');
  const data = JSON.parse(readFileSync(join(dir, 'panels.json'), 'utf8'));
  const png = await sharp({ create: { width: 2, height: 2, channels: 4, background: 'blue' } }).png().toBuffer();
  writeFileSync(join(dir, '01_background.png'), png);
  const html = String(routeEditor(root, '/comics/000_full?panel=1&stage=4').body);
  expect(html).toContain('value="panel:2"');
  expect(html).not.toContain('value="panel:1"');
  expect(html).toContain('Panel 2 · Background Generation');
  expect(html).toContain('data-url="/assets/comics/000_full/01_background.png');
  const third = data.panels.length > 2 ? String(routeEditor(root, '/comics/000_full?panel=1&stage=4&compare=panel%3A3').body) : '';
  if (third) expect(third).toContain('No artwork for panel 3');
  const full = String(routeEditor(root, '/comics/000_full?panel=1&stage=4&compare=panel%3A2&full=1').body);
  expect(full).toContain('id="full-compare"');
  expect(full).toContain('/assets/comics/000_full/01_background.png');
});
