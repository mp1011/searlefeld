import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { dirname, join, relative, sep } from 'node:path';
import sharp from 'sharp';
import type { Codex, RunHooks } from '../codex';
import { generateReviewedImage } from '../reviewedImage';
import { writeFileAtomic } from '../fsutil';
import { AILAN_SLUG, CHARACTER_SIZES_FILE, REFERENCE_DIR, POSES, characterSizeSlug, heightCm, loadCharacterSizes, parseCharacterSizes, silhouettePath, silhouetteRef, type CharacterSize, type Pose } from '../characterSizes';
import type { Panels } from '../panels';
import { COMIC_SRC_DIR } from '../scaffold';
import { PanelError } from './panelEditor';
import { escape } from './views';
import { parseAdditions, renderImagePrompt, templatePreparationPrompt, withUserInstruction, type ImageRequestFields } from './imageRequest';
import { digest, assertPromptCurrent, preparedPrompt, type PreparedPrompt } from './promptReview';
import { spinnerBlock, SPINNER_STYLE } from './progressView';

export const SIZES_BASE = '/character-sizes';
const MAIN_CAST = new Set([AILAN_SLUG, 'max', 'roko', 'chinese-room']);
/** Scratch folder for the agent's working image (gitignored). */
export const SIZES_WORK_DIR = 'tmp/character-sizes';
/** The one colour every measure silhouette is filled with. */
export const SILHOUETTE_COLOR = { r: 31, g: 119, b: 180 };
const OUTPUT_LIMIT = 20000;

