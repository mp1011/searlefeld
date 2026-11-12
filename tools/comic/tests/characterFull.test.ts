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
import { fullImageName, fullPrompt, outsideDifference, parseEffectRect, restrictToRect } from '../editor/characterFull';
import { readCharacterRecord } from '../editor/characterStore';
import { panelPixelSize } from '../stages/background';
import type { Codex } from '../codex';

const roots: string[] = [];
afterEach(() => roots.splice(0).forEach(r => rmSync(r, { recursive: true, force: true })));

const fill = (w: number, h: number, v: number) => sharp(Buffer.alloc(w * h * 3, v), { raw: { width: w, height: h, channels: 3 } }).png().toBuffer();
const pixels = async (b: Buffer) => (await sharp(b).ensureAlpha().raw().toBuffer({ resolveWithObject: true }));

it('restrictToRect keeps base outside and generated inside', async () => {
  const out = await pixels(await restrictToRect(await fill(10, 10, 10), await fill(10, 10, 200), { x: 2, y: 3, w: 4, h: 5 }));
  for (let y = 0; y < 10; y++) for (let x = 0; x < 10; x++) {
    const inside = x >= 2 && x < 6 && y >= 3 && y < 8;
    expect(out.data[(y * 10 + x) * 4]).toBe(inside ? 200 : 10);
  }
});

it('restrictToRect rejects differing sizes', async () => {
  await expect(restrictToRect(await fill(10, 10, 1), await fill(9, 10, 1), { x: 0, y: 0, w: 1, h: 1 })).rejects.toThrow(/dimensions/);
});

it('prompt carries rect, reference, extra prompt and background matching', () => {
  const panel = panelsTemplate('s.md').panels[0];
  panel.characters = [{ character: 'Ailan', action: 'a', mood: 'm', dialogue: '' }];
  const text = fullPrompt(panel, 0, { layerOrder: 2, prompt: 'smile' }, { x: 11, y: 22, w: 33, h: 44 }, 'base.png', 'ph.png', [], 'out.png', s => `REF:${s}`);
  for (const part of ['x=11', 'y=22', 'width=33', 'height=44', 'REF:', '"smile"', 'background', 'ph.png']) expect(text).toContain(part);
});

it('outsideDifference counts only changed pixels outside the rect', async () => {
  const a = await fill(10, 10, 10), b = await fill(10, 10, 200);
  expect(await outsideDifference(a, b, { x: 0, y: 0, w: 10, h: 10 })).toBe(0);
  expect(await outsideDifference(a, b, { x: 0, y: 0, w: 5, h: 10 })).toBe(1);
  expect(await outsideDifference(a, await fill(10, 10, 20), { x: 0, y: 0, w: 1, h: 1 })).toBe(0);
});

it('parseEffectRect clamps to the panel and must contain the placeholder', () => {
  const size = { width: 100, height: 100 }, ph = { x: 30, y: 40, w: 10, h: 20 };
  expect(parseEffectRect('{"x":-5,"y":20,"w":200,"h":60}', size, ph)).toEqual({ x: 0, y: 20, w: 100, h: 60 });
  expect(() => parseEffectRect('{"x":31,"y":40,"w":50,"h":50}', size, ph)).toThrow(/contain/);
  expect(() => parseEffectRect('nope', size, ph)).toThrow(/valid/);
  expect(() => parseEffectRect('{"x":1}', size, ph)).toThrow(/numeric/);
});

it('an optional prompt without an existing render is added as extra direction', () => {
  const panel = panelsTemplate('s.md').panels[0];
  panel.characters = [{ character: 'Ailan', action: 'a', mood: 'm', dialogue: '' }];
  const text = fullPrompt(panel, 0, { layerOrder: 0, prompt: '' }, { x: 1, y: 2, w: 3, h: 4 }, 'base.png', 'ph.png', [], 'out.png', s => s, { tweak: 'warmer light' });
  expect(text).toContain('"warmer light"'); expect(text).not.toContain('Revise the existing');
});

it('prompt asks for a tweak, previous render and a character rectangle file', () => {
  const panel = panelsTemplate('s.md').panels[0];
  panel.characters = [{ character: 'Ailan', action: 'a', mood: 'm', dialogue: '' }];
  const text = fullPrompt(panel, 0, { layerOrder: 0, prompt: '' }, { x: 1, y: 2, w: 3, h: 4 }, 'base.png', 'ph.png', [], 'out.png', s => s, { tweak: 'bluer shirt', previous: 'prev.png', rectFile: 'rect.json' });
  for (const part of ['"bluer shirt"', 'prev.png', 'rect.json', 'rectangle around the character']) expect(text).toContain(part);
});

