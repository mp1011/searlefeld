import { afterEach, expect, it } from 'vitest';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import sharp from 'sharp';
import { panelsTemplate } from '../panels';
import { EditorJobs } from '../editor/jobs';
import { routeActions } from '../editor/actions';
import { reviewCodex } from './sketchReviewCodex';

const roots: string[] = [];
afterEach(() => roots.splice(0).forEach(r => rmSync(r, { recursive: true, force: true })));
const solid = () => sharp({ create: { width: 40, height: 40, channels: 3, background: 'green' } }).png().toBuffer();
const ID = '000_test';
const preview = 'comic_preview_sketch.png';

function fixture(image = solid) {
  const root = mkdtempSync(join(tmpdir(), 'editor-fullsketch-')); roots.push(root);
  const dir = join(root, 'comic_src', ID); mkdirSync(dir, { recursive: true });
  const data = panelsTemplate('scene.md');
  data.panels = [0, 1].map(column => ({ ...data.panels[0], width: 50, height: 100, row: 0, column,
    background: { mode: 'generate' as const, reference: 'missing.png', description: `Room ${column}` },
    characters: [{ character: 'Roko', action: 'sits', mood: 'calm', dialogue: `Line ${column}` }] }));
  writeFileSync(join(dir, 'panels.json'), JSON.stringify(data));
  const status = JSON.stringify({ stage: 3, completed: [1, 2] });
  writeFileSync(join(dir, 'status.json'), status);
  writeFileSync(join(dir, 'comic_full.png'), 'real');
  const state = { fail: false };
  const launcher = reviewCodex(image, state);
  const jobs = new EditorJobs(root, launcher.codex);
  const start = () => routeActions(jobs, 'POST', '/comics/000_test/preview-sketch');
  const idle = () => expect.poll(() => jobs.get(ID).state).not.toBe('running');
  return { root, dir, jobs, ...launcher, state, start, idle, status };
}

it('offers the button on the Full Comic page before approval', () => {
  const { jobs } = fixture();
  const html = String(routeActions(jobs, 'GET', '/comics/000_test?stage=7').body);
  expect(html).toContain('Generate Preview Sketch');
  expect(html).toContain('/comics/000_test/preview-sketch');
});

it('generates one image of the saved layout despite missing references and leaves real artifacts alone', async () => {
  const f = fixture();
  expect(f.start().status).toBe(303);
  expect(f.start().status).toBe(303); // Duplicate submits while generation is running share the same job.
  await f.idle();
  expect(f.jobs.get(ID).state).toBe('succeeded');
  expect(f.prepared).toHaveLength(0);
  expect(f.generated).toHaveLength(1);
  const [request] = f.generated;
  expect(request.inputs).toEqual([]);
  const layout = JSON.parse(request.prompt.slice(request.prompt.indexOf('{')));
  expect(layout.panels).toEqual([
    expect.objectContaining({ panel: 1, rectangle: expect.objectContaining({ left: expect.any(Number), top: expect.any(Number) }), background: 'Room 0', characters: [expect.objectContaining({ dialogue: 'Line 0' })] }),
    expect.objectContaining({ panel: 2, rectangle: expect.objectContaining({ left: expect.any(Number), top: expect.any(Number) }), background: 'Room 1', characters: [expect.objectContaining({ dialogue: 'Line 1' })] }),
  ]);
  expect(layout.panels[1].rectangle.left).toBeGreaterThan(layout.panels[0].rectangle.left);
  expect(await sharp(join(f.dir, preview)).metadata()).toMatchObject({ format: 'png', width: 40, height: 40 });
  expect(readFileSync(join(f.dir, 'comic_full.png'), 'utf8')).toBe('real');
  expect(readFileSync(join(f.dir, 'status.json'), 'utf8')).toBe(f.status);
  expect(existsSync(join(f.dir, '00_preview_sketch.png'))).toBe(false);
  expect(String(routeActions(f.jobs, 'GET', '/comics/000_test?stage=7').body)).toContain(preview);
});

it('sends canonical cast images once per strip and preserves visual cues when a sheet is missing', async () => {
  const f = fixture();
  const panelsPath = join(f.dir, 'panels.json');
  const data = JSON.parse(readFileSync(panelsPath, 'utf8'));
  data.panels[1].characters[0].character = 'roko';
  data.panels[1].characters.push(
    { character: 'Chinese Room', action: 'looks on', mood: 'calm', dialogue: '' },
    { character: 'Max', action: 'stands', mood: 'calm', dialogue: '' },
  );
  writeFileSync(panelsPath, JSON.stringify(data));
  const referencePaths = [
    'character/roko/roko-turnaround-v1.png',
    'character/roko/roko-expressions-v1.png',
    'character/chinese_room/chinese-room-dot-matrix-expressions-v2.png',
    'character/cast-height-reference-front-v2.png',
  ].map(path => join(f.root, 'agent_docs', 'comic_notes', 'reference_images', path));
  const image = await solid();
  for (const path of referencePaths) {
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, image);
  }

  expect(f.start().status).toBe(303);
  await f.idle();
  expect(f.jobs.get(ID).state).toBe('succeeded');
  expect(f.prepared).toHaveLength(0);
  expect(f.generated).toHaveLength(1);
  const [request] = f.generated;
  expect(request.inputs).toHaveLength(1);
  expect(request.inputs[0].role).toMatch(/Character Reference:.*tile 1 = roko identity.*tile 2 = roko expression.*tile 3 = chinese room identity.*tile 4 = Relative cast scale/i);
  expect(existsSync(request.inputs[0].path)).toBe(false);
  expect(request.prompt).toContain('horns sweep backward');
  const layout = JSON.parse(request.prompt.slice(request.prompt.indexOf('{')));
  const identityImage = { image: 1, tile: 1 }, expressionImage = { image: 1, tile: 2 };
  expect(layout.castScaleImage).toEqual({ image: 1, tile: 4 });
  expect(layout.panels[0].characters[0]).toMatchObject({ identityImage, expressionImage });
  expect(layout.panels[1].characters).toEqual([
    expect.objectContaining({ character: 'roko', look: expect.stringContaining('mechanical face'), identityImage, expressionImage }),
    expect.objectContaining({ character: 'Chinese Room', look: expect.stringContaining('wall monitor'), identityImage: { image: 1, tile: 3 } }),
    expect.objectContaining({ character: 'Max', look: expect.stringContaining('paperclip') }),
  ]);
  expect(layout.panels[1].characters[2]).not.toHaveProperty('identityImage');
});

