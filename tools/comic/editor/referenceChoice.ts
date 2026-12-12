import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { writeFileAtomic } from '../fsutil';
import { confined, confinedFile } from './app';
import { open, commitPanels, PanelError } from './panelEditor';
import { listReferences } from './referenceCompare';

const FILE = 'stage-references.json';
export const REFERENCE_ROOT = 'agent_docs/comic_notes/reference_images';
const key = (stage: number, panel: number) => `${stage}-${panel}`;
const IMAGE = /\.(?:png|jpe?g|webp|gif)$/i;
const PATH_PREFIX = String.raw`(?:agent_docs[/\\]+comic_notes[/\\]+reference_images|comic_src)[/\\]+`;
const REFERENCE_PATH = new RegExp(String.raw`(["'\x60])((?:\.[/\\])?${PATH_PREFIX}[^"'\x60<>|\r\n]+?)\1|(?<![\w./\\:])((?:\.[/\\])?${PATH_PREFIX}[\w./\\-]+)`, 'gi');

/** Append named images from this comic and images or folders from the reference library. */
export function addTextReferences(root: string, dir: string, inputs: { path: string; role: string }[], text: string, source: 'comic rules' | 'user instruction' | 'panel description'): void {
  const library = resolve(root, REFERENCE_ROOT);
  for (const [, , quoted, bare] of text.matchAll(REFERENCE_PATH)) {
    const name = (quoted ?? bare.replace(/(?<=[\w-])\.$/, '')).trim().replace(/[\\/]+/g, '/').replace(/^\.\//, '');
    const segments = name.split('/');
    if (segments.includes('..') || segments.includes('.')) continue;
    const add = (file: string, label = '') => {
      if (inputs.some(input => relative(input.path, file) === '')) return;
      inputs.push({ path: file, role: `visual reference from ${source}${label}` });
    };
    if (segments[0].toLowerCase() === 'comic_src') {
      const file = IMAGE.test(name) && confinedFile(dir, resolve(root, name));
      if (file) add(file, ` (${name})`);
      continue;
    }
    const librarySegments = segments.slice(3).filter(Boolean);
    if (!librarySegments.length) continue;
    const path = join(library, ...librarySegments);
    if (IMAGE.test(path)) {
      add(path, source === 'user instruction' ? '' : ` (${librarySegments.join('/')})`);
      continue;
    }
    const folder = confined(library, path);
    if (!folder || !statSync(folder).isDirectory()) continue;
    for (const entry of readdirSync(folder, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
      if (entry.isFile() && IMAGE.test(entry.name)) add(join(path, entry.name), ` (${librarySegments.at(-1)}/${entry.name})`);
    }
  }
}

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
