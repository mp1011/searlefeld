import { existsSync, readdirSync, readFileSync, realpathSync, statSync } from 'node:fs';
import { extname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { loadPanels, type Panels } from '../panels';
import { readStatus, type Status } from '../status';
import { COMIC_SRC_DIR } from '../scaffold';
import { detailArtworkName } from '../detailStrip';
import { backgroundFileName } from '../stages/background';
import { characterFileName } from '../stages/character';
import { speechFileName } from '../stages/speech';
import { COMIC_FILE, FULL_BACKGROUND_FILE, PREVIEW_COMIC_FILE, colorFileName } from '../stages/stitch';
import { previousFileName } from '../staged';
import { page, catalog, comicView } from './views';
import type { JobOverride } from './panelView';
import { revision } from './panelEditor';
import { referenceCompareView, listReferences, referenceUrl } from './referenceCompare';
import { REPOSITION_SCRIPT } from './characterReposition';
import { MEASURE_SCRIPT } from './characterMeasure';
import { SPEECH_POSITION_SCRIPT, speechPreviewSvg, characterImageSize } from './speechPositions';
import { REGION_SCRIPT } from './regionView';
import { LAYERS_SCRIPT } from './backgroundLayers';
import { readBackgroundRecord, type BackgroundRecord } from './backgroundCrop';
import { layerSplitterView, LAYER_SPLITTER_SCRIPT } from './layerSplitterView';
import { characterSizesView } from './characterSizes';
import { floorScaleView, FLOOR_SCALE_SCRIPT, MEASURE_BASE } from './floorScale';
import { SPINNER_SCRIPT } from './progressView';
import { AUTOSUBMIT_SCRIPT } from './characterMain';
import { PROMPT_REVIEW_SCRIPT } from './promptReview';
import { stageReference, REFERENCE_ROOT } from './referenceChoice';
import { comparisonOptions, libraryOptions, COMPARISON_SCRIPT, type Comparison } from './comparison';
import { ANONYMOUS_BASE, ANONYMOUS_SCRIPT, ANONYMOUS_SCRIPT_URL, anonymousGallery } from './anonymousCharacters';

export interface Comic {
  name: string;
  title: string;
  panels?: Panels;
  status?: Status;
  image?: string;
  panelImages: (string | undefined)[];
  error?: string;
  revision?: string;
  fullImage?: string;
  allCharactersImage?: string;
  fullBackgroundImage?: string;
  fullDetailReady?: boolean;
  /** Layout preview stitched from sketches, when generated. */
  previewImage?: string;
  stageImages?: Record<number, (string | undefined)[]>;
  previousImages?: Record<number, (string | undefined)[]>;
  comparisons?: Comparison[][];
  /** All reference images and comic pngs, offered as a grouped menu in every panel's comparison. */
  library?: Comparison[];
  /** Box and request of the last region edit job (kept after Reject), to preselect the rectangle. */
  lastRegion?: { panel: number; kind: string; x: number; y: number; width: number; height: number; request: string };
  /** Reference library ids with preview URLs, for the stage-4-6 picker. */
  references?: { id: string; url: string }[];
  /** Chosen reference per stage (4-6), indexed by panel. */
  chosenReferences?: Record<number, (string | undefined)[]>;
  /** Pixel size of each panel's character image, for the speech position editor. */
  /** Repo root, for listing location references in the manual crop editor. */
  root?: string;
  /** Saved manual-crop record (background.json) per panel. */
  backgroundRecords?: (BackgroundRecord | undefined)[];
  characterSizes?: ({ width: number; height: number } | undefined)[];
}
const imageTypes: Record<string, string> = { '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.gif': 'image/gif' };
function inside(root: string, path: string): boolean {
  const rel = relative(root, path);
  return rel !== '..' && !rel.startsWith(`..${sep}`) && !isAbsolute(rel);
}
/** Check both lexical and canonical paths so symlinks/junctions cannot expose other files. */
export function confined(root: string, path: string): string | undefined {
  const target = resolve(root, path);
  if (!inside(resolve(root), target) || !existsSync(target) || !existsSync(root)) return;
  const real = realpathSync(target);
  return inside(realpathSync(root), real) ? real : undefined;
}
export function confinedFile(root: string, name: string): string | undefined {
  const path = confined(root, name);
  return path && statSync(path, { throwIfNoEntry: false })?.isFile() ? path : undefined;
}
export function fullDetailReady(dir: string): boolean {
  return !!confinedFile(dir, FULL_BACKGROUND_FILE);
}
export const assetUrl = (name: string, file: string) => `/assets/comics/${encodeURIComponent(name)}/${encodeURIComponent(file)}`;
function readComic(root: string, name: string): Comic {
  const comic: Comic = { name, title: name, panelImages: [] };
  const dir = confined(join(root, COMIC_SRC_DIR), name);
  if (!dir || !statSync(dir).isDirectory()) throw new Error('Comic not found');
  try {
    const panelsPath = confined(dir, 'panels.json');
    const statusPath = confined(dir, 'status.json');
    if (!panelsPath || !statusPath) throw new Error('Missing or inaccessible panels.json or status.json');
    const text = readFileSync(panelsPath, 'utf8');
    comic.panels = loadPanels(text);
    comic.revision = revision(text);
    comic.title = comic.panels.title.trim() || name;
    comic.status = readStatus(dir);
    const fullPath = confined(dir, COMIC_FILE);
    if (fullPath) comic.fullImage = `${assetUrl(name, COMIC_FILE)}?v=${statSync(fullPath).mtimeMs}`;
    const detailName = detailArtworkName(dir);
    const detailPath = detailName && confined(dir, detailName);
    if (detailName && detailPath && statSync(detailPath).isFile()) {
      comic.allCharactersImage = `${assetUrl(name, detailName)}?v=${statSync(detailPath).mtimeMs}`;
    }
    const fullBackgroundPath = confined(dir, FULL_BACKGROUND_FILE);
    if (fullBackgroundPath) comic.fullBackgroundImage = `${assetUrl(name, FULL_BACKGROUND_FILE)}?v=${statSync(fullBackgroundPath).mtimeMs}`;
    comic.fullDetailReady = fullDetailReady(dir);
    const previewPath = confined(dir, PREVIEW_COMIC_FILE);
    if (previewPath) comic.previewImage = `${assetUrl(name, PREVIEW_COMIC_FILE)}?v=${statSync(previewPath).mtimeMs}`;
    comic.stageImages = Object.fromEntries([4, 5, 6].map(stage => [stage, comic.panels!.panels.map((_, index) => {
      const file = stage === 4 ? backgroundFileName(index) : stage === 5 ? characterFileName(index) : speechFileName(index);
      const path = confined(dir, file); return path ? `${assetUrl(name, file)}?v=${statSync(path).mtimeMs}` : undefined;
    })]));
    comic.previousImages = Object.fromEntries([4, 5, 6].map(stage => [stage, comic.panels!.panels.map((_, index) => {
      const file = previousFileName(stage === 4 ? backgroundFileName(index) : stage === 5 ? characterFileName(index) : speechFileName(index));
      const path = confined(dir, file); return path ? `${assetUrl(name, file)}?v=${statSync(path).mtimeMs}` : undefined;
    })]));
    comic.root = root;
    comic.backgroundRecords = comic.panels.panels.map((_, i) => readBackgroundRecord(dir, i));
    comic.characterSizes = comic.panels.panels.map((_, i) => { try { return characterImageSize(dir, i); } catch { return undefined; } });
    comic.references = listReferences(root).map(id => ({ id, url: referenceUrl(id, statSync(join(root, REFERENCE_ROOT, id)).mtimeMs) }));
    comic.chosenReferences = Object.fromEntries([4, 5, 6].map(stage => [stage, comic.panels!.panels.map((panel, i) => stage === 4 ? panel.background.reference?.trim() || undefined : stageReference(dir, stage, i + 1))]));
    comic.comparisons = comic.panels.panels.map((panel, i) => comparisonOptions(root, panel, comic.stageImages?.[4]?.[i]));
    comic.library = libraryOptions(root, name);
    try {
      const jobPath = confined(dir, 'editor-job.json');
      const job = jobPath && JSON.parse(readFileSync(jobPath, 'utf8'));
      if (job?.region) comic.lastRegion = { panel: job.panel, kind: job.kind, ...job.region };
    } catch { /* A missing or malformed job file only loses the preselected rectangle. */ }
    const candidates: string[] = [COMIC_FILE];
    comic.panelImages = comic.panels.panels.map((_, index) => {
      const files = [colorFileName(index), speechFileName(index), characterFileName(index), backgroundFileName(index)];
      candidates.push(...files);
      const file = files.find(file => { const path = confined(dir, file); return path && statSync(path).isFile(); });
      return file ? assetUrl(name, file) : undefined;
    });
    // Most recently written artifact wins, including a regenerated earlier stage.
    const latest = candidates.map(file => ({ file, path: confined(dir, file) }))
      .filter(item => item.path && statSync(item.path).isFile())
      .sort((a, b) => statSync(b.path!).mtimeMs - statSync(a.path!).mtimeMs)[0];
    if (latest) comic.image = assetUrl(name, latest.file);
  } catch (error) { comic.error = (error as Error).message; }
  return comic;
}
/** Render the comic editor with a panel job in the main section; undefined when the comic cannot be shown. */
export function renderComicWithJob(repoRoot: string, name: string, query: URLSearchParams, job: JobOverride): string | undefined {
  try {
    const comic = readComic(repoRoot, name);
    if (comic.error || !comic.panels || (job.stage !== 7 && !comic.panels.panels[job.panel - 1])) return undefined;
    return page(comic.title, comicView(comic, query, job));
  } catch { return undefined; }
}
export interface EditorResponse { status: number; type: string; body: string | Buffer; location?: string; }
export function routeEditor(repoRoot: string, rawPath: string): EditorResponse {
  const html = (status: number, title: string, body: string): EditorResponse => ({ status, type: 'text/html; charset=utf-8', body: page(title, body) });
  try {
    if (rawPath.split('?')[0] === ANONYMOUS_SCRIPT_URL) return { status: 200, type: 'text/javascript; charset=utf-8', body: ANONYMOUS_SCRIPT };
    const parts = rawPath.split('?')[0].split('/').slice(1).map(decodeURIComponent);
    if (parts.some(part => /[\\/:\0]/.test(part) || part === '.' || part === '..')) return html(404, 'Not found', 'Path not found.');
    if (parts[0] === 'assets' && parts.length === 2 && parts[1] === 'region.js') return { status: 200, type: 'text/javascript; charset=utf-8', body: REGION_SCRIPT };
    if (parts[0] === 'assets' && parts.length === 2 && parts[1] === 'layers.js') return { status: 200, type: 'text/javascript; charset=utf-8', body: LAYERS_SCRIPT };
    if (parts[0] === 'assets' && parts.length === 2 && parts[1] === 'speech-positions.js') return { status: 200, type: 'text/javascript; charset=utf-8', body: SPEECH_POSITION_SCRIPT };
    if (parts.length === 3 && parts[0] === 'comics' && parts[2] === 'speech-preview') {
      const q = new URL(rawPath, 'http://local').searchParams;
      return { status: 200, type: 'image/svg+xml', body: speechPreviewSvg(repoRoot, parts[1], Number(q.get('panel')), q.get('boxes')) };
    }
    if (parts[0] === 'assets' && parts.length === 2 && parts[1] === 'layer-splitter.js') return { status: 200, type: 'text/javascript; charset=utf-8', body: LAYER_SPLITTER_SCRIPT };
    if (parts.length === 1 && parts[0] === 'layer-splitter') return html(200, 'Background Layer Splitter', layerSplitterView(repoRoot, '', new URL(rawPath, 'http://local').searchParams.get('source') ?? ''));
    if (parts[0] === 'assets' && parts.length === 2 && parts[1] === 'floor-scale.js') return { status: 200, type: 'text/javascript; charset=utf-8', body: FLOOR_SCALE_SCRIPT };
    if (parts.length === 1 && parts[0] === MEASURE_BASE.slice(1)) return html(200, 'Background Measurement', floorScaleView(repoRoot, new URL(rawPath, 'http://local').searchParams.get('source') ?? ''));
    if (parts.length === 1 && parts[0] === 'character-sizes') return html(200, 'Character Sizes', characterSizesView(repoRoot));
    if (rawPath.split('?')[0] === ANONYMOUS_BASE) return html(200, 'Anonymous Characters', anonymousGallery(repoRoot));
    if (parts[0] === 'assets' && parts.length === 2 && parts[1] === 'autosubmit.js') return { status: 200, type: 'text/javascript; charset=utf-8', body: AUTOSUBMIT_SCRIPT };
    if (parts[0] === 'assets' && parts.length === 2 && parts[1] === 'spinner.js') return { status: 200, type: 'text/javascript; charset=utf-8', body: SPINNER_SCRIPT };
    if (parts[0] === 'assets' && parts.length === 2 && parts[1] === 'measure.js') return { status: 200, type: 'text/javascript; charset=utf-8', body: MEASURE_SCRIPT };
    if (parts[0] === 'assets' && parts.length === 2 && parts[1] === 'reposition.js') return { status: 200, type: 'text/javascript; charset=utf-8', body: REPOSITION_SCRIPT };
    if (parts[0] === 'assets' && parts.length === 2 && parts[1] === 'prompt-review.js') return { status: 200, type: 'text/javascript; charset=utf-8', body: PROMPT_REVIEW_SCRIPT };
    if (parts[0] === 'assets' && parts.length === 2 && parts[1] === 'comparison.js') return { status: 200, type: 'text/javascript; charset=utf-8', body: COMPARISON_SCRIPT };
    if (parts[0] === 'assets') {
      const root = parts[1] === 'comics' ? join(repoRoot, COMIC_SRC_DIR)
        : parts[1] === 'references' ? join(repoRoot, 'agent_docs/comic_notes/reference_images') : undefined;
      const file = root && parts.length > 2 ? confined(root, parts.slice(2).join('/')) : undefined;
      const type = file && imageTypes[extname(file).toLowerCase()];
      if (!file || !type || !statSync(file).isFile()) return html(404, 'Not found', 'Image not found.');
      return { status: 200, type, body: readFileSync(file) };
    }
    if (parts.length === 1 && parts[0] === '') {
      const root = join(repoRoot, COMIC_SRC_DIR);
      const comics = existsSync(root) ? readdirSync(root, { withFileTypes: true })
        .filter(entry => entry.isDirectory()).sort((a, b) => a.name.localeCompare(b.name))
        .map(entry => readComic(repoRoot, entry.name)) : [];
      return html(200, 'Image Creator', catalog(comics));
    }
    if (parts.length === 1 && parts[0] === 'references') return html(200, 'Compare references', referenceCompareView(repoRoot, new URL(rawPath, 'http://local').searchParams));
    if (parts.length === 2 && parts[0] === 'comics' && parts[1]) {
      const comic = readComic(repoRoot, parts[1]);
      return html(comic.error ? 422 : 200, comic.title, comicView(comic, new URL(rawPath, 'http://local').searchParams));
    }
    return html(404, 'Not found', 'Page not found.');
  } catch { return html(404, 'Not found', 'Comic or path not found.'); }
}



