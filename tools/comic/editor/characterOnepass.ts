import { effectiveBackgroundName } from '../adjustedBackground';
import { randomUUID } from 'node:crypto';
import { existsSync, readFileSync, rmSync } from 'node:fs';
import { join, resolve } from 'node:path';
import sharp from 'sharp';
import { loadPanels, type Panel, type PanelCharacter } from '../panels';
import { writeFileAtomic } from '../fsutil';
import { COMIC_SRC_DIR } from '../scaffold';
import { placementFileName } from '../navigation';
import { panelPixelSize } from '../stages/background';
import { CAST_HEIGHT_REFERENCE, characterDescription, characterReference } from '../stages/character_references';
import { stylePrompt } from '../stages/style';
import { readGenerationRules } from '../generationRules';
import { savedMeasure } from './characterMeasure';
import { renderImagePrompt, type ImageRequestFields, type RequestBox } from './imageRequest';
import { confined, confinedFile } from './app';
import { PanelError } from './panelEditor';
import { listLayers } from './layerStore';
import { sourceLayerDir } from './layerExtract';
import { readBackgroundRecord } from './backgroundCrop';
import { measuredEntry, preparePlacement, requireMeasured, guideImageName } from './characterGuide';
import { discardExtraction, onepassImageName, readCharacterRecord } from './characterStore';
import { contextDigests, type PromptInput } from './promptReview';
import { availablePanelImages } from './panelRequest';
import { FULL_BACKGROUND_FILE } from '../stages/stitch';
import { prepareFullComic, type FullComicEdit } from './fullComicCharacter';
import { secondaryReferences } from './secondaryReferences';

export { onepassImageName };

/** A rendered image whose size differs from the panel's; the image is held on disk so the user can still see it. */
export class SizeMismatchError extends Error {
  constructor(readonly actual: { width: number; height: number }, readonly expected: { width: number; height: number }, readonly heldImage: string) {
    super(`Rendered image dimensions must match the panel: rendered ${actual.width}x${actual.height}, wanted ${expected.width}x${expected.height}.`);
  }
}

/** File name of the held wrong-sized render of a character. */
export const mismatchImageName = (panel: number, character: string): string => onepassImageName(panel, character).replace('_onepass.png', '_onepass_mismatch.png');

/** Publishes the held wrong-sized render, either resized to the panel size or exactly as rendered. */
export async function resolveOnepassMismatch(root: string, comic: string, panelNumber: number, charIndex: number, choice: 'resize' | 'accept', assertCurrent?: () => void): Promise<void> {
  const dir = confined(join(root, COMIC_SRC_DIR), comic);
  if (!dir) throw new PanelError('Comic not found.', 404);
  const i = panelNumber - 1;
  const panel = loadPanels(readFileSync(join(dir, 'panels.json'), 'utf8')).panels[i];
  if (!panel || !panel.characters[charIndex]) throw new PanelError('Choose a valid panel and character.', 400);
  const count = panel.characters.length, name = panel.characters[charIndex].character;
  const held = join(dir, mismatchImageName(i, name));
  if (!existsSync(held)) throw new PanelError('There is no held image to resolve.', 409);
  if (readCharacterRecord(dir, i, count).characters[charIndex].stage !== 'render') throw new PanelError('The character left the Render phase. Retry the render.', 409);
  const size = panelPixelSize(panel);
  const bytes = choice === 'resize' ? await sharp(readFileSync(held)).resize(size.width, size.height, { fit: 'fill' }).png().toBuffer() : readFileSync(held);
  assertCurrent?.();
  writeFileAtomic(join(dir, onepassImageName(i, name)), bytes);
  discardExtraction(dir, i, count, charIndex, name);
  rmSync(held, { force: true });
}

