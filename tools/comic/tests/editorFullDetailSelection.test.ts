import { afterEach, expect, it, vi } from 'vitest';
import { mkdtempSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import * as fs from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import sharp from 'sharp';
import { panelsTemplate } from '../panels';
import { placementFileName } from '../navigation';
import { characterFileName } from '../stages/character';
import { speechFileName, speechLayerFileName } from '../stages/speech';
import { readStatus } from '../status';
import { validScene } from '../uiCharacter';
import { EditorJobs } from '../editor/jobs';
import { routeEditorRequest } from '../editor/actions';
import { reviewCodex } from './sketchReviewCodex';

vi.mock('node:fs', { spy: true });

const roots: string[] = [];
afterEach(() => roots.splice(0).forEach(root => rmSync(root, { recursive: true, force: true })));
const base = '/comics/000_test';
const selection = `${base}/full-detail`;
const prepare = `${selection}/prepare`;
const image = (background: string) => sharp({ create: { width: 8, height: 8, channels: 4, background } }).png().toBuffer();
const renderedPage = (size = 8, background = 'white') => sharp({ create: { width: size, height: size, channels: 4, background } })
  .composite([{ input: { create: { width: size, height: size / 4, channels: 4, background: 'blue' } }, left: 0, top: size / 2 }]).png().toBuffer();

async function fixture(count = 5, render?: (dir: string) => Promise<Buffer>) {
  const root = mkdtempSync(join(tmpdir(), 'editor-full-detail-')); roots.push(root);
  const dir = join(root, 'comic_src', '000_test'); mkdirSync(dir, { recursive: true });
  const comic = panelsTemplate('scene.md');
  comic.panels = Array.from({ length: count }, (_, column) => ({
    ...comic.panels[0], row: 0, column, width: 100 / count, height: 100,
    background: { description: `Distinct scenery ${column + 1}`, reference: 'location/room.png' },
    characters: [{ character: 'Roko', action: `Distinct pose ${column + 1}`, mood: 'calm', dialogue: `Secret spoken line ${column + 1}` }],
  }));
  writeFileSync(join(dir, 'panels.json'), JSON.stringify(comic));
  writeFileSync(join(dir, 'status.json'), JSON.stringify({ stage: 5, completed: [1, 2, 3, 4], accepted: { 4: comic.panels.map((_, i) => i), 5: [0] } }));
  const [art, speech, empty] = await Promise.all([image('green'), image('white'), image('transparent')]);
  const add = (name: string, bytes = art) => writeFileSync(join(dir, name), bytes);
  const prerequisites = () => {
    add('full_background.png', speech);
    comic.panels.forEach((_, i) => add(placementFileName(i)));
    add('full_background.json', Buffer.from(JSON.stringify({ width: 8, height: 8, panels: comic.panels.map((_, i) => ({
      panel: i + 1, x: i, y: 1, width: 1, height: 6,
    })) })));
  };
  let submittedBasis: Buffer | undefined;
  const launcher = reviewCodex(() => {
    submittedBasis = readFileSync(launcher.generated.at(-1)!.inputs[0].path);
    return render?.(dir) ?? renderedPage();
  });
  const jobs = new EditorJobs(root, launcher.codex);
  const get = (path: string) => routeEditorRequest(jobs, 'GET', path);
  const post = (fields: Record<string, string>) => routeEditorRequest(jobs, 'POST', prepare, new URLSearchParams(fields).toString());
  const snapshot = () => readdirSync(dir).map(file => [file, readFileSync(join(dir, file))]);
  const reference = (name: string, bytes = art) => {
    mkdirSync(join(root, 'agent_docs/comic_notes/reference_images', name, '..'), { recursive: true });
    writeFileSync(join(root, 'agent_docs/comic_notes/reference_images', name), bytes);
  };
  const reviewPost = (action: string, fields: Record<string, string>) =>
    routeEditorRequest(jobs, 'POST', `/jobs/000_test/prompt/${action}`, new URLSearchParams(fields).toString());
  return { root, dir, comic, jobs, add, empty, speech, prerequisites, get, post, snapshot, reference, reviewPost, submittedBasis: () => submittedBasis, ...launcher };
}

const card = (html: string, panel: number) => html.match(/<fieldset>[\s\S]*?<\/fieldset>/g)![panel - 1];

function revision(html: string): string {
  return html.match(/name="revision" value="([^"]+)"/)![1];
}

