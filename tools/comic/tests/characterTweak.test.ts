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
import { extractedImageName, onepassImageName, overlayImageName } from '../editor/characterStore';
import type { Codex } from '../codex';
import { withPreparedPrompt, submitPreparedPrompt } from './promptReviewAgent';

const roots: string[] = [];
afterEach(() => roots.splice(0).forEach(r => rmSync(r, { recursive: true, force: true })));

const W = 240;
const solid = (v: number, alpha = 255) => sharp(Buffer.from(Array.from({ length: W * W }, () => [v, v, v, alpha]).flat()), { raw: { width: W, height: W, channels: 4 } }).png().toBuffer();
const half = (v: number) => sharp(Buffer.from(Array.from({ length: W * W }, (_, k) => (k % W < W / 2 ? [v, v, v, 255] : [0, 0, 0, 0])).flat()), { raw: { width: W, height: W, channels: 4 } }).png().toBuffer();
const rgba = (b: Buffer) => sharp(b).ensureAlpha().raw().toBuffer();
const px = (raw: Buffer, x: number) => Array.from(raw.subarray(x * 4, x * 4 + 4));

async function seeded(agent: (dest: string, prompt: string) => Promise<void>, image?: 'extracted') {
  const root = mkdtempSync(join(tmpdir(), 'char-tweak-')); roots.push(root);
  const dir = join(root, 'comic_src/000_test'); mkdirSync(dir, { recursive: true });
  const panels = panelsTemplate('scene.md');
  panels.panels = [{ ...panels.panels[0], width: 10, height: 10, row: 0, column: 0, characters: [{ character: 'Ailan', action: 'a', mood: 'm', dialogue: '' }] }];
  writeFileSync(join(dir, 'panels.json'), JSON.stringify(panels));
  writeFileSync(join(dir, 'status.json'), JSON.stringify({ stage: 5, completed: [3, 4], accepted: { '3': [0], '4': [0] } }));
  writeFileSync(join(dir, '00_character.json'), JSON.stringify({ characters: [{ layerOrder: 0, drawRegion: { x: 1, y: 2, w: 3, h: 4 }, prompt: '', stage: 'render', ...(image ? { image } : {}) }] }));
  const sheet = join(root, 'agent_docs/comic_notes/reference_images', characterReference('Ailan')?.sheet ?? '');
  if (characterReference('Ailan')) { mkdirSync(dirname(sheet), { recursive: true }); writeFileSync(sheet, 'x'); }
  writeFileSync(join(dir, '00_background.png'), await solid(20));
  writeFileSync(join(dir, onepassImageName(0, 'Ailan')), await solid(200));
  if (image) {
    writeFileSync(join(dir, extractedImageName(0, 'Ailan')), await half(100));
    writeFileSync(join(dir, overlayImageName(0, 'Ailan')), await solid(100));
  }
  const codex = {
    runNonInteractive: async (_d, prompt, hooks) => { await agent(hooks!.generates!, prompt); return { exitCode: 0, output: '' }; },
    runInteractive: async () => { throw new Error('no'); },
  } as Codex;
  return { root, dir, jobs: new EditorJobs(root, withPreparedPrompt(codex)) };
}
type F = Awaited<ReturnType<typeof seeded>>;
const page = (f: F) => String(routeActions(f.jobs, 'GET', '/comics/000_test?panel=1&stage=5&character=ailan').body);
const tweak = (f: F, text = 'make the hair red') => routeActions(f.jobs, 'POST', '/comics/000_test/character-tweak', `panel=1&character=0&tweak=${encodeURIComponent(text)}`);

it('onepass tweak passes the source and a previous copy plus the tweak text, then replaces the onepass file', async () => {
  let seen = '', previousValue = -1;
  const f = await seeded(async (dest, prompt) => {
    seen = prompt;
    previousValue = (await rgba(readFileSync(JSON.parse(/ATTACH: (.+)/.exec(prompt)![1]).find((i: { role: string }) => i.role === 'previous image').path)))[0];
    writeFileSync(dest, await solid(77));
  });
  expect(tweak(f).status).toBe(303);
  await submitPreparedPrompt(f.jobs, '000_test');
  await expect.poll(() => f.jobs.get('000_test').state, { timeout: 15000 }).not.toBe('running');
  await settle(f.jobs, '000_test');
  expect(f.jobs.get('000_test').error ?? '').toBe('');
  expect(seen).toContain('# Revision');
  expect(seen).toContain('Start with Ailan as shown in the previous image.');
  expect(seen).toContain('Keep every other character visible in the Scene image in the complete output scene');
  expect(seen).toContain('# User Instruction\nmake the hair red');
  expect(seen).not.toContain(JSON.stringify('make the hair red'));
  expect(previousValue).toBe(200);
  expect((await rgba(readFileSync(join(f.dir, onepassImageName(0, 'Ailan')))))[0]).toBe(77);
  expect(f.jobs.get('000_test').prompts?.some(p => p.text.includes('make the hair red'))).toBe(true);
});

it('extracted tweak passes only the previous extracted copy, replaces it and rebuilds the overlay', async () => {
  let seen = '';
  const f = await seeded(async (dest, prompt) => { seen = prompt; writeFileSync(dest, await half(250)); }, 'extracted');
  tweak(f);
  await submitPreparedPrompt(f.jobs, '000_test');
  await expect.poll(() => f.jobs.get('000_test').state, { timeout: 15000 }).not.toBe('running');
  await settle(f.jobs, '000_test');
  expect(f.jobs.get('000_test').error ?? '').toBe('');
  expect(seen).toContain(JSON.stringify('make the hair red'));
  for (const name of ['00_background.png', onepassImageName(0, 'Ailan'), overlayImageName(0, 'Ailan')]) expect(seen).not.toContain(name);
  expect((await rgba(readFileSync(join(f.dir, extractedImageName(0, 'Ailan')))))[0]).toBe(250);
  const overlay = await rgba(readFileSync(join(f.dir, overlayImageName(0, 'Ailan'))));
  expect(px(overlay, 1)).toEqual([250, 250, 250, 255]);
  expect(px(overlay, 210)).toEqual([20, 20, 20, 255]);
});

it('an opaque extracted tweak fails and keeps the earlier files', async () => {
  const f = await seeded(async dest => { writeFileSync(dest, await solid(9)); }, 'extracted');
  const ex = readFileSync(join(f.dir, extractedImageName(0, 'Ailan'))), ov = readFileSync(join(f.dir, overlayImageName(0, 'Ailan')));
  tweak(f);
  await submitPreparedPrompt(f.jobs, '000_test');
  await expect.poll(() => f.jobs.get('000_test').generated, { timeout: 15000 }).toBeTruthy();
  await expect(f.jobs.settleGenerated('000_test', 'accept')).rejects.toThrow(/no transparency/); // checked when accepted; the review stays open
  expect(f.jobs.get('000_test').state).toBe('awaiting_prompt_review');
  expect(readFileSync(join(f.dir, extractedImageName(0, 'Ailan'))).equals(ex)).toBe(true);
  expect(readFileSync(join(f.dir, overlayImageName(0, 'Ailan'))).equals(ov)).toBe(true);
});

it('the context checkbox is enabled only when an image exists', async () => {
  const f = await seeded(async () => undefined);
  expect(page(f)).toMatch(/name="context" value="1"> Use Existing/);
  rmSync(join(f.dir, onepassImageName(0, 'Ailan')));
  expect(page(f)).toMatch(/name="context" value="1" disabled>/);
});
