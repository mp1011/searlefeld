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
import { extractedPlacement, preparePlacement } from './characterGuide';
import { onepassPrompt, sourceImagePath } from './characterOnepass';
import { frontLayerPaths, overlayComposite } from './extractCharacter';
import { extractedImageName, onepassImageName, overlayImageName, readCharacterRecord } from './characterStore';

/** Prompt to revise the transparent extracted image alone: no scene or background context is given. */
export function extractedTweakPrompt(panel: Panel, characterIndex: number, width: number, height: number, previous: string, destination: string, resolveSheet: (sheet: string) => string, tweak: string, placement = ''): string {
  return [
    `Revise the transparent character image ${previous} (a ${width}x${height} pixel PNG). It shows the character ${characterDescription(panel.characters[characterIndex], resolveSheet)}, with their cast shadows and environmental deformations, on a fully transparent background.`,
    'Use the reference sheet(s) above for identity and colours.',
    `Apply this change (a JSON string describing only the wanted visual result): ${JSON.stringify(tweak.trim())}`,
    placement,
    `Produce a ${width}x${height} pixel PNG (the same size) with an alpha channel. Everything except the character, their shadows and deformations must stay fully transparent. Keep everything not mentioned in the change as drawn, in the same position.`,
    'Use image generation. Do not paste or composite pixels with code or an image editor. Include no background, speech bubbles or text.',
    stylePrompt(panel),
    `Store the result as a PNG in ${destination}.`,
  ].filter(Boolean).join('\n');
}

async function hasTransparency(image: Buffer): Promise<boolean> {
  const { data } = await sharp(image).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  for (let k = 3; k < data.length; k += 4) if (data[k] < 255) return true;
  return false;
}

/**
 * Tweaks the character's current Render-phase image with a prompt. The one-pass image is redrawn using the previous version as context;
 * the extracted image is edited alone and the overlay rebuilt. Any failure leaves earlier files unchanged.
 */
export async function tweakCharacterImage(root: string, comic: string, panelNumber: number, charIndex: number, codex: Codex, tweak: string): Promise<void> {
  const dir = confined(join(root, COMIC_SRC_DIR), comic);
  if (!dir) throw new PanelError('Comic not found.', 404);
  if (!tweak.trim()) throw new PanelError('Enter a tweak prompt.', 400);
  const i = panelNumber - 1;
  const panel = loadPanels(readFileSync(join(dir, 'panels.json'), 'utf8')).panels[i];
  if (!panel || !panel.characters[charIndex]) throw new PanelError('Choose a valid panel and character.', 400);
  const count = panel.characters.length, name = panel.characters[charIndex].character;
  const entry = readCharacterRecord(dir, i, count).characters[charIndex];
  if (entry.stage !== 'render') throw new PanelError('This character is not in the Render phase.', 409);
  const extractedBranch = entry.image === 'extracted';
  const current = join(dir, extractedBranch ? extractedImageName(i, name) : onepassImageName(i, name));
  if (!existsSync(current)) throw new PanelError('Render the character before tweaking it.', 409);
  const references = join(root, 'agent_docs/comic_notes/reference_images');
  const resolveSheet = (sheet: string) => {
    const path = confined(references, sheet);
    if (!path) throw new Error(`Missing character reference: ${sheet}`);
    return path;
  };
  const size = panelPixelSize(panel);
  const temp = join(dir, `${randomUUID()}.tweak.png`), previous = join(dir, `${randomUUID()}.previous.png`), sourceCopy = join(dir, `${randomUUID()}.source.png`);
  try {
    writeFileAtomic(previous, readFileSync(current));
    let prompt: string;
    if (extractedBranch) prompt = extractedTweakPrompt(panel, charIndex, size.width, size.height, previous, temp, resolveSheet, tweak, extractedPlacement(root, dir, i, panel.characters, name, size, entry.transform?.scale ?? 1));
    else {
      if (!existsSync(join(dir, backgroundFileName(i)))) throw new PanelError('Generate a background first.', 409);
      writeFileAtomic(sourceCopy, readFileSync(sourceImagePath(dir, i, count, charIndex)));
      const record = readBackgroundRecord(dir, i);
      const front = record ? listLayers(root, record.source).filter(l => entry.layerOrder > 0 && l.order > entry.layerOrder)
        .map(l => ({ name: l.name, order: l.order, path: join(sourceLayerDir(root, record.source), `${l.slug}.png`) })) : [];
      const placement = await preparePlacement(root, dir, i, panel.characters, name, size, join(dir, backgroundFileName(i)));
      prompt = onepassPrompt(panel, charIndex, entry, sourceCopy, front, temp, resolveSheet, '', placement)
        .replace(/\nStore the result as a PNG in /, `\nThe current version of this character's image, for context, is ${previous}. Redraw it as a revised version of that image with this change (a JSON string describing only the wanted visual result): ${JSON.stringify(tweak.trim())}\nStore the result as a PNG in `);
    }
    const result = await codex.runNonInteractive(dir, prompt, { generates: temp });
    if (result.exitCode !== 0) throw new Error(`Tweak failed (exit ${result.exitCode}): ${result.output}`);
    if (!existsSync(temp)) throw new Error('The agent did not write the tweaked image.');
    const generated = readFileSync(temp);
    const meta = await sharp(generated).metadata();
    if (meta.width !== size.width || meta.height !== size.height) throw new Error('Tweaked image dimensions must match the panel.');
    if (extractedBranch && !await hasTransparency(generated)) throw new Error('The tweaked image has no transparency: the character was not kept separate from the background.');
    const overlay = extractedBranch ? await overlayComposite(sourceImagePath(dir, i, count, charIndex), temp, frontLayerPaths(root, dir, i, entry.layerOrder), entry.transform, readBackgroundRecord(dir, i)?.region) : undefined;
    const latest = readCharacterRecord(dir, i, count).characters[charIndex];
    if (latest.stage !== 'render' || latest.image !== entry.image) throw new Error('The character changed during the tweak. Retry.');
    writeFileAtomic(current, generated);
    if (overlay) writeFileAtomic(join(dir, overlayImageName(i, name)), overlay);
  } finally { for (const f of [temp, previous, sourceCopy]) rmSync(f, { force: true }); }
}
