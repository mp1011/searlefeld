import { randomUUID } from 'node:crypto';
import type { Codex } from '../codex';
import { PanelError } from './panelEditor';
import { assertNameFree, extractLayer } from './layerExtract';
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
  /** Repo-relative-agnostic absolute paths of the saved layer, once succeeded. */
  layer?: { png: string; json: string };
}

interface Session { output: string; abort: AbortController }

/** In-memory extraction jobs (a layer is only saved on success, so nothing needs to survive a restart). */
export class LayerJobs {
  private jobs = new Map<string, LayerJob>();
  private sessions = new Map<string, Session>();
  constructor(private root: string, private codex: Codex) {}

  get(id: string): LayerJob {
    const job = this.jobs.get(id);
    if (!job) throw new PanelError('Extraction not found.', 404);
    return { ...job };
  }

  /** The extraction currently running, if any (so the page can show it after navigating away and back). */
  running(): LayerJob | undefined {
    const job = [...this.jobs.values()].find(j => j.state === 'running');
    return job && { ...job };
  }

  progress(id: string): { busy: boolean; state: LayerJob['state']; output: string } {
    const job = this.get(id);
    return { busy: job.state === 'running', state: job.state, output: this.sessions.get(id)?.output ?? '' };
  }

  /** Aborts the agent process; the extraction then fails and saves nothing. */
  terminate(id: string): LayerJob {
    const job = this.get(id);
    if (job.state === 'running') this.sessions.get(id)?.abort.abort();
    return job;
  }

  /** Validates the name, then runs the extraction in the background; one extraction at a time. */
  start(request: SplitRequest): LayerJob {
    if ([...this.jobs.values()].some(job => job.state === 'running')) throw new PanelError('Another extraction is still running. Wait for it to finish.', 409);
    assertNameFree(this.root, request.source, request.name);
    const job: LayerJob = { id: randomUUID(), request, state: 'running', prompts: [] };
    this.jobs.set(job.id, job);
    const session: Session = { output: '', abort: new AbortController() };
    this.sessions.set(job.id, session);
    void extractLayer(this.root, this.codex, request, {
      onPrompt: (label, text) => job.prompts.push({ label, text }),
      onOutput: chunk => { session.output = (session.output + chunk).slice(-OUTPUT_LIMIT); },
      signal: session.abort.signal,
    })
      .then(layer => { job.layer = layer; job.state = 'succeeded'; })
      .catch(error => { job.state = 'failed'; job.error = (error as Error).message; });
    return { ...job };
  }
}

export function layerJobView(job: LayerJob): string {
  const { request } = job;
  const what = `layer "${escape(request.name)}" (order ${request.order}) from ${escape(request.source)}`;
  const back = '<p><a href="/layer-splitter">← Back to the splitter</a></p>';
  if (job.state === 'running') return `${SPINNER_STYLE}<nav><a href="/">← All comics</a></nav><h1>Extracting layer</h1>${spinnerBlock(job, `Extracting ${what}. Attempt ${job.prompts.length || 1} of 3.`, LAYER_JOBS_BASE)}${back}`;
  if (job.state === 'failed') return `<nav><a href="/">← All comics</a></nav><h1>Extraction failed</h1><p role="alert">${escape(job.error ?? 'Unknown error.')}</p><p>No layer was saved.</p>${back}`;
  return `<nav><a href="/">← All comics</a></nav><h1>Layer extracted</h1><p role="status">Saved ${what}.</p>${back}`;
}
