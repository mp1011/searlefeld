import { randomUUID } from 'node:crypto';
import { readFileSync, rmSync } from 'node:fs';
import { isAbsolute, join, relative, resolve, sep } from 'node:path';
import type { CodexResult, RunHooks } from '../codex';
import { readGenerationRules, rulesBlock } from '../generationRules';
import { COMIC_SRC_DIR } from '../scaffold';
import { holdGenerated, holdsGenerated } from './characterGenerated';
import { prepareOnepass, type OnepassPlan } from './characterOnepass';
import { parseAdditions, templatePreparationPrompt, withUserInstruction } from './imageRequest';
import { generateReviewedImage, recoverReviewedImage, reviewedSaveRecovery } from '../reviewedImage';
import { assertPromptCurrent, contextDigests, panelImageCatalog, preparationPrompt, preparedPrompt, reviewContents, type PreparedPrompt } from './promptReview';
import { referenceNote, stageReference, REFERENCE_ROOT } from './referenceChoice';
import { prepareTweak } from './characterTweak';
import { prepareExtraction, publishExtraction } from './extractCharacter';
import { PanelError } from './panelEditor';
import { copyFileSync, existsSync } from 'node:fs';
import { loadPanels } from '../panels';
import { characterFileName } from '../stages/character';
import { backgroundFileName, panelPixelSize } from '../stages/background';
import { characterReference } from '../stages/character_references';
import { availablePanelImages, panelRequestFields, renderImagePrompt } from './panelRequest';
import { prepareCharacterScene, finishCharacterScene } from './characterScene';
import type { StagedTemp } from '../staged';
import type { Job } from './jobs';
import { finishCandidate, isCandidateFlow, prepareCandidatePlan, type CandidateFlow } from './candidateReview';
import { confined } from './app';
import { readStatus } from '../status';
import { readCharacterRecord, renderImageName } from './characterStore';
import { FULL_BACKGROUND_FILE } from '../stages/stitch';

/** `scene`: full-scene render held for acceptance; `candidate`: tweak of the held candidate, which stays in place until a generation succeeds. */
export interface CharacterPromptReview { plan: OnepassPlan; request: PreparedPrompt; message?: string; flow?: 'basic' | 'scene' | CandidateFlow; target?: string }
export type ReviewRun = (prompt: string, label: string, hooks?: Pick<RunHooks, 'generates' | 'reviewed'>) => Promise<CodexResult>;

