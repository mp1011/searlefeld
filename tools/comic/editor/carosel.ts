import { randomUUID } from 'node:crypto';
import { existsSync, lstatSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import sharp from 'sharp';
import { fileDigest, pngSize } from '../fsutil';
import { loadPanels } from '../panels';
import { COMIC_SRC_DIR } from '../scaffold';
import { FULL_BACKGROUND_LAYOUT_FILE, readComicLayout, stitchCarosel, stitchFileName } from '../stages/stitch';
import { confined, confinedFile, type EditorResponse } from './app';
import { PanelError } from './panelEditor';
import { escape, page } from './views';

const exportsInProgress = new Map<string, Promise<number>>();
const rowPattern = /^row_\d{2,}\.png$/;
const ratioWidth = 16;
const ratioHeight = 9;

function generateRows(dir: string, panelsFile: string): Promise<number> {
  const pending = exportsInProgress.get(dir);
  if (pending) return pending;
  const { panels } = loadPanels(readFileSync(panelsFile, 'utf8'));
  if (existsSync(join(dir, FULL_BACKGROUND_LAYOUT_FILE)) && !confinedFile(dir, FULL_BACKGROUND_LAYOUT_FILE)) {
    throw new Error(`Cannot read ${FULL_BACKGROUND_LAYOUT_FILE}.`);
  }
  const missing = panels.map(stitchFileName).filter(file => !confinedFile(dir, file));
  if (missing.length) throw new Error(`Missing panel image(s): ${missing.join(', ')}`);
  const generation = stitchCarosel(dir, panels, readComicLayout(dir, panels)).finally(() => exportsInProgress.delete(dir));
  exportsInProgress.set(dir, generation);
  return generation;
}

type Size = { width: number; height: number };
const aspectSize = (units: number): Size => ({ width: ratioWidth * units, height: ratioHeight * units });
const maxCropUnits = ({ width, height }: Size): number => Math.floor(Math.min(width / ratioWidth, height / ratioHeight));
const resizeSize = ({ width }: Size): Size => aspectSize(Math.max(1, Math.round(width / ratioWidth)));
const ready = ({ width, height }: Size): boolean => width * ratioHeight === height * ratioWidth;
const gcd = (a: number, b: number): number => b ? gcd(b, a % b) : a;

function paddedFrame(size: Size) {
  const units = Math.ceil(Math.max(size.width / ratioWidth, size.height / ratioHeight));
  const canvas = aspectSize(units * 2);
  return { units, canvas, left: Math.floor((canvas.width - size.width) / 2), top: Math.floor((canvas.height - size.height) / 2) };
}

function cropForm(token: string, url: string, image: string, source: Size, padding = false): string {
  const frame = padding ? paddedFrame(source) : undefined;
  const { width, height } = frame?.canvas ?? source;
  const units = frame?.units ?? maxCropUnits(source);
  const maxUnits = maxCropUnits({ width, height });
  if (!units) return `${image}<p>This image is too small for a 16:9 crop.</p>`;
  const crop = aspectSize(units);
  const maxX = width - crop.width;
  const maxY = height - crop.height;
  const x = Math.floor(maxX / 2);
  const y = Math.floor(maxY / 2);
  const field = (axis: string, label: string, max: number, value: number) =>
    `<label>${label} <input type="range" name="${axis}" data-region-field="${axis}" min="0" max="${max}" value="${value}"></label>`;
  const stage = frame ? `data-region-stage data-width="${width}" data-height="${height}"` : '';
  const art = frame
    ? `<div style="position:absolute;pointer-events:none;outline:1px dashed #737373;left:${frame.left / width * 100}%;top:${frame.top / height * 100}%;width:${source.width / width * 100}%;height:${source.height / height * 100}%">${image}</div>`
    : image;
  return `<div class="region-editor" data-region-move-only data-aspect="${ratioWidth}:${ratioHeight}">
    <p>${padding ? 'Adjust the 16:9 frame. Space inside the frame and outside the dashed image border is saved as white padding.' : 'Drag the 16:9 crop box or use the position controls. Reduce the crop size for more room to move it.'}</p>
    <form method="post" action="${url}">${token}<input type="hidden" name="mode" value="${padding ? 'pad' : 'crop'}">
      ${maxUnits > 1 ? `<label>Crop size <input type="range" name="units" data-region-size min="1" max="${maxUnits}" value="${units}"></label>` : ''}
      ${field('x', 'Horizontal crop position', maxX, x)}${field('y', 'Vertical crop position', maxY, y)}
      <p data-region-readout>Crop ${crop.width} × ${crop.height} px, offset ${x} px right and ${y} px down.</p>
      <input type="hidden" data-region-field="width" value="${crop.width}"><input type="hidden" data-region-field="height" value="${crop.height}">
    <div ${stage} style="position:relative;max-width:${width}px;touch-action:none;overflow:hidden;${padding ? 'aspect-ratio:16/9;background:#fff;cursor:grab;' : ''}">
      ${art}
      <div data-region-rect style="position:absolute;pointer-events:none;box-sizing:border-box;border:2px solid #ffeb00;box-shadow:0 0 0 100vmax #0008;left:${x / width * 100}%;top:${y / height * 100}%;width:${crop.width / width * 100}%;height:${crop.height / height * 100}%"></div>
    </div>
      <button>${padding ? 'Approve padded crop' : 'Approve crop'}</button>
    </form></div>`;
}

function rowView(folder: string, name: string, base: string): string {
  const title = `Row ${Number(name.slice(4, -4)) + 1}`;
  const file = join(folder, name);
  const size = pngSize(file);
  const { width, height } = size;
  if (!width || !height) return `<section><h2>${title}</h2><p role="alert">Cannot read image dimensions.</p></section>`;
  const url = `${base}/${name}`;
  const image = `<img src="${url}" alt="${title}" width="${width}" height="${height}" data-region-image draggable="false" style="display:block;width:${width}px;max-width:100%;max-height:none;height:auto;${ready(size) ? '' : 'cursor:grab'}">`;
  const divisor = gcd(width, height);
  const heading = `<h2>${title}</h2><p>${width} × ${height} · ${width / divisor}:${height / divisor}</p>`;
  const token = `<input type="hidden" name="revision" value="${fileDigest(file)}">`;
  const padding = `<details><summary>Crop with padding</summary>${cropForm(token, url, image, size, true)}</details>`;
  if (ready(size)) return `<section>${heading}${image}${padding}</section>`;
  const resized = resizeSize(size);
  return `<section>${heading}${cropForm(token, url, image, size)}${padding}
    <details><summary>Force 16:9</summary>
      <img src="${url}" alt="${title} stretched to 16:9" loading="lazy" style="display:block;width:${resized.width}px;max-width:100%;max-height:none;aspect-ratio:16/9;object-fit:fill">
      <form method="post" action="${url}">${token}<input type="hidden" name="mode" value="resize"><button>Approve resize</button></form>
    </details></section>`;
}

function rowPath(dir: string, name: string): string {
  const file = join(dir, 'carosel', name);
  if (lstatSync(join(dir, 'carosel'), { throwIfNoEntry: false })?.isDirectory()
      && lstatSync(file, { throwIfNoEntry: false })?.isFile()) return file;
  throw new PanelError('Carousel image not found.', 404);
}

async function approveRow(dir: string, name: string, form: URLSearchParams): Promise<void> {
  const current = () => {
    const file = rowPath(dir, name);
    if (exportsInProgress.has(dir) || fileDigest(file) !== form.get('revision')) {
      throw new PanelError('The carousel image changed. Reopen the review page and try again.', 409);
    }
    return file;
  };
  const file = current();
  const size = pngSize(file);
  const mode = form.get('mode');
  if (ready(size) && mode !== 'pad') return;
  const image = sharp(readFileSync(file));
  if (mode === 'crop' || mode === 'pad') {
    const frame = mode === 'pad' ? paddedFrame(size) : undefined;
    const bounds = frame?.canvas ?? size;
    const max = maxCropUnits(bounds);
    const units = form.get('units') ?? String(frame?.units ?? max);
    if (!/^\d+$/.test(units) || Number(units) < 1 || Number(units) > max) throw new PanelError('Choose a crop size that fits inside the preview.', 400);
    const crop = aspectSize(Number(units));
    const offset = (axis: string, max: number) => {
      const value = form.get(axis) ?? '';
      if (!/^\d+$/.test(value) || Number(value) > max) throw new PanelError('The crop must fit inside the preview.', 400);
      return Number(value);
    };
    const x = offset('x', bounds.width - crop.width) - (frame?.left ?? 0);
    const y = offset('y', bounds.height - crop.height) - (frame?.top ?? 0);
    const left = Math.max(0, x), top = Math.max(0, y);
    const right = Math.min(size.width, x + crop.width), bottom = Math.min(size.height, y + crop.height);
    if (left >= right || top >= bottom) throw new PanelError('Keep part of the image inside the crop.', 400);
    image.extract({ left, top, width: right - left, height: bottom - top });
    if (frame) image.extend({ left: left - x, top: top - y, right: x + crop.width - right, bottom: y + crop.height - bottom, background: 'white' });
  } else if (mode === 'resize') {
    image.resize({ ...resizeSize(size), fit: 'fill' });
  } else {
    throw new PanelError('Choose crop or resize.', 400);
  }
  const output = await image.png().toBuffer();
  current();
  const temp = `${file}.${randomUUID()}.tmp`;
  try {
    writeFileSync(temp, output, { flag: 'wx' });
    renameSync(temp, file);
  }
  finally { rmSync(temp, { force: true }); }
}

export function routeCarosel(root: string, method: string, path: string, body: string): Promise<EditorResponse> | undefined {
  const match = /^\/comics\/([^/]+)\/carosel(?:\/(row_\d{2,}\.png))?$/.exec(path.split('?')[0]);
  if (!match || !['GET', 'HEAD', 'POST'].includes(method)) return;
  return handleRequest(root, method, match[1], match[2], body);
}

async function handleRequest(root: string, method: string, comicName: string, row: string | undefined, body: string): Promise<EditorResponse> {
  const read = method !== 'POST';
  let back = '/';
  try {
    const name = decodeURIComponent(comicName);
    if (/[\\/:\0]/.test(name) || name === '.' || name === '..') throw new PanelError('Comic not found.', 404);
    const comic = `/comics/${encodeURIComponent(name)}`;
    const base = `${comic}/carosel`;
    back = row ? base : `${comic}?panel=0&stage=7`;
    const dir = confined(join(root, COMIC_SRC_DIR), name);
    const panelsFile = dir && confinedFile(dir, 'panels.json');
    if (!dir || !panelsFile) throw new PanelError('Comic not found.', 404);
    if (read && row) return { status: 200, type: 'image/png', body: readFileSync(rowPath(dir, row)) };
    if (!read) {
      if (row) await approveRow(dir, row, new URLSearchParams(body));
      else await generateRows(dir, panelsFile);
      return { status: 303, type: 'text/plain', body: '', location: base };
    }
    const folder = join(dir, 'carosel');
    const rows = lstatSync(folder, { throwIfNoEntry: false })?.isDirectory()
      ? readdirSync(folder, { withFileTypes: true }).filter(entry => entry.isFile() && rowPattern.test(entry.name))
        .sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true })).map(entry => rowView(folder, entry.name, base))
      : [];
    return { status: 200, type: 'text/html; charset=utf-8', body: page('Carousel images',
      `<p><a href="${escape(back)}">← Full Comic</a></p><h1>Carousel images</h1>${rows.join('') || '<p>Generate carousel images from the Full Comic page to review them here.</p>'}`) };
  } catch (error) {
    const title = !read && !row ? 'Cannot generate carosel images' : 'Cannot open or update carousel images';
    return { status: error instanceof PanelError ? error.status : 409, type: 'text/html; charset=utf-8', body: page(title,
      `<h1>${title}</h1><p role="alert">${escape((error as Error).message)}</p><p><a href="${escape(back)}">Go back</a></p>`) };
  }
}
