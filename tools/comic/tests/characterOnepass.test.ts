import { afterEach, expect, it } from 'vitest';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import sharp from 'sharp';
import { characterReference } from '../stages/character_references';
import { panelsTemplate } from '../panels';
import { EditorJobs } from '../editor/jobs';
import { routeActions, routeCropAction } from '../editor/actions';
import { settle } from './editorAccept';
import { onepassImageName, onepassPrompt } from '../editor/characterOnepass';
import { readCharacterRecord } from '../editor/characterStore';
import { readStatus } from '../status';
import { panelPixelSize } from '../stages/background';
import { stitchComic, layoutPanels, FULL_BACKGROUND_FILE } from '../stages/stitch';
import { loadPanels } from '../panels';
import type { Codex } from '../codex';
import { withPreparedPrompt, submitPreparedPrompt, attachedScene } from './promptReviewAgent';

const roots: string[] = [];
afterEach(() => roots.splice(0).forEach(r => rmSync(r, { recursive: true, force: true })));

const fill = (w: number, h: number, v: number) => sharp(Buffer.alloc(w * h * 3, v), { raw: { width: w, height: h, channels: 3 } }).png().toBuffer();
const pixel = async (b: Buffer) => (await sharp(b).raw().toBuffer())[0];
const NAMES = ['Ailan', 'Bea', 'Cy'];

function fixture(stage: string, agent: (dest: string, size: { width: number; height: number }, prompt: string) => Promise<void> = async () => undefined, stages: string[] = [stage]) {
  const root = mkdtempSync(join(tmpdir(), 'char-onepass-')); roots.push(root);
  const dir = join(root, 'comic_src/000_test'); mkdirSync(dir, { recursive: true });
  const panels = panelsTemplate('scene.md');
  panels.panels = [{ ...panels.panels[0], width: 10, height: 10, row: 0, column: 0, characters: stages.map((_, k) => ({ character: NAMES[k], action: 'a', mood: 'm', dialogue: '' })) }];
  writeFileSync(join(dir, 'panels.json'), JSON.stringify(panels));
  writeFileSync(join(dir, 'status.json'), JSON.stringify({ stage: 5, completed: [3, 4], accepted: { '3': [0], '4': [0] } }));
  writeFileSync(join(dir, '00_character.json'), JSON.stringify({ characters: stages.map(s => ({ layerOrder: 0, drawRegion: { x: 1, y: 2, w: 3, h: 4 }, prompt: 'hi', stage: s })) }));
  for (const n of NAMES) {
    const sheet = join(root, 'agent_docs/comic_notes/reference_images', characterReference(n)?.sheet ?? '');
    if (characterReference(n)) { mkdirSync(dirname(sheet), { recursive: true }); writeFileSync(sheet, 'x'); }
  }
  const size = panelPixelSize(panels.panels[0]);
  const codex: Codex = {
    runNonInteractive: async (_d, prompt) => { await agent(/Store the result as a PNG in (.+)\./.exec(prompt)![1], size, prompt); return { exitCode: 0, output: '' }; },
    runInteractive: async () => { throw new Error('no'); },
  } as Codex;
  return { root, dir, size, jobs: new EditorJobs(root, withPreparedPrompt(codex)) };
}
const page = (f: ReturnType<typeof fixture>) => String(routeActions(f.jobs, 'GET', '/comics/000_test?panel=1&stage=5&character=ailan').body);
const run = async (f: ReturnType<typeof fixture>, body = 'panel=1&character=0') => {
  expect(routeActions(f.jobs, 'POST', '/comics/000_test/character-render', body).status).toBe(303);
  await expect.poll(() => f.jobs.get('000_test').state, { timeout: 15000 }).not.toBe('running');
  expect(f.jobs.get('000_test').error ?? '').toBe('');
  await settle(f.jobs, '000_test');
};

