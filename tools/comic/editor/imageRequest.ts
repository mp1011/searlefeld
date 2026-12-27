import { castKey } from '../stages/character_references';
import { isEditOperation, renderEditPrompt } from './editPrompts';

/**
 * The shared, typed image request and its renderer (see agent_docs/plans/image_generator/prompt_review/better_image_prompts/template.md).
 * Code fills every section; the preparation agent may only restate the user instruction, add `unresolved`
 * questions and move an image from `available` to `attach`. Image paths never appear in the rendered text.
 */

/**
 * `render`: first render; `tweak`: revision of an existing image, which is attached as the "previous image";
 * `extract`: cut one character out of a rendered panel with a transparent Output.
 * `region`, `seams`, `sketch`, `preview`, `silhouette` and `mask` render their own section (see editPrompts.ts).
 */
export type ImageOperation = 'render' | 'tweak' | 'extract' | 'region' | 'seams' | 'sketch' | 'preview' | 'silhouette' | 'mask';

export interface RequestCharacter { name: string; action: string; mood: string; look?: string; dialogue?: string }
export interface RequestBox { name: string; posture: string; x: number; y: number; width: number; height: number }

/** Template fields; everything except `userInstruction` is derived from comic data. */
export interface ImageRequestFields {
  operation: ImageOperation;
  panelNumber: number;
  comicTitle: string;
  panelDescription: string;
  /** Percent of the page. */
  panelWidth: number;
  panelHeight: number;
  imageWidth: number;
  imageHeight: number;
  /** Location of the isolated panel within the full-comic reference. */
  panelBounds?: { left: number; top: number; width: number; height: number };
  committedPlacement?: boolean;
  anonymousPlacements?: string;
  characters: RequestCharacter[];
  restrictCast?: boolean;
  otherCharacters: RequestBox[];
  /** Set for a single-character render/tweak, even if the panel has no other listed characters. */
  excludedCharacters?: string[];
  placement?: RequestBox & { feetX: number; feetY: number };
  frontLayers: { label: string; order: number }[];
  /** The comic's generation rules and any style rule, as free text. */
  comicRules: string;
  userInstruction: string;
  /** What a `tweak` revises, e.g. a character's name or "scene"; the character name for `extract`. */
  subject?: string;
  /** The selected rectangle of the source image, in its pixels, for regional edits. */
  region?: { x: number; y: number; width: number; height: number };
  /** sketch/preview: what the sketch covers. */
  scope?: 'background' | 'character' | 'all';
  /** sketch/preview: the background's reference image name, if any. */
  backgroundReference?: string;
  /** silhouette only. */
  pose?: 'standing' | 'sitting';
}

/** One image of the structured input list. */
export interface RequestImage { path: string; role: string }

/** The only things preparation may add; anything else in its output is rejected. */
export interface PreparationAdditions { userInstruction: string; attach: string[]; unresolved: string[]; missingReferences?: string[] }

const rounded = (n: number) => Math.round(n);

const list = (names: string[]) => names.length < 2 ? names.join('') : `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`;
const characterTarget = (f: ImageRequestFields) => (f.operation === 'render' || f.operation === 'tweak') && f.excludedCharacters !== undefined && f.characters.length === 1 ? f.characters[0].name : undefined;
const basisImage = (f: ImageRequestFields) => f.committedPlacement && f.subject === 'scene' ? 'Background with Characters' : f.panelBounds || f.committedPlacement ? 'Panel Basis Image' : 'Scene image';
const characterChange = (f: ImageRequestFields) => f.operation === 'tweak' ? 'revise' : f.committedPlacement ? 'refine or complete' : 'add';
export const detailComposition = 'Treat Background with Characters as the authoritative composition, not a loose suggestion. Keep the couch and all other background objects at exactly the same position, size, shape, and perspective as in that image; do not move, resize, crop, or reframe them. Keep each character at the same position and size as in that image, including their scale relative to the couch, other characters, and panel edges. Do not enlarge, shrink, or relocate them. Use the panel description to determine each pose while retaining those positions and scale. Use Background without Characters to restore areas revealed by pose changes; preserve it except for contact shadows and couch depressions from seated characters.';
export const placementComposition = 'Match the visible pose, position, and scale of the characters as the intended composition. Use the written action to fill in details consistent with that composition.';