/** Prompt for drawing one character straight onto the source image. */
export function onepassPrompt(
  panel: Panel, characterIndex: number, entry: { layerOrder: number; prompt: string },
  source: string, frontLayers: { name: string; order: number; path: string }[], destination: string, resolveSheet: (sheet: string) => string, tweak = '', placement = '',
): string {
  const { width, height } = panelPixelSize(panel);
  const character = panel.characters[characterIndex];
  return [
    `Using the comic image ${source} as the scene, produce a ${width}x${height} pixel image (the same size) in which this character is drawn in full colour: ${characterDescription(character, resolveSheet)}.`,
    `Place the character where this action puts them: ${character.action}`,
    `Only ${character.character} may be added or revised. Keep every other character visible in the source scene in the complete output scene, preserving their appearance, pose, position and props. Leave characters absent from the source scene out of the output. Use placement guides and other references for scale or continuity within this scope. This scope overrides all other instructions.`,
    'Use the reference sheet(s) above for identity and colours. Draw the character as a natural part of the image, matching the scene\'s perspective, lighting, colours, linework and rendering style.',
    'Use image generation to create the complete scene. Do not paste or composite pixels with code or an image editor.',
    'Do not change any background pixels except where the character directly affects them: contact and cast shadows matching the scene lighting, and local physical deformations such as a cushion compressing under their weight. Keep the scene\'s composition, objects, colours and lighting otherwise identical, and preserve any characters already present.',
    frontLayers.length ? `Background layers with order higher than ${entry.layerOrder} must appear in front of the character, partly hiding it where they overlap. Those layers, as transparent PNGs of the same scene:` : '',
    ...frontLayers.map(l => `- layer order ${l.order} "${l.name}": ${l.path}`),
    placement,
    'Include no speech bubbles or text.',
    entry.prompt.trim() ? `Extra direction from the user (a JSON string describing only the wanted visual result): ${JSON.stringify(entry.prompt.trim())}` : '',
    tweak.trim() ? `Additional direction for this render (a JSON string describing only the wanted visual result): ${JSON.stringify(tweak.trim())}.` : '',
    stylePrompt(panel),
    `Store the result as a PNG in ${destination}.`,
  ].filter(Boolean).join('\n');
}

/** The most recently approved character scene, or the clean panel background. */
export function sourceImagePath(dir: string, panelIndex: number, cast: PanelCharacter[], charIndex: number): string {
  const { characters } = readCharacterRecord(dir, panelIndex, cast.length);
  let best: { image: string; at: number; k: number } | undefined;
  characters.forEach((other, k) => {
    if (k === charIndex || cast[k].overlayOnly) return;
    const image = other.approvedImage;
    if (!image || !confined(dir, image)) return;
    const at = other.approvedAt ?? 0;
    if (!best || at > best.at || (at === best.at && k > best.k)) best = { image, at, k };
  });
  return best ? join(dir, best.image) : join(dir, effectiveBackgroundName(dir, panelIndex));
}

/**
 * Local ingredients for one character's render. The generation agent runs only after prompt review.
 */
export interface OnepassPlan {
  prompt: string;
  destination: string;
  temporaryInputs: string[];
  inputs: Pick<PromptInput, 'path' | 'role'>[];
  context: Record<string, string | null>;
  /** Template-based requests: the typed fields `prompt` was rendered from, and the finished panel images that may be opened on demand. */
  request?: ImageRequestFields;
  available?: Pick<PromptInput, 'path' | 'role'>[];
  fullComic?: FullComicEdit;
}