it('publishes only the selected panel rectangle into the shared detail strip', async () => {
  const sources: Buffer[] = [];
  const canvases: Buffer[] = [];
  const prompts: string[] = [];
  let colour = 90;
  let resultSize = { width: 192, height: 108 };
  const f = fixture('render', async (dest, _size, request) => {
    prompts.push(request);
    sources.push(readFileSync(attachedScene(request)));
    const inputs: { role: string; path: string }[] = JSON.parse(/ATTACH: (.+)/.exec(request)![1]);
    const fullComic = inputs.find(input => input.role.startsWith('Full Comic:'));
    if (fullComic) canvases.push(readFileSync(fullComic.path));
    writeFileSync(dest, await fill(resultSize.width, resultSize.height, colour));
  }, ['render']);
  const panels = loadPanels(readFileSync(join(f.dir, 'panels.json'), 'utf8'));
  const a = { ...panels.panels[0], width: 40, height: 45, column: 0 };
  panels.panels = [a, { ...a, width: 60, height: 55, column: 1 }];
  writeFileSync(join(f.dir, 'panels.json'), JSON.stringify(panels));
  writeFileSync(join(f.dir, 'status.json'), JSON.stringify({ stage: 5, completed: [3, 4], accepted: { '4': [0, 1] } }));
  writeFileSync(join(f.dir, '01_character.json'), readFileSync(join(f.dir, '00_character.json')));
  for (const [i, p] of panels.panels.entries()) { const s = panelPixelSize(p); writeFileSync(join(f.dir, `0${i}_background.png`), await fill(s.width, s.height, 21)); }
  const background = await stitchComic(f.dir, { names: i => `0${i}_background.png`, output: FULL_BACKGROUND_FILE });
  const clean = readFileSync(background);
  const measurements = await fill(2400, 2400, 33);
  writeFileSync(join(f.dir, 'character_measurements.png'), measurements);
  const shared = join(f.dir, 'full_detail.png');
  const post = (action: string) => routeCropAction(f.jobs, 'POST', `/jobs/000_test/generated/${action}`);
  const render = async (panel: number) => {
    expect(routeActions(f.jobs, 'POST', '/comics/000_test/character-render', `panel=${panel}&character=0`).status).toBe(303);
    await submitPreparedPrompt(f.jobs, '000_test');
    await expect.poll(() => f.jobs.get('000_test').generated, { timeout: 15000 }).toBeTruthy();
  };
  const raw = (bytes: Buffer) => sharp(bytes).ensureAlpha().raw().toBuffer();
  const rects = layoutPanels(panels.panels, 2400, 2400);
  const inside = async (bytes: Buffer, rect: { left: number; top: number; width: number; height: number }) => (await raw(await sharp(bytes).extract(rect).png().toBuffer()))[0];
  const outsideEqual = async (now: Buffer, before: Buffer, rect: { left: number; top: number; width: number; height: number }) => {
    const [n, b] = [await raw(now), await raw(before)];
    for (let y = 0; y < 2400; y++) {
      const row = (x0: number, x1: number) => [n.subarray((y * 2400 + x0) * 4, (y * 2400 + x1) * 4), b.subarray((y * 2400 + x0) * 4, (y * 2400 + x1) * 4)];
      const spans = y >= rect.top && y < rect.top + rect.height ? [[0, rect.left], [rect.left + rect.width, 2400]] : [[0, 2400]];
      for (const [x0, x1] of spans) { const [p, q] = row(x0, x1); if (!p.equals(q)) return false; }
    }
    return true;
  };

  // First edit crops its basis from the clean full background.
  colour = 90; await render(1);
  const crop = (image: Buffer, i: number) => sharp(image).extract(rects[i]).png().toBuffer();
  expect((await raw(sources[0])).equals(await raw(await crop(clean, 0)))).toBe(true);
  expect(canvases[0].equals(clean)).toBe(true);
  expect(prompts[0]).toContain('Return only the edited panel');
  expect(prompts[0]).not.toContain('Character Measurement:');
  const review = String(routeActions(f.jobs, 'GET', '/jobs/000_test').body);
  expect(review).toContain(`Generated at 192×108 px and resized to ${rects[0].width}×${rects[0].height} px`);
  expect(existsSync(shared)).toBe(false);
  expect((await post('discard'))?.status).toBe(303);
  expect(existsSync(shared)).toBe(false);
  await render(1);
  expect((await post('accept'))?.status).toBe(303);
  const afterFirst = readFileSync(shared);
  expect(await inside(afterFirst, rects[0])).toBe(90);
  expect(await outsideEqual(afterFirst, clean, rects[0])).toBe(true);

  // Second edit (another panel) starts from the shared strip and leaves panel 1 and gutters alone.
  colour = 150; resultSize = rects[1]; await render(2);
  expect(canvases[2].equals(afterFirst)).toBe(true);
  expect((await raw(sources[2])).equals(await raw(await crop(afterFirst, 1)))).toBe(true);
  // A stale delayed result: another writer changes this panel's rectangle after the request.
  const sneaky = await sharp(afterFirst).composite([{ input: await fill(rects[1].width, rects[1].height, 5), left: rects[1].left, top: rects[1].top }]).png().toBuffer();
  writeFileSync(shared, sneaky);
  expect((await post('accept'))?.status).toBe(409);
  expect(readFileSync(shared).equals(sneaky)).toBe(true);
  writeFileSync(shared, afterFirst);
  expect((await post('accept'))?.status).toBe(303);
  const afterSecond = readFileSync(shared);
  expect(await inside(afterSecond, rects[1])).toBe(150);
  expect(await inside(afterSecond, rects[0])).toBe(90);
  expect(await outsideEqual(afterSecond, afterFirst, rects[1])).toBe(true);

  // Rendering the first panel again still starts from the latest shared strip.
  expect(readFileSync(shared).equals(afterSecond)).toBe(true);
  colour = 200; await render(1);
  expect(canvases[3].equals(afterSecond)).toBe(true);
  expect((await raw(sources[3])).equals(await raw(await crop(afterSecond, 0)))).toBe(true);
  expect((await post('accept'))?.status).toBe(303);
  const afterRetry = readFileSync(shared);
  expect(await inside(afterRetry, rects[0])).toBe(200);
  expect(await inside(afterRetry, rects[1])).toBe(150);
  expect(await outsideEqual(afterRetry, afterSecond, rects[0])).toBe(true);
  expect(readFileSync(background).equals(clean)).toBe(true);
  const page = routeActions(f.jobs, 'GET', '/comics/000_test?panel=0&stage=7');
  expect(String(page.body)).toContain('/assets/comics/000_test/full_detail.png?v=');
  const served = routeActions(f.jobs, 'GET', '/assets/comics/000_test/full_detail.png');
  expect(served.body).toEqual(afterRetry);
}, 60000);