function secondaryNames(root: string): Map<string, string> {
  const comics = join(root, COMIC_SRC_DIR);
  const names = new Map<string, string>();
  if (!existsSync(comics)) return names;
  for (const dir of readdirSync(comics, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
    if (!dir.isDirectory()) continue;
    let comic: Panels | null;
    try {
      comic = JSON.parse(readFileSync(join(comics, dir.name, 'panels.json'), 'utf8'));
    } catch (error) {
      if (error instanceof SyntaxError || (error as NodeJS.ErrnoException).code === 'ENOENT') continue;
      throw error;
    }
    if (!Array.isArray(comic?.panels)) continue;
    for (const panel of comic.panels) {
      if (!Array.isArray(panel?.characters)) continue;
      for (const entry of panel.characters) {
        if (typeof entry?.character !== 'string') continue;
        const name = entry.character.trim().replaceAll('_', ' ');
        const slug = characterSizeSlug(name);
        if (!slug || MAIN_CAST.has(slug) || names.has(slug)) continue;
        names.set(slug, name === name.toLowerCase() ? name.replace(/(^|[\s-])[a-z]/g, part => part.toUpperCase()) : name);
      }
    }
  }
  return names;
}

export function saveSecondarySize(root: string, form: URLSearchParams): void {
  const file = join(root, REFERENCE_DIR, CHARACTER_SIZES_FILE);
  const text = readFileSync(file, 'utf8');
  const sizes = parseCharacterSizes(text);
  const slug = form.get('character') ?? '';
  const saved = sizes.find(size => size.slug === slug);
  const name = saved?.secondary ? saved.name : secondaryNames(root).get(slug);
  if (!name || MAIN_CAST.has(slug)) throw new PanelError('Choose a secondary character.', 404);
  const height = (field: string, label: string) => {
    const number = Number(form.get(field));
    if (!Number.isFinite(number) || number <= 0) throw new PanelError(`${label} must be a positive number of cm.`, 400);
    return number;
  };
  const config = JSON.parse(text);
  const key = saved?.name ?? name;
  config.characters[key] = { ...config.characters[key], standingCm: height('standingCm', 'Standing height'), sittingCm: height('sittingCm', 'Sitting height'), secondary: true };
  writeFileAtomic(file, `${JSON.stringify(config, null, 2)}\n`);
}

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

export interface SizeJob {
  id: string; character: string; slug: string; pose: Pose;
  state: 'preparing' | 'running' | 'succeeded' | 'failed';
  error?: string; prompt?: string;
}
interface Session { output: string; abort: AbortController }
const isBusy = (job: SizeJob) => job.state === 'preparing' || job.state === 'running';
export const SIZE_JOBS_BASE = `${SIZES_BASE}/jobs`;

/** In-memory silhouette generation with mechanical thresholding and trimming. */
export class CharacterSizeJobs {
  private jobs = new Map<string, SizeJob>();
  private sessions = new Map<string, Session>();
  constructor(private root: string, private codex: Codex) {}
  /** Generation inputs come from the reference library only; this folder deliberately never exists. */
  private get inputsDir() { return join(this.root, SIZES_WORK_DIR, 'inputs'); }
  private find(id: string): SizeJob { const job = this.jobs.get(id); if (!job) throw new PanelError('Silhouette job not found. Start the generation again.', 404); return job; }
  get(id: string): SizeJob { return { ...this.find(id) }; }
  running(): SizeJob | undefined { const job = [...this.jobs.values()].find(isBusy); return job && { ...job }; }
  progress(id: string) { const job = this.get(id); return { busy: isBusy(job), state: job.state, output: this.sessions.get(id)?.output ?? '' }; }
  terminate(id: string): SizeJob {
    const job = this.find(id);
    if (isBusy(job)) this.sessions.get(id)?.abort.abort();
    return { ...job };
  }

  private sizeFor(slug: string): CharacterSize {
    let size: CharacterSize | undefined;
    try { size = loadCharacterSizes(this.root).find(s => s.slug === slug); } catch (error) { throw new PanelError((error as Error).message, 422); }
    if (!size) throw new PanelError('Unknown character.', 404);
    if (size.secondary) throw new PanelError('Secondary characters use Ailan’s measurement silhouettes.', 400);
    return size;
  }
  private turnaroundPath(size: CharacterSize) { return join(this.root, REFERENCE_DIR, ...size.turnaround.split('/')); }
  private configDigest() { return digest(join(this.root, REFERENCE_DIR, CHARACTER_SIZES_FILE)); }

  /** Prepares and generates a silhouette. */
  start(characterSlug: string, pose: string): SizeJob {
    if (!(POSES as readonly string[]).includes(pose)) throw new PanelError('Unknown pose.', 400);
    const size = this.sizeFor(characterSlug);
    if ([...this.jobs.values()].some(isBusy)) throw new PanelError('Another silhouette is still being generated. Finish or cancel it first.', 409);
    if (!existsSync(this.turnaroundPath(size))) throw new PanelError(`Turnaround sheet for ${size.name} not found: ${size.turnaround}`, 404);
    const job: SizeJob = { id: randomUUID(), character: size.name, slug: size.slug, pose: pose as Pose, state: 'preparing' };
    this.jobs.set(job.id, job);
    void this.generate(job, size).catch(error => { job.state = 'failed'; job.error = (error as Error).message; });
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

  private async generate(job: SizeJob, size: CharacterSize): Promise<void> {
    const work = join(this.root, SIZES_WORK_DIR);
    mkdirSync(work, { recursive: true });
    const turnaround = this.turnaroundPath(size);
    const destination = join(work, `${randomUUID()}.png`), output = join(work, `${randomUUID()}.prepared-request.json`);
    const fields = silhouetteFields(size, job.pose), rendered = renderImagePrompt(fields);
    const inputs = [{ path: turnaround, role: 'identity and proportion reference (turnaround sheet; do not modify)' }];
    const session = this.session(job);
    const turnaroundDigest = digest(turnaround), config = this.configDigest();
    try {
      const result = await this.run(job, session, templatePreparationPrompt(fields, rendered, inputs, [], output));
      if (session.abort.signal.aborted) throw new Error('Session terminated by user.');
      if (result.exitCode !== 0) throw new Error(`Prompt preparation failed (exit ${result.exitCode}): ${result.output.slice(-500)}`);
      const additions = parseAdditions(JSON.parse(readFileSync(output, 'utf8')), []);
      const prepared = preparedPrompt(this.root, this.inputsDir, { prompt: withUserInstruction(rendered, additions.userInstruction), inputs, available: [], options: {}, destination, unresolved: additions.unresolved }, destination);
      const assertCurrent = () => {
        if (session.abort.signal.aborted) throw new Error('Session terminated by user.');
        if (!existsSync(turnaround) || digest(turnaround) !== turnaroundDigest || this.configDigest() !== config) {
          throw new Error('The turnaround sheet or size configuration changed. Generate again with the current files.');
        }
        assertPromptCurrent(this.root, this.inputsDir, prepared);
      };
      assertCurrent();
      job.state = 'running';
      await generateReviewedImage(work, prepared, (prompt, hooks) => this.run(job, session, prompt, hooks), assertCurrent, 'direct');
      await publishSilhouette(this.root, size, job.pose, prepared, readFileSync(destination), assertCurrent);
      job.state = 'succeeded';
    } finally {
      rmSync(output, { force: true });
      rmSync(destination, { force: true });
    }
  }
}

/** Thresholds/trims the generated image, then publishes it with a sidecar recording the generation prompt and inputs. */
async function publishSilhouette(root: string, size: CharacterSize, pose: Pose, request: PreparedPrompt, image: Buffer, assertCurrent: () => void): Promise<void> {
  const png = await makeMeasureSilhouette(image);
  assertCurrent();
  const target = silhouettePath(root, size, pose);
  const refs = join(root, REFERENCE_DIR);
  mkdirSync(dirname(target), { recursive: true });
  writeFileSync(`${target}.tmp`, png);
  renameSync(`${target}.tmp`, target);
  writeFileAtomic(target.replace(/\.png$/, '.prompt.json'), JSON.stringify({
    tool: 'image_gen.imagegen', mode: 'built-in', date: new Date().toISOString().slice(0, 10), asset: silhouetteRef(size, pose),
    prompt: request.prompt, inputs: request.inputs.map(i => ({ path: relative(refs, i.path).split(sep).join('/'), role: i.role })), options: request.options,
    review: `Generated from the turnaround sheet. Post-processed in code: thresholded to one solid colour (rgb ${SILHOUETTE_COLOR.r},${SILHOUETTE_COLOR.g},${SILHOUETTE_COLOR.b}), transparent background, trimmed to the figure. Height ${heightCm(size, pose)} cm.`,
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

function secondaryForm(slug: string, name: string, defaults: CharacterSize): string {
  return `<form method="post" action="${SIZES_BASE}/save"><h3>${escape(name)}</h3><input type="hidden" name="character" value="${escape(slug)}">`
    + `<label>Standing height (cm)<input type="number" name="standingCm" step="any" required value="${defaults.standingCm}"></label>`
    + `<label>Sitting height (cm)<input type="number" name="sittingCm" step="any" required value="${defaults.sittingCm}"></label>`
    + `<button>Save ${escape(name)}’s heights</button></form>`;
}

/** The Character Sizes page. A bad config shows its error instead of the table. */
export function characterSizesView(root: string, running?: SizeJob, notice = ''): string {
  const head = `<nav><a href="/">← All comics</a></nav><h1>Character Sizes</h1>${notice}`;
  let sizes: CharacterSize[], names: Map<string, string>;
  try {
    sizes = loadCharacterSizes(root);
    names = secondaryNames(root);
  } catch (error) { return `${head}<p role="alert">${escape((error as Error).message)}</p>`; }
  const configured = new Map(sizes.map(size => [size.slug, size]));
  for (const size of sizes) if (size.secondary && !MAIN_CAST.has(size.slug)) names.set(size.slug, size.name);
  const ailan = configured.get(AILAN_SLUG);
  const secondary = [...names].map(([slug, name]) => {
    const saved = configured.get(slug);
    const defaults = saved ?? ailan;
    return defaults ? secondaryForm(slug, saved?.name ?? name, defaults) : '';
  }).join('');
  const cast = sizes.filter(size => !names.has(size.slug));
  const banner = running ? spinnerBlock(running, `Generating the ${running.pose} silhouette of ${escape(running.character)}.`, SIZE_JOBS_BASE) : '';
  return `${SPINNER_STYLE}${head}<p>Measure silhouettes are made once from each turnaround sheet and reused by the measurement pages. Heights come from <code>${REFERENCE_DIR}/character/character_sizes.json</code>.</p>${banner}`
    + `<table>${cast.map(size => `<tr><th scope="row">${escape(size.name)}</th>${POSES.map(pose => cell(root, size, pose, !!running)).join('')}</tr>`).join('')}</table>`
    + (names.size ? `<section><h2>Secondary characters</h2><p>Pose Editor uses Ailan’s silhouettes at each character’s saved heights.</p>${secondary}${ailan ? '' : '<p role="alert">Configure Ailan’s heights to add new secondary characters.</p>'}</section>` : '')
    + '<style>.measure{width:auto;max-height:240px}td,th{vertical-align:top;padding:8px;text-align:left}</style>';
}

export function characterSizeJobView(job: SizeJob): string {
  const back = `<p><a href="${SIZES_BASE}">← Back to Character Sizes</a></p>`;
  if (job.state === 'preparing') return `${SPINNER_STYLE}<h1>Preparing request</h1>${spinnerBlock(job, `Preparing the ${job.pose} silhouette request for ${escape(job.character)}. Nothing is generated yet.`, SIZE_JOBS_BASE)}${back}`;
  if (job.state === 'running') return `${SPINNER_STYLE}<h1>Generating silhouette</h1>${spinnerBlock(job, `Generating the ${job.pose} silhouette of ${escape(job.character)}.`, SIZE_JOBS_BASE)}${back}`;
  if (job.state === 'failed') return `<h1>Silhouette failed</h1><p role="alert">${escape(job.error ?? 'Unknown error.')}</p><p>Nothing was saved; any existing silhouette is unchanged.</p>${back}`;
  return `<h1>Silhouette saved</h1><p role="status">Saved the ${job.pose} silhouette of ${escape(job.character)}.</p>${back}`;
}
