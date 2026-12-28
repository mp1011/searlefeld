import { existsSync, readFileSync, renameSync, rmSync } from 'node:fs';
import { basename, join } from 'node:path';
import { cropPanel, cropControls, sourceDigest } from './panelCrop';
import sharp from 'sharp';
import { loadPanels } from '../panels';
import { COMIC_SRC_DIR } from '../scaffold';
import { panelPixelSize } from '../stages/background';
import { characterFileName } from '../stages/character';
import { writeFileAtomic } from '../fsutil';
import { previousFileName } from '../staged';
import { detailInputFiles, FULL_DETAIL_ARTIFACT, preparePanelDetail, watchArtwork } from '../detailStrip';
import { confined } from './app';
import { escape } from './views';
import { mismatchImageName } from './characterOnepass';
import { PanelError } from './panelEditor';
import type { Job } from './jobs';
import { compositeFullComic, fullComicSize, prepareSharedArtwork, saveFullComicPanel } from './fullComicCharacter';
import { discardExtraction, onepassImageName, readCharacterRecord, writeCharacterEntry } from './characterStore';

/** A generated one-pass/tweak image held (unpublished) beside the comic until the user accepts or discards it. */
export interface GeneratedImage { rawPanel?: string; digest?: string; character?: number; image: string; actual: { width: number; height: number }; expected: { width: number; height: number }; fullComic?: boolean; resized?: boolean }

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
  const raw = readFileSync(destination);
  const meta = await sharp(raw).metadata();
  const image = character === undefined ? `${characterFileName(i).slice(0, -4)}_generated.png` : mismatchImageName(i, panel.characters[character].character);
  const edit = job.promptReview?.plan.fullComic;
  const actual = { width: meta.width ?? 0, height: meta.height ?? 0 };
  const expected = edit?.basis ? { width: edit.rect.width, height: edit.rect.height } : edit ? edit.canvasSize ?? fullComicSize : panelPixelSize(panel);
  const held: GeneratedImage = { character, image, actual, expected, fullComic: !!edit };
  const mismatch = generatedMismatch(held);
  if (edit?.basis && mismatch) held.resized = true;
  const composited = edit && (!mismatch || held.resized) ? await compositeFullComic(edit, destination, !!held.resized) : undefined;
  assertCurrent();
  if ((!edit && character === undefined) || edit?.basis) held.digest = sourceDigest(raw);
  if (edit?.basis) {
    held.rawPanel = image.replace(/\.png$/, '_raw.png');
    writeFileAtomic(join(dir, held.rawPanel), raw);
  }
  if (composited) {
    writeFileAtomic(join(dir, image), composited);
    rmSync(destination);
  } else renameSync(destination, join(dir, image));
  return held;
}

export async function publishGeneratedFullComic(dir: string, job: Job, choice: 'accept' | 'resize' | 'crop', assertCurrent: () => void, form?: URLSearchParams): Promise<void> {
  const generated = job.generated!, i = job.panel! - 1, character = generated.character!;
  if (choice !== 'crop' && (choice !== 'accept' || (generatedMismatch(generated) && !generated.resized))) throw new PanelError('Accept the prepared comic image or discard it and generate again.', 409);
  const panel = loadPanels(readFileSync(join(dir, 'panels.json'), 'utf8')).panels[i];
  const name = panel?.characters[character]?.character;
  if (!name || readCharacterRecord(dir, i, panel.characters.length).characters[character].stage !== 'render') {
    throw new PanelError('The character left the Render phase. Retry the render.', 409);
  }
  const check = watchArtwork(dir, detailInputFiles());
  const edit = job.promptReview!.plan.fullComic!;
  const canvas = choice === 'crop'
    ? await compositeFullComic(edit, await cropPanel(dir, generated, form), false)
    : join(dir, generated.image);
  const shared = await prepareSharedArtwork(dir, edit, canvas);
  await saveFullComicPanel(canvas, job.promptReview!.plan.fullComic!.rect, panel, join(dir, onepassImageName(i, name)), () => {
    assertCurrent();
    check();
  });
  writeFileAtomic(join(dir, FULL_DETAIL_ARTIFACT), shared);
  discardExtraction(dir, i, panel.characters.length, character, name);
  const count = panel.characters.length;
  const entry = readCharacterRecord(dir, i, count).characters[character];
  writeCharacterEntry(dir, i, count, character, { ...entry, fullComicAcceptedAt: Date.now() });
}

