import { copyFileSync, existsSync, readFileSync, rmSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { dirname, join, resolve } from 'node:path';
import sharp from 'sharp';
import { writeFileAtomic } from '../fsutil';
import { loadPanels, type Panel } from '../panels';
import { LAST_STAGE } from '../status';
import { COMIC_HEIGHT, COMIC_WIDTH, GUTTER, resolveReference } from './background';
import { cliRequestFields } from '../cliRequest';
import { readPending, reviewAndGenerate, type CliOperation } from '../cliReview';
import { characterReference } from './character_references';
import { speechFileName } from './speech';
import type { StageContext, StageHandler } from './index';

export const STITCH_STAGE = 7;
export const COMIC_FILE = 'comic_full.png';
export const COMIC_PREV_FILE = 'comic_full.prev.png';
/** Layout preview built from whole-panel sketches; never replaces the real comic. */
export const PREVIEW_COMIC_FILE = 'comic_preview_sketch.png';
export const previewSketchFileName = (index: number): string => `${String(index).padStart(2, '0')}_preview_sketch.png`;

export interface Rect {
  left: number;
  top: number;
  width: number;
  height: number;
}

/**
 * Pixel rectangle per panel (same order as `panels`). Panels sit in a grid: a row starts below the
 * tallest panel of the rows above it, and a panel starts right of the widths of the columns before it.
 * Each slot is inset by half a gutter on every side.
 */
export function layoutPanels(panels: Panel[], totalWidth: number, totalHeight: number, gutter = GUTTER): Rect[] {
  const rowHeights = new Map<number, number>();
  for (const p of panels) rowHeights.set(p.row, Math.max(rowHeights.get(p.row) ?? 0, p.height));
  const rowTop = (row: number) =>
    [...rowHeights].filter(([r]) => r < row).reduce((sum, [, h]) => sum + h, 0);
  const inset = gutter / 2;
  return panels.map((p) => {
    const x = panels.filter((o) => o.row === p.row && o.column < p.column).reduce((sum, o) => sum + o.width, 0);
    const left = Math.round((totalWidth * x) / 100 + inset);
    const top = Math.round((totalHeight * rowTop(p.row)) / 100 + inset);
    const right = Math.round((totalWidth * (x + p.width)) / 100 - inset);
    const bottom = Math.round((totalHeight * (rowTop(p.row) + p.height)) / 100 - inset);
    return { left, top, width: right - left, height: bottom - top };
  });
}

/** Full-colour redraw of a sketch panel; the stitched comic uses it in place of the sketch. */
export function colorFileName(index: number): string {
  return `${String(index).padStart(2, '0')}_color.png`;
}

/** The image that goes into the stitched comic: the colour version for sketch panels, else the speech image. */
export function stitchFileName(panel: Panel, index: number): string {
  return panel.style === 'sketch' ? colorFileName(index) : speechFileName(index);
}

/** Codex prompt turning a sketch panel into a full-colour version with identical layout. */
export function colorPrompt(
  panel: Panel, sketch: string, destination: string, reference: string | undefined, resolveSheet: (sheet: string) => string,
): string {
  const sheets = panel.characters
    .map((c) => ({ name: c.character.trim(), ref: characterReference(c.character) }))
    .filter((c) => c.name && c.ref)
    .map((c) => `- ${c.name}: ${resolveSheet(c.ref!.sheet)}`);
  return [
    `Create a full-colour version of the sketch image ${sketch}.`,
    'Every size, position and angle of every character, object, speech bubble and line of text must be exactly the same as in the sketch, as if colour were painted over it; do not move, resize, add or remove anything.',
    'Use the true colours of the reference images below, matching each character and the room to its reference, with the polished inked comic look instead of sketch lines.',
    reference ? `Room reference: ${reference}` : undefined,
    sheets.length ? 'Character reference sheets:' : undefined,
    ...sheets,
    `Store the result as a PNG in ${destination}, with exactly the same pixel size as the sketch.`,
  ].filter(Boolean).join('\n');
}

/**
 * Reviewed image run for the stitch stage: the request is prepared and reviewed in the browser, and only an explicit
 * submission generates. A validated result is returned for publication; anything else is a message.
 */
async function reviewedImage(ctx: StageContext, key: string, build: () => Promise<CliOperation | undefined>): Promise<{ bytes: Buffer; complete: () => void } | string> {
  const outcome = await reviewAndGenerate(ctx, build, key);
  if (outcome.status !== 'generated') return outcome.message;
  const bytes = readFileSync(outcome.destination);
  try { await sharp(bytes).metadata().then((m) => { if (m.format !== 'png' || !m.width || !m.height) throw new Error('not a PNG'); }); } catch (e) {
    rmSync(outcome.destination, { force: true });
    return `The generated image is not a usable PNG (${(e as Error).message}); existing artwork is unchanged and the review is still pending.`;
  }
  try { outcome.assertCurrent(); } catch (e) { return (e as Error).message; }
  rmSync(outcome.destination, { force: true });
  return { bytes, complete: outcome.complete };
}

/**
 * Makes a colour version of every sketch panel that lacks one, one reviewed request per panel: a panel's colour
 * conversion is prepared and must be submitted before the next panel is even prepared. Returns a message when a
 * conversion is not (yet) available; undefined when all are present.
 */
export async function colorizeSketches(ctx: StageContext): Promise<string | undefined> {
  const repoRoot = dirname(dirname(ctx.comicDir));
  const sheetPath = (s: string) => resolve(repoRoot, 'agent_docs', 'comic_notes', 'reference_images', s);
  const { panels } = loadPanels(readFileSync(join(ctx.comicDir, 'panels.json'), 'utf8'));
  for (const [i, panel] of panels.entries()) {
    if (panel.style !== 'sketch') continue;
    const target = join(ctx.comicDir, colorFileName(i));
    if (existsSync(target)) continue;
    const source = join(ctx.comicDir, speechFileName(i));
    if (!existsSync(source)) return `Missing panel image(s): ${speechFileName(i)}`;
    const ref = panel.background.reference?.trim();
    const made = await reviewedImage(ctx, `color-${String(i).padStart(2, '0')}`, async () => {
      const temp = join(ctx.comicDir, `${randomUUID()}.cli-color.png`);
      const inputs = [{ path: source, role: 'sketch to convert to full colour (keep layout exactly)' }];
      const room = ref ? resolveReference(repoRoot, ref) : undefined;
      if (room) inputs.push({ path: room, role: 'room reference' });
      for (const c of panel.characters.filter((c) => c.character.trim())) {
        const ref = characterReference(c.character);
        if (ref) inputs.push({ path: sheetPath(ref.sheet), role: 'character identity reference sheet' });
      }
      const request = cliRequestFields(ctx.comicDir, i, 'tweak', 'sketch panel', 'Make a full-colour version of this sketch. Every size, position and angle of every character, object, speech bubble and line of text must be exactly the same as in the sketch, as if colour were painted over it; do not move, resize, add or remove anything. Use the true colours of the reference images, matching each character and the room to its reference, with the polished inked comic look instead of sketch lines.');
      return { key: `color-${String(i).padStart(2, '0')}`, title: `Full-colour version of sketch panel ${i}`, destination: temp, request, inputs, temporaryInputs: [], contextFiles: ['panels.json', speechFileName(i)], target: colorFileName(i) };
    });
    if (typeof made === 'string') return made;
    writeFileAtomic(target, made.bytes);
    made.complete();
  }
  return undefined;
}

/** Composites the panel images (colour versions for sketch panels) into comic_full.png; throws, writing nothing, if any is missing. */
export async function stitchComic(comicDir: string, options: { names?: (index: number) => string; output?: string } = {}): Promise<string> {
  const { panels } = loadPanels(readFileSync(join(comicDir, 'panels.json'), 'utf8'));
  const names = panels.map((panel, i) => options.names ? options.names(i) : stitchFileName(panel, i));
  const missing = names.filter((n) => !existsSync(join(comicDir, n)));
  if (missing.length > 0) throw new Error(`Missing panel image(s): ${missing.join(', ')}`);
  const rects = layoutPanels(panels, COMIC_WIDTH, COMIC_HEIGHT);
  const layers = await Promise.all(
    rects.map(async (r, i) => ({
      input: await sharp(join(comicDir, names[i])).resize(r.width, r.height, { fit: 'fill' }).png().toBuffer(),
      left: r.left,
      top: r.top,
    })),
  );
  const buffer = await sharp({
    create: { width: COMIC_WIDTH, height: COMIC_HEIGHT, channels: 3, background: '#ffffff' },
  }).composite(layers).png().toBuffer();
  const destination = join(comicDir, options.output ?? COMIC_FILE);
  writeFileAtomic(destination, buffer);
  return destination;
}

const isYes = (answer: string) => /^y/i.test(answer.trim());

/** Stitches, then loops accept / Codex-tweak until the user accepts. Returns true when accepted. */
export async function stitchAndApprove(ctx: StageContext): Promise<boolean> {
  const image = join(ctx.comicDir, COMIC_FILE);
  const previous = join(ctx.comicDir, COMIC_PREV_FILE);
  try {
    // A pending final edit was reviewed against the existing final image.
    if (!readPending(ctx.comicDir, 'final-00') || !existsSync(image)) {
      const failure = await colorizeSketches(ctx);
      if (failure) throw new Error(failure);
      await stitchComic(ctx.comicDir);
    }
  } catch (e) {
    ctx.log((e as Error).message);
    return false;
  }
  for (;;) {
    ctx.log(`Final comic: ${image}`);
    const answer = await ctx.ask('Accept the final image? (y/n, q to quit and resume later) ');
    if (isYes(answer)) return true;
    if (/^q/i.test(answer.trim())) return false;
    const tweaked = await reviewedImage(ctx, 'final-00', async () => {
      const request = (await ctx.ask('Describe the change you want to the final image (empty to cancel): ')).trim();
      if (!request) return undefined;
      const copy = join(ctx.comicDir, `${randomUUID()}.cli-input.png`), temp = join(ctx.comicDir, `${randomUUID()}.cli-tweak.png`);
      copyFileSync(image, copy);
      return {
        key: 'final-00', title: 'Final comic edit', destination: temp,
        request: cliRequestFields(ctx.comicDir, undefined, 'tweak', 'final comic', request, image),
        inputs: [{ path: copy, role: 'edit target: current final comic' }], temporaryInputs: [copy], contextFiles: ['panels.json', COMIC_FILE], target: COMIC_FILE,
      };
    });
    if (typeof tweaked === 'string') { ctx.log(tweaked); continue; }
    copyFileSync(image, previous);
    writeFileAtomic(image, tweaked.bytes);
    tweaked.complete();
    ctx.log(`The previous image is kept as ${previous}; copy it over ${COMIC_FILE} to undo the edit.`);
  }
}

export const stitchStage: StageHandler = async (ctx) => {
  if (!(await stitchAndApprove(ctx))) return ctx.status;
  return { ...ctx.status, stage: LAST_STAGE + 1, completed: [...new Set([...ctx.status.completed, STITCH_STAGE])] };
};

/** Handles a finished comic: reports it and offers to stitch and approve again. */
export const completedStage: StageHandler = async (ctx) => {
  ctx.log('This comic is complete.');
  if (isYes(await ctx.ask('Re-stitch the final image? (y/n) '))) await stitchAndApprove(ctx);
  return ctx.status;
};
