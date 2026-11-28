import sharp from 'sharp';

/** Per-channel difference (0-255) a covered source pixel may show once the layer is composited over the source. */
export const CHANNEL_TOLERANCE = 8;
/** Share of the layer's visible pixels that must stay within CHANNEL_TOLERANCE of the source. */
export const MATCH_FRACTION = 0.98;
/** Highest alpha still counted as transparent outside the selected rectangle. */
export const OUTSIDE_ALPHA_MAX = 0;

export interface LayerBox { x: number; y: number; width: number; height: number }
export type LayerCheckName = 'format' | 'size' | 'not-empty' | 'transparent-outside' | 'matches-source';
export interface LayerCheck { name: LayerCheckName; passed: boolean; detail: string }

const rgba = (image: string | Buffer) => sharp(image).ensureAlpha().raw().toBuffer({ resolveWithObject: true });

/**
 * Mechanical checks of an extracted layer against its source image and selected rectangle.
 * A wrong size is reported alone, since the pixel comparisons are meaningless without matching dimensions.
 */
export async function checkLayer(sourcePath: string, candidate: string | Buffer, box: LayerBox): Promise<LayerCheck[]> {
  const [source, layer] = await Promise.all([rgba(sourcePath), rgba(candidate)]);
  const { width, height } = source.info;
  if (layer.info.width !== width || layer.info.height !== height) {
    return [{ name: 'size', passed: false, detail: `The image is ${layer.info.width}x${layer.info.height}, expected ${width}x${height}.` }];
  }
  const a = source.data, b = layer.data;
  let visible = 0, outside = 0, close = 0;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = (y * width + x) * 4, alpha = b[i + 3];
      if (alpha > OUTSIDE_ALPHA_MAX && (x < box.x || x >= box.x + box.width || y < box.y || y >= box.y + box.height)) outside++;
      if (alpha === 0) continue;
      visible++;
      // Compositing the layer over the source changes a channel by |layer - source| * alpha.
      const worst = Math.max(Math.abs(b[i] - a[i]), Math.abs(b[i + 1] - a[i + 1]), Math.abs(b[i + 2] - a[i + 2]));
      if ((worst * alpha) / 255 <= CHANNEL_TOLERANCE) close++;
    }
  }
  const share = visible ? close / visible : 0;
  return [
    { name: 'size', passed: true, detail: `${width}x${height}` },
    { name: 'not-empty', passed: visible > 0, detail: visible > 0 ? `${visible} visible pixels.` : 'The image is fully transparent.' },
    { name: 'transparent-outside', passed: outside === 0, detail: outside === 0 ? 'Nothing visible outside the rectangle.' : `${outside} pixels outside the rectangle are not transparent.` },
    { name: 'matches-source', passed: visible > 0 && share >= MATCH_FRACTION, detail: visible ? `${(share * 100).toFixed(1)}% of visible pixels match the source (need ${MATCH_FRACTION * 100}%).` : 'There are no visible pixels to compare.' },
  ];
}

export const failedChecks = (checks: LayerCheck[]): LayerCheck[] => checks.filter(check => !check.passed);
