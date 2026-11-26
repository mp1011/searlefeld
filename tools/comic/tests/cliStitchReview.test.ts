import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import sharp from 'sharp';
import { afterEach, describe, expect, it } from 'vitest';
import type { Codex } from '../codex';
import { dispatch } from '../dispatch';
import { readPending, saveCliReview } from '../cliReview';
import { MODIFY_KEY, MODIFY_REQUEST_FILE, modifyFinishedComic } from '../modifyComic';
import { panelsTemplate, type Panel } from '../panels';
import { stageHandlers } from '../stages';
import { characterReference } from '../stages/character_references';
import { speechFileName } from '../stages/speech';
import { COMIC_FILE, COMIC_PREV_FILE, colorFileName } from '../stages/stitch';
import { writeStatus } from '../status';
import { reviewCodex } from './cliReviewCodex';

const roots: string[] = [];
afterEach(() => roots.splice(0).forEach((r) => rmSync(r, { recursive: true, force: true })));

const solid = (hex: string, w = 12, h = 12) => sharp({ create: { width: w, height: h, channels: 3, background: hex } }).png().toBuffer();
const base = (): Panel => ({ ...panelsTemplate('x.md').panels[0], width: 50, height: 100 });
const sketch = (column: number): Panel => ({
  ...base(), column, style: 'sketch', background: { reference: 'loft.png', description: 'room' },
  characters: [{ character: 'Roko', action: 'sits', mood: 'calm', dialogue: 'hi' }],
});

async function fixture(panels: Panel[], stage = 7) {
  const root = mkdtempSync(join(tmpdir(), 'cli-stitch-')); roots.push(root);
  const dir = join(root, 'comic_src', '000_test');
  mkdirSync(dir, { recursive: true });
  const library = join(root, 'agent_docs', 'comic_notes', 'reference_images');
  for (const ref of ['loft.png', characterReference('Roko')!.sheet]) {
    mkdirSync(dirname(join(library, ref)), { recursive: true });
    writeFileSync(join(library, ref), await solid('#445566'));
  }
  writeFileSync(join(dir, 'panels.json'), JSON.stringify({ ...panelsTemplate('x.md'), panels }));
  for (let i = 0; i < panels.length; i++) writeFileSync(join(dir, speechFileName(i)), await solid('#888888'));
  writeStatus(dir, { stage, completed: [1, 2, 3, 4, 5, 6, ...(stage > 7 ? [7] : [])] });
  return { root, dir };
}
async function session(dir: string, codex: Codex, answers: (string | (() => string))[]) {
  const logs: string[] = [], asked: string[] = [];
  answers = ['', ...answers];
  const ask = async (q: string) => { if (asked.length > 40) throw new Error(`runaway menu: ${q}`); asked.push(q); const a = answers.shift() ?? 'q'; return typeof a === 'function' ? a() : a; };
  await dispatch(dir, { handlers: stageHandlers, codex, ask, log: (m) => logs.push(m) });
  return { logs, asked };
}
const leftovers = (dir: string) => readdirSync(dir).filter((f) => /\.(cli-|prepared)/.test(f));

describe('colour conversion review', () => {
  it('reviews each sketch panel separately with ordered previews and never generates the next panel unseen', async () => {
    const { dir } = await fixture([sketch(0), sketch(1)]);
    const { codex, log } = reviewCodex(() => solid('#ffff00'));
    await session(dir, codex, ['n', 'q']); // leave panel 0 pending
    expect(log.generate).toHaveLength(0);
    expect(log.prepare).toHaveLength(1); // panel 1 is not even prepared
    const p0 = readPending(dir, 'color-00')!;
    expect(p0.request.inputs[0]).toMatchObject({ path: join(dir, speechFileName(0)) });
    expect(p0.request.inputs.map((i) => i.role)).toContain('character identity reference sheet');
    expect(readPending(dir, 'color-01')).toBeUndefined();

    await session(dir, codex, ['y', 'n', 'q']); // submit panel 0, panel 1 prepared and left pending
    expect(log.generate).toHaveLength(1);
    expect(log.generate[0].request.prompt).toBe(p0.request.prompt);
    expect(log.generate[0].request.inputs).toEqual(p0.request.inputs.map(({ path, role }) => ({ path, role })));
    expect(readFileSync(join(dir, colorFileName(0)))).toEqual(await solid('#ffff00'));
    expect(existsSync(join(dir, colorFileName(1)))).toBe(false);
    expect(readPending(dir, 'color-01')).toBeDefined();
    expect(readPending(dir, 'color-00')).toBeUndefined();

    await session(dir, codex, ['y', 'y']); // submit panel 1 then accept
    expect(log.generate).toHaveLength(2);
    expect(existsSync(join(dir, COMIC_FILE))).toBe(true);
    expect(leftovers(dir)).toEqual([]);
  });

  it('runs an edited request exactly; restart and cancel never generate', async () => {
    const { dir, root } = await fixture([sketch(0)]);
    const { codex, log } = reviewCodex(() => solid('#00ffff'));
    await session(dir, codex, ['n', 'q']);
    await session(dir, codex, ['n', 'q']); // restart
    expect(log.generate).toHaveLength(0);
    const edit = () => {
      const p = readPending(dir, 'color-00')!;
      const form = new URLSearchParams({ revision: p.request.revision, prompt: 'EDITED', options: '{}', unresolved: '' });
      for (const i of p.request.inputs.slice().reverse()) { form.append('path', i.path); form.append('role', i.role); }
      saveCliReview(root, '000_test', 'color-00', form);
      return 'y';
    };
    await session(dir, codex, [edit, 'y', 'q']);
    expect(log.generate).toHaveLength(1);
    expect(log.generate[0].request.prompt).toBe('EDITED');
    expect(log.generate[0].request.inputs.at(-1)!.path).toBe(join(dir, speechFileName(0)));

    const other = await fixture([sketch(0)]);
    const r2 = reviewCodex(() => solid('#00ffff'));
    await session(other.dir, r2.codex, ['c', 'q']);
    expect(r2.log.generate).toHaveLength(0);
    expect(existsSync(join(other.dir, colorFileName(0)))).toBe(false);
    expect(readPending(other.dir, 'color-00')).toBeUndefined();
  });
});

