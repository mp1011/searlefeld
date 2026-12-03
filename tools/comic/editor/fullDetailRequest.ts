import { randomUUID } from 'node:crypto';
import { readFileSync, rmSync } from 'node:fs';
import { basename, join, relative } from 'node:path';
import sharp, { type Sharp } from 'sharp';
import { assertCanvas, detailArtworkName, detailInputFiles, fitRegion, replaceRegions } from '../detailStrip';
import { writeFileAtomic } from '../fsutil';
import { readGenerationRules, rulesBlock } from '../generationRules';
import { MEASUREMENTS_ARTIFACT } from '../navigation';
import type { Panel } from '../panels';
import { backgroundFileName, resolveReference } from '../stages/background';
import { characterFileName } from '../stages/character';
import { characterReference } from '../stages/character_references';
import { speechFileName, speechLayerFileName } from '../stages/speech';
import { FULL_BACKGROUND_FILE, panelRect, readComicLayout } from '../stages/stitch';
import { sceneRecord } from '../uiCharacter';
import { confinedFile } from './app';
import type { CharacterPromptReview } from './characterPromptReview';
import { characterJsonName } from './characterStore';
import type { FullDetailSelection } from './fullDetailSelection';
import type { RequestImage } from './imageRequest';
import { PanelError } from './panelEditor';
import { panelVisualFields } from './panelRequest';
import { contextDigests, preparedPrompt } from './promptReview';
import { addLibraryReferences, REFERENCE_ROOT, stageReference } from './referenceChoice';
import { listReferences } from './referenceCompare';
import { referenceSheet } from './referenceSlots';

export function fullDetailContext(dir: string, panels: Panel[]) {
  return contextDigests(dir, [
    'panels.json', 'status.json', 'stage-references.json', MEASUREMENTS_ARTIFACT, ...detailInputFiles(),
    ...panels.flatMap((_, i) => [backgroundFileName(i), characterFileName(i), characterJsonName(i), sceneRecord(i), speechFileName(i), speechLayerFileName(i)]),
  ]);
}

export async function sameArtwork(first: Sharp, second: Sharp): Promise<boolean> {
  const pixels = (image: Sharp) => image.toColourspace('srgb').ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  const [a, b] = await Promise.all([pixels(first), pixels(second)]);
  return a.info.width === b.info.width && a.info.height === b.info.height && a.data.equals(b.data);
}

export function sharedCrops(dir: string, panels: Panel[], savedLayout?: ReturnType<typeof readComicLayout>) {
  const name = detailArtworkName(dir);
  const detail = name && confinedFile(dir, name);
  const background = confinedFile(dir, FULL_BACKGROUND_FILE);
  let layout = savedLayout;
  return async (i: number) => {
    if (!detail || !background) return;
    const rect = panelRect((layout ??= readComicLayout(dir, panels)).panels[i]);
    const crop = () => sharp(detail).extract(rect);
    if (!(await sameArtwork(crop(), sharp(background).extract(rect)))) return crop();
  };
}

async function basisImage(dir: string, panels: Panel[], selection: FullDetailSelection[], layout: ReturnType<typeof readComicLayout>) {
  const background = readFileSync(join(dir, FULL_BACKGROUND_FILE));
  await assertCanvas(background, layout);
  const sharedCrop = sharedCrops(dir, panels, layout);
  const kept = selection.filter(({ choice }) => choice === 'keep');
  const layers = await Promise.all(kept.map(async ({ panel }) => {
    const i = panel - 1, rect = panelRect(layout.panels[i]);
    const shared = await sharedCrop(i);
    if (shared) return { input: await shared.png().toBuffer(), rect };
    const art = confinedFile(dir, characterFileName(i));
    if (art) return { input: await fitRegion(art, rect), rect };
    const speech = confinedFile(dir, speechFileName(i));
    const layer = confinedFile(dir, speechLayerFileName(i));
    if (speech && layer) {
      const { channels, isOpaque } = await sharp(layer).stats();
      if (!isOpaque && channels.at(-1)!.max === 0) return { input: await fitRegion(speech, rect), rect };
    }
    throw new PanelError(`Panel ${panel} needs saved speech-free artwork before it can be kept.`, 409);
  }));
  return layers.length ? replaceRegions(background, layers) : background;
}

