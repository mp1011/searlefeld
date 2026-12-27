import { createHash } from 'node:crypto';
import { existsSync, lstatSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import sharp from 'sharp';
import { detailInputFiles, fitRegion, FULL_DETAIL_ARTIFACT, readSharedArtwork, replaceRegions, sharedArtworkPath, watchArtwork } from '../detailStrip';
import { fileDigest, writeFileAtomic } from '../fsutil';
import { loadPanels } from '../panels';
import { characterFileName } from '../stages/character';
import { speechFileName, speechLayerFileName } from '../stages/speech';
import { panelRect, readComicLayout } from '../stages/stitch';
import { readStatus } from '../status';
import { sceneRecord } from '../uiCharacter';
import { revisitPanel } from '../revisit';
import { sameArtwork } from './fullDetailRequest';
import type { FullDetailSelection } from './fullDetailSelection';

type Output = { name: string; bytes: Buffer | string | null };
type Entry = { name: string; before: boolean; after: string | null };
const transactionDir = (dir: string) => join(dir, '.full-detail-save');
const digest = (bytes: Buffer | string) => createHash('sha256').update(bytes).digest('hex');

/** Undo an unfinished batch before serving the comic again. Leave newer external writes in place. */
export function recoverFullDetailPublish(dir: string): void {
  const work = transactionDir(dir);
  const journal = join(work, 'pending.json');
  if (!existsSync(work)) return;
  if (existsSync(journal)) {
    const entries = JSON.parse(readFileSync(journal, 'utf8')) as Entry[];
    for (const [i, { name, before, after }] of entries.entries()) {
      if (!/^(?:full_detail\.png|status\.json|logs\/overlays\/panel-[1-9]\d*\.json|\d+_(?:background_and_character\.png|background_character_speech\.png|speech\.png|ui_character\.json))$/.test(name)) {
        throw new Error('Invalid full detail save journal.');
      }
      if (after !== null && existsSync(join(work, `${i}.next`))) continue;
      const target = join(dir, name);
      const backup = join(work, `${i}.previous`);
      const present = existsSync(target);
      if (present && (!lstatSync(target).isFile() || fileDigest(target) !== after)) continue;
      if (!present && after !== null) continue;
      if (before && existsSync(backup)) renameSync(backup, target);
      if (!before && present) rmSync(target);
    }
    rmSync(journal);
  }
  rmSync(work, { recursive: true });
}

/** Stage every byte and backup before the final conflict check and synchronous publication. */
function publish(dir: string, outputs: Output[], assertCurrent: () => void): void {
  const work = transactionDir(dir);
  const journal = join(work, 'pending.json');
  mkdirSync(work);
  try {
    const entries = outputs.map(({ name, bytes }, i): Entry => {
      const target = join(dir, name);
      const before = existsSync(target);
      if (before) {
        if (!lstatSync(target).isFile()) throw new Error(`Cannot save over ${name}.`);
        writeFileSync(join(work, `${i}.previous`), readFileSync(target));
      }
      if (bytes !== null) writeFileSync(join(work, `${i}.next`), bytes);
      return { name, before, after: bytes === null ? null : digest(bytes) };
    });
    assertCurrent();
    writeFileAtomic(journal, JSON.stringify(entries));
    for (const [i, { name, after }] of entries.entries()) {
      const target = join(dir, name);
      if (after === null) rmSync(target);
      else renameSync(join(work, `${i}.next`), target);
    }
    rmSync(journal);
  } finally {
    recoverFullDetailPublish(dir);
  }
}

/** Overlay review approves the new panel art. Only the selected panel's Speech needs to be redone. */
export async function publishOverlayDetail(dir: string, index: number, bytes: Buffer, draftFile: string, assertCurrent: () => void): Promise<void> {
  assertCurrent();
  const { panels } = loadPanels(readFileSync(join(dir, 'panels.json'), 'utf8'));
  const speech = [speechFileName(index), speechLayerFileName(index)];
  const check = watchArtwork(dir, ['panels.json', 'status.json', ...detailInputFiles(), ...speech,
    sceneRecord(index), ...panels.map((_, i) => characterFileName(i))]);
  const outputs: Output[] = [
    { name: characterFileName(index), bytes },
    { name: sceneRecord(index), bytes: JSON.stringify({ mode: 'ui-full-scene', digest: digest(bytes) }) },
  ];
  if (existsSync(sharedArtworkPath(dir))) {
    const layout = readComicLayout(dir, panels);
    const rect = panelRect(layout.panels[index]);
    const strip = await replaceRegions(await readSharedArtwork(dir, layout), [{ rect, input: await fitRegion(bytes, rect) }]);
    outputs.push({ name: FULL_DETAIL_ARTIFACT, bytes: strip });
  }
  for (const name of speech) if (existsSync(join(dir, name))) outputs.push({ name, bytes: null });
  const raw = JSON.parse(readFileSync(join(dir, 'status.json'), 'utf8'));
  const status = readStatus(dir);
  if (!status.accepted?.['6'] && status.completed.includes(6)) {
    status.accepted = { ...status.accepted, '6': panels.map((_, i) => i) };
  }
  const next = { ...raw, ...status, ...revisitPanel(status, 6, index), editorSelection: { stage: 6, panel: index + 1 } };
  outputs.push({ name: 'status.json', bytes: JSON.stringify(next, null, 2) + '\n' }, { name: draftFile, bytes: null });
  publish(dir, outputs, () => { check(); assertCurrent(); });
}

export async function publishFullDetail(
  dir: string, generated: string, basis: string, selection: FullDetailSelection[], assertCurrent: () => void,
): Promise<void> {
  assertCurrent();
  const { panels } = loadPanels(readFileSync(join(dir, 'panels.json'), 'utf8'));
  const layout = readComicLayout(dir, panels);
  const reviewedBasis = readFileSync(basis);
  const changed = new Set(selection.filter(({ choice }) => choice !== 'keep').map(({ panel }) => panel - 1));
  let strip: Buffer = reviewedBasis;
  if (changed.size) {
    const { width, height } = layout;
    const rendered = await fitRegion(generated, { left: 0, top: 0, width, height });
    const regions = await Promise.all([...changed].map(async i => {
      const rect = panelRect(layout.panels[i]);
      const input = await sharp(rendered).extract(rect).png().toBuffer();
      return { rect, input };
    }));
    strip = await replaceRegions(reviewedBasis, regions);
  }
  const outputs: Output[] = [{ name: FULL_DETAIL_ARTIFACT, bytes: strip }];
  for (const [i, panel] of layout.panels.entries()) {
    const rect = panelRect(panel);
    const bytes = await sharp(strip).extract(rect).png().toBuffer();
    const name = characterFileName(i);
    const path = join(dir, name);
    if (!changed.has(i) && existsSync(path) && await sameArtwork(sharp(await fitRegion(path, rect)), sharp(bytes))) continue;
    outputs.push({ name, bytes }, { name: sceneRecord(i), bytes: JSON.stringify({ mode: 'ui-full-scene', digest: digest(bytes) }) });
    // Regenerable panels can have an old silent speech composite. Drop it so it cannot mask the new art.
    if (changed.has(i) && existsSync(join(dir, speechFileName(i)))) outputs.push({ name: speechFileName(i), bytes: null });
  }
  const status = { ...JSON.parse(readFileSync(join(dir, 'status.json'), 'utf8')), ...readStatus(dir) } as ReturnType<typeof readStatus>;
  if (changed.size) {
    const pastApprovals = status.accepted?.['5'] ?? (status.completed.includes(5) ? panels.map((_, i) => i) : []);
    status.accepted = { ...status.accepted, '5': pastApprovals.filter(i => !changed.has(i)) };
    const speechApprovals = status.accepted['6'] ?? (status.completed.includes(6) ? panels.map((_, i) => i) : undefined);
    if (speechApprovals) status.accepted['6'] = speechApprovals.filter(i => !changed.has(i));
    status.completed = status.completed.filter(stage => stage !== 5 && stage !== 6);
  }
  status.stage = Math.max(5, status.stage);
  outputs.push({ name: 'status.json', bytes: JSON.stringify(status, null, 2) + '\n' });
  publish(dir, outputs, assertCurrent);
}
