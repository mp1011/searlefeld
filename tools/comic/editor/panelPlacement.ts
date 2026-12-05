import { randomUUID } from 'node:crypto';
import { readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import sharp from 'sharp';
import { heightCm, loadCharacterSizes, REFERENCE_DIR, type CharacterSize } from '../characterSizes';
import { cropScale, isCalibrated, silhouetteBox, stackKey, type Pt } from '../floorScale';
import { fileDigest } from '../fsutil';
import { currentStage, navigationEpoch, placementFileName, rememberCurrentStage } from '../navigation';
import { loadPanels, type Panel } from '../panels';
import { COMIC_SRC_DIR } from '../scaffold';
import { backgroundFileName, panelPixelSize } from '../stages/background';
import { assetUrl, confined, confinedFile, type EditorResponse } from './app';
import { backgroundJsonName, readBackgroundRecord, type BackgroundRecord } from './backgroundCrop';
import { measurementStage } from './characterMeasure';
import { measureLink } from './floorScale';
import { LOCATION_DIR } from './layerSplitterView';
import { CHARACTER_MEASUREMENT_VIEW, PanelError } from './panelEditor';
import { measuredBackground, poseArtwork, poseLayers, readPoses } from './poseEditor';
import { escape, page } from './views';

type Position = { id: string; anchor: Pt };
const recordName = (index: number) => placementFileName(index).replace(/\.png$/, '.json');

function readCommit(dir: string, index: number, source: string): Position[] {
  const path = confinedFile(dir, recordName(index));
  if (!path) return [];
  try {
    const saved = JSON.parse(readFileSync(path, 'utf8'));
    return saved.source === source && Array.isArray(saved.positions) ? saved.positions : [];
  } catch { return []; }
}

function placementConfig(root: string, panel: Panel, record: BackgroundRecord) {
  const { source, region } = record;
  const file = confinedFile(join(root, LOCATION_DIR), source);
  const size = panelPixelSize(panel);
  const kx = size.width / region.width, ky = size.height / region.height;
  const crop = { x: region.x, y: region.y, kx, ky };
  const poses = (file ? readPoses(`${file}.poses.json`) : []).flatMap(pose => {
    const artwork = poseArtwork(root, source, pose.id, pose.character);
    return artwork ? [{ ...pose, artwork: artwork.url, ref: artwork.ref }] : [];
  });
  const measured = poses.length ? measuredBackground(root, source) : undefined;
  let heights: CharacterSize[] = [];
  if (poses.length) {
    try { heights = loadCharacterSizes(root); } catch { /* Keep poses visible if sizes are unavailable. */ }
  }
  const scale = measured && cropScale(measured.scale, region, size);
  const panelCoordinate = (value: number, offset: number, factor: number, limit: number) =>
    Math.min(limit, Math.max(0, (value - offset) * factor));
  const chars = poses.map(pose => {
    const character = heights.find(height => height.slug === pose.character);
    return {
      id: pose.id, name: pose.name, artwork: pose.artwork, ref: pose.ref, layerOrder: pose.layerOrder,
      heightCm: character && heightCm(character, pose.stance),
      anchor: {
        x: panelCoordinate(pose.anchor.x, region.x, kx, size.width),
        y: panelCoordinate(pose.anchor.y, region.y, ky, size.height),
      },
    };
  });
  const layers = poses.length ? poseLayers(root, source).map(layer => ({ ...layer, blur: record.blur?.[layer.slug] })) : [];
  return { size, scale, chars, layers, crop };
}

type PlacementConfig = ReturnType<typeof placementConfig>;

export function panelPlacementView(root: string, comic: string, dir: string, number: number, panel: Panel): string {
  const heading = `<h2>Place Characters · Panel ${number}</h2>`;
  const index = number - 1;
  const record = readBackgroundRecord(dir, index);
  const filename = backgroundFileName(index);
  const image = confinedFile(dir, filename);
  if (!record || !image) return heading + '<p role="alert">Finish the panel background crop first.</p>';
  const background = `${assetUrl(comic, filename)}?v=${Math.floor(statSync(image).mtimeMs)}`;
  try {
    const config = placementConfig(root, panel, record);
    const { scale, chars } = config;
    const form = `<form method="post" action="/comics/${encodeURIComponent(comic)}/placements" data-ms-placement-form>`
      + `<input type="hidden" name="panel" value="${number}"><input type="hidden" name="positions" value="[]" data-ms-positions>`;
    const commit = `<button data-ms-commit${chars.length ? ' disabled' : ''}>Commit positions</button></form>`;
    if (!chars.length) return heading + '<p role="status">No poses created</p>' + form + measurementStage(background, 'Panel background', true) + commit;

    const saved = new Map(readCommit(dir, index, record.source).map(({ id, anchor }) => [id, anchor]));
    const link = `<a href="${escape(measureLink(record.source))}">Background Measurement</a>`;
    const notice = !scale ? `<p role="alert">Save a floor scale in ${link} to place these poses.</p>`
      : !isCalibrated(scale) ? `<p role="status">Estimated scale. Add a vertical reference in ${link} for accurate sizes.</p>` : '';
    const options = chars.map((pose, i) => {
      const disabled = !scale || !pose.heightCm;
      const unavailable = scale && !pose.heightCm ? ' (character size unavailable)' : '';
      const anchor = saved.get(pose.id);
      if (anchor) pose.anchor = anchor;
      return `<label style="display:flex;align-items:center;gap:.5rem"><input type="checkbox" style="width:auto" data-ms-select="${i}"${anchor && !disabled ? ' checked' : ''}${disabled ? ' disabled' : ''}>${escape(pose.name)}${unavailable}</label>`;
    }).join('');
    return heading + notice + (scale ? '<p>Select saved poses, then drag them into position.</p>' : '')
      + `<script src="/assets/measure.js" defer></script><div data-measure data-config="${escape(JSON.stringify(config))}">`
      + form + `<fieldset><legend>Saved poses</legend>${options}</fieldset>` + measurementStage(background, 'Panel background') + commit + '</div>';
  } catch (error) {
    return heading + `<p role="alert">${escape((error as Error).message)}</p>` + measurementStage(background, 'Panel background', true);
  }
}

function parsePositions(value: string | null, { chars, size, scale }: PlacementConfig): Map<string, Position> {
  const invalid = new PanelError('Choose available poses and place their anchors inside the panel.', 400);
  let positions: Position[];
  try { positions = JSON.parse(value ?? 'null'); } catch { throw invalid; }
  if (!Array.isArray(positions)) throw invalid;
  const available = new Set(chars.filter(pose => pose.heightCm).map(pose => pose.id));
  const selected = new Map<string, Position>();
  for (const position of positions) {
    const { id, anchor } = position ?? {};
    if (!scale || !available.has(id) || selected.has(id) || !anchor ||
      !Number.isFinite(anchor.x) || anchor.x < 0 || anchor.x > size.width ||
      !Number.isFinite(anchor.y) || anchor.y < 0 || anchor.y > size.height) throw invalid;
    selected.set(id, { id, anchor: { x: anchor.x, y: anchor.y } });
  }
  return selected;
}

async function renderPlacement(root: string, background: Buffer, config: PlacementConfig, positions: Map<string, Position>): Promise<Buffer> {
  const { size, scale, crop, chars, layers } = config;
  const base = sharp(background);
  const metadata = await base.metadata();
  if (metadata.format !== 'png' || metadata.width !== size.width || metadata.height !== size.height) {
    throw new Error('The saved background does not match the panel size. Apply its crop again.');
  }
  if (!positions.size) {
    await base.stats(); // Decode before publishing even when there are no overlays.
    return background;
  }
  const load = async (ref: string) => {
    const file = confinedFile(join(root, REFERENCE_DIR), ref);
    if (!file) throw new Error('A placement image is no longer available.');
    return sharp(file).png().toBuffer({ resolveWithObject: true });
  };
  const image = (data: Buffer, box: { x: number; y: number; width: number; height: number }, filter = '') =>
    `<image x="${box.x}" y="${box.y}" width="${box.width}" height="${box.height}"${filter} preserveAspectRatio="none" xlink:href="data:image/png;base64,${data.toString('base64')}"/>`;
  const selected = chars.filter(pose => positions.has(pose.id));
  const backmost = Math.min(...selected.map(pose => stackKey(pose.layerOrder)));
  const stack = await Promise.all([
    ...selected.map(async pose => {
      const { data, info } = await load(pose.ref);
      const aspect = info.width / info.height * (crop.kx / crop.ky);
      const box = silhouetteBox(scale!, positions.get(pose.id)!.anchor, pose.heightCm!, aspect);
      return { depth: stackKey(pose.layerOrder), svg: image(data, box) };
    }),
    ...layers.filter(layer => layer.order > backmost).map(async (layer, i) => {
      const { data, info } = await load(layer.ref);
      const box = { x: -crop.x * crop.kx, y: -crop.y * crop.ky, width: info.width * crop.kx, height: info.height * crop.ky };
      const blur = layer.blur ?? 0;
      const filter = blur > 0 ? `<filter id="layer-${i}" color-interpolation-filters="sRGB"><feGaussianBlur stdDeviation="${blur * crop.kx} ${blur * crop.ky}"/></filter>` : '';
      return { depth: layer.order, svg: filter + image(data, box, filter ? ` filter="url(#layer-${i})"` : '') };
    }),
  ]);
  stack.sort((a, b) => a.depth - b.depth);
  const overlay = Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="${size.width}" height="${size.height}">${stack.map(item => item.svg).join('')}</svg>`);
  return base.composite([{ input: overlay }]).png().toBuffer();
}

function publish(dir: string, index: number, image: Buffer, record: string): void {
  const png = join(dir, placementFileName(index)), json = join(dir, recordName(index));
  const nonce = randomUUID(), nextImage = `${png}.${nonce}.tmp`, nextRecord = `${json}.${nonce}.tmp`;
  const previous = confinedFile(dir, recordName(index));
  const backup = `${json}.${nonce}.previous`;
  try {
    writeFileSync(nextImage, image);
    writeFileSync(nextRecord, record);
    if (previous) writeFileSync(backup, readFileSync(previous));
    renameSync(nextRecord, json);
    try { renameSync(nextImage, png); }
    catch (error) {
      if (previous) renameSync(backup, json);
      else rmSync(json);
      throw error;
    }
  } finally {
    for (const file of [nextImage, nextRecord, backup]) rmSync(file, { force: true });
  }
}

const committing = new Set<string>();

export async function routePanelPlacement(root: string, method: string, path: string, body: string): Promise<EditorResponse | undefined> {
  const match = /^\/comics\/([^/]+)\/placements$/.exec(path.split('?')[0]);
  if (method !== 'POST' || !match) return;
  try {
    const comic = decodeURIComponent(match[1]), form = new URLSearchParams(body);
    const dir = confined(join(root, COMIC_SRC_DIR), comic);
    const panelsFile = dir && confinedFile(dir, 'panels.json');
    if (!dir || !panelsFile || !confinedFile(dir, 'status.json')) throw new PanelError('Comic not found.', 404);
    const number = Number(form.get('panel')), index = number - 1;
    const panel = loadPanels(readFileSync(panelsFile, 'utf8')).panels[index];
    if (!Number.isInteger(number) || !panel) throw new PanelError('Choose a valid panel.', 400);
    if (currentStage(dir) !== 4) throw new Error('Open Place Characters before committing positions.');
    const background = confinedFile(dir, backgroundFileName(index));
    const crop = confinedFile(dir, backgroundJsonName(index));
    const record = crop && readBackgroundRecord(dir, index);
    if (!background || !crop || !record) throw new Error('Finish the panel background crop first.');
    const key = join(dir, placementFileName(index));
    if (committing.has(key)) throw new Error('A placement for this panel is already saving.');
    committing.add(key);
    try {
      const epoch = navigationEpoch(dir);
      const inputs = [panelsFile, crop, background].map(file => [file, fileDigest(file)] as const);
      const config = placementConfig(root, panel, record);
      const positions = parsePositions(form.get('positions'), config);
      const output = await renderPlacement(root, readFileSync(background), config, positions);
      if (currentStage(dir) !== 4 || navigationEpoch(dir) !== epoch || inputs.some(([file, digest]) => fileDigest(file) !== digest)) {
        throw new Error('The panel changed while saving. Reopen it and commit again.');
      }
      rememberCurrentStage(dir);
      publish(dir, index, output, JSON.stringify({ source: record.source, positions: [...positions.values()] }, null, 2) + '\n');
    } finally { committing.delete(key); }
    return { status: 303, type: 'text/plain', body: '', location: `/comics/${encodeURIComponent(comic)}?panel=${number}&stage=${CHARACTER_MEASUREMENT_VIEW}` };
  } catch (error) {
    return {
      status: error instanceof PanelError ? error.status : 409, type: 'text/html; charset=utf-8',
      body: page('Cannot commit positions', `<p role="alert">${escape((error as Error).message)}</p>`),
    };
  }
}
