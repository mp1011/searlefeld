import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import sharp from 'sharp';
import { vi } from 'vitest';
import type { Codex, RunHooks } from '../codex';

export interface Generation { prompt: string; hooks?: RunHooks; request: { prompt: string; inputs: { path: string; role: string }[]; options: unknown; destination: string } }

/**
 * Recording Codex for the CLI review lifecycle: answers preparation prompts with a request built from the known
 * inputs, and generation prompts by calling `image(destination, request)`. Anything else is recorded as `other`.
 */
export function reviewCodex(image: (destination: string, request: Generation['request']) => Buffer | Promise<Buffer>) {
  const log = { prepare: [] as string[], generate: [] as Generation[], other: [] as string[] };
  const png = () => sharp({ create: { width: 4, height: 4, channels: 3, background: { r: 1, g: 2, b: 3 } } }).png().toBuffer();
  const codex: Codex = {
    runInteractive: vi.fn(async () => { throw new Error('unexpected interactive run'); }),
    runNonInteractive: vi.fn(async (_dir: string, prompt: string, hooks?: RunHooks) => {
      if (prompt.startsWith('PREPARE IMAGE REQUEST ONLY')) {
        if (hooks?.generates) throw new Error('preparation must not declare an image output');
        log.prepare.push(prompt);
        const output = JSON.parse(/Write ONLY this JSON to ("[^\n]+"), with exactly these keys/.exec(prompt)![1]) as string;
        const inputs = JSON.parse(/Attached images \(already decided\): (\[.*\])/.exec(prompt)![1]) as { path: string; role: string }[];
        const instruction = /Source user instruction:\n([^\n]*)/.exec(prompt)![1];
        for (const input of inputs) if (!existsSync(input.path)) { mkdirSync(dirname(input.path), { recursive: true }); writeFileSync(input.path, await png()); }
        writeFileSync(output, JSON.stringify({ userInstruction: instruction === '(none)' ? '' : instruction, attach: [], unresolved: [] }));
        return { exitCode: 0, output: '' };
      }
      if (prompt.startsWith('GENERATE REVIEWED IMAGE')) {
        const parsed = JSON.parse(prompt.slice(prompt.indexOf('{\n'))) as Generation['request'] & { attach?: Generation['request']['inputs'] };
        // Template requests list their images under `attach`; record them as `inputs` so both shapes compare alike.
        const request: Generation['request'] = { prompt: parsed.prompt, inputs: parsed.attach ?? parsed.inputs, options: parsed.options, destination: parsed.destination };
        log.generate.push({ prompt, hooks, request });
        writeFileSync(request.destination, await image(request.destination, request));
        return { exitCode: 0, output: '' };
      }
      log.other.push(prompt);
      return { exitCode: 0, output: 'STYLE: PASS' };
    }),
  };
  return { codex, log };
}