const pixels = (bytes: Buffer) => sharp(bytes).ensureAlpha().raw().toBuffer();
const crop = (bytes: Buffer, i: number) => sharp(bytes).extract({ left: i, top: 1, width: 1, height: 6 }).png().toBuffer();

async function submit(f: Awaited<ReturnType<typeof fixture>>, choices: Record<string, string>) {
  const html = String((await f.get(selection)).body);
  expect(await f.post({ revision: revision(html), ...choices })).toMatchObject({ status: 303 });
  const { request } = f.jobs.get('000_test').promptReview!;
  expect(await f.reviewPost('submit', { revision: request.revision })).toMatchObject({ status: 303 });
}

it('requires a full background and a placement for each panel being generated', async () => {
  const f = await fixture();
  f.add(placementFileName(0));
  expect(String((await f.get(`${base}?stage=7`)).body)).toContain('<button disabled>Generate Character Detail</button>');
  expect((await f.get(selection)).status).toBe(409);
  expect((await f.post({})).status).toBe(409);
  f.prerequisites();
  rmSync(join(f.dir, placementFileName(1)));
  expect(String((await f.get(`${base}?stage=7`)).body)).toContain('<button>Generate Character Detail</button>');
  const page = await f.get(selection);
  expect(page.status).toBe(200);
  expect(await f.post({ revision: revision(String(page.body)) })).toMatchObject({ status: 409, body: expect.stringContaining('Commit positions for panel 2') });
});

it('shows the saved artwork and defaults, then carries changed and forced choices to the next step', async () => {
  const f = await fixture();
  f.prerequisites();
  for (const i of [0, 1, 2, 4]) f.add(characterFileName(i));
  f.add(speechFileName(2), f.speech); // Lettered composite predates the current script.
  f.add(speechFileName(4));
  f.add(speechLayerFileName(4), f.empty); // Silent speech output has no lettering.
  const before = f.snapshot();
  const { body, status } = await f.get(selection);
  expect(status).toBe(200);
  const html = String(body);
  expect(card(html, 1)).toContain(characterFileName(0));
  expect(card(html, 1)).toContain('<option value="keep" selected>');
  expect(card(html, 2)).toContain(characterFileName(1));
  expect(card(html, 2)).toContain('<option value="regenerate" selected>');
  expect(card(html, 3)).toContain(speechFileName(2));
  expect(card(html, 3)).toContain('Keep · Lettered');
  expect(card(html, 3)).not.toContain('<select');
  expect(card(html, 4)).toContain('Generate · No saved artwork');
  expect(card(html, 4)).not.toContain('<img');
  expect(card(html, 5)).toContain('<option value="regenerate" selected>');
  expect(f.snapshot()).toEqual(before);
  expect(f.prepared).toHaveLength(0);
  expect(f.generated).toHaveLength(0);

  const fields = { revision: revision(html), 'panel.1': 'regenerate', 'panel.2': 'keep', 'panel.5': 'regenerate' };
  expect(await f.post({ ...fields, 'panel.3': 'regenerate' })).toMatchObject({ status: 409 });
  expect(await f.post({ ...fields, 'panel.4': 'keep' })).toMatchObject({ status: 409 });
  expect(f.snapshot()).toEqual(before);
  expect(await f.post(fields)).toMatchObject({ status: 303 });
  await expect.poll(() => f.jobs.get('000_test').state).toBe('awaiting_prompt_review');
  const prompt = f.jobs.get('000_test').promptReview!.request.prompt;
  for (const i of [1, 4, 5]) expect(prompt).toContain(`Distinct scenery ${i}`);
  for (const i of [2, 3]) expect(prompt).toContain(`Panel ${i} is already drawn in reference image #1.`);
});

