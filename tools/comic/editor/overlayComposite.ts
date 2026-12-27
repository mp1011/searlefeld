import sharp from 'sharp';
import type { Rect } from '../stages/stitch';

export const OVERLAY_STYLES = { bordered: 'Bordered rectangle', faded: 'Faded bubble' } as const;
export type OverlayStyle = keyof typeof OVERLAY_STYLES;

export async function compositeOverlay(base: Buffer, overlay: Buffer, rect: Rect, style: OverlayStyle): Promise<Buffer> {
  const { width, height, left, top } = rect;
  const image = await sharp(overlay).resize(width, height, { fit: style === 'bordered' ? 'cover' : 'contain', background: '#00000000' }).png().toBuffer();
  const tile = sharp({ create: { width, height, channels: 4, background: '#00000000' } });
  const svg = (content: string) => Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}">${content}</svg>`);
  if (style === 'bordered') {
    const stroke = Math.max(1, Math.round(Math.min(width, height) * 0.015));
    const border = svg(`<rect x="${stroke / 2}" y="${stroke / 2}" width="${width - stroke}" height="${height - stroke}" fill="none" stroke="#25232a" stroke-width="${stroke}"/>`);
    tile.composite([{ input: image }, { input: border }]);
  } else {
    // A warm halo behind transparent artwork. The mask also fades the edge of opaque artwork.
    const halo = svg(`<defs><radialGradient id="halo"><stop offset="0.42" stop-color="#ffd3b4"/><stop offset="1" stop-color="#ffd3b4" stop-opacity="0"/></radialGradient></defs><rect width="100%" height="100%" fill="url(#halo)"/>`);
    const mask = svg(`<defs><radialGradient id="edge"><stop offset="0.53" stop-color="white"/><stop offset="1" stop-color="white" stop-opacity="0"/></radialGradient></defs><rect width="100%" height="100%" fill="url(#edge)"/>`);
    tile.composite([{ input: halo }, { input: image }, { input: mask, blend: 'dest-in' }]);
  }
  return sharp(base).composite([{ input: await tile.png().toBuffer(), left, top }]).png().toBuffer();
}
