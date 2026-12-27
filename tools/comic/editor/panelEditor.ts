import { speechFileName, speechLayerFileName } from '../stages/speech';
import { speakers } from '../stages/bubbles';
import { characterFileName } from '../stages/character';
import { writeFileAtomic } from '../fsutil';
import { validScene } from '../uiCharacter';
import { createHash, randomUUID } from 'node:crypto';
import { existsSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { loadPanels, validateLayout, validateReferences, type Panels } from '../panels';
import { backgroundFileName, resolveReference } from '../stages/background';
import { readStatus, writeStatus, type Status } from '../status';
import { confined, confinedFile } from './app';
import { BACKGROUND_ADJUST_STAGE, currentStage, originalBackgroundDigest, pendingBackgrounds } from '../navigation';
import { previewBackground } from '../adjustedBackground';

export interface Selection { stage: number; panel: number }
export const CHARACTER_MEASUREMENT_VIEW = 8;
export const BACKGROUND_ADJUST_VIEW = 9;

/** Maps comic-wide stages to the editor views used by panel tools and job links. */
export function editorStageForNavigation(stage: number): number {
  return [3, 4, 7, CHARACTER_MEASUREMENT_VIEW, 5, 6, BACKGROUND_ADJUST_VIEW][stage - 1];
}
export function initialSelection(status: Status, count: number): Selection {
  const saved = status.editorSelection;
  if (saved && saved.stage >= 3 && saved.stage <= 7 && (saved.stage === 7 ? saved.panel === 0 : saved.panel >= 1 && saved.panel <= count)) return saved;
  const stage = Math.min(7, Math.max(3, status.stage));
  if (stage === 7 || !count) return { stage: 7, panel: 0 };
  const accepted = status.accepted?.[String(stage)] || [];
  const missing = Array.from({ length: count }, (_, i) => i).find(i => !accepted.includes(i));
  return { stage, panel: missing === undefined ? 1 : missing + 1 };
}
export function nextSelection(current: Selection, count: number): Selection {
  if (current.panel < count) return { ...current, panel: current.panel + 1 };
  return current.stage >= 6 ? { stage: 7, panel: 0 } : { stage: current.stage + 1, panel: 1 };
}
export function revision(text: string): string { return createHash('sha256').update(text).digest('hex'); }
export class PanelError extends Error {
  constructor(message: string, readonly status = 422) { super(message); }
}
function number(form: URLSearchParams, key: string): number {
  const value = form.get(key);
  if (value === null || !value.trim() || !Number.isFinite(Number(value))) throw new PanelError(`${key} must be a number`);
  return Number(value);
}
function required(form: URLSearchParams, key: string): string {
  const value = form.get(key);
  if (value === null) throw new PanelError(`Missing ${key}`);
  return value;
}
export function open(root: string, name: string, form: URLSearchParams) {
  if (!name || /[\\/:\0]/.test(name) || name === '.' || name === '..') throw new PanelError('Invalid comic name', 404);
  const dir = confined(join(root, 'comic_src'), name);
  if (!dir || !confined(dir, 'panels.json') || !confined(dir, 'status.json')) throw new PanelError('Comic files not found', 404);
  const path = join(dir, 'panels.json');
  const text = readFileSync(path, 'utf8');
  if (revision(text) !== form.get('revision')) throw new PanelError('Save conflict: panels.json changed. Reopen the comic and reapply your edits.', 409);
  const panels = loadPanels(text);
  const panel = number(form, 'panel');
  if (!Number.isInteger(panel) || panel < 1 || panel > panels.panels.length) throw new PanelError('Invalid panel number');
  return { dir, path, text, panels, panel };
}
/** Panel sizes are edited one panel at a time, so layout is only checked by image generation (see `assertValidLayout`), not here. */
function validate(root: string, panels: Panels, unchanged: ReadonlySet<string> = new Set()): void {
  const referenceRoot = join(root, 'agent_docs/comic_notes/reference_images');
  const errors = [...validateReferences(panels, ref => unchanged.has(ref) || !!confined(referenceRoot, relative(referenceRoot, resolveReference(root, ref))))];
  if (errors.length) throw new PanelError(errors.join('\n'));
}
/** Throws if the panel sizes/positions don't form a valid layout; called when an image is about to be generated. */
export function assertValidLayout(panels: Panels): void {
  const errors = validateLayout(panels);
  if (errors.length) throw new PanelError(`Fix the panel sizes before generating images:\n${errors.join('\n')}`, 400);
}
export function saveOverlayCharacters(root: string, name: string, form: URLSearchParams): number {
  const { path, text, panels, panel } = open(root, name, form);
  const characters = panels.panels[panel - 1].characters;
  const selected = new Set(form.getAll('overlayOnly'));
  if ([...selected].some(index => !/^\d+$/.test(index) || !characters[Number(index)])) {
    throw new PanelError('Choose characters from this panel.');
  }
  characters.forEach((character, index) => {
    if (selected.has(String(index))) character.overlayOnly = true;
    else delete character.overlayOnly;
  });
  commitPanels(root, path, text, panels);
  return panel;
}

export function savePanel(root: string, name: string, form: URLSearchParams): void {
  const { path, text, panels, panel } = open(root, name, form);
  panels.title = required(form, 'title');
  const rules = form.get('generation_rules')?.trim();
  if (rules) panels.generation_rules = rules; else if (rules !== undefined) delete panels.generation_rules;
  const target = panels.panels[panel - 1];
  for (const key of ['width', 'height', 'row', 'column'] as const) target[key] = number(form, key);
  Object.assign(target.background, { description: required(form, 'description'), foreground: required(form, 'foreground') });
  for (const key of ['mode', 'reference'] as const) {
    const value = form.get(key);
    if (value !== null) Object.assign(target.background, { [key]: value });
  }
  const count = number(form, 'characterCount');
  if (!Number.isInteger(count) || count < 0 || count > 100) throw new PanelError('Invalid character count');
  target.characters = Array.from({ length: count }, (_, i) => {
    const character = { ...target.characters[i] };
    for (const key of ['character', 'action', 'mood', 'dialogue'] as const) character[key] = required(form, `character.${i}.${key}`);
    return character;
  });
  const operation = form.get('characterOp');
  if (operation === 'add') target.characters.push({ character: '', action: '', mood: '', dialogue: '' });
  else if (operation?.startsWith('remove:')) {
    const index = Number(operation.slice(7));
    if (!Number.isInteger(index) || index < 0 || index >= count) throw new PanelError('Invalid character entry');
    target.characters.splice(index, 1);
  }
  commitPanels(root, path, text, panels);
}
/** Validates and atomically writes panels.json, failing if it changed since `text` was read. */
export function commitPanels(root: string, path: string, text: string, panels: Panels): void {
  const content = JSON.stringify(panels, null, 2) + '\n';
  let validated;
  try { validated = loadPanels(content); } catch (error) { throw new PanelError((error as Error).message); }
  // Only references this edit introduces or changes are checked, so an already-missing
  // reference (e.g. a deleted image) doesn't block unrelated saves like character generation.
  const previous = new Set<string>();
  try { for (const p of (JSON.parse(text) as Panels).panels) { const r = p.background.reference?.trim(); if (r) previous.add(r); } } catch { /* unparseable: validate everything */ }
  validate(root, validated, previous);
  // A private temporary file avoids collisions with a separate CLI/Codex writer.
  const temp = `${path}.${randomUUID()}.tmp`;
  try {
    writeFileSync(temp, content, { flag: 'wx' });
    if (readFileSync(path, 'utf8') !== text) throw new PanelError('Save conflict: panels.json changed. Reopen the comic.', 409);
    renameSync(temp, path);
  } finally { rmSync(temp, { force: true }); }
}
export function acceptBackgroundImage(root: string, name: string, form: URLSearchParams): number {
  const { dir, panels, panel } = open(root, name, form);
  if (currentStage(dir) !== BACKGROUND_ADJUST_STAGE) throw new PanelError('Open Background Adjust before accepting a background.', 409);
  const index = panel - 1;
  const digest = confinedFile(dir, backgroundFileName(index)) && originalBackgroundDigest(dir, index);
  if (!digest || digest !== form.get('background')) throw new PanelError('The background changed. Reopen the panel and review the current image.', 409);
  const status: Status = { ...JSON.parse(readFileSync(join(dir, 'status.json'), 'utf8')), ...readStatus(dir) };
  const pending = pendingBackgrounds(dir, status, panels.panels.length);
  const adjustment = status.backgroundAdjustment;
  const preview = previewBackground(dir, status, index, digest);
  if (!status.backgroundAdjust) {
    status.backgroundAdjust = Object.fromEntries(panels.panels.flatMap((_, i) => {
      const accepted = !pending.includes(i + 1) && originalBackgroundDigest(dir, i);
      return accepted ? [[i, accepted]] : [];
    }));
  }
  if (form.has('preview')) {
    if (!adjustment || !preview || preview !== form.get('preview')) throw new PanelError('The preview changed. Reopen the panel and review the current image.', 409);
    adjustment.accepted[index] = adjustment.previews[index].image;
  } else if (adjustment) {
    delete adjustment.accepted[index];
  }
  if (adjustment) delete adjustment.previews[index];
  status.backgroundAdjust[index] = digest;
  status.navigation ??= { stage: BACKGROUND_ADJUST_STAGE, epoch: 0 };
  writeStatus(dir, status);
  return pending.find(other => other > panel) ?? pending.find(other => other !== panel) ?? panel;
}

export function approvePanel(root: string, name: string, form: URLSearchParams): Selection {
  const { dir, panels, panel } = open(root, name, form);
  const stage = number(form, 'stage');
  if (stage !== 3 && stage !== 4 && stage !== 5 && stage !== 6) throw new PanelError('Image approval is available with the image generation stages.');
  if (stage === 4 && (!readStatus(dir).accepted?.['3']?.includes(panel - 1) || !confined(dir, backgroundFileName(panel - 1)))) throw new PanelError('Approve the panel description and generate its background before approving.');
  if (stage === 6 && (!readStatus(dir).accepted?.['5']?.includes(panel - 1) || !validScene(dir, panel - 1) || !confined(dir, speechFileName(panel - 1)))) throw new PanelError('Generate and approve the character scene and generate speech before approving.');
  if (stage === 5 && (!readStatus(dir).accepted?.['4']?.includes(panel - 1) || !validScene(dir, panel - 1))) throw new PanelError('Approve the background and generate a UI character scene before approving.');
  // Approval never writes panels.json, so a stale background.reference (e.g. a deleted reference image) must not block it.
  // Merge the current file rather than the browser snapshot; preserve downstream and unknown state.
  const raw = JSON.parse(readFileSync(join(dir, 'status.json'), 'utf8'));
  const status: Status = { ...raw, ...readStatus(dir) };
  status.accepted = { ...status.accepted, [stage]: [...new Set([...(status.accepted?.[stage] || []), panel - 1])] };
  const complete = panels.panels.every((_, i) => status.accepted![stage].includes(i));
  const finish = (st: number) => {
    if (!panels.panels.every((_, i) => status.accepted![st].includes(i))) return;
    status.completed = [...new Set([...status.completed, st])];
    status.stage = Math.max(status.stage, st + 1);
  };
  finish(stage);
  // A new panel with no speech can use its character image as the approved speech output.
  const thisPanel = panels.panels[panel - 1];
  const speech = join(dir, speechFileName(panel - 1));
  if (stage === 5 && thisPanel.style !== 'sketch' && !speakers(thisPanel).length
    && !existsSync(speech) && !existsSync(join(dir, speechLayerFileName(panel - 1)))) {
    writeFileAtomic(speech, readFileSync(join(dir, characterFileName(panel - 1))));
    status.accepted = { ...status.accepted, 6: [...new Set([...(status.accepted?.['6'] || []), panel - 1])] };
    finish(6);
  }
  // Explicit revisits walk every subsequent panel even if all later approvals already exist.
  const next = nextSelection({ stage, panel }, panels.panels.length);
  status.editorSelection = next;
  if (next.stage !== stage) {
    if (!complete) {
      status.editorSelection = { stage, panel: panels.panels.findIndex((_, i) => !status.accepted![stage].includes(i)) + 1 };
    } else if (stage === 4 && status.navigation?.stage === 2) {
      status.editorSelection = { stage, panel };
    }
  }
  writeStatus(dir, status);
  if (stage === 4 && status.editorSelection.stage === 5 && currentStage(dir) === BACKGROUND_ADJUST_STAGE) {
    return { stage: BACKGROUND_ADJUST_VIEW, panel: pendingBackgrounds(dir, status, panels.panels.length)[0] ?? 1 };
  }
  return status.editorSelection;
}