describe('final comic tweak review', () => {
  it('retries a second final edit after restart without restitching the earlier approved image', async () => {
    const { dir } = await fixture([base()]);
    const previous = await solid('#123456'), generated = await solid('#abcdef');
    const { codex, log } = reviewCodex(() => log.generate.length === 1 ? previous : generated);
    let destination = '';
    const blockSave = () => {
      destination = readPending(dir, 'final-00')!.request.destination;
      mkdirSync(destination);
      return 'y';
    };
    await session(dir, codex, ['n', 'first edit', 'y', 'n', 'second edit', blockSave, 'q']);
    expect(log.generate).toHaveLength(2);
    expect(readFileSync(join(dir, COMIC_FILE))).toEqual(previous);
    rmdirSync(destination);
    const resumed = await session(dir, codex, ['n', 'r', 'y']);
    expect(resumed.asked.some(question => question.includes('r = retry image save'))).toBe(true);
    expect(log.generate).toHaveLength(2);
    expect(readFileSync(join(dir, COMIC_PREV_FILE))).toEqual(previous);
    expect(readFileSync(join(dir, COMIC_FILE))).toEqual(generated);
  });

  it('prepares only; cancel preserves final and previous images; submission publishes and keeps the previous image', async () => {
    const { dir } = await fixture([base()]);
    const { codex, log } = reviewCodex(() => solid('#123456', 2400, 2400));
    await session(dir, codex, ['n', 'make it brighter', 'c', 'q']);
    expect(log.prepare).toHaveLength(1);
    expect(log.generate).toHaveLength(0);
    expect(existsSync(join(dir, COMIC_PREV_FILE))).toBe(false);
    expect(readPending(dir, 'final-00')).toBeUndefined();
    expect(leftovers(dir)).toEqual([]);

    const before = readFileSync(join(dir, COMIC_FILE));
    await session(dir, codex, ['n', 'make it brighter', 'n', 'q']);
    expect(log.generate).toHaveLength(0);
    expect(readFileSync(join(dir, COMIC_FILE))).toEqual(before);
    await session(dir, codex, ['n', 'y', 'y']); // resume without a second preparation, submit, accept
    expect(log.prepare).toHaveLength(2);
    expect(log.generate).toHaveLength(1);
    expect(readFileSync(join(dir, COMIC_PREV_FILE))).toEqual(before);
    expect(readFileSync(join(dir, COMIC_FILE))).toEqual(await solid('#123456', 2400, 2400));
    expect(leftovers(dir)).toEqual([]);
  });
});

