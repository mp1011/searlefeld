import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import * as fs from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { runInNewContext } from 'node:vm';
import sharp from 'sharp';
import { afterEach, expect, it, vi } from 'vitest';
import type { Codex } from '../codex';
import { routeEditorRequest } from '../editor/actions';
import { EditorJobs } from '../editor/jobs';

const base = '/anonymous-characters';
vi.mock('node:fs', async importOriginal => {
  const actual = await importOriginal<typeof fs>();
  return { ...actual, renameSync: vi.fn(actual.renameSync) };
});
const roots: string[] = [];
afterEach(() => {
  vi.mocked(fs.renameSync).mockReset();
  roots.splice(0).forEach(root => rmSync(root, { recursive: true, force: true }));
});
const cutout = (color: string) => sharp({
  create: { width: 4, height: 8, channels: 4, background: color },
}).extend({ top: 1, bottom: 1, left: 1, right: 1, background: '#0000' }).png().toBuffer();
const imageUrls = (html: string) => [...html.matchAll(/<img src="([^"]+)"/g)].map(match => match[1]);
const field = (html: string, name: string) => html.match(new RegExp(`name="${name}" value="([^"]*)"`))?.[1] ?? '';

async function fixture() {
  const root = mkdtempSync(join(tmpdir(), 'comic-anonymous-'));
  roots.push(root);
  const library = join(root, 'agent_docs/comic_notes/reference_images/character/background/anonymous');
  const original = await cutout('#ff0000');
  const replacement = await cutout('#008000');
  type Request = { prompt: string; destination: string; inputs: { path: string; role: string }[]; options: object };
  const calls: Request[] = [];
  const attached: Buffer[][] = [];
  let output: (Buffer | undefined)[] = [original, replacement];
  let beforeRender: (call: number) => Promise<void> = async () => {};
  const codex = {
    async runNonInteractive(_cwd: string, prompt: string) {
      const request = JSON.parse(prompt.slice(prompt.indexOf('{\n'))) as Request;
      calls.push(request);
      attached.push(request.inputs.map(({ path }) => readFileSync(path)));
      const image = output[(calls.length - 1) % 2];
      await beforeRender(calls.length);
      if (image) writeFileSync(request.destination, image);
      return { exitCode: image ? 0 : 1, output: '' };
    },
  } as Codex;
  const jobs = new EditorJobs(root, codex);
  const get = (path: string) => routeEditorRequest(jobs, 'GET', path);
  const post = (html: string, values: Record<string, string> = {}) => routeEditorRequest(jobs, 'POST', `${base}/new`,
    new URLSearchParams({ request: field(html, 'request'), identifier: field(html, 'identifier'), prompt: 'A guest in a striped jacket', revision: field(html, 'revision'), ...values }).toString());
  const open = async () => String((await get(`${base}/new`)).body);
  const settled = async (url: string) => {
    await vi.waitFor(async () => expect(String((await get(url)).body)).not.toContain('Generating anonymous character'));
    return String((await get(url)).body);
  };
  const save = (filename: string, bytes = original) => {
    mkdirSync(library, { recursive: true });
    writeFileSync(join(library, filename), bytes);
  };
  return {
    root, library, original, replacement, calls, attached, get, post, open, settled, save,
    setOutput: (stand: Buffer, sit?: Buffer) => { output = [stand, sit]; },
    pause: (fn: typeof beforeRender) => { beforeRender = fn; },
  };
}

it('links from the editor home and lists each complete pair with usable, versioned stance URLs', async () => {
  const { get, save, original } = await fixture();
  const home = String((await get('/')).body);
  const galleryUrl = home.match(/href="([^"]+)">Anonymous Characters<\/a>/)?.[1];
  expect(galleryUrl).toBe(base);
  const empty = String((await get(galleryUrl!)).body);
  const addUrl = empty.match(/href="([^"]+)"[^>]*>Add New<\/a>/)?.[1];
  expect(addUrl).toBe(`${base}/new`);
  expect(imageUrls(empty)).toEqual([]);
  for (const filename of ['Guest_stand.png', 'Guest_sit.png', 'vendor_sit.png', 'vendor_stand.png', 'orphan_sit.png']) save(filename);
  const gallery = String((await get(galleryUrl!)).body);
  expect(gallery.match(/<article>/g)).toHaveLength(2);
  expect(gallery).not.toContain('orphan');
  for (const url of imageUrls(gallery)) {
    expect(url).toMatch(/_(stand|sit)\.png\?v=\w+$/);
    expect((await get(url)).body).toEqual(original);
  }
  expect(imageUrls(gallery)).toHaveLength(4);
  const form = String((await get(addUrl!)).body);
  expect(form).toContain('name="identifier"');
  expect(form).toContain('name="prompt"');
  expect(form).toContain('>Generate</button>');
});

