/**
 * Template sections for the edit-style editor requests: region edit, seam fix, sketch (single and preview panel)
 * and measurement silhouettes. They share the intro, precedence rule, User Instruction and Output layout of
 * `renderImagePrompt` (see agent_docs/plans/image_generator/prompt_review/better_image_prompts/template.md).
 */
import type { ImageRequestFields } from './imageRequest';

export const EDIT_OPERATIONS = ['region', 'seams', 'sketch', 'preview', 'silhouette', 'mask'] as const;
export const isEditOperation = (operation: string): boolean => (EDIT_OPERATIONS as readonly string[]).includes(operation);

/** How far a seam fix may change pixels on each side of the region border. */
export const SEAM_BAND_PX = 24;

const rounded = (n: number) => Math.round(n);
const rect = (r: NonNullable<ImageRequestFields['region']>) => `the rectangle with its top-left corner at x=${rounded(r.x)}, y=${rounded(r.y)}, ${rounded(r.width)} pixels wide and ${rounded(r.height)} pixels high`;

const SKETCH_STYLE = 'Use simple line shapes that focus on form, omitting fine detail, texture and shading. Sizes, positions and angles of every character and object must be 100% faithful to the description; only the detail is reduced.';

function operationSections(f: ImageRequestFields): string[] {
  const r = f.region ?? { x: 0, y: 0, width: f.imageWidth, height: f.imageHeight };
  switch (f.operation) {
    case 'region': return [`# Region\nEdit the attached image, changing only what lies inside ${rect(r)}. The attached mask shows this area in white. Everything outside the area must stay identical to the attached image, pixel for pixel; only the area is used from your result. Inside it, blend the edit naturally with the surrounding scene.`];
    case 'mask': return [`# Mask
Look at the attached scene image. Draw a greyscale mask of the same scene: pure white where these objects are, which stand in front of the characters: ${f.subject || 'the foreground objects'}. Everything else must be pure black. Use hard edges that follow the objects exactly; no gradients, no other content.`];
    case 'seams': return [`# Seams\nThe attached image has an edited rectangular region, ${rect(r)}, that was pasted in and may show a visible seam. Blend only the border between that region and the rest of the image (about ${SEAM_BAND_PX} pixels on each side of the rectangle edge) so lighting, colour, lines and texture flow across it. Do not change the content of the picture; only the border band is used from your result.`];
    case 'silhouette': {
      const posture = f.pose === 'standing'
        ? 'a neutral, upright standing pose, arms relaxed at the sides, feet together, facing the viewer'
        : 'a neutral, upright seated pose on an invisible chair (do not draw the chair), thighs horizontal, back straight, hands resting on the thighs, facing the viewer';
      return [`# Silhouette\nDraw a full-body, front-view reference image of ${f.subject || 'the character'} in ${posture}. The attached turnaround sheet is only for their identity, body proportions and outline; do not modify it.\n\nRender the figure as one flat, uniformly dark grey silhouette with no interior detail, shading or outline, on a perfectly plain white background (#FFFFFF), with nothing else in the image. The figure must fill the image from the very top edge to the very bottom edge (head touching the top, lowest point touching the bottom), centred, with no margin above or below.`];
    }
    default: { // sketch, preview
      const what = f.scope === 'background' ? 'only the background (the room, with no characters and no speech bubbles)'
        : f.scope === 'character' ? 'the background and characters (no speech bubbles)' : 'the entire panel: background, characters and speech bubbles together';
      const dialogue = f.scope === 'all' ? f.characters.filter(c => c.dialogue?.trim()) : [];
      return [
        `# Sketch\nDraw a rough "sketch" of ${what}. ${SKETCH_STYLE}`,
        `# Panel\n${f.panelDescription.trim() || 'No description.'}${f.backgroundReference ? `\n\nBackground reference image: ${f.backgroundReference}` : ''}\n\nThe image is ${f.imageWidth}x${f.imageHeight} px.`,
        ...(f.scope !== 'background' && f.characters.length ? [`# Characters\n${f.characters.map(c => `- **${c.name}** — ${[c.action.trim(), c.mood.trim() && `mood: ${c.mood.trim()}`, c.look].filter(Boolean).join('; ') || 'no description'}. Match the attached reference sheet for ${c.name} if one is given.`).join('\n')}`] : []),
        ...(dialogue.length ? [`## Speech bubbles\nEach bubble points at its speaker, with the text spelled exactly:\n${dialogue.map(c => `- ${c.name}: "${c.dialogue!.trim()}"`).join('\n')}`] : []),
      ];
    }
  }
}

/** The full prompt for a region, seam, sketch, preview or silhouette request. */
export function renderEditPrompt(f: ImageRequestFields): string {
  const target = f.operation === 'silhouette' ? `a measurement silhouette of ${f.subject || 'a character'}` : `panel ${f.panelNumber} of the comic "${f.comicTitle}"`;
  const pasted = f.operation === 'region' || f.operation === 'seams';
  return [
    `Create one image: ${target}. The attached images (if any) and the sections below are everything you need. Use your image-generation tool to draw the image; do not paste, composite or retouch pixels with code or an image editor.`,
    'When instructions conflict, the **User Instruction** outranks the **General Instructions**.',
    ...operationSections(f),
    `# General Instructions\n- No speech bubbles, captions or other text${f.scope === 'all' ? ' except the speech bubble text given above' : ''}.${f.comicRules.trim() ? `\n${f.comicRules.trim()}` : ''}`,
    `# User Instruction\n${f.userInstruction.trim() || 'None. Follow the sections above.'}`,
    `# Output\n- ${f.imageWidth > 0 ? `${f.imageWidth}x${f.imageHeight} px ` : ''}PNG${pasted ? ', the same size as the attached image' : ''}.\n- Background: ${pasted ? 'the full opaque image, the same as the attached image outside the area to change' : f.operation === 'mask' ? 'pure black, with the white mask shapes' : f.operation === 'silhouette' ? 'plain white (#FFFFFF)' : 'a simple sketch on a plain background'}.\n- One image only. Do not generate variants or a second attempt.`,
  ].join('\n\n');
}