it('allows Continue when the selection keeps every panel', async () => {
  const f = await fixture(2);
  f.prerequisites();
  f.add(characterFileName(0));
  f.add(characterFileName(1));
  rmSync(join(f.dir, placementFileName(0)));
  rmSync(join(f.dir, placementFileName(1)));
  f.add(speechFileName(1), f.speech);
  f.add(speechLayerFileName(1), f.speech);
  const html = String((await f.get(selection)).body);
  expect(html).toContain('<button>Continue</button>');
  const next = await f.post({ revision: revision(html), 'panel.1': 'keep' });
  expect(next.status).toBe(303);
  await expect.poll(() => f.jobs.get('000_test').state).toBe('awaiting_prompt_review');
  const prompt = f.jobs.get('000_test').promptReview!.request.prompt;
  for (const i of [1, 2]) expect(prompt).toContain(`Panel ${i} is already drawn in reference image #1.`);
  expect(await f.reviewPost('submit', { revision: f.jobs.get('000_test').promptReview!.request.revision })).toMatchObject({ status: 303 });
  await vi.waitFor(() => expect(f.jobs.get('000_test').state).toBe('succeeded'));
  expect(f.generated).toHaveLength(1);
  const strip = readFileSync(join(f.dir, 'full_detail.png'));
  for (const i of [0, 1]) expect(await pixels(await crop(strip, i))).toEqual(await pixels(await crop(await image('green'), i)));
  expect(readStatus(f.dir).accepted?.['5']).toEqual([0]);
  expect(readFileSync(join(f.dir, speechFileName(1)))).toEqual(f.speech);
  expect(readFileSync(join(f.dir, speechLayerFileName(1)))).toEqual(f.speech);
});

it('omits the overlay speaker from the full-comic prompt and reference sheets', async () => {
  const f = await fixture(2);
  f.prerequisites();
  f.comic.panels[0].characters.unshift({ character: 'Max', overlayOnly: true, action: 'Answer the phone', mood: 'surprised', dialogue: 'Hello!' });
  f.add('panels.json', Buffer.from(JSON.stringify(f.comic)));
  for (const file of ['character/roko/roko-turnaround-v1.png', 'character/roko/roko-expressions-v1.png', 'location/room.png']) f.reference(file);
  const page = await f.get(selection);
  expect(await f.post({ revision: revision(String(page.body)) })).toMatchObject({ status: 303 });
  await expect.poll(() => f.jobs.get('000_test').state).toBe('awaiting_prompt_review');
  const { request } = f.jobs.get('000_test').promptReview!;
  expect(request.prompt).toContain('Roko');
  expect(request.prompt).not.toMatch(/Max|Answer the phone|surprised/);
  expect(request.missingReferences ?? []).toEqual([]);
});