it('warns while typing a case variant and requires confirmation for an identifier added after form load', async () => {
  const { open, post, get, save, calls } = await fixture();
  const stale = await open();
  save('guest_stand.png');
  save('guest_sit.png');
  const conflict = await post(stale, { identifier: 'GUEST' });
  expect(conflict.status).toBe(409);
  expect(String(conflict.body)).toContain('<div data-overwrite-warning>');
  expect(String(conflict.body)).toContain('will overwrite');
  expect(String(conflict.body)).toContain('A guest in a striped jacket');
  expect(calls).toHaveLength(0);

  const form = await open();
  const bundle = form.match(/<script src="([^"]*anonymous-characters\.js)" defer>/)?.[1];
  expect(bundle).toBeTruthy();
  const dataset = form.match(/data-revisions="([^"]*)"/)?.[1]?.replaceAll('&quot;', '"');
  const warning = { hidden: true };
  const checkbox = { checked: true, required: false };
  const revision = { value: '' };
  let input!: () => void;
  const identifier = { value: 'GUEST', addEventListener: (_name: string, listener: () => void) => { input = listener; } };
  const elements = { identifier, revision, overwrite: checkbox };
  runInNewContext(String((await get(bundle!)).body), {
    document: { querySelector: (selector: string) => selector === '[data-revisions]'
      ? { dataset: { revisions: dataset }, elements, querySelector: () => warning } : null },
  });
  input();
  expect(warning.hidden).toBe(false);
  expect(checkbox).toMatchObject({ checked: false, required: true });
  expect(revision.value).toBe(field(String(conflict.body), 'revision'));
  identifier.value = 'new-guest';
  input();
  expect(warning.hidden).toBe(true);
  expect(checkbox.required).toBe(false);
});

it('generates matching cutouts, suppresses duplicate submissions and replaces both previews on regeneration', async () => {
  const kit = await fixture();
  const { library, original, replacement, calls, attached, get, open, post, settled } = kit;
  let resume!: () => void;
  const gate = new Promise<void>(resolve => { resume = resolve; });
  kit.pause(async call => { if (call === 1) await gate; });
  const form = await open();
  const started = await post(form, { identifier: 'Guest' });
  expect(started.status).toBe(303);
  try {
    expect((await post(form, { identifier: 'Guest' })).location).toBe(started.location);
    expect((await post(await open(), { identifier: 'gUeSt' })).status).toBe(409);
    expect(String((await get(started.location!)).body)).toContain('Generating anonymous character');
    expect(calls).toHaveLength(1);
  } finally { resume(); }
  const generated = await settled(started.location!);
  expect(calls).toHaveLength(2);
  expect(calls[0]).toMatchObject({ options: { transparent_background: true }, inputs: [] });
  expect(calls[0].prompt).toMatch(/standing/i);
  expect(calls[1].prompt).toMatch(/sitting/i);
  expect(calls[1].inputs).toHaveLength(1);
  expect(calls[1].inputs[0].role).toMatch(/identity/i);
  expect(calls[1].inputs[0].path).not.toBe(join(library, 'guest_stand.png'));
  expect(attached[1]).toEqual([original]);
  expect(generated).toContain('A guest in a striped jacket');
  expect(readdirSync(library).sort()).toEqual(['guest_sit.png', 'guest_stand.png']);
  for (const [stance, bytes] of [['stand', original], ['sit', replacement]] as const) {
    const saved = readFileSync(join(library, `guest_${stance}.png`));
    expect(saved).toEqual(bytes);
    expect(await sharp(saved).metadata()).toMatchObject({ format: 'png', width: 6, height: 10, hasAlpha: true });
    expect((await sharp(saved).stats()).channels[3]).toMatchObject({ min: 0, max: 255 });
  }
  expect((await post(form, { identifier: 'Guest' })).location).toBe(started.location);
  expect((await post(generated)).status).toBe(409);
  kit.setOutput(replacement, original);
  const rerun = await post(generated, { overwrite: 'yes' });
  expect(rerun.status).toBe(303);
  const regenerated = await settled(rerun.location!);
  const urls = imageUrls(regenerated);
  expect(urls).toHaveLength(2);
  expect(urls).not.toEqual(imageUrls(generated));
  expect((await get(urls[0])).body).toEqual(replacement);
  expect((await get(urls[1])).body).toEqual(original);
  expect(attached[3]).toEqual([replacement]);
  expect(imageUrls(String((await get(base)).body))).toEqual(urls);
  expect(calls).toHaveLength(4);
});

