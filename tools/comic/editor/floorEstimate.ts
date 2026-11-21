import { existsSync, mkdirSync, readFileSync, rmSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { join } from 'node:path';
import sharp from 'sharp';
import type { Codex } from '../codex';
import { writeFileAtomic } from '../fsutil';
import { loadCharacterSizes } from '../characterSizes';
import { scaleSidecar, validateScale, type FloorScale, type Pt } from '../floorScale';
import { PanelError } from './panelEditor';
import { escape } from './views';
import { SPINNER_STYLE, spinnerBlock } from './progressView';
const MEASURE_BASE = '/background-measurement';
import { LOCATION_DIR, listLocationImages } from './layerSplitterView';

/** Where unsaved AI drafts live (gitignored scratch space). */
export const ESTIMATE_DIR = 'tmp/floor-estimates';
export const ESTIMATE_RETRIES = 2;
const OUTPUT_LIMIT = 20000;

const draftName = (source: string): string => `${source.replace(/[^A-Za-z0-9._-]+/g, '_')}.draft.json`;
export const draftPath = (root: string, source: string): string => join(root, ESTIMATE_DIR, draftName(source));

const isPt = (p: unknown): p is Pt => !!p && typeof p === 'object' && typeof (p as Pt).x === 'number' && typeof (p as Pt).y === 'number';

/**
 * Parses the agent's reply (untrusted) into a scale. Only a bare JSON object (optionally in a code fence) is accepted;
 * the result must pass the same validateScale as manual saves.
 */
export function parseFloorEstimate(text: string, source: string): FloorScale {
  let raw = text.trim();
  const fenced = /^```(?:json)?\s*([\s\S]*?)\s*```$/.exec(raw);
  if (fenced) raw = fenced[1];
  let data: Record<string, unknown>;
  try { data = JSON.parse(raw) as Record<string, unknown>; } catch { throw new Error('The estimate is not valid JSON.'); }
  if (!data || typeof data !== 'object' || Array.isArray(data)) throw new Error('The estimate must be a JSON object.');
  if (!Array.isArray(data.quad) || data.quad.length !== 4 || !data.quad.every(isPt)) throw new Error('The estimate needs exactly four floor corners, each with numeric x and y.');
  const scale: FloorScale = {
    source, quad: data.quad.map(p => ({ x: p.x, y: p.y })) as FloorScale['quad'],
    widthCm: data.widthCm as number, depthCm: data.depthCm as number, origin: 'ai', updated: new Date().toISOString(),
  };
  const ref = data.verticalRef as Record<string, unknown> | undefined | null;
  if (ref) {
    if (!isPt(ref.base) || !isPt(ref.top)) throw new Error('The vertical reference needs numeric base and top points.');
    scale.verticalRef = { base: { x: ref.base.x, y: ref.base.y }, top: { x: ref.top.x, y: ref.top.y }, heightCm: ref.heightCm as number, label: typeof ref.label === 'string' ? ref.label : '' };
  }
  const problem = validateScale(scale);
  if (problem) throw new Error(problem);
  return scale;
}

export function readDraft(root: string, source: string): FloorScale | undefined {
  try { return JSON.parse(readFileSync(draftPath(root, source), 'utf8')) as FloorScale; } catch { return undefined; }
}
export const discardDraft = (root: string, source: string): void => rmSync(draftPath(root, source), { force: true });

function castHints(root: string): string {
  try { return loadCharacterSizes(root).map(s => `${s.name} stands ${s.standingCm} cm (sitting ${s.sittingCm} cm)`).join('; ') + '; Chinese Room is a 90 x 67.5 cm wall-mounted monitor whose centre is 160 cm above the floor'; } catch { return ''; }
}

export function estimatePrompt(imagePath: string, width: number, height: number, outputPath: string, hints: string, previousError?: string): string {
  return [
    `Look at the apartment image at ${imagePath} (${width} x ${height} pixels, origin top-left, x right, y down). Do not modify it.`,
    'Choose a rectangle lying flat on the floor whose four corners are all visible in the image, and estimate its real-world size in cm.',
    'Give its corners in image pixels in this order: back-left, back-right, front-right, front-left (the rectangle is widthCm wide along back-left to back-right and depthCm deep from back to front).',
    'If an upright object of known height is visible (a door, the monitor, a character), also give a vertical reference: the pixel point where it meets the floor (base), the pixel point of its top, its height in cm and a short label. The top must be higher in the image than the base. Omit verticalRef if none is reliable.',
    hints ? `Known real-world sizes: ${hints}.` : '',
    `Write ONLY a JSON object to ${outputPath}, exactly of the form {"quad":[{"x":0,"y":0},{"x":0,"y":0},{"x":0,"y":0},{"x":0,"y":0}],"widthCm":0,"depthCm":0,"verticalRef":{"base":{"x":0,"y":0},"top":{"x":0,"y":0},"heightCm":0,"label":""}} with no prose.`,
    previousError ? `Your previous answer was rejected: ${previousError} Fix it.` : '',
  ].filter(Boolean).join('\n');
}

export function estimateJobView(job: EstimateJob): string {
  const back = `<p><a href="${MEASURE_BASE}?source=${encodeURIComponent(job.source)}">← Back to Background Measurement</a></p>`;
  if (job.state === 'running') return `${SPINNER_STYLE}<h1>Estimating floor</h1>${spinnerBlock(job, `Estimating the floor of ${escape(job.source)} with AI.`, `${MEASURE_BASE}/jobs`)}${back}`;
  if (job.state === 'failed') return `<h1>Floor estimate failed</h1><p role="alert">${escape(job.error ?? 'Unknown error.')}</p><p>Nothing was saved.</p>${back}`;
  return `<h1>Floor estimate ready</h1><p role="status">The estimate is an unsaved draft.</p>${back}`;
}

export interface EstimateJob { id: string; source: string; state: 'running' | 'succeeded' | 'failed'; error?: string; prompt?: string }
interface Session { output: string; abort: AbortController }

/** In-memory estimate jobs. The draft is a temp file; nothing is saved to the sidecar. */
export class FloorEstimateJobs {
  private jobs = new Map<string, EstimateJob>();
  private sessions = new Map<string, Session>();
  constructor(private root: string, private codex: Codex) {}
  get(id: string): EstimateJob { const job = this.jobs.get(id); if (!job) throw new PanelError('Estimate job not found.', 404); return { ...job }; }
  running(): EstimateJob | undefined { const job = [...this.jobs.values()].find(j => j.state === 'running'); return job && { ...job }; }
  /** The most recent job for a source (so the page can show its error). */
  latest(source: string): EstimateJob | undefined { const list = [...this.jobs.values()].filter(j => j.source === source); const job = list[list.length - 1]; return job && { ...job }; }
  progress(id: string) { const job = this.get(id); return { busy: job.state === 'running', state: job.state, output: this.sessions.get(id)?.output ?? '' }; }
  terminate(id: string): EstimateJob { const job = this.get(id); if (job.state === 'running') this.sessions.get(id)?.abort.abort(); return job; }

  start(source: string): EstimateJob {
    if (!listLocationImages(this.root).includes(source)) throw new PanelError('Choose a source image from the location reference folder.', 400);
    if (existsSync(join(this.root, LOCATION_DIR, scaleSidecar(source)))) throw new PanelError('This image already has a saved floor scale.', 409);
    if (this.running()) throw new PanelError('Another floor estimate is still running. Wait for it to finish.', 409);
    const job: EstimateJob = { id: randomUUID(), source, state: 'running' };
    this.jobs.set(job.id, job);
    const session: Session = { output: '', abort: new AbortController() };
    this.sessions.set(job.id, session);
    discardDraft(this.root, source);
    void this.run(job, session).then(() => { job.state = 'succeeded'; }).catch(error => { job.state = 'failed'; job.error = (error as Error).message; });
    return { ...job };
  }

  private async run(job: EstimateJob, session: Session): Promise<void> {
    const imagePath = join(this.root, LOCATION_DIR, ...job.source.split('/'));
    const meta = await sharp(imagePath).metadata();
    const work = join(this.root, ESTIMATE_DIR);
    mkdirSync(work, { recursive: true });
    let lastError: string | undefined;
    for (let attempt = 0; attempt <= ESTIMATE_RETRIES; attempt++) {
      if (session.abort.signal.aborted) throw new Error('Session terminated by user.');
      const out = join(work, `${randomUUID()}.json`);
      try {
        const prompt = estimatePrompt(imagePath, meta.width ?? 0, meta.height ?? 0, out, castHints(this.root), lastError);
        job.prompt = prompt;
        const result = await this.codex.runNonInteractive(work, prompt, { onOutput: c => { session.output = (session.output + c).slice(-OUTPUT_LIMIT); }, signal: session.abort.signal });
        if (session.abort.signal.aborted) throw new Error('Session terminated by user.');
        if (result.exitCode !== 0) throw new Error(`The agent exited with code ${result.exitCode}: ${result.output.slice(-500)}`);
        if (!existsSync(out)) { lastError = `No answer was written to ${out}.`; continue; }
        try {
          const scale = parseFloorEstimate(readFileSync(out, 'utf8'), job.source);
          writeFileAtomic(draftPath(this.root, job.source), `${JSON.stringify(scale, null, 2)}\n`);
          return;
        } catch (error) { lastError = (error as Error).message; }
      } finally { rmSync(out, { force: true }); }
    }
    throw new Error(`The agent did not produce a valid floor estimate after ${ESTIMATE_RETRIES + 1} attempts: ${lastError}`);
  }
}
