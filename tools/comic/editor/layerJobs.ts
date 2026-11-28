import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import type { Codex } from '../codex';
import { PanelError } from './panelEditor';
import { assertLayerSourceCurrent, assertNameFree, extractLiteralLayer, layerExtractionPrompt, layerFailures, layerRecord, layerSource, saveLayer, WORK_DIR } from './layerExtract';
import type { LayerCheck } from './layerChecks';
import type { SplitRequest } from './layerSplitterView';
import { escape } from './views';
import { spinnerBlock, SPINNER_STYLE } from './progressView';

const OUTPUT_LIMIT = 20000;
export const LAYER_JOBS_BASE = '/layer-splitter/jobs';

export interface LayerJob {
  id: string;
  request: SplitRequest;
  state: 'running' | 'succeeded' | 'failed';
  error?: string;
  prompts: { label: string; text: string }[];
  /** 1 for the first request; each corrective request after failed checks increments it. */
  attempt: number;
  /** Checks the previous extraction failed (shown with its corrective request). */
  failed?: LayerCheck[];
  /** Absolute paths of the saved layer, once succeeded. */
  layer?: { png: string; json: string };
}

interface Session { output: string; abort: AbortController }
const isBusy = (job: LayerJob) => job.state === 'running';

/** In-memory extraction and correction jobs. */
export class LayerJobs {
  private jobs = new Map<string, LayerJob>();
  private sessions = new Map<string, Session>();
  constructor(private root: string, private codex: Codex) {}

  private find(id: string): LayerJob {
    const job = this.jobs.get(id);
    if (!job) throw new PanelError('Extraction not found. Start the extraction again.', 404);
    return job;
  }
  get(id: string): LayerJob { return { ...this.find(id) }; }

  /** The extraction in progress, if any. */
  running(): LayerJob | undefined {
    const job = [...this.jobs.values()].find(isBusy);
    return job && { ...job };
  }

  progress(id: string): { busy: boolean; state: LayerJob['state']; output: string } {
    const job = this.get(id);
    return { busy: isBusy(job), state: job.state, output: this.sessions.get(id)?.output ?? '' };
  }

  /** Aborts a running extraction before it can save a layer. */
  terminate(id: string): LayerJob {
    const job = this.find(id);
    if (isBusy(job)) this.sessions.get(id)?.abort.abort(new Error('Session terminated by user.'));
    return { ...job };
  }

  /** Blank text extracts the rectangle mechanically; otherwise the agent traces the object. */
  start(request: SplitRequest): LayerJob {
    if (this.running()) throw new PanelError('Another extraction is still running. Finish or cancel it first.', 409);
    assertNameFree(this.root, request.source, request.name);
    const job: LayerJob = { id: randomUUID(), request, state: 'running', prompts: [], attempt: 1 };
    this.jobs.set(job.id, job);
    this.launch(job, 'Extract layer');
    return { ...job };
  }

  retry(id: string): LayerJob {
    const job = this.find(id);
    if (isBusy(job)) return { ...job };
    if (job.state !== 'failed' || !job.failed?.length) throw new PanelError('No layer correction is pending.', 409);
    if (this.running()) throw new PanelError('Another extraction is still running.', 409);
    assertNameFree(this.root, job.request.source, job.request.name);
    job.attempt += 1;
    this.launch(job, `Extract correction ${job.attempt - 1}`);
    return { ...job };
  }

  private launch(job: LayerJob, label: string): void {
    job.state = 'running';
    delete job.error;
    const session: Session = { output: '', abort: new AbortController() };
    this.sessions.set(job.id, session);
    const extraction = job.request.prompt.trim()
      ? this.extract(job, session, label)
      : extractLiteralLayer(this.root, job.request, session.abort.signal);
    void extraction.then(layer => {
      job.layer = layer;
      delete job.failed;
      job.state = 'succeeded';
    }).catch(error => {
      job.state = 'failed';
      job.error = (error as Error).message;
    });
  }

  private async extract(job: LayerJob, session: Session, label: string): Promise<{ png: string; json: string }> {
    const { request } = job;
    const source = await layerSource(this.root, request);
    const { sourcePath, sourceDigest, box } = source;
    const { signal } = session.abort;
    signal.throwIfAborted();
    assertLayerSourceCurrent(sourcePath, sourceDigest);
    assertNameFree(this.root, request.source, request.name);
    const work = join(this.root, WORK_DIR);
    mkdirSync(work, { recursive: true });
    const scratch = mkdtempSync(join(work, 'attempt-'));
    const destination = join(scratch, 'layer.png');
    let candidate: Buffer | undefined;
    try {
      const prompt = layerExtractionPrompt(source, request.prompt, destination, job.failed);
      job.prompts.push({ label, text: prompt });
      const result = await this.codex.runNonInteractive(work, prompt, {
        signal,
        onOutput: chunk => { session.output = (session.output + chunk).slice(-OUTPUT_LIMIT); },
      });
      signal.throwIfAborted();
      if (result.exitCode !== 0) throw new Error(`Layer extraction failed (exit ${result.exitCode}): ${result.output.slice(-500)}`);
      candidate = existsSync(destination) ? readFileSync(destination) : undefined;
      const failed = await layerFailures(sourcePath, candidate, box);
      signal.throwIfAborted();
      assertLayerSourceCurrent(sourcePath, sourceDigest);
      assertNameFree(this.root, request.source, request.name);
      if (failed.length || !candidate) {
        job.failed = failed;
        throw new Error(failed.map(check => `${check.name} (${check.detail})`).join(', '));
      }
    } finally {
      rmSync(scratch, { recursive: true, force: true });
    }
    return saveLayer(this.root, request, layerRecord(request, box), candidate);
  }
}

export function layerJobView(job: LayerJob): string {
  const { request } = job;
  const what = `layer "${escape(request.name)}" (order ${request.order}) from ${escape(request.source)}`;
  const nav = '<nav><a href="/">← All comics</a></nav>';
  const back = '<p><a href="/layer-splitter">← Back to the splitter</a></p>';
  const backToSource = `<p><a href="/layer-splitter?source=${encodeURIComponent(request.source)}">← Back to the splitter</a></p>`;
  if (job.state === 'running') return `${SPINNER_STYLE}${nav}<h1>Extracting layer</h1>${spinnerBlock(job, `Extracting ${what} (attempt ${job.attempt}).`, LAYER_JOBS_BASE)}${back}`;
  if (job.state === 'failed') {
    const retry = job.failed?.length ? `<form method="post" action="${LAYER_JOBS_BASE}/${encodeURIComponent(job.id)}/retry"><button>Generate correction</button></form>` : '';
    return `${nav}<h1>Extraction failed</h1><p role="alert">${escape(job.error ?? 'Unknown error.')}</p><p>No layer was saved.</p>${retry}${backToSource}`;
  }
  return `${nav}<h1>Layer extracted</h1><p role="status">Saved ${what}.</p>${backToSource}`;
}
