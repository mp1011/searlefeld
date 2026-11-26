import { randomUUID } from 'node:crypto';
import { lstatSync, mkdirSync, readFileSync, rmSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import type { Codex } from './codex';
import { writeFileAtomic } from './fsutil';
import { discardReviewedSave, generateReviewedImage, recoverReviewedImage, reviewedSaveRecovery } from './reviewedImage';
import { PanelError } from './editor/panelEditor';
import { parseAdditions, renderImagePrompt, templatePreparationPrompt, withUserInstruction, type ImageRequestFields } from './editor/imageRequest';
import { availablePanelImages } from './editor/panelRequest';
import {
  assertPromptCurrent, contextDigests, preparedPrompt, promptReviewView,
  type PreparedPrompt, type PromptInput,
} from './editor/promptReview';

/**
 * Command-line image review. A CLI image operation is first *prepared* (an agent resolves the full prompt and
 * ordered inputs without generating), the request is persisted in `<comic>/cli-review/<key>.json` so the existing
 * browser review surface can show it, and only an explicit submission launches generation. Pending reviews
 * survive terminal exit and restarts and never submit themselves.
 */
export const CLI_REVIEW_DIR = 'cli-review';
const KEY = /^[a-z]+-\d{2,}$/;

export interface CliPending {
  key: string;
  title: string;
  request: PreparedPrompt;
  /** Digests of the source files the preparation depended on; a change discards the pending review. */
  context: Record<string, string | null>;
  /** Working copies owned by this review, removed when it completes or is cancelled. */
  temporaryInputs: string[];
  submittedRevision?: string;
  message?: string;
  /** Comic-relative published file this review will replace after validation (informational; fixed for the review's life). */
  target?: string;
}

export interface CliOperation {
  key: string;
  title: string;
  destination: string;
  /** Template fields; the shared renderer produces the prompt and preparation only restates the user instruction. */
  request?: ImageRequestFields;
  inputs: Pick<PromptInput, 'path' | 'role'>[];
  temporaryInputs: string[];
  /** Comic-relative files whose change makes a prepared request stale. */
  contextFiles: string[];
  /** A request already fully specified by an interactive preparation session; skips the preparation agent (no `request` needed). */
  prepared?: { prompt: string; options: Record<string, string | number | boolean> };
  target?: string;
}

export type CliOutcome =
  | { status: 'generated'; destination: string; assertCurrent: () => void; complete: () => void }
  | { status: 'pending' | 'cancelled' | 'failed'; message: string };

export interface CliReviewContext { comicDir: string; codex: Codex; ask: (question: string) => Promise<string>; log: (message: string) => void }

const repoRootOf = (comicDir: string) => dirname(dirname(comicDir));
const pendingPath = (comicDir: string, key: string) => join(comicDir, CLI_REVIEW_DIR, `${key}.json`);

export function readPending(comicDir: string, key: string): CliPending | undefined {
  try { return JSON.parse(readFileSync(pendingPath(comicDir, key), 'utf8')); } catch { return undefined; }
}
const writePending = (comicDir: string, pending: CliPending) => {
  mkdirSync(join(comicDir, CLI_REVIEW_DIR), { recursive: true });
  writeFileAtomic(pendingPath(comicDir, pending.key), JSON.stringify(pending, null, 2) + '\n');
};

/** Removes the pending record, its working copies and any partial output. Published artwork is never touched. */
export function discardPending(comicDir: string, key: string): void {
  const pending = readPending(comicDir, key);
  rmSync(pendingPath(comicDir, key), { force: true });
  if (!pending) return;
  discardReviewedSave(comicDir, pending.request);
  for (const path of [...pending.temporaryInputs, pending.request.destination]) {
    if (!lstatSync(path, { throwIfNoEntry: false })?.isDirectory()) rmSync(path, { force: true });
  }
}

export const cliReviewUrl = (comic: string, key: string): string =>
  `http://127.0.0.1:${process.env.COMIC_EDITOR_PORT || 4310}/cli-review/${encodeURIComponent(comic)}/${encodeURIComponent(key)}`;

const isStale = (comicDir: string, pending: CliPending) =>
  JSON.stringify(contextDigests(comicDir, Object.keys(pending.context))) !== JSON.stringify(pending.context);

function adopt(ctx: CliReviewContext, op: CliOperation): CliPending {
  const request = preparedPrompt(repoRootOf(ctx.comicDir), ctx.comicDir, {
    prompt: op.prepared!.prompt, inputs: op.inputs, available: [], options: op.prepared!.options, destination: op.destination, unresolved: [],
  }, op.destination);
  const pending: CliPending = { key: op.key, title: op.title, request, temporaryInputs: op.temporaryInputs, context: contextDigests(ctx.comicDir, op.contextFiles), target: op.target };
  writePending(ctx.comicDir, pending);
  return pending;
}

async function prepare(ctx: CliReviewContext, op: CliOperation): Promise<CliPending> {
  if (op.prepared) return adopt(ctx, op);
  const root = repoRootOf(ctx.comicDir), output = join(ctx.comicDir, `${randomUUID()}.prepared-request.json`);
  const cleanup = () => { for (const path of [...op.temporaryInputs, op.destination]) rmSync(path, { force: true }); };
  try {
    const fields = op.request!, rendered = renderImagePrompt(fields);
    const available = availablePanelImages(ctx.comicDir, op.inputs);
    const catalog = available.map(a => ({ panel: Number(/^(\d+)_/.exec(basename(a.path))?.[1] ?? -1) + 1, path: a.path }));
    // Preparation carries no `generates` hook: it must never produce an image.
    const result = await ctx.codex.runNonInteractive(ctx.comicDir, templatePreparationPrompt(fields, rendered, op.inputs, catalog, output));
    if (result.exitCode !== 0) throw new Error(`Prompt preparation failed (exit ${result.exitCode}): ${result.output}`);
    const additions = parseAdditions(JSON.parse(readFileSync(output, 'utf8')), available.map(a => a.path));
    const moved = available.filter(a => additions.attach.includes(a.path)), rest = available.filter(a => !additions.attach.includes(a.path));
    const prompt = withUserInstruction(rendered, additions.userInstruction.trim() ? additions.userInstruction : fields.userInstruction);
    const request = preparedPrompt(root, ctx.comicDir, {
      prompt, inputs: [...op.inputs, ...moved], available: rest, options: {}, destination: op.destination, unresolved: additions.unresolved,
    }, op.destination);
    const pending: CliPending = {
      key: op.key, title: op.title, request, temporaryInputs: op.temporaryInputs,
      context: contextDigests(ctx.comicDir, op.contextFiles), target: op.target,
    };
    writePending(ctx.comicDir, pending);
    return pending;
  } catch (error) { cleanup(); throw error; }
  finally { rmSync(output, { force: true }); }
}

/** Re-reads the inputs so edited/replaced files get new digests and therefore a new revision. */
function refresh(comicDir: string, pending: CliPending): CliPending {
  const { request } = pending;
  const next = preparedPrompt(repoRootOf(comicDir), comicDir, {
    prompt: request.prompt, inputs: request.inputs.map(({ path, role }) => ({ path, role })), available: request.available?.map(({ path, role }) => ({ path, role })), options: request.options,
    destination: request.destination, unresolved: request.unresolved,
  }, request.destination);
  return { ...pending, request: next };
}

function showReview(ctx: CliReviewContext, pending: CliPending): void {
  const comic = basename(ctx.comicDir);
  ctx.log(pending.submittedRevision === pending.request.revision
    ? `Review required: ${pending.title}. This revision was already submitted.`
    : `Review required: ${pending.title}. This revision is ready for review.`);
  if (pending.target) ctx.log(`  will replace (after validation, keeping the previous image): ${pending.target}`);
  pending.request.inputs.forEach((input, i) => ctx.log(`  input ${i + 1}: ${input.role} — ${input.path}${input.error ? ` (${input.error})` : ''}`));
  if (pending.request.unresolved.length) ctx.log(`  unresolved: ${pending.request.unresolved.join('; ')}`);
  if (pending.message) ctx.log(pending.message);
  ctx.log(`  Review the prompt and image previews in the browser: ${cliReviewUrl(comic, pending.key)}`);
  ctx.log('  Start the editor yourself if it is not running (npm run comic:editor); this CLI never starts a server. Edits saved there change the revision and need a fresh confirmation here.');
  ctx.log(`  The request is saved in ${join(CLI_REVIEW_DIR, `${pending.key}.json`)}; rerun the CLI for this comic to resume it.`);
}

/**
 * Prepares (or resumes) the review for one operation and, after explicit submission, runs generation with exactly the
 * reviewed request. Returns a readable PNG for the caller's flow-specific checks and publication, then `complete()`.
 */
export async function reviewAndGenerate(ctx: CliReviewContext, build: () => Promise<CliOperation | undefined>, key: string): Promise<CliOutcome> {
  if (!KEY.test(key)) throw new Error(`Invalid review key ${key}`);
  let pending = readPending(ctx.comicDir, key);
  if (pending && !pending.request.available) {
    discardPending(ctx.comicDir, key);
    return { status: 'pending', message: `The pending review "${pending.title}" was saved in an older prompt format and was discarded. Run it again to prepare a new request.` };
  }
  if (pending && isStale(ctx.comicDir, pending)) {
    ctx.log(`The sources of the pending review "${pending.title}" changed; it was discarded and will be prepared again.`);
    discardPending(ctx.comicDir, key);
    pending = undefined;
  }
  if (pending) ctx.log(`Resuming pending review: ${pending.title}.`);
  else {
    const op = await build();
    if (!op) return { status: 'cancelled', message: 'Nothing to review.' };
    try { pending = await prepare(ctx, op); } catch (error) { return { status: 'failed', message: (error as Error).message }; }
  }
  for (;;) {
    showReview(ctx, pending);
    const shown = pending.request.revision;
    const recovery = pending.submittedRevision === shown ? reviewedSaveRecovery(ctx.comicDir, pending.request) : undefined;
    if (recovery) {
      if (recovery.failure) ctx.log(recovery.failure);
      ctx.log(`  PNG validation: ${recovery.validation}. Save: ${recovery.save}.${recovery.available ? '' : ' The retained image is no longer accessible.'}`);
    }
    const choice = recovery?.available ? 'r = retry image save' : recovery ? 'retained output unavailable' : `y = submit revision ${shown.slice(0, 8)}`;
    const question = recovery?.available ? 'Retry the image save?' : recovery ? 'Discard the pending save?' : 'Submit this request for generation?';
    const answer = (await ctx.ask(`${question} (${choice}, c = cancel and discard, anything else = leave pending) `)).trim().toLowerCase();
    const current = readPending(ctx.comicDir, key);
    if (!current) return { status: 'cancelled', message: 'The review was cancelled in the browser.' };
    pending = current;
    const retrySave = answer === 'r' && !!recovery?.available;
    if (!retrySave && !answer.startsWith('c') && (!answer.startsWith('y') || recovery)) return { status: 'pending', message: `Review left pending (${key}); rerun to resume.` };
    if (pending.request.revision !== shown) { ctx.log('The request was edited since you reviewed it; review the new revision.'); continue; }
    if (answer.startsWith('c')) { discardPending(ctx.comicDir, key); return { status: 'cancelled', message: 'Review cancelled; existing artwork is unchanged.' }; }
    if (isStale(ctx.comicDir, pending)) {
      discardPending(ctx.comicDir, key);
      return { status: 'pending', message: 'The sources changed; the pending review was discarded. Run it again to prepare a new request.' };
    }
    if (pending.request.unresolved.length) return { status: 'pending', message: 'Resolve the reference questions in the browser review and save before submitting.' };
    try { assertPromptCurrent(repoRootOf(ctx.comicDir), ctx.comicDir, pending.request); }
    catch (error) {
      if (!(error instanceof PanelError)) throw error;
      if (retrySave) return { status: 'failed', message: error.message };
      pending = refresh(ctx.comicDir, pending);
      pending.message = error.message;
      writePending(ctx.comicDir, pending);
      ctx.log(`${error.message} Inputs were refreshed; review the new revision.`);
      continue;
    }
    const { request } = pending;
    if (!retrySave && pending.submittedRevision === request.revision) return { status: 'failed', message: 'This revision was already submitted. Save a new review before generating again.' };
    const submitted = { ...pending, submittedRevision: request.revision };
    const assertCurrent = () => {
      if (readPending(ctx.comicDir, key)?.request.revision !== request.revision || isStale(ctx.comicDir, submitted)) throw new Error('The review or its sources changed during generation. Reopen the current review.');
      assertPromptCurrent(repoRootOf(ctx.comicDir), ctx.comicDir, request);
    };
    try {
      if (retrySave) await recoverReviewedImage(ctx.comicDir, request, assertCurrent);
      else await generateReviewedImage(ctx.comicDir, request, (prompt, hooks) => {
        assertCurrent();
        writePending(ctx.comicDir, submitted);
        return ctx.codex.runNonInteractive(ctx.comicDir, prompt, hooks);
      }, assertCurrent);
    } catch (error) { return { status: 'failed', message: (error as Error).message }; }
    return { status: 'generated', destination: request.destination, assertCurrent, complete: () => {
      if (readPending(ctx.comicDir, key)?.request.revision === request.revision) discardPending(ctx.comicDir, key);
    } };
  }
}

// ---- Browser review surface (served by the editor; submission always happens in the terminal) ----

function pendingFor(root: string, comic: string, key: string): { dir: string; pending?: CliPending } {
  if (!KEY.test(key) || !/^[\w.-]+$/.test(comic) || comic.includes('..')) throw new PanelError('Unknown review.', 404);
  const dir = join(root, 'comic_src', comic);
  return { dir, pending: readPending(dir, key) };
}

export function cliReviewView(root: string, comic: string, key: string): string {
  const { dir, pending } = pendingFor(root, comic, key);
  if (!pending) return '<h2>No pending review</h2><p>This image request was submitted, cancelled or never prepared.</p>';
  const action = `/cli-review/${encodeURIComponent(comic)}/${encodeURIComponent(key)}`;
  const recovery = pending.submittedRevision === pending.request.revision ? reviewedSaveRecovery(dir, pending.request) : undefined;
  const message = recovery ? [recovery.failure, recovery.available ? 'Return to the terminal and choose r to retry the image save.' : 'The retained image is no longer accessible.'].filter(Boolean).join(' ') : pending.message;
  return promptReviewView(pending.request, comic, root, dir, message, { action, submit: false });
}

export function saveCliReview(root: string, comic: string, key: string, form: URLSearchParams): void {
  const { dir, pending } = pendingFor(root, comic, key);
  if (!pending || pending.request.revision !== form.get('revision')) throw new PanelError('This review is stale. Reopen the current review.', 409);
  if (JSON.stringify(contextDigests(dir, Object.keys(pending.context))) !== JSON.stringify(pending.context)) throw new PanelError('The scene or inputs changed. Rerun the CLI to prepare the request again.', 409);
  const paths = form.getAll('path'), roles = form.getAll('role');
  if (paths.length !== roles.length) throw new PanelError('Every image needs a role.', 422);
  let options: unknown;
  try { options = JSON.parse(form.get('options') ?? '{}'); } catch { throw new PanelError('Generation options must be valid JSON.', 422); }
  const request = preparedPrompt(root, dir, {
    prompt: form.get('prompt'), inputs: paths.map((path, i) => ({ path: path.trim(), role: roles[i].trim() })).filter(i => i.path || i.role), options,
    destination: pending.request.destination, available: pending.request.available, unresolved: (form.get('unresolved') ?? '').split(/\r?\n/).map(s => s.trim()).filter(Boolean),
  }, pending.request.destination);
  writePending(dir, { ...pending, request, message: 'Edits saved. Return to the terminal and confirm the new revision to generate.' });
  if (request.revision !== pending.request.revision) discardReviewedSave(dir, pending.request);
}

export function cancelCliReview(root: string, comic: string, key: string, revision: string): void {
  const { dir, pending } = pendingFor(root, comic, key);
  if (!pending || pending.request.revision !== revision) throw new PanelError('This review is stale. Reopen the current review.', 409);
  discardPending(dir, key);
}