/** Library sheets and added references are optional. Keep the plan's source images, masks and guides. */
export function panelPrompt(root: string, { plan, request }: CharacterPromptReview): { request: PreparedPrompt; missing: string[] } {
  const referenceRoot = join(root, REFERENCE_ROOT);
  const required = new Set(plan.inputs.filter(({ path }) => {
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
    throw new PanelError(job.basic ? 'The panel or source image changed. Generate again using the current panel.' : 'The scene, character or measurement changed. Cancel and prepare the image prompt again.', 409);
  }
}

/** Builds a direct image request from the form and the currently displayed panel or character image. */
export async function prepareBasicCharacterPrompt(root: string, job: Job): Promise<CharacterPromptReview> {
  const dir = resolve(root, COMIC_SRC_DIR, job.comic);
  const i = job.panel! - 1;
  const panel = loadPanels(readFileSync(join(dir, 'panels.json'), 'utf8')).panels[i];
  if (!panel || panel.style === 'sketch') throw new PanelError('Character generation requires a non-sketch panel.', 400);
  const backgroundName = backgroundFileName(i);
  const background = confined(dir, backgroundName);
  if (!background) throw new PanelError('Generate a background first.', 409);

  let currentName = characterFileName(i);
  const watched = ['panels.json', 'status.json', backgroundName];
  if (job.onepass) {
    const index = job.onepass.character;
    const entry = readCharacterRecord(dir, i, panel.characters.length).characters[index];
    if (entry.stage !== 'render') throw new PanelError('Send the character back to Render first.', 409);
    currentName = renderImageName(dir, i, panel.characters[index].character, entry.image);
    watched.push(`${String(i).padStart(2, '0')}_character.json`);
  } else if (!readStatus(dir).accepted?.['4']?.includes(i)) {
    throw new PanelError('Approve the background before generating characters.', 409);
  }
  watched.push(currentName);

  const target = confined(dir, currentName);
  const previous = job.basic?.context ? target : undefined;
  if (job.basic?.context && !previous) throw new PanelError('Generate an image before using it as context.', 409);
  const text = job.onepass?.tweak ?? job.instructions ?? '';
  if (job.onepass && existsSync(join(dir, FULL_BACKGROUND_FILE))) {
    const plan = await prepareOnepass(root, job.comic, job.panel!, job.onepass.character, text, previous ? { current: previous } : undefined, true);
    try {
      const request = preparedPrompt(root, dir, { prompt: plan.prompt, inputs: plan.inputs, destination: plan.destination, options: {}, unresolved: [] }, plan.destination);
      assertReviewContext(root, job, plan);
      return { flow: 'basic', plan, request, target: plan.fullComic?.source };
    } catch (error) { cleanPromptReview(plan); throw error; }
  }
  const { width, height } = panelPixelSize(panel);
  const prompt = previous
    ? `Modify the image "${previous}" with the following changes: ${text}. If you need to reposition a character, refer to "${background}" to see what was behind the character. The new image should be ${width} x ${height}.`
    : `Create a ${width} x ${height} image, based on "${background}", with the following additions: ${text}`.trimEnd();
  const inputs = [
    ...(previous ? [{ path: previous, role: 'image to modify' }] : []),
    { path: background, role: 'panel background' },
  ];
  const destination = join(dir, `${randomUUID()}.basic.png`);
  const plan = { prompt, destination, inputs, temporaryInputs: [], context: contextDigests(dir, watched) };
  const request = preparedPrompt(root, dir, { prompt, inputs, destination, options: {}, unresolved: [] }, destination);
  return { flow: 'basic', plan, request, ...(target ? { target } : {}) };
}

/** Edit target is a retained copy of the held candidate; the held file itself is only replaced after a successful reviewed generation. */
function prepareCandidateTweak(root: string, job: Job, target: string, text: string): OnepassPlan {
  const dir = join(root, COMIC_SRC_DIR, job.comic), i = job.panel! - 1;
  const copy = join(dir, `${randomUUID()}.candidate-input.png`), destination = join(dir, `${randomUUID()}.candidate-tweak.png`);
  copyFileSync(target, copy);
  try {
    const published = join(dir, characterFileName(i)), background = join(dir, backgroundFileName(i));
    const inputs: OnepassPlan['inputs'] = [{ path: copy, role: 'previous image' }];
    if (existsSync(published)) inputs.push({ path: published, role: 'approved scene (currently published)' });
    if (existsSync(background)) inputs.push({ path: background, role: 'background' });
    const panel = loadPanels(readFileSync(join(dir, 'panels.json'), 'utf8')).panels[i];
    for (const c of panel?.characters ?? []) {
      const sheet = c.character.trim() ? characterReference(c.character)?.sheet : undefined;
      const path = sheet && join(root, 'agent_docs/comic_notes/reference_images', sheet);
    if (path && !inputs.some(x => x.path === path)) inputs.push({ path, role: `identity reference: ${c.character}` });
    }
    const request = panelRequestFields(dir, job.panel!, 'tweak', 'scene', text);
    const relative = (path: string) => path.slice(dir.length + 1);
    return { prompt: renderImagePrompt(request), request, available: availablePanelImages(dir, inputs), destination, temporaryInputs: [copy], inputs, context: contextDigests(dir, ['panels.json', 'status.json', backgroundFileName(i), characterFileName(i), relative(target)]) };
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
    if (plan.request) {
      // Explicit repo-relative library paths belong in the review even if preparation only restates the instruction.
      const references = /(?<![\w./\\])agent_docs[/\\]comic_notes[/\\]reference_images[/\\]([^"'<>|`\r\n]+?\.(?:png|jpe?g|webp|gif))(?=$|[\s"'`),.;!?])/gi;
      for (const [, file] of plan.request.userInstruction.matchAll(references)) {
        const segments = file.split(/[/\\]/);
        if (segments.includes('..')) continue;
        const path = join(root, REFERENCE_ROOT, ...segments);
        if (!plan.inputs.some(input => relative(input.path, path) === '')) plan.inputs.push({ path, role: 'visual reference from user instruction' });
      }
      const available = plan.available ?? [];
      const additions = await runTemplatePreparation(root, dir, plan, available, output, run);
      assertReviewContext(root, job, plan);
      const moved = available.filter(a => additions.attach.includes(a.path)), rest = available.filter(a => !additions.attach.includes(a.path));
      const attach = [...plan.inputs, ...moved];
      const prompt = withUserInstruction(plan.prompt, additions.userInstruction);
      const request = preparedPrompt(root, dir, { prompt, inputs: attach, available: rest, options: {}, destination: plan.destination, unresolved: additions.unresolved }, plan.destination);
      if (additions.missingReferences?.length) request.missingReferences = additions.missingReferences;
      return { plan, request, ...(flow ? { flow, ...(candidate ? { target: candidate.path } : {}) } : {}) };
    }
    const rules = readGenerationRules(dir);
    const instructions = `Read the visual reference guidance at ${join(root, 'agent_docs/03_image_gen.md')} and resolve its applicable references into this request.\n\n`
      + plan.prompt + referenceNote(root, dir, job.kind, job.panel) + (rules ? rulesBlock(rules) : '');
    const result = await run(preparationPrompt(instructions, plan.destination, output, panelImageCatalog(dir), plan.inputs), 'Prepare image prompt');
    if (result.exitCode !== 0) throw new Error(`Prompt preparation failed (exit ${result.exitCode}): ${result.output}`);
    const request = preparedPrompt(root, dir, JSON.parse(readFileSync(output, 'utf8')), plan.destination);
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
  const paths = form.getAll('path'), roles = form.getAll('role');
  if (paths.length !== roles.length) throw new PanelError('Every image needs a role.', 422);
  if (review.plan.fullComic && paths[0]?.trim() !== review.plan.fullComic.source) throw new PanelError('Keep the full comic canvas as the first image input.', 422);
  let options: unknown;
  try { options = JSON.parse(form.get('options') ?? '{}'); } catch { throw new PanelError('Generation options must be valid JSON.', 422); }
  const request = preparedPrompt(root, join(root, COMIC_SRC_DIR, job.comic), {
    prompt: form.get('prompt'), inputs: paths.map((path, i) => ({ path: path.trim(), role: roles[i].trim() })).filter(i => i.path || i.role), options,
    destination: review.request.destination, ...(review.request.available ? { available: review.request.available } : {}), unresolved: (form.get('unresolved') ?? '').split(/\r?\n/).map(s => s.trim()).filter(Boolean),
  }, review.plan.destination);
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
    if (run) {
      const mode = review.flow === 'basic' ? 'basic' : job.kind === 'character' ? 'reviewed' : 'direct';
      await generateReviewedImage(dir, request, async (prompt, hooks) => {
        const result = await run(prompt, `Generate ${mode} image`, hooks);
        const report = result.imageHandoff?.agentReport;
        if (report?.status === 'saved' && report.missingReferences) {
          job.warning = missingReferenceWarning([...missing, ...report.missingReferences]);
        }
        return result;
      }, assertCurrent, mode, true);
    } else await recoverReviewedImage(dir, review.request, assertCurrent);
    transferred = true;
    if (review.flow === 'scene') {
      const staged = await finishCharacterScene(join(root, COMIC_SRC_DIR, job.comic), job.panel! - 1, review.plan.destination);
      assertCurrent();
      keepDestination = true; // The caller holds (moves) it.
      return staged;
    }
    if (isCandidateFlow(review.flow)) {
      await finishCandidate(root, job, review.flow, review.target!, review.plan.destination, assertCurrent);
      return undefined;
    }
    if (review.flow === 'basic' || holdsGenerated(job)) { job.generated = await holdGenerated(root, job, review.plan.destination, assertCurrent); keepPlan = true; return undefined; }
    await publishExtraction(root, job.comic, job.panel!, job.extract!.character, review.plan.destination, assertCurrent);
    return undefined;
  } finally {
    // A held generation keeps the plan's inputs so the review can generate again (also after a failed re-generation).
    if (!keepPlan && (transferred || !reviewedSaveRecovery(dir, review.request))) {
      if (!(job.generated && holdsGenerated(job))) cleanPromptReview(review.plan, keepDestination || !transferred);
      else if (transferred) rmSync(review.plan.destination, { force: true });
    }
  }
}
