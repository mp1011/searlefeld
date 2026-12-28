import { effectiveBackgroundName } from '../adjustedBackground';
import { randomUUID } from 'node:crypto';
import { readFileSync, rmSync } from 'node:fs';
import { isAbsolute, join, relative, resolve, sep } from 'node:path';
import type { CodexResult, RunHooks } from '../codex';
import { readGenerationRules, rulesBlock } from '../generationRules';
import { COMIC_SRC_DIR } from '../scaffold';
import { holdGenerated, holdsGenerated } from './characterGenerated';
import { prepareOnepass, type OnepassPlan } from './characterOnepass';
import { parseAdditions, templatePreparationPrompt, withUserInstruction } from './imageRequest';
import { generateReviewedImage, MAX_REFERENCE_IMAGES, recoverReviewedImage, reviewedSaveRecovery } from '../reviewedImage';
import { assertPromptCurrent, contextDigests, panelImageCatalog, preparationPrompt, preparedPrompt, promptInput, reviewContents, type PreparedPrompt } from './promptReview';
import { addTextReferences, referenceNote, stageReference, REFERENCE_ROOT } from './referenceChoice';
import { prepareTweak } from './characterTweak';
import { prepareExtraction, publishExtraction } from './extractCharacter';
import { PanelError } from './panelEditor';
import { copyFileSync, existsSync } from 'node:fs';
import { loadPanels } from '../panels';
import { characterFileName } from '../stages/character';
import { placementFileName } from '../navigation';
import sharp from 'sharp';
import { ratioWarning } from './panelCrop';
import { panelPixelSize } from '../stages/background';
import { characterReference } from '../stages/character_references';
import { availablePanelImages, panelRequestFields, renderImagePrompt } from './panelRequest';
import { prepareCharacterScene, finishCharacterScene, scenePlacementInputs } from './characterScene';
import type { StagedTemp } from '../staged';
import type { Job } from './jobs';
import { finishCandidate, isCandidateFlow, prepareCandidatePlan, type CandidateFlow } from './candidateReview';
import { confined, confinedFile } from './app';
import { readStatus } from '../status';
import { readCharacterRecord, renderImageName } from './characterStore';
import { FULL_BACKGROUND_FILE } from '../stages/stitch';
import { emptySlotRole, DETAIL_REFERENCE_SLOTS, PANEL_REFERENCE_SLOTS, REFERENCE_SLOTS, referenceSheet, referenceSlot } from './referenceSlots';
import { publishFullDetail } from './fullDetailPublish';
import { secondaryReferences } from './secondaryReferences';
import { assertAnonymousDetailCurrent, committedAnonymousPlacements } from './anonymousPanelDetail';

/** `scene`: full-scene render held for acceptance; `candidate`: tweak of the held candidate, which stays in place until a generation succeeds. */
export interface CharacterPromptReview { plan: OnepassPlan; request: PreparedPrompt; message?: string; flow?: 'basic' | 'scene' | 'full-detail' | CandidateFlow; target?: string }
export type ReviewRun = (prompt: string, label: string, hooks?: Pick<RunHooks, 'generates' | 'reviewed'>) => Promise<CodexResult>;

/** Library sheets and added references are optional. Keep the plan's source images, masks and guides. */
export function panelPrompt(root: string, { plan, request, flow }: CharacterPromptReview): { request: PreparedPrompt; missing: string[] } {
  if (flow === 'full-detail') return { request, missing: request.missingReferences ?? [] };
  const referenceRoot = join(root, REFERENCE_ROOT);
  const required = new Set(plan.inputs.filter(({ path, role }) => {
    if (role.startsWith('visual reference from ')) return false;
    const rel = relative(referenceRoot, path);
    return isAbsolute(rel) || rel === '..' || rel.startsWith(`..${sep}`);
  }).map(({ path }) => path));
  if (request.inputs[0] && !request.inputs.some(input => required.has(input.path))) {
    required.add(request.inputs[0].path);
  }
  const missing = [...(request.missingReferences ?? [])];
  const present = (input: PreparedPrompt['inputs'][number]) => {
    if (required.has(input.path) || existsSync(input.path)) return true;
    missing.push(input.path);
    return false;
  };
  const inputs = request.inputs.filter(present);
  const available = request.available?.filter(present);
  return { request: { ...request, inputs, ...(available ? { available } : {}) }, missing };
}

