import { createHash } from 'node:crypto';
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import sharp from 'sharp';
import { writeFileAtomic } from './fsutil';
import { FULL_BACKGROUND_ARTIFACT, FULL_COMIC_ARTIFACT, MEASUREMENTS_ARTIFACT, LAST_NAV_STAGE, stageComplete } from './navigation';
import { ALL_CHARACTERS_ARTIFACT, fitRegion, FULL_DETAIL_ARTIFACT, replaceRegions } from './detailStrip';
import { loadPanels, type Panel } from './panels';
import { readMeasure } from './measureStore';
import { readStatus, writeStatus } from './status';
import { backgroundFileName, COMIC_HEIGHT, COMIC_WIDTH, panelPixelSize } from './stages/background';
import { characterFileName } from './stages/character';
import { speakers } from './stages/bubbles';
import { COMIC_FILE, FULL_BACKGROUND_LAYOUT_FILE, panelRect, readComicLayout, stitchComic } from './stages/stitch';
import { renderCharacterMeasurements } from './editor/characterMeasurements';
import { splitMeasurable } from './editor/characterMeasure';

/** Records which published files the conversion owns; a file whose bytes it never wrote is user work and is kept. */
export const CONVERSION_MANIFEST = 'conversion.json';
const STAGING = '.convert-staging';
const num = (n: number) => String(n).padStart(2, '0');
const sha = (bytes: Buffer | string) => createHash('sha256').update(bytes).digest('hex');

export interface ConversionReport {
  comic: string;
  published: string[];
  /** Already present and not written by the conversion (e.g. edited by the user): left untouched. */
  kept: string[];
  unchanged: string[];
  gaps: string[];
  navigationStage?: number;
}

interface Manifest { version: 1; written: Record<string, string[]> }

function readManifest(dir: string): Manifest {
  try {
    const m = JSON.parse(readFileSync(join(dir, CONVERSION_MANIFEST), 'utf8')) as Manifest;
    if (m?.version === 1 && m.written && typeof m.written === 'object') return m;
  } catch { /* none or corrupt: nothing is owned, so existing files are kept */ }
  return { version: 1, written: {} };
}

async function size(path: string): Promise<{ width: number; height: number } | undefined> {
  try { const m = await sharp(path).metadata(); return m.width && m.height ? { width: m.width, height: m.height } : undefined; } catch { return undefined; }
}

/** Reports editable data (crop, guides, balloons) that carries over in place, and what is missing. */
function inspectEditableData(root: string, dir: string, panels: Panel[], gaps: string[]): number {
  let guides = 0;
  for (const [i, panel] of panels.entries()) {
    const n = i + 1;
    try {
      const crop = JSON.parse(readFileSync(join(dir, `${num(i)}_background.json`), 'utf8')) as { region?: { width?: number } };
      if (typeof crop.region?.width !== 'number') gaps.push(`Panel ${n}: background crop data is unusable.`);
    } catch { gaps.push(`Panel ${n}: no background crop data (${num(i)}_background.json).`); }
    const { measurable } = splitMeasurable(root, panel.characters);
    if (measurable.length === 0) { /* nobody to measure */ } else if (readMeasure(dir, i, measurable.map(m => m.name))) guides++;
    else gaps.push(`Panel ${n}: no character guide placement recovered (${num(i)}_measure.json missing or for other characters).`);
    if (speakers(panel).length && !panel.bubbles?.length) gaps.push(`Panel ${n}: dialogue has no saved balloon placement; defaults apply in Speech.`);
  }
  return guides;
}

