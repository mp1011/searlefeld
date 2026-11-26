import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { dirname, join, relative, sep } from 'node:path';
import sharp from 'sharp';
import type { Codex, RunHooks } from '../codex';
import { generateReviewedImage } from '../reviewedImage';
import { writeFileAtomic } from '../fsutil';
import { CHARACTER_SIZES_FILE, REFERENCE_DIR, POSES, heightCm, loadCharacterSizes, silhouettePath, silhouetteRef, type CharacterSize, type Pose } from '../characterSizes';
import { PanelError } from './panelEditor';
import { escape } from './views';
import { parseAdditions, renderImagePrompt, templatePreparationPrompt, withUserInstruction, type ImageRequestFields } from './imageRequest';
import { digest, assertPromptCurrent, pngDimensions, preparedPrompt, promptInputUrl, reviewContents, type PreparedPrompt } from './promptReview';
import { spinnerBlock, SPINNER_STYLE } from './progressView';

export const SIZES_BASE = '/character-sizes';
/** Scratch folder for the agent's working image (gitignored). */
export const SIZES_WORK_DIR = 'tmp/character-sizes';
/** The one colour every measure silhouette is filled with. */
export const SILHOUETTE_COLOR = { r: 31, g: 119, b: 180 };
const OUTPUT_LIMIT = 20000;

/**
 * Turns the agent's picture (figure on a plain white background) into one solid colour on transparency,
 * trimmed tightly to the figure. Anything noticeably darker than white counts as figure.
 */
export async function makeMeasureSilhouette(input: Buffer): Promise<Buffer> {
  const { data, info } = await sharp(input).flatten({ background: '#ffffff' }).removeAlpha().raw().toBuffer({ resolveWithObject: true });
  const out = Buffer.alloc(info.width * info.height * 4);
  let minX = info.width, minY = info.height, maxX = -1, maxY = -1;
  for (let y = 0; y < info.height; y++) {
    for (let x = 0; x < info.width; x++) {
      const i = (y * info.width + x) * 3;
      if (Math.min(data[i], data[i + 1], data[i + 2]) >= 225) continue;
      const o = (y * info.width + x) * 4;
      out[o] = SILHOUETTE_COLOR.r; out[o + 1] = SILHOUETTE_COLOR.g; out[o + 2] = SILHOUETTE_COLOR.b; out[o + 3] = 255;
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
    }
  }
  if (maxX < 0) throw new Error('The generated image contains no figure (it is entirely white).');
  return sharp(out, { raw: { width: info.width, height: info.height, channels: 4 } })
    .extract({ left: minX, top: minY, width: maxX - minX + 1, height: maxY - minY + 1 }).png().toBuffer();
}
/** Template fields for a silhouette request; the script, not the model, makes the final alpha. */
export function silhouetteFields(size: CharacterSize, pose: Pose): ImageRequestFields {
  return { operation: 'silhouette', subject: size.name, pose, panelNumber: 0, comicTitle: '', panelDescription: '', panelWidth: 0, panelHeight: 0, imageWidth: 0, imageHeight: 0, characters: [], otherCharacters: [], frontLayers: [], comicRules: '', userInstruction: '' };
}

/** A prepared (never generated) request held for review. `turnaround`/`config` bind the review to the bytes it was prepared from. */
export interface SizeReview { request: PreparedPrompt; turnaround: string; config: string; message?: string }

export interface SizeJob {
  id: string; character: string; slug: string; pose: Pose;
  /** `preparing`/`running` are busy; `awaiting_prompt_review` waits for an explicit submission. */
  state: 'preparing' | 'awaiting_prompt_review' | 'running' | 'succeeded' | 'failed' | 'cancelled';
  error?: string; prompt?: string; review?: SizeReview;
  /** Revision most recently submitted, so a repeated submission cannot start a second run. */
  submitted?: string;
}
interface Session { output: string; abort: AbortController }
const isBusy = (job: SizeJob) => job.state === 'preparing' || job.state === 'running';
const isActive = (job: SizeJob) => isBusy(job) || job.state === 'awaiting_prompt_review';
export const SIZE_JOBS_BASE = `${SIZES_BASE}/jobs`;