describe('Modify Finished Comic', () => {
  const ctxFor = (dir: string, codex: Codex, answers: string[]) => {
    const logs: string[] = [];
    return { logs, ctx: { comicDir: dir, codex, ask: async () => answers.shift() ?? 'n', log: (m: string) => logs.push(m) } };
  };
  const setInteractive = (codex: Codex, fn: (dir: string, prompt: string) => Promise<number>) => { (codex as { runInteractive: unknown }).runInteractive = fn; };

  it('runs a preparation-only session; a prepared request waits for review, then replaces the target keeping the previous image', async () => {
    const { dir } = await fixture([base()], 8);
    writeFileSync(join(dir, COMIC_FILE), await solid('#000000'));
    const { codex, log } = reviewCodex(() => solid('#abcdef'));
    let sessions = 0;
    setInteractive(codex, async (_d, prompt) => {
      sessions++;
      expect(prompt).toContain('Do NOT generate');
      writeFileSync(join(dir, MODIFY_REQUEST_FILE), JSON.stringify({ target: COMIC_FILE, prompt: 'FULL PROMPT', inputs: [{ path: join(dir, COMIC_FILE), role: 'edit target' }], options: { quality: 'high' } }));
      return 0;
    });
    const first = ctxFor(dir, codex, ['n']);
    await modifyFinishedComic(first.ctx);
    expect(sessions).toBe(1);
    expect(log.generate).toHaveLength(0);
    expect(log.prepare).toHaveLength(0); // already fully specified
    expect(first.logs.join('\n')).toMatch(/cli-review\/000_test\/modify-00/);
    expect(readFileSync(join(dir, COMIC_FILE))).toEqual(await solid('#000000'));
    const pending = readPending(dir, MODIFY_KEY)!;

    const second = ctxFor(dir, codex, ['y']); // restart: resumes, no new session
    await modifyFinishedComic(second.ctx);
    expect(sessions).toBe(1);
    expect(log.generate).toHaveLength(1);
    expect(log.generate[0].request).toMatchObject({ prompt: 'FULL PROMPT', options: { quality: 'high' } });
    expect(log.generate[0].hooks?.reviewed).toBe(pending.request.revision);
    expect(readFileSync(join(dir, COMIC_FILE))).toEqual(await solid('#abcdef'));
    expect(readFileSync(join(dir, 'comic_full.prev.png'))).toEqual(await solid('#000000'));
    expect(readPending(dir, MODIFY_KEY)).toBeUndefined();
    expect(leftovers(dir)).toEqual([]);
  });

  it('rejects an out-of-folder target, reports no request, and cancel preserves artwork', async () => {
    const { dir } = await fixture([base()], 8);
    writeFileSync(join(dir, COMIC_FILE), await solid('#000000'));
    const { codex, log } = reviewCodex(() => solid('#abcdef'));
    setInteractive(codex, async () => {
      writeFileSync(join(dir, MODIFY_REQUEST_FILE), JSON.stringify({ target: '../x.png', prompt: 'p', inputs: [{ path: join(dir, COMIC_FILE), role: 'r' }] }));
      return 0;
    });
    const bad = ctxFor(dir, codex, []);
    await modifyFinishedComic(bad.ctx);
    expect(bad.logs.join('\n')).toContain('directly inside the comic folder');
    expect(log.generate).toHaveLength(0);
    expect(readPending(dir, MODIFY_KEY)).toBeUndefined();

    setInteractive(codex, async () => 0);
    const none = ctxFor(dir, codex, []);
    await modifyFinishedComic(none.ctx);
    expect(none.logs.join('\n')).toContain('No image change was requested');

    setInteractive(codex, async () => {
      writeFileSync(join(dir, MODIFY_REQUEST_FILE), JSON.stringify({ target: COMIC_FILE, prompt: 'p', inputs: [{ path: join(dir, COMIC_FILE), role: 'r' }] }));
      return 0;
    });
    await modifyFinishedComic(ctxFor(dir, codex, ['c']).ctx);
    expect(log.generate).toHaveLength(0);
    expect(readFileSync(join(dir, COMIC_FILE))).toEqual(await solid('#000000'));
    expect(existsSync(join(dir, 'comic_full.prev.png'))).toBe(false);
  });

  it('reports an invalid staged image in the terminal and rejects resubmission of its revision', async () => {
    const { dir } = await fixture([base()], 8);
    const original = await solid('#000000');
    writeFileSync(join(dir, COMIC_FILE), original);
    const { codex, log } = reviewCodex(() => sharp(original).jpeg().toBuffer());
    setInteractive(codex, async () => {
      writeFileSync(join(dir, MODIFY_REQUEST_FILE), JSON.stringify({
        target: COMIC_FILE, prompt: 'FULL PROMPT', inputs: [{ path: join(dir, COMIC_FILE), role: 'edit target' }], options: {},
      }));
      return 0;
    });
    const first = ctxFor(dir, codex, ['y']);
    await modifyFinishedComic(first.ctx);
    expect(first.logs.join('\n')).toContain('invalid PNG');
    const retry = ctxFor(dir, codex, ['y']);
    await modifyFinishedComic(retry.ctx);
    expect(retry.logs.join('\n')).toContain('This revision was already submitted');
    expect(log.generate).toHaveLength(1);
    expect(readFileSync(join(dir, COMIC_FILE))).toEqual(original);
    expect(existsSync(join(dir, COMIC_PREV_FILE))).toBe(false);
  });
});