it('attaches the console artwork named by a comic-wide folder reference', async () => {
  const f = fixture();
  const panelsPath = join(f.dir, 'panels.json');
  const data = JSON.parse(readFileSync(panelsPath, 'utf8'));
  const folder = 'agent_docs/comic_notes/reference_images/objects/kraqn_game_console';
  data.generation_rules = 'Reference for the handheld video game: `' + folder.replaceAll('/', '\\') + '`. Use the console in both panels.';
  data.generation_rules += ` Also use ${folder}/handheld-game-system-back-v2.png.`;
  writeFileSync(panelsPath, JSON.stringify(data));
  const library = join(f.root, folder);
  mkdirSync(library, { recursive: true });
  const back = join(library, 'handheld-game-system-back-v2.png');
  const logo = join(library, 'kraqn-squid-k-two-color-v3.png');
  const image = await solid();
  writeFileSync(logo, image);
  writeFileSync(back, image);
  writeFileSync(join(library, 'handheld-game-system-back-v2.prompt.json'), '{}');

  expect(f.start().status).toBe(303);
  await f.idle();
  expect(f.jobs.get(ID).state).toBe('succeeded');
  expect(f.prepared).toHaveLength(0);
  expect(f.generated).toHaveLength(1);
  expect(f.generated[0].inputs).toHaveLength(1);
  expect(f.generated[0].inputs[0].role).toMatch(/Object Reference:.*tile 1 = .*handheld-game-system-back-v2\.png.*tile 2 = .*kraqn-squid-k-two-color-v3\.png/);
  expect(f.generated[0].prompt).toContain('Use the console in both panels.');
  const prompt = f.generated[0].prompt;
  expect(JSON.parse(prompt.slice(prompt.indexOf('{'))).referenceImages).toEqual(
    [
      { image: 1, tile: 1, role: expect.stringContaining('handheld-game-system-back-v2.png') },
      { image: 1, tile: 2, role: expect.stringContaining('kraqn-squid-k-two-color-v3.png') },
    ],
  );
});

it('keeps an existing preview if generation fails and can retry directly', async () => {
  const f = fixture();
  writeFileSync(join(f.dir, preview), 'old');
  f.state.fail = true;
  f.start();
  await f.idle();
  expect(f.jobs.get(ID).state).toBe('failed');
  expect(readFileSync(join(f.dir, preview), 'utf8')).toBe('old');
  f.state.fail = false;
  expect(routeActions(f.jobs, 'POST', '/jobs/000_test/retry').status).toBe(303);
  await f.idle();
  expect(f.jobs.get(ID).state).toBe('succeeded');
  expect(await sharp(join(f.dir, preview)).metadata()).toMatchObject({ format: 'png' });
  expect(f.prepared).toHaveLength(0);
  expect(f.generated).toHaveLength(2);
});

it('rejects publication if the saved layout changes while generation is running', async () => {
  const image = Promise.withResolvers<Buffer>();
  const f = fixture(() => image.promise);
  f.start();
  const path = join(f.dir, 'panels.json');
  writeFileSync(path, readFileSync(path, 'utf8').replace('Room 0', 'Changed room'));
  image.resolve(await solid());
  await f.idle();
  expect(f.jobs.get(ID)).toMatchObject({ state: 'failed', error: expect.stringContaining('panels.json changed') });
  expect(existsSync(join(f.dir, preview))).toBe(false);
});

it('makes a previously saved sketch review explicitly retryable after restart', async () => {
  const f = fixture();
  writeFileSync(join(f.dir, 'editor-job.json'), JSON.stringify({
    id: ID, comic: ID, kind: 'stitch', source: 'scene.md', state: 'awaiting_prompt_review', preview: true,
  }));
  const restored = new EditorJobs(f.root, f.codex);
  expect(restored.get(ID).state).toBe('failed');
  expect(f.generated).toHaveLength(0);
  expect(routeActions(restored, 'POST', '/jobs/000_test/retry').status).toBe(303);
  await expect.poll(() => restored.get(ID).state).toBe('succeeded');
  expect(f.generated).toHaveLength(1);
});
