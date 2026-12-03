import { expect } from 'vitest';
import type { EditorJobs } from '../editor/jobs';
import { submitPreparedPrompt } from './promptReviewAgent';

/** Waits for a generation job to finish; submits a pending prompt review and accepts a held candidate so existing flows keep publishing. */
export async function settle(jobs: EditorJobs, id: string): Promise<void> {
  await submitPreparedPrompt(jobs, id);
  await expect.poll(() => jobs.get(id).state).not.toBe('running');
  if (jobs.get(id).state === 'awaiting_review') await jobs.accept(id);
  const held = jobs.get(id).generated;
  if (held && held.actual.width === held.expected.width && held.actual.height === held.expected.height) await jobs.settleGenerated(id, 'accept');
  expect(jobs.get(id).state).toBe('succeeded');
}

/** Waits for a reviewed generation to stop running and publishes a held generated image, so publish-on-generate assertions keep their meaning. */
export async function finishReview(jobs: EditorJobs, id: string): Promise<void> {
  await expect.poll(() => jobs.get(id).state).not.toBe('running');
  if (jobs.get(id).generated) await jobs.settleGenerated(id, 'accept');
  expect(jobs.get(id).state).toBe('succeeded');
}
