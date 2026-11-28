import { randomUUID } from 'node:crypto';
import { readFileSync, renameSync, rmSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { loadPanels } from '../panels';
import { COMIC_WIDTH, COMIC_HEIGHT, panelPixelSize } from '../stages/background';
import { PREVIEW_COMIC_FILE, layoutPanels } from '../stages/stitch';
import { characterFileName } from '../stages/character';
import { CAST_HEIGHT_REFERENCE, characterReference } from '../stages/character_references';
import { speechFileName } from '../stages/speech';
import { assertInputsUnchanged, inputDigests, type StagedTemp } from '../staged';
import { generateReviewedImage } from '../reviewedImage';
import { promptInput, type PreparedPrompt, type PromptInput } from './promptReview';
import { assertValidLayout } from './panelEditor';
import type { Job } from './jobs';
import type { CodexResult, RunHooks } from '../codex';

/** Clean up scratch panels from the former per-panel review workflow. */
export const clearPreviewTemp = (dir: string): void =>
  rmSync(join(dir, '.candidates', 'preview-sketch'), { recursive: true, force: true });

const referencePath = (root: string, file: string) => resolve(root, 'agent_docs/comic_notes/reference_images', file);

function previewCastInputs(root: string, dir: string, cast: Set<string>): PromptInput[] {
  const inputs: PromptInput[] = [];
  const add = (file: string, role: string) => {
    const input = promptInput(root, dir, referencePath(root, file), role);
    if (!input.error) inputs.push(input);
  };
  for (const name of cast) {
    const ref = characterReference(name);
    if (!ref) continue;
    add(ref.sheet, `${name} identity reference`);
    if (ref.expressions) add(ref.expressions, `${name} expression reference`);
  }
  if ([...cast].some(characterReference)) add(CAST_HEIGHT_REFERENCE, 'Relative cast scale reference');
  return inputs;
}

export async function generateSketch(
  root: string, dir: string, job: Job,
  run: (prompt: string, hooks: Pick<RunHooks, 'generates' | 'reviewed'>) => Promise<CodexResult>,
  publishPanel: (staged: StagedTemp) => void,
): Promise<void> {
  const inputs = inputDigests(dir, ['panels.json', 'status.json']);
  const data = loadPanels(readFileSync(join(dir, 'panels.json'), 'utf8'));
  assertValidLayout(data);
  const { panels } = data;
  const index = (job.panel ?? 1) - 1;
  const characterOnly = job.kind === 'sketch' && job.scope === 'stage' && job.stage === 5;
  const cast = new Set(job.preview
    ? panels.flatMap(panel => panel.characters.map(c => c.character.trim().toLowerCase())).filter(Boolean)
    : []);
  const images = previewCastInputs(root, dir, cast);
  const imageNumber = (file?: string) => {
    if (!file) return undefined;
    const path = referencePath(root, file);
    const index = images.findIndex(input => input.path === path);
    return index >= 0 ? index + 1 : undefined;
  };
  const content = (panel: typeof panels[number]) => ({
    background: panel.background.description,
    foreground: panel.background.foreground,
    characters: panel.characters.filter(c => c.character.trim()).map(({ character, action, mood, dialogue }) => {
      const ref = job.preview ? characterReference(character) : undefined;
      return {
        character, action, mood, ...(characterOnly ? {} : { dialogue }),
        ...(ref ? { look: ref.look, identityImage: imageNumber(ref.sheet), expressionImage: imageNumber(ref.expressions) } : {}),
      };
    }),
  });
  const canvas = { width: COMIC_WIDTH, height: COMIC_HEIGHT };
  const layout = job.preview ? layoutPanels(panels, canvas.width, canvas.height) : [];
  const panel = panels[index];
  if (!job.preview && !panel) throw new Error('Panel no longer exists.');
  const prompt = [
    job.preview
      ? 'Draw one rough comic strip sketch containing every panel. Keep each panel inside its specified rectangle on the canvas with white gutters between panels.'
      : 'Draw a rough sketch of the comic panel.',
    'Use simple line shapes with minimal detail and shading. Sizes, positions and angles must be 100% faithful to the description.',
    ...(job.preview && cast.size ? [
      'Draw only the characters listed for each panel. Image numbers refer to the 1-based order of the attached images. Copy each design from its identityImage, using expressionImage for the requested mood and castScaleImage only for relative heights. Use the written look when an image is unavailable. Preserve distinctive silhouettes, faces and accessories even in rough linework. Do not substitute ordinary humans for the cast. Keep each design consistent across panels.',
    ] : []),
    ...(cast.has('roko') ? ["Roko's two main crown horns sweep backward toward the rear of his skull, away from his face, following the direction of his head in every pose. Keep his smaller lateral horns."] : []),
    characterOnly ? 'Omit speech bubbles and dialogue.' : 'Place dialogue in speech bubbles pointing to the speakers. Preserve the exact text.',
    JSON.stringify(job.preview
      ? { canvas, castScaleImage: imageNumber(CAST_HEIGHT_REFERENCE), panels: panels.map((panel, i) => ({ panel: i + 1, rectangle: layout[i], ...content(panel) })) }
      : { canvas: panelPixelSize(panel), ...content(panel) }, null, 2),
  ].join('\n\n');
  const destination = join(dir, `.${randomUUID()}.preview-sketch.png`);
  const request: PreparedPrompt = { revision: randomUUID(), prompt, inputs: images, options: {}, destination, unresolved: [] };
  const assertCurrent = () => assertInputsUnchanged(dir, inputs);

  try {
    await generateReviewedImage(dir, request, run, assertCurrent, 'basic');
    assertCurrent();
    if (job.preview) {
      renameSync(destination, join(dir, PREVIEW_COMIC_FILE));
    } else {
      const name = job.stage === 5 ? characterFileName(index) : speechFileName(index);
      publishPanel({ files: [{ name, temp: destination }], inputs });
    }
  } finally {
    rmSync(destination, { force: true });
  }
}