function fixture(agent: (dest: string, size: { width: number; height: number }, prompt: string) => Promise<void>) {
  const root = mkdtempSync(join(tmpdir(), 'char-full-')); roots.push(root);
  const dir = join(root, 'comic_src/000_test'); mkdirSync(dir, { recursive: true });
  const panels = panelsTemplate('scene.md');
  panels.panels = [{ ...panels.panels[0], width: 10, height: 10, row: 0, column: 0, characters: [{ character: 'Ailan', action: 'a', mood: 'm', dialogue: '' }] }];
  writeFileSync(join(dir, 'panels.json'), JSON.stringify(panels));
  writeFileSync(join(dir, 'status.json'), JSON.stringify({ stage: 5, completed: [3, 4], accepted: { '3': [0], '4': [0] } }));
  writeFileSync(join(dir, '00_character.json'), JSON.stringify({ characters: [{ layerOrder: 0, drawRegion: { x: 1, y: 1, w: 10, h: 10 }, prompt: 'hi', stage: 'full', placeholderRect: { x: 30, y: 40, w: 10, h: 20 } }] }));
  const sheet = join(root, 'agent_docs/comic_notes/reference_images', characterReference('Ailan')!.sheet);
  mkdirSync(dirname(sheet), { recursive: true }); writeFileSync(sheet, 'x');
  const size = panelPixelSize(panels.panels[0]);
  const codex: Codex = {
    runNonInteractive: async (_d, prompt) => { await agent(/Store the result as a PNG in (.+)\./.exec(prompt)![1], size, prompt); return { exitCode: 0, output: '' }; },
    runInteractive: async () => { throw new Error('no'); },
  } as Codex;
  return { dir, size, jobs: new EditorJobs(root, codex) };
}

it('publishes the integrated scene including effects outside the rect, rejects bad sizes, and confirm approves', async () => {
  let bad = false;
  const f = fixture(async (dest, s, prompt) => {
    const scene = await pixels(readFileSync(/Using the comic image (.+) as the scene/.exec(prompt)![1]));
    expect(scene.data[0]).toBe(20);
    // The scene stays clean; the positioned cutout is supplied separately as inspiration.
    expect(scene.data[(50 * s.width + 35) * 4]).toBe(20);
    const reference = await pixels(readFileSync(/The separate transparent character reference (.+) provides/.exec(prompt)![1]));
    expect(reference.data[(50 * s.width + 35) * 4]).toBe(100);
    expect(prompt).toContain('Redraw the character');
    expect(prompt).toContain('exactly the same position, size and pose');
    expect(prompt).toContain('contact and cast shadows');
    expect(prompt).toContain('environmental deformations');
    const rect = /to (\S+\.rect\.json)\./.exec(prompt)?.[1];
    if (rect) writeFileSync(rect, JSON.stringify({ x: 0, y: 0, w: s.width, h: s.height }));
    writeFileSync(dest, bad ? await fill(7, 7, 99) : await fill(s.width, s.height, 250));
  });
  writeFileSync(join(f.dir, '00_background.png'), await fill(f.size.width, f.size.height, 20));
  writeFileSync(join(f.dir, '00_character_0_placeholder.png'), await fill(f.size.width, f.size.height, 100));
  expect(routeActions(f.jobs, 'POST', '/comics/000_test/character-full-confirm', 'panel=1&character=0').status).toBe(400);
  expect(routeActions(f.jobs, 'POST', '/comics/000_test/character-full-render', 'panel=1&character=0').status).toBe(303);
  await expect.poll(() => f.jobs.get('000_test').state, { timeout: 15000 }).not.toBe('running');
  expect(f.jobs.get('000_test').error ?? '').toBe('');
  await settle(f.jobs, '000_test');
  const out = await pixels(readFileSync(join(f.dir, fullImageName(0, 0))));
  const at = (x: number, y: number) => out.data[(y * out.info.width + x) * 4];
  expect(at(0, 0)).toBe(250); expect(at(29, 40)).toBe(250); expect(at(40, 40)).toBe(250); expect(at(35, 50)).toBe(250);
  expect(String(routeActions(f.jobs, 'GET', '/comics/000_test?panel=1&stage=5&character=ailan').body)).toContain('Confirm Full Render'); const fullPage = String(routeActions(f.jobs, 'GET', '/comics/000_test?panel=1&stage=5&character=ailan').body); expect(fullPage).toContain('name="tweak"'); expect(fullPage).toContain('Render Full'); expect(fullPage).not.toContain('Return to'); expect(fullPage.match(/<figure>/g)).toHaveLength(1);

  const before = readFileSync(join(f.dir, fullImageName(0, 0)));
  bad = true;
  f.jobs.full('000_test', 1, 0);
  await expect.poll(() => f.jobs.get('000_test').state, { timeout: 15000 }).toBe('failed');
  expect(f.jobs.get('000_test').error).toMatch(/dimensions/);
  expect(readFileSync(join(f.dir, fullImageName(0, 0))).equals(before)).toBe(true);

  routeActions(f.jobs, 'POST', '/comics/000_test/character-full-confirm', 'panel=1&character=0');
  expect(readCharacterRecord(f.dir, 0, 1).characters[0].stage).toBe('approved');
  expect(existsSync(join(f.dir, fullImageName(0, 0)))).toBe(true);
});