/**
 * In-memory silhouette jobs. Every generate/regenerate is prepared, reviewed and only then generated on explicit
 * submission; thresholding/trimming stays mechanical. Pending reviews do not survive a restart and never auto-submit.
 */
export class CharacterSizeJobs {
  private jobs = new Map<string, SizeJob>();
  private sessions = new Map<string, Session>();
  constructor(private root: string, private codex: Codex) {}
  /** Reviewable inputs come from the reference library only; this folder deliberately never exists. */
  private get inputsDir() { return join(this.root, SIZES_WORK_DIR, 'inputs'); }
  private find(id: string): SizeJob { const job = this.jobs.get(id); if (!job) throw new PanelError('Silhouette job not found. Pending reviews do not survive a restart; start again.', 404); return job; }
  get(id: string): SizeJob { return { ...this.find(id) }; }
  running(): SizeJob | undefined { const job = [...this.jobs.values()].find(isActive); return job && { ...job }; }
  progress(id: string) { const job = this.get(id); return { busy: isBusy(job), state: job.state, output: this.sessions.get(id)?.output ?? '' }; }
  terminate(id: string): SizeJob {
    const job = this.find(id);
    if (isBusy(job)) this.sessions.get(id)?.abort.abort();
    else if (job.state === 'awaiting_prompt_review') return this.cancel(id, job.review!.request.revision);
    return { ...job };
  }

  private sizeFor(slug: string): CharacterSize {
    let size: CharacterSize | undefined;
    try { size = loadCharacterSizes(this.root).find(s => s.slug === slug); } catch (error) { throw new PanelError((error as Error).message, 422); }
    if (!size) throw new PanelError('Unknown character.', 404);
    return size;
  }
  private turnaroundPath(size: CharacterSize) { return join(this.root, REFERENCE_DIR, ...size.turnaround.split('/')); }
  private configDigest() { return digest(join(this.root, REFERENCE_DIR, CHARACTER_SIZES_FILE)); }

  /** Prepares a request for review (no generation). */
  start(characterSlug: string, pose: string): SizeJob {
    if (!(POSES as readonly string[]).includes(pose)) throw new PanelError('Unknown pose.', 400);
    const size = this.sizeFor(characterSlug);
    if ([...this.jobs.values()].some(isActive)) throw new PanelError('Another silhouette is still being prepared, reviewed or generated. Finish or cancel it first.', 409);
    if (!existsSync(this.turnaroundPath(size))) throw new PanelError(`Turnaround sheet for ${size.name} not found: ${size.turnaround}`, 404);
    const job: SizeJob = { id: randomUUID(), character: size.name, slug: size.slug, pose: pose as Pose, state: 'preparing' };
    this.jobs.set(job.id, job);
    void this.prepare(job, size).catch(error => { job.state = 'failed'; job.error = (error as Error).message; });
    return { ...job };
  }

  private session(job: SizeJob): Session {
    const session: Session = { output: '', abort: new AbortController() };
    this.sessions.set(job.id, session);
    return session;
  }
  private run(job: SizeJob, session: Session, prompt: string, hooks?: Pick<RunHooks, 'generates' | 'reviewed'>) {
    const work = join(this.root, SIZES_WORK_DIR);
    mkdirSync(work, { recursive: true });
    job.prompt = prompt;
    return this.codex.runNonInteractive(work, prompt, { ...hooks, onOutput: chunk => { session.output = (session.output + chunk).slice(-OUTPUT_LIMIT); }, signal: session.abort.signal });
  }

