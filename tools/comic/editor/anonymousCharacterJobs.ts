import { randomUUID } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import sharp from 'sharp';
import type { Codex } from '../codex';
import { generateReviewedImage } from '../reviewedImage';
import { anonymousScratchDirectory, anonymousSlot, assertAnonymousSlot, publishAnonymousPair } from './anonymousLibrary';
import { PanelError } from './panelEditor';

export interface AnonymousDraft { identifier: string; prompt: string; request: string }
export interface AnonymousJob extends AnonymousDraft {
  key: string;
  state: 'running' | 'succeeded' | 'failed';
  error?: string;
}

export class AnonymousCharacterJobs {
  private jobs = new Map<string, AnonymousJob>();
  private active = new Set<string>();

  constructor(readonly root: string, private codex: Codex) {}

  get(request: string): AnonymousJob | undefined {
    return this.jobs.get(request);
  }

  start(draft: AnonymousDraft, revision: string, confirmed: boolean): AnonymousJob {
    const current = anonymousSlot(this.root, draft.identifier);
    const { key } = current;
    if (!draft.prompt.trim()) throw new PanelError('Enter a generation prompt.', 400);
    if (!/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/.test(draft.request)) {
      throw new PanelError('The generation form expired. Submit the form again.', 400);
    }
    const previous = this.jobs.get(draft.request);
    if (previous) {
      if (previous.key === key && previous.prompt === draft.prompt) return previous;
      throw new PanelError('This form already started a generation. Submit the updated form again.', 409);
    }
    if (this.active.has(key)) throw new PanelError('Generation is already in progress for this identifier.', 409);
    if (current.revision !== revision || (current.revision && !confirmed)) {
      throw new PanelError(current.revision
        ? 'Review the current artwork and confirm overwrite to continue.'
        : 'The saved artwork changed. Review this form and submit again.', 409);
    }

    const job: AnonymousJob = { ...draft, key, state: 'running' };
    this.jobs.set(job.request, job);
    this.active.add(job.key);
    void this.generate(job, revision).then(() => {
      job.state = 'succeeded';
    }).catch(error => {
      job.state = 'failed';
      job.error = (error as Error).message;
    }).finally(() => this.active.delete(job.key));
    return job;
  }

  private async generate(job: AnonymousJob, revision: string): Promise<void> {
    const work = mkdtempSync(join(anonymousScratchDirectory(this.root), 'anonymous-'));
    const standing = join(work, 'stand.png');
    const sitting = join(work, 'sit.png');
    const assertCurrent = () => assertAnonymousSlot(this.root, job.key, revision);
    const style = 'Use a polished inked 2D comic style with a warm, muted palette. Frame the complete figure from head to shoes, with clear space around it. Use true transparency outside the figure and through gaps. Omit scenery, props used solely as supports, other people, dialogue and text.';
    const identity = [{ path: standing, role: 'identity reference for the same character, body proportions, clothing, colors and line work' }];
    const render = async (destination: string, prompt: string, inputs: typeof identity) => {
      assertCurrent();
      await generateReviewedImage(work, {
        revision: randomUUID(), prompt, inputs, options: { transparent_background: true }, destination, unresolved: [],
      }, (text, hooks) => this.codex.runNonInteractive(work, text, hooks), assertCurrent, 'direct');
      const bytes = readFileSync(destination);
      const image = sharp(bytes);
      const { hasAlpha } = await image.metadata();
      const { channels } = await image.stats();
      const alpha = channels.at(-1);
      if (!hasAlpha || alpha?.min !== 0 || alpha.max === 0) {
        throw new Error('Each generated PNG must contain visible artwork and transparent pixels.');
      }
      return bytes;
    };
    try {
      const stand = await render(standing, [
        'Draw a single anonymous background character in a natural standing pose at a three-quarter angle.',
        style, job.prompt,
      ].join('\n\n'), []);
      const sit = await render(sitting, [
        'Image 1 is the standing identity reference. Draw the same character in a natural sitting pose with bent knees and feet visible. Keep the face, hairstyle, apparent age, body proportions, clothing, accessories, palette, viewing angle and scale of Image 1.',
        style, job.prompt,
      ].join('\n\n'), identity);
      publishAnonymousPair(this.root, job.key, revision, { stand, sit });
    } finally {
      // A cleanup failure after publication must not turn a successful save into a failed job.
      try { rmSync(work, { recursive: true, force: true }); } catch { /* The scratch directory can be removed later. */ }
    }
  }
}