it.each([
  'unchanged', 'placement instructions changed', 'stance artwork changed',
])('reviews anonymous placements in regenerated panels with %s', async change => {
  const f = await fixture(3);
  f.comic.panels.forEach(panel => { panel.characters = []; panel.background.reference = ''; });
  f.add('panels.json', Buffer.from(JSON.stringify(f.comic)));
  f.prerequisites();
  const kept = await image('magenta');
  f.add(characterFileName(0), kept);
  const save = (i: number, instructions: string, stance = 'stand', identifier = 'guest') => f.add(
    placementFileName(i).replace(/\.png$/, '.json'), Buffer.from(JSON.stringify({
      source: 'room.png', positions: [], anonymous: [
        { id: 'guest-a', identifier, stance, anchor: { x: 1, y: 5 }, heightPx: 4, layerOrder: 0, instructions },
        ...(i === 2 ? [{ id: 'guest-b', identifier, stance: 'sit', anchor: { x: 0, y: 4 }, heightPx: 4, layerOrder: 1, instructions: 'Check the news' }] : []),
      ],
    })),
  );
  save(0, 'Omit this instruction', 'stand', 'missing');
  save(1, 'Hold the phone');
  save(2, 'Wait by the door');
  f.reference('character/background/anonymous/guest_stand.png', await image('red'));
  f.reference('character/background/anonymous/guest_sit.png', await image('lime'));
  const html = String((await f.get(selection)).body);
  expect(await f.post({ revision: revision(html), 'panel.1': 'keep' })).toMatchObject({ status: 303 });
  const { request } = f.jobs.get('000_test').promptReview!;
  expect(request.prompt).toMatch(/Panel 1 is already drawn[^\n]*continuity/);
  expect(request.prompt.split('Replace every anonymous placeholder cutout with a newly drawn character')).toHaveLength(3);
  expect(request.prompt.split('Background with Characters fixes the position and on-screen size of each anonymous character')).toHaveLength(3);
  expect(request.prompt).toMatch(/### Panel 2[^]*Hold the phone[^]*### Panel 3[^]*Wait by the door[^]*Check the news/);
  expect(request.prompt).not.toMatch(/Omit this instruction|tile 3/);
  const sheet = request.inputs.find(input => input.role.startsWith('Character Reference:'))!;
  const pixel = async (left: number) => [...await sharp(sheet.path).extract({ left, top: 600, width: 1, height: 1 }).removeAlpha().raw().toBuffer()];
  expect(await pixel(600)).toEqual([255, 0, 0]);
  expect(await pixel(1800)).toEqual([0, 255, 0]);
  if (change !== 'unchanged') {
    if (change === 'placement instructions changed') save(1, 'Answer the phone');
    else f.reference('character/background/anonymous/guest_stand.png', await image('yellow'));
    const result = await f.reviewPost('submit', { revision: request.revision });
    expect(result.status).toBe(409);
    expect(String(result.body)).toMatch(/changed.*prepare a new image request/i);
    expect(f.generated).toHaveLength(0);
    return;
  }
  expect(await f.reviewPost('submit', { revision: request.revision })).toMatchObject({ status: 303 });
  await vi.waitFor(() => expect(f.jobs.get('000_test').state).toBe('succeeded'));
  expect(await pixels(await crop(readFileSync(join(f.dir, 'full_detail.png')), 0))).toEqual(await pixels(await crop(kept, 0)));
});

it('requires the user to reopen panel selection when the artwork shown there is replaced', async () => {
  const f = await fixture(2);
  f.prerequisites();
  f.add(characterFileName(0));
  const page = await f.get(selection);
  f.add(characterFileName(0), await image('red'));
  expect(await f.post({ revision: revision(String(page.body)), 'panel.1': 'regenerate' })).toMatchObject({ status: 409 });
  expect(f.prepared).toHaveLength(0);
  expect(f.snapshot().map(([name]) => name)).not.toContain('editor-job.json');
});

it('shows a thumbnail for detail saved only in the shared strip', async () => {
  const f = await fixture(2);
  f.prerequisites();
  f.add('full_background.png');
  f.add('full_background.json', Buffer.from(JSON.stringify({ width: 8, height: 8, panels: [
    { panel: 1, x: 0, y: 0, width: 4, height: 8 }, { panel: 2, x: 4, y: 0, width: 4, height: 8 },
  ] })));
  const art = await sharp(await image('blue')).extract({ left: 0, top: 0, width: 4, height: 8 }).png().toBuffer();
  f.add('full_detail.png', await sharp(await image('green')).composite([{ input: art, left: 0, top: 0 }]).png().toBuffer());
  const html = String((await f.get(selection)).body);
  expect(card(html, 1)).toContain(`${selection}?thumbnail=1`);
  expect(card(html, 1)).toContain('<option value="keep" selected>');
  expect(card(html, 2)).toContain('Generate · No saved artwork');
  const thumbnail = await f.get(`${selection}?thumbnail=1`);
  expect(thumbnail).toMatchObject({ status: 200, type: 'image/png' });
  const actual = await sharp(thumbnail.body).raw().toBuffer();
  expect(actual).toEqual(await sharp(art).raw().toBuffer());
  await submit(f, { 'panel.1': 'keep' });
  await vi.waitFor(() => expect(f.jobs.get('000_test').state).toBe('succeeded'));
  expect(await pixels(readFileSync(join(f.dir, characterFileName(0))))).toEqual(await pixels(art));
});

it('reviews the exact speech-free strip references and submits the edited prompt', async () => {
  const f = await fixture(3);
  f.prerequisites();
  const layout = JSON.parse(readFileSync(join(f.dir, 'full_background.json'), 'utf8'));
  layout.panels[2].x = 3;
  f.add('full_background.json', Buffer.from(JSON.stringify(layout)));
  f.add('status.json', Buffer.from(JSON.stringify({ ...readStatus(f.dir), accepted: { 4: [0, 1, 2], 5: [0, 1], 6: [1] } })));
  // Reading order differs from the array used to number panels and name their files.
  f.comic.panels[0].column = 2;
  f.comic.panels[2].column = 0;
  f.comic.panels[0].characters.push({ character: 'Harold', action: 'leans forward', mood: 'curious', dialogue: 'Secret spoken line from Harold' });
  f.comic.generation_rules = 'Use the exact lamp in `agent_docs/comic_notes/reference_images/objects/lamp.png`.';
  f.add('panels.json', Buffer.from(JSON.stringify(f.comic)));
  f.add(characterFileName(0));
  f.add(characterFileName(1), await image('red'));
  f.add(placementFileName(0), await image('blue'));
  rmSync(join(f.dir, placementFileName(1)));
  f.add(placementFileName(2), await image('orange'));
  f.add(speechFileName(1), await image('black'));
  f.reference('character/roko/roko-turnaround-v1.png', await image('yellow'));
  f.reference('character/roko/roko-expressions-v1.png', await image('blue'));
  f.reference('character/secondary/harold/Harold in business casual.png', await image('lime'));
  f.reference('location/room.png', await image('magenta'));
  f.reference('objects/lamp.png', await image('cyan'));
  const html = String((await f.get(selection)).body);
  const pending = await f.post({ revision: revision(html), 'panel.1': 'regenerate' });
  expect(pending.status).toBe(303);
  await expect.poll(() => f.jobs.get('000_test').state).toBe('awaiting_prompt_review');
  const { request } = new EditorJobs(f.root, f.codex).get('000_test').promptReview!;
  expect(request.prompt).toMatch(/^Return one PNG at 8 × 8 pixels, depicting a full comic page with backgrounds and characters, but no dialogue\./);
  expect(request.prompt).toMatch(/Image #1, Background with Characters:[^\n]*\n[^\n]*position[^\n]*size/i);
  expect(request.prompt).toMatch(/Image #2, Background without Characters:[^\n]*\n[^\n]*shadows[^\n]*couch/i);
  expect(request.prompt).toMatch(/panel description[^\n]*pose/i);
  expect(request.prompt).toMatch(/couch.*position.*size/i);
  expect(request.prompt).toMatch(/each character.*position.*size/i);
  expect(request.prompt).toMatch(/preserve[\s\S]*background[\s\S]*shadows[\s\S]*couch/i);
  expect(request.prompt).not.toMatch(/measurement|placement guide/i);
  expect(request.prompt).toContain('Image #3, Character Reference: 2 columns, read left to right and top to bottom.');
  expect(request.prompt).toContain('Image #4, Object Reference: 2 columns, read left to right and top to bottom.');
  expect(request.prompt).toMatch(/# Reference Images[\s\S]*# Panels in reading order[\s\S]*COMIC-WIDE GENERATION RULES[^\n]*\nUse the exact lamp/);
  expect(request.options).toMatchObject({ transparent_background: false });
  expect(request.prompt).toMatch(/Distinct scenery 3[\s\S]*Distinct pose 3[\s\S]*Panel 2 is already drawn[\s\S]*Distinct scenery 1/);
  expect(request.prompt).toContain('habitual slouch');
  expect(request.prompt).not.toMatch(/Distinct (scenery|pose) 2|Secret spoken line/);
  expect(request.available).toBeUndefined();
  expect(f.prepared).toHaveLength(0);
  expect(f.generated).toHaveLength(0);

  const page = String((await f.get(pending.location!)).body);
  expect(page).toContain('<textarea name="prompt"');
  const previewUrls = [...page.matchAll(/<img src="([^"]+)" alt="([^"]+)"/g)].map(([, url, role]) => ({ url, role }));
  expect(previewUrls.map(({ role }) => role)).toEqual(request.inputs.map(({ role }) => role));
  expect(previewUrls).toHaveLength(4);
  const previews = await Promise.all(previewUrls.map(({ url }) => f.get(url)));
  expect(previews.map(({ status }) => status)).toEqual([200, 200, 200, 200]);
  const pixel = async (body: Buffer | string, x: number, y: number) =>
    [...await sharp(body).extract({ left: x, top: y, width: 1, height: 1 }).removeAlpha().raw().toBuffer()];
  expect(await pixel(previews[0].body, 1, 1)).toEqual([255, 0, 0]);
  expect(await pixel(previews[0].body, 0, 1)).toEqual([0, 0, 255]);
  expect(await pixel(previews[0].body, 3, 1)).toEqual([255, 165, 0]);
  for (const [x, y] of [[2, 1], [1, 0], [7, 7]]) expect(await pixel(previews[0].body, x, y)).toEqual([255, 255, 255]);
  expect(await pixel(previews[1].body, 1, 1)).toEqual([255, 255, 255]);
  expect(await pixel(previews[2].body, 600, 600)).toEqual([255, 255, 0]);
  expect(await pixel(previews[2].body, 1800, 600)).toEqual([0, 0, 255]);
  expect(await pixel(previews[2].body, 600, 1800)).toEqual([0, 255, 0]);
  expect(await pixel(previews[3].body, 600, 600)).toEqual([255, 0, 255]);
  expect(await pixel(previews[3].body, 1800, 600)).toEqual([0, 255, 255]);

  const prompt = `${request.prompt}\nUse warmer shadows.`;
  expect(await f.reviewPost('submit', { revision: request.revision, prompt })).toMatchObject({ status: 303 });
  expect(f.generated).toHaveLength(0);
  const edited = f.jobs.get('000_test').promptReview!.request;
  expect(edited.prompt).toBe(prompt);
  expect(await f.reviewPost('submit', { revision: edited.revision })).toMatchObject({ status: 303 });
  await vi.waitFor(() => expect(f.jobs.get('000_test').state).toBe('succeeded'));
  expect(f.generated).toHaveLength(1);
  expect(f.generated[0].prompt).toBe(prompt);
  expect(f.generated[0].inputs).toEqual(request.inputs.map(({ path, role }) => ({ path, role })));
  expect(f.submittedBasis()).toEqual(previews[0].body);
  const result = await f.get(pending.location!);
  expect(result).toMatchObject({ status: 303, location: `${base}?panel=0&stage=7` });
  const resultPage = String((await f.get(result.location!)).body);
  const resultUrl = /<img src="([^"]+)" alt="Full comic with speech-free panel artwork"/.exec(resultPage)![1];
  const strip = (await f.get(resultUrl)).body as Buffer;
  for (const [i, x, color] of [[0, 0, 'blue'], [1, 1, 'red'], [2, 3, 'blue']] as const) {
    const expected = color === 'blue' ? await renderedPage() : await image(color);
    expect(await pixels(await crop(strip, x))).toEqual(await pixels(await crop(expected, x)));
    if (i !== 1) {
      expect(await pixels(readFileSync(join(f.dir, characterFileName(i))))).toEqual(await pixels(await crop(strip, x)));
      expect(validScene(f.dir, i)).toBe(true);
    }
  }
  for (let y = 0; y < 8; y++) for (let x = 0; x < 8; x++) {
    if (x === 2 || x >= 4 || y === 0 || y === 7) expect(await pixel(strip, x, y)).toEqual([255, 255, 255]);
  }
  expect(readStatus(f.dir).accepted).toMatchObject({ 5: [1], 6: [1] });
  expect(readFileSync(join(f.dir, speechFileName(1)))).toEqual(await image('black'));
  const panelLink = /<a href="([^"]+)">Panel 3</.exec(resultPage)![1].replace('&amp;', '&');
  const panelPage = String((await f.get(panelLink)).body);
  expect(panelPage).toContain('Panel 3 · Character Generation');
  expect(panelPage).toContain(characterFileName(2));
  expect(panelPage).toContain('name="context" value="1"> Use Existing Image as Context');
  const approvalForm = /<form method="post" action="\/comics\/000_test\/approve"[^>]*>([^]*?<button>Approve Panel Detail<\/button>)/.exec(panelPage)?.[1];
  expect(approvalForm).toBeDefined();
  const approve = new URLSearchParams();
  for (const [, name, value] of approvalForm!.matchAll(/<input type="hidden" name="([^"]+)" value="([^"]+)">/g)) {
    approve.set(name, value);
  }
  expect(await routeEditorRequest(f.jobs, 'POST', `${base}/approve`, approve.toString())).toMatchObject({ status: 303 });
  expect(readStatus(f.dir).accepted?.['5']).toEqual([1, 2]);
});

