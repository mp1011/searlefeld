import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { dirname, join } from 'node:path';
import sharp from 'sharp';
import type { Codex } from '../codex';
import { writeFileAtomic } from '../fsutil';
import { REFERENCE_DIR, POSES, heightCm, loadCharacterSizes, silhouettePath, silhouetteRef, type CharacterSize, type Pose } from '../characterSizes';
import { PanelError } from './panelEditor';
import { escape } from './views';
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

/** Prompt asking for the pose on plain white; the script, not the model, makes the final alpha. */
export function silhouettePrompt(size: CharacterSize, pose: Pose, turnaroundPath: string, outputPath: string): string {
  const posture = pose === 'standing'
    ? 'a neutral, upright standing pose, arms relaxed at the sides, feet together, facing the viewer'
    : 'a neutral, upright seated pose on an invisible chair (do not draw the chair), thighs horizontal, back straight, hands resting on the thighs, facing the viewer';
  return [
    `Create a full-body, front-view reference image of ${size.name} in ${posture}.`,
    `Image 1 (${turnaroundPath}) is the turnaround sheet: use it only for ${size.name}'s identity, body proportions and outline. Do not modify that file.`,
    'Render the figure as one flat, uniformly dark grey silhouette with no interior detail, shading or outline, on a perfectly plain white background (#FFFFFF), with nothing else in the image.',
    'The figure must fill the image from the very top edge to the very bottom edge (head touching the top, lowest point touching the bottom), centred, with no margin above or below.',
    `Save the PNG to: ${outputPath}`,
  ].join('\n');
}

export interface SilhouetteHooks { onPrompt?: (text: string) => void; onOutput?: (chunk: string) => void; signal?: AbortSignal }

/** Runs the agent once, post-processes its result and publishes the PNG with a `.prompt.json` sidecar. */
export async function generateSilhouette(root: string, codex: Codex, size: CharacterSize, pose: Pose, hooks: SilhouetteHooks = {}): Promise<string> {
  const turnaround = join(root, REFERENCE_DIR, ...size.turnaround.split('/'));
  if (!existsSync(turnaround)) throw new Error(`Turnaround sheet for ${size.name} not found: ${size.turnaround}`);
  const work = join(root, SIZES_WORK_DIR);
  mkdirSync(work, { recursive: true });
  const temp = join(work, `${randomUUID()}.png`);
  try {
    const prompt = silhouettePrompt(size, pose, turnaround, temp);
    hooks.onPrompt?.(prompt);
    const result = await codex.runNonInteractive(work, prompt, { onOutput: hooks.onOutput, signal: hooks.signal });
    if (hooks.signal?.aborted) throw new Error('Session terminated by user.');
    if (result.exitCode !== 0) throw new Error(`The image generator exited with code ${result.exitCode}: ${result.output.slice(-500)}`);
    if (!existsSync(temp)) throw new Error(`No image was saved to ${temp}.`);
    const png = await makeMeasureSilhouette(readFileSync(temp));
    const target = silhouettePath(root, size, pose);
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(`${target}.tmp`, png);
    renameSync(`${target}.tmp`, target);
    writeFileAtomic(target.replace(/\.png$/, '.prompt.json'), JSON.stringify({
      tool: 'image_gen.imagegen', mode: 'built-in', date: new Date().toISOString().slice(0, 10), asset: silhouetteRef(size, pose),
      prompt, inputs: [{ path: size.turnaround, role: 'identity and proportion reference' }],
      review: `Post-processed in code: thresholded to one solid colour (rgb ${SILHOUETTE_COLOR.r},${SILHOUETTE_COLOR.g},${SILHOUETTE_COLOR.b}), transparent background, trimmed to the figure. Height ${heightCm(size, pose)} cm.`,
    }, null, 2) + '\n');
    return target;
  } finally { rmSync(temp, { force: true }); }
}

export interface SizeJob { id: string; character: string; pose: Pose; state: 'running' | 'succeeded' | 'failed'; error?: string; prompt?: string }
interface Session { output: string; abort: AbortController }

/** In-memory silhouette jobs; the file is only written on success, so nothing needs to survive a restart. */
export class CharacterSizeJobs {
  private jobs = new Map<string, SizeJob>();
  private sessions = new Map<string, Session>();
  constructor(private root: string, private codex: Codex) {}
  get(id: string): SizeJob { const job = this.jobs.get(id); if (!job) throw new PanelError('Silhouette job not found.', 404); return { ...job }; }
  running(): SizeJob | undefined { const job = [...this.jobs.values()].find(j => j.state === 'running'); return job && { ...job }; }
  progress(id: string) { const job = this.get(id); return { busy: job.state === 'running', state: job.state, output: this.sessions.get(id)?.output ?? '' }; }
  terminate(id: string): SizeJob { const job = this.get(id); if (job.state === 'running') this.sessions.get(id)?.abort.abort(); return job; }
  start(characterSlug: string, pose: string): SizeJob {
    if (!(POSES as readonly string[]).includes(pose)) throw new PanelError('Unknown pose.', 400);
    let size: CharacterSize | undefined;
    try { size = loadCharacterSizes(this.root).find(s => s.slug === characterSlug); } catch (error) { throw new PanelError((error as Error).message, 422); }
    if (!size) throw new PanelError('Unknown character.', 404);
    if (this.running()) throw new PanelError('Another silhouette is still being generated. Wait for it to finish.', 409);
    const job: SizeJob = { id: randomUUID(), character: size.name, pose: pose as Pose, state: 'running' };
    this.jobs.set(job.id, job);
    const session: Session = { output: '', abort: new AbortController() };
    this.sessions.set(job.id, session);
    void generateSilhouette(this.root, this.codex, size, job.pose, {
      onPrompt: text => { job.prompt = text; },
      onOutput: chunk => { session.output = (session.output + chunk).slice(-OUTPUT_LIMIT); },
      signal: session.abort.signal,
    }).then(() => { job.state = 'succeeded'; }).catch(error => { job.state = 'failed'; job.error = (error as Error).message; });
    return { ...job };
  }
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
  const banner = running ? spinnerBlock(running, `Generating the ${running.pose} silhouette of ${escape(running.character)}.`, `${SIZES_BASE}/jobs`) : '';
  return `${SPINNER_STYLE}${head}<p>Measure silhouettes are made once from each turnaround sheet and reused by the measurement pages. Heights come from <code>${REFERENCE_DIR}/character/character_sizes.json</code>.</p>${banner}`
    + `<table>${sizes.map(size => `<tr><th scope="row">${escape(size.name)}</th>${POSES.map(pose => cell(root, size, pose, !!running)).join('')}</tr>`).join('')}</table>`
    + '<style>.measure{width:auto;max-height:240px}td,th{vertical-align:top;padding:8px;text-align:left}</style>';
}

export function characterSizeJobView(job: SizeJob): string {
  const back = `<p><a href="${SIZES_BASE}">← Back to Character Sizes</a></p>`;
  if (job.state === 'running') return `${SPINNER_STYLE}<h1>Generating silhouette</h1>${spinnerBlock(job, `Generating the ${job.pose} silhouette of ${escape(job.character)}.`, `${SIZES_BASE}/jobs`)}${back}`;
  if (job.state === 'failed') return `<h1>Silhouette failed</h1><p role="alert">${escape(job.error ?? 'Unknown error.')}</p><p>Nothing was saved.</p>${back}`;
  return `<h1>Silhouette saved</h1><p role="status">Saved the ${job.pose} silhouette of ${escape(job.character)}.</p>${back}`;
}