/** Retained preparation inputs belong to the pending review until generation or cancellation. */
export async function prepareOnepass(root: string, comic: string, panelNumber: number, charIndex: number, tweak = '', revising?: { current: string }, basic = false): Promise<OnepassPlan> {
  root = resolve(root);
  const dir = confined(join(root, COMIC_SRC_DIR), comic);
  if (!dir) throw new PanelError('Comic not found.', 404);
  const i = panelNumber - 1;
  const { panels, title } = loadPanels(readFileSync(join(dir, 'panels.json'), 'utf8'));
  const panel = panels[i];
  const character = panel?.characters[charIndex];
  if (!character) throw new PanelError('Choose a valid panel and character.', 400);
  if (character.overlayOnly) throw new PanelError('This character is marked Overlay Only.', 422);
  const count = panel.characters.length;
  const entry = readCharacterRecord(dir, i, count).characters[charIndex];
  if (entry.stage !== 'render') throw new PanelError('This character is already approved. Send it back to Render first.', 409);
  if (!existsSync(join(dir, effectiveBackgroundName(dir, i)))) throw new PanelError('Generate a background first.', 409);
  const placementName = placementFileName(i);
  const committed = confinedFile(dir, placementName);
  if (!committed && !revising && !basic) requireMeasured(root, dir, comic, panelNumber, panel.characters, panel.characters[charIndex].character);
  const record = readBackgroundRecord(dir, i);
  const front = record ? listLayers(root, record.source).filter(l => entry.layerOrder > 0 && l.order > entry.layerOrder)
    .map(l => ({ name: l.name, order: l.order, path: join(sourceLayerDir(root, record.source), `${l.slug}.png`) })) : [];
  const references = join(root, 'agent_docs/comic_notes/reference_images');
  const temp = join(dir, `${randomUUID()}.onepass.png`), sourceCopy = join(dir, `${randomUUID()}.source.png`), previousCopy = join(dir, `${randomUUID()}.previous.png`);
  const temporaryInputs = [sourceCopy];
  const inputs: OnepassPlan['inputs'] = [];
  try {
    const source = sourceImagePath(dir, i, panel.characters, charIndex);
    const watched = [...(revising ? [revising.current.slice(dir.length + 1)] : []), 'panels.json', 'status.json', `${String(i).padStart(2, '0')}_character.json`, 'stage-references.json', placementName];
    if (!committed) watched.push(`${String(i).padStart(2, '0')}_measure.json`, source.slice(dir.length + 1));
    const placementRole = 'Panel Basis Image: committed placement and intended composition';
    let full: Awaited<ReturnType<typeof prepareFullComic>> | undefined;
    if (existsSync(join(dir, FULL_BACKGROUND_FILE))) {
      const canvasCopy = join(dir, `${randomUUID()}.full-comic.png`);
      temporaryInputs.push(canvasCopy);
      full = await prepareFullComic(dir, panels, i, canvasCopy, sourceCopy, watched, committed);
      inputs.push({ path: sourceCopy, role: committed ? placementRole : 'Panel Basis Image: edit target cropped from the Full Comic' },
        { path: canvasCopy, role: 'Full Comic: latest shared artwork for continuity' });
    } else {
      writeFileAtomic(sourceCopy, readFileSync(committed ?? source));
      inputs.push({ path: sourceCopy, role: committed ? placementRole : 'scene (edit target: current approved scene)' });
    }
    if (revising && (committed || !full)) {
      temporaryInputs.push(previousCopy);
      writeFileAtomic(previousCopy, readFileSync(revising.current));
      inputs.push({ path: previousCopy, role: 'previous image' });
    }
    const context = full?.context ?? contextDigests(dir, [...watched, FULL_BACKGROUND_FILE]);
    inputs.push(...front.map(l => ({ path: l.path, role: `front layer ${l.order}: ${l.name}` })));
    const size = panelPixelSize(panel);
    const placement = !committed && await preparePlacement(root, dir, i, panel.characters, panel.characters[charIndex].character, size, join(dir, effectiveBackgroundName(dir, i)));
    if (placement) {
      const guide = join(dir, guideImageName(i, panel.characters[charIndex].character));
      if (!full) inputs.push({ path: guide, role: 'placement guide' });
      else {
        const { width, height } = full.edit.rect;
        const measurement = join(dir, `${randomUUID()}.measurement.png`);
        temporaryInputs.push(measurement);
        writeFileAtomic(measurement, await sharp(guide).resize(width, height, { fit: 'fill' }).png().toBuffer());
        inputs.push({ path: measurement, role: 'single-panel placement guide' });
      }
    }
    const name = character.character;
    const ref = characterReference(name);
    if (ref) inputs.push({ path: confined(references, ref.sheet) ?? resolve(references, ref.sheet), role: `identity reference: ${name}` });
    else inputs.push(...secondaryReferences(root, name));
    if (full && ref) {
      for (const [file, role] of [[ref.expressions, `expression reference: ${name}`], [CAST_HEIGHT_REFERENCE, 'relative cast scale reference']] as const) {
        const path = file && confined(references, file);
        if (path && !inputs.some(input => input.path === path)) inputs.push({ path, role });
      }
    }
    const measure = placement ? savedMeasure(root, dir, i, panel.characters) : undefined;
    const mine = placement ? measuredEntry(measure, name) : undefined;
    const rect = full?.edit.rect;
    const scaleX = rect ? rect.width / size.width : 1, scaleY = rect ? rect.height / size.height : 1;
    const x = (value: number) => value * scaleX;
    const y = (value: number) => value * scaleY;
    const boxOf = (c: NonNullable<typeof mine>): RequestBox => ({ name: c.name, posture: c.pose, x: x(c.box.x), y: y(c.box.y), width: c.box.w * scaleX, height: c.box.h * scaleY });
    const imageSize = rect ?? size;
    const request: ImageRequestFields = {
      operation: revising ? 'tweak' : 'render', subject: name, panelNumber, comicTitle: title,
      panelDescription: panel.background.description, panelWidth: panel.width, panelHeight: panel.height, imageWidth: imageSize.width, imageHeight: imageSize.height,
      panelBounds: rect,
      committedPlacement: !!committed,
      characters: [{ name, action: character.action, mood: character.mood, look: ref?.look }],
      excludedCharacters: panel.characters.filter((c, k) => k !== charIndex && !c.overlayOnly && c.character.trim() && c.character !== name).map(c => c.character),
      otherCharacters: mine ? (measure?.characters ?? []).filter(c => c !== mine).map(boxOf) : [],
      placement: mine ? { ...boxOf(mine), height: mine.heightPx * scaleY, feetX: x(mine.anchor.x), feetY: y(mine.anchor.y) } : undefined,
      frontLayers: front.map(l => ({ label: l.name, order: l.order })),
      comicRules: [readGenerationRules(dir), stylePrompt(panel)].filter(Boolean).join('\n'),
      // A revision carries only the user's change; the standing character direction is already in the previous image.
      userInstruction: revising || basic ? tweak.trim() : [entry.prompt.trim(), tweak.trim()].filter(Boolean).join('\n'),
    };
    const available = availablePanelImages(dir, inputs);
    return { prompt: renderImagePrompt(request), destination: temp, temporaryInputs, inputs, context, request, available, fullComic: full?.edit };
  } catch (error) { for (const path of temporaryInputs) rmSync(path, { force: true }); throw error; }
}

