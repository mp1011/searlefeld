import { randomUUID } from 'node:crypto';
import { mkdirSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import type { Codex, CodexResult, RunHooks } from '../codex';
import { generateReviewedImage } from '../reviewedImage';
import { PanelError } from './panelEditor';
import { assertNameFree, extractLiteralLayer, layerFailures, layerPaths, layerRecord, layerRequestFields, layerSource, saveLayer, WORK_DIR } from './layerExtract';
import type { LayerCheck } from './layerChecks';
import { LOCATION_DIR, type SplitRequest } from './layerSplitterView';
import { assertPromptCurrent, digest, pngDimensions, preparedPrompt, promptInputUrl, reviewContents, type PreparedPrompt } from './promptReview';
import { parseAdditions, renderImagePrompt, templatePreparationPrompt, withUserInstruction } from './imageRequest';
import { escape } from './views';
import { spinnerBlock, SPINNER_STYLE } from './progressView';

const OUTPUT_LIMIT = 20000;
export const LAYER_JOBS_BASE = '/layer-splitter/jobs';

/** A prepared (never generated) request held for review. `source` binds the review to the source image bytes. */
export interface LayerReview { request: PreparedPrompt; source: string; message?: string }

export interface LayerJob {
  id: string;
  request: SplitRequest;
  /** `preparing`/`running` are busy; `awaiting_prompt_review` waits for an explicit submission. */
  state: 'preparing' | 'awaiting_prompt_review' | 'running' | 'succeeded' | 'failed' | 'cancelled';
  error?: string;
  prompts: { label: string; text: string }[];
  /** 1 for the first request; each corrective request after failed checks increments it. */
  attempt: number;
  /** Checks the previous generated result failed (shown with its corrective request). */
  failed?: LayerCheck[];
  review?: LayerReview;
  /** Revision most recently submitted, so a repeated submission cannot start a second run. */
  submitted?: string;
  /** Absolute paths of the saved layer, once succeeded. */
  layer?: { png: string; json: string };
}

interface Session { output: string; abort: AbortController }
const isBusy = (job: LayerJob) => job.state === 'preparing' || job.state === 'running';
const isActive = (job: LayerJob) => isBusy(job) || job.state === 'awaiting_prompt_review';

/**
 * In-memory extraction jobs. A nonblank extraction (and every corrective retry) is prepared, reviewed and only then
 * generated on explicit submission. Pending reviews are not persisted: a restart expires them and never generates.
 */
export class LayerJobs {
  private jobs = new Map<string, LayerJob>();
  private sessions = new Map<string, Session>();
  constructor(private root: string, private codex: Codex) {}

  /** Reviewable inputs come from the reference library only; this folder deliberately never exists. */
  private get inputsDir() { return join(this.root, WORK_DIR, 'inputs'); }

  private find(id: string): LayerJob {
    const job = this.jobs.get(id);
    if (!job) throw new PanelError('Extraction not found. Pending reviews do not survive a restart; start the extraction again.', 404);
    return job;
  }
  get(id: string): LayerJob { return { ...this.find(id) }; }

  /** The extraction in progress or awaiting review, if any (so the page can show it after navigating away and back). */
  running(): LayerJob | undefined {
    const job = [...this.jobs.values()].find(isActive);
    return job && { ...job };
  }

  progress(id: string): { busy: boolean; state: LayerJob['state']; output: string } {
    const job = this.get(id);
    return { busy: isBusy(job), state: job.state, output: this.sessions.get(id)?.output ?? '' };
  }

  /** Aborts a running agent process (nothing is saved); a pending review is simply cancelled. */
  terminate(id: string): LayerJob {
    const job = this.find(id);
    if (isBusy(job)) this.sessions.get(id)?.abort.abort();
    else if (job.state === 'awaiting_prompt_review') return this.cancel(id, job.review!.request.revision);
    return { ...job };
  }

  /** Blank text extracts the rectangle mechanically; otherwise a request is prepared for review (no generation). */
  start(request: SplitRequest): LayerJob {
    if ([...this.jobs.values()].some(isActive)) throw new PanelError('Another extraction is still running or awaiting review. Finish or cancel it first.', 409);
    assertNameFree(this.root, request.source, request.name);
    const job: LayerJob = { id: randomUUID(), request, state: 'running', prompts: [], attempt: 1 };
    this.jobs.set(job.id, job);
    if (!request.prompt.trim()) {
      void extractLiteralLayer(this.root, request)
        .then(layer => { job.layer = layer; job.state = 'succeeded'; })
        .catch(error => { job.state = 'failed'; job.error = (error as Error).message; });
      return { ...job };
    }
    job.state = 'preparing';
    void this.prepare(job, 'Extract layer').catch(error => { job.state = 'failed'; job.error = (error as Error).message; });
    return { ...job };
  }

  private session(job: LayerJob): Session {
    const session: Session = { output: '', abort: new AbortController() };
    this.sessions.set(job.id, session);
    return session;
  }

  private run(job: LayerJob, session: Session, prompt: string, label: string, hooks?: Pick<RunHooks, 'generates' | 'reviewed'>): Promise<CodexResult> {
    job.prompts.push({ label, text: prompt });
    const work = join(this.root, WORK_DIR);
    mkdirSync(work, { recursive: true });
    return this.codex.runNonInteractive(work, prompt, { ...hooks, onOutput: chunk => { session.output = (session.output + chunk).slice(-OUTPUT_LIMIT); }, signal: session.abort.signal });
  }

  /** Asks the configured agent to fully specify (not generate) the request, then holds it for review. */
  private async prepare(job: LayerJob, label: string): Promise<void> {
    const { request } = job;
    const { sourcePath, size, box } = await layerSource(this.root, request);
    const work = join(this.root, WORK_DIR);
    mkdirSync(work, { recursive: true });
    const destination = join(work, `${randomUUID()}.png`), output = join(work, `${randomUUID()}.prepared-request.json`);
    const fields = layerRequestFields(request, box, size, job.failed), rendered = renderImagePrompt(fields);
    const inputs = [{ path: sourcePath, role: 'source image (do not modify)' }];
    const session = this.session(job);
    try {
      const result = await this.run(job, session, templatePreparationPrompt(fields, rendered, inputs, [], output), label);
      if (session.abort.signal.aborted) throw new Error('Session terminated by user.');
      if (result.exitCode !== 0) throw new Error(`Prompt preparation failed (exit ${result.exitCode}): ${result.output.slice(-500)}`);
      const additions = parseAdditions(JSON.parse(readFileSync(output, 'utf8')), []);
      const prepared = preparedPrompt(this.root, this.inputsDir, { prompt: withUserInstruction(rendered, additions.userInstruction), inputs, available: [], options: {}, destination, unresolved: additions.unresolved }, destination);
      job.review = { request: prepared, source: digest(sourcePath) };
      job.state = 'awaiting_prompt_review';
    } catch (error) { rmSync(destination, { force: true }); throw error; }
    finally { rmSync(output, { force: true }); }
  }

  private pending(id: string, revision: string): LayerJob {
    const job = this.find(id);
    if (job.state !== 'awaiting_prompt_review' || !job.review || job.review.request.revision !== revision) throw new PanelError('This review is stale. Reopen the current prompt review.', 409);
    return job;
  }

  private edit(job: LayerJob, form: URLSearchParams): LayerReview {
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

  /** The source and name must still be what was reviewed. */
  private assertContext(job: LayerJob): void {
    if (digest(join(this.root, LOCATION_DIR, job.request.source)) !== job.review!.source) throw new PanelError('The source image changed. Cancel and prepare the extraction again.', 409);
    assertNameFree(this.root, job.request.source, job.request.name);
  }

  save(id: string, form: URLSearchParams): LayerJob {
    const job = this.pending(id, form.get('revision') ?? '');
    job.review = this.edit(job, form);
    return { ...job };
  }

  /** Starts the one generation run for exactly the reviewed request. Repeats of the same revision do nothing. */
  submit(id: string, revision: string, form?: URLSearchParams): LayerJob {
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

  private async generate(job: LayerJob, session: Session, review: LayerReview): Promise<void> {
    const destination = review.request.destination;
    const label = job.attempt === 1 ? 'Generate reviewed layer' : `Generate reviewed correction ${job.attempt - 1}`;
    let transferred = false;
    try {
      await generateReviewedImage(join(this.root, WORK_DIR), review.request, (prompt, hooks) => this.run(job, session, prompt, label, hooks), () => {
        if (session.abort.signal.aborted) throw new Error('Session terminated by user.');
        this.assertContext(job);
        assertPromptCurrent(this.root, this.inputsDir, review.request);
      });
      transferred = true;
      const { sourcePath, box } = await layerSource(this.root, job.request);
      const failed = await layerFailures(sourcePath, destination, box);
      if (!failed.length) {
        this.assertContext(job);
        job.layer = saveLayer(this.root, job.request, layerRecord(job.request, box), readFileSync(destination));
        job.state = 'succeeded'; delete job.review;
        return;
      }
      // No automatic retry: prepare a corrective request and wait for the user to review and submit it.
      rmSync(destination, { force: true });
      transferred = false;
      job.failed = failed; job.attempt += 1; delete job.review; job.state = 'preparing';
      await this.prepare(job, `Prepare correction ${job.attempt - 1}`);
    } finally { if (transferred) rmSync(destination, { force: true }); }
  }

  /** Discards the prepared request; nothing is generated and nothing is published. */
  cancel(id: string, revision: string): LayerJob {
    const job = this.pending(id, revision);
    rmSync(job.review!.request.destination, { force: true });
    delete job.review; job.state = 'cancelled';
    return { ...job };
  }
}

function reviewBody(job: LayerJob, root: string): string {
  const review = job.review!, { request } = review, inputsDir = join(root, WORK_DIR, 'inputs');
  const action = `${LAYER_JOBS_BASE}/${encodeURIComponent(job.id)}/prompt`;
  const input = (i: number, path = '', role = '') => `<fieldset><legend>Input ${i + 1}</legend><label>Absolute image path <input name="path" value="${escape(path)}" size="90"></label><label>Role <input name="role" value="${escape(role)}" size="50"></label></fieldset>`;
  const r = job.request;
  const { png } = layerPaths(root, r.source, r.name);
  return `<h2>Review layer extraction request${job.attempt > 1 ? ` (correction ${job.attempt - 1})` : ''}</h2>`
    + `<p>Source: ${escape(r.source)}. Selected region: x ${r.x}, y ${r.y}, ${r.width}x${r.height} px. Layer "${escape(r.name)}" (order ${r.order}). The result must be a same-size transparent PNG with the object pixels unchanged. Saved on success to ${escape(png)}; generated to ${escape(request.destination)}.</p>`
    + (job.failed ? `<p role="alert">The previous result failed: ${job.failed.map(c => `${escape(c.name)} (${escape(c.detail)})`).join('; ')}</p>` : '')
    + (review.message ? `<p role="status">${escape(review.message)}</p>` : '')
    + `<form method="post" action="${action}/save"><input type="hidden" name="revision" value="${escape(request.revision)}"><label>Full image prompt<textarea name="prompt" rows="24" style="width:100%">${escape(request.prompt)}</textarea></label>`
    + request.inputs.map((item, i) => `${input(i, item.path, item.role)}${item.error ? `<p role="alert">${escape(item.error)}</p>` : `<img src="${escape(promptInputUrl('', item.path, inputsDir, root))}?v=${item.digest}" alt="${escape(item.role)}" style="max-width:100%;max-height:22rem"><small>${escape(pngDimensions(item.path))}</small>`}`).join('')
    + input(request.inputs.length) + input(request.inputs.length + 1)
    + `<label>Generation options (JSON)<textarea name="options" rows="4">${escape(JSON.stringify(request.options, null, 2))}</textarea></label><label>Unresolved references (one per line; resolve each, then clear it)<textarea name="unresolved" rows="4">${escape(request.unresolved.join('\n'))}</textarea></label><button>Save review edits / refresh inputs</button>`
    + `<button formaction="${action}/submit"${request.unresolved.length || request.inputs.some(i => i.error) ? ' disabled' : ''}>Generate reviewed image</button></form>`
    + `<form method="post" action="${action}/cancel"><input type="hidden" name="revision" value="${escape(request.revision)}"><button>Cancel extraction</button></form>`;
}

export function layerJobView(job: LayerJob, root: string): string {
  const { request } = job;
  const what = `layer "${escape(request.name)}" (order ${request.order}) from ${escape(request.source)}`;
  const nav = '<nav><a href="/">← All comics</a></nav>';
  const back = '<p><a href="/layer-splitter">← Back to the splitter</a></p>';
  const backToSource = `<p><a href="/layer-splitter?source=${encodeURIComponent(request.source)}">← Back to the splitter</a></p>`;
  if (job.state === 'preparing') return `${SPINNER_STYLE}${nav}<h1>Preparing request</h1>${spinnerBlock(job, `Preparing the request for ${what} (attempt ${job.attempt}). Nothing is generated yet.`, LAYER_JOBS_BASE)}${back}`;
  if (job.state === 'running') return `${SPINNER_STYLE}${nav}<h1>Extracting layer</h1>${spinnerBlock(job, `Generating ${what} from the reviewed request (attempt ${job.attempt}).`, LAYER_JOBS_BASE)}${back}`;
  if (job.state === 'awaiting_prompt_review') return `${nav}<h1>Review extraction</h1>${reviewBody(job, root)}${backToSource}`;
  if (job.state === 'cancelled') return `${nav}<h1>Extraction cancelled</h1><p role="status">Nothing was generated or saved.</p>${backToSource}`;
  if (job.state === 'failed') return `${nav}<h1>Extraction failed</h1><p role="alert">${escape(job.error ?? 'Unknown error.')}</p><p>No layer was saved.</p>${backToSource}`;
  return `${nav}<h1>Layer extracted</h1><p role="status">Saved ${what}.</p>${backToSource}`;
}
