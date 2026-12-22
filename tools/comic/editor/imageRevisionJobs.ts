import { randomUUID } from 'node:crypto';
import { copyFileSync, existsSync, mkdtempSync, readFileSync, realpathSync, renameSync, rmSync } from 'node:fs';
import { dirname, extname, join } from 'node:path';
import sharp from 'sharp';
import type { Codex } from '../codex';
import { generateReviewedImage, MAX_REFERENCE_IMAGES } from '../reviewedImage';
import {
  acceptNumberedRevision, assertImageVersion, BACKUP, deleteNumberedRevision, imageRevisionScratch,
  ORIGINAL, revisionImage, revisionSlot, saveNumberedRevision, type RevisionSource,
} from './imageRevisionStore';
import { PanelError } from './panelEditor';
import { replacePromptImagePaths } from './promptImagePaths';
import { preparePanelDetail, watchArtwork } from '../detailStrip';
import { revisitPanel } from '../revisit';
import { speechFileName, speechLayerFileName } from '../stages/speech';
import { previousFileName } from '../staged';
import { readStatus, writeStatus } from '../status';
import { writeCharacterRecord } from './characterScene';

const pathKey = (path: string) => process.platform === 'win32' ? path.toLowerCase() : path;

function revisionPrompt(root: string, work: string, prompt: string, basis: string, snapshot: string) {
  const inputs = [{ path: snapshot, role: 'Image to modify according to the prompt' }];
  const numbers = new Map([[pathKey(realpathSync(basis)), 1]]);
  const resolvedPrompt = replacePromptImagePaths(root, prompt, (path, id) => {
    const key = pathKey(path);
    const previous = numbers.get(key);
    if (previous) return `Image ${previous}`;
    if (inputs.length >= MAX_REFERENCE_IMAGES) {
      throw new PanelError(`Use up to ${MAX_REFERENCE_IMAGES - 1} additional image references in the prompt.`, 422);
    }
    const number = inputs.length + 1;
    const destination = join(work, `reference-${number}${extname(path)}`);
    copyFileSync(path, destination);
    inputs.push({ path: destination, role: `Image ${number}: ${id}` });
    numbers.set(key, number);
    return `Image ${number}`;
  });
  return { prompt: resolvedPrompt, inputs };
}

export interface ImageRevisionDraft {
  image: string;
  source: RevisionSource;
  basis: string;
  sourceVersion: string;
  prompt: string;
  request: string;
}

export interface ImageRevisionJob extends ImageRevisionDraft {
  state: 'running' | 'succeeded' | 'failed';
  revision?: string;
  error?: string;
}

export class ImageRevisionJobs {
  private jobs = new Map<string, ImageRevisionJob>();
  private active = new Set<string>();

  constructor(readonly root: string, private codex: Codex) {}

  get(request: string): ImageRevisionJob | undefined {
    return this.jobs.get(request);
  }

  private async exclusive<T>(image: string, action: () => Promise<T>): Promise<T> {
    const key = pathKey(image);
    if (this.active.has(key)) throw new PanelError('Wait for the current image action to finish.', 409);
    this.active.add(key);
    try { return await action(); }
    finally { this.active.delete(key); }
  }

  start(draft: ImageRevisionDraft, completed?: (job: ImageRevisionJob) => void): ImageRevisionJob {
    if (!draft.prompt.trim()) throw new PanelError('Enter a prompt describing what to change.', 400);
    if (!/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/.test(draft.request)) {
      throw new PanelError('Reopen the editor to start a new generation.', 400);
    }
    const previous = this.jobs.get(draft.request);
    if (previous) {
      if (previous.image === draft.image && previous.source === draft.source && previous.basis === draft.basis
        && previous.sourceVersion === draft.sourceVersion && previous.prompt === draft.prompt) return previous;
      throw new PanelError('This form already started a generation. Reopen the editor and submit again.', 409);
    }
    const slot = revisionSlot(this.root, draft.image, draft.source);
    assertImageVersion(revisionImage(slot, draft.basis), draft.sourceVersion);
    const key = pathKey(slot.folder);
    if (this.active.has(key)) throw new PanelError('Wait for the current image action to finish.', 409);
    const job: ImageRevisionJob = { ...draft, state: 'running' };
    this.jobs.set(job.request, job);
    void this.exclusive(slot.folder, () => this.generate(job)).then(revision => {
      job.revision = revision;
      job.state = 'succeeded';
      completed?.(job);
    }).catch(error => {
      job.error = (error as Error).message;
      job.state = 'failed';
      completed?.(job);
    });
    return job;
  }

