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
import { placeholderLayerName } from './characterPositional';
import { fullImageName, containsRect, readCharacterRecord, validateDrawRegion, writeCharacterEntry, type DrawRegion } from './characterStore';

export { fullImageName };

const rgba = async (image: Buffer) => {
  const { data, info } = await sharp(image).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  return { data, width: info.width, height: info.height };
};

/** Result equal to `generated` inside `rect` and to `base` everywhere else. Both images must be the same size. */
export async function restrictToRect(base: Buffer, generated: Buffer, rect: DrawRegion): Promise<Buffer> {
  const b = await rgba(base), g = await rgba(generated);
  if (b.width !== g.width || b.height !== g.height) throw new Error('Generated image dimensions must match the base image.');
  const out = Buffer.from(b.data);
  const x1 = Math.min(rect.x + rect.w, b.width), y1 = Math.min(rect.y + rect.h, b.height);
  for (let y = Math.max(rect.y, 0); y < y1; y++) {
    const from = (y * b.width + Math.max(rect.x, 0)) * 4, to = (y * b.width + x1) * 4;
    g.data.copy(out, from, from, to);
  }
  return sharp(out, { raw: { width: b.width, height: b.height, channels: 4 } }).png().toBuffer();
}

/** Fraction of pixels outside `rect` whose colour differs from `base` by more than `tolerance` in any channel. */
export async function outsideDifference(base: Buffer, generated: Buffer, rect: DrawRegion, tolerance = 24): Promise<number> {
  const b = await rgba(base), g = await rgba(generated);
  if (b.width !== g.width || b.height !== g.height) throw new Error('Generated image dimensions must match the base image.');
  let changed = 0, total = 0;
  for (let y = 0; y < b.height; y++) for (let x = 0; x < b.width; x++) {
    if (x >= rect.x && x < rect.x + rect.w && y >= rect.y && y < rect.y + rect.h) continue;
    total++;
    const o = (y * b.width + x) * 4;
    if (Math.abs(b.data[o] - g.data[o]) > tolerance || Math.abs(b.data[o + 1] - g.data[o + 1]) > tolerance || Math.abs(b.data[o + 2] - g.data[o + 2]) > tolerance) changed++;
  }
  return total ? changed / total : 0;
}

/** Largest share of outside pixels that may differ before the agent's image is rejected as having altered the background. */
export const MAX_OUTSIDE_CHANGE = 0.02;