/** Outranks every other section: the panel text, the user instruction and attached panel images all describe the whole panel. */
function scopeSection(f: ImageRequestFields): string[] {
  const target = characterTarget(f);
  const bounds = f.panelBounds;
  const limits = bounds ? `Edit the Panel Basis Image in isolation. Return only the edited panel, filling the entire output image. The panel occupies x=${bounds.left}, y=${bounds.top}, width=${bounds.width}, height=${bounds.height} in the Full Comic reference. Output and Composition coordinates start at the top-left of the panel crop. Omit gutters and other panels.` : '';
  const basis = basisImage(f);
  const others = list((f.excludedCharacters ?? []).filter(name => name.trim()));
  const absent = others ? ` Do not add ${others} if absent from the ${basis}.` : '';
  const presence = f.committedPlacement ? 'Use the Panel Basis Image to determine which other characters are present.' : `Use the ${basis} to determine who is already present. Panel descriptions, placement guides and reference images do not establish presence.`;
  const cast = target ? `${target} is the only character to ${characterChange(f)}. Keep every other character visible in the ${basis} in the complete output scene, preserving their appearance, pose, position and props. Do not introduce any other characters.${absent} ${presence} This scope overrides the User Instruction and all sections below.` : '';
  const anonymous = f.anonymousPlacements ? 'Follow the **Anonymous placements** section for each anonymous character’s position and on-screen size. Keep both fixed when applying action, pose or revision instructions.' : '';
  const visibleCast = f.restrictCast ? 'Draw only the listed characters and any explicitly placed anonymous figures. Use the clean background to restore areas occupied by other figures in the reference images.' : '';
  return limits || cast || anonymous || visibleCast ? [`# Scope\n${[limits, cast, anonymous, visibleCast].filter(Boolean).join('\n\n')}`] : [];
}

/** Numbered priority layers; every section the prompt renders belongs to exactly one of them (Output is technical and always applies). */
function precedenceSection(f: ImageRequestFields): string {
  const tweak = f.operation === 'tweak';
  const hasComposition = !!f.placement || f.frontLayers.length > 0 || f.operation === 'render' || tweak || (!!f.subject && f.subject !== 'scene');
  const layers = [
    ...(f.panelBounds || characterTarget(f) || f.anonymousPlacements ? ['**Scope** — required placements and limits on what may change.'] : []),
    tweak ? '**User Instruction** and **Revision** — the requested change to the previous image. The previous image is only the starting point: its details are kept only where they do not conflict with this layer or the layers above it, and the requested change may adjust connected body parts as needed for a natural result.' : "**User Instruction** — the user's request for this image.",
    ...(hasComposition ? ['**Composition** — the current scene (its camera angle, perspective and environment), placement and scale. The scene decides perspective unless the User Instruction explicitly asks otherwise; earlier panels or the previous image never override it.'] : []),
    '**Panel** and **Characters** — what this panel of the comic calls for.',
    "**General Instructions** — the comic's standing rules.",
  ];
  return `When instructions conflict, follow this order, highest first:\n${layers.map((l, i) => `${i + 1}. ${l}`).join('\n')}\nThe **Output** requirements are technical and always apply; they never decide what is drawn.`;
}

/** What each attached image is for, and what it must not be used for. */
function attachmentRoles(f: ImageRequestFields): string {
  const cast = characterTarget(f);
  const sceneRole = cast ? 'supplies the existing cast, scene, camera angle, perspective and environment.' : 'supplies the current camera angle, perspective and environment.';
  return ['# Attached Images',
    f.committedPlacement && !cast && !f.panelBounds ? '- Background with Characters: use character position and size. Background without Characters: use this clean background to restore any areas revealed by redrawing a character.' : f.committedPlacement ? '- Panel Basis Image: the committed placement supplies the intended composition, including the scene and visible characters.' : f.panelBounds ? `- Panel Basis Image: ${sceneRole}` : `- Scene: ${sceneRole}`,
    ...(f.panelBounds ? ['- Full Comic: supplies continuity across panels.'] : []),
    ...(f.operation === 'tweak' && (f.committedPlacement || !f.panelBounds)
      ? [f.committedPlacement ? '- Previous image: supplies the appearance to revise.' : '- Previous image: supplies the starting character; it does not fix the pose or camera angle.'] : []),
    ...(f.placement ? [`- ${f.panelBounds ? 'Character Measurement: single-panel placement guide. It supplies' : 'Placement guide: supplies'} position and scale only, not appearance.`] : []),
    "- Identity references: supply the character's design (face, proportions, colours), not pose.",
    '- Earlier panels, when attached: supply continuity (props, design, setting), not camera angle or body orientation, unless the User Instruction explicitly asks to match a pose.',
    ...(cast ? [`- The ${basisImage(f)} determines which characters are present. Use other panel images for continuity within Scope and keep absent characters out of the output.`] : []),
  ].join('\n');
}