it('discards a render that alters the background outside its rectangle, and publishes a tweak using the previous render', async () => {
  let mode: 'wide' | 'tweak' = 'wide'; let previousSeen = 0;
  const f = fixture(async (dest, s, prompt) => {
    const rect = /to (\S+\.rect\.json)\./.exec(prompt)![1];
    if (mode === 'wide') writeFileSync(rect, JSON.stringify({ x: 30, y: 40, w: 10, h: 20 }));
    else {
      writeFileSync(rect, JSON.stringify({ x: 30, y: 40, w: 10, h: 20 }));
      const prev = /existing full render (\S+) \(/.exec(prompt)![1];
      previousSeen = (await pixels(readFileSync(prev))).data[0];
      expect(prompt).toContain('"darker"');
    }
    writeFileSync(dest, await fill(s.width, s.height, mode === 'wide' ? 250 : 21));
  });
  writeFileSync(join(f.dir, '00_background.png'), await fill(f.size.width, f.size.height, 20));
  writeFileSync(join(f.dir, '00_character_0_placeholder.png'), await fill(f.size.width, f.size.height, 100));
  f.jobs.full('000_test', 1, 0);
  await expect.poll(() => f.jobs.get('000_test').state, { timeout: 15000 }).toBe('failed');
  expect(f.jobs.get('000_test').error).toMatch(/background outside/);
  expect(existsSync(join(f.dir, fullImageName(0, 0)))).toBe(false);

  writeFileSync(join(f.dir, fullImageName(0, 0)), await fill(f.size.width, f.size.height, 20));
  mode = 'tweak';
  routeActions(f.jobs, 'POST', '/comics/000_test/character-full-render', 'panel=1&character=0&tweak=darker');
  await expect.poll(() => f.jobs.get('000_test').state, { timeout: 15000 }).toBe('succeeded');
  expect(previousSeen).toBe(20);
  expect((await pixels(readFileSync(join(f.dir, fullImageName(0, 0))))).data[(50 * f.size.width + 35) * 4]).toBe(21);
});

it('prompt with a saved area of effect states it and does not ask the agent for a rectangle', () => {
  const panel = panelsTemplate('s.md').panels[0];
  panel.characters = [{ character: 'Ailan', action: 'a', mood: 'm', dialogue: '' }];
  const text = fullPrompt(panel, 0, { layerOrder: 0, prompt: '' }, { x: 1, y: 2, w: 3, h: 4 }, 'base.png', 'ph.png', [], 'out.png', s => s, { effectRect: { x: 5, y: 6, w: 70, h: 80 } });
  expect(text).toContain('area of effect is fixed'); expect(text).toContain('width=70'); expect(text).not.toContain('rectangle around the character');
});

it('saves the agent-chosen area of effect once and then reuses it without asking again', async () => {
  const asked: boolean[] = [];
  const f = fixture(async (dest, s, prompt) => {
    asked.push(/\.rect\.json/.test(prompt));
    if (/\.rect\.json/.test(prompt)) writeFileSync(/to (\S+\.rect\.json)\./.exec(prompt)![1], JSON.stringify({ x: 0, y: 0, w: s.width, h: s.height }));
    else expect(prompt).toContain(`x=0, y=0, width=${s.width}, height=${s.height}`);
    writeFileSync(dest, await fill(s.width, s.height, 250));
  });
  writeFileSync(join(f.dir, '00_background.png'), await fill(f.size.width, f.size.height, 20));
  writeFileSync(join(f.dir, '00_character_0_placeholder.png'), await fill(f.size.width, f.size.height, 100));
  expect(readCharacterRecord(f.dir, 0, 1).characters[0].effectRect).toBeUndefined();
  for (let n = 0; n < 2; n++) {
    f.jobs.full('000_test', 1, 0);
    await expect.poll(() => f.jobs.get('000_test').state, { timeout: 15000 }).not.toBe('running');
    expect(f.jobs.get('000_test').error ?? '').toBe('');
    await settle(f.jobs, '000_test');
  }
  expect(asked).toEqual([true, false]);
  expect(readCharacterRecord(f.dir, 0, 1).characters[0].effectRect).toEqual({ x: 0, y: 0, w: f.size.width, h: f.size.height });
});

it('the Area of Effect view shows and saves the rectangle, which must contain the positional rectangle', async () => {
  const f = fixture(async () => undefined);
  const { routeCropAction } = await import('../editor/actions');
  const main = String(routeActions(f.jobs, 'GET', '/comics/000_test?panel=1&stage=5&character=ailan').body);
  expect(main).toContain('Show Area of Effect');
  const view = String(routeActions(f.jobs, 'GET', '/comics/000_test?panel=1&stage=5&character=ailan&effect=1').body);
  expect(view).toContain('data-placeholder-rect'); expect(view).toContain('Save Area of Effect'); expect(view).toContain('value="30"');
  const post = (b: string) => routeCropAction(f.jobs, 'POST', '/comics/000_test/character-effect', `panel=1&character=0&${b}`);
  expect((await post('x=31&y=40&width=50&height=50'))?.status).toBe(400);
  expect(readCharacterRecord(f.dir, 0, 1).characters[0].effectRect).toBeUndefined();
  expect((await post('x=10&y=20&width=50&height=60'))?.status).toBe(303);
  expect(readCharacterRecord(f.dir, 0, 1).characters[0].effectRect).toEqual({ x: 10, y: 20, w: 50, h: 60 });
});
