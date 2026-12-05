import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import sharp from 'sharp';
import { placementFileName } from '../navigation';
import { loadPanels, type Panel } from '../panels';
import { COMIC_SRC_DIR } from '../scaffold';
import { characterFileName } from '../stages/character';
import { speechFileName, speechLayerFileName } from '../stages/speech';
import { readStatus } from '../status';
import { assetUrl, confined, confinedFile, fullDetailReady, type EditorResponse } from './app';
import { fullDetailContext, sameArtwork, sharedCrops } from './fullDetailRequest';
import type { EditorJobs } from './jobs';
import { PanelError, revision } from './panelEditor';
import { escape, page } from './views';

type Choice = 'keep' | 'regenerate' | 'generate';
interface PanelChoice { panel: number; choice: Choice; fixed: boolean; thumbnail?: string; needsPlacement?: boolean }
export interface FullDetailSelection { panel: number; choice: Choice }
const labels: Record<Choice, string> = { keep: 'Keep', regenerate: 'Regenerate', generate: 'Generate' };
const field = (panel: number) => `panel.${panel}`;
const html = (status: number, title: string, content: string): EditorResponse =>
  ({ status, type: 'text/html; charset=utf-8', body: page(title, content) });

async function hasLettering(layer?: string, composite?: string, detail?: string): Promise<boolean> {
  if (layer) {
    const { channels, isOpaque } = await sharp(layer).stats();
    return isOpaque || channels.at(-1)!.max > 0;
  }
  if (!composite) return false;
  if (!detail) return true;
  // The editor also saves a byte-for-byte copy on approving a silent panel.
  const saved = readFileSync(composite), original = readFileSync(detail);
  return !saved.equals(original) && !(await sameArtwork(sharp(saved), sharp(original)));
}

async function panelChoices(dir: string, name: string, panels: Panel[], base: string): Promise<PanelChoice[]> {
  const status = readStatus(dir);
  const approved = status.accepted?.['5'];
  const sharedCrop = sharedCrops(dir, panels);
  return Promise.all(panels.map(async (_, i) => {
    const panel = i + 1;
    const detailFile = characterFileName(i), speechFile = speechFileName(i);
    const detail = confinedFile(dir, detailFile), speech = confinedFile(dir, speechFile);
    const layer = confinedFile(dir, speechLayerFileName(i));
    const lettered = await hasLettering(layer, speech, detail);
    const artFile = lettered && speech ? speechFile : detail ? detailFile : speech ? speechFile : undefined;
    const thumbnail = artFile ? assetUrl(name, artFile) : await sharedCrop(i) ? `${base}?thumbnail=${panel}` : undefined;
    if (lettered) return { panel, thumbnail, choice: 'keep', fixed: true };
    const needsPlacement = !confinedFile(dir, placementFileName(i));
    if (!thumbnail) return { panel, choice: 'generate', fixed: true, needsPlacement };
    const keep = approved ? approved.includes(i) : status.completed.includes(5);
    return { panel, thumbnail, choice: keep || needsPlacement ? 'keep' : 'regenerate', fixed: false, needsPlacement };
  }));
}

function card({ panel, choice, fixed, thumbnail, needsPlacement }: PanelChoice): string {
  const control = fixed ? (choice === 'keep' ? '<p>Keep · Lettered</p>' : '<p>Generate · No saved artwork</p>')
    : `<label>Artwork for panel ${panel}<select name="${field(panel)}">${(['keep', 'regenerate'] as const).map(option =>
      `<option value="${option}"${choice === option ? ' selected' : ''}${option === 'regenerate' && needsPlacement ? ' disabled' : ''}>${labels[option]}</option>`).join('')}</select></label>`;
  const notice = needsPlacement ? '<p>Commit positions in Place Characters to generate detail for this panel.</p>' : '';
  return `<fieldset><legend>Panel ${panel}</legend>${thumbnail ? `<img src="${escape(thumbnail)}" alt="Saved artwork for panel ${panel}" data-zoom>` : ''}${control}${notice}</fieldset>`;
}