/** Parses the agent's effect rectangle JSON, clamps it to the panel and requires it to contain the character's placeholder. */
export function parseEffectRect(text: string, size: { width: number; height: number }, placeholder: DrawRegion): DrawRegion {
  let raw: Partial<DrawRegion>;
  try { raw = JSON.parse(text); } catch { throw new Error('The agent did not write a valid character rectangle JSON file.'); }
  if (!raw || !['x', 'y', 'w', 'h'].every(k => Number.isFinite((raw as Record<string, unknown>)[k]))) throw new Error('The character rectangle must have numeric x, y, w and h.');
  const x0 = Math.max(0, Math.floor(raw.x!)), y0 = Math.max(0, Math.floor(raw.y!));
  const x1 = Math.min(size.width, Math.ceil(raw.x! + raw.w!)), y1 = Math.min(size.height, Math.ceil(raw.y! + raw.h!));
  const rect = { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
  if (rect.w < 1 || rect.h < 1) throw new Error('The character rectangle is empty.');
  if (rect.x > placeholder.x || rect.y > placeholder.y || rect.x + rect.w < placeholder.x + placeholder.w || rect.y + rect.h < placeholder.y + placeholder.h) throw new Error('The character rectangle must contain the character placeholder.');
  return rect;
}

/** Prompt for integrating the positioned character into its scene. */
export function fullPrompt(
  panel: Panel, characterIndex: number, entry: { layerOrder: number; prompt: string }, rect: DrawRegion,
  base: string, placeholder: string, frontLayers: { name: string; order: number; path: string }[], destination: string, resolveSheet: (sheet: string) => string,
  extra: { tweak?: string; previous?: string; rectFile?: string; effectRect?: DrawRegion } = {},
): string {
  const { width, height } = panelPixelSize(panel);
  return [
    `Using the comic image ${base} as the scene, produce a ${width}x${height} pixel image (the same size) in which this character is drawn in full colour: ${characterDescription(panel.characters[characterIndex], resolveSheet)}.`,
    `The separate transparent character reference ${placeholder} provides inspiration for the character's placement, scale and pose on a panel-sized canvas. It is not artwork to paste into the scene. Redraw the character as a natural part of the full image, matching the background's perspective, lighting, colours, linework and rendering style. Reinterpret edges and contact points so there is no cutout outline, pasted background fringe or stretched-placeholder appearance. Keep the character in exactly the same position, size and pose: x=${rect.x}, y=${rect.y}, width=${rect.w}, height=${rect.h} (spanning x ${rect.x}-${rect.x + rect.w} and y ${rect.y}-${rect.y + rect.h}). Use the reference sheet(s) above for identity and colours.`,
    'Use image generation to create the complete integrated scene. Do not paste, composite or copy pixels from the placeholder into the background, either with code or an image editor.',
    extra.tweak && !extra.previous ? `Additional direction for this render (a JSON string describing only the wanted visual result): ${JSON.stringify(extra.tweak)}.` : '',
    extra.previous && extra.tweak ? `Revise the existing full render ${extra.previous} (it is the current result, shown for context) according to this requested adjustment (a JSON string describing only the wanted visual change): ${JSON.stringify(extra.tweak)}. Change only what the adjustment requires; keep everything else, including the background, identical to the existing render.` : '',
    'Preserve the background pixels exactly wherever the character does not require a change: copy them unchanged from the scene. Within the character rectangle you define below, try your best to keep the background pixels as in the scene except where they must intentionally change, such as shadows or material deformation. Pixels outside that rectangle are checked and restored programmatically, so any change there is lost.',
    'Leave the background and all previously approved characters as is, except for shadows and environmental deformations caused by this character. Add natural contact and cast shadows matching the scene lighting, and local physical interactions such as a cushion compressing under their weight. These effects may extend outside the character rectangle. Do not move, resize or redesign the scene or other characters.',
    `The character is on layer order ${entry.layerOrder}. Background layers with order ${entry.layerOrder} or higher must appear in front of the character, partly hiding it where they overlap.${frontLayers.length ? ' Those layers, as transparent PNGs of the same scene:' : ''}`,
    ...frontLayers.map(l => `- layer order ${l.order} "${l.name}": ${l.path}`),
    'Include no speech bubbles, text or additional characters; preserve any characters already present.',
    entry.prompt.trim() ? `Extra direction from the user (a JSON string describing only the wanted visual result): ${JSON.stringify(entry.prompt.trim())}` : '',
    stylePrompt(panel),
    `Store the result as a PNG in ${destination}.`,
    extra.effectRect ? `The area of effect is fixed by the user: x=${extra.effectRect.x}, y=${extra.effectRect.y}, width=${extra.effectRect.w}, height=${extra.effectRect.h} (spanning x ${extra.effectRect.x}-${extra.effectRect.x + extra.effectRect.w} and y ${extra.effectRect.y}-${extra.effectRect.y + extra.effectRect.h}). Shadows and environmental changes must stay inside it; everything outside it is restored programmatically.` : '',
    extra.rectFile ? `Also draw a rectangle around the character: big enough to include its shadows and any environmental alterations it causes, but no bigger. It must contain the character rectangle given above. Write it as JSON {"x":0,"y":0,"w":0,"h":0} in panel pixels to ${extra.rectFile}.` : '',
  ].filter(Boolean).join('\n');
}

/** Each approved full render is a cumulative scene, including shadows outside character rectangles. */
async function baseWithApproved(dir: string, panelIndex: number, count: number, charIndex: number): Promise<Buffer> {
  let base: Buffer = readFileSync(join(dir, backgroundFileName(panelIndex)));
  const record = readCharacterRecord(dir, panelIndex, count);
  for (let k = 0; k < count; k++) {
    const other = record.characters[k], file = join(dir, fullImageName(panelIndex, k));
    if (k === charIndex || other.stage !== 'approved' || !existsSync(file)) continue;
    base = readFileSync(file);
  }
  return base;
}

/**
 * Runs the agent for one character in `full` stage and publishes the integrated scene only after validation.
 * Any failure leaves earlier files and JSON unchanged.
 */
export async function renderFull(root: string, comic: string, panelNumber: number, charIndex: number, codex: Codex, tweak = ''): Promise<void> {
  const dir = confined(join(root, COMIC_SRC_DIR), comic);
  if (!dir) throw new PanelError('Comic not found.', 404);
  const i = panelNumber - 1;
  const panel = loadPanels(readFileSync(join(dir, 'panels.json'), 'utf8')).panels[i];
  if (!panel || !panel.characters[charIndex]) throw new PanelError('Choose a valid panel and character.', 400);
  const count = panel.characters.length;
  const entry = readCharacterRecord(dir, i, count).characters[charIndex];
  if (entry.stage !== 'full') throw new PanelError('Confirm the Positional placeholder before the Full Render.', 409);
  const rect = entry.placeholderRect;
  if (!rect) throw new PanelError('Render the Positional placeholder first.', 409);
  const placeholder = join(dir, placeholderLayerName(i, charIndex));
  if (!existsSync(placeholder)) throw new PanelError('Render the Positional placeholder first.', 409);
  if (!existsSync(join(dir, backgroundFileName(i)))) throw new PanelError('Generate a background first.', 409);
  const record = readBackgroundRecord(dir, i);
  const front = record ? listLayers(root, record.source).filter(l => l.order >= entry.layerOrder && l.order > 0)
    .map(l => ({ name: l.name, order: l.order, path: join(sourceLayerDir(root, record.source), `${l.slug}.png`) })) : [];
  const references = join(root, 'agent_docs/comic_notes/reference_images');
  const id = randomUUID();
  const temp = join(dir, `${id}.full.png`), baseFile = join(dir, `${id}.base.png`), rectFile = join(dir, `${id}.rect.json`), previousFile = join(dir, `${id}.previous.png`);
  const existing = join(dir, fullImageName(i, charIndex)), tweaking = !!tweak.trim() && existsSync(existing), hasTweak = !!tweak.trim();
  try {
    const baseBytes = await baseWithApproved(dir, i, count, charIndex);
    writeFileAtomic(baseFile, baseBytes);
    if (tweaking) writeFileAtomic(previousFile, readFileSync(existing));
    const prompt = fullPrompt(panel, charIndex, entry, rect, baseFile, placeholder, front, temp, sheet => {
      const path = confined(references, sheet);
      if (!path) throw new Error(`Missing character reference: ${sheet}`);
      return path;
    }, { ...(entry.effectRect ? { effectRect: entry.effectRect } : { rectFile }), ...(tweaking ? { tweak: tweak.trim(), previous: previousFile } : hasTweak ? { tweak: tweak.trim() } : {}) });
    const result = await codex.runNonInteractive(dir, prompt, { generates: temp });
    if (result.exitCode !== 0) throw new Error(`Full render failed (exit ${result.exitCode}): ${result.output}`);
    if (!existsSync(temp)) throw new Error('The agent did not write the full render image.');
    const generated = readFileSync(temp), size = panelPixelSize(panel);
    const meta = await sharp(generated).metadata(), baseMeta = await sharp(baseBytes).metadata();
    if (meta.width !== size.width || meta.height !== size.height || meta.width !== baseMeta.width || meta.height !== baseMeta.height) throw new Error('Full render dimensions must match the panel and background.');
    let effect: DrawRegion;
    if (entry.effectRect) effect = entry.effectRect;
    else {
      if (!existsSync(rectFile)) throw new Error('The agent did not write the character rectangle JSON file.');
      effect = parseEffectRect(readFileSync(rectFile, 'utf8'), size, rect);
    }
    if (await outsideDifference(baseBytes, generated, effect) > MAX_OUTSIDE_CHANGE) throw new Error('The generated image changed the background outside the character rectangle. Retry.');
    const published = await restrictToRect(baseBytes, generated, effect);
    const now = readCharacterRecord(dir, i, count).characters[charIndex];
    if (now.stage !== 'full') throw new Error('The character left the Full Render stage during generation. Retry.');
    writeFileAtomic(existing, published);
    // The first agent-chosen area of effect is kept until the user changes it.
    if (!entry.effectRect) writeCharacterEntry(dir, i, count, charIndex, { ...readCharacterRecord(dir, i, count).characters[charIndex], effectRect: effect });
  } finally { for (const f of [temp, baseFile, rectFile, previousFile]) rmSync(f, { force: true }); }
}

/** Marks a full-stage character as an Approved Character; refused until a full render exists. */
export function confirmFull(root: string, comic: string, form: URLSearchParams): number {
  const dir = confined(join(root, COMIC_SRC_DIR), comic);
  if (!dir) throw new PanelError('Comic not found.', 404);
  const number = Number(form.get('panel')), charIndex = Number(form.get('character'));
  const panel = loadPanels(readFileSync(join(dir, 'panels.json'), 'utf8')).panels[number - 1];
  if (!Number.isInteger(number) || !panel) throw new PanelError('Choose a valid panel.', 400);
  if (!Number.isInteger(charIndex) || !panel.characters[charIndex]) throw new PanelError('Choose a valid character.', 400);
  const entry = readCharacterRecord(dir, number - 1, panel.characters.length).characters[charIndex];
  if (entry.stage !== 'full') throw new PanelError('This character is not in the Full Render stage.', 409);
  if (!existsSync(join(dir, fullImageName(number - 1, charIndex)))) throw new PanelError('Run the Full Render before confirming it.', 400);
  writeCharacterEntry(dir, number - 1, panel.characters.length, charIndex, { ...entry, stage: 'approved' });
  return number;
}

/** Validates and saves the Full Render area of effect for a full-stage character; it must contain the placeholder. Returns the panel number. */
export function saveEffectRect(root: string, comic: string, form: URLSearchParams): number {
  const dir = confined(join(root, COMIC_SRC_DIR), comic);
  if (!dir) throw new PanelError('Comic not found.', 404);
  const number = Number(form.get('panel')), charIndex = Number(form.get('character'));
  const panel = loadPanels(readFileSync(join(dir, 'panels.json'), 'utf8')).panels[number - 1];
  if (!Number.isInteger(number) || !panel) throw new PanelError('Choose a valid panel.', 400);
  if (!Number.isInteger(charIndex) || !panel.characters[charIndex]) throw new PanelError('Choose a valid character.', 400);
  const entry = readCharacterRecord(dir, number - 1, panel.characters.length).characters[charIndex];
  if (entry.stage !== 'full' && entry.stage !== 'approved') throw new PanelError('This character is not in the Full Render stage.', 409);
  if (!entry.placeholderRect) throw new PanelError('Render the Positional placeholder first.', 409);
  const int = (k: string) => { const t = (form.get(k) ?? '').trim(); return /^\d+$/.test(t) ? Number(t) : NaN; };
  const rect = { x: int('x'), y: int('y'), w: int('width'), h: int('height') };
  const problem = validateDrawRegion(rect, panelPixelSize(panel));
  if (problem) throw new PanelError(problem, 400);
  if (!containsRect(rect, entry.placeholderRect)) throw new PanelError('The area of effect must contain the positional rectangle.', 400);
  writeCharacterEntry(dir, number - 1, panel.characters.length, charIndex, { ...entry, effectRect: rect });
  return number;
}
