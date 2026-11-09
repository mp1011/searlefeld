export interface CropRegion { x: number; y: number; width: number; height: number }

/**
 * Pure box maths shared with the browser script (kept as source text because the CSP forbids inline scripts).
 * A drag from `a` to `b` becomes a rectangle with width/height = `ratio`, anchored at `a`, growing in the drag's
 * direction to cover the larger drag extent and shrunk until it fits inside `image`.
 */
export const ASPECT_MATH = `function lockedRect(a, b, image, ratio) {
  var sx = b.x >= a.x ? 1 : -1, sy = b.y >= a.y ? 1 : -1;
  var maxW = sx > 0 ? image.width - a.x : a.x, maxH = sy > 0 ? image.height - a.y : a.y;
  var w = Math.max(Math.abs(b.x - a.x), Math.abs(b.y - a.y) * ratio);
  w = Math.min(w, maxW, maxH * ratio);
  var h = Math.floor(w / ratio + 1e-9);
  w = Math.min(Math.floor(h * ratio + 1e-9), maxW);
  return { x: sx > 0 ? a.x : a.x - w, y: sy > 0 ? a.y : a.y - h, width: w, height: h };
}`;

export const lockedRect = new Function(`${ASPECT_MATH}; return lockedRect;`)() as
  (a: { x: number; y: number }, b: { x: number; y: number }, image: { width: number; height: number }, ratio: number) => CropRegion;

/** Aspect check allows one pixel of rounding on either side. */
export function validateRegion(region: CropRegion, image: { width: number; height: number }, target: { width: number; height: number }): string | undefined {
  const { x, y, width, height } = region;
  if (![x, y, width, height].every(Number.isInteger) || x < 0 || y < 0 || width < 1 || height < 1) return 'Drag a rectangle on the image first (x, y, width and height must be whole numbers).';
  if (x + width > image.width || y + height > image.height) return `The rectangle must stay inside the image (${image.width}x${image.height}).`;
  if (Math.abs(width * target.height - height * target.width) > Math.max(target.width, target.height)) return `The rectangle must match the panel's aspect ratio (${target.width}:${target.height}).`;
  return undefined;
}