  private async prepare(job: SizeJob, size: CharacterSize): Promise<void> {
    const work = join(this.root, SIZES_WORK_DIR);
    mkdirSync(work, { recursive: true });
    const turnaround = this.turnaroundPath(size);
    const destination = join(work, `${randomUUID()}.png`), output = join(work, `${randomUUID()}.prepared-request.json`);
    const fields = silhouetteFields(size, job.pose), rendered = renderImagePrompt(fields);
    const inputs = [{ path: turnaround, role: 'identity and proportion reference (turnaround sheet; do not modify)' }];
    const session = this.session(job);
    try {
      const result = await this.run(job, session, templatePreparationPrompt(fields, rendered, inputs, [], output));
      if (session.abort.signal.aborted) throw new Error('Session terminated by user.');
      if (result.exitCode !== 0) throw new Error(`Prompt preparation failed (exit ${result.exitCode}): ${result.output.slice(-500)}`);
      const additions = parseAdditions(JSON.parse(readFileSync(output, 'utf8')), []);
      const prepared = preparedPrompt(this.root, this.inputsDir, { prompt: withUserInstruction(rendered, additions.userInstruction), inputs, available: [], options: {}, destination, unresolved: additions.unresolved }, destination);
      job.review = { request: prepared, turnaround: digest(turnaround), config: this.configDigest() };
      job.state = 'awaiting_prompt_review';
    } catch (error) { rmSync(destination, { force: true }); throw error; }
    finally { rmSync(output, { force: true }); }
  }

  private pending(id: string, revision: string): SizeJob {
    const job = this.find(id);
    if (job.state !== 'awaiting_prompt_review' || !job.review || job.review.request.revision !== revision) throw new PanelError('This review is stale. Reopen the current prompt review.', 409);
    return job;
  }

  /** Turnaround and size configuration must still be what was reviewed. */
  private assertContext(job: SizeJob): void {
    const changed = () => new PanelError('The turnaround sheet or size configuration changed. Cancel and prepare the silhouette again.', 409);
    let size: CharacterSize;
    try { size = this.sizeFor(job.slug); } catch { throw changed(); }
    const turnaround = this.turnaroundPath(size);
    if (!existsSync(turnaround) || digest(turnaround) !== job.review!.turnaround || this.configDigest() !== job.review!.config) throw changed();
  }

  private edit(job: SizeJob, form: URLSearchParams): SizeReview {
    const review = job.review!;
    this.assertContext(job);
    const paths = form.getAll('path'), roles = form.getAll('role');
    if (paths.length !== roles.length) throw new PanelError('Every image needs a role.', 422);
    let options: unknown;
    try { options = JSON.parse(form.get('options') ?? '{}'); } catch { throw new PanelError('Generation options must be valid JSON.', 422); }
    const request = preparedPrompt(this.root, this.inputsDir, {
      prompt: form.get('prompt'), inputs: paths.map((path, i) => ({ path: path.trim(), role: roles[i].trim() })).filter(i => i.path || i.role), options,
      destination: review.request.destination, available: [], unresolved: (form.get('unresolved') ?? '').split(/\r?\n/).map(s => s.trim()).filter(Boolean),
    }, review.request.destination);
    return { ...review, request, message: 'Edits saved. Review the prompt and current image previews before generating.' };
  }

  save(id: string, form: URLSearchParams): SizeJob {
    const job = this.pending(id, form.get('revision') ?? '');
    job.review = this.edit(job, form);
    return { ...job };
  }

  /** Starts the one generation run for exactly the reviewed request. Repeats of the same revision do nothing. */
  submit(id: string, revision: string, form?: URLSearchParams): SizeJob {
    const existing = this.find(id);
    if (existing.submitted === revision && existing.state !== 'awaiting_prompt_review') return { ...existing };
    const job = this.pending(id, revision);
    if (form?.has('prompt')) {
      const edited = this.edit(job, form);
      if (reviewContents(edited.request) !== reviewContents(job.review!.request)) { job.review = edited; return { ...job }; }
    }
    this.assertContext(job);
    assertPromptCurrent(this.root, this.inputsDir, job.review!.request);
    const review = job.review!;
    job.state = 'running'; job.submitted = revision;
    const session = this.session(job);
    void this.generate(job, session, review).catch(error => { job.state = 'failed'; job.error = (error as Error).message; });
    return { ...job };
  }

