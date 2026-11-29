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
  /** The editable panel's rectangle in the full comic canvas. */
  panelBounds?: { left: number; top: number; width: number; height: number };
  characters: RequestCharacter[];
  otherCharacters: RequestBox[];
  /** render/tweak: the panel's characters that this request must not draw (they are drawn by their own requests). */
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
const drawn = (f: ImageRequestFields) => list(f.characters.map(c => c.name));
/** The panel's characters left out of a one-character render or revision; empty for a whole-panel request. */
const excluded = (f: ImageRequestFields) => (f.operation === 'render' || f.operation === 'tweak') && f.characters.length ? (f.excludedCharacters ?? []).filter(n => n.trim()) : [];

/** Outranks every other section: the panel text, the user instruction and attached panel images all describe the whole panel. */
function scopeSection(f: ImageRequestFields): string[] {
  const left = excluded(f);
  const bounds = f.panelBounds;
  const limits = bounds ? `Edit only panel ${f.panelNumber} inside the rectangle x=${bounds.left}, y=${bounds.top}, width=${bounds.width}, height=${bounds.height}. These coordinates start at the top-left pixel of the full comic canvas. Return the full canvas and keep every pixel outside the rectangle unchanged, including the gutters and other panels. This limit overrides all other instructions.` : '';
  const cast = left.length ? `Draw only ${drawn(f)}. Do not draw ${list(left)}: ${left.length > 1 ? 'they are' : 'that character is'} drawn into this panel by a separate request. If the scene image already shows ${list(left)}, leave them exactly as they are; otherwise leave their place empty. This rule outranks everything below: the Panel description, the User Instruction and any attached panel image may show or mention the whole cast, but use them only for ${drawn(f)}.` : '';
  return limits || cast ? [`# Scope\n${[limits, cast].filter(Boolean).join('\n\n')}`] : [];
}

/** Numbered priority layers; every section the prompt renders belongs to exactly one of them (Output is technical and always applies). */
function precedenceSection(f: ImageRequestFields): string {
  const tweak = f.operation === 'tweak';
  const hasComposition = !!f.placement || f.frontLayers.length > 0 || f.operation === 'render' || tweak || (!!f.subject && f.subject !== 'scene');
  const layers = [
    ...(f.panelBounds || excluded(f).length ? ['**Scope** — where the image may be edited, which characters may be drawn, and leaving existing characters as they are.'] : []),
    tweak ? '**User Instruction** and **Revision** — the requested change to the previous image. The previous image is only the starting point: its details are kept only where they do not conflict with this layer or the layers above it, and the requested change may adjust connected body parts as needed for a natural result.' : "**User Instruction** — the user's request for this image.",
    ...(hasComposition ? ['**Composition** — the current scene (its camera angle, perspective and environment), placement and scale. The scene decides perspective unless the User Instruction explicitly asks otherwise; earlier panels or the previous image never override it.'] : []),
    '**Panel** and **Characters** — what this panel of the comic calls for.',
    "**General Instructions** — the comic's standing rules.",
  ];
  return `When instructions conflict, follow this order, highest first:\n${layers.map((l, i) => `${i + 1}. ${l}`).join('\n')}\nThe **Output** requirements are technical and always apply; they never decide what is drawn.`;
}

/** What each attached image is for, and what it must not be used for. */
function attachmentRoles(f: ImageRequestFields): string {
  return ['# Attached Images',
    f.panelBounds ? '- Scene: the full comic canvas. Use the selected panel for camera angle, perspective and environment and the other panels for continuity.' : '- Scene: supplies the current camera angle, perspective and environment.',
    ...(f.operation === 'tweak' ? ['- Previous image: supplies the starting character; it does not fix the pose or camera angle.'] : []),
    ...(f.placement ? [`- Placement guide: supplies position and scale only, not appearance.${f.panelBounds ? ' It shows a close-up of the selected panel. Use the Composition coordinates for placement on the full canvas.' : ''}`] : []),
    "- Identity references: supply the character's design (face, proportions, colours), not pose.",
    '- Earlier panels, when attached: supply continuity (props, design, setting), not camera angle or body orientation, unless the User Instruction explicitly asks to match a pose.',
  ].join('\n');
}

