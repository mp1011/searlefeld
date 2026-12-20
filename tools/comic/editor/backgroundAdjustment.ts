import { randomUUID } from 'node:crypto';
import { copyFileSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { extname, join } from 'node:path';
import sharp from 'sharp';
import type { Codex } from '../codex';
import { adjustmentImageName, backgroundAdjustmentBatch, backgroundImageDigest, effectiveBackgroundName, previewBackground } from '../adjustedBackground';
import { watchArtwork } from '../detailStrip';
import { fileDigest, pngSize, writeFileAtomic } from '../fsutil';
import { BACKGROUND_ADJUST_STAGE, currentStage, navigationEpoch } from '../navigation';
import { generateReviewedImage, MAX_REFERENCE_IMAGES } from '../reviewedImage';
import { backgroundFileName } from '../stages/background';
import { readStatus, writeStatus, type Status } from '../status';
import { imageRevisionScratch } from './imageRevisionStore';
import { open, PanelError } from './panelEditor';
import { replacePromptImagePaths } from './promptImagePaths';
import { referenceSheet } from './referenceSlots';

interface AdjustmentJob {
  comic: string;
  panel: number;
  remaining?: number[];
  state: 'running' | 'succeeded' | 'failed';
  failures: { panel: number; error: string }[];
}

export class BackgroundAdjustmentJobs {
  private jobs = new Map<string, AdjustmentJob>();
  private active = new Set<string>();

  constructor(private root: string, private codex: Codex) {}

  get(id: string) { return this.jobs.get(id); }

  assertIdle(comic: string) {
    if (this.active.has(comic)) throw new PanelError('Wait for the current background adjustment to finish.', 409);
  }

  submit(comic: string, form: URLSearchParams): { panel: number; id?: string } {
    this.assertIdle(comic);
    const { dir, panel, panels } = open(this.root, comic, form);
    if (currentStage(dir) !== BACKGROUND_ADJUST_STAGE) throw new PanelError('Open Background Adjust first.', 409);
    const index = panel - 1;
    const originalName = backgroundFileName(index);
    const original = backgroundImageDigest(dir, originalName);
    if (!original || original !== form.get('background')) throw new PanelError('The background changed. Reopen the panel.', 409);
    const status = readStatus(dir);
    const adjustment = status.backgroundAdjustment ??= { global: '', prompts: {}, previews: {}, accepted: {} };
    const global = form.get('global');
    const local = form.get('local');
    if (global === null || local === null) throw new PanelError('Submit both prompt fields.');
    adjustment.global = global;
    adjustment.prompts[index] = local;
    if (form.get('action') === 'save') {
      writeStatus(dir, status);
      return { panel };
    }
    const remaining = form.get('action') === 'remaining';
    if (!remaining && !global.trim() && !local.trim()) throw new PanelError('Enter a global or panel prompt.');
    const basis = previewBackground(dir, status, index, original) ?? effectiveBackgroundName(dir, index, status);
    if (basis !== form.get('basis')) throw new PanelError('The preview changed. Reopen the panel.', 409);
    const batch = remaining ? backgroundAdjustmentBatch(dir, status, panels.panels.length) : undefined;
    if (remaining && !batch) throw new PanelError('Make an adjustment preview first and leave at least one background to adjust.', 409);
    const targets = batch?.targets ?? [panel];
    const edits = targets.map(target => this.prepare(dir, status, target, panels.panels.length, batch?.previews));
    writeStatus(dir, status);
    const id = randomUUID();
    const job: AdjustmentJob = { comic, panel: targets[0], remaining: remaining ? targets : undefined, state: 'running', failures: [] };
    this.jobs.set(id, job);
    this.active.add(comic);
    void (async () => {
      try {
        for (const [i, edit] of edits.entries()) {
          try { await edit(remaining ? randomUUID() : id); }
          catch (error) { job.failures.push({ panel: targets[i], error: (error as Error).message }); }
        }
        job.state = job.failures.length ? 'failed' : 'succeeded';
      } finally {
        this.active.delete(comic);
      }
    })();
    return { panel: job.panel, id };
  }

  private prepare(dir: string, status: Status, panel: number, count: number, referencePreviews?: (string | undefined)[]) {
    const index = panel - 1;
    const originalName = backgroundFileName(index);
    const original = backgroundImageDigest(dir, originalName);
    if (!original) throw new PanelError('Generate every panel’s original background first.', 409);
    const basis = previewBackground(dir, status, index, original) ?? effectiveBackgroundName(dir, index, status);
    const references = Array.from({ length: count }, (_, i) => i).flatMap(i => i === index ? [] : [{
      name: referencePreviews?.[i] ?? effectiveBackgroundName(dir, i, status), original: backgroundFileName(i), role: `Panel ${i + 1} background reference`,
    }]);
    const inputs = [{ name: basis, role: `Panel ${panel} background to edit` }, ...references];
    if (inputs.some(({ name }) => !backgroundImageDigest(dir, name))) throw new PanelError('Generate every panel’s original background first.', 409);
    const check = watchArtwork(dir, ['panels.json', originalName, ...inputs.map(({ name }) => name), ...references.map(ref => ref.original)]);
    const epoch = navigationEpoch(dir);
    const assertCurrent = () => {
      check();
      if (navigationEpoch(dir) !== epoch || currentStage(dir) !== BACKGROUND_ADJUST_STAGE) throw new Error('The comic changed stages during generation.');
    };
    const adjustment = status.backgroundAdjustment!;
    const prompt = ['Edit only the first image. Use the other panels as visual references for consistency. Preserve the edited panel’s aspect ratio, framing, and composition except where requested.',
      `Global prompt:\n${adjustment.global}`, `Panel prompt:\n${adjustment.prompts[index] ?? ''}`].join('\n\n');
    return (revision: string) => this.generate(dir, index, original, inputs, prompt, revision, assertCurrent);
  }

  private async generate(dir: string, index: number, original: string, sources: { name: string; role: string }[],
    prompt: string, revision: string, assertCurrent: () => void): Promise<void> {
    const work = mkdtempSync(join(imageRevisionScratch(this.root), 'adjust-background-'));
    try {
      const snapshots = sources.map(({ name, role }, i) => {
        const path = join(work, `input-${i + 1}.png`);
        copyFileSync(join(dir, name), path);
        return { path, role };
      });
      const supplemental = new Map<string, { path: string; role: string }>();
      const available = MAX_REFERENCE_IMAGES - (snapshots.length > 1 ? 2 : 1);
      const resolvedPrompt = replacePromptImagePaths(this.root, prompt, path => {
        const key = process.platform === 'win32' ? path.toLowerCase() : path;
        const previous = supplemental.get(key);
        if (previous) return previous.role;
        if (supplemental.size >= available) {
          throw new PanelError(`Use up to ${available} additional image references in the prompt.`, 422);
        }
        const number = supplemental.size + 1;
        const role = `Supplemental reference ${number}`;
        const snapshot = join(work, `reference-${number}${extname(path)}`);
        copyFileSync(path, snapshot);
        supplemental.set(key, { path: snapshot, role });
        return role;
      });
      const backgrounds = snapshots.length + supplemental.size <= MAX_REFERENCE_IMAGES ? snapshots
        : [snapshots[0], await referenceSheet(work, snapshots.slice(1), 'Other panel backgrounds', [])];
      const inputs = [...backgrounds, ...supplemental.values()];
      const destination = join(work, 'preview.png');
      assertCurrent();
      await generateReviewedImage(work, { revision, inputs, prompt: resolvedPrompt, destination, unresolved: [], options: {} },
        (text, hooks) => this.codex.runNonInteractive(work, text, hooks), assertCurrent, 'direct');
      const { width, height } = pngSize(snapshots[0].path);
      const output = pngSize(destination);
      const fitted = join(work, 'fitted.png');
      const image = output.width === width && output.height === height ? destination
        : await sharp(destination).resize(width, height, { fit: 'fill' }).png().toFile(fitted).then(() => fitted);
      assertCurrent();
      const digest = fileDigest(image);
      writeFileAtomic(join(dir, adjustmentImageName(index, digest)), readFileSync(image));
      const status = readStatus(dir);
      status.backgroundAdjustment!.previews[index] = { original, image: digest };
      writeStatus(dir, status);
    } finally {
      try { rmSync(work, { recursive: true, force: true }); } catch { /* Keep a valid preview even if scratch cleanup fails. */ }
    }
  }
}
