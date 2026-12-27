import { effectiveBackgroundName } from '../adjustedBackground';
import { createHash, randomUUID } from 'node:crypto';
import { readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import sharp from 'sharp';
import { heightCm, loadCharacterSizes, REFERENCE_DIR, type CharacterSize } from '../characterSizes';
import { boxIntersectsPanel, cropScale, isCalibrated, pixelBox, silhouetteBox, stackKey, type Pt, type SilhouetteBox } from '../floorScale';
import { fileDigest } from '../fsutil';
import { currentStage, navigationEpoch, placementFileName, rememberCurrentStage } from '../navigation';
import { loadPanels, type Panel } from '../panels';
import { COMIC_SRC_DIR } from '../scaffold';
import { panelPixelSize } from '../stages/background';
import { castKey } from '../stages/character_references';
import { assetUrl, confined, confinedFile, type EditorResponse } from './app';
import { ANONYMOUS_STANCES, anonymousImageUrl, listAnonymousCharacters, type AnonymousCharacter } from './anonymousLibrary';
import { backgroundJsonName, readBackgroundRecord, type BackgroundRecord } from './backgroundCrop';
import { measurementStage } from './characterMeasure';
import { measureLink } from './floorScale';
import { LOCATION_DIR } from './layerSplitterView';
import { CHARACTER_MEASUREMENT_VIEW, PanelError } from './panelEditor';
import { measuredBackground, placementLayerOptions, poseArtwork, poseLayers, readPoses } from './poseEditor';
import { escape, page } from './views';

type Position = { id: string; anchor: Pt };
type Stance = typeof ANONYMOUS_STANCES[number];
export type AnonymousPlacement = Position & {
  identifier: string; stance: Stance; layerOrder: number; heightPx: number; instructions: string;
};
type PlacementRecord = { source: string; positions: Position[]; anonymous?: AnonymousPlacement[] };
type SelectedAnonymous = { placement: AnonymousPlacement; artwork: AnonymousCharacter[Stance] };
const minHeightPx = 4;
const maxInstructions = 2000;
export const placementRecordName = (index: number) => placementFileName(index).replace(/\.png$/, '.json');

export function readCommittedPlacement(dir: string, index: number): PlacementRecord | undefined {
  const path = confinedFile(dir, placementRecordName(index));
  if (path) try {
    const saved = JSON.parse(readFileSync(path, 'utf8'));
    if (typeof saved?.source === 'string' && Array.isArray(saved.positions)) return saved;
  } catch { /* An unreadable record can be replaced by a new commit. */ }
}

function placementConfig(root: string, panel: Panel, record: BackgroundRecord) {
  const { source, region } = record;
  const file = confinedFile(join(root, LOCATION_DIR), source);
  const size = panelPixelSize(panel);
  const kx = size.width / region.width, ky = size.height / region.height;
  const crop = { x: region.x, y: region.y, kx, ky };
  const overlayCast = new Set(panel.characters.filter(c => c.overlayOnly).map(c => castKey(c.character)));
  const poses = (file ? readPoses(`${file}.poses.json`) : []).flatMap(pose => {
    if (overlayCast.has(castKey(pose.character))) return [];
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
  const layers = poseLayers(root, source).map(layer => ({ ...layer, blur: record.blur?.[layer.slug] }));
  return { size, scale, chars, layers, crop };
}

type PlacementConfig = ReturnType<typeof placementConfig>;

function anonymousControls(library: AnonymousCharacter[], layers: PlacementConfig['layers'], stage: string) {
  const options = library.map(({ identifier }) => `<option value="${escape(identifier)}">${escape(identifier)}</option>`).join('');
  return `<fieldset><legend>Anonymous characters</legend>`
    + (options ? `<label>Add anonymous character<select data-ms-anonymous-add><option value="">Choose a character</option>${options}</select></label>`
      + '<p>Drag the yellow handle to resize an anonymous cutout.</p>' : '<p>No generated anonymous characters available.</p>')
    + stage + `<div data-ms-anonymous-rows></div><template data-ms-anonymous-row><fieldset><legend></legend>
      <div class="numbers"><label>Stance<select data-ms-anonymous-stance><option value="stand">Standing</option><option value="sit">Sitting</option></select></label>
      <label>Scene layer<select data-ms-anonymous-layer>${placementLayerOptions(layers)}</select></label></div>
      <label>Placement instructions<textarea data-ms-anonymous-instructions maxlength="${maxInstructions}"></textarea></label>
      <p role="alert" data-ms-anonymous-error hidden></p><button type="button" data-ms-anonymous-remove>Remove placement</button>
      </fieldset></template></fieldset>`;
}

export function panelPlacementView(root: string, comic: string, dir: string, number: number, panel: Panel): string {
  const heading = `<h2>Place Characters · Panel ${number}</h2>`;
  const index = number - 1;
  const record = readBackgroundRecord(dir, index);
  const filename = effectiveBackgroundName(dir, index);
  const image = confinedFile(dir, filename);
  if (!record || !image) return heading + '<p role="alert">Finish the panel background crop first.</p>';
  const background = `${assetUrl(comic, filename)}?v=${Math.floor(statSync(image).mtimeMs)}`;
  try {
    const config = placementConfig(root, panel, record);
    const { scale, chars } = config;
    const committed = readCommittedPlacement(dir, index);
    const saved = committed?.source === record.source ? committed : { positions: [], anonymous: [] };
    const anonymous = Array.isArray(saved.anonymous) ? saved.anonymous : [];
    let library: AnonymousCharacter[] = [];
    let libraryError = '';
    try { library = listAnonymousCharacters(root); }
    catch (error) { libraryError = `<p role="alert">${escape((error as Error).message)}</p>`; }
    const hasAnonymous = !!(library.length || anonymous.length);
    const form = `<form method="post" action="/comics/${encodeURIComponent(comic)}/placements" data-ms-placement-form>`
      + `<input type="hidden" name="panel" value="${number}"><input type="hidden" name="positions" value="[]" data-ms-positions>`;
    const interactive = hasAnonymous || chars.length > 0;
    const commit = `<button data-ms-commit${interactive ? ' disabled' : ''}>Commit positions</button></form>`;
    const noPoses = chars.length ? '' : '<p role="status">No poses created</p>';
    if (!interactive) return heading + noPoses + libraryError + form + measurementStage(background, 'Panel background', true) + commit;

    const anchors = new Map(saved.positions.map(({ id, anchor }) => [id, anchor]));
    const link = `<a href="${escape(measureLink(record.source))}">Background Measurement</a>`;
    const notice = !chars.length ? noPoses : !scale ? `<p role="alert">Save a floor scale in ${link} to place these poses.</p>`
      : !isCalibrated(scale) ? `<p role="status">Estimated scale. Add a vertical reference in ${link} for accurate sizes.</p>` : '';
    const options = chars.map((pose, i) => {
      const disabled = !scale || !pose.heightCm;
      const unavailable = scale && !pose.heightCm ? ' (character size unavailable)' : '';
      const anchor = anchors.get(pose.id);
      if (anchor) pose.anchor = anchor;
      return `<label style="display:flex;align-items:center;gap:.5rem"><input type="checkbox" style="width:auto" data-ms-select="${i}"${anchor && !disabled ? ' checked' : ''}${disabled ? ' disabled' : ''}>${escape(pose.name)}${unavailable}</label>`;
    }).join('');
    const preview = { ...config, ...(hasAnonymous && {
      anonymous, minHeightPx, anonymousLibrary: Object.fromEntries(library.map(({ identifier, stand, sit }) => [
        identifier, {
          stand: { url: anonymousImageUrl(stand), version: stand.version },
          sit: { url: anonymousImageUrl(sit), version: sit.version },
        },
      ])),
    }) };
    const stage = measurementStage(background, 'Panel background');
    return heading + notice + libraryError + '<p>' + (scale ? 'Select saved poses to add them. ' : '')
      + 'Drag a cutout or its blue handle to move it. The panel edges crop any overhang.</p>'
      + `<script src="/assets/measure.js" defer></script><div data-measure data-config="${escape(JSON.stringify(preview))}">`
      + form + (chars.length ? `<fieldset><legend>Saved poses</legend>${options}</fieldset>` : '')
      + (hasAnonymous ? '<input type="hidden" name="anonymous" value="[]" data-ms-anonymous>' + anonymousControls(library, config.layers, stage) : stage)
      + commit + '</div>';
  } catch (error) {
    return heading + `<p role="alert">${escape((error as Error).message)}</p>` + measurementStage(background, 'Panel background', true);
  }
}

function parsePositions(value: string | null, { chars, scale }: PlacementConfig): Map<string, Position> {
  const invalid = new PanelError('Choose available poses and supply valid placement coordinates.', 400);
  let positions: Position[];
  try { positions = JSON.parse(value ?? 'null'); } catch { throw invalid; }
  if (!Array.isArray(positions)) throw invalid;
  const available = new Set(chars.filter(pose => pose.heightCm).map(pose => pose.id));
  const selected = new Map<string, Position>();
  for (const position of positions) {
    const { id, anchor } = position ?? {};
    if (!scale || !available.has(id) || selected.has(id) || !anchor ||
      !Number.isFinite(anchor.x) || !Number.isFinite(anchor.y)) throw invalid;
    selected.set(id, { id, anchor: { x: anchor.x, y: anchor.y } });
  }
  return selected;
}

function parseAnonymous(root: string, value: string | null, { layers }: PlacementConfig): SelectedAnonymous[] {
  if (value === null) return [];
  const invalid = new PanelError('Choose available anonymous characters, stances and layers, and supply valid placement coordinates and heights.', 400);
  let entries: (AnonymousPlacement & { version?: string })[];
  try { entries = JSON.parse(value); } catch { throw invalid; }
  if (!Array.isArray(entries)) throw invalid;
  if (!entries.length) return [];
  const library = new Map(listAnonymousCharacters(root).map(pair => [pair.identifier, pair]));
  const orders = new Set([0, ...layers.map(layer => layer.order)]);
  const seen = new Set<string>();
  return entries.map(entry => {
    if (!entry) throw invalid;
    const { id, identifier, stance, layerOrder, anchor, heightPx, instructions, version } = entry;
    if (typeof id !== 'string' || !/^[\w-]{1,80}$/.test(id) || seen.has(id) ||
      !ANONYMOUS_STANCES.includes(stance) || !orders.has(layerOrder) ||
      !anchor || !Number.isFinite(anchor.x) || !Number.isFinite(anchor.y) ||
      !Number.isFinite(heightPx) || heightPx < minHeightPx ||
      typeof instructions !== 'string' || instructions.length > maxInstructions) throw invalid;
    const artwork = library.get(identifier)?.[stance];
    if (!artwork) throw new PanelError('Choose an available anonymous character. The selected artwork could not be found.', 400);
    if (version !== undefined && version !== artwork.version) throw new Error(`Artwork for "${identifier}" changed. Reopen the panel and commit again.`);
    seen.add(id);
    return { artwork, placement: { id, identifier, stance, layerOrder, anchor: { x: anchor.x, y: anchor.y }, heightPx, instructions } };
  });
}

function anonymousFile(root: string, { placement, artwork }: SelectedAnonymous): string {
  const path = confinedFile(join(root, REFERENCE_DIR), artwork.ref);
  if (!path) throw new Error(`Artwork for "${placement.identifier}" is no longer available.`);
  return path;
}

async function renderPlacement(root: string, background: Buffer, config: PlacementConfig, positions: Map<string, Position>, anonymous: SelectedAnonymous[]): Promise<Buffer> {
  const { size, scale, crop, chars, layers } = config;
  const base = sharp(background);
  const metadata = await base.metadata();
  if (metadata.format !== 'png' || metadata.width !== size.width || metadata.height !== size.height) {
    throw new Error('The saved background does not match the panel size. Apply its crop again.');
  }
  if (!positions.size && !anonymous.length) {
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
  const cutout = (data: Buffer, box: SilhouetteBox, anchor: Pt) => {
    // Preserve existing in-panel anchors, including anchors on the boundary.
    if ((anchor.x < 0 || anchor.x > size.width || anchor.y < 0 || anchor.y > size.height) && !boxIntersectsPanel(box, size)) {
      throw new PanelError('Keep part of each cutout inside the panel.', 400);
    }
    return image(data, box);
  };
  const selected = chars.filter(pose => positions.has(pose.id));
  const backmost = Math.min(...selected.map(pose => stackKey(pose.layerOrder)), ...anonymous.map(({ placement }) => stackKey(placement.layerOrder)));
  const stack = await Promise.all([
    ...selected.map(async pose => {
      const { data, info } = await load(pose.ref);
      const aspect = info.width / info.height * (crop.kx / crop.ky);
      const { anchor } = positions.get(pose.id)!;
      const box = silhouetteBox(scale!, anchor, pose.heightCm!, aspect);
      return { depth: stackKey(pose.layerOrder), svg: cutout(data, box, anchor) };
    }),
    ...anonymous.map(async item => {
      const { placement, artwork } = item;
      const bytes = readFileSync(anonymousFile(root, item));
      if (createHash('sha256').update(bytes).digest('hex') !== artwork.version) {
        throw new Error(`Artwork for "${placement.identifier}" changed while saving. Reopen the panel and commit again.`);
      }
      const { data, info } = await sharp(bytes).png().toBuffer({ resolveWithObject: true }).catch(() => {
        throw new Error(`Artwork for "${placement.identifier}" could not be read.`);
      });
      const box = pixelBox(placement.anchor, placement.heightPx, info.width / info.height);
      if (!Number.isFinite(box.width)) throw new PanelError('Choose a valid size for the anonymous cutout.', 400);
      return { depth: stackKey(placement.layerOrder), svg: cutout(data, box, placement.anchor) };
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
  const png = join(dir, placementFileName(index)), json = join(dir, placementRecordName(index));
  const nonce = randomUUID(), nextImage = `${png}.${nonce}.tmp`, nextRecord = `${json}.${nonce}.tmp`;
  const previous = confinedFile(dir, placementRecordName(index));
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
    const background = confinedFile(dir, effectiveBackgroundName(dir, index));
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
      const anonymous = parseAnonymous(root, form.get('anonymous'), config);
      const output = await renderPlacement(root, readFileSync(background), config, positions, anonymous);
      if (currentStage(dir) !== 4 || navigationEpoch(dir) !== epoch || inputs.some(([file, digest]) => fileDigest(file) !== digest) ||
        anonymous.some(item => fileDigest(anonymousFile(root, item)) !== item.artwork.version)) {
        throw new Error('The panel changed while saving. Reopen it and commit again.');
      }
      rememberCurrentStage(dir);
      const saved: PlacementRecord = { source: record.source, positions: [...positions.values()] };
      if (anonymous.length) saved.anonymous = anonymous.map(({ placement }) => placement);
      publish(dir, index, output, JSON.stringify(saved, null, 2) + '\n');
    } finally { committing.delete(key); }
    return { status: 303, type: 'text/plain', body: '', location: `/comics/${encodeURIComponent(comic)}?panel=${number}&stage=${CHARACTER_MEASUREMENT_VIEW}` };
  } catch (error) {
    return {
      status: error instanceof PanelError ? error.status : 409, type: 'text/html; charset=utf-8',
      body: page('Cannot commit positions', `<p role="alert">${escape((error as Error).message)}</p>`),
    };
  }
}