it('Render writes the one-pass image; the page shows it with Regenerate and Accept and no Positional or Full Render controls', async () => {
  const f = fixture('render', async (dest, s) => { writeFileSync(dest, await fill(s.width, s.height, 250)); });
  writeFileSync(join(f.dir, '00_background.png'), await fill(f.size.width, f.size.height, 20));
  const before = page(f);
  expect(before).toContain('>Generate (advanced)</button>'); expect(before).not.toContain('<button>Accept Character<');
  await run(f);
  expect(await pixel(readFileSync(join(f.dir, onepassImageName(0, 'Ailan'))))).toBe(250);
  expect(onepassImageName(0, 'Ailan')).toBe('00_character_ailan_onepass.png');
  const after = page(f);
  expect(after).toContain('00_character_ailan_onepass.png'); expect(after).toContain('<button>Accept Character<');
  for (const gone of ['Positional', 'Full Render', 'Area of Effect', 'Reposition']) expect(after).not.toContain(gone);
});

it('the prompt names the source, reference sheets, placement action and optional prompt; a wrong-sized image is rejected', async () => {
  let bad = false; const prompts: string[] = [];
  const f = fixture('render', async (dest, s, prompt) => { prompts.push(prompt); writeFileSync(dest, bad ? await fill(7, 7, 1) : await fill(s.width, s.height, 90)); });
  writeFileSync(join(f.dir, '00_background.png'), await fill(f.size.width, f.size.height, 20));
  await run(f, 'panel=1&character=0&tweak=warmer');
  const p = prompts[0];
  for (const part of ['Create one image for panel 1', 'Action:** a', 'hi', 'warmer', 'contact and cast shadows', 'match the attached reference sheet for Ailan', characterReference('Ailan')!.look]) expect(p).toContain(part);
  expect(p.split('\n\nATTACH:')[0]).not.toContain(f.dir);
  expect(JSON.parse(/ATTACH: (.+)/.exec(p)![1]).map((i: { role: string }) => i.role)).toEqual(expect.arrayContaining([expect.stringContaining('scene'), 'identity reference: Ailan']));
  const source = attachedScene(p);
  expect(source).not.toContain('00_background.png'); // a temporary copy of the source
  const before = readFileSync(join(f.dir, onepassImageName(0, 'Ailan')));
  bad = true;
  f.jobs.onepass('000_test', 1, 0);
  await submitPreparedPrompt(f.jobs, '000_test');
  await expect.poll(() => f.jobs.get('000_test').generated, { timeout: 15000 }).toBeTruthy();
  expect(f.jobs.get('000_test').generated!.actual).toEqual({ width: 7, height: 7 }); // held, flagged as the wrong size, not published
  expect(readFileSync(join(f.dir, onepassImageName(0, 'Ailan'))).equals(before)).toBe(true);
});