export const missingReferenceWarning = (missing: string[]): string | undefined =>
  missing.length ? `Missing reference images were skipped: ${[...new Set(missing)].join(', ')}` : undefined;

/** A vanished optional image does not turn an otherwise unchanged form into a review edit. */
export function panelReviewContents(root: string, review: CharacterPromptReview): string {
  const { request } = panelPrompt(root, review);
  const present = new Set([...request.inputs, ...(request.available ?? [])]);
  const comparable = (input: PreparedPrompt['inputs'][number]) =>
    present.has(input) ? input : { path: input.path, role: input.role };
  return reviewContents({
    ...review.request,
    inputs: review.request.inputs.map(comparable),
    available: review.request.available?.map(comparable),
  });
}

export function cleanPromptReview(plan: OnepassPlan, keepDestination = false): void {
  for (const path of keepDestination ? plan.temporaryInputs : [...plan.temporaryInputs, plan.destination]) rmSync(path, { force: true });
}

export function assertReviewContext(root: string, job: Job, plan: OnepassPlan): void {
  const current = contextDigests(join(root, COMIC_SRC_DIR, job.comic), Object.keys(plan.context));
  if (JSON.stringify(current) !== JSON.stringify(plan.context)) {
    assertAnonymousDetailCurrent(current, plan.context);
    if (Object.keys(current).some(name => /_character_placement\.(png|json)$/.test(name) && current[name] !== plan.context[name])) {
      throw new PanelError('The committed placement changed. Prepare a new image request.', 409);
    }
    if (job.kind === 'full-detail') throw new PanelError('The comic inputs changed. Choose panels again.', 409);
    if (job.basic || plan.request?.committedPlacement) throw new PanelError('The panel or source image changed. Prepare a new image request.', 409);
    throw new PanelError('The scene, character or measurement changed. Cancel and prepare the image prompt again.', 409);
  }
}

async function prepareReferenceSlots(root: string, dir: string, plan: OnepassPlan, request: PreparedPrompt): Promise<PreparedPrompt> {
  const detail = !!plan.request?.committedPlacement && plan.request.subject === 'scene';
  if (!detail && !plan.fullComic && request.inputs.length <= MAX_REFERENCE_IMAGES) return request;
  const effective = panelPrompt(root, { plan, request });
  const seen = new Set<string>();
  const unique = effective.request.inputs.filter(({ path }) => {
    if (seen.has(path)) return false;
    seen.add(path);
    return true;
  });
  const inputs = [];
  const isolated = !!plan.fullComic?.basis;
  for (const slot of detail ? DETAIL_REFERENCE_SLOTS : isolated ? PANEL_REFERENCE_SLOTS : REFERENCE_SLOTS) {
    const sources = unique.filter((image, index) => referenceSlot(image, index) === slot.id);
    if (!sources.length) continue;
    const sheet = detail && (slot.id === 'basis' || slot.id === 'clean-background') ? sources[0] : await referenceSheet(dir, sources, slot.role, plan.temporaryInputs);
    inputs.push(promptInput(root, dir, sheet.path, sheet.role));
  }
  const roles = inputs.map(({ role }, i) => `- Image ${i + 1}, ${role}`).join('\n');
  const basis = detail ? 'Background with Characters' : isolated || plan.request?.committedPlacement ? 'Panel Basis Image' : 'Basis Image';
  const measurement = !plan.request?.committedPlacement && inputs.some((input, index) => referenceSlot(input, index) === 'measurement')
    ? ' Use the Measurement image only for positioning and scale.' : '';
  const target = plan.request?.anonymousPlacements
    ? `Match the exact anonymous character positions and scale in ${basis}. ${plan.request.operation === 'tweak' ? 'Revise the previous image, correcting any drift from those placements.' : 'Draw the finished scene using Background without Characters as the clean background.'}`
    : `Use the ${basis} as the edit target.`;
  return { ...request, inputs, referenceSlots: true, missingReferences: effective.missing,
    prompt: `${request.prompt}\n\n# Reference images\n${roles}\n${target}${measurement} Each tile in a reference sheet is a separate source.` };
}