  private async generate(job: SizeJob, session: Session, review: SizeReview): Promise<void> {
    const destination = review.request.destination;
    let transferred = false;
    try {
      await generateReviewedImage(join(this.root, SIZES_WORK_DIR), review.request, (prompt, hooks) => this.run(job, session, prompt, hooks), () => {
        if (session.abort.signal.aborted) throw new Error('Session terminated by user.');
        this.assertContext(job);
        assertPromptCurrent(this.root, this.inputsDir, review.request);
      });
      transferred = true;
      await publishSilhouette(this.root, this.sizeFor(job.slug), job.pose, review.request, readFileSync(destination));
      job.state = 'succeeded'; delete job.review;
    } finally { if (transferred) rmSync(destination, { force: true }); }
  }

  /** Discards the prepared request; nothing is generated and nothing is published. */
  cancel(id: string, revision: string): SizeJob {
    const job = this.pending(id, revision);
    rmSync(job.review!.request.destination, { force: true });
    delete job.review; job.state = 'cancelled';
    return { ...job };
  }
}

/** Thresholds/trims the generated image, then publishes it with a sidecar recording the submitted prompt and inputs. */
async function publishSilhouette(root: string, size: CharacterSize, pose: Pose, request: PreparedPrompt, image: Buffer): Promise<void> {
  const png = await makeMeasureSilhouette(image);
  const target = silhouettePath(root, size, pose);
  const refs = join(root, REFERENCE_DIR);
  mkdirSync(dirname(target), { recursive: true });
  writeFileSync(`${target}.tmp`, png);
  renameSync(`${target}.tmp`, target);
  writeFileAtomic(target.replace(/\.png$/, '.prompt.json'), JSON.stringify({
    tool: 'image_gen.imagegen', mode: 'built-in', date: new Date().toISOString().slice(0, 10), asset: silhouetteRef(size, pose),
    prompt: request.prompt, inputs: request.inputs.map(i => ({ path: relative(refs, i.path).split(sep).join('/'), role: i.role })), options: request.options,
    review: `Prompt reviewed and submitted by the user. Post-processed in code: thresholded to one solid colour (rgb ${SILHOUETTE_COLOR.r},${SILHOUETTE_COLOR.g},${SILHOUETTE_COLOR.b}), transparent background, trimmed to the figure. Height ${heightCm(size, pose)} cm.`,
  }, null, 2) + '\n');
}

const cell = (root: string, size: CharacterSize, pose: Pose, busy: boolean): string => {
  const file = silhouettePath(root, size, pose);
  const have = existsSync(file);
  const url = `/assets/references/${silhouetteRef(size, pose).split('/').map(encodeURIComponent).join('/')}?v=${have ? statSync(file).mtimeMs : 0}`;
  return `<td><p>${pose === 'standing' ? 'Standing' : 'Sitting'}: ${heightCm(size, pose)} cm</p>`
    + (have ? `<img src="${escape(url)}" alt="${escape(size.name)} ${pose} silhouette" class="measure">` : '<div class="placeholder">Silhouette missing</div>')
    + `<form method="post" action="${SIZES_BASE}/generate"><input type="hidden" name="character" value="${escape(size.slug)}"><input type="hidden" name="pose" value="${pose}"><button${busy ? ' disabled' : ''}>${have ? 'Regenerate' : 'Generate'}</button></form></td>`;
};

/** The Character Sizes page. A bad config shows its error instead of the table. */
export function characterSizesView(root: string, running?: SizeJob, notice = ''): string {
  const head = `<nav><a href="/">← All comics</a></nav><h1>Character Sizes</h1>${notice}`;
  let sizes: CharacterSize[];
  try { sizes = loadCharacterSizes(root); } catch (error) { return `${head}<p role="alert">${escape((error as Error).message)}</p>`; }
  const banner = !running ? '' : running.state === 'awaiting_prompt_review'
    ? `<p role="status">A ${running.pose} silhouette request for ${escape(running.character)} awaits review. <a href="${SIZE_JOBS_BASE}/${encodeURIComponent(running.id)}">Review it</a></p>`
    : spinnerBlock(running, `${running.state === 'preparing' ? 'Preparing the request for' : 'Generating'} the ${running.pose} silhouette of ${escape(running.character)}.`, SIZE_JOBS_BASE);
  return `${SPINNER_STYLE}${head}<p>Measure silhouettes are made once from each turnaround sheet and reused by the measurement pages. Heights come from <code>${REFERENCE_DIR}/character/character_sizes.json</code>.</p>${banner}`
    + `<table>${sizes.map(size => `<tr><th scope="row">${escape(size.name)}</th>${POSES.map(pose => cell(root, size, pose, !!running)).join('')}</tr>`).join('')}</table>`
    + '<style>.measure{width:auto;max-height:240px}td,th{vertical-align:top;padding:8px;text-align:left}</style>';
}