it('an unmeasured one-character render tells the generator to preserve existing cast and leave absent cast out', async () => {
  const prompts: string[] = [];
  const f = fixture('render', async (dest, s, prompt) => { prompts.push(prompt); writeFileSync(dest, await fill(s.width, s.height, 90)); }, ['render', 'render']);
  writeFileSync(join(f.dir, '00_background.png'), await fill(f.size.width, f.size.height, 20));
  await run(f);
  expect(prompts[0]).toContain('Ailan is the only character to add');
  expect(prompts[0]).toContain('Keep every other character visible in the Scene image');
  expect(prompts[0]).toContain('Do not add Bea if absent from the Scene image');
  expect(prompts[0]).not.toMatch(/\bdraws? only\b|\bdo not draw\b/i);
});

it('the source of a later character is the previous character\'s approved image, not the bare background', async () => {
  const sources: number[] = [];
  const f = fixture('approved', async (dest, s, prompt) => {
    sources.push(await pixel(readFileSync(attachedScene(prompt))));
    writeFileSync(dest, await fill(s.width, s.height, 250));
  }, ['approved', 'render']);
  writeFileSync(join(f.dir, '00_background.png'), await fill(f.size.width, f.size.height, 20));
  writeFileSync(join(f.dir, onepassImageName(0, 'Ailan')), await fill(f.size.width, f.size.height, 77));
  const record = readCharacterRecord(f.dir, 0, 2);
  writeFileSync(join(f.dir, '00_character.json'), JSON.stringify({ characters: [{ ...record.characters[0], approvedImage: onepassImageName(0, 'Ailan') }, record.characters[1]] }));
  await run(f, 'panel=1&character=1');
  expect(sources).toEqual([77]);
  expect(existsSync(join(f.dir, onepassImageName(0, 'Bea')))).toBe(true);
});

it('an earlier character can be rendered after a later one: the basis is the latest approved image, else the background', async () => {
  const sources: number[] = [];
  const f = fixture('render', async (dest, s, prompt) => {
    sources.push(await pixel(readFileSync(attachedScene(prompt))));
    writeFileSync(dest, await fill(s.width, s.height, 250));
  }, ['render', 'approved', 'approved']);
  writeFileSync(join(f.dir, '00_background.png'), await fill(f.size.width, f.size.height, 20));
  writeFileSync(join(f.dir, onepassImageName(0, 'Bea')), await fill(f.size.width, f.size.height, 66));
  writeFileSync(join(f.dir, onepassImageName(0, 'Cy')), await fill(f.size.width, f.size.height, 88));
  const r = readCharacterRecord(f.dir, 0, 3).characters;
  writeFileSync(join(f.dir, '00_character.json'), JSON.stringify({ characters: [r[0], { ...r[1], approvedImage: onepassImageName(0, 'Bea'), approvedAt: 2 }, { ...r[2], approvedImage: onepassImageName(0, 'Cy'), approvedAt: 1 }] }));
  await run(f, 'panel=1&character=0');
  expect(sources).toEqual([66]);
});