/** Builds a direct image request from the form and the currently displayed panel or character image. */
export async function prepareBasicCharacterPrompt(root: string, job: Job): Promise<CharacterPromptReview> {
  const dir = resolve(root, COMIC_SRC_DIR, job.comic);
  const i = job.panel! - 1;
  const panel = loadPanels(readFileSync(join(dir, 'panels.json'), 'utf8')).panels[i];
  if (!panel || panel.style === 'sketch') throw new PanelError('Character generation requires a non-sketch panel.', 400);
  const backgroundName = effectiveBackgroundName(dir, i);
  const background = confined(dir, backgroundName);
  if (!background) throw new PanelError('Generate a background first.', 409);

  let currentName = characterFileName(i);
  const watched = ['panels.json', 'status.json', backgroundName];
  if (job.onepass) {
    const index = job.onepass.character;
    const character = panel.characters[index];
    if (!character) throw new PanelError('Choose a valid panel and character.', 400);
    if (character.overlayOnly) throw new PanelError('This character is marked Overlay Only.', 422);
    const entry = readCharacterRecord(dir, i, panel.characters.length).characters[index];
    if (entry.stage !== 'render') throw new PanelError('Send the character back to Render first.', 409);
    currentName = renderImageName(dir, i, character.character, entry.image);
    watched.push(`${String(i).padStart(2, '0')}_character.json`);
  } else if (!readStatus(dir).accepted?.['4']?.includes(i)) {
    throw new PanelError('Approve the background before generating characters.', 409);
  }
  watched.push(currentName);

  const target = confined(dir, currentName);
  const previous = job.basic?.context ? target : undefined;
  if (job.basic?.context && !previous) throw new PanelError('Generate an image before using it as context.', 409);
  const text = job.onepass?.tweak ?? job.instructions ?? '';
  const rules = readGenerationRules(dir);
  const placement = confinedFile(dir, placementFileName(i));
  if (placement || (job.onepass ? existsSync(join(dir, FULL_BACKGROUND_FILE)) : committedAnonymousPlacements(dir, i).length || panel.characters.some(c => c.overlayOnly))) {
    const plan = job.onepass
      ? await prepareOnepass(root, job.comic, job.panel!, job.onepass.character, text, previous ? { current: previous } : undefined, true)
      : prepareCharacterScene(root, job.comic, job.panel!, text, !!previous);
    try {
      addTextReferences(root, dir, plan.inputs, text, 'user instruction');
      addTextReferences(root, dir, plan.inputs, rules, 'comic rules');
      const request = await prepareReferenceSlots(root, dir, plan, preparedPrompt(root, dir, { prompt: plan.prompt, inputs: plan.inputs, destination: plan.destination, options: {}, unresolved: [] }, plan.destination));
      assertReviewContext(root, job, plan);
      return { flow: 'basic', plan, request, target: plan.fullComic?.source ?? target };
    } catch (error) { cleanPromptReview(plan); throw error; }
  }
  const { width, height } = panelPixelSize(panel);
  const instruction = previous
    ? `Modify the image "${previous}" with the following changes: ${text}. If you need to reposition a character, refer to "${background}" to see what was behind the character. The new image should be ${width} x ${height}.`
    : `Create a ${width} x ${height} image, based on "${background}", with the following additions: ${text}`.trimEnd();
  const scope = job.onepass
    ? `Add or revise only ${panel.characters[job.onepass.character].character}. Use the ${previous ? 'image to modify' : 'panel background'} to determine who is present. Return the complete scene, keeping every other character already visible there with their appearance, pose, position and props intact. Leave other characters absent from that scene out of the output. This scope overrides the instructions below.\n\n`
    : '';
  const prompt = scope + instruction + (rules ? rulesBlock(rules) : '');
  const inputs = [
    ...(previous ? [{ path: previous, role: 'image to modify' }] : []),
    { path: background, role: 'panel background' },
  ];
  addTextReferences(root, dir, inputs, text, 'user instruction');
  addTextReferences(root, dir, inputs, rules, 'comic rules');
  const destination = join(dir, `${randomUUID()}.basic.png`);
  const plan = { prompt, destination, inputs, temporaryInputs: [], context: contextDigests(dir, watched) };
  try {
    const request = await prepareReferenceSlots(root, dir, plan, preparedPrompt(root, dir, { prompt, inputs, destination, options: {}, unresolved: [] }, destination));
    return { flow: 'basic', plan, request, ...(target ? { target } : {}) };
  } catch (error) { cleanPromptReview(plan); throw error; }
}