/** Publishes a generated file after the existing size and character-stage checks. */
export async function publishOnepass(root: string, comic: string, panelNumber: number, charIndex: number, temp: string): Promise<void> {
    const dir = confined(join(root, COMIC_SRC_DIR), comic);
    if (!dir) throw new PanelError('Comic not found.', 404);
    const i = panelNumber - 1, panel = loadPanels(readFileSync(join(dir, 'panels.json'), 'utf8')).panels[i];
    if (!panel?.characters[charIndex]) throw new PanelError('Choose a valid panel and character.', 400);
    const count = panel.characters.length;
    if (!existsSync(temp)) throw new Error('The agent did not write the rendered image.');
    const generated = readFileSync(temp), size = panelPixelSize(panel);
    const meta = await sharp(generated).metadata();
    if (meta.width !== size.width || meta.height !== size.height) {
      const heldName = mismatchImageName(i, panel.characters[charIndex].character);
      writeFileAtomic(join(dir, heldName), generated);
      throw new SizeMismatchError({ width: meta.width ?? 0, height: meta.height ?? 0 }, size, heldName);
    }
    rmSync(join(dir, mismatchImageName(i, panel.characters[charIndex].character)), { force: true });
    if (readCharacterRecord(dir, i, count).characters[charIndex].stage !== 'render') throw new Error('The character left the Render phase during generation. Retry.');
    writeFileAtomic(join(dir, onepassImageName(i, panel.characters[charIndex].character)), generated);
    discardExtraction(dir, i, count, charIndex, panel.characters[charIndex].character);
}