it('rejects invalid and ambiguous paths and retains previous bytes on a failed or opaque render', async () => {
  const kit = await fixture();
  const { library, original, replacement, calls, open, post, settled, save } = kit;
  const form = await open();
  for (const identifier of ['../guest', 'nested/guest', 'guest\\name', 'guest.', 'CON', 'lpt9', 'guest:foo', 'a'.repeat(65)]) {
    expect((await post(form, { identifier })).status).toBe(400);
  }
  save('Collision_stand.png');
  save('collision_sit.png');
  expect((await post(form, { identifier: 'collision' })).status).toBe(409);
  expect(calls).toHaveLength(0);
  save('guest_stand.png');
  save('guest_sit.png');
  const failed = await post(form, { identifier: 'guest' });
  const confirmed = String(failed.body);
  const opaque = await sharp({ create: { width: 3, height: 3, channels: 4, background: '#123456' } }).png().toBuffer();
  const blank = await sharp({ create: { width: 3, height: 3, channels: 4, background: '#0000' } }).png().toBuffer();
  for (const sitting of [undefined, opaque, blank, Buffer.from('not a PNG')]) {
    kit.setOutput(replacement, sitting);
    const started = await post(confirmed, { request: field(await open(), 'request'), overwrite: 'yes' });
    expect(started.status).toBe(303);
    expect(await settled(started.location!)).toContain('role="alert"');
    expect(readFileSync(join(library, 'guest_stand.png'))).toEqual(original);
    expect(readFileSync(join(library, 'guest_sit.png'))).toEqual(original);
  }
});

it('preserves artwork if a destination changes while generation is in progress', async () => {
  const kit = await fixture();
  const { library, original, replacement, open, post, settled, save } = kit;
  save('guest_stand.png');
  save('guest_sit.png');
  const conflict = await post(await open(), { identifier: 'guest' });
  kit.pause(async call => {
    if (call === 2) save('guest_sit.png', replacement);
  });
  const started = await post(String(conflict.body), { overwrite: 'yes' });
  expect(started.status).toBe(303);
  expect(await settled(started.location!)).toContain('changed during generation');
  expect(readFileSync(join(library, 'guest_stand.png'))).toEqual(original);
  expect(readFileSync(join(library, 'guest_sit.png'))).toEqual(replacement);
});

it('restores the standing image when the second rename fails, then lets the user retry', async () => {
  const kit = await fixture();
  const { library, original, replacement, open, post, settled, save } = kit;
  save('guest_stand.png');
  save('guest_sit.png');
  kit.setOutput(replacement, replacement);
  const actual = await vi.importActual<typeof fs>('node:fs');
  const standing = join(library, 'guest_stand.png');
  const sitting = join(library, 'guest_sit.png');
  let standingWasReplaced = false;
  vi.mocked(fs.renameSync).mockImplementation((source, target) => {
    if (target === sitting) {
      standingWasReplaced = readFileSync(standing).equals(replacement);
      throw new Error('Could not replace sitting image');
    }
    actual.renameSync(source, target);
  });
  const conflict = await post(await open(), { identifier: 'guest' });
  const started = await post(String(conflict.body), { overwrite: 'yes' });
  expect(started.status).toBe(303);
  const failed = await settled(started.location!);
  expect(failed).toContain('Could not replace sitting image');
  expect(standingWasReplaced).toBe(true);
  expect(readFileSync(standing)).toEqual(original);
  expect(readFileSync(sitting)).toEqual(original);
  expect(readdirSync(library).sort()).toEqual(['guest_sit.png', 'guest_stand.png']);

  vi.mocked(fs.renameSync).mockReset();
  const retry = await post(failed, { overwrite: 'yes' });
  expect(retry.status).toBe(303);
  await settled(retry.location!);
  expect(readFileSync(standing)).toEqual(replacement);
  expect(readFileSync(sitting)).toEqual(replacement);
});

it('rejects an anonymous directory redirected outside the reference library', async () => {
  const { root, library, open, post, calls } = await fixture();
  mkdirSync(join(library, '..'), { recursive: true });
  const target = join(root, 'redirect');
  mkdirSync(target);
  symlinkSync(target, library, 'junction');
  expect((await post(await open(), { identifier: 'guest' })).status).toBe(409);
  expect(existsSync(join(target, 'guest_stand.png'))).toBe(false);
  expect(calls).toHaveLength(0);
});