/** Edit target is a retained copy of the held candidate; the held file itself is only replaced after a successful reviewed generation. */
function prepareCandidateTweak(root: string, job: Job, target: string, text: string): OnepassPlan {
  const dir = join(root, COMIC_SRC_DIR, job.comic), i = job.panel! - 1;
  const copy = join(dir, `${randomUUID()}.candidate-input.png`), destination = join(dir, `${randomUUID()}.candidate-tweak.png`);
  copyFileSync(target, copy);
  try {
    if (committedAnonymousPlacements(dir, i).length) {
      return prepareCharacterScene(root, job.comic, job.panel!, text, true, { source: target, copy });
    }
    const published = join(dir, characterFileName(i)), background = join(dir, effectiveBackgroundName(dir, i));
    const inputs: OnepassPlan['inputs'] = [{ path: copy, role: 'previous image' }];
    if (existsSync(published)) inputs.push({ path: published, role: 'approved scene (currently published)' });
    if (existsSync(background)) inputs.push({ path: background, role: 'background' });
    const panel = loadPanels(readFileSync(join(dir, 'panels.json'), 'utf8')).panels[i];
    for (const c of panel?.characters ?? []) {
      if (c.overlayOnly) continue;
      const sheet = c.character.trim() ? characterReference(c.character)?.sheet : undefined;
      const path = sheet && join(root, 'agent_docs/comic_notes/reference_images', sheet);
    if (path && !inputs.some(x => x.path === path)) inputs.push({ path, role: `identity reference: ${c.character}` });
    if (!sheet) for (const input of secondaryReferences(root, c.character)) if (!inputs.some(x => x.path === input.path)) inputs.push(input);
    }
    const request = panelRequestFields(dir, job.panel!, 'tweak', 'scene', text);
    const relative = (path: string) => path.slice(dir.length + 1);
    return { prompt: renderImagePrompt(request), request, available: availablePanelImages(dir, inputs), destination, temporaryInputs: [copy], inputs, context: contextDigests(dir, ['panels.json', 'status.json', effectiveBackgroundName(dir, i), characterFileName(i), relative(target)]) };
  } catch (error) { rmSync(copy, { force: true }); throw error; }
}

export async function prepareCharacterPrompt(root: string, job: Job, run: ReviewRun, candidate?: { path: string; text: string; flow?: CandidateFlow }): Promise<CharacterPromptReview> {
  const dir = join(root, COMIC_SRC_DIR, job.comic), output = join(dir, `${randomUUID()}.prepared-request.json`);
  const flow = candidate ? candidate.flow ?? 'candidate' as const : !job.extract && !job.tweakImage && !job.onepass ? 'scene' as const : undefined;
  const plan = candidate ? (candidate.flow && candidate.flow !== 'candidate' ? await prepareCandidatePlan(root, job, candidate.flow, candidate.text, candidate.path) : prepareCandidateTweak(root, job, candidate.path, candidate.text))
    : flow === 'scene' ? prepareCharacterScene(root, job.comic, job.panel!, job.instructions)
    : job.extract ? await prepareExtraction(root, job.comic, job.panel!, job.extract.character)
    : job.tweakImage ? await prepareTweak(root, job.comic, job.panel!, job.tweakImage.character, job.tweakImage.tweak ?? '')
    : await prepareOnepass(root, job.comic, job.panel!, job.onepass!.character, job.onepass!.tweak);
  try {
    const reference = stageReference(dir, 5, job.panel!);
    if (reference) plan.inputs.push({ path: join(root, REFERENCE_ROOT, reference), role: 'user-chosen visual reference' });
    const rules = readGenerationRules(dir);
    addTextReferences(root, dir, plan.inputs, plan.request?.userInstruction ?? '', 'user instruction');
    addTextReferences(root, dir, plan.inputs, rules, 'comic rules');
    if (plan.request) {
      const attached = new Set(plan.inputs.map(({ path }) => path));
      const available = (plan.available ?? []).filter(({ path }) => !attached.has(path));
      const additions = await runTemplatePreparation(root, dir, plan, available, output, run);
      assertReviewContext(root, job, plan);
      const moved = available.filter(a => additions.attach.includes(a.path)), rest = available.filter(a => !additions.attach.includes(a.path));
      const attach = [...plan.inputs, ...moved];
      const prompt = withUserInstruction(plan.prompt, additions.userInstruction);
      const request = preparedPrompt(root, dir, { prompt, inputs: attach, available: rest, options: {}, destination: plan.destination, unresolved: additions.unresolved }, plan.destination);
      if (additions.missingReferences?.length) request.missingReferences = additions.missingReferences;
      const slotted = await prepareReferenceSlots(root, dir, plan, request);
      assertReviewContext(root, job, plan);
      return { plan, request: slotted, ...(flow ? { flow, ...(candidate ? { target: candidate.path } : {}) } : {}) };
    }
    const instructions = `Read the visual reference guidance at ${join(root, 'agent_docs/03_image_gen.md')} and resolve its applicable references into this request.\n\n`
      + plan.prompt + referenceNote(root, dir, job.kind, job.panel) + (rules ? rulesBlock(rules) : '');
    const result = await run(preparationPrompt(instructions, plan.destination, output, panelImageCatalog(dir), plan.inputs), 'Prepare image prompt');
    if (result.exitCode !== 0) throw new Error(`Prompt preparation failed (exit ${result.exitCode}): ${result.output}`);
    const request = await prepareReferenceSlots(root, dir, plan, preparedPrompt(root, dir, JSON.parse(readFileSync(output, 'utf8')), plan.destination));
    assertReviewContext(root, job, plan);
    return { plan, request, ...(flow ? { flow, ...(candidate ? { target: candidate.path } : {}) } : {}) };
  } catch (error) { cleanPromptReview(plan); throw error; }
  finally { rmSync(output, { force: true }); }
}

