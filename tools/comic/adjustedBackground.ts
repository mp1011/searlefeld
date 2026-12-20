import { existsSync, lstatSync } from 'node:fs';
import { join } from 'node:path';
import { fileDigest } from './fsutil';
import { backgroundFileName } from './stages/background';
import { readStatus, statusPath, type Status } from './status';

export function backgroundImageDigest(dir: string, name: string): string | undefined {
  const path = join(dir, name);
  return lstatSync(path, { throwIfNoEntry: false })?.isFile() ? fileDigest(path) : undefined;
}

export const originalBackgroundDigest = (dir: string, index: number) => backgroundImageDigest(dir, backgroundFileName(index));

export const adjustmentImageName = (index: number, digest: string) =>
  `${backgroundFileName(index).slice(0, -4)}_adjustment_${digest}.png`;

function adjustmentImage(dir: string, index: number, digest: string | undefined): string | undefined {
  if (!digest || !/^[a-f0-9]{64}$/.test(digest)) return;
  const name = adjustmentImageName(index, digest);
  if (backgroundImageDigest(dir, name) === digest) return name;
}

export function previewBackground(dir: string, status: Status, index: number, original: string): string | undefined {
  const preview = status.backgroundAdjustment?.previews[index];
  if (preview?.original === original) return adjustmentImage(dir, index, preview.image);
}

export function acceptedAdjustment(dir: string, status: Status, index: number, original?: string): string | undefined {
  const digest = status.backgroundAdjustment?.accepted[index];
  if (digest && status.backgroundAdjust?.[index] === (original ?? originalBackgroundDigest(dir, index))) {
    return adjustmentImage(dir, index, digest);
  }
}

export function backgroundAdjustmentBatch(dir: string, status: Status, count: number) {
  const targets: number[] = [];
  const previews: (string | undefined)[] = [];
  for (let index = 0; index < count; index++) {
    const original = originalBackgroundDigest(dir, index);
    if (!original) return;
    const preview = previewBackground(dir, status, index, original);
    previews.push(preview);
    if (!preview && !acceptedAdjustment(dir, status, index, original)) targets.push(index + 1);
  }
  if (targets.length > 0 && targets.length < count) return { targets, previews };
}

export function effectiveBackgroundName(dir: string, index: number, status?: Status): string {
  status ??= existsSync(statusPath(dir)) ? readStatus(dir) : undefined;
  return (status && acceptedAdjustment(dir, status, index)) ?? backgroundFileName(index);
}
