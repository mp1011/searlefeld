import { createHash, randomUUID } from 'node:crypto';
import { mkdirSync, renameSync, rmSync } from 'node:fs';
import { basename, join } from 'node:path';
import sharp from 'sharp';
import { REFERENCE_DIR, heightCm, loadCharacterSizes, measurementSilhouette, silhouetteRef, type Pose } from '../characterSizes';
import type { Codex } from '../codex';
import { silhouetteBox, type FloorScale, type Pt } from '../floorScale';
import { fileDigest } from '../fsutil';
import { generateReviewedImage, MAX_REFERENCE_IMAGES } from '../reviewedImage';
import { CAST_HEIGHT_REFERENCE, characterReference } from '../stages/character_references';
import { confined, confinedFile } from './app';
import { PanelError } from './panelEditor';
import { listReferences } from './referenceCompare';

export interface PosePlacement {
  character: string;
  stance: Pose;
  layerOrder: number;
  anchor: Pt;
  description: string;
}

const CUTOUT_DIR = 'location_poses';

export function poseCutoutRef(source: string, id: string, character: string): string {
  const key = createHash('sha256').update(JSON.stringify([source, id, character])).digest('hex');
  return `${CUTOUT_DIR}/${key}.png`;
}

export async function generatePoseCutout(
  root: string, codex: Codex, background: { file: string; scale: FloorScale },
  canvas: { width: number; height: number }, pose: PosePlacement,
  cutout: string, layer: string, useExisting: boolean,
): Promise<void> {
  const library = join(root, REFERENCE_DIR);
  const character = loadCharacterSizes(root).find(size => size.slug === pose.character);
  if (!character) throw new PanelError('Choose an available character.', 400);
  const required = (ref: string) => {
    const file = confinedFile(library, ref);
    if (!file) throw new PanelError(`Missing pose generation reference: ${ref}`, 409);
    return file;
  };
  const reference = characterReference(character.name);
  const silhouette = required(silhouetteRef(measurementSilhouette(character), pose.stance));
  const turnaround = confinedFile(library, character.turnaround);
  const context = [];
  if (reference && !character.secondary) context.push({ path: required(CAST_HEIGHT_REFERENCE), role: 'cast height reference for relative scale only' });
  const existing = useExisting && confinedFile(library, cutout);
  if (existing) context.push({ path: existing, role: 'existing pose image for visual continuity; apply the new description' });

  const identity = [];
  if (turnaround) {
    identity.push({ path: turnaround, role: `${character.name} identity and proportions` });
    if (reference?.expressions) identity.push({ path: required(reference.expressions), role: `${character.name} facial expressions` });
  } else {
    const folders = [character.slug, character.slug.replaceAll('-', '_')];
    const prefixes = folders.flatMap(folder => [`character/secondary/${folder}/`, `character/${folder}/`]);
    for (const id of listReferences(root)) {
      if (!prefixes.some(prefix => id.startsWith(prefix)) || /-measure-(standing|sitting)\.png$/i.test(id)) continue;
      const path = confinedFile(library, id);
      if (path) identity.push({ path, role: `${character.name} character reference (${basename(id)})` });
      if (identity.length === MAX_REFERENCE_IMAGES - 1 - context.length) break;
    }
    if (!identity.length) throw new PanelError(`No pose reference images found for ${character.name}. Expected ${character.turnaround} or images in the character's reference folder.`, 409);
  }
  const inputs = [
    { path: background.file, role: 'scene reference for camera, perspective, light and style' },
    ...identity,
    ...context,
  ];

  const digests = new Map([...inputs.map(image => image.path), silhouette].map(path => [path, fileDigest(path)]));
  const assertCurrent = () => {
    for (const [path, digest] of digests) {
      if (fileDigest(path) !== digest) throw new Error('A pose reference changed during generation. Generate again with the current references.');
    }
  };
  const { autoOrient: silhouetteSize } = await sharp(silhouette).metadata();
  const box = silhouetteBox(background.scale, pose.anchor, heightCm(character, pose.stance), silhouetteSize.width / silhouetteSize.height);
  const prompt = [
    `Draw only ${character.name} in a transparent PNG cutout. Match the scene reference's viewing angle at the placement, lighting, perspective and inked 2D comic style.`,
    ...inputs.map(({ role }, i) => `Image ${i + 1} is the ${role}.`),
    `Placement in the ${canvas.width} × ${canvas.height} scene: ${pose.stance} reference stance, anchor (${pose.anchor.x}, ${pose.anchor.y}) in pixels, layer order ${pose.layerOrder} (${layer}). The measured figure is ${Math.round(box.height)} pixels tall in the scene. Use this context for the pose, camera and occlusion.`,
    'Frame the complete character tightly in its own image, including any parts that will sit behind scene layers. Leave clear alpha around the figure and through gaps. Omit scenery, foreground layers, other characters, dialogue and text.',
    ...(pose.character === 'roko' ? ['Roko’s two main crown horns sweep backward toward the rear of his skull, away from his face, following every tilt or turn of his head. Keep the smaller lateral horns.'] : []),
    `Pose description: ${pose.description}`,
  ].join('\n\n');
  const work = join(root, 'tmp', 'pose-editor');
  const revision = randomUUID();
  const destination = join(work, `${revision}.png`);
  try {
    await generateReviewedImage(work, {
      revision, prompt, inputs, options: { transparent_background: true }, destination, unresolved: [],
    }, (text, hooks) => codex.runNonInteractive(work, text, hooks), assertCurrent, 'direct');
    const image = sharp(destination);
    const { hasAlpha } = await image.metadata();
    const { isOpaque, channels } = await image.stats();
    if (!hasAlpha || isOpaque || channels.at(-1)?.max === 0) {
      throw new Error('The generated PNG must contain visible artwork and transparent pixels.');
    }
    assertCurrent();
    mkdirSync(join(library, CUTOUT_DIR), { recursive: true });
    if (!confined(library, CUTOUT_DIR)) throw new Error('The pose cutout folder is outside the reference library.');
    renameSync(destination, join(library, cutout));
  } finally {
    rmSync(destination, { force: true });
  }
}