async function runTemplatePreparation(_root: string, dir: string, plan: OnepassPlan, available: NonNullable<OnepassPlan['available']>, output: string, run: ReviewRun) {
  const catalog = available.map(a => ({ panel: Number(/^(\d+)_/.exec(a.path.slice(dir.length + 1))?.[1] ?? -1) + 1, path: a.path }));
  const result = await run(templatePreparationPrompt(plan.request!, plan.prompt, plan.inputs, catalog, output, true), 'Prepare image prompt');
  if (result.exitCode !== 0) throw new Error(`Prompt preparation failed (exit ${result.exitCode}): ${result.output}`);
  return parseAdditions(JSON.parse(readFileSync(output, 'utf8')), available.map(a => a.path), true);
}

export function editCharacterPrompt(root: string, job: Job, form: URLSearchParams): CharacterPromptReview {
  const review = job.promptReview!;
  assertReviewContext(root, job, review.plan);
  if (review.flow === 'full-detail') {
    const prompt = form.get('prompt');
    if (!prompt?.trim() || prompt.length > 100_000) throw new PanelError('Enter a full image prompt of at most 100,000 characters.', 422);
    return { ...review, request: { ...review.request, prompt, revision: randomUUID() }, message: 'Edits saved. Review the updated prompt before generating.' };
  }
  const paths = form.getAll('path'), roles = form.getAll('role');
  if (paths.length !== roles.length) throw new PanelError('Every image needs a role.', 422);
  const full = review.plan.fullComic;
  if (full?.basis && (
    paths[0]?.trim() !== full.basis || paths[1]?.trim() !== full.source
    || referenceSlot({ path: paths[1], role: roles[1].trim() }) !== 'full-comic'
  )) throw new PanelError('Keep Panel Basis Image and Full Comic as the first two image inputs.', 422);
  if (full && !full.basis && paths[0]?.trim() !== full.source) throw new PanelError('Keep the full comic canvas as the first image input.', 422);
  if (review.plan.request?.committedPlacement && paths[0]?.trim() !== review.plan.inputs[0].path) {
    throw new PanelError('Keep the committed placement as the first image input.', 422);
  }
  let options: unknown;
  try { options = JSON.parse(form.get('options') ?? '{}'); } catch { throw new PanelError('Generation options must be valid JSON.', 422); }
  const inputs = paths.map((path, i) => ({ path: path.trim(), role: roles[i].trim() })).filter(({ path, role }) =>
    path || (role && !(review.request.referenceSlots && (review.plan.request?.committedPlacement && review.plan.request.subject === 'scene' ? DETAIL_REFERENCE_SLOTS : full?.basis ? PANEL_REFERENCE_SLOTS : REFERENCE_SLOTS).some(slot => emptySlotRole(slot.role) === role))));
  const request = preparedPrompt(root, join(root, COMIC_SRC_DIR, job.comic), {
    prompt: form.get('prompt'), inputs, options,
    destination: review.request.destination, ...(review.request.available ? { available: review.request.available } : {}), unresolved: (form.get('unresolved') ?? '').split(/\r?\n/).map(s => s.trim()).filter(Boolean),
  }, review.plan.destination);
  if (request.inputs.length > MAX_REFERENCE_IMAGES) throw new PanelError(`Use at most ${MAX_REFERENCE_IMAGES} reference images.`, 422);
  if (review.request.referenceSlots) {
    const slots = request.inputs.map(referenceSlot);
    if (new Set(slots).size !== slots.length) throw new PanelError('Use one image per reference slot.', 422);
    request.referenceSlots = true;
  }
  if (review.request.missingReferences) request.missingReferences = review.request.missingReferences;
  return { ...review, request, message: 'Edits saved. Review the prompt and current image previews before generating.' };
}