it('keeps a concurrent panel edit and publishes nothing from the stale run', async () => {
  const edited = await image('orange');
  const f = await fixture(2, async dir => {
    writeFileSync(join(dir, characterFileName(0)), edited);
    return image('blue');
  });
  f.prerequisites();
  f.add(characterFileName(0));
  const before = readFileSync(join(f.dir, 'status.json'));
  await submit(f, { 'panel.1': 'regenerate' });
  await vi.waitFor(() => expect(f.jobs.get('000_test').state).toBe('failed'));
  expect(f.jobs.get('000_test').error).toMatch(/changed/);
  expect(readFileSync(join(f.dir, characterFileName(0)))).toEqual(edited);
  expect(readFileSync(join(f.dir, 'status.json'))).toEqual(before);
  expect(readdirSync(f.dir)).not.toContain('full_detail.png');
  expect(readdirSync(f.dir)).not.toContain(characterFileName(1));
});

it('rejects a full-comic result when a generated panel placement changes during generation', async () => {
  const replacement = await image('orange');
  const f = await fixture(2, async dir => {
    writeFileSync(join(dir, placementFileName(1)), replacement);
    return image('blue');
  });
  f.prerequisites();
  f.add(characterFileName(0));
  const before = readFileSync(join(f.dir, 'status.json'));
  await submit(f, { 'panel.1': 'keep' });
  await vi.waitFor(() => expect(f.jobs.get('000_test').state).toBe('failed'));
  expect(f.jobs.get('000_test').error).toMatch(/placement.*changed/i);
  expect(f.generated).toHaveLength(1);
  expect(readFileSync(join(f.dir, 'status.json'))).toEqual(before);
  expect(readdirSync(f.dir)).not.toContain('full_detail.png');
  expect(readdirSync(f.dir)).not.toContain(characterFileName(1));
});

