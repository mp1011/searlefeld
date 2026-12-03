import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import sharp from 'sharp';
import { afterEach, describe, expect, it } from 'vitest';
import type { Codex } from '../codex';
import { dispatch } from '../dispatch';
import { cancelCliReview, cliReviewView, readPending, reviewAndGenerate, saveCliReview } from '../cliReview';
import { EditorJobs } from '../editor/jobs';
import { routeActions } from '../editor/actions';
import { panelsTemplate, type Panel } from '../panels';
import { stageHandlers } from '../stages';
import { characterFileName, characterLayerFileName, foregroundMaskFileName } from '../stages/character';
import { keyToAlpha } from '../stages/layers';
import { stitchFullBackground } from '../detailStrip';
import { panelRect, readComicLayout } from '../stages/stitch';
import { writeStatus } from '../status';
import { withGenerationRules } from '../generationRules';
import { reviewCodex } from './cliReviewCodex';

const roots: string[] = [];
afterEach(() => roots.splice(0).forEach((r) => rmSync(r, { recursive: true, force: true })));

const solid = (c: { r: number; g: number; b: number }) => sharp({ create: { width: 10, height: 10, channels: 3, background: c } }).png().toBuffer();
const keyed = async () => sharp(await solid({ r: 255, g: 0, b: 255 })).composite([{ input: await solid({ r: 255, g: 0, b: 0 }), left: 3, top: 3, blend: 'over' }]).png().toBuffer();
const panel = (foreground?: string): Panel => ({
  ...panelsTemplate('x.md').panels[0], style: 'inked', width: 50, height: 50, background: { mode: 'generate', description: 'room', foreground },
  characters: [{ character: 'Roko', action: 'slouches', mood: 'bored', dialogue: '' }],
});

async function fixture(panels: Panel[]) {
  const root = mkdtempSync(join(tmpdir(), 'cli-review-')); roots.push(root);
  const dir = join(root, 'comic_src', '000_test');
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'panels.json'), JSON.stringify({ ...panelsTemplate('x.md'), panels }));
  for (let i = 0; i < panels.length; i++) writeFileSync(join(dir, `0${i}_background.png`), await solid({ r: 10, g: 20, b: 30 }));
  writeStatus(dir, { stage: 5, completed: [1, 2, 3, 4] });
  return { root, dir };
}

/** Runs the real dispatch/stage menus with scripted answers; every answer consumed is recorded. */
async function session(dir: string, codex: Codex, answers: (string | (() => string))[]) {
  const logs: string[] = [], asked: string[] = [];
  answers = ['', ...answers]; // dispatch first offers to revisit an approved stage; empty continues
  const ask = async (q: string) => { if (asked.length > 40) throw new Error(`runaway menu: ${q}`); asked.push(q); const a = answers.shift() ?? 'q'; return typeof a === 'function' ? a() : a; };
  await dispatch(dir, { handlers: stageHandlers, codex, ask, log: (m) => logs.push(m) });
  return { logs, asked };
}
const bytes = (path: string) => (existsSync(path) ? readFileSync(path) : null);
const leftovers = (dir: string) => readdirSync(dir).filter((f) => /\.(cli-|prepared)/.test(f));