/** Standing rules that always apply, before the comic's own rules. */
function generalRules(f: ImageRequestFields): string[] {
  const names = f.characters.map(c => castKey(c.name));
  return [
    ...(f.comicRules.trim() ? [f.comicRules.trim()] : []),
    '- No speech bubbles, captions or other text.',
    '- Keep every detail of the attached scene that remains inside the frame — small fixtures, outlets, trim, wall decorations, furniture, clutter and lighting — unchanged in appearance, size and placement. Do not move off-camera objects into view.',
    ...(names.includes('roko') ? ['- Roko\'s two main crown horns sweep backward toward the rear of his skull, away from his forehead, eyes and nose; the tips never curl forward over his face. Keep the smaller lateral horns. "Backward" follows his head through every turn, tilt and slouch, not a fixed page direction.'] : []),
    ...(names.includes('chinese-room') ? ['- Chinese Room is only the wall monitor, with his face drawn as printer dots on it. Do not draw a free-standing body; the human behind the wall stays unseen.'] : []),
    ...(f.subject !== 'scene' && !characterTarget(f) ? ['- No characters other than those listed under **Characters** (and any already in the scene image).'] : []),
  ];
}

const box = (b: RequestBox) => `x=${rounded(b.x)}, y=${rounded(b.y)}, ${rounded(b.width)}x${rounded(b.height)} px`;

/** Extraction prompts carry no scene-drawing sections: only the extraction, the general rules, the instruction and a transparent output. */
function renderExtractionPrompt(f: ImageRequestFields): string {
  const subject = f.subject?.trim() || 'the subject';
  const rules = ['- No speech bubbles, captions or other text.', ...(f.comicRules.trim() ? [f.comicRules.trim()] : [])];
  return [
    `Create one image from panel ${f.panelNumber} of the comic "${f.comicTitle}". The attached image and the sections below are everything you need. Use your image-generation tool to draw the image; do not paste, composite or retouch pixels with code or an image editor.`,
    'When instructions conflict, the **User Instruction** outranks the **General Instructions**.',
    `# Extraction\nDraw only ${subject} from the attached source image, unchanged in pose, size, position and colour, on a fully transparent background. Keep their cast or contact shadows and any environmental deformations they cause (such as a cushion compressing under their weight); these may be partially transparent so they blend over the original scene. Remove everything else. Edges must be clean, with no halo or leftover background colour.`,
    `# General Instructions\n${rules.join('\n')}`,
    `# User Instruction\n${f.userInstruction.trim() || 'None. Follow the sections above.'}`,
    `# Output\n- ${f.imageWidth}x${f.imageHeight} px PNG with an alpha channel, the same size as the source image.\n- Background: fully transparent.\n- One image only. Do not generate variants or a second attempt.`,
  ].join('\n\n');
}

