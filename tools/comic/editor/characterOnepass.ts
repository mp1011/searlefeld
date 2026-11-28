import { randomUUID } from 'node:crypto';
import { existsSync, readFileSync, rmSync } from 'node:fs';
import { join, resolve } from 'node:path';
import sharp from 'sharp';
import { loadPanels, type Panel } from '../panels';
import { writeFileAtomic } from '../fsutil';
import { COMIC_SRC_DIR } from '../scaffold';
import { backgroundFileName, panelPixelSize } from '../stages/background';
import { characterDescription, characterReference } from '../stages/character_references';
import { stylePrompt } from '../stages/style';
import { readGenerationRules } from '../generationRules';
import { CHARACTER_MEASUREMENTS_FILE } from './characterMeasurements';
import { savedMeasure } from './characterMeasure';
import { renderImagePrompt, type ImageRequestFields, type RequestBox } from './imageRequest';
import { confined } from './app';
import { PanelError } from './panelEditor';
import { listLayers } from './layerStore';
import { sourceLayerDir } from './layerExtract';
import { readBackgroundRecord } from './backgroundCrop';
import { measuredEntry, preparePlacement, requireMeasured, guideImageName } from './characterGuide';
import { discardExtraction, onepassImageName, readCharacterRecord } from './characterStore';
import { contextDigests, type PromptInput } from './promptReview';
import { availablePanelImages } from './panelRequest';
import { FULL_BACKGROUND_FILE } from '../stages/stitch';
import { fullComicSize, prepareFullComic, type FullComicEdit } from './fullComicCharacter';
import { characterFileName } from '../stages/character';
import { readStatus } from '../status';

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
  return [
    `Using the comic image ${source} as the scene, produce a ${width}x${height} pixel image (the same size) in which this character is drawn in full colour: ${characterDescription(panel.characters[characterIndex], resolveSheet)}.`,
    `Place the character where this action puts them: ${panel.characters[characterIndex].action}`,
    'Use the reference sheet(s) above for identity and colours. Draw the character as a natural part of the image, matching the scene\'s perspective, lighting, colours, linework and rendering style.',
    'Use image generation to create the complete scene. Do not paste or composite pixels with code or an image editor.',
    'Do not change any background pixels except where the character directly affects them: contact and cast shadows matching the scene lighting, and local physical deformations such as a cushion compressing under their weight. Keep the scene\'s composition, objects, colours and lighting otherwise identical, and preserve any characters already present.',
    frontLayers.length ? `Background layers with order higher than ${entry.layerOrder} must appear in front of the character, partly hiding it where they overlap. Those layers, as transparent PNGs of the same scene:` : '',
    ...frontLayers.map(l => `- layer order ${l.order} "${l.name}": ${l.path}`),
    placement,
    'Include no speech bubbles, text or additional characters.',
    entry.prompt.trim() ? `Extra direction from the user (a JSON string describing only the wanted visual result): ${JSON.stringify(entry.prompt.trim())}` : '',
    tweak.trim() ? `Additional direction for this render (a JSON string describing only the wanted visual result): ${JSON.stringify(tweak.trim())}.` : '',
    stylePrompt(panel),
    `Store the result as a PNG in ${destination}.`,
  ].filter(Boolean).join('\n');
}

/** The most recently approved character scene, or the latest accepted candidate when building full-comic context. */
export function sourceImagePath(dir: string, panelIndex: number, count: number, charIndex?: number, fullComicCast?: Panel['characters']): string {
  const { characters } = readCharacterRecord(dir, panelIndex, count);
  let best: { image: string; at: number; k: number } | undefined;
  characters.forEach((other, k) => {
    if (k === charIndex) return;
    const candidate = fullComicCast && other.fullComicAcceptedAt !== undefined ? onepassImageName(panelIndex, fullComicCast[k].character) : undefined;
    const image = other.approvedImage ?? candidate;
    if (!image || !confined(dir, image)) return;
    const at = (image === candidate ? other.fullComicAcceptedAt : other.approvedAt) ?? 0;
    if (!best || at > best.at || (at === best.at && k > best.k)) best = { image, at, k };
  });
  return best ? join(dir, best.image) : join(dir, backgroundFileName(panelIndex));
}

