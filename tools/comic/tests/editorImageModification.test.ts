import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import sharp from 'sharp';
import { afterEach, expect, it, vi } from 'vitest';
import type { Codex } from '../codex';
import { panelsTemplate } from '../panels';
import { routeEditorRequest } from '../editor/actions';
import { EditorJobs } from '../editor/jobs';
import { REFERENCE_ROOT } from '../editor/referenceChoice';
import { validScene } from '../uiCharacter';
import { readStatus } from '../status';

const base = '/modify-image';
const image = 'location/apartment/front door.png';
const edit = `${base}?${new URLSearchParams({ image })}`;
const revisions = 'location/apartment/front door_revisions';
const roots: string[] = [];
afterEach(() => roots.splice(0).forEach(root => rmSync(root, { recursive: true, force: true })));

const png = (background: string) => sharp({ create: { width: 4, height: 3, channels: 4, background } }).png().toBuffer();
const urls = (body: string) => [...body.matchAll(/<img\b[^>]*\bsrc="([^"]+)"/g)].map(match => match[1].replaceAll('&amp;', '&'));
const mainImage = (html: string) => urls(html.match(/<section aria-label="Image editor">([\s\S]*?)<\/section>/)?.[1] ?? '')[0];
const links = (body: string, label: string) => [...body.matchAll(/<a href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/g)]
  .filter(match => match[2].replace(/<[^>]+>/g, '') === label).map(match => match[1].replaceAll('&amp;', '&'));
const form = (html: string, action: string, target?: string) => {
  const forms = [...html.matchAll(/<form[^>]*action="([^"]+)"[^>]*>([\s\S]*?)<\/form>/g)];
  const match = forms.find(([, path, content]) => path === `${base}/${action}`
    && (!target || content.includes(`name="target" value="${target}"`)));
  expect(match, `Expected a ${action} form for ${target ?? 'this image'}`).toBeDefined();
  return new URLSearchParams([...match![2].matchAll(/<input type="hidden" name="([^"]+)" value="([^"]*)">/g)]
    .map(([, name, value]) => [name, value.replaceAll('&amp;', '&')]));
};

async function fixture() {
  const root = mkdtempSync(join(tmpdir(), 'comic-modify-image-'));
  roots.push(root);
  const library = join(root, REFERENCE_ROOT);
  const original = await png('#c44020');
  const revised = await png('#3040aa');
  const alternate = await png('#999900');
  let output = revised;
  const attachments: Buffer[] = [];
  const requests: Buffer[][] = [];
  const prompts: string[] = [];
  let beforeOutput: () => Promise<void> = async () => {};
  const codex: Codex = {
    async runNonInteractive(_work, prompt) {
      const request = JSON.parse(prompt.slice(prompt.indexOf('{\n')));
      const images = request.inputs.map(({ path }: { path: string }) => readFileSync(path));
      requests.push(images);
      attachments.push(images[0]);
      prompts.push(request.prompt);
      await beforeOutput();
      writeFileSync(request.destination, output);
      return { exitCode: 0, output: '' };
    },
    async runInteractive() { throw new Error('Unexpected interactive generation'); },
  };
  const jobs = new EditorJobs(root, codex);
  const get = (path: string) => routeEditorRequest(jobs, 'GET', path);
  const html = async (path: string) => String((await get(path)).body);
  const post = (action: string, data: URLSearchParams) => routeEditorRequest(jobs, 'POST', `${base}/${action}`, data.toString());
  const save = (name: string, bytes = original) => {
    const path = join(library, name);
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, bytes);
  };
  const draft = async (path = edit) => {
    const data = form(await html(path), 'generate');
    data.set('prompt', 'Change the door to blue.');
    return data;
  };
  const generate = async (path = edit) => {
    const response = await post('generate', await draft(path));
    expect(response.status).toBe(303);
    const job = response.location!;
    await vi.waitFor(async () => expect((await get(job)).status).toBe(303));
    return (await get(job)).location!;
  };
  save(image);
  return {
    root, get, html, post, save, draft, generate, original, revised, alternate, library, attachments, prompts, requests,
    setOutput: (value: Buffer) => { output = value; },
    pause: (fn: () => Promise<void>) => { beforeOutput = fn; },
  };
}