it('fits a differently sized generation to the saved canvas before extracting the panel', async () => {
  const f = await fixture(2, () => renderedPage(16));
  f.prerequisites();
  f.add(characterFileName(0));
  await submit(f, { 'panel.1': 'keep' });
  await vi.waitFor(() => expect(f.jobs.get('000_test').state).toBe('succeeded'));
  const strip = readFileSync(join(f.dir, 'full_detail.png'));
  expect(await sharp(strip).metadata()).toMatchObject({ width: 8, height: 8 });
  expect(await pixels(await crop(strip, 0))).toEqual(await pixels(await crop(await image('green'), 0)));
  const expected = await sharp(await renderedPage(16)).resize(8, 8).png().toBuffer();
  expect(await pixels(await crop(strip, 1))).toEqual(await pixels(await crop(expected, 1)));
});

it.each([false, true])('rolls back an interrupted publication and supports a fresh attempt (restart: %s)', async restart => {
  const f = await fixture(2);
  f.prerequisites();
  f.add(characterFileName(0));
  f.add(speechFileName(0)); // Byte-for-byte silent output may be invalidated by regeneration.
  f.add('full_detail.png', f.speech);
  const names = ['full_detail.png', characterFileName(0), speechFileName(0), 'status.json'];
  const saved = () => names.map(name => readFileSync(join(f.dir, name)));
  const before = saved();
  const actual = await vi.importActual<typeof fs>('node:fs');
  const rename = vi.mocked(fs.renameSync);
  rename.mockImplementation((from, to) => {
    if (to === join(f.dir, characterFileName(1)) || (restart && String(from).endsWith('0.previous'))) {
      throw new Error('Injected publication interruption');
    }
    return actual.renameSync(from, to);
  });
  let jobs = f.jobs;
  try {
    await submit(f, { 'panel.1': 'regenerate' });
    await vi.waitFor(() => expect(jobs.get('000_test').state).toBe('failed'));
    expect(jobs.get('000_test').error).toContain('Injected publication interruption');
    if (restart) expect(readFileSync(join(f.dir, 'full_detail.png'))).not.toEqual(before[0]);
  } finally { rename.mockRestore(); }
  if (restart) jobs = new EditorJobs(f.root, f.codex);
  expect(saved()).toEqual(before);
  expect(readdirSync(f.dir)).not.toContain('.full-detail-save');
  expect(readdirSync(f.dir)).not.toContain(characterFileName(1));

  const route = (method: string, path: string, body?: string) => routeEditorRequest(jobs, method, path, body);
  const retryPage = await route('GET', '/jobs/000_test');
  expect(String(retryPage.body)).toContain('Choose panels again');
  const form = new URLSearchParams({ revision: revision(String((await route('GET', selection)).body)), 'panel.1': 'regenerate' });
  expect(await route('POST', prepare, form.toString())).toMatchObject({ status: 303 });
  const { request } = jobs.get('000_test').promptReview!;
  expect(await route('POST', '/jobs/000_test/prompt/submit', new URLSearchParams({ revision: request.revision }).toString())).toMatchObject({ status: 303 });
  await vi.waitFor(() => expect(jobs.get('000_test').state).toBe('succeeded'));
  const strip = readFileSync(join(f.dir, 'full_detail.png'));
  for (const i of [0, 1]) expect(await pixels(readFileSync(join(f.dir, characterFileName(i))))).toEqual(await pixels(await crop(strip, i)));
  expect(readStatus(f.dir).accepted?.['5']).toEqual([]);
  expect(readdirSync(f.dir)).not.toContain(speechFileName(0));
});