it('Regenerate starts from scratch: the prompt does not reference the previous one-pass file', async () => {
  const prompts: string[] = [];
  const f = fixture('render', async (dest, s, prompt) => { prompts.push(prompt); writeFileSync(dest, await fill(s.width, s.height, 250)); });
  writeFileSync(join(f.dir, '00_background.png'), await fill(f.size.width, f.size.height, 20));
  writeFileSync(join(f.dir, onepassImageName(0, 'Ailan')), await fill(f.size.width, f.size.height, 55));
  await run(f, 'panel=1&character=0&tweak=bluer');
  expect(prompts[0]).not.toContain('_character_ailan_onepass'); expect(prompts[0]).not.toContain('Revise');
  expect(prompts[0]).toContain('bluer');
});

it('Accept approves the character with its one-pass image and enables accepting the panel Character stage', async () => {
  const f = fixture('render');
  const post = (route: string, body = 'panel=1&character=0') => routeActions(f.jobs, 'POST', `/comics/000_test/${route}`, body);
  expect(post('character-image-accept').status).toBe(400); // nothing rendered yet
  writeFileSync(join(f.dir, onepassImageName(0, 'Ailan')), await fill(10, 10, 5));
  expect(post('character-accept', 'panel=1').status).toBe(400); // not yet approved
  expect(readStatus(f.dir).accepted?.['5'] ?? []).toEqual([]);
  expect(post('character-image-accept').status).toBe(303);
  const entry = readCharacterRecord(f.dir, 0, 1).characters[0];
  expect(entry).toMatchObject({ stage: 'approved', approvedImage: '00_character_ailan_onepass.png' });
  expect(page(f)).toContain('Approved Character');
  expect(post('character-accept', 'panel=1').status).toBe(303);
  expect(readStatus(f.dir).accepted?.['5']).toEqual([0]);
});

it('sending character 1 back clears character 2\'s approved state and image', async () => {
  const f = fixture('approved', async () => undefined, ['approved', 'approved']);
  for (const n of NAMES.slice(0, 2)) writeFileSync(join(f.dir, onepassImageName(0, n)), await fill(10, 10, 5));
  const approved = (k: number) => ({ layerOrder: 0, prompt: '', stage: 'approved', approvedImage: onepassImageName(0, NAMES[k]) });
  writeFileSync(join(f.dir, '00_character.json'), JSON.stringify({ characters: [approved(0), approved(1)] }));
  expect(routeActions(f.jobs, 'POST', '/comics/000_test/character-back', 'panel=1&character=0').status).toBe(303);
  const rec = readCharacterRecord(f.dir, 0, 2).characters;
  expect(rec.map(c => c.stage)).toEqual(['render', 'render']);
  expect(rec.every(c => c.approvedImage === undefined)).toBe(true);
  expect(existsSync(join(f.dir, onepassImageName(0, NAMES[0])))).toBe(true);
  expect(existsSync(join(f.dir, onepassImageName(0, NAMES[1])))).toBe(false);
});

it('records saved at positional or full open in the Render phase', () => {
  for (const legacy of ['positional', 'full']) {
    const f = fixture(legacy);
    const res = routeActions(f.jobs, 'GET', '/comics/000_test?panel=1&stage=5&character=ailan');
    expect(res.status).toBe(200);
    expect(readCharacterRecord(f.dir, 0, 1).characters[0].stage).toBe('render');
    expect(String(res.body)).toContain('>Generate (advanced)</button>');
  }
});

it('onepassPrompt lists front layers', () => {
  const panel = panelsTemplate('s.md').panels[0];
  panel.characters = [{ character: 'Ailan', action: 'a', mood: 'm', dialogue: '' }];
  const text = onepassPrompt(panel, 0, { layerOrder: 2, prompt: '' }, 'src.png', [{ name: 'Sofa', order: 3, path: 'sofa.png' }], 'out.png', s => s);
  expect(text).toContain('layer order 3 "Sofa": sofa.png'); expect(text).toContain('out.png');
});