it('opens the selected panel in Modify Image and returns to that panel after accepting a revision', async () => {
  const { root, get, html, post, generate, original, revised, alternate, attachments } = await fixture();
  const comic = '/comics/001_test';
  const panel = `${comic}?panel=2&stage=5`;
  const dir = join(root, 'comic_src', '001_test');
  const panels = panelsTemplate('scene.md');
  panels.panels = panels.panels.slice(0, 2).map(item => ({ ...item, width: 50, height: 100, characters: [] }));
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'panels.json'), JSON.stringify(panels));
  writeFileSync(join(dir, 'status.json'), JSON.stringify({ stage: 5, completed: [3, 4], accepted: { '5': [0, 1], '6': [1] } }));
  writeFileSync(join(dir, 'full_background.json'), JSON.stringify({ width: 8, height: 3, panels: [
    { panel: 1, x: 0, y: 0, width: 4, height: 3 }, { panel: 2, x: 4, y: 0, width: 4, height: 3 },
  ] }));
  writeFileSync(join(dir, 'full_detail.png'), await sharp({ create: { width: 8, height: 3, channels: 4, background: '#c44020' } }).png().toBuffer());
  const artwork = join(dir, '01_background_and_character.png');
  writeFileSync(join(dir, '00_background_and_character.png'), alternate);
  writeFileSync(artwork, original);
  writeFileSync(join(dir, '01_background_character_speech.png'), original);

  const panelPage = await html(panel);
  expect(panelPage).toContain('>Generate (advanced)</button>');
  expect(panelPage).toContain('>Generate (basic)</button>');
  const [modifier] = links(panelPage, 'Open in Image Modifier');
  expect(modifier).toBeDefined();
  const editor = await html(modifier);
  expect((await get(mainImage(editor))).body).toEqual(original);
  expect(links(editor, '← Back to comic')).toEqual([panel]);
  expect(links(await html(edit), '← Back to comic')).toEqual([]);

  const revision = await generate(modifier);
  const revisionPage = await html(revision);
  expect((await get(mainImage(revisionPage))).body).toEqual(revised);
  expect(attachments).toEqual([original]);
  expect(readFileSync(artwork)).toEqual(original);
  expect(links(revisionPage, '← Back to comic')).toEqual([panel]);
  const accepted = await post('accept', form(revisionPage, 'accept', '001.png'));
  expect(accepted.location).toBe(modifier);
  expect(links(await html(accepted.location!), '← Back to comic')).toEqual([panel]);
  expect(readFileSync(artwork)).toEqual(revised);
  expect(readFileSync(join(dir, '00_background_and_character.png'))).toEqual(alternate);
  const crop = await sharp(join(dir, 'full_detail.png')).extract({ left: 4, top: 0, width: 4, height: 3 }).raw().toBuffer();
  expect(crop).toEqual(await sharp(revised).raw().toBuffer());
  expect(validScene(dir, 1)).toBe(true);
  expect(readStatus(dir).accepted).toEqual({ '5': [0], '6': [] });
  expect(readFileSync(join(dir, '01_background_character_speech_previous.png'))).toEqual(original);
  expect(readdirSync(dir)).not.toContain('01_background_character_speech.png');
});

it('opens the recursive gallery from home and filters usable reference cards', async () => {
  const { get, html, save, original } = await fixture();
  save('character/cast/hero.png');
  save('logo.png');
  save('location/location_layers/hidden.png');
  save('location/previsions-post/hidden.png');
  save(`${revisions}/001.png`);
  save('location/notes.json');
  const [gallery] = links(await html('/'), 'Modify Image');
  expect(gallery).toBe(base);
  const all = await html(gallery);
  expect(urls(all)).toHaveLength(3);
  for (const url of urls(all)) expect((await get(url)).body).toEqual(original);
  const [character] = links(all, 'Character');
  const [location] = links(all, 'Location');
  expect(urls(await html(character))).toEqual([expect.stringContaining('/character/cast/hero.png')]);
  expect(urls(await html(location))).toEqual([expect.stringContaining('/location/apartment/front%20door.png')]);
  expect((await get(links(all, image)[0])).status).toBe(200);
});

it('shows progress, uses the selected image for generation and compares other revisions with it', async () => {
  const { get, html, post, draft, generate, original, revised, alternate, attachments, prompts, pause, setOutput, library } = await fixture();
  expect((await get(mainImage(await html(edit)))).body).toEqual(original);
  let resume!: () => void;
  pause(() => new Promise<void>(resolve => { resume = resolve; }));
  const data = await draft();
  const response = await post('generate', data);
  expect(response.status).toBe(303);
  const job = response.location!;
  expect(await html(job)).toContain('Generating image');
  expect(JSON.parse(String((await get(`${job}/progress`)).body))).toEqual({ busy: true });
  expect((await post('generate', data)).location).toBe(job);
  await vi.waitFor(() => expect(resume).toBeTypeOf('function'));
  resume();
  await vi.waitFor(async () => expect((await get(job)).status).toBe(303));
  expect(JSON.parse(String((await get(`${job}/progress`)).body))).toEqual({ busy: false });
  const first = (await get(job)).location!;
  expect((await get(mainImage(await html(first)))).body).toEqual(revised);
  expect(readFileSync(join(library, image))).toEqual(original);
  expect(readFileSync(join(library, revisions, '001.png'))).toEqual(revised);

  pause(async () => {});
  setOutput(alternate);
  const second = await generate(first);
  expect(attachments).toEqual([original, revised]);
  expect(prompts).toEqual(['Change the door to blue.', 'Change the door to blue.']);
  const editor = await html(second);
  const sidebar = editor.match(/<aside>([\s\S]*?)<\/aside>/)?.[1] ?? '';
  const thumbnails = await Promise.all(urls(sidebar).map(async url => (await get(url)).body));
  expect(thumbnails).toEqual([original, revised, alternate]);
  expect(links(sidebar, 'Original')).toEqual([edit]);
  expect(links(sidebar, '001.png')).toEqual([first]);
  expect(links(sidebar, '002.png')).toEqual([second]);

  const comparisonLinks = links(sidebar, 'Compare');
  expect(comparisonLinks.map(url => new URL(url, 'http://local').searchParams.get('compare'))).toEqual(['original', '001.png']);
  for (const [index, target] of [original, revised].entries()) {
    const comparison = await html(comparisonLinks[index]);
    expect(comparison).toContain('id="full-comparison"');
    expect(comparison).toContain('data-full-mode="side">Side by Side');
    expect(comparison).toContain('data-full-mode="flip">Flip');
    const bytes = await Promise.all(urls(comparison).map(async url => (await get(url)).body));
    expect(bytes).toEqual([alternate, target]);
    expect(links(comparison, 'Back')).toEqual([second]);
  }
});

