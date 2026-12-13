import { basename, join, relative } from 'node:path';
import { confinedFile } from './app';
import { ANONYMOUS_REFERENCE_FOLDER, ANONYMOUS_STANCES, anonymousSlot } from './anonymousLibrary';
import type { RequestImage } from './imageRequest';
import { PanelError } from './panelEditor';
import { readCommittedPlacement, type AnonymousPlacement } from './panelPlacement';
import { REFERENCE_ROOT } from './referenceChoice';

const stanceLabel = (stance: AnonymousPlacement['stance']) => stance === 'stand' ? 'standing' : 'sitting';
const recoverPlacement = 'Open Place Characters, update or remove the affected placement, then recommit the panel.';

export function committedAnonymousPlacements(dir: string, index: number): AnonymousPlacement[] {
  const placements = readCommittedPlacement(dir, index)?.anonymous;
  if (placements === undefined) return [];
  if (!Array.isArray(placements) || placements.some(p =>
    !p || typeof p.id !== 'string' || !/^[\w-]{1,80}$/.test(p.id)
    || typeof p.identifier !== 'string' || !ANONYMOUS_STANCES.includes(p.stance)
    || !Number.isFinite(p.anchor?.x) || !Number.isFinite(p.anchor?.y)
    || !Number.isFinite(p.heightPx) || !Number.isInteger(p.layerOrder) || typeof p.instructions !== 'string')) {
    throw new PanelError(`Panel ${index + 1} has an unreadable anonymous placement. ${recoverPlacement}`, 409);
  }
  return placements;
}

export function anonymousDetailPrompt(placements: AnonymousPlacement[]): string {
  if (!placements.length) return '';
  return [
    'Anonymous placements',
    'Replace every anonymous placeholder cutout with a newly drawn character integrated into the finished scene. Do not copy, paste, or leave any placeholder artwork visible.',
    'Background with Characters fixes the position and on-screen size of each anonymous character. Draw each replacement directly over its own placeholder at the same bottom-center anchor, full-figure height and depth, preserving the scale relative to nearby objects and the panel edges. Keep that placement even when you redraw the pose or when an object hides part of the figure. Coordinates are in pixels from the top-left corner of this panel.',
    'Keep each saved stance and adapt the action to fit the fixed placement. Use the selected stance reference for identity. Match the panel’s perspective, lighting, colours and linework, with natural contact shadows or interaction with nearby objects where appropriate. Use Background without Characters for the clean scene behind the placeholders.',
    ...placements.map(({ id, identifier, stance, anchor, heightPx, layerOrder, instructions }) => {
      const depth = layerOrder === 0 ? 'in front of the scene layers' : 'behind higher-numbered scene layers';
      return `- ${identifier} (${stanceLabel(stance)}, instance ${id}), exact bottom-center anchor (x=${anchor.x}, y=${anchor.y}), full-figure height ${heightPx} px, layer ${layerOrder} (${depth}). Saved instructions: ${instructions.trim() ? JSON.stringify(instructions.trim()) : 'none'}.`;
    }),
  ].join('\n');
}

export function anonymousDetailReferences(root: string, dir: string, placements: AnonymousPlacement[], panel: number) {
  const library = join(root, REFERENCE_ROOT);
  const slots = new Map<string, ReturnType<typeof anonymousSlot>>();
  const images = new Map<string, RequestImage>();
  const context: Record<string, string> = {};
  for (const { identifier, stance } of placements) {
    const label = `${identifier} (${stanceLabel(stance)})`;
    const unavailable = new PanelError(`Cutout for ${label} in panel ${panel} is unavailable. ${recoverPlacement}`, 409);
    let slot = slots.get(identifier);
    if (!slot) {
      try { slot = anonymousSlot(root, identifier); }
      catch (error) {
        if (error instanceof PanelError || (error as NodeJS.ErrnoException).code === 'ENOENT') throw unavailable;
        throw error;
      }
      slots.set(identifier, slot);
    }
    const image = slot.files[stance];
    const path = image && confinedFile(library, image.ref);
    if (!image || !path) throw unavailable;
    images.set(path, { path, role: `identity reference for ${label}` });
    context[relative(dir, path)] = image.version;
  }
  return { images: [...images.values()], context };
}

export const isAnonymousDetailReference = (path: string) => path.replaceAll('\\', '/').includes(`/${ANONYMOUS_REFERENCE_FOLDER}/`);

export function assertAnonymousDetailCurrent(current: Record<string, string | null>, expected: Record<string, string | null>): void {
  const changed = Object.keys(current).filter(path => isAnonymousDetailReference(path) && current[path] !== expected[path]);
  const missing = changed.find(path => current[path] === null);
  if (missing) throw new PanelError(`Anonymous cutout ${basename(missing)} is unavailable. ${recoverPlacement}`, 409);
  if (changed.length) throw new PanelError('Anonymous stance artwork changed. Prepare a new image request.', 409);
}
