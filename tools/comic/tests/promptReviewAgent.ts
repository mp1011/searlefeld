import { writeFileSync } from 'node:fs';
import type { Codex } from '../codex';
import type { EditorJobs } from '../editor/jobs';
import { expect } from 'vitest';

/** Legacy image fixtures still model drawing; this models the new text-only preparation run. */
export function withPreparedPrompt(codex: Codex): Codex {
  return { ...codex, async runNonInteractive(dir, prompt, hooks) {
    if (prompt.startsWith('PREPARE IMAGE REQUEST ONLY.') && prompt.includes('You may NOT rewrite it.')) {
      const output = JSON.parse(/Write ONLY this JSON to (.+), with exactly these keys/.exec(prompt)![1]);
      const instruction = /Source user instruction:\n([\s\S]*?)\n\nWrite ONLY/.exec(prompt)![1];
      writeFileSync(output, JSON.stringify({ userInstruction: instruction === '(none)' ? '' : instruction, attach: [], unresolved: [] }));
      return { exitCode: 0, output: '' };
    }
    if (prompt.startsWith('PREPARE IMAGE REQUEST ONLY.')) {
      const output = JSON.parse(/Write ONLY the prepared request JSON to (.+) with this shape:/.exec(prompt)![1]);
      const template = JSON.parse(prompt.split('\n\n').find(s => s.startsWith('{"prompt"'))!);
      const inputs = JSON.parse(/Known image inputs \(inspect and complete this list\): (.+)/.exec(prompt)![1]);
      const instructions = prompt.split('Source instructions to resolve:\n')[1].split('\n\nWrite ONLY')[0];
      writeFileSync(output, JSON.stringify({ ...template, prompt: instructions, inputs }));
      return { exitCode: 0, output: '' };
    }
    if (prompt.startsWith('GENERATE REVIEWED IMAGE.')) {
      const request = JSON.parse(prompt.slice(prompt.indexOf('{\n')));
      // Template requests carry no paths in the prompt text; the fake agent gets them appended, as a real one sees them beside the prompt.
      if (request.attach) return codex.runNonInteractive(dir, `${request.prompt}\n\nATTACH: ${JSON.stringify(request.attach)}\nStore the result as a PNG in ${request.destination}.`, hooks);
      return codex.runNonInteractive(dir, request.prompt, hooks);
    }
    return codex.runNonInteractive(dir, prompt, hooks);
  } };
}

/** Explicitly submits the reviewed prompt for older render outcome tests. Gate tests use real action routes. */
export async function submitPreparedPrompt(jobs: EditorJobs, id: string): Promise<void> {
  await expect.poll(() => jobs.get(id).state).not.toBe('running');
  const job = jobs.get(id);
  if (job.state === 'awaiting_prompt_review') jobs.submitPromptReview(id, job.promptReview!.request.revision);
}

/** Path of the scene image attached to a template-based generation run (its first attached image). */
export const attachedScene = (prompt: string): string => JSON.parse(/ATTACH: (.+)/.exec(prompt)![1])[0].path;
