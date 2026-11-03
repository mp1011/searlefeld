import { expect } from 'vitest';
import type { EditorJobs } from '../editor/jobs';

/** Waits for a generation job to finish; accepts a held candidate so existing flows keep publishing. */
export async function settle(jobs: EditorJobs, id: string): Promise<void> {
  await expect.poll(() => jobs.get(id).state).not.toBe('running');
  if (jobs.get(id).state === 'awaiting_review') jobs.accept(id);
  expect(jobs.get(id).state).toBe('succeeded');
}
