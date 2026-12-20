import { effectiveBackgroundName } from '../adjustedBackground';
import { randomUUID } from 'node:crypto';
import { existsSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import sharp from 'sharp';
import type { Codex } from '../codex';
import { loadPanels } from '../panels';
import { characterFileName, characterScenePrompt } from '../stages/character';
import { panelPixelSize } from '../stages/background';
import { decodeStrict } from '../stages/layers';
import { writeFileAtomic, fileDigest } from '../fsutil';
import { readStatus } from '../status';
import { confined, confinedFile } from './app';
import { placementFileName } from '../navigation';
import { sceneRecord } from '../uiCharacter';
import { assertInputsUnchanged, inputDigests, type StagedTemp } from '../staged';
import { contextDigests } from './promptReview';
import type { OnepassPlan } from './characterOnepass';
import { availablePanelImages, panelRequestFields, renderImagePrompt } from './panelRequest';
import { characterReference } from '../stages/character_references';
import { COMIC_SRC_DIR } from '../scaffold';
import { join as joinPath } from 'node:path';
import { preparePanelDetail } from '../detailStrip';
import { secondaryReferences } from './secondaryReferences';
import { anonymousDetailPrompt, anonymousDetailReferences, committedAnonymousPlacements, isAnonymousDetailReference } from './anonymousPanelDetail';
import { placementRecordName } from './panelPlacement';
import { PanelError } from './panelEditor';
/** Browser operation: generates and publishes immediately. */
export async function generateCharacterScene(root: string, dir: string, i: number, codex: Codex): Promise<void> {
  const staged = await stageCharacterScene(root, dir, i, codex);
  try {
    const publishDetail = await preparePanelDetail(dir, i, readFileSync(staged.files[0].temp));
    assertInputsUnchanged(dir, staged.inputs);
    publishDetail();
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
  const backgroundName = effectiveBackgroundName(dir, i);
  const background = confined(dir, backgroundName);
  if (!background) throw new Error('Generate a background first.');
  const digest = fileDigest(background);
  const placementName = placementFileName(i);
  const inputs = inputDigests(dir, ['panels.json', backgroundName], [placementName]);
  const destination = join(dir, `${randomUUID()}.character.png`);
  try {
    if (panel.characters.some(c => c.character.trim())) {
      const references = join(root, 'agent_docs/comic_notes/reference_images');
      const prompt = characterScenePrompt(panel, background, destination, sheet => {
        const path = confined(references, sheet);
        if (!path) throw new Error(`Missing character reference: ${sheet}`);
        return path;
      }, existsSync(join(dir, characterFileName(i))) ? join(dir, characterFileName(i)) : undefined);
      const result = await codex.runNonInteractive(dir, prompt, { generates: destination });
      if (result.exitCode !== 0) throw new Error(`Character generation failed (exit ${result.exitCode}): ${result.output}`);
    } else { writeFileSync(destination, readFileSync(confinedFile(dir, placementName) ?? background)); }
    await fitSceneToPanel(destination, background, panel);
    if (readFileSync(join(dir, 'panels.json'), 'utf8') !== text || fileDigest(background) !== digest) throw new Error('Character inputs changed during generation. Retry.');
    return { files: [{ name: characterFileName(i), temp: destination }], inputs };
  } catch (error) { rmSync(destination, { force: true }); throw error; }
}

async function fitSceneToPanel(destination: string, background: string, panel: Parameters<typeof panelPixelSize>[0]): Promise<void> {
  const bytes = readFileSync(destination);
  const image = await decodeStrict(bytes), bg = await decodeStrict(readFileSync(background));
  const { width, height } = panelPixelSize(panel);
  if (bg.width !== width || bg.height !== height) throw new Error('Character scene background dimensions must match the panel.');
  if (image.width === width && image.height === height) return;
  const resized = await sharp(bytes).resize(width, height, { fit: 'fill' }).png().toBuffer();
  writeFileAtomic(destination, resized);
}

/** Prepares a reviewable full-scene request from the committed placement or the legacy background. */
export function prepareCharacterScene(
  root: string, comic: string, panelNumber: number, instructions = '', usePrevious = true,
  candidate?: { source: string; copy: string },
): OnepassPlan {
  const dir = confined(joinPath(root, COMIC_SRC_DIR), comic);
  if (!dir) throw new Error('Comic not found.');
  const i = panelNumber - 1, text = readFileSync(join(dir, 'panels.json'), 'utf8');
  const panel = loadPanels(text).panels[i];
  if (!panel || panel.style === 'sketch') throw new Error('UI character generation requires a non-sketch panel.');
  if (!readStatus(dir).accepted?.['4']?.includes(i)) throw new Error('Approve the background before generating characters.');
  const backgroundName = effectiveBackgroundName(dir, i);
  const background = confined(dir, backgroundName);
  if (!background) throw new Error('Generate a background first.');
  const scene = join(dir, characterFileName(i)), previous = candidate?.copy ?? (existsSync(scene) ? scene : undefined);
  const destination = join(dir, `${randomUUID()}.character.png`);
  const references = join(root, 'agent_docs/comic_notes/reference_images');
  // Instructions on an existing scene revise it, so it is attached as the previous image; otherwise it is only available as context.
  const revising = !!(usePrevious && previous && instructions.trim());
  const placementName = placementFileName(i);
  const watched = ['panels.json', 'status.json', backgroundName, placementName, placementRecordName(i), characterFileName(i)];
  if (candidate) watched.push(relative(dir, candidate.source));
  const context = contextDigests(dir, watched);
  const placement = confinedFile(dir, placementName);
  const anonymous = committedAnonymousPlacements(dir, i);
  if (anonymous.length && !placement) throw new PanelError('The committed placement image is missing. Open Place Characters and recommit the panel.', 409);
  const stance = anonymousDetailReferences(root, dir, anonymous, panelNumber);
  const inputs: OnepassPlan['inputs'] = [placement
    ? { path: placement, role: 'Background with Characters: committed placement and intended composition' }
    : { path: background, role: 'scene: retain this background, its objects and shadows' }];
  if (placement) inputs.push({ path: background, role: 'Background without Characters: clean background' });
  if (revising && previous) inputs.push({ path: previous, role: 'previous image' });
  for (const c of panel.characters.filter(c => c.character.trim())) {
    const sheet = characterReference(c.character)?.sheet;
    if (!sheet) {
      for (const input of secondaryReferences(root, c.character)) if (!inputs.some(x => x.path === input.path)) inputs.push(input);
      continue;
    }
    const path = join(references, sheet);
    if (!inputs.some(x => x.path === path)) inputs.push({ path, role: `identity reference: ${c.character}` });
  }
  const request = panelRequestFields(dir, panelNumber, revising ? 'tweak' : 'render', 'scene', instructions);
  if (placement) request.committedPlacement = true;
  if (anonymous.length) request.anonymousPlacements = anonymousDetailPrompt(anonymous);
  for (const input of stance.images) if (!inputs.some(x => x.path === input.path)) inputs.push(input);
  return { prompt: renderImagePrompt(request), destination, temporaryInputs: candidate ? [candidate.copy] : [], inputs, request, available: availablePanelImages(dir, inputs), context: { ...context, ...stance.context } };
}

export function scenePlacementInputs(i: number, context: OnepassPlan['context']): StagedTemp['inputs'] {
  return Object.entries(context)
    .filter(([name]) => name === placementFileName(i) || name === placementRecordName(i) || isAnonymousDetailReference(name))
    .map(([name, digest]) => ({ name, digest }));
}

/** Validates a reviewed scene render and returns it as a held, unpublished candidate. */
export async function finishCharacterScene(dir: string, i: number, destination: string, context: OnepassPlan['context']): Promise<StagedTemp> {
  const panel = loadPanels(readFileSync(join(dir, 'panels.json'), 'utf8')).panels[i];
  if (!panel) throw new Error('Panel no longer exists');
  const backgroundName = effectiveBackgroundName(dir, i);
  if (!existsSync(destination)) throw new Error('The reviewed generation did not write the scene.');
  await fitSceneToPanel(destination, join(dir, backgroundName), panel);
  return {
    files: [{ name: characterFileName(i), temp: destination }],
    inputs: [...inputDigests(dir, ['panels.json', backgroundName]), ...scenePlacementInputs(i, context)],
  };
}
