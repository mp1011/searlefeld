import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { loadPanels } from './panels';
import type { ImageOperation, ImageRequestFields } from './editor/imageRequest';
import { panelRequestFields } from './editor/panelRequest';

/**
 * Template fields for a command-line image request. `panelIndex` is zero-based; undefined means the finished,
 * stitched strip (rendered without panel characters). `imagePath` (a PNG) sets the output size.
 */
export function cliRequestFields(dir: string, panelIndex: number | undefined, operation: ImageOperation, subject: string, userInstruction: string, imagePath?: string): ImageRequestFields {
  const fields = panelRequestFields(dir, (panelIndex ?? 0) + 1, operation, subject, userInstruction);
  const head = imagePath ? readFileSync(imagePath).subarray(0, 24) : undefined;
  const sized = head ? { ...fields, imageWidth: head.readUInt32BE(16), imageHeight: head.readUInt32BE(20) } : fields;
  if (panelIndex !== undefined) return sized;
  const { title } = loadPanels(readFileSync(join(dir, 'panels.json'), 'utf8'));
  return { ...sized, panelNumber: 0, comicTitle: title, panelDescription: '', characters: [] };
}
