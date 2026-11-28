import { writeFileSync } from 'node:fs';

export interface RecordedRequest { prompt: string; inputs: { path: string; role: string }[]; options: unknown; destination: string }

/**
 * Recording launcher for prompt-review flows: a preparation run echoes the source instructions and known inputs as the
 * prepared request (never generating); a generation run records the exact submitted request and writes `image()`.
 */
export function reviewCodex(image: () => Promise<Buffer>, state: { fail?: boolean } = {}) {
  const prepared: string[] = [], generated: RecordedRequest[] = [];
  const codex = { runInteractive: async () => { throw new Error('interactive'); }, runNonInteractive: async (_: string, prompt: string) => {
    if (prompt.startsWith('PREPARE IMAGE REQUEST ONLY.') && prompt.includes('You may NOT rewrite it.')) {
      // Template preparation: echo the source instruction back, as a real agent with nothing to resolve would.
      prepared.push(prompt);
      const output = JSON.parse(/Write ONLY this JSON to (.+), with exactly these keys/.exec(prompt)![1]);
      const instruction = /Source user instruction:\n([\s\S]*?)\n\nWrite ONLY/.exec(prompt)![1];
      writeFileSync(output, JSON.stringify({ userInstruction: instruction === '(none)' ? '' : instruction, attach: [], unresolved: [] }));
      return { exitCode: 0, output: '' };
    }
    if (prompt.startsWith('PREPARE IMAGE REQUEST ONLY.')) {
      prepared.push(prompt);
      const output = JSON.parse(/Write ONLY the prepared request JSON to (.+) with this shape:/.exec(prompt)![1]);
      const template = JSON.parse(prompt.split('\n\n').find(s => s.startsWith('{"prompt"'))!);
      const inputs = JSON.parse(/Known image inputs \(inspect and complete this list\): (.+)/.exec(prompt)![1]);
      writeFileSync(output, JSON.stringify({ ...template, prompt: prompt.split('Source instructions to resolve:\n')[1].split('\n\nWrite ONLY')[0], inputs }));
      return { exitCode: 0, output: '' };
    }
    if (!/^GENERATE (?:(?:REVIEWED|BASIC) )?IMAGE\./.test(prompt)) throw new Error(`Unexpected agent call: ${prompt.slice(0, 80)}`);
    const parsed = JSON.parse(prompt.slice(prompt.indexOf('{\n'))) as RecordedRequest & { attach?: RecordedRequest['inputs'] };
    // Template requests list their images under `attach`; record them as `inputs` so both shapes compare alike.
    const request: RecordedRequest = { prompt: parsed.prompt, inputs: parsed.attach ?? parsed.inputs, options: parsed.options, destination: parsed.destination };
    generated.push(request);
    if (state.fail) return { exitCode: 1, output: 'boom' };
    writeFileSync(request.destination, await image());
    return { exitCode: 0, output: '' };
  } };
  return { codex, prepared, generated };
}
