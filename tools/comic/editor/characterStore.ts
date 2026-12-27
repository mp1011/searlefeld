import { existsSync, readFileSync, rmSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { confined } from './app';
import { PanelError } from './panelEditor';
import { readBackgroundRecord } from './backgroundCrop';
import { listLayers } from './layerStore';
import { writeFileAtomic } from '../fsutil';
import { COMIC_SRC_DIR } from '../scaffold';
import { loadPanels, type Panel } from '../panels';
import { readStatus, writeStatus } from '../status';
import { revisitPanel } from '../revisit';
import { characterSlug } from './characterMain';

export type CharacterRenderStage = 'render' | 'approved';
/** Per-character inputs of the Character stage, in the same order as `panel.characters`. */
export type CharacterImageKind = 'onepass' | 'extracted';
/** Where the extracted image sits over the source: scaled by `scale` about the image's top-left corner, then moved by (`dx`, `dy`) pixels. */
export interface CharacterTransform { dx: number; dy: number; scale: number }
export interface CharacterEntry {
  layerOrder: number;
  prompt: string;
  stage: CharacterRenderStage;
  /** File name of the approved image; present only while `approved`. */
  approvedImage?: string;
  /** Epoch ms of approval; orders approvals so the latest one is the basis for the next render. */
  approvedAt?: number;
  /** Acceptance of the generated full-comic image, before optional character-stage approval. */
  fullComicAcceptedAt?: number;
  /** Which Render-phase image is current; `extracted` once the character was lifted out and composited. Absent means `onepass`. */
  image?: CharacterImageKind;
  /** Reposition of the extracted image; absent means untransformed. */
  transform?: CharacterTransform;
}
export interface CharacterRecord { characters: CharacterEntry[] }

const STAGES: CharacterRenderStage[] = ['render', 'approved'];
/** Records saved before the one-pass render stored `pre-render`, `positional` or `full`; all open in the Render phase. */
const LEGACY_STAGES: Record<string, CharacterRenderStage> = { 'pre-render': 'render', positional: 'render', full: 'render' };
export const characterJsonName = (index: number): string => `${String(index).padStart(2, '0')}_character.json`;
const blank = (): CharacterEntry => ({ layerOrder: 0, prompt: '', stage: 'render' });

/** Layer orders a character may use: 0 (no layer in front of the character) plus the orders of the background source's layers. */
export function validLayerOrders(root: string, comicDir: string, panelIndex: number): number[] {
  const record = readBackgroundRecord(comicDir, panelIndex);
  const orders = record ? listLayers(root, record.source).map(l => l.order) : [];
  return [...new Set([0, ...orders])].sort((a, b) => a - b);
}

/** Layer names by order for the background source's layers; layers sharing an order are joined with ", ". */
export function layerOrderNames(root: string, comicDir: string, panelIndex: number): Map<number, string> {
  const record = readBackgroundRecord(comicDir, panelIndex);
  const names = new Map<number, string>();
  for (const l of record ? listLayers(root, record.source) : []) names.set(l.order, names.has(l.order) ? `${names.get(l.order)}, ${l.name}` : l.name);
  return names;
}

const isTransform = (t: unknown): t is CharacterTransform => !!t && typeof t === 'object' && ['dx', 'dy', 'scale'].every(k => Number.isFinite((t as Record<string, unknown>)[k])) && (t as CharacterTransform).scale > 0;

/** Saved entries for a panel with `count` characters; missing or unreadable data yields blank render entries. */
export function readCharacterRecord(comicDir: string, panelIndex: number, count: number): CharacterRecord {
  let saved: unknown[] = [];
  try {
    const parsed = JSON.parse(readFileSync(join(comicDir, characterJsonName(panelIndex)), 'utf8'));
    if (Array.isArray(parsed?.characters)) saved = parsed.characters;
  } catch { /* missing or corrupt: start blank */ }
  return { characters: Array.from({ length: count }, (_, i) => {
    const s = saved[i] as Partial<CharacterEntry> | undefined;
    if (!s || typeof s !== 'object') return blank();
    return {
      layerOrder: Number.isInteger(s.layerOrder) ? s.layerOrder! : 0,
      prompt: typeof s.prompt === 'string' ? s.prompt : '',
      stage: STAGES.includes(s.stage as CharacterRenderStage) ? s.stage as CharacterRenderStage : LEGACY_STAGES[s.stage as string] ?? 'render',
      ...(s.stage === 'approved' && typeof s.approvedImage === 'string' ? { approvedImage: s.approvedImage } : {}),
      ...(s.stage === 'approved' && typeof s.approvedAt === 'number' ? { approvedAt: s.approvedAt } : {}),
      ...(typeof s.fullComicAcceptedAt === 'number' ? { fullComicAcceptedAt: s.fullComicAcceptedAt } : {}),
      ...(s.image === 'extracted' ? { image: 'extracted' as const } : {}),
      ...(s.image === 'extracted' && isTransform(s.transform) ? { transform: { dx: s.transform.dx, dy: s.transform.dy, scale: s.transform.scale } } : {}),
    };
  }) };
}

interface Target { dir: string; panelIndex: number; charIndex: number; panel: Panel; record: CharacterRecord }

function locate(root: string, comic: string, form: URLSearchParams): Target {
  const dir = confined(join(root, COMIC_SRC_DIR), comic);
  if (!dir || !statSync(dir).isDirectory()) throw new PanelError('Comic not found.', 404);
  const panels = loadPanels(readFileSync(join(dir, 'panels.json'), 'utf8'));
  const number = Number(form.get('panel')), charNumber = Number(form.get('character'));
  const panel = panels.panels[number - 1];
  if (!Number.isInteger(number) || !panel) throw new PanelError('Choose a valid panel.', 400);
  if (!Number.isInteger(charNumber) || !panel.characters[charNumber]) throw new PanelError('Choose a valid character.', 400);
  if (panel.characters[charNumber].overlayOnly) throw new PanelError('This character is marked Overlay Only.', 422);
  return { dir, panelIndex: number - 1, charIndex: charNumber, panel, record: readCharacterRecord(dir, number - 1, panel.characters.length) };
}

/** Replaces one character's entry in the panel's JSON. */
export function writeCharacterEntry(dir: string, panelIndex: number, count: number, charIndex: number, entry: CharacterEntry): void {
  const record = readCharacterRecord(dir, panelIndex, count);
  record.characters[charIndex] = entry;
  writeFileAtomic(join(dir, characterJsonName(panelIndex)), JSON.stringify(record, null, 2) + '\n');
}

const write = (t: Target, entry: CharacterEntry): void => {
  t.record.characters[t.charIndex] = entry;
  writeFileAtomic(join(t.dir, characterJsonName(t.panelIndex)), JSON.stringify(t.record, null, 2) + '\n');
};

/** Validates and saves one character's layer order; the character's stage and images are untouched. Throws PanelError (422/404) and writes nothing on invalid input. */
export function saveLayerOrder(root: string, comic: string, form: URLSearchParams): void {
  const t = locate(root, comic, form);
  const orderText = (form.get('layerOrder') ?? '').trim();
  const layerOrder = /^\d+$/.test(orderText) ? Number(orderText) : NaN;
  const orders = validLayerOrders(root, t.dir, t.panelIndex);
  if (!orders.includes(layerOrder)) throw new PanelError(`Layer order must be one of: ${orders.join(', ')}.`, 422);
  write(t, { ...t.record.characters[t.charIndex], layerOrder });
}

/** Panel-sized one-pass render of one character: the cumulative scene with the character drawn in. */
export const onepassImageName = (panel: number, character: string): string => `${String(panel).padStart(2, '0')}_character_${characterSlug(character)}_onepass.png`;

/** The character lifted out of the one-pass render: a transparent panel-sized PNG. */
export const extractedImageName = (panel: number, character: string): string => `${String(panel).padStart(2, '0')}_character_${characterSlug(character)}_extracted.png`;
/** The extracted image composited over the source image (with front layers on top). */
export const overlayImageName = (panel: number, character: string): string => `${String(panel).padStart(2, '0')}_character_${characterSlug(character)}_overlay.png`;

/** The extracted overlay if it is current and present, otherwise the one-pass image. */
export function renderImageName(dir: string, panel: number, character: string, image?: CharacterImageKind): string {
  const overlay = overlayImageName(panel, character);
  return image === 'extracted' && existsSync(join(dir, overlay)) ? overlay : onepassImageName(panel, character);
}

/** Removes every Render-phase image of a character (one-pass, extracted and overlay). */
const removeRenderImages = (dir: string, panel: number, character: string): void => {
  for (const name of [onepassImageName(panel, character), extractedImageName(panel, character), overlayImageName(panel, character)]) rmSync(join(dir, name), { force: true });
};
/** Deletes the extracted and overlay files of a character and marks the one-pass image current again. */
export function discardExtraction(dir: string, panelIndex: number, count: number, charIndex: number, character: string): void {
  for (const name of [extractedImageName(panelIndex, character), overlayImageName(panelIndex, character)]) rmSync(join(dir, name), { force: true });
  const entry = readCharacterRecord(dir, panelIndex, count).characters[charIndex];
  if (entry.image || entry.transform) { const { image: _dropped, transform: _transform, ...rest } = entry; writeCharacterEntry(dir, panelIndex, count, charIndex, rest); }
}

/** True when every character is an Approved Character; a panel with no characters can always be accepted. */
export const canAccept = (record: CharacterRecord): boolean => record.characters.every(c => c.stage === 'approved');

/** True when `other` was drawn on top of `base`: approved later by timestamp, or (without timestamps) later in the panel's order. */
const drawnAfter = (base: CharacterEntry, other: CharacterEntry, laterIndex: boolean): boolean =>
  base.approvedAt !== undefined && other.approvedAt !== undefined ? other.approvedAt > base.approvedAt : other.stage !== 'approved' || laterIndex;

/**
 * Sends a character back to Render: its own images are kept so it can be tweaked. Later characters were drawn on top of it,
 * so an approved one drops back to Render and its image is removed. Panel acceptance of the Character stage and later stages is revoked.
 */
function sendBack(t: Target): void {
  const current = t.record.characters[t.charIndex];
  t.record.characters.forEach((c, k) => {
    if (k === t.charIndex || !drawnAfter(current, c, k > t.charIndex)) return;
    const { approvedImage: _dropped, approvedAt: _at, fullComicAcceptedAt: _full, image: _image, transform: _transform, ...rest } = c;
    t.record.characters[k] = { ...rest, stage: 'render' };
    removeRenderImages(t.dir, t.panelIndex, t.panel.characters[k].character);
  });
  const { approvedImage: _dropped, approvedAt: _at, fullComicAcceptedAt: _full, ...rest } = current;
  write(t, { ...rest, stage: 'render' });
  const status = readStatus(t.dir);
  if (status.accepted?.['5']?.includes(t.panelIndex)) writeStatus(t.dir, { ...status, ...revisitPanel(status, 5, t.panelIndex) });
}

/** Returns a character from the Accepted phase to Render; its own images are kept for tweaking. */
export function returnToRender(root: string, comic: string, form: URLSearchParams): number {
  const t = locate(root, comic, form);
  sendBack(t);
  return t.panelIndex + 1;
}

/** Marks a render-stage character as an Approved Character; its one-pass image becomes its approved image. Refused until that image exists. */
export function acceptCharacterImage(root: string, comic: string, form: URLSearchParams): number {
  const t = locate(root, comic, form);
  const entry = t.record.characters[t.charIndex];
  if (entry.stage !== 'render') throw new PanelError('This character is not in the Render phase.', 409);
  const name = t.panel.characters[t.charIndex].character;
  const image = renderImageName(t.dir, t.panelIndex, name, entry.image);
  if (!existsSync(join(t.dir, image))) throw new PanelError('Render the character before accepting it.', 400);
  write(t, { ...entry, stage: 'approved', approvedImage: image, approvedAt: Date.now() });
  return t.panelIndex + 1;
}

/** Marks the panel's Character stage accepted (status stage 5); refused unless every character is approved. */
export function acceptCharacters(root: string, comic: string, panelNumber: number): number {
  const dir = confined(join(root, COMIC_SRC_DIR), comic);
  if (!dir || !statSync(dir).isDirectory()) throw new PanelError('Comic not found.', 404);
  const panel = loadPanels(readFileSync(join(dir, 'panels.json'), 'utf8')).panels[panelNumber - 1];
  if (!Number.isInteger(panelNumber) || !panel) throw new PanelError('Choose a valid panel.', 400);
  const record = readCharacterRecord(dir, panelNumber - 1, panel.characters.length);
  if (!canAccept({ characters: record.characters.filter((_, index) => !panel.characters[index].overlayOnly) })) {
    throw new PanelError('Approve every character before accepting the Character stage.', 400);
  }
  const status = readStatus(dir);
  writeStatus(dir, { ...status, accepted: { ...status.accepted, '5': [...new Set([...(status.accepted?.['5'] ?? []), panelNumber - 1])] } });
  return panelNumber;
}
