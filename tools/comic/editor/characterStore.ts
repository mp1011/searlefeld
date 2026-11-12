import { readFileSync, rmSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { confined } from './app';
import { PanelError } from './panelEditor';
import { readBackgroundRecord } from './backgroundCrop';
import { listLayers } from './layerStore';
import { writeFileAtomic } from '../fsutil';
import { COMIC_SRC_DIR } from '../scaffold';
import { loadPanels, type Panel } from '../panels';
import { panelPixelSize } from '../stages/background';
import { readStatus, writeStatus } from '../status';
import { revisitPanel } from '../revisit';
import { placeholderLayerName, positionalImageName } from './characterPositional';

export type CharacterRenderStage = 'pre-render' | 'positional' | 'full' | 'approved';
export interface DrawRegion { x: number; y: number; w: number; h: number }
/** Per-character inputs of the Character stage, in the same order as `panel.characters`. */
export interface CharacterEntry { layerOrder: number; drawRegion?: DrawRegion; prompt: string; stage: CharacterRenderStage; /** Bounding box of the extracted positional placeholder, in panel pixels. */ placeholderRect?: DrawRegion; /** Full Render area of effect: the region the agent may change (shadows etc.); always contains `placeholderRect`. */ effectRect?: DrawRegion }
export interface CharacterRecord { characters: CharacterEntry[] }

const STAGES: CharacterRenderStage[] = ['pre-render', 'positional', 'full', 'approved'];
export const characterJsonName = (index: number): string => `${String(index).padStart(2, '0')}_character.json`;
const blank = (): CharacterEntry => ({ layerOrder: 0, prompt: '', stage: 'pre-render' });

/** Layer orders a character may use: 0 (the background itself) plus the orders of the background source's layers. */
export function validLayerOrders(root: string, comicDir: string, panelIndex: number): number[] {
  const record = readBackgroundRecord(comicDir, panelIndex);
  const orders = record ? listLayers(root, record.source).map(l => l.order) : [];
  return [...new Set([0, ...orders])].sort((a, b) => a - b);
}

const isRegion = (r: unknown): r is DrawRegion => !!r && typeof r === 'object' && ['x', 'y', 'w', 'h'].every(k => Number.isInteger((r as Record<string, unknown>)[k]));

/** Saved entries for a panel with `count` characters; missing or unreadable data yields blank pre-render entries. */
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
      ...(isRegion(s.drawRegion) ? { drawRegion: s.drawRegion } : {}),
      ...(isRegion(s.placeholderRect) ? { placeholderRect: s.placeholderRect } : {}),
      ...(isRegion(s.effectRect) ? { effectRect: s.effectRect } : {}),
      prompt: typeof s.prompt === 'string' ? s.prompt : '',
      stage: STAGES.includes(s.stage as CharacterRenderStage) ? s.stage as CharacterRenderStage : 'pre-render',
    };
  }) };
}

/** True when `outer` fully contains `inner`. */
export const containsRect = (outer: DrawRegion, inner: DrawRegion): boolean =>
  outer.x <= inner.x && outer.y <= inner.y && outer.x + outer.w >= inner.x + inner.w && outer.y + outer.h >= inner.y + inner.h;

/** Entry with `placeholderRect` replaced; a saved area of effect that no longer contains it is discarded so the agent re-derives it. */
export function withPlaceholderRect(entry: CharacterEntry, placeholderRect: DrawRegion): CharacterEntry {
  const { effectRect, ...rest } = entry;
  return { ...rest, placeholderRect, ...(effectRect && containsRect(effectRect, placeholderRect) ? { effectRect } : {}) };
}