/** The full prompt text; sections that do not apply to the operation are left out. */
export function renderImagePrompt(f: ImageRequestFields): string {
  if (isEditOperation(f.operation)) return renderEditPrompt(f);
  if (f.operation === 'extract') return renderExtractionPrompt(f);
  const target = characterTarget(f);
  const basis = basisImage(f);
  const panelSize = f.subject === 'scene' ? '' : `\n\nThe panel is ${f.panelWidth}% of the page wide and ${f.panelHeight}% tall; the image is ${f.imageWidth}x${f.imageHeight} px.`;
  const task = target ? ` to ${characterChange(f)} ${target} in the complete scene` : '';
  const out: string[] = [
    `Create one image for ${f.panelNumber > 0 ? `panel ${f.panelNumber} of` : 'the finished, stitched strip of'} the comic "${f.comicTitle}"${task}. The attached images and the sections below are everything you need. Use your image-generation tool to draw the image; do not paste, composite or retouch pixels with code or an image editor.`,
    ...scopeSection(f),
    precedenceSection(f),
    `# Panel\n${f.panelDescription.trim() || 'No description.'}${target ? '\n\nThis describes the whole finished panel. Follow Scope for the cast in this request.' : ''}${panelSize}`,
    ...(f.anonymousPlacements ? [`## ${f.anonymousPlacements}`] : []),
    ...(f.characters.length ? [`# Characters\n${f.characters.map(c => [`## ${c.name}`, `- **Action:** ${c.action.trim() || 'none'}`, `- **Mood:** ${c.mood.trim() || 'neutral'}`, ...(c.look ? [`- **Look:** ${c.look}`] : []), `- **Identity:** match the attached reference sheet for ${c.name} in face, proportions and colours.`].join('\n')).join('\n\n')}`] : []),
  ];
  if (f.otherCharacters.length) out.push(`## Other character measurements\nThese boxes guide relative scale. The ${basis} determines which characters are present.\n${f.otherCharacters.map(o => `- ${o.name} (${o.posture}): box ${box(o)}.`).join('\n')}`);
  const composition: string[] = [];
  if (f.committedPlacement) composition.push(!target && !f.panelBounds ? detailComposition : placementComposition);
  if (f.placement) composition.push(`${f.placement.name} is ${f.placement.posture}. Their whole figure must fit the box ${box(f.placement)}, so they are ${rounded(f.placement.height)} px tall in total, with their feet at (${rounded(f.placement.feetX)}, ${rounded(f.placement.feetY)}). The ${f.panelBounds ? 'Character Measurement image' : 'attached placement guide'} shows the selected character as a translucent silhouette and other measured characters as outlined boxes. Use it only for position and size, not appearance; do not copy the silhouette or outlines into the image.`);
  if (f.frontLayers.length) composition.push(`## In front of the character\nThese parts of the scene sit in front of the character and must partly hide them where they overlap. Each is attached as a transparent layer of the same scene:\n${f.frontLayers.map(l => `- ${l.label} (layer ${l.order})`).join('\n')}`);
  if (f.subject === 'scene' && !target) {
    composition.push(`## Preserve the background unless change is necessary\nRefine the characters in the ${basis} as a natural part of it, matching its perspective, lighting, colours, linework and rendering style. Change background pixels only where a character or a prop physically affects them: contact and cast shadows that match the scene lighting, and local deformations such as a cushion compressing under their weight. Keep the composition, objects, colours and lighting exactly as they are.`);
  } else if (f.operation === 'render' || (f.subject && f.subject !== 'scene')) {
    const integration = f.committedPlacement ? `Refine ${target ?? 'the characters'} in the ${basis}` : target ? `Integrate the ${f.operation === 'tweak' ? 'revised' : 'new'} ${target} into the ${basis}` : 'Draw the character into the attached scene image';
    const preserve = !target && f.committedPlacement ? 'colours and lighting' : `colours, lighting and ${target ? 'other characters' : 'any characters'} already present`;
    composition.push(`## Keep the scene unchanged\n${integration} as a natural part of it, matching its perspective, lighting, colours, linework and rendering style. Change background pixels only where the character physically affects them: contact and cast shadows that match the scene lighting, and local deformations such as a cushion compressing under their weight. Keep the composition, objects, ${preserve} exactly as they are.`);
  }
  if (composition.length) out.push(`# Composition\n${composition.join('\n\n')}`);
  if (f.operation === 'tweak') out.push(target
    ? `# Revision\nStart with ${target} as shown in the ${f.panelBounds && !f.committedPlacement ? basis : 'previous image'}. Apply the **User Instruction** to ${target} and return the complete scene based on the ${basis}. Follow **Scope** for all other characters.`
    : `# Revision\nThe attached ${f.panelBounds ? 'Panel Basis Image' : 'previous image'} is the current version of this panel's ${f.subject || 'image'}. Produce a revised version of it: keep what it shows except what the **User Instruction** changes${f.anonymousPlacements ? ' or the **Anonymous placements** instructions require you to redraw' : ''}, and where a kept detail conflicts with a higher layer, the higher layer wins.`);
  if (f.operation === 'render' || f.operation === 'tweak') out.push(attachmentRoles(f));
  out.push(`# General Instructions\n${generalRules(f).join('\n')}`);
  out.push(`# User Instruction\n${f.userInstruction.trim() || 'None. Follow the sections above.'}`);
  out.push(`# Output\n- ${f.imageWidth}x${f.imageHeight} px PNG${f.committedPlacement ? '' : ', the same size as the scene image'}.\n- Background: the full opaque scene.\n- One image only. Do not generate variants or a second attempt.`);
  return out.join('\n\n');
}

/** Everything the preparation agent is told: it fills one section and the image list, nothing else. */
export function templatePreparationPrompt(f: ImageRequestFields, rendered: string, attach: RequestImage[], available: { panel: number; path: string }[], output: string, allowMissingReferences = false): string {
  const target = characterTarget(f);
  return [
    'PREPARE IMAGE REQUEST ONLY. Do not generate, edit, or publish any images. Do not invoke image generation.',
    'The image prompt below is already complete and is filled in by code. You may NOT rewrite it. Your only jobs: (1) restate the User Instruction with every reference resolved (for example "match Panel 1" becomes "match the game consoles in the attached Panel 1 image"), (2) list in `unresolved` any reference you cannot settle, instead of guessing, and (3) if the request needs a finished panel image listed under available, add its path to `attach`.',
    ...(allowMissingReferences ? ['When a reference image is absent, name it in `missingReferences` rather than `unresolved`. Retain descriptive instructions even when their image reference is unavailable. Use `unresolved` for ambiguous choices between existing images.'] : []),
    ...(target ? [`${target} is the only character to ${characterChange(f)}. Use other panels as continuity references within Scope (for example, "match ${target}'s pose in the attached Panel 1 image"). Keep other characters already visible in the ${basisImage(f)} and leave absent characters out. Restate references without asking to remove, revise or import other characters.`] : []),
    `Attached images (already decided): ${JSON.stringify(attach)}`,
    `Available finished panel images (open one only if the request needs it): ${JSON.stringify(available)}`,
    `Prompt, for context:\n${rendered}`,
    `Source user instruction:\n${f.userInstruction.trim() || '(none)'}`,
    `Write ONLY this JSON to ${JSON.stringify(output)}, with exactly these keys, then stop:`,
    JSON.stringify({ userInstruction: 'restated instruction, or empty when there is none', attach: [], unresolved: [], ...(allowMissingReferences ? { missingReferences: [] } : {}) }),
  ].join('\n\n');
}

/** Rejects anything but the allowed additions. `available` are the paths the agent may promote. */
export function parseAdditions(value: unknown, available: string[], allowMissingReferences = false): PreparationAdditions {
  const bad = (why: string) => new Error(`Preparation may only write the user instruction, unresolved questions and extra attached images (${why}).`);
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw bad('not an object');
  const v = value as Record<string, unknown>, keys = ['userInstruction', 'attach', 'unresolved'];
  if (allowMissingReferences) keys.push('missingReferences');
  const extra = Object.keys(v).filter(k => !keys.includes(k));
  if (extra.length) throw bad(`it changed ${extra.join(', ')}`);
  const strings = (x: unknown) => Array.isArray(x) && x.every(s => typeof s === 'string');
  if (typeof v.userInstruction !== 'string' || !strings(v.attach) || !strings(v.unresolved)
    || (v.missingReferences !== undefined && !strings(v.missingReferences))) throw bad('wrong field types');
  const attach = v.attach as string[];
  if (attach.some(p => !available.includes(p))) throw bad('it attached an image that is not available');
  return { userInstruction: v.userInstruction, attach, unresolved: v.unresolved as string[], ...(Array.isArray(v.missingReferences) ? { missingReferences: v.missingReferences as string[] } : {}) };
}

/** Replaces the User Instruction section of a rendered prompt. */
export function withUserInstruction(rendered: string, instruction: string): string {
  const head = '# User Instruction\n', at = rendered.indexOf(head), end = rendered.indexOf('\n\n# Output', at);
  return `${rendered.slice(0, at + head.length)}${instruction.trim() || 'None. Follow the sections above.'}${rendered.slice(end)}`;
}
