import { createHash, randomUUID } from 'node:crypto';
import { closeSync, lstatSync, mkdirSync, openSync, readFileSync, realpathSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import sharp from 'sharp';
import { imageHandoffInstructions, reviewedImageFailure, type CodexResult, type ImageHandoff, type RunHooks } from './codex';
import type { PreparedPrompt } from './editor/promptReview';
import { writeFileAtomic } from './fsutil';

type ImageRun = (prompt: string, hooks: Required<Pick<RunHooks, 'generates' | 'reviewed'>>) => Promise<CodexResult>;
type Evidence = {
  revision: string;
  stagePath: string;
  destination: string;
  exitCode?: number;
  handoff?: ImageHandoff;
  outcome: 'interrupted' | 'launch-failed' | 'missing-output' | 'handoff-failed' | 'read-failed' | 'invalid-png' | 'stale' | 'save-failed' | 'transferred' | 'discarded';
  validation: 'not-run' | 'invalid' | 'valid';
  save: 'not-run' | 'failed' | 'transferred';
  retained?: { source: 'stage' | 'artifact'; digest: string };
  recoveryAttempts?: number;
  failure?: string;
};

const PNG_SIGNATURE = Buffer.from('89504e470d0a1a0a', 'hex');
const PNG_END = Buffer.from('0000000049454e44ae426082', 'hex');
const errorCode = (error: unknown) => (error as NodeJS.ErrnoException).code;
const digest = (bytes: Buffer | string) => createHash('sha256').update(bytes).digest('hex');

function stagingPaths(workDir: string, request: PreparedPrompt) {
  const parent = resolve(workDir, 'logs', 'reviewed-images');
  const dir = join(parent, digest(request.revision));
  return { parent, dir, stagePath: join(dir, `staged-${basename(request.destination)}`), journal: join(dir, 'result.json') };
}

const record = (journal: string, evidence: Evidence) => writeFileAtomic(journal, JSON.stringify(evidence, null, 2) + '\n');

function readEvidence(workDir: string, request: PreparedPrompt): Evidence | undefined {
  const { stagePath, journal } = stagingPaths(workDir, request);
  try {
    const evidence = JSON.parse(readFileSync(journal, 'utf8')) as Evidence;
    if (evidence.revision === request.revision && evidence.destination === request.destination && evidence.stagePath === stagePath) return evidence;
  } catch { /* An absent or unreadable journal provides no recovery reference. */ }
}

function inDirectory(directory: string, path: string): boolean {
  const rel = relative(directory, path);
  return !!rel && !isAbsolute(rel) && rel !== '..' && !rel.startsWith(`..${sep}`);
}

/** The built-in CLI tool saves local PNGs under generated_images/<exec thread id>/. */
function reportedArtifact(evidence: Evidence): string | undefined {
  const { handoff } = evidence;
  const report = handoff?.agentReport;
  if (handoff?.method !== 'agent-copy-local-png' || handoff.revision !== evidence.revision
    || !handoff.threadId || !/^[\da-f-]{36}$/i.test(handoff.threadId)
    || (report?.status !== 'saved' && report?.status !== 'save_failed')
    || !report.artifactPath || !isAbsolute(report.artifactPath) || !/\.png$/i.test(report.artifactPath)) return;
  const root = resolve(process.env.CODEX_HOME || join(homedir(), '.codex'), 'generated_images');
  const thread = join(root, handoff.threadId);
  try {
    if (!inDirectory(thread, report.artifactPath) || !lstatSync(report.artifactPath).isFile()) return;
    const realThread = realpathSync(thread), realArtifact = realpathSync(report.artifactPath);
    if (relative(join(realpathSync(root), handoff.threadId), realThread) || !inDirectory(realThread, realArtifact)) return;
    return realArtifact;
  } catch { /* The tool may have expired or moved its artifact. */ }
}

function retainedPath(evidence: Evidence): string | undefined {
  if (evidence.retained?.source === 'artifact') return reportedArtifact(evidence);
  if (evidence.retained?.source !== 'stage') return;
  try { if (lstatSync(evidence.stagePath).isFile()) return evidence.stagePath; } catch { /* Missing staging copy. */ }
}

export function reviewedSaveRecovery(workDir: string, request: PreparedPrompt) {
  const evidence = readEvidence(workDir, request);
  if (evidence?.retained) return { available: !!retainedPath(evidence), validation: evidence.validation, save: evidence.save, failure: evidence.failure };
}

function removeStage(path: string): void {
  try {
    const stat = lstatSync(path);
    if (stat.isFile() || stat.isSymbolicLink()) rmSync(path);
  } catch { /* The file may already be gone or the filesystem may be unavailable. */ }
}

/** Keep the revision reservation and diagnostics, removing only the application's staged file. */
export function discardReviewedSave(workDir: string, request: PreparedPrompt): void {
  const evidence = readEvidence(workDir, request);
  if (!evidence?.retained) return;
  const { journal } = stagingPaths(workDir, request);
  delete evidence.retained;
  evidence.outcome = 'discarded';
  record(journal, evidence);
  removeStage(evidence.stagePath);
}

/** Pixel decoding checks IDAT data as well as the header. Keep the original encoded bytes for transfer. */
async function isReadablePng(bytes: Buffer): Promise<boolean> {
  if (!bytes.subarray(0, 8).equals(PNG_SIGNATURE) || !bytes.subarray(-12).equals(PNG_END)) return false;
  try {
    await sharp(bytes, { failOn: 'warning' }).stats();
    return true;
  } catch { return false; }
}

function readStagedFile(path: string): Buffer {
  if (!lstatSync(path).isFile()) throw new Error('Staging output must be a regular file.');
  return readFileSync(path);
}

/** Rules verdicts only inspect readable staged images. */
export async function hasReadablePng(path: string): Promise<boolean> {
  try { return await isReadablePng(readStagedFile(path)); } catch { return false; }
}

function transfer(destination: string, bytes: Buffer): void {
  const temporary = join(dirname(destination), `.reviewed-${randomUUID()}.tmp`);
  const file = openSync(temporary, 'wx', 0o600);
  try {
    try { writeFileSync(file, bytes); } finally { closeSync(file); }
    renameSync(temporary, destination);
  } finally {
    try { rmSync(temporary, { force: true }); } catch { /* Preserve the original transfer error. */ }
  }
}

function saveValidated(evidence: Evidence, bytes: Buffer): void {
  evidence.outcome = 'save-failed';
  evidence.save = 'failed';
  try { transfer(evidence.destination, bytes); }
  catch {
    evidence.failure = `Could not transfer the validated PNG. Check write access to ${evidence.destination}. The source PNG was retained.`;
    throw new Error(evidence.failure);
  }
  evidence.outcome = 'transferred';
  evidence.save = 'transferred';
  delete evidence.failure;
  delete evidence.retained;
}

/** Repeat only the local save. Recheck request ownership after decoding and before transfer. */
export async function recoverReviewedImage(workDir: string, request: PreparedPrompt, assertCurrent: () => void): Promise<void> {
  assertCurrent();
  const evidence = readEvidence(workDir, request);
  if (!evidence?.retained) throw new Error('This reviewed image has no pending save.');
  const path = retainedPath(evidence);
  if (!path) throw new Error('The retained image is no longer accessible.');
  const { journal, dir } = stagingPaths(workDir, request);
  let bytes: Buffer;
  try { bytes = readStagedFile(path); } catch { throw new Error('Could not read the retained PNG. Check access to the original artifact.'); }
  const valid = digest(bytes) === evidence.retained.digest && await isReadablePng(bytes);
  // Acquire the lock only for the synchronous transfer and journal update, after the slow decode.
  const lock = join(dir, 'saving.lock');
  let fd: number;
  try { fd = openSync(lock, 'wx'); }
  catch { throw new Error('The retained image save is already in progress, or its staging folder is not writable.'); }
  try {
    assertCurrent();
    const latest = readEvidence(workDir, request);
    if (!latest?.retained || latest.recoveryAttempts !== evidence.recoveryAttempts) throw new Error('This reviewed image save was already handled.');
    evidence.recoveryAttempts = (evidence.recoveryAttempts ?? 0) + 1;
    if (!valid) {
      evidence.validation = 'invalid';
      evidence.failure = 'The retained PNG changed or is invalid.';
      record(journal, evidence);
      throw new Error(evidence.failure);
    }
    evidence.validation = 'valid';
    try { saveValidated(evidence, bytes); } finally { record(journal, evidence); }
    removeStage(evidence.stagePath);
  } finally {
    closeSync(fd);
    rmSync(lock, { force: true });
  }
}

type GenerationMode = 'reviewed' | 'basic' | 'direct';
export const MAX_REFERENCE_IMAGES = 5;

export function generationPrompt(request: PreparedPrompt, destination = request.destination, mode: GenerationMode = 'reviewed', allowMissingReferences = false): string {
  if (request.inputs.length > MAX_REFERENCE_IMAGES) throw new Error(`Use at most ${MAX_REFERENCE_IMAGES} reference images per generation.`);
  const missingPolicy = 'If the prompt mentions a supplemental reference that is absent from the approved attachments, proceed with the supplied images and written instructions. Use only the approved attachments for the image call.';
  if (mode === 'reviewed' && request.available) return [
    'GENERATE REVIEWED IMAGE. The user explicitly approved the request below. Invoke your existing image-generation tool using the prompt string verbatim, attaching every image in "attach" and using the options as given. Do not reinterpret, expand, or append visual instructions, and do not use a different AI/provider. Do not run another image call or a repair automatically.',
    'The "available" images are finished panels. Open one only if you need it to follow the prompt.',
    allowMissingReferences ? missingPolicy : 'If you need an image that is not in "attach", stop and report which one so the request can be reviewed again; do not add it yourself.',
    imageHandoffInstructions(!allowMissingReferences, allowMissingReferences),
    JSON.stringify({ prompt: request.prompt, attach: request.inputs.map(({ path, role }) => ({ path, role })), available: request.available.map(({ path, role }) => ({ path, role })), options: request.options, destination }, null, 2),
  ].join('\n\n');
  if (mode === 'direct') return [
    'GENERATE IMAGE. Invoke your existing image-generation tool once with the prompt string verbatim, exactly the ordered image inputs, and the supplied options. If these values cannot be used, stop and report the problem.',
    ...(allowMissingReferences ? [missingPolicy] : []),
    imageHandoffInstructions(!allowMissingReferences, allowMissingReferences),
    JSON.stringify({ prompt: request.prompt, inputs: request.inputs.map(({ path, role }) => ({ path, role })), options: request.options, destination }, null, 2),
  ].join('\n\n');
  return [
    mode === 'basic'
      ? 'GENERATE BASIC IMAGE. Invoke your existing image-generation tool once with the prompt string verbatim, the listed image inputs and the supplied options. '
        + (request.referenceSlots ? 'Use exactly the listed attachments. Images named in a reference sheet’s tile legend are already supplied. ' : `Attach any additional reference images explicitly supplied by path in the prompt. Use at most ${MAX_REFERENCE_IMAGES} attachments total, including the listed inputs. `)
        + 'Proceed with the supplied images even if the prompt mentions a reference without giving its path. Skip reference review and lookup. Use only the supplied images and instructions.'
      : 'GENERATE REVIEWED IMAGE. The user explicitly approved the request below. Invoke your existing image-generation tool using the prompt string verbatim and exactly the ordered image inputs and options. Do not reinterpret, expand, append visual instructions, select extra references, or use a different AI/provider. Do not run another image call or a repair automatically. If these values cannot be used, stop and report the problem for renewed review.',
    ...(allowMissingReferences && mode === 'reviewed' ? [missingPolicy] : []),
    imageHandoffInstructions(mode === 'reviewed' && !allowMissingReferences, allowMissingReferences),
    JSON.stringify({ prompt: request.prompt, inputs: request.inputs.map(({ path, role }) => ({ path, role })), options: request.options, destination }, null, 2),
  ].join('\n\n');
}

/** Reserve one launch per revision, then deliver the validated bytes to the existing flow's scratch path. */
export async function generateReviewedImage(workDir: string, request: PreparedPrompt, run: ImageRun, assertCurrent: () => void, mode: GenerationMode = 'reviewed', allowMissingReferences = false): Promise<void> {
  const { revision, destination } = request;
  const { parent, dir, stagePath, journal } = stagingPaths(workDir, request);
  const prompt = generationPrompt(request, stagePath, mode, allowMissingReferences);
  try {
    mkdirSync(parent, { recursive: true });
    mkdirSync(dir, { mode: 0o700 });
  } catch (error) {
    if (errorCode(error) === 'EEXIST') throw new Error('This revision was already submitted. Save a new review before generating again.');
    throw new Error(`Could not create the image staging folder. Check write access to ${parent}.`);
  }

  const evidence: Evidence = { revision, stagePath, destination, outcome: 'interrupted', validation: 'not-run', save: 'not-run' };
  // Leave a revision marker even if the process shuts down before it can report a final result.
  record(journal, evidence);
  try {
    evidence.outcome = 'launch-failed';
    const result = await run(prompt, { generates: stagePath, reviewed: revision });
    evidence.exitCode = result.exitCode;
    evidence.handoff = result.imageHandoff;
    const handoffFailure = result.imageHandoff && result.imageHandoff.revision !== revision
      ? 'The image handoff identifies a different reviewed revision.' : reviewedImageFailure(result);
    if (handoffFailure) {
      const report = result.imageHandoff?.agentReport?.status;
      evidence.outcome = !result.imageHandoff?.destinationPresent && (!report || report === 'unknown' || report === 'saved')
        ? 'missing-output' : 'handoff-failed';
      assertCurrent();
      evidence.failure = handoffFailure;
      if (report === 'saved' && result.imageHandoff?.revision === revision && result.imageHandoff.destinationPresent) {
        // A nonzero exit after a reported copy still leaves a candidate for explicit save recovery.
        let staged: Buffer | undefined;
        try { staged = readStagedFile(stagePath); } catch { /* The original artifact may still be accessible. */ }
        if (staged) {
          const valid = await isReadablePng(staged);
          assertCurrent();
          evidence.validation = valid ? 'valid' : 'invalid';
          if (valid) evidence.retained = { source: 'stage', digest: digest(staged) };
        }
      }
      const artifact = reportedArtifact(evidence);
      if (!evidence.retained && artifact) {
        if (report === 'save_failed' || !result.imageHandoff?.destinationPresent) evidence.save = 'failed';
        try { evidence.retained = { source: 'artifact', digest: digest(readStagedFile(artifact)) }; }
        catch { /* No accessible source to bind to this request. */ }
      }
      throw new Error(handoffFailure);
    }
    if (result.exitCode !== 0) throw new Error(`Image generation exited with code ${result.exitCode}. Check the Codex session for details.`);

    let bytes: Buffer;
    try { bytes = readStagedFile(stagePath); }
    catch (error) {
      if (errorCode(error) === 'ENOENT') {
        evidence.outcome = 'missing-output';
        throw new Error('No image was saved to staging. Check the Codex session for the tool result and its saved path.');
      }
      evidence.outcome = 'read-failed';
      throw new Error(`Could not read the staged image. Check whether ${stagePath} is a readable file.`);
    }

    evidence.outcome = 'invalid-png';
    evidence.validation = 'invalid';
    if (!await isReadablePng(bytes)) throw new Error('The staged result is an invalid PNG. Check the returned artifact for corruption or a different image format.');
    evidence.validation = 'valid';
    evidence.outcome = 'stale';
    assertCurrent();

    evidence.retained = { source: 'stage', digest: digest(bytes) };
    saveValidated(evidence, bytes);
  } finally {
    try { record(journal, evidence); } catch { /* A log write must not mask the diagnosis or undo a completed transfer. */ }
    if (evidence.retained?.source !== 'stage') removeStage(stagePath);
  }
}
