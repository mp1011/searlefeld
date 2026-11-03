import { randomUUID } from 'node:crypto';
import { existsSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Codex } from '../codex';
import { loadPanels } from '../panels';
import { characterFileName, characterScenePrompt } from '../stages/character';
import { panelPixelSize } from '../stages/background';
import { decodeStrict } from '../stages/layers';
import { writeFileAtomic, fileDigest } from '../fsutil';
import { readStatus } from '../status';
import { confined } from './app';
import { sceneRecord } from '../uiCharacter';
import { inputDigests, type StagedTemp } from '../staged';
/** Browser operation: generates and publishes immediately. */
export async function generateCharacterScene(root: string, dir: string, i: number, codex: Codex): Promise<void> {
  const staged = await stageCharacterScene(root, dir, i, codex);
  try {
    for (const f of staged.files) renameSync(f.temp, join(dir, f.name));
    writeCharacterRecord(dir, i);
  } finally { for (const f of staged.files) rmSync(f.temp, { force: true }); }
}

/** Provenance record for a published scene; written after the scene itself. */
export function writeCharacterRecord(dir: string, i: number): void {
  writeFileAtomic(join(dir, sceneRecord(i)), JSON.stringify({ mode: 'ui-full-scene', digest: fileDigest(join(dir, characterFileName(i))) }));
}

/** Produce step: validated character scene held at a temp path, not published. */
export async function stageCharacterScene(root: string, dir: string, i: number, codex: Codex): Promise<StagedTemp> {
  const text = readFileSync(join(dir, 'panels.json'), 'utf8');
  const panel = loadPanels(text).panels[i];
  if (!panel || panel.style === 'sketch') throw new Error('UI character generation requires a non-sketch panel.');
  if (!readStatus(dir).accepted?.['4']?.includes(i)) throw new Error('Approve the background before generating characters.');
  const background = confined(dir, `${String(i).padStart(2, '0')}_background.png`);
  if (!background) throw new Error('Generate a background first.');
  const digest = fileDigest(background);
  const destination = join(dir, `${randomUUID()}.character.png`);
  try {
    let bytes: Buffer;
    if (panel.characters.some(c => c.character.trim())) {
      const references = join(root, 'agent_docs/comic_notes/reference_images');
      const prompt = characterScenePrompt(panel, background, destination, sheet => {
        const path = confined(references, sheet);
        if (!path) throw new Error(`Missing character reference: ${sheet}`);
        return path;
      }, existsSync(join(dir, characterFileName(i))) ? join(dir, characterFileName(i)) : undefined);
      const result = await codex.runNonInteractive(dir, prompt, { generates: destination });
      if (result.exitCode !== 0) throw new Error(`Character generation failed (exit ${result.exitCode}): ${result.output}`);
      bytes = readFileSync(destination);
    } else { bytes = readFileSync(background); writeFileSync(destination, bytes); }
    const image = await decodeStrict(bytes), bg = await decodeStrict(readFileSync(background));
    const size = panelPixelSize(panel);
    if (image.width !== bg.width || image.height !== bg.height || image.width !== size.width || image.height !== size.height) throw new Error('Character scene dimensions must match the panel and background.');
    if (readFileSync(join(dir, 'panels.json'), 'utf8') !== text || fileDigest(background) !== digest) throw new Error('Character inputs changed during generation. Retry.');
    return { files: [{ name: characterFileName(i), temp: destination }], inputs: inputDigests(dir, ['panels.json', `${String(i).padStart(2, '0')}_background.png`]) };
  } catch (error) { rmSync(destination, { force: true }); throw error; }
}