it('publishes an opaque scene for a regenerated panel and restores kept artwork and gutters', async () => {
  const generated = await sharp(await renderedPage(8, 'orange')).composite([
    { input: { create: { width: 1, height: 1, channels: 4, background: '#50301f' } }, left: 1, top: 6 },
    { input: { create: { width: 1, height: 1, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0.4 } } }, left: 1, top: 3 },
  ]).png().toBuffer();
  const f = await fixture(2, async () => generated);
  f.prerequisites();
  f.add(characterFileName(0));
  f.add('full_detail.png', await image('green'));
  await submit(f, { 'panel.1': 'keep', 'panel.2': 'regenerate' });
  await vi.waitFor(() => expect(f.jobs.get('000_test').state).toBe('succeeded'));
  const saved = readFileSync(join(f.dir, 'full_detail.png'));
  const expected = await sharp(f.speech).composite([
    { input: await crop(await image('green'), 0), left: 0, top: 1 },
    { input: await crop(generated, 1), left: 1, top: 1 },
  ]).png().toBuffer();
  expect(await pixels(saved)).toEqual(await pixels(expected));
  expect(await pixels(readFileSync(join(f.dir, characterFileName(1))))).toEqual(await pixels(await crop(expected, 1)));
  expect(f.generated[0].options).toMatchObject({ transparent_background: false });
});

it('requires a fresh review when the kept artwork changes', async () => {
  const f = await fixture(2);
  f.prerequisites();
  f.add(characterFileName(0));
  const html = String((await f.get(selection)).body);
  expect(await f.post({ revision: revision(html), 'panel.1': 'keep' })).toMatchObject({ status: 303 });
  const { request } = f.jobs.get('000_test').promptReview!;
  f.add(characterFileName(0), await image('red'));
  expect(await f.reviewPost('submit', { revision: request.revision })).toMatchObject({ status: 409 });
  expect(f.generated).toHaveLength(0);
  expect(await f.reviewPost('cancel', { revision: request.revision })).toMatchObject({ status: 303 });
  expect(f.snapshot().map(([name]) => name)).not.toContain(request.inputs[0].path.slice(f.dir.length + 1));
});