  private async generate(job: ImageRevisionJob): Promise<string> {
    const current = () => {
      const slot = revisionSlot(this.root, job.image, job.source);
      assertImageVersion(revisionImage(slot, job.basis), job.sourceVersion);
      return slot;
    };
    const basis = revisionImage(current(), job.basis);
    const work = mkdtempSync(join(imageRevisionScratch(this.root), 'modify-image-'));
    try {
      const snapshot = join(work, `basis${extname(basis.path)}`);
      const destination = join(work, 'result.png');
      copyFileSync(basis.path, snapshot);
      const request = revisionPrompt(this.root, work, job.prompt, basis.path, snapshot);
      current();
      const { hasAlpha } = await sharp(snapshot).metadata();
      current();
      await generateReviewedImage(work, {
        ...request, revision: randomUUID(), destination, unresolved: [],
        options: { transparent_background: Boolean(hasAlpha) },
      }, (prompt, hooks) => this.codex.runNonInteractive(work, prompt, hooks), current, 'direct');
      return saveNumberedRevision(current(), readFileSync(destination));
    } finally {
      try { rmSync(work, { recursive: true, force: true }); } catch { /* The scratch folder can be removed later. */ }
    }
  }

  async change(action: 'accept' | 'delete', image: string, source: RevisionSource, target: string, version: string, originalVersion: string): Promise<void> {
    if (target === ORIGINAL) throw new PanelError('Choose a numbered revision.', 404);
    const current = () => {
      const slot = revisionSlot(this.root, image, source);
      const selected = revisionImage(slot, target);
      assertImageVersion(selected, version);
      if (action === 'accept') assertImageVersion(slot.original, originalVersion);
      return { slot, selected };
    };
    const { slot } = current();
    await this.exclusive(slot.folder, async () => {
      const { slot, selected } = current();
      if (action === 'delete') {
        deleteNumberedRevision(selected);
        return;
      }
      const extension = extname(slot.original.path).toLowerCase().slice(1);
      const bytes = readFileSync(selected.path);
      const original = extension === 'png' || slot.revisions.some(revision => revision.id.endsWith(`/${BACKUP}`))
        ? readFileSync(slot.original.path) : await sharp(slot.original.path).png().toBuffer();
      const replacement = extension === 'png' ? bytes
        : await sharp(bytes).toFormat(extension === 'jpg' ? 'jpeg' : extension as 'jpeg' | 'webp' | 'gif').toBuffer();
      if (slot.panel) {
        const dir = dirname(slot.original.path);
        const index = slot.panel.number - 1;
        const status = readStatus(dir);
        const checkStatus = watchArtwork(dir, ['status.json']);
        const publishDetail = await preparePanelDetail(dir, index, replacement);
        const latest = current().slot;
        checkStatus();
        acceptNumberedRevision(latest, replacement, original, publishDetail);
        writeCharacterRecord(dir, index);
        for (const file of [speechFileName(index), speechLayerFileName(index)]) {
          const path = join(dir, file);
          if (existsSync(path)) renameSync(path, join(dir, previousFileName(file)));
        }
        const raw = JSON.parse(readFileSync(join(dir, 'status.json'), 'utf8'));
        writeStatus(dir, { ...raw, ...status, ...revisitPanel(status, 5, index) });
        return;
      }
      acceptNumberedRevision(current().slot, replacement, original);
    });
  }
}
