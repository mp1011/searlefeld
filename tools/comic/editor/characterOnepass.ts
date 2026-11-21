import { randomUUID } from 'node:crypto';
import { existsSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import sharp from 'sharp';
import type { Codex } from '../codex';
import { loadPanels, type Panel } from '../panels';
import { writeFileAtomic } from '../fsutil';
import { COMIC_SRC_DIR } from '../scaffold';
import { backgroundFileName, panelPixelSize } from '../stages/background';
import { characterDescription } from '../stages/character_references';
import { stylePrompt } from '../stages/style';
import { confined } from './app';
import { PanelError } from './panelEditor';
import { listLayers } from './layerStore';
import { sourceLayerDir } from './layerExtract';
import { readBackgroundRecord } from './backgroundCrop';
import { preparePlacement, requireMeasured } from './characterGuide';
import { discardExtraction, onepassImageName, readCharacterRecord } from './characterStore';

export { onepassImageName };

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

/** The source image: the most recently approved character image of the panel (any character but this one), else the panel background. */
export function sourceImagePath(dir: string, panelIndex: number, count: number, charIndex: number): string {
  const { characters } = readCharacterRecord(dir, panelIndex, count);
  let best: { image: string; at: number; k: number } | undefined;
  characters.forEach((other, k) => {
    if (k === charIndex || other.stage !== 'approved' || !other.approvedImage || !existsSync(join(dir, other.approvedImage))) return;
    const at = other.approvedAt ?? 0;
    if (!best || at > best.at || (at === best.at && k > best.k)) best = { image: other.approvedImage, at, k };
  });
  return best ? join(dir, best.image) : join(dir, backgroundFileName(panelIndex));
}

/**
 * Runs the agent for one character in the Render phase and publishes the one-pass image after checking its dimensions.
 * Regenerating starts from scratch: the previous image is not passed on. Any failure leaves earlier files unchanged.
 */
export async function renderOnepass(root: string, comic: string, panelNumber: number, charIndex: number, codex: Codex, tweak = ''): Promise<void> {
  const dir = confined(join(root, COMIC_SRC_DIR), comic);
  if (!dir) throw new PanelError('Comic not found.', 404);
  const i = panelNumber - 1;
  const panel = loadPanels(readFileSync(join(dir, 'panels.json'), 'utf8')).panels[i];
  if (!panel || !panel.characters[charIndex]) throw new PanelError('Choose a valid panel and character.', 400);
  const count = panel.characters.length;
  const entry = readCharacterRecord(dir, i, count).characters[charIndex];
  if (entry.stage !== 'render') throw new PanelError('This character is already approved. Send it back to Render first.', 409);
  if (!existsSync(join(dir, backgroundFileName(i)))) throw new PanelError('Generate a background first.', 409);
  requireMeasured(root, dir, comic, panelNumber, panel.characters, panel.characters[charIndex].character);
  const record = readBackgroundRecord(dir, i);
  const front = record ? listLayers(root, record.source).filter(l => entry.layerOrder > 0 && l.order > entry.layerOrder)
    .map(l => ({ name: l.name, order: l.order, path: join(sourceLayerDir(root, record.source), `${l.slug}.png`) })) : [];
  const references = join(root, 'agent_docs/comic_notes/reference_images');
  const temp = join(dir, `${randomUUID()}.onepass.png`), sourceCopy = join(dir, `${randomUUID()}.source.png`);
  try {
    writeFileAtomic(sourceCopy, readFileSync(sourceImagePath(dir, i, count, charIndex)));
    const placement = await preparePlacement(root, dir, i, panel.characters, panel.characters[charIndex].character, panelPixelSize(panel), join(dir, backgroundFileName(i)));
    const prompt = onepassPrompt(panel, charIndex, entry, sourceCopy, front, temp, sheet => {
      const path = confined(references, sheet);
      if (!path) throw new Error(`Missing character reference: ${sheet}`);
      return path;
    }, tweak, placement);
    const result = await codex.runNonInteractive(dir, prompt, { generates: temp });
    if (result.exitCode !== 0) throw new Error(`Render failed (exit ${result.exitCode}): ${result.output}`);
    if (!existsSync(temp)) throw new Error('The agent did not write the rendered image.');
    const generated = readFileSync(temp), size = panelPixelSize(panel);
    const meta = await sharp(generated).metadata();
    if (meta.width !== size.width || meta.height !== size.height) throw new Error('Rendered image dimensions must match the panel.');
    if (readCharacterRecord(dir, i, count).characters[charIndex].stage !== 'render') throw new Error('The character left the Render phase during generation. Retry.');
    writeFileAtomic(join(dir, onepassImageName(i, panel.characters[charIndex].character)), generated);
    discardExtraction(dir, i, count, charIndex, panel.characters[charIndex].character);
  } finally { for (const f of [temp, sourceCopy]) rmSync(f, { force: true }); }
}
