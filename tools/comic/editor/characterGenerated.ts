import { existsSync, readFileSync, renameSync, rmSync } from 'node:fs';
import { basename, join } from 'node:path';
import sharp from 'sharp';
import { loadPanels } from '../panels';
import { COMIC_SRC_DIR } from '../scaffold';
import { panelPixelSize } from '../stages/background';
import { characterFileName } from '../stages/character';
import { writeFileAtomic } from '../fsutil';
import { previousFileName } from '../staged';
import { confined } from './app';
import { mismatchImageName } from './characterOnepass';
import { PanelError } from './panelEditor';
import type { Job } from './jobs';

/** A generated one-pass/tweak image held (unpublished) beside the comic until the user accepts or discards it. */
export interface GeneratedImage { character?: number; image: string; actual: { width: number; height: number }; expected: { width: number; height: number } }

/** Whether the job's reviewed generation is held for Accept/Discard instead of publishing straight away. */
export const holdsGenerated = (job: Pick<Job, 'onepass' | 'tweakImage' | 'extract'>): boolean => !job.extract && !!(job.onepass || job.tweakImage);

export const generatedMismatch = (g: GeneratedImage): boolean => g.actual.width !== g.expected.width || g.actual.height !== g.expected.height;

/** Moves the freshly written image to its held name (replacing any earlier generation) and records its size. */
export async function holdGenerated(root: string, job: Job, destination: string, assertCurrent: () => void): Promise<GeneratedImage> {
  const dir = confined(join(root, COMIC_SRC_DIR), job.comic);
  if (!dir) throw new PanelError('Comic not found.', 404);
  const character = (job.tweakImage ?? job.onepass)?.character, i = job.panel! - 1;
  const panel = loadPanels(readFileSync(join(dir, 'panels.json'), 'utf8')).panels[i];
  if (!panel || (character !== undefined && !panel.characters[character])) throw new PanelError('Choose a valid panel and character.', 400);
  const meta = await sharp(readFileSync(destination)).metadata();
  const image = character === undefined ? `${characterFileName(i).slice(0, -4)}_generated.png` : mismatchImageName(i, panel.characters[character].character);
  assertCurrent();
  renameSync(destination, join(dir, image));
  return { character, image, actual: { width: meta.width ?? 0, height: meta.height ?? 0 }, expected: panelPixelSize(panel) };
}

export async function publishGeneratedScene(dir: string, panel: number, generated: GeneratedImage, choice: 'accept' | 'resize', assertCurrent: () => void): Promise<void> {
  const name = characterFileName(panel);
  const target = join(dir, name);
  const held = readFileSync(join(dir, generated.image));
  const bytes = choice === 'resize' ? await sharp(held).resize({ ...generated.expected, fit: 'fill' }).png().toBuffer() : held;
  assertCurrent();
  if (existsSync(target)) writeFileAtomic(join(dir, previousFileName(name)), readFileSync(target));
  writeFileAtomic(target, bytes);
}

/** Removes the held generated image, if any. */
export function dropGenerated(root: string, job: Job): void {
  if (job.generated) rmSync(join(root, COMIC_SRC_DIR, job.comic, job.generated.image), { force: true });
  delete job.generated;
}

/** Top-of-review image area: a toggle between the previous and the newly generated image, both zoomable. */
export function generatedImagesView(comic: string, previous: string | undefined, g: GeneratedImage): string {
  const url = `/assets/comics/${encodeURIComponent(comic)}/${encodeURIComponent(g.image)}?v=${Date.now()}`;
  return `<div class="image-toggle" role="group" aria-label="Previous or new image"><button type="button" data-show-image="previous-image">Previous image</button><button type="button" data-show-image="generated-image" aria-pressed="true">New image</button></div>`
    + `<div id="previous-image" data-image-toggle-target>${previous ? `<img src="${previous}" alt="Previous image" data-zoom>` : '<p class="placeholder">No previous image.</p>'}</div>`
    + `<div id="generated-image" data-image-toggle-target><img src="${url}" alt="Generated image" data-zoom></div>`
    + (generatedMismatch(g) ? `<p role="alert">Generated at ${g.actual.width}x${g.actual.height}; the panel needs ${g.expected.width}x${g.expected.height}.</p>` : '');
}

/** Docked-bar controls for a held generated image; each posts to its own small form so they can sit beside the review form's buttons. */
export function generatedControls(job: Pick<Job, 'id'>, g: GeneratedImage): string {
  const base = `/jobs/${encodeURIComponent(job.id)}/generated`;
  const forms = ['discard', 'accept', ...(generatedMismatch(g) ? ['resize'] : [])].map(a => `<form id="generated-${a}" method="post" action="${base}/${a}"></form>`).join('');
  return `<button form="generated-discard">Discard image</button><button form="generated-accept">Accept image</button>`
    + (generatedMismatch(g) ? `<button form="generated-resize">Resize and Accept Image</button>` : '') + forms;
}

/** The basic result uses the same comparison and settlement controls as a reviewed render. */
export function basicGeneratedView(job: Job): string {
  const target = job.promptReview?.target;
  const previous = target ? `/assets/comics/${encodeURIComponent(job.comic)}/${encodeURIComponent(basename(target))}?v=${Date.now()}` : undefined;
  return `<div class="character-workspace"><div class="stage-art" data-region="image">${generatedImagesView(job.comic, previous, job.generated!)}</div><div class="stage-controls" data-region="controls">${generatedControls(job, job.generated!)}</div><script src="/assets/prompt-review.js"></script></div>`;
}