/** Standing rules that always apply, before the comic's own rules. */
function generalRules(f: ImageRequestFields): string[] {
  const names = f.characters.map(c => c.name.trim().toLowerCase());
  return [
    ...(f.comicRules.trim() ? [f.comicRules.trim()] : []),
    '- No speech bubbles, captions or other text.',
    '- Keep every detail of the attached scene that remains inside the frame — small fixtures, outlets, trim, wall decorations, furniture, clutter and lighting — unchanged in appearance, size and placement. Do not move off-camera objects into view.',
    ...(names.includes('roko') ? ['- Roko\'s two main crown horns sweep backward toward the rear of his skull, away from his forehead, eyes and nose; the tips never curl forward over his face. Keep the smaller lateral horns. "Backward" follows his head through every turn, tilt and slouch, not a fixed page direction.'] : []),
    ...(names.includes('chinese room') ? ['- Chinese Room is only the wall monitor, with his face drawn as printer dots on it. Do not draw a free-standing body; the human behind the wall stays unseen.'] : []),
    ...excluded(f).map(n => `- Do not draw ${n} (drawn by a separate request).`),
    '- No characters other than those listed under **Characters** (and any already in the scene image).',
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
  const only = excluded(f).length ? ` that draws only ${drawn(f)}` : '';
  const out: string[] = [
    `Create one image for ${f.panelNumber > 0 ? `panel ${f.panelNumber} of` : 'the finished, stitched strip of'} the comic "${f.comicTitle}"${only}. The attached images and the sections below are everything you need. Use your image-generation tool to draw the image; do not paste, composite or retouch pixels with code or an image editor.`,
    ...scopeSection(f),
    precedenceSection(f),
    `# Panel\n${f.panelDescription.trim() || 'No description.'}${only ? `\n\nThis describes the whole finished panel; this image adds only ${drawn(f)}.` : ''}\n\nThe panel is ${f.panelWidth}% of the page wide and ${f.panelHeight}% tall; the ${f.panelBounds ? 'full comic canvas' : 'image'} is ${f.imageWidth}x${f.imageHeight} px.`,
    ...(f.characters.length ? [`# Characters\n${f.characters.map(c => [`## ${c.name}`, `- **Action:** ${c.action.trim() || 'none'}`, `- **Mood:** ${c.mood.trim() || 'neutral'}`, ...(c.look ? [`- **Look:** ${c.look}`] : []), `- **Identity:** match the attached reference sheet for ${c.name} in face, proportions and colours.`].join('\n')).join('\n\n')}`] : []),
  ];
  if (f.otherCharacters.length) out.push(`## Other characters (scale only)\nThese characters are in the panel but are not part of this request. Use them only to judge relative size. Do not draw them unless they are already in the scene image; if they are, leave them exactly as they are.\n${f.otherCharacters.map(o => `- ${o.name} (${o.posture}): box ${box(o)}.`).join('\n')}`);
  const composition: string[] = [];
  if (f.placement) composition.push(`${f.placement.name} is ${f.placement.posture}. Their whole figure must fit the box ${box(f.placement)}, so they are ${rounded(f.placement.height)} px tall in total, with their feet at (${rounded(f.placement.feetX)}, ${rounded(f.placement.feetY)}). The attached placement guide shows this box as a translucent silhouette (other characters outlined). Use it only for position and size, not appearance; do not copy the silhouette or outlines into the image.`);
  if (f.frontLayers.length) composition.push(`## In front of the character\nThese parts of the scene sit in front of the character and must partly hide them where they overlap. Each is attached as a transparent layer of the same scene:\n${f.frontLayers.map(l => `- ${l.label} (layer ${l.order})`).join('\n')}`);
  if (f.operation === 'render' || (f.subject && f.subject !== 'scene')) composition.push('## Keep the scene unchanged\nDraw the character into the attached scene image as a natural part of it, matching its perspective, lighting, colours, linework and rendering style. Change background pixels only where the character physically affects them: contact and cast shadows that match the scene lighting, and local deformations such as a cushion compressing under their weight. Keep the composition, objects, colours, lighting and any characters already present exactly as they are.');
  if (composition.length) out.push(`# Composition\n${composition.join('\n\n')}`);
  if (f.operation === 'tweak') out.push(`# Revision\nThe attached previous image is the current version of this panel's ${f.subject || 'image'}. ${f.panelBounds ? 'Use it to revise the selected panel in the full comic canvas. Keep' : 'Produce a revised version of it: keep'} what it shows except what the **User Instruction** changes, and where a kept detail conflicts with a higher layer, the higher layer wins.`);
  if (f.operation === 'render' || f.operation === 'tweak') out.push(attachmentRoles(f));
  out.push(`# General Instructions\n${generalRules(f).join('\n')}`);
  out.push(`# User Instruction\n${f.userInstruction.trim() || 'None. Follow the sections above.'}`);
  out.push(`# Output\n- ${f.imageWidth}x${f.imageHeight} px PNG, the same size as the scene image.\n- Background: the full opaque scene.\n- One image only. Do not generate variants or a second attempt.`);
  return out.join('\n\n');
}

/** Everything the preparation agent is told: it fills one section and the image list, nothing else. */
export function templatePreparationPrompt(f: ImageRequestFields, rendered: string, attach: RequestImage[], available: { panel: number; path: string }[], output: string, allowMissingReferences = false): string {
  return [
    'PREPARE IMAGE REQUEST ONLY. Do not generate, edit, or publish any images. Do not invoke image generation.',
    'The image prompt below is already complete and is filled in by code. You may NOT rewrite it. Your only jobs: (1) restate the User Instruction with every reference resolved (for example "match Panel 1" becomes "match the game consoles in the attached Panel 1 image"), (2) list in `unresolved` any reference you cannot settle, instead of guessing, and (3) if the request needs a finished panel image listed under available, add its path to `attach`.',
    ...(allowMissingReferences ? ['When a reference image is absent, name it in `missingReferences` rather than `unresolved`. Retain descriptive instructions even when their image reference is unavailable. Use `unresolved` for ambiguous choices between existing images.'] : []),
    ...(excluded(f).length ? [`This request draws only ${drawn(f)}. When the instruction points at another panel or image, restate it in terms of ${drawn(f)} alone (for example "match ${drawn(f)}'s pose in the attached Panel 1 image"); never ask for ${list(excluded(f))} to be drawn or copied.`] : []),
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
