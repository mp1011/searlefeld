import { randomUUID } from 'node:crypto';
import { readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import sharp from 'sharp';
import { POSES, REFERENCE_DIR, loadCharacterSizes, measurementSilhouette } from '../characterSizes';
import type { Codex } from '../codex';
import { validateScale, type FloorScale } from '../floorScale';
import { writeFileAtomic } from '../fsutil';
import { confinedFile, type EditorResponse } from './app';
import { hasMeasureSilhouettes, measurementCharacter, measurementFields, measurementStage } from './characterMeasure';
import { readScale } from './floorScale';
import { LOCATION_DIR, assetUrl, listLocationImages } from './layerSplitterView';
import { listLayers } from './layerStore';
import { PanelError } from './panelEditor';
import { generatePoseCutout, poseCutoutRef, type PosePlacement } from './poseGeneration';
import { referenceUrl } from './referenceCompare';
import { escape, page } from './views';

const BASE = '/pose-editor';
const ID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const generating = new Set<string>();

interface SavedPose extends PosePlacement {
  id: string;
  name: string;
}

interface Background { source: string; file: string; scale: FloorScale }
const collection = (source: string) => `${BASE}?source=${encodeURIComponent(source)}`;
const editLink = (source: string, id: string) => `${collection(source)}&pose=${id}`;

export function measuredBackground(root: string, source: string): Background | undefined {
  const file = confinedFile(join(root, LOCATION_DIR), source);
  const scale = file && readScale(root, source);
  try {
    if (file && scale && !validateScale(scale)) return { source, file, scale };
  } catch { /* malformed scale sidecar */ }
}

export function readPoses(file: string): SavedPose[] {
  try {
    const poses: SavedPose[] = JSON.parse(readFileSync(file, 'utf8'));
    if (!Array.isArray(poses)) throw new Error('Invalid pose collection.');
    return poses;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return [];
    throw error;
  }
}

function backgroundCards(root: string, sources: string[]): string {
  const cards = sources.flatMap(source => {
    const background = measuredBackground(root, source);
    if (!background) return [];
    return `<article><h2><a href="${collection(source)}">${escape(source)}</a></h2><img src="${assetUrl(source, statSync(background.file).mtimeMs)}" alt="" loading="lazy"></article>`;
  });
  return `<nav><a href="/">← Image Creator</a></nav><h1>Pose Editor</h1>${cards.length ? `<div class="catalog">${cards.join('')}</div>` : '<p>No measured backgrounds found.</p>'}`;
}

async function poseCards(root: string, { source, file, scale }: Background, poses: SavedPose[]): Promise<string> {
  const heading = `<nav><a href="${BASE}">← Measured backgrounds</a></nav><h1>Poses for ${escape(source)}</h1>`
    + `<a role="button" href="${escape(editLink(source, 'new'))}">Add Pose</a>`;
  if (!poses.length) return heading + '<p>No saved poses.</p>';
  const { autoOrient: size } = await sharp(file).metadata();
  const background = assetUrl(source, statSync(file).mtimeMs);
  const characters = new Map(poseCharacters(root).map(character => [character.slug, character]));
  const layers = poseLayers(root, source);
  const cards = poses.map(pose => {
    const config = {
      size, scale, layers, readOnly: true, layerOrder: pose.layerOrder,
      chars: [{ ...characters.get(pose.character), pose: pose.stance, anchor: pose.anchor }],
      cutout: poseArtwork(root, source, pose.id, pose.character),
    };
    const link = escape(editLink(source, pose.id)), name = escape(pose.name);
    return `<article><h2><a href="${link}">${name}</a></h2>`
      + `<div data-measure data-config="${escape(JSON.stringify(config))}" role="img" aria-label="${name} preview">${measurementStage(background, '', true)}</div></article>`;
  });
  return heading + `<script src="/assets/measure.js" defer></script><div class="catalog">${cards.join('')}</div>`;
}

function poseCharacters(root: string) {
  try {
    return loadCharacterSizes(root).flatMap(size => {
      const silhouette = measurementSilhouette(size);
      return hasMeasureSilhouettes(root, silhouette)
        ? [{ slug: size.slug, ...measurementCharacter(root, size, size.name, silhouette) }]
        : [];
    });
  } catch { return []; }
}

export function poseLayers(root: string, source: string) {
  return listLayers(root, source).flatMap(layer => {
    const file = confinedFile(join(root, REFERENCE_DIR), layer.image);
    return file ? [{ slug: layer.slug, name: layer.name, order: layer.order, ref: layer.image, url: referenceUrl(layer.image, statSync(file).mtimeMs) }] : [];
  });
}

export function placementLayerOptions(layers: ReturnType<typeof poseLayers>, selected = 0): string {
  const names = new Map<number, string>();
  for (const { order, name } of layers) {
    const existing = names.get(order);
    names.set(order, existing ? `${existing}, ${name}` : name);
  }
  const unavailable = selected && !names.has(selected) ? option(selected, `Layer ${selected} (unavailable)`, selected) : '';
  return option(0, 'In front of everything', selected)
    + [...names].map(([order, name]) => option(order, `In front of ${name}`, selected)).join('') + unavailable;
}

export function poseArtwork(root: string, source: string, id: string, character: string) {
  const ref = poseCutoutRef(source, id, character);
  const file = confinedFile(join(root, REFERENCE_DIR), ref);
  return file ? { character, ref, url: referenceUrl(ref, statSync(file).mtimeMs) } : undefined;
}

const option = (value: string | number, label: string, current: string | number) =>
  `<option value="${escape(String(value))}"${value === current ? ' selected' : ''}>${escape(label)}</option>`;

function editPose(
  root: string, background: Background, size: { width: number; height: number }, pose?: SavedPose,
  creating = !pose, generation?: { useExisting: boolean; error?: string },
): string {
  const { source, file, scale } = background;
  const back = escape(collection(source));
  const heading = `<nav><a href="${back}">← Saved poses</a></nav><h1>${creating ? 'Add Pose' : 'Edit Pose'}</h1><p>${escape(source)}</p>`;
  const characters = poseCharacters(root);
  if (!characters.length) return heading + '<p role="status">Add standing and sitting silhouettes in <a href="/character-sizes">Character Sizes</a> to place a character.</p>';
  const layers = poseLayers(root, source);
  const selected = pose?.character ?? characters[0].slug;
  const stance = pose?.stance ?? 'standing';
  const anchor = pose?.anchor ?? {
    x: Math.min(size.width, Math.max(0, scale.quad.reduce((sum, p) => sum + p.x / 4, 0))),
    y: Math.min(size.height, Math.max(0, scale.quad.reduce((sum, p) => sum + p.y / 4, 0))),
  };
  const layerOrder = pose?.layerOrder ?? 0;
  const unavailableCharacter = characters.some(c => c.slug === selected) ? '' : option(selected, `${selected} (unavailable)`, selected);
  const layerOptions = placementLayerOptions(layers, layerOrder);
  const id = pose?.id ?? randomUUID();
  const cutout = poseArtwork(root, source, id, selected);
  const config = {
    size, scale, layers, chars: [{ pose: stance, anchor }],
    characters: Object.fromEntries(characters.map(c => [c.slug, c])),
    cutout,
  };
  const action = escape(editLink(source, id) + (creating ? '&create=1' : ''));
  const error = generation?.error ? `<p role="alert">${escape(generation.error)}</p>` : '';
  const loaded = cutout ? 'character' : 'silhouette';
  return heading + error + `<script src="/assets/measure.js" defer></script><div data-measure data-config="${escape(JSON.stringify(config))}">`
    + `<p>Drag the ${loaded} to adjust its placement.</p>${measurementStage(assetUrl(source, statSync(file).mtimeMs), 'Location background')}`
    + `<form method="post" action="${action}" data-ms-pose-form><label>Pose name<input name="name" required value="${escape(pose?.name ?? '')}"></label>`
    + `<label>Character<select name="character" data-ms-character>${characters.map(c => option(c.slug, c.name, selected)).join('')}${unavailableCharacter}</select></label>`
    + `<label>Reference stance<select name="stance" data-ms-pose="0">${POSES.map(p => option(p, p, stance)).join('')}</select></label>`
    + `<label>Layer<select name="layerOrder" data-ms-layer>${layerOptions}</select></label>${measurementFields(0, anchor)}`
    + `<label>Pose description<textarea name="description">\n${escape(pose?.description ?? '')}</textarea></label>`
    + `<label><input type="checkbox" name="useExisting" value="1"${generation?.useExisting ? ' checked' : ''}> Use Existing Pose Image as Context</label>`
    + `<button>Save Pose</button> <button data-ms-generate formaction="${action}&amp;generate=1">Generate</button> <a href="${back}">Cancel</a> <span role="status" data-ms-generation-status></span></form></div>`;
}

function parsePose(root: string, id: string, source: string, size: { width: number; height: number }, form: URLSearchParams): SavedPose {
  const name = (form.get('name') ?? '').trim();
  const character = form.get('character') ?? '';
  const stance = POSES.find(p => p === form.get('stance'));
  if (!name) throw new PanelError('Enter a pose name.', 400);
  if (!stance || !poseCharacters(root).some(c => c.slug === character)) throw new PanelError('Choose a character and reference stance.', 400);
  const layerOrder = Number(form.get('layerOrder') ?? NaN);
  if (layerOrder !== 0 && !poseLayers(root, source).some(layer => layer.order === layerOrder)) throw new PanelError('Choose an available layer.', 400);
  const position = (key: string, max: number) => {
    const text = form.get(key)?.trim();
    const number = text ? Number(text) : NaN;
    if (!Number.isFinite(number) || number < 0 || number > max) throw new PanelError('Place the character inside the background.', 400);
    return number;
  };
  return { id, name, character, stance, layerOrder, anchor: { x: position('x0', size.width), y: position('y0', size.height) }, description: (form.get('description') ?? '').replaceAll('\r\n', '\n') };
}

export async function routePoseEditor(root: string, codex: Codex, method: string, path: string, body: string): Promise<EditorResponse | undefined> {
  if (path.split('?')[0] !== BASE || !['GET', 'HEAD', 'POST'].includes(method)) return undefined;
  const html = (status: number, content: string): EditorResponse => ({ status, type: 'text/html; charset=utf-8', body: page('Pose Editor', content) });
  const query = new URL(path, 'http://local').searchParams;
  const source = query.get('source'), id = query.get('pose');
  const sources = listLocationImages(root);
  const posting = method === 'POST';
  const missing = (text: string) => html(404, `<p role="alert">${text}</p><a href="${BASE}">← Measured backgrounds</a>`);
  if (source === null && !posting) return html(200, backgroundCards(root, sources));
  const background = source && sources.includes(source) ? measuredBackground(root, source) : undefined;
  if (!background || !source) return missing('Measured background not found.');
  const file = `${background.file}.poses.json`;
  try {
    if (!posting && id === null) return html(200, await poseCards(root, background, readPoses(file)));
    if (!id || (!ID.test(id) && (posting || id !== 'new'))) return missing('Pose not found.');
    const { autoOrient: size } = await sharp(background.file).metadata();
    const poses = readPoses(file);
    const index = poses.findIndex(pose => pose.id === id);
    if (!posting) {
      if (id !== 'new' && index < 0) return missing('Pose not found.');
      return html(200, editPose(root, background, size, poses[index]));
    }
    const creating = query.get('create') === '1';
    if (!creating && index < 0) return missing('Pose not found.');
    const lock = join(file, id);
    if (query.get('generate') === '1') {
      const form = new URLSearchParams(body);
      const pose = parsePose(root, id, source, size, form);
      const useExisting = form.get('useExisting') === '1';
      const show = (status: number, error?: string) => html(status, editPose(root, background, size, pose, index < 0, { useExisting, error }));
      if (generating.has(lock)) return show(409, 'This pose is already generating.');
      generating.add(lock);
      try {
        const cutout = poseCutoutRef(source, id, pose.character);
        const layer = poseLayers(root, source).filter(item => item.order === pose.layerOrder).map(item => item.name).join(', ');
        await generatePoseCutout(root, codex, background, size, pose, cutout, layer ? `in front of ${layer}` : 'in front of everything', useExisting);
        return show(200);
      } catch (error) {
        return show(error instanceof PanelError ? error.status : 409, `Pose generation failed. ${(error as Error).message}`);
      } finally {
        generating.delete(lock);
      }
    }
    if (!creating || index < 0) {
      const pose = parsePose(root, id, source, size, new URLSearchParams(body));
      if (creating) poses.push(pose); else poses[index] = pose;
      writeFileAtomic(file, `${JSON.stringify(poses, null, 2)}\n`);
    }
    return { status: 303, type: 'text/plain', body: '', location: collection(source) };
  } catch (error) {
    return html(error instanceof PanelError ? error.status : 409,
      `<p role="alert">${escape((error as Error).message)}</p><a href="${escape(collection(source))}">← Saved poses</a>`);
  }
}