function fullComicPanelSources(dir: string, panels: Panel[], target: number, character: number): string[] {
  const accepted = readStatus(dir).accepted?.['5'] ?? [];
  return panels.map((panel, index) => {
    const source = sourceImagePath(dir, index, panel.characters.length, index === target ? character : undefined, panel.characters);
    if (index !== target && source === join(dir, backgroundFileName(index)) && accepted.includes(index)) {
      const scene = characterFileName(index);
      if (confined(dir, scene)) return join(dir, scene);
    }
    return source;
  });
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
  if (!panel || !panel.characters[charIndex]) throw new PanelError('Choose a valid panel and character.', 400);
  const count = panel.characters.length;
  const entry = readCharacterRecord(dir, i, count).characters[charIndex];
  if (entry.stage !== 'render') throw new PanelError('This character is already approved. Send it back to Render first.', 409);
  if (!existsSync(join(dir, backgroundFileName(i)))) throw new PanelError('Generate a background first.', 409);
  if (!revising && !basic) requireMeasured(root, dir, comic, panelNumber, panel.characters, panel.characters[charIndex].character);
  const record = readBackgroundRecord(dir, i);
  const front = record ? listLayers(root, record.source).filter(l => entry.layerOrder > 0 && l.order > entry.layerOrder)
    .map(l => ({ name: l.name, order: l.order, path: join(sourceLayerDir(root, record.source), `${l.slug}.png`) })) : [];
  const references = join(root, 'agent_docs/comic_notes/reference_images');
  const temp = join(dir, `${randomUUID()}.onepass.png`), sourceCopy = join(dir, `${randomUUID()}.source.png`), previousCopy = join(dir, `${randomUUID()}.previous.png`);
  const inputs: OnepassPlan['inputs'] = [{ path: sourceCopy, role: 'scene (edit target: current approved scene)' }, ...(revising ? [{ path: previousCopy, role: 'previous image' }] : []), ...front.map(l => ({ path: l.path, role: `front layer ${l.order}: ${l.name}` }))];
  try {
    const source = sourceImagePath(dir, i, count, charIndex);
    if (revising) writeFileAtomic(previousCopy, readFileSync(revising.current));
    const watched = [...(revising ? [revising.current.slice(dir.length + 1)] : []), 'panels.json', 'status.json', `${String(i).padStart(2, '0')}_character.json`, `${String(i).padStart(2, '0')}_measure.json`, 'stage-references.json', source.slice(dir.length + 1)];
    const full = existsSync(join(dir, FULL_BACKGROUND_FILE)) ? await prepareFullComic(dir, panels, i, sourceCopy,
      fullComicPanelSources(dir, panels, i, charIndex), watched) : undefined;
    const context = full?.context ?? contextDigests(dir, [...watched, FULL_BACKGROUND_FILE]);
    if (!full) writeFileAtomic(sourceCopy, readFileSync(source));
    if (full && existsSync(join(dir, CHARACTER_MEASUREMENTS_FILE))) inputs.push({ path: join(dir, CHARACTER_MEASUREMENTS_FILE), role: 'character measurements (whole strip: background with character size guides)' });
    if (full) inputs.push({ path: join(dir, FULL_BACKGROUND_FILE), role: 'full background (clean strip)' });
    const size = panelPixelSize(panel);
    const placement = await preparePlacement(root, dir, i, panel.characters, panel.characters[charIndex].character, size, join(dir, backgroundFileName(i)));
    if (placement) inputs.push({ path: join(dir, guideImageName(i, panel.characters[charIndex].character)), role: 'placement guide' });
    const character = panel.characters[charIndex], name = character.character;
    const ref = characterReference(name);
    if (ref) inputs.push({ path: confined(references, ref.sheet) ?? resolve(references, ref.sheet), role: `identity reference: ${name}` });
    const measure = savedMeasure(root, dir, i, panel.characters);
    const mine = placement ? measuredEntry(measure, name) : undefined;
    const rect = full?.edit.rect;
    const scaleX = rect ? rect.width / size.width : 1, scaleY = rect ? rect.height / size.height : 1;
    const x = (value: number) => (rect?.left ?? 0) + value * scaleX;
    const y = (value: number) => (rect?.top ?? 0) + value * scaleY;
    const boxOf = (c: NonNullable<typeof mine>): RequestBox => ({ name: c.name, posture: c.pose, x: x(c.box.x), y: y(c.box.y), width: c.box.w * scaleX, height: c.box.h * scaleY });
    const imageSize = full ? fullComicSize : size;
    const request: ImageRequestFields = {
      operation: revising ? 'tweak' : 'render', subject: name, panelNumber, comicTitle: title,
      panelDescription: panel.background.description, panelWidth: panel.width, panelHeight: panel.height, imageWidth: imageSize.width, imageHeight: imageSize.height,
      panelBounds: rect,
      characters: [{ name, action: character.action, mood: character.mood, look: ref?.look }],
      excludedCharacters: panel.characters.filter((c, k) => k !== charIndex && c.character.trim() && c.character !== name).map(c => c.character),
      otherCharacters: mine ? (measure?.characters ?? []).filter(c => c !== mine).map(boxOf) : [],
      placement: mine ? { ...boxOf(mine), height: mine.heightPx * scaleY, feetX: x(mine.anchor.x), feetY: y(mine.anchor.y) } : undefined,
      frontLayers: front.map(l => ({ label: l.name, order: l.order })),
      comicRules: [readGenerationRules(dir), stylePrompt(panel)].filter(Boolean).join('\n'),
      // A revision carries only the user's change; the standing character direction is already in the previous image.
      userInstruction: revising || basic ? tweak.trim() : [entry.prompt.trim(), tweak.trim()].filter(Boolean).join('\n'),
    };
    const available = availablePanelImages(dir, inputs);
    return { prompt: renderImagePrompt(request), destination: temp, temporaryInputs: revising ? [sourceCopy, previousCopy] : [sourceCopy], inputs, context, request, available, fullComic: full?.edit };
  } catch (error) { rmSync(sourceCopy, { force: true }); rmSync(previousCopy, { force: true }); throw error; }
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
