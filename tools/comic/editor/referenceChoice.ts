import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { writeFileAtomic } from '../fsutil';
import { confined } from './app';
import { open, commitPanels, PanelError } from './panelEditor';
import { listReferences } from './referenceCompare';

const FILE = 'stage-references.json';
export const REFERENCE_ROOT = 'agent_docs/comic_notes/reference_images';
const key = (stage: number, panel: number) => `${stage}-${panel}`;

/** The reference chosen for a panel at stage 5 (character) or 6 (speech); undefined when none. Survives restarts (stored in the comic folder). */
export function stageReference(dir: string, stage: number, panel: number): string | undefined {
  try {
    const path = join(dir, FILE);
    if (!existsSync(path)) return undefined;
    const value = JSON.parse(readFileSync(path, 'utf8'))[key(stage, panel)];
    return typeof value === 'string' && value ? value : undefined;
  } catch { return undefined; }
}

/** Prompt text naming the chosen reference for a character/speech job; empty for background (which keeps panel.background.reference). */
export function referenceNote(root: string, dir: string, kind: string, panel?: number): string {
  const stage = kind === 'character' ? 5 : kind === 'speech' ? 6 : 0;
  const id = stage && panel ? stageReference(dir, stage, panel) : undefined;
  const path = id && confined(join(root, REFERENCE_ROOT), id);
  return path ? `\n\nUSER-CHOSEN REFERENCE IMAGE (view it and use it as an extra visual reference for this image): ${path}` : '';
}

/** Choose (or clear, with an empty `reference`) the reference image for a panel at stages 4-6. Only library images are accepted. */
export function chooseReference(root: string, name: string, form: URLSearchParams): { panel: number; stage: number } {
  const { dir, path, text, panels, panel } = open(root, name, form);
  const stage = Number(form.get('stage'));
  if (![4, 5, 6].includes(stage)) throw new PanelError('Choose Reference Image is available at the image generation stages.', 400);
  const id = (form.get('reference') ?? '').trim().replaceAll('\\', '/');
  if (id && (!listReferences(root).includes(id) || !confined(join(root, REFERENCE_ROOT), id))) throw new PanelError('Reference must be an image in the reference library.', 400);
  if (stage === 4) {
    panels.panels[panel - 1].background.reference = id;
    commitPanels(root, path, text, panels);
  } else {
    let data: Record<string, string> = {};
    try { data = JSON.parse(readFileSync(join(dir, FILE), 'utf8')); } catch { /* none yet */ }
    if (id) data[key(stage, panel)] = id; else delete data[key(stage, panel)];
    writeFileAtomic(join(dir, FILE), JSON.stringify(data, null, 2) + '\n');
  }
  return { panel, stage };
}