/** Returns a staged scene for the caller to hold; other flows publish themselves. */
export async function generateCharacterPrompt(root: string, job: Job, run: ReviewRun | undefined, assertActive: () => void): Promise<StagedTemp | undefined> {
  const review = job.promptReview!;
  const dir = join(root, COMIC_SRC_DIR, job.comic);
  const { request, missing } = panelPrompt(root, review);
  if (run) job.warning = missingReferenceWarning(missing);
  let transferred = false, keepDestination = false, keepPlan = false;
  const assertCurrent = () => {
    assertActive();
    assertReviewContext(root, job, review.plan);
    assertPromptCurrent(root, dir, request);
  };
  try {
    assertCurrent();
    if (review.flow === 'full-detail' && request.options.transparent_background === true) {
      throw new Error('This request is for a transparent character layer. Choose panels again to prepare a full comic page.');
    }
    if (run) {
      const mode = review.flow === 'basic' ? 'basic' : job.kind === 'character' || review.flow === 'full-detail' ? 'reviewed' : 'direct';
      await generateReviewedImage(dir, request, async (prompt, hooks) => {
        const result = await run(prompt, `Generate ${mode} image`, hooks);
        const report = result.imageHandoff?.agentReport;
        if (report?.status === 'saved' && report.missingReferences) {
          job.warning = missingReferenceWarning([...missing, ...report.missingReferences]);
        }
        return result;
      }, assertCurrent, mode, review.flow !== 'full-detail');
    } else await recoverReviewedImage(dir, review.request, assertCurrent);
    transferred = true;
    if (review.flow === 'full-detail') {
      if (!job.fullDetailSelection) throw new Error('The full detail panel selection is missing. Choose panels again.');
      await publishFullDetail(dir, review.plan.destination, review.plan.inputs[0].path, job.fullDetailSelection, assertCurrent);
      return undefined;
    }
    if (review.flow === 'scene') {
      const target = review.plan.request!;
      const meta = await sharp(review.plan.destination).metadata();
      if (job.generated || ratioWarning(review.plan) || meta.width * target.imageHeight !== meta.height * target.imageWidth) {
        job.generated = await holdGenerated(root, job, review.plan.destination, assertCurrent);
        keepPlan = true;
        return undefined;
      }
      const staged = await finishCharacterScene(dir, job.panel! - 1, review.plan.destination, review.plan.context);
      assertCurrent();
      keepDestination = true; // The caller holds (moves) it.
      return staged;
    }
    if (isCandidateFlow(review.flow)) {
      await finishCandidate(root, job, review.flow, review.target!, review.plan.destination, assertCurrent);
      if (job.candidate && review.plan.request?.anonymousPlacements) {
        const placement = scenePlacementInputs(job.panel! - 1, review.plan.context);
        const names = new Set(placement.map(({ name }) => name));
        job.candidate.inputs = [...job.candidate.inputs.filter(({ name }) => !names.has(name)), ...placement];
      }
      return undefined;
    }
    if (review.flow === 'basic' || holdsGenerated(job)) { job.generated = await holdGenerated(root, job, review.plan.destination, assertCurrent); keepPlan = true; return undefined; }
    await publishExtraction(root, job.comic, job.panel!, job.extract!.character, review.plan.destination, assertCurrent);
    return undefined;
  } finally {
    // A held generation keeps the plan's inputs so the review can generate again (also after a failed re-generation).
    if (!keepPlan && (transferred || !reviewedSaveRecovery(dir, review.request))) {
      if (!(job.generated && (holdsGenerated(job) || review.flow === 'scene'))) cleanPromptReview(review.plan, keepDestination || !transferred);
      else if (transferred) rmSync(review.plan.destination, { force: true });
    }
  }
}