/** Builds every converted artifact in the staging directory; nothing in the workspace is touched. Returns staged file names. */
async function stage(root: string, dir: string, panels: Panel[], staging: string, manifest: Manifest, gaps: string[]): Promise<string[]> {
  const staged: string[] = [];
  const legacyFinal = join(dir, COMIC_FILE);

  const missingBackgrounds: number[] = [];
  for (const [i, panel] of panels.entries()) {
    const s = await size(join(dir, backgroundFileName(i)));
    const want = panelPixelSize(panel);
    if (!s) missingBackgrounds.push(i + 1); else if (s.width !== want.width || s.height !== want.height) gaps.push(`Panel ${i + 1}: background is ${s.width}×${s.height}, expected ${want.width}×${want.height}; it is stretched into the strip.`);
  }
  if (missingBackgrounds.length) gaps.push(`Missing background image for panel(s) ${missingBackgrounds.join(', ')}: full background, measurements and character artwork cannot be built.`);

  if (!missingBackgrounds.length) {
    const layout = readComicLayout(dir, panels);
    const rects = layout.panels.map(panelRect);
    const background = join(dir, FULL_BACKGROUND_ARTIFACT);
    const stagedBackground = join(staging, FULL_BACKGROUND_ARTIFACT);
    const keptBackground = existsSync(background) && (existsSync(join(dir, FULL_DETAIL_ARTIFACT))
      || !manifest.written[FULL_BACKGROUND_ARTIFACT]?.includes(sha(readFileSync(background))));
    if (keptBackground) {
      copyFileSync(background, stagedBackground);
      writeFileSync(join(staging, FULL_BACKGROUND_LAYOUT_FILE), JSON.stringify(layout, null, 2) + '\n');
    } else {
      await stitchComic(dir, { names: backgroundFileName, output: join(STAGING, FULL_BACKGROUND_ARTIFACT), layoutOutput: join(STAGING, FULL_BACKGROUND_LAYOUT_FILE), layout });
    }
    staged.push(FULL_BACKGROUND_ARTIFACT, FULL_BACKGROUND_LAYOUT_FILE);

    // Measurements are rendered from copies of the saved guides so the workspace is untouched until publication.
    copyFileSync(join(dir, 'panels.json'), join(staging, 'panels.json'));
    for (const f of readdirSync(dir)) if (/^\d\d_measure\.json$/.test(f)) copyFileSync(join(dir, f), join(staging, f));
    const guides = inspectEditableData(root, dir, panels, gaps);
    await renderCharacterMeasurements(root, staging);
    staged.push(MEASUREMENTS_ARTIFACT);
    if (guides === 0) gaps.push('No character guides were recoverable, so the measurement image is the clean full background.');

    // Character artwork: each panel's unlettered render placed over the clean background.
    const layers: { input: Buffer; rect: (typeof rects)[number] }[] = [];
    const missingArt: number[] = [];
    for (const [i, panel] of panels.entries()) {
      const path = join(dir, characterFileName(i));
      const want = panelPixelSize(panel), s = await size(path);
      if (!s) { missingArt.push(i + 1); continue; }
      if (s.width !== want.width || s.height !== want.height) { gaps.push(`Panel ${i + 1}: ${characterFileName(i)} is ${s.width}×${s.height}, expected ${want.width}×${want.height}; skipped.`); missingArt.push(i + 1); continue; }
      layers.push({ input: await fitRegion(path, rects[i]), rect: rects[i] });
    }
    const partial = missingArt.filter(n => readdirSync(dir).some(f => f.startsWith(`${num(n - 1)}_character_`) && f.endsWith('_onepass.png')));
    if (partial.length) gaps.push(`Panel(s) ${partial.join(', ')} have per-character renders (…_onepass.png) but no composed artwork; they stay in the workspace and cannot be placed automatically.`);
    if (missingArt.length) gaps.push(`No finished character artwork for panel(s) ${missingArt.join(', ')}; they show the clean background in the shared artwork.`);
    const legacyDetail = join(dir, ALL_CHARACTERS_ARTIFACT);
    const legacy = existsSync(legacyDetail) ? readFileSync(legacyDetail) : undefined;
    const editedLegacy = legacy && !manifest.written[ALL_CHARACTERS_ARTIFACT]?.includes(sha(legacy));
    if (editedLegacy || layers.length || legacy || existsSync(join(dir, FULL_DETAIL_ARTIFACT))) {
      const artwork = editedLegacy || (legacy && !layers.length) ? legacy : await replaceRegions(stagedBackground, layers);
      writeFileSync(join(staging, FULL_DETAIL_ARTIFACT), artwork);
      staged.push(FULL_DETAIL_ARTIFACT);
    }
  }

  if (existsSync(legacyFinal)) {
    const s = await size(legacyFinal);
    if (s?.width === COMIC_WIDTH && s.height === COMIC_HEIGHT) { copyFileSync(legacyFinal, join(staging, FULL_COMIC_ARTIFACT)); staged.push(FULL_COMIC_ARTIFACT); }
    else gaps.push(`${COMIC_FILE} is ${s ? `${s.width}×${s.height}` : 'unreadable'}, not ${COMIC_WIDTH}×${COMIC_HEIGHT}; not converted.`);
  }
  return staged;
}

/**
 * Converts one legacy workspace to the comic-wide artifacts. Safe to interrupt and rerun: output is staged and validated
 * first, files are published atomically one by one, and a file the conversion did not itself write is never replaced.
 */