function sizeReviewBody(job: SizeJob, root: string): string {
  const review = job.review!, { request } = review, inputsDir = join(root, SIZES_WORK_DIR, 'inputs');
  const action = `${SIZE_JOBS_BASE}/${encodeURIComponent(job.id)}/prompt`;
  const input = (i: number, path = '', role = '') => `<fieldset><legend>Input ${i + 1}</legend><label>Absolute image path <input name="path" value="${escape(path)}" size="90"></label><label>Role <input name="role" value="${escape(role)}" size="50"></label></fieldset>`;
  return `<h2>Review ${job.pose} silhouette request for ${escape(job.character)}</h2>`
    + `<p>Pose: ${job.pose}. The turnaround sheet is the identity reference. The result must be a dark figure on a plain white background filling the image top to bottom; the script then thresholds and trims it. Generated to ${escape(request.destination)} and published only after you submit.</p>`
    + (review.message ? `<p role="status">${escape(review.message)}</p>` : '')
    + `<form method="post" action="${action}/save"><input type="hidden" name="revision" value="${escape(request.revision)}"><label>Full image prompt<textarea name="prompt" rows="24" style="width:100%">${escape(request.prompt)}</textarea></label>`
    + request.inputs.map((item, i) => `${input(i, item.path, item.role)}${item.error ? `<p role="alert">${escape(item.error)}</p>` : `<img src="${escape(promptInputUrl('', item.path, inputsDir, root))}?v=${item.digest}" alt="${escape(item.role)}" style="max-width:100%;max-height:22rem"><small>${escape(pngDimensions(item.path))}</small>`}`).join('')
    + input(request.inputs.length) + input(request.inputs.length + 1)
    + `<label>Generation options (JSON)<textarea name="options" rows="4">${escape(JSON.stringify(request.options, null, 2))}</textarea></label><label>Unresolved references (one per line; resolve each, then clear it)<textarea name="unresolved" rows="4">${escape(request.unresolved.join('\n'))}</textarea></label><button>Save review edits / refresh inputs</button>`
    + `<button formaction="${action}/submit"${request.unresolved.length || request.inputs.some(i => i.error) ? ' disabled' : ''}>Generate reviewed image</button></form>`
    + `<form method="post" action="${action}/cancel"><input type="hidden" name="revision" value="${escape(request.revision)}"><button>Cancel silhouette</button></form>`;
}

export function characterSizeJobView(job: SizeJob, root: string): string {
  const back = `<p><a href="${SIZES_BASE}">← Back to Character Sizes</a></p>`;
  if (job.state === 'preparing') return `${SPINNER_STYLE}<h1>Preparing request</h1>${spinnerBlock(job, `Preparing the ${job.pose} silhouette request for ${escape(job.character)}. Nothing is generated yet.`, SIZE_JOBS_BASE)}${back}`;
  if (job.state === 'running') return `${SPINNER_STYLE}<h1>Generating silhouette</h1>${spinnerBlock(job, `Generating the ${job.pose} silhouette of ${escape(job.character)} from the reviewed request.`, SIZE_JOBS_BASE)}${back}`;
  if (job.state === 'awaiting_prompt_review') return `<h1>Review silhouette</h1>${sizeReviewBody(job, root)}${back}`;
  if (job.state === 'cancelled') return `<h1>Silhouette cancelled</h1><p role="status">Nothing was generated or saved.</p>${back}`;
  if (job.state === 'failed') return `<h1>Silhouette failed</h1><p role="alert">${escape(job.error ?? 'Unknown error.')}</p><p>Nothing was saved; any existing silhouette is unchanged.</p>${back}`;
  return `<h1>Silhouette saved</h1><p role="status">Saved the ${job.pose} silhouette of ${escape(job.character)}.</p>${back}`;
}