it('a wrong-sized render is shown with both sizes and can be resized, accepted as is, or retried', async () => {
  let wrong = true;
  const f = fixture('render', async (dest, s) => { writeFileSync(dest, wrong ? await fill(7, 5, 1) : await fill(s.width, s.height, 90)); });
  writeFileSync(join(f.dir, '00_background.png'), await fill(f.size.width, f.size.height, 20));
  const start = async () => {
    f.jobs.onepass('000_test', 1, 0);
    await submitPreparedPrompt(f.jobs, '000_test');
    await expect.poll(() => f.jobs.get('000_test').generated, { timeout: 15000 }).toBeTruthy();
  };
  await start();
  const view = String(routeActions(f.jobs, 'GET', '/jobs/000_test').body);
  expect(view).toContain('Generated at 7x5'); expect(view).toContain(`${f.size.width}x${f.size.height}`);
  expect(view).toContain('Resize and Accept Image'); expect(view).toContain('Accept image'); expect(view).toContain('Discard image');
  const { routeCropAction } = await import('../editor/actions');
  const post = async (choice: string) => routeCropAction(f.jobs, 'POST', `/jobs/000_test/generated/${choice}`);
  expect((await post('resize'))?.status).toBe(303);
  const resized = await sharp(readFileSync(join(f.dir, onepassImageName(0, 'Ailan')))).metadata();
  expect([resized.width, resized.height]).toEqual([f.size.width, f.size.height]);
  expect(readdirSync(f.dir).some(n => n.includes('mismatch'))).toBe(false);
  await start();
  expect((await post('accept'))?.status).toBe(303);
  expect((await sharp(readFileSync(join(f.dir, onepassImageName(0, 'Ailan')))).metadata()).width).toBe(7);
  await start();
  const kept = readFileSync(join(f.dir, onepassImageName(0, 'Ailan')));
  expect((await post('discard'))?.status).toBe(303);
  expect(readFileSync(join(f.dir, onepassImageName(0, 'Ailan'))).equals(kept)).toBe(true);
  expect(readdirSync(f.dir).some(n => n.includes('mismatch'))).toBe(false);
  expect(f.jobs.get('000_test').state).toBe('succeeded');
});

it('a generated render stays in the review with a previous/new toggle; Discard keeps the previous image, Accept publishes and keeps the character', async () => {
  let shade = 90;
  const f = fixture('render', async (dest, s) => { writeFileSync(dest, await fill(s.width, s.height, shade)); });
  writeFileSync(join(f.dir, '00_background.png'), await fill(f.size.width, f.size.height, 20));
  await run(f); // first render published through Accept
  const published = join(f.dir, onepassImageName(0, 'Ailan'));
  const previous = readFileSync(published);
  const statusBefore = readFileSync(join(f.dir, 'status.json'));
  shade = 200;
  f.jobs.onepass('000_test', 1, 0);
  await submitPreparedPrompt(f.jobs, '000_test');
  await expect.poll(() => f.jobs.get('000_test').generated, { timeout: 15000 }).toBeTruthy();
  const view = String(routeActions(f.jobs, 'GET', '/jobs/000_test?panel=1&stage=5').body);
  expect(view).toContain('Previous image'); expect(view).toContain('alt="Generated image" data-zoom');
  expect(view).toContain('Discard image'); expect(view).toContain('Accept image'); expect(view).toContain('Refresh Prompt'); expect(view).toContain('Generate Image');
  expect(view).not.toContain('Resize and Accept Image');
  expect(readFileSync(published).equals(previous)).toBe(true);
  const { routeCropAction } = await import('../editor/actions');
  const discard = await routeCropAction(f.jobs, 'POST', '/jobs/000_test/generated/discard');
  expect(discard?.status).toBe(303); expect(discard?.location).toContain('character=ailan');
  expect(readFileSync(published).equals(previous)).toBe(true);
  expect(f.jobs.get('000_test').state).toBe('succeeded');
  f.jobs.onepass('000_test', 1, 0);
  await submitPreparedPrompt(f.jobs, '000_test');
  await expect.poll(() => f.jobs.get('000_test').generated, { timeout: 15000 }).toBeTruthy();
  const accept = await routeCropAction(f.jobs, 'POST', '/jobs/000_test/generated/accept');
  expect(accept?.status).toBe(303); expect(accept?.location).toContain('character=ailan');
  expect(await pixel(readFileSync(published))).toBe(200);
  expect(readFileSync(join(f.dir, 'status.json')).equals(statusBefore)).toBe(true); // no approvals changed
});