export async function publishGeneratedScene(dir: string, panel: number, generated: GeneratedImage, choice: 'accept' | 'resize' | 'crop', assertCurrent: () => void, form?: URLSearchParams): Promise<void> {
  const name = characterFileName(panel);
  const target = join(dir, name);
  const held = readFileSync(join(dir, generated.image));
  const bytes = choice === 'crop' ? await cropPanel(dir, generated, form) : choice === 'resize' ? await sharp(held).resize({ ...generated.expected, fit: 'fill' }).png().toBuffer() : held;
  const publishDetail = await preparePanelDetail(dir, panel, bytes);
  assertCurrent();
  publishDetail();
  if (existsSync(target)) writeFileAtomic(join(dir, previousFileName(name)), readFileSync(target));
  writeFileAtomic(target, bytes);
}

/** Removes the held generated image, if any. */
export function dropGenerated(root: string, job: Job): void {
  if (job.generated?.rawPanel) rmSync(join(root, COMIC_SRC_DIR, job.comic, job.generated.rawPanel), { force: true });
  if (job.generated) rmSync(join(root, COMIC_SRC_DIR, job.comic, job.generated.image), { force: true });
  delete job.generated;
}

/** Top-of-review image area: a toggle between the previous and the newly generated image, both zoomable. */
export function generatedImagesView(comic: string, previous: string | undefined, g: GeneratedImage): string {
  const url = `/assets/comics/${encodeURIComponent(comic)}/${encodeURIComponent(g.image)}?v=${Date.now()}`;
  return `<div class="image-toggle" role="group" aria-label="Previous or new image"><button type="button" data-show-image="previous-image">Previous image</button><button type="button" data-show-image="generated-image" aria-pressed="true">New image</button></div>`
    + `<div id="previous-image" data-image-toggle-target>${previous ? `<img src="${previous}" alt="Previous image" data-zoom>` : '<p class="placeholder">No previous image.</p>'}</div>`
    + `<div id="generated-image" data-image-toggle-target><img src="${url}" alt="Generated image" data-zoom></div>`
    + (g.resized
      ? `<p role="status">Generated at ${g.actual.width}×${g.actual.height} px and resized to ${g.expected.width}×${g.expected.height} px to fit the panel.</p>`
      : generatedMismatch(g) ? `<p role="alert">Generated at ${g.actual.width}x${g.actual.height}; the ${g.fullComic ? 'full comic' : 'panel'} needs ${g.expected.width}x${g.expected.height}.</p>` : '');
}

/** Docked-bar controls for a held generated image; each posts to its own small form so they can sit beside the review form's buttons. */
export function generatedControls(job: Pick<Job, 'id'>, g: GeneratedImage): string {
  const base = `/jobs/${encodeURIComponent(job.id)}/generated`;
  const mismatch = generatedMismatch(g);
  const accept = !g.fullComic || !mismatch || g.resized, resize = !g.fullComic && mismatch;
  const forms = ['discard', ...(accept ? ['accept'] : []), ...(resize ? ['resize'] : [])].map(a => `<form id="generated-${a}" method="post" action="${base}/${a}"></form>`).join('');
  return `<button form="generated-discard">Discard image</button>` + (accept ? '<button form="generated-accept">Accept image</button>' : '')
    + (resize ? `<button form="generated-resize">Resize and Accept Image${g.actual.width * g.expected.height !== g.actual.height * g.expected.width ? ' (stretch)' : ''}</button>` : '') + forms + cropControls(base, g);
}

/** The basic result uses the same comparison and settlement controls as a reviewed render. */
export function basicGeneratedView(job: Job): string {
  const target = job.promptReview?.target;
  const previous = target ? `/assets/comics/${encodeURIComponent(job.comic)}/${encodeURIComponent(basename(target))}?v=${Date.now()}` : undefined;
  const warning = job.warning ? `<p role="alert">${escape(job.warning)}</p>` : '';
  return `<div class="character-workspace"><div class="stage-art" data-region="image">${generatedImagesView(job.comic, previous, job.generated!)}${warning}</div><div class="stage-controls" data-region="controls">${generatedControls(job, job.generated!)}</div><script src="/assets/prompt-review.js"></script></div>`;
}