/** Region problem for a rectangle in panel pixels, or undefined when it is valid. */
export function validateDrawRegion(region: DrawRegion, panel: { width: number; height: number }): string | undefined {
  const { x, y, w, h } = region;
  if (![x, y, w, h].every(Number.isInteger) || x < 0 || y < 0 || w < 1 || h < 1) return 'Draw a rectangle on the background first (x, y, width and height must be whole numbers, size at least 1).';
  if (x + w > panel.width || y + h > panel.height) return `The rectangle must stay inside the panel (${panel.width}x${panel.height}).`;
  return undefined;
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

/** Validates and saves one character's pre-render inputs, keeping its stage. Throws PanelError (400/404) and writes nothing on invalid input. */
export function saveCharacterInputs(root: string, comic: string, form: URLSearchParams): number {
  const t = locate(root, comic, form);
  const text = (key: string) => (form.get(key) ?? '').trim();
  const orderText = text('layerOrder');
  const layerOrder = /^\d+$/.test(orderText) ? Number(orderText) : NaN;
  const orders = validLayerOrders(root, t.dir, t.panelIndex);
  if (!orders.includes(layerOrder)) throw new PanelError(`Layer order must be one of: ${orders.join(', ')}.`, 400);
  const keys = ['x', 'y', 'width', 'height'].map(text);
  let drawRegion: DrawRegion | undefined;
  if (keys.some(k => k !== '')) {
    const [x, y, w, h] = keys.map(k => /^\d+$/.test(k) ? Number(k) : NaN);
    drawRegion = { x, y, w, h };
    const problem = validateDrawRegion(drawRegion, panelPixelSize(t.panel));
    if (problem) throw new PanelError(problem, 400);
  }
  const current = t.record.characters[t.charIndex];
  if (current.stage !== 'pre-render') {
    // Committing an earlier stage returns the character to it: all later-stage output is erased.
    sendBack(t, 'pre-render');
    for (const n of [positionalImageName(t.panelIndex, t.charIndex), placeholderLayerName(t.panelIndex, t.charIndex)]) rmSync(join(t.dir, n), { force: true });
  }
  write(t, { layerOrder, ...(drawRegion ? { drawRegion } : {}), prompt: form.get('prompt') ?? '', stage: 'pre-render' });
  return t.panelIndex + 1;
}

/** Advances a pre-render character to `positional`; refused without a draw region. */
export function confirmPreRender(root: string, comic: string, form: URLSearchParams): number {
  let t = locate(root, comic, form);
  if (t.record.characters[t.charIndex].stage !== 'pre-render') throw new PanelError('This character is not in Pre-Render.', 409);
  // A form carrying the inputs saves them and confirms in one step.
  if (form.has('layerOrder')) { saveCharacterInputs(root, comic, form); t = locate(root, comic, form); }
  const current = t.record.characters[t.charIndex];
  if (!current.drawRegion) throw new PanelError('Draw and save a region for this character before confirming Pre-Render.', 400);
  write(t, { ...current, stage: 'positional' });
  return t.panelIndex + 1;
}

/** Panel-sized cumulative scene with this character integrated, including shadows and environmental interactions. */
export const fullImageName = (panel: number, character: number): string => `${String(panel).padStart(2, '0')}_character_${character}_full.png`;

/** True when every character is an Approved Character; a panel with no characters can always be accepted. */
export const canAccept = (record: CharacterRecord): boolean => record.characters.every(c => c.stage === 'approved');

/**
 * Sends a character back from `approved`/`full`: its full render is removed, and so are the full renders of later characters
 * (drawn on top of it), which drop back to `full`. Panel acceptance of the Character stage and later stages is revoked.
 */
function sendBack(t: Target, stage: 'pre-render' | 'positional'): void {
  const current = t.record.characters[t.charIndex];
  if (current.stage === 'approved' || current.stage === 'full') {
    rmSync(join(t.dir, fullImageName(t.panelIndex, t.charIndex)), { force: true });
    t.record.characters.forEach((c, k) => {
      if (k <= t.charIndex) return;
      if (c.stage === 'approved') t.record.characters[k] = { ...c, stage: 'full' };
      if (c.stage === 'approved' || c.stage === 'full') rmSync(join(t.dir, fullImageName(t.panelIndex, k)), { force: true });
    });
  }
  write(t, { ...current, stage });
  const status = readStatus(t.dir);
  if (status.accepted?.['5']?.includes(t.panelIndex)) writeStatus(t.dir, { ...status, ...revisitPanel(status, 5, t.panelIndex) });
}

/** Returns a character from any later stage to Pre-Render; its settings are kept. */
export function returnToPreRender(root: string, comic: string, form: URLSearchParams): number {
  const t = locate(root, comic, form);
  sendBack(t, 'pre-render');
  return t.panelIndex + 1;
}

/** Advances a positional character to `full`; refused until a placeholder rect exists. */
export function confirmPositional(root: string, comic: string, form: URLSearchParams): number {
  const t = locate(root, comic, form);
  const current = t.record.characters[t.charIndex];
  if (current.stage === 'pre-render') throw new PanelError('This character is not in the Positional stage.', 409);
  if (current.stage !== 'positional') return t.panelIndex + 1; // already confirmed; any change since returns it to Positional
  if (!current.placeholderRect) throw new PanelError('Render the Positional placeholder before confirming it.', 400);
  write(t, { ...current, stage: 'full' });
  return t.panelIndex + 1;
}

/** Drops a full-render or approved character back to Positional (discarding its full render); no-op for earlier stages. */
export function resetToPositional(dir: string, panelIndex: number, charIndex: number, panel: Panel): void {
  const record = readCharacterRecord(dir, panelIndex, panel.characters.length);
  const current = record.characters[charIndex];
  if (current.stage === 'full' || current.stage === 'approved') sendBack({ dir, panelIndex, charIndex, panel, record }, 'positional');
}

/** Returns a full-render or approved character to the Positional stage; the placeholder is kept, the full render is discarded. */
export function returnToPositional(root: string, comic: string, form: URLSearchParams): number {
  const t = locate(root, comic, form);
  const current = t.record.characters[t.charIndex];
  if (current.stage !== 'full' && current.stage !== 'approved') throw new PanelError('This character is not in the Full Render stage.', 409);
  sendBack(t, 'positional');
  return t.panelIndex + 1;
}

/** Marks the panel's Character stage accepted (status stage 5); refused unless every character is approved. */
export function acceptCharacters(root: string, comic: string, panelNumber: number): number {
  const dir = confined(join(root, COMIC_SRC_DIR), comic);
  if (!dir || !statSync(dir).isDirectory()) throw new PanelError('Comic not found.', 404);
  const panel = loadPanels(readFileSync(join(dir, 'panels.json'), 'utf8')).panels[panelNumber - 1];
  if (!Number.isInteger(panelNumber) || !panel) throw new PanelError('Choose a valid panel.', 400);
  if (!canAccept(readCharacterRecord(dir, panelNumber - 1, panel.characters.length))) throw new PanelError('Approve every character before accepting the Character stage.', 400);
  const status = readStatus(dir);
  writeStatus(dir, { ...status, accepted: { ...status.accepted, '5': [...new Set([...(status.accepted?.['5'] ?? []), panelNumber - 1])] } });
  return panelNumber;
}
