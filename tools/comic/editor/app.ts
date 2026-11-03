import { existsSync, readdirSync, readFileSync, realpathSync, statSync } from 'node:fs';
import { extname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { loadPanels, type Panels } from '../panels';
import { readStatus, type Status } from '../status';
import { COMIC_SRC_DIR } from '../scaffold';
import { backgroundFileName } from '../stages/background';
import { characterFileName } from '../stages/character';
import { speechFileName } from '../stages/speech';
import { COMIC_FILE, colorFileName } from '../stages/stitch';
import { sketchFileName } from '../stages/sketch';
import { page, catalog, comicView } from './views';
import type { JobOverride } from './panelView';
import { revision } from './panelEditor';
import { referenceCompareView } from './referenceCompare';
import { comparisonOptions, COMPARISON_SCRIPT, type Comparison } from './comparison';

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
  stageImages?: Record<number, (string | undefined)[]>;
  comparisons?: Comparison[][];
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
const assetUrl = (name: string, file: string) => `/assets/comics/${encodeURIComponent(name)}/${encodeURIComponent(file)}`;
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
    comic.stageImages = Object.fromEntries([4, 5, 6].map(stage => [stage, comic.panels!.panels.map((_, index) => {
      const file = stage === 4 ? backgroundFileName(index) : stage === 5 ? characterFileName(index) : speechFileName(index);
      const path = confined(dir, file); return path ? `${assetUrl(name, file)}?v=${statSync(path).mtimeMs}` : undefined;
    })]));
    comic.comparisons = comic.panels.panels.map((panel, i) => comparisonOptions(root, panel, comic.stageImages?.[4]?.[i]));
    const candidates: string[] = [COMIC_FILE];
    comic.panelImages = comic.panels.panels.map((_, index) => {
      const files = [colorFileName(index), speechFileName(index), characterFileName(index), backgroundFileName(index), sketchFileName(index)];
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
    if (comic.error || !comic.panels || !comic.panels.panels[job.panel - 1]) return undefined;
    return page(comic.title, comicView(comic, query, job));
  } catch { return undefined; }
}
export interface EditorResponse { status: number; type: string; body: string | Buffer; location?: string; refresh?: string }
export function routeEditor(repoRoot: string, rawPath: string): EditorResponse {
  const html = (status: number, title: string, body: string): EditorResponse => ({ status, type: 'text/html; charset=utf-8', body: page(title, body) });
  try {
    const parts = rawPath.split('?')[0].split('/').slice(1).map(decodeURIComponent);
    if (parts.some(part => /[\\/:\0]/.test(part) || part === '.' || part === '..')) return html(404, 'Not found', 'Path not found.');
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