function confirmSelection(panels: PanelChoice[], form: URLSearchParams): FullDetailSelection[] {
  return panels.map(({ panel, choice, fixed }) => {
    const values = form.getAll(field(panel));
    if (fixed && !values.length) return { panel, choice };
    if (!fixed && values.length === 1 && (values[0] === 'keep' || values[0] === 'regenerate')) return { panel, choice: values[0] };
    throw new PanelError(`The choice for panel ${panel} is unavailable. Reopen panel selection.`, 409);
  });
}

export async function routeFullDetailSelection(
  jobs: EditorJobs, method: string, rawPath: string, body: string,
): Promise<EditorResponse | undefined> {
  const match = /^\/comics\/([^/]+)\/full-detail(\/prepare)?$/.exec(rawPath.split('?')[0]);
  if (!match) return;
  const confirm = !!match[2];
  const title = 'Choose panels for character detail';
  let base = '/';
  try {
    if (confirm ? method !== 'POST' : method !== 'GET' && method !== 'HEAD') throw new PanelError('Use the panel selection form.', 405);
    const name = decodeURIComponent(match[1]);
    if (!name || /[\\/:\0]/.test(name) || name === '.' || name === '..') throw new PanelError('Comic not found.', 404);
    const comicUrl = `/comics/${encodeURIComponent(name)}`;
    base = `${comicUrl}/full-detail`;
    const dir = confined(join(jobs.root, COMIC_SRC_DIR), name);
    const panelsFile = dir && confinedFile(dir, 'panels.json');
    if (!dir || !panelsFile || !confinedFile(dir, 'status.json')) throw new PanelError('Comic not found.', 404);
    if (!fullDetailReady(dir)) throw new PanelError('Generate the full comic background first.', 409);
    const text = readFileSync(panelsFile, 'utf8');
    const form = new URLSearchParams(body);
    const comic = loadPanels(text);
    const { title: comicTitle, panels } = comic;
    const thumbnail = new URL(rawPath, 'http://local').searchParams.get('thumbnail');
    if (!confirm && thumbnail !== null) {
      const i = Number(thumbnail) - 1;
      const crop = Number.isInteger(i) && panels[i] && await sharedCrops(dir, panels)(i);
      if (!crop) throw new PanelError('Panel artwork not found.', 404);
      return { status: 200, type: 'image/png', body: await crop.resize({ width: 480, height: 480, fit: 'inside', withoutEnlargement: true }).png().toBuffer() };
    }
    const context = fullDetailContext(dir, panels);
    const version = revision(JSON.stringify(context));
    if (confirm && version !== form.get('revision')) throw new PanelError('Comic inputs changed. Reopen panel selection.', 409);
    const choices = await panelChoices(dir, name, panels, base);
    if (confirm) {
      const job = await jobs.reviewFullDetail(name, dir, comic, confirmSelection(choices, form), context);
      return { status: 303, type: 'text/plain; charset=utf-8', body: '', location: `/jobs/${encodeURIComponent(job.id)}` };
    }
    return html(200, title, `<header class="topbar"><nav><a href="${comicUrl}?stage=7">← Full Comic</a></nav><h1>${escape(comicTitle.trim() || name)}</h1></header>
      <section><h2>${title}</h2><form method="post" action="${base}/prepare"><input type="hidden" name="revision" value="${version}">
      <div class="detail-choices">${choices.map(card).join('')}</div><button${choices.some(choice => choice.fixed && choice.needsPlacement) ? ' disabled' : ''}>Continue</button></form></section>`);
  } catch (error) {
    return html(error instanceof PanelError ? error.status : 422, title,
      `<p role="alert">${escape((error as Error).message)}</p><a href="${escape(base)}">Reopen panel selection</a>`);
  }
}