function referenceSources(root: string, dir: string, ordered: { panel: Panel; number: number }[], rules: string) {
  const library = join(root, REFERENCE_ROOT);
  const sources: RequestImage[] = [];
  const namedCast = new Set<string>();
  const visualText = [];
  let catalog: string[] | undefined;
  for (const { panel, number } of ordered) {
    const visual = panelVisualFields(panel);
    visualText.push(visual.panelDescription, panel.background.foreground ?? '');
    for (const { name, action, mood } of visual.characters) {
      visualText.push(action, mood);
      const key = name.trim().toLowerCase();
      if (namedCast.has(key)) continue;
      namedCast.add(key);
      const ref = characterReference(name);
      if (ref) {
        sources.push({ path: join(library, ref.sheet), role: `identity reference for ${name}` });
        if (ref.expressions) sources.push({ path: join(library, ref.expressions), role: `expressions for ${name}` });
        continue;
      }
      const folder = key.replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '');
      for (const id of catalog ??= listReferences(root)) {
        if (id.startsWith(`character/secondary/${folder}/`) || id.startsWith(`character/${folder}/`)) {
          sources.push({ path: join(library, id), role: `${name} (${basename(id)})` });
        }
      }
    }
    const scenery = panel.background.reference?.trim();
    if (scenery) {
      const path = resolveReference(root, scenery.replaceAll('\\', '/'));
      sources.push({ path, role: `scenery for panel ${number} (${basename(path)})` });
    }
    const chosen = stageReference(dir, 5, number);
    if (chosen) sources.push({ path: join(library, chosen), role: `visual reference for panel ${number} (${basename(chosen)})` });
  }
  addLibraryReferences(root, sources, visualText.join('\n'), 'panel description');
  addLibraryReferences(root, sources, rules, 'comic rules');
  const unique = new Map<string, RequestImage>();
  const missing: string[] = [];
  for (const { path, role } of sources) {
    const file = /\.(png|jpe?g|webp|gif)$/i.test(path) && confinedFile(library, path);
    if (!file) { missing.push(path); continue; }
    const existing = unique.get(file);
    if (!existing) unique.set(file, { path: file, role });
    else if (!existing.role.split('; ').includes(role)) existing.role += `; ${role}`;
  }
  const isCharacter = ({ path }: RequestImage) => /^character[/\\]/i.test(relative(library, path));
  const images = [...unique.values()];
  return { characters: images.filter(isCharacter), objects: images.filter(image => !isCharacter(image)), missing };
}

export async function prepareFullDetailRequest(
  root: string, dir: string, panels: Panel[], selection: FullDetailSelection[], context: Record<string, string | null>,
): Promise<CharacterPromptReview> {
  const layout = readComicLayout(dir, panels);
  const measurements = confinedFile(dir, MEASUREMENTS_ARTIFACT);
  if (!measurements) throw new PanelError('Generate the character measurements first.', 409);
  await assertCanvas(measurements, layout);
  const ordered = panels.map((panel, i) => ({ panel, number: i + 1 })).sort((a, b) =>
    a.panel.row - b.panel.row || a.panel.column - b.panel.column);
  const rules = readGenerationRules(dir);
  const { characters, objects, missing } = referenceSources(root, dir, ordered, rules);
  const destination = join(dir, `${randomUUID()}.full-detail.png`);
  const basis = join(dir, `${randomUUID()}.full-detail-basis.png`);
  const temporaryInputs = [basis];
  try {
    writeFileAtomic(basis, await basisImage(dir, panels, selection, layout));
    const inputs: RequestImage[] = [
      { path: basis, role: 'Comic Background: fixed layout with kept artwork' },
      { path: measurements, role: 'Character Measurement: position and scale only' },
    ];
    if (characters.length) inputs.push(await referenceSheet(dir, characters, 'Character Reference', temporaryInputs, 2));
    if (objects.length) inputs.push(await referenceSheet(dir, objects, 'Object Reference', temporaryInputs, 2));
    const kept = new Set(selection.filter(({ choice }) => choice === 'keep').map(({ panel }) => panel));
    const instructions = ordered.map(({ panel, number }) => {
      if (kept.has(number)) return `Panel ${number} is already drawn in reference image #1. Preserve it and use it for continuity.`;
      const { panelDescription, characters, style } = panelVisualFields(panel);
      const { x, y, width, height } = layout.panels[number - 1];
      return [
        `### Panel ${number} (x=${x}, y=${y}, width=${width}, height=${height})`,
        panelDescription, panel.background.foreground, style,
        ...characters.map(c => `- ${c.name.trim()}. Action: ${c.action.trim() || 'none'}. Mood: ${c.mood.trim() || 'neutral'}.${c.look ? ` Look: ${c.look}.` : ''}`),
      ].filter(Boolean).join('\n');
    });
    const referenceInstructions = [
      'Use this image as the canvas for the completed page. Preserve its panel positions, panel sizes, camera framing, perspective, and lighting. Draw the characters into the existing scene, with foreground objects occluding them where appropriate. Include contact shadows and local changes where the characters interact with the setting, such as a couch cushion compressing or creasing under a seated character. Match the surrounding fabric, seams, and lighting at the edges of each change. Keep the original pixels everywhere outside the characters and their immediate interactions, including kept panels, borders, and gutters.',
      'Use this for character position and scale only, not for pose. Match the guide’s placement and apparent size in each panel, including the characters’ proportions relative to the existing furniture. Follow the panel descriptions for poses and actions.',
    ];
    const references = inputs.map(({ role }, i) => {
      const instruction = referenceInstructions[i];
      return `${i + 1}. Image #${i + 1}, ${role}${instruction ? `\n    ${instruction}` : ''}`;
    });
    const prompt = [
      `Return one PNG at ${layout.width} × ${layout.height} pixels, depicting a full comic page with backgrounds and characters, but no dialogue. Leave out speech bubbles and captions.`,
      '# Reference Images\n' + references.join('\n'),
      '# Panels in reading order\n' + instructions.join('\n\n'),
    ].join('\n\n') + (rules ? rulesBlock(rules) : '');
    const request = preparedPrompt(root, dir, { prompt, destination, inputs, options: { transparent_background: false }, unresolved: [] }, destination);
    if (missing.length) request.missingReferences = [...new Set(missing)];
    return { flow: 'full-detail', plan: { prompt, destination, temporaryInputs, inputs, context }, request };
  } catch (error) {
    for (const path of temporaryInputs) rmSync(path, { force: true });
    throw error;
  }
}
