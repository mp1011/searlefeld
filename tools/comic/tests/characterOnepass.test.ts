import { afterEach, expect, it } from 'vitest';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import sharp from 'sharp';
import { characterReference } from '../stages/character_references';
import { panelsTemplate } from '../panels';
import { EditorJobs } from '../editor/jobs';
import { routeActions } from '../editor/actions';
import { settle } from './editorAccept';
import { onepassImageName, onepassPrompt } from '../editor/characterOnepass';
import { readCharacterRecord } from '../editor/characterStore';
import { readStatus } from '../status';
import { panelPixelSize } from '../stages/background';
import type { Codex } from '../codex';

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
  return { root, dir, size, jobs: new EditorJobs(root, codex) };
}
const page = (f: ReturnType<typeof fixture>) => String(routeActions(f.jobs, 'GET', '/comics/000_test?panel=1&stage=5&character=ailan').body);
const run = async (f: ReturnType<typeof fixture>, body = 'panel=1&character=0') => {
  expect(routeActions(f.jobs, 'POST', '/comics/000_test/character-render', body).status).toBe(303);
  await expect.poll(() => f.jobs.get('000_test').state, { timeout: 15000 }).not.toBe('running');
  expect(f.jobs.get('000_test').error ?? '').toBe('');
  await settle(f.jobs, '000_test');
};

it('Render writes the one-pass image; the page shows it with Regenerate and Accept and no Positional or Full Render controls', async () => {
  const f = fixture('render', async (dest, s) => { writeFileSync(dest, await fill(s.width, s.height, 250)); });
  writeFileSync(join(f.dir, '00_background.png'), await fill(f.size.width, f.size.height, 20));
  const before = page(f);
  expect(before).toContain('>Render</button>'); expect(before).not.toContain('Accept Character Image');
  await run(f);
  expect(await pixel(readFileSync(join(f.dir, onepassImageName(0, 'Ailan'))))).toBe(250);
  expect(onepassImageName(0, 'Ailan')).toBe('00_character_ailan_onepass.png');
  const after = page(f);
  expect(after).toContain('00_character_ailan_onepass.png'); expect(after).toContain('Regenerate'); expect(after).toContain('Accept Character Image');
  for (const gone of ['Positional', 'Full Render', 'Area of Effect', 'Reposition']) expect(after).not.toContain(gone);
});

it('the prompt names the source, reference sheets, placement action and optional prompt; a wrong-sized image is rejected', async () => {
  let bad = false; const prompts: string[] = [];
  const f = fixture('render', async (dest, s, prompt) => { prompts.push(prompt); writeFileSync(dest, bad ? await fill(7, 7, 1) : await fill(s.width, s.height, 90)); });
  writeFileSync(join(f.dir, '00_background.png'), await fill(f.size.width, f.size.height, 20));
  await run(f, 'panel=1&character=0&tweak=warmer');
  const p = prompts[0];
  for (const part of ['Place the character where this action puts them', characterReference('Ailan')!.sheet.split('/').pop()!,'"hi"', '"warmer"', 'directly affects', 'shadows']) expect(p).toContain(part);
  const source = /Using the comic image (.+) as the scene/.exec(p)![1];
  expect(source).not.toContain('00_background.png'); // a temporary copy of the source
  const before = readFileSync(join(f.dir, onepassImageName(0, 'Ailan')));
  bad = true;
  f.jobs.onepass('000_test', 1, 0);
  await expect.poll(() => f.jobs.get('000_test').state, { timeout: 15000 }).toBe('failed');
  expect(f.jobs.get('000_test').error).toMatch(/dimensions/);
  expect(readFileSync(join(f.dir, onepassImageName(0, 'Ailan'))).equals(before)).toBe(true);
});

it('the source of a later character is the previous character\'s approved image, not the bare background', async () => {
  const sources: number[] = [];
  const f = fixture('approved', async (dest, s, prompt) => {
    sources.push(await pixel(readFileSync(/Using the comic image (.+) as the scene/.exec(prompt)![1])));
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
    sources.push(await pixel(readFileSync(/Using the comic image (.+) as the scene/.exec(prompt)![1])));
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
  expect(prompts[0]).toContain('"bluer"');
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
  for (const n of NAMES.slice(0, 2)) expect(existsSync(join(f.dir, onepassImageName(0, n)))).toBe(false);
});

it('records saved at positional or full open in the Render phase', () => {
  for (const legacy of ['positional', 'full']) {
    const f = fixture(legacy);
    const res = routeActions(f.jobs, 'GET', '/comics/000_test?panel=1&stage=5&character=ailan');
    expect(res.status).toBe(200);
    expect(readCharacterRecord(f.dir, 0, 1).characters[0].stage).toBe('render');
    expect(String(res.body)).toContain('>Render</button>');
  }
});

it('onepassPrompt lists front layers', () => {
  const panel = panelsTemplate('s.md').panels[0];
  panel.characters = [{ character: 'Ailan', action: 'a', mood: 'm', dialogue: '' }];
  const text = onepassPrompt(panel, 0, { layerOrder: 2, prompt: '' }, 'src.png', [{ name: 'Sofa', order: 3, path: 'sofa.png' }], 'out.png', s => s);
  expect(text).toContain('layer order 3 "Sofa": sofa.png'); expect(text).toContain('out.png');
});