it('accepts and restores with a stable 000 backup and reuses the deleted highest number', async () => {
  const { html, post, generate, save, original, revised, alternate, library } = await fixture();
  save(`${revisions}/002.png`, revised);
  save(`${revisions}/005.png`, alternate);
  const files = join(library, revisions);
  const canonical = join(library, image);
  const accepted = await post('accept', form(await html(edit), 'accept', '002.png'));
  expect(accepted.location).toBe(edit);
  expect(readFileSync(canonical)).toEqual(revised);
  expect(readFileSync(join(files, '000.png'))).toEqual(original);
  await post('accept', form(await html(edit), 'accept', '005.png'));
  expect(readFileSync(canonical)).toEqual(alternate);
  expect(readFileSync(join(files, '000.png'))).toEqual(original);
  await post('accept', form(await html(edit), 'accept', '000.png'));
  expect(readFileSync(canonical)).toEqual(original);
  await generate();
  expect(readdirSync(files).sort()).toEqual(['000.png', '002.png', '005.png', '006.png']);
  expect((await post('delete', form(await html(edit), 'delete', '006.png'))).status).toBe(303);
  await generate();
  expect(readdirSync(files).sort()).toEqual(['000.png', '002.png', '005.png', '006.png']);
  expect((await post('delete', new URLSearchParams({ image, target: 'original' }))).status).toBe(404);
  expect(readFileSync(canonical)).toEqual(original);
});

it('preserves the original and accepts no revision when generation produces an invalid image', async () => {
  const { post, draft, html, library, original, setOutput } = await fixture();
  setOutput(Buffer.from('invalid output'));
  const response = await post('generate', await draft());
  await vi.waitFor(async () => expect(await html(response.location!)).toContain('invalid PNG'));
  expect(readFileSync(join(library, image))).toEqual(original);
  expect(links(await html(edit), 'Compare')).toHaveLength(0);
});

it('attaches prompt references relative to the repo root alongside the selected revision', async () => {
  const { get, post, save, draft, revised, alternate, requests, prompts } = await fixture();
  const reference = 'location/city_street/shops-head-on.png';
  const detail = 'location/city_street/detail view.png';
  save(reference, alternate);
  save(detail);
  save(`${revisions}/001.png`, revised);
  const data = await draft(`${edit}&revision=001.png`);
  const windowsPath = `./${REFERENCE_ROOT}/${detail}`.replaceAll('/', '\\');
  data.set('prompt', `Match ${REFERENCE_ROOT}/${reference}. Use "${windowsPath}" for detail. Keep the angle of ${REFERENCE_ROOT}/${reference}.`);
  const response = await post('generate', data);
  expect(response.status).toBe(303);
  await vi.waitFor(async () => expect((await get(response.location!)).status).toBe(303));
  expect(requests).toEqual([[revised, alternate, await png('#c44020')]]);
  expect(prompts).toEqual(['Match Image 2. Use "Image 3" for detail. Keep the angle of Image 2.']);
});

it('reports missing prompt references before calling the image generator', async () => {
  const { post, draft, html, requests } = await fixture();
  const missing = `${REFERENCE_ROOT}/location/missing.png`;
  const data = await draft();
  data.set('prompt', `Match ${missing}.`);
  const response = await post('generate', data);
  expect(response.status).toBe(303);
  await vi.waitFor(async () => expect(await html(response.location!)).toContain(`Reference image is missing or outside its library folder: ${missing}`));
  expect(requests).toEqual([]);
});

it('rejects accepting artwork changed since the editor was opened', async () => {
  const { post, html, save, library, original, revised, alternate } = await fixture();
  save(`${revisions}/001.png`, revised);
  const accept = form(await html(edit), 'accept', '001.png');
  save(`${revisions}/001.png`, alternate);
  expect(await post('accept', accept)).toMatchObject({ status: 409, body: expect.stringContaining('The image changed') });
  expect(readFileSync(join(library, image))).toEqual(original);
  expect(readdirSync(join(library, revisions))).toEqual(['001.png']);
});