describe('CLI character review', () => {
  it('updates the saved full detail strip when a panel scene is generated from the CLI', async () => {
    const data = panel();
    const { dir } = await fixture([data]);
    await stitchFullBackground(dir);
    const background = join(dir, 'full_background.png');
    const strip = join(dir, 'full_detail.png');
    writeFileSync(strip, readFileSync(background));
    const { codex } = reviewCodex(async () => solid({ r: 255, g: 0, b: 0 }));

    await session(dir, codex, ['y', 'y']);

    const rect = panelRect(readComicLayout(dir, [data]).panels[0]);
    const actual = await sharp(strip).extract(rect).ensureAlpha().raw().toBuffer();
    const expected = await sharp(join(dir, characterFileName(0))).resize(rect.width, rect.height).ensureAlpha().raw().toBuffer();
    expect(actual.equals(expected)).toBe(true);
  });

  it('resumes a failed save, deduplicates concurrent retries and delivers the exact original PNG', async () => {
    const { dir, root } = await fixture([panel()]);
    const approved = join(dir, characterFileName(0)), previous = await solid({ r: 1, g: 2, b: 3 });
    const png = await keyed(), destination = join(dir, 'review-output.png');
    writeFileSync(approved, previous);
    let staged = '', launches = 0;
    const codex: Codex = {
      runInteractive: async () => { throw new Error('unexpected interactive call'); },
      runNonInteractive: async (_dir, _prompt, hooks) => {
        launches++;
        staged = hooks!.generates!;
        writeFileSync(staged, png);
        mkdirSync(destination);
        return { exitCode: 0, output: '' };
      },
    };
    const key = 'render-00', logs: string[] = [];
    const run = (answer: string) => reviewAndGenerate({ comicDir: dir, codex, log: message => logs.push(message), ask: async () => answer }, async () => ({
      key, title: 'Render panel', destination, prepared: { prompt: 'Draw the panel', options: {} },
      inputs: [{ path: join(dir, '00_background.png'), role: 'background' }], temporaryInputs: [], contextFiles: ['panels.json'],
    }), key);
    expect(await run('y')).toMatchObject({ status: 'failed', message: expect.stringContaining('Could not transfer') });
    expect(cliReviewView(root, '000_test', key)).toContain('retry the image save');
    expect(await run('r')).toMatchObject({ status: 'failed', message: expect.stringContaining('Could not transfer') });
    expect(readFileSync(staged)).toEqual(png);
    rmdirSync(destination);
    const outcomes = await Promise.all([run('r'), run('r')]);
    const generated = outcomes.filter(outcome => outcome.status === 'generated');
    expect(generated).toHaveLength(1);
    expect(readFileSync(destination)).toEqual(png);
    expect(readFileSync(approved)).toEqual(previous);
    expect(launches).toBe(1);
    generated[0].complete();
    expect(existsSync(staged)).toBe(false);
    expect(readPending(dir, key)).toBeUndefined();
  });

  it('prepares a render without generating, exposes browser instructions, and resumes after restart only on explicit submission', async () => {
    const { dir } = await fixture([panel()]);
    const { codex, log } = reviewCodex(async () => keyed());
    const first = await session(dir, codex, ['n', 'q']); // decline submission, then quit
    expect(log.prepare).toHaveLength(1);
    expect(log.generate).toHaveLength(0);
    expect(log.other).toHaveLength(0);
    const pending = readPending(dir, 'render-00')!;
    expect(pending.request.inputs.map((i) => i.role)).toEqual(['background image (scene, positions and scale)', 'character identity reference sheet']);
    expect(pending.request.inputs[0].path).toBe(join(dir, '00_background.png'));
    expect(first.logs.join('\n')).toMatch(/http:\/\/127\.0\.0\.1:\d+\/cli-review\/000_test\/render-00/);
    expect(first.logs.join('\n')).toContain('npm run comic:editor');
    expect(existsSync(join(dir, characterFileName(0)))).toBe(false);

    // "Restart": a new dispatch resumes the saved request with no new preparation or generation until confirmed.
    const declined = await session(dir, codex, ['n', 'q']);
    expect(declined.logs.join('\n')).toContain('Resuming pending review');
    expect(log.prepare).toHaveLength(1);
    expect(log.generate).toHaveLength(0);

    await session(dir, codex, ['y', 'y']);
    expect(log.prepare).toHaveLength(1);
    expect(log.generate).toHaveLength(1);
    expect(log.generate[0].request.prompt).toBe(pending.request.prompt);
    expect(log.generate[0].request.inputs).toEqual(pending.request.inputs.map(({ path, role }) => ({ path, role })));
      expect(log.generate[0].hooks).toMatchObject({ generates: log.generate[0].request.destination, reviewed: pending.request.revision });
      expect(log.generate[0].request.destination).not.toBe(pending.request.destination);
    expect(existsSync(join(dir, characterLayerFileName(0)))).toBe(true);
    expect(existsSync(join(dir, characterFileName(0)))).toBe(true);
    expect(readPending(dir, 'render-00')).toBeUndefined();
    expect(leftovers(dir)).toEqual([]);
  });

  it('stores a template prompt with structured inputs and sends exactly that', async () => {
    const { dir } = await fixture([panel()]);
    const { codex, log } = reviewCodex(async () => keyed());
    await session(dir, codex, ['n', 'q']);
    const pending = readPending(dir, 'render-00')!;
    expect(pending.request.prompt).toContain('# General Instructions');
    expect(pending.request.prompt).toContain('# User Instruction');
    expect(pending.request.prompt).not.toMatch(/03_image_gen|\.png/);
    expect(Array.isArray(pending.request.available)).toBe(true);
    expect(log.prepare[0]).not.toContain('03_image_gen');
    await session(dir, codex, ['y', 'y']);
    expect(log.generate[0].request.prompt).toBe(pending.request.prompt);
    expect(log.generate[0].request.inputs).toEqual(pending.request.inputs.map(({ path, role }) => ({ path, role })));
  });

  it('rejects a pending request saved in the old format and generates nothing', async () => {
    const { dir } = await fixture([panel()]);
    const { codex, log } = reviewCodex(async () => keyed());
    await session(dir, codex, ['n', 'q']);
    const file = join(dir, 'cli-review', 'render-00.json'), old = JSON.parse(readFileSync(file, 'utf8'));
    delete old.request.available;
    writeFileSync(file, JSON.stringify(old));
    const { logs } = await session(dir, codex, ['y', 'y']);
    expect(logs.join(' ')).toContain('older prompt format');
    expect(readPending(dir, 'render-00')).toBeUndefined();
    expect(log.generate).toHaveLength(0);
  });

  it('executes the exact request edited in the browser, only after the new revision is confirmed', async () => {
    const { dir, root } = await fixture([panel()]);
    const { codex, log } = reviewCodex(async () => keyed());
    const edit = () => {
      const p = readPending(dir, 'render-00')!;
      const form = new URLSearchParams({ revision: p.request.revision, prompt: 'EDITED PROMPT', options: '{"quality":"high"}', unresolved: '' });
      for (const i of p.request.inputs.slice().reverse()) { form.append('path', i.path); form.append('role', i.role); }
      saveCliReview(root, '000_test', 'render-00', form);
      return 'y';
    };
    const { logs } = await session(dir, codex, [edit, 'y', 'y']);
    expect(logs.join('\n')).toContain('edited since you reviewed it');
    expect(log.generate).toHaveLength(1);
    expect(log.generate[0].request.prompt).toBe('EDITED PROMPT');
    expect(log.generate[0].request.options).toEqual({ quality: 'high' });
    expect(log.generate[0].request.inputs.map((i) => i.role)).toEqual(['character identity reference sheet', 'background image (scene, positions and scale)']);
  });

  it('requires renewed review when an input image changes, and discards a request whose scene changed', async () => {
    const { dir } = await fixture([panel()]);
    const { codex, log } = reviewCodex(async () => keyed());
    const changeInput = () => { writeFileSync(readPending(dir, 'render-00')!.request.inputs[1].path, Buffer.from('changed')); return 'y'; };
    // the changed reference is not a valid image but its digest changes: confirmation is refused, then re-asked
    const { logs } = await session(dir, codex, [changeInput, 'n', 'q']);
    expect(log.generate).toHaveLength(0);
    expect(logs.join('\n')).toContain('Inputs were refreshed');
    writeFileSync(join(dir, '00_background.png'), await solid({ r: 99, g: 99, b: 99 }));
    const again = await session(dir, codex, ['n', 'q']);
    expect(again.logs.join('\n')).toContain('changed; it was discarded');
    expect(log.prepare).toHaveLength(2);
    expect(log.generate).toHaveLength(0);
  });

  it('cancelling (terminal or browser) preserves artwork and approvals and never generates', async () => {
    const { dir, root } = await fixture([panel()]);
    const { codex, log } = reviewCodex(async () => keyed());
    const layer = join(dir, characterLayerFileName(0)), composite = join(dir, characterFileName(0));
    writeFileSync(layer, await keyed()); writeFileSync(composite, await solid({ r: 5, g: 5, b: 5 }));
    const before = [bytes(layer), bytes(composite), readFileSync(join(dir, 'status.json'), 'utf8')];
    // existing composite -> straight to review menu: n, tweak..., so force regeneration through the panels.json option
    await session(dir, codex, ['n', '2', '', 'c', 'q']);
    expect(log.generate).toHaveLength(0);
    expect(readPending(dir, 'render-00')).toBeUndefined();
    expect([bytes(layer), bytes(composite), readFileSync(join(dir, 'status.json'), 'utf8')]).toEqual(before);
    expect(leftovers(dir)).toEqual([]);

    // browser cancel of a pending request
    await session(dir, codex, ['n', '2', '', 'n', 'q']);
    const p = readPending(dir, 'render-00')!;
    cancelCliReview(root, '000_test', 'render-00', p.request.revision);
    expect(readPending(dir, 'render-00')).toBeUndefined();
    const after = await session(dir, codex, ['n', '2', '', 'y', 'q']);
    expect(after.asked.length).toBeGreaterThan(0);
    expect(log.generate).toHaveLength(1); // the later explicit submission, on a freshly prepared request
    expect(log.prepare).toHaveLength(3);
  });

  it('reviews the foreground mask separately, with the ordered background input, before the render', async () => {
    const { dir } = await fixture([panel('sofa back')]);
    const mask = await sharp(await solid({ r: 255, g: 255, b: 255 })).greyscale().png().toBuffer();
    const { codex, log } = reviewCodex(async (destination) => (destination.endsWith('.cli-mask.png') ? mask : keyed()));
    await session(dir, codex, ['n', 'q']);
    expect(log.generate).toHaveLength(0);
    expect(readPending(dir, 'mask-00')!.request.inputs.map(({ path, role }) => [path, role])).toEqual([[join(dir, '00_background.png'), 'background image']]);
    expect(readPending(dir, 'render-00')).toBeUndefined(); // render is its own review, after the mask is accepted
    await session(dir, codex, ['y', 'n', 'q']);
    expect(log.generate).toHaveLength(1);
    expect(log.generate[0].hooks?.generates).toMatch(/cli-mask\.png$/);
    expect(existsSync(join(dir, foregroundMaskFileName(0)))).toBe(true);
    expect(readPending(dir, 'render-00')).toBeDefined();
    expect(existsSync(join(dir, characterLayerFileName(0)))).toBe(false);
  });

  it('prepares a character tweak (no interactive session), then publishes only the submitted result', async () => {
    const { dir } = await fixture([panel()]);
    const original = await keyed(), layer = join(dir, characterLayerFileName(0)), composite = join(dir, characterFileName(0));
    writeFileSync(layer, original); writeFileSync(composite, await solid({ r: 5, g: 5, b: 5 }));
    const edited = await sharp(await solid({ r: 255, g: 0, b: 255 })).png().toBuffer();
    const { codex, log } = reviewCodex(async () => edited);
    await session(dir, codex, ['n', '1', 'make the hat red', 'n', 'q']);
    expect(log.generate).toHaveLength(0);
    const pending = readPending(dir, 'tweak-00')!;
    expect(bytes(layer)).toEqual(original);
    expect(readFileSync(pending.request.inputs[0].path)).toEqual(original); // ordered input is a copy of the current layer
    expect(log.prepare[0]).toContain('make the hat red');
    await session(dir, codex, ['n', '1', 'y', 'y']); // resumed: no new text request
    expect(log.prepare).toHaveLength(1);
    expect(log.generate).toHaveLength(1);
    expect(bytes(layer)).not.toEqual(original);
    expect(readPending(dir, 'tweak-00')).toBeUndefined();
  });

  it('keeps no-cast panels mechanical: zero image runs and no review', async () => {
    const empty: Panel = { ...panel(), characters: [] };
    const { dir } = await fixture([empty]);
    const { codex, log } = reviewCodex(async () => keyed());
    await session(dir, codex, ['y']);
    expect(log.prepare.length + log.generate.length + log.other.length).toBe(0);
    expect(existsSync(join(dir, characterFileName(0)))).toBe(true);
  });

  const failingVerdict = (codex: Codex, verdicts: string[]) => {
    const base = codex.runNonInteractive;
    return { ...codex, runNonInteractive: async (d: string, p: string, h?: Parameters<Codex['runNonInteractive']>[2]) => {
      const r = await base(d, p, h);
      return p.startsWith('Open and look') ? { ...r, output: verdicts.shift() ?? 'STYLE: PASS' } : r;
    } } as Codex;
  };

  it('a failed style verdict never redraws by itself: the corrective redraw waits for its own submission and keeps the image', async () => {
    const { dir, root } = await fixture([{ ...panel(), style: 'sketch' }]);
    const { codex, log } = reviewCodex(async () => keyed());
    const layer = join(dir, characterLayerFileName(0));
    await session(dir, failingVerdict(codex, ['STYLE: FAIL']), ['y', 'n', 'q']); // submit render, leave corrective request pending
    expect(log.generate).toHaveLength(1);
    const pending = readPending(dir, 'restyle-00')!;
    expect(pending.request.inputs.map((i) => i.role)).toEqual(['image to redraw as a sketch']);
    const kept = bytes(layer);
    expect(kept).not.toBeNull();

    cancelCliReview(root, '000_test', 'restyle-00', pending.request.revision); // cancel the corrective request in the browser
    expect(log.generate).toHaveLength(1);
    expect(readPending(dir, 'restyle-00')).toBeUndefined();
    expect(bytes(layer)).toEqual(kept);
    expect(leftovers(dir)).toEqual([]);
  });

  it('submitting the corrective redraw explicitly launches exactly one more generation', async () => {
    const { dir } = await fixture([{ ...panel(), style: 'sketch' }]);
    const { codex, log } = reviewCodex(async () => keyed());
    await session(dir, failingVerdict(codex, ['STYLE: FAIL', 'STYLE: PASS']), ['y', 'y', 'q']);
    expect(log.generate).toHaveLength(2);
    expect(log.generate[1].hooks).toMatchObject({ generates: log.generate[1].request.destination });
    expect(log.generate[1].hooks?.reviewed).toBeTruthy();
    expect(log.prepare[1]).toContain('Redraw this image as a sketch');
    expect(leftovers(dir)).toEqual([]);
  });

  it('resumes the failed save of a corrective redraw without relaunching either image', async () => {
    const { dir } = await fixture([{ ...panel(), style: 'sketch' }]);
    const first = await keyed();
    const corrected = await sharp(first).composite([{ input: await solid({ r: 0, g: 255, b: 0 }), left: 0, top: 0 }]).png().toBuffer();
    const { codex, log } = reviewCodex(() => log.generate.length === 1 ? first : corrected);
    const agent = failingVerdict(codex, ['STYLE: FAIL', 'STYLE: PASS']);
    let destination = '';
    const blockSave = () => {
      destination = readPending(dir, 'restyle-00')!.request.destination;
      mkdirSync(destination);
      return 'y';
    };
    await session(dir, agent, ['y', blockSave, 'q']);
    expect(log.generate).toHaveLength(2);
    expect(bytes(join(dir, characterLayerFileName(0)))).toEqual(first);
    rmdirSync(destination);
    const resumed = await session(dir, agent, ['r', 'y']);
    expect(resumed.asked.some(question => question.includes('r = retry image save'))).toBe(true);
    expect(log.generate).toHaveLength(2);
    expect(bytes(join(dir, characterLayerFileName(0)))).toEqual(await keyToAlpha(corrected));
  });

  it('does not let the generation-rule wrapper rewrite or retry a reviewed request', async () => {
    const { dir } = await fixture([panel()]);
    writeFileSync(join(dir, 'panels.json'), JSON.stringify({ ...panelsTemplate('x.md'), generation_rules: 'Keep the lamp blue.', panels: [panel()] }));
    const { codex, log } = reviewCodex(async () => keyed());
    await session(dir, withGenerationRules(codex), ['y', 'y']);
    expect(log.generate).toHaveLength(1);
    expect(log.generate[0].prompt).not.toContain('COMIC-WIDE GENERATION RULES');
    expect(log.other).toHaveLength(1); // only the text-only rules verdict; never a retry
    expect(log.other[0]).toContain('Check it against these comic-wide generation rules');
    expect(log.generate[0].request.prompt).toContain('Keep the lamp blue.'); // rules are in the rendered template
  });
});

describe('browser surface for CLI reviews', () => {
  it('shows editable prompt, ordered input previews and no generate button; rejects stale saves', async () => {
    const { dir, root } = await fixture([panel()]);
    const { codex } = reviewCodex(async () => keyed());
    await session(dir, codex, ['n', 'q']);
    const jobs = new EditorJobs(root, codex);
    const res = routeActions(jobs, 'GET', '/cli-review/000_test/render-00');
    const html = String(res.body);
    expect(res.status).toBe(200);
    expect(html).toContain('# General Instructions');
    expect(html).toContain('/assets/comics/000_test/00_background.png');
    expect(html).toContain('/cli-review/000_test/render-00/save');
    expect(html).not.toContain('/submit');
    expect(html).toContain('confirm this revision there');
    expect(() => saveCliReview(root, '000_test', 'render-00', new URLSearchParams({ revision: 'old', prompt: 'x' }))).toThrow(/stale/);
    expect(cliReviewView(root, '000_test', 'mask-00')).toContain('No pending review');
    expect(() => cliReviewView(root, '..', 'render-00')).toThrow();
  });
});