export async function convertWorkspace(root: string, dir: string): Promise<ConversionReport> {
  const comic = dir.split(/[\\/]/).pop() ?? dir;
  const report: ConversionReport = { comic, published: [], kept: [], unchanged: [], gaps: [] };
  const staging = join(dir, STAGING);
  rmSync(staging, { recursive: true, force: true });
  for (const f of readdirSync(dir)) if (f.endsWith('.tmp')) rmSync(join(dir, f), { force: true });
  let panels: Panel[];
  try { panels = loadPanels(readFileSync(join(dir, 'panels.json'), 'utf8')).panels; } catch (e) { report.gaps.push(`panels.json is unusable (${(e as Error).message}); nothing converted.`); return report; }

  mkdirSync(staging, { recursive: true });
  try {
    const manifest = readManifest(dir);
    const staged = await stage(root, dir, panels, staging, manifest, report.gaps);
    // Validate before publishing anything.
    for (const name of staged.filter(n => n.endsWith('.png'))) {
      const s = await size(join(staging, name));
      const want = name === FULL_COMIC_ARTIFACT ? { width: COMIC_WIDTH, height: COMIC_HEIGHT } : readComicLayout(staging, panels);
      if (s?.width !== want.width || s.height !== want.height) throw new Error(`Staged ${name} is ${s ? `${s.width}×${s.height}` : 'unreadable'}; nothing was published.`);
    }
    for (const name of staged) {
      const bytes = readFileSync(join(staging, name)), digest = sha(bytes), target = join(dir, name);
      const owned = manifest.written[name] ?? [];
      if (existsSync(target)) {
        const current = sha(readFileSync(target));
        if (current === digest) {
          (owned.includes(current) ? report.unchanged : report.kept).push(name);
          continue;
        }
        if (name === FULL_DETAIL_ARTIFACT || !owned.includes(current)) { report.kept.push(name); continue; }
      }
      // Record intent first: a crash after the rename still leaves a file the manifest recognises as ours.
      manifest.written[name] = [...owned, digest];
      writeFileAtomic(join(dir, CONVERSION_MANIFEST), JSON.stringify(manifest, null, 2) + '\n');
      const tmp = `${target}.tmp`;
      writeFileSync(tmp, bytes); renameSync(tmp, target);
      report.published.push(name);
    }
    report.navigationStage = settleNavigation(dir, panels.length);
  } finally {
    rmSync(staging, { recursive: true, force: true });
  }
  return report;
}

/** Opens a converted comic at its furthest stage unless the user already has a comic-wide position. */
function settleNavigation(dir: string, panelCount: number): number | undefined {
  const status = readStatus(dir);
  if (status.navigation) return status.navigation.stage;
  let stage = 1;
  // Converted legacy workspaces can resume with the measurement strip recovered by conversion.
  while (stage < LAST_NAV_STAGE && (stageComplete(dir, stage) ||
    (stage === 4 && existsSync(join(dir, MEASUREMENTS_ARTIFACT))))) stage++;
  // Speech only becomes the working stage once every panel has been through Panel Detail (a finished legacy strip).
  const finished = existsSync(join(dir, FULL_COMIC_ARTIFACT)) && panelCount > 0;
  if (stage === LAST_NAV_STAGE && !finished) stage = LAST_NAV_STAGE - 1;
  writeStatus(dir, { ...status, navigation: { stage, epoch: 0 } });
  return stage;
}

export const formatReport = (r: ConversionReport): string => [
  `== ${r.comic}${r.navigationStage ? ` (opens at stage ${r.navigationStage})` : ''}`,
  `published: ${r.published.join(', ') || '-'}`,
  `unchanged: ${r.unchanged.join(', ') || '-'}`,
  `kept (not ours to overwrite): ${r.kept.join(', ') || '-'}`,
  ...r.gaps.map(g => `gap: ${g}`),
].join('\n');

async function main(args: string[]): Promise<void> {
  const root = process.cwd();
  const dirs = args.length ? args.map(a => resolve(a)) : readdirSync(join(root, 'comic_src')).sort().map(n => join(root, 'comic_src', n));
  for (const dir of dirs) console.log(formatReport(await convertWorkspace(root, dir)));
}

if (process.argv[1] && /convertWorkspace\.ts$/.test(process.argv[1])) main(process.argv.slice(2)).catch(e => { console.error((e as Error).message); process.exit(1); });
