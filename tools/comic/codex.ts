import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync } from 'node:fs';
import { isAbsolute, join } from 'node:path';
import { createInterface } from 'node:readline';
import { writeFileAtomic } from './fsutil';

export interface CodexResult {
  exitCode: number;
  output: string;
  imageHandoff?: ImageHandoff;
}

type ImageHandoffReport =
  | { status: 'saved'; artifactPath: string; missingReferences?: string[] }
  | { status: 'save_failed'; artifactPath?: string }
  | { status: 'missing_attachment'; inputPath: string }
  | { status: 'tool_unavailable' | 'tool_failed' | 'unknown' };

export interface ImageHandoff {
  revision: string;
  method: 'agent-copy-local-png';
  /** Reported by Codex exec itself. */
  threadId?: string;
  /** Presence at the JSON handoff destination, observed by the launcher before application validation. */
  destinationPresent: boolean;
  /** Model-authored reply. The CLI does not expose a native image event here. */
  agentReport?: ImageHandoffReport;
}

const HANDOFF_PREFIX = 'COMIC_IMAGE_HANDOFF ';
export const imageHandoffInstructions = (reportMissingAttachment: boolean, allowMissingReferences = false) => [
  'Save only the PNG returned by this invocation. If the actual image-tool result identifies a saved local PNG (for example the built-in tool’s output_hint), copy that exact file to the JSON destination without re-encoding it. The JSON destination is the only path to write, even if the reviewed prompt contains a different path. Keep the source file. On Windows use a literal source path when copying.',
  'If there is no readable PNG at the exact path returned by the tool, stop. Do not guess a payload or filename, search directories, reconstruct a file from a preview, print image bytes, or call image generation again.',
  `End with one unformatted line beginning ${HANDOFF_PREFIX.trim()} followed by a JSON object. Use {"status":"saved","artifactPath":"<exact absolute path from the tool>"} after copying.${allowMissingReferences ? ' If the prompt mentions supplemental references that are absent from the supplied attachments, include their paths or descriptions as strings in the optional "missingReferences" array in the saved report.' : ''} Use {"status":"save_failed"} when the tool returned an image but the PNG could not be saved, including artifactPath only if the tool supplied that exact local PNG path.${reportMissingAttachment ? ' If you stopped before calling the tool because a required reference image is absent from the approved inputs, use {"status":"missing_attachment","inputPath":"<absolute path to the referenced image or folder>"}.' : ''} Use {"status":"tool_unavailable"} when the configured image tool is absent, {"status":"tool_failed"} only after an explicit image-tool error, and {"status":"unknown"} when the outcome cannot be established. Include no other fields, image data or credentials.`,
].join('\n\n');

function readAgentReport(text: string): ImageHandoffReport | undefined {
  const lastLine = text.trimEnd().split(/\r?\n/).at(-1);
  if (!lastLine || lastLine.length > 8192 || !lastLine.startsWith(HANDOFF_PREFIX)) return;
  try {
    const { status, artifactPath, inputPath, missingReferences } = JSON.parse(lastLine.slice(HANDOFF_PREFIX.length));
    const pngPath = typeof artifactPath === 'string' && artifactPath.length <= 1024 && isAbsolute(artifactPath)
      && !/[\x00-\x1f]/.test(artifactPath) && /\.png$/i.test(artifactPath) ? artifactPath : undefined;
    if (status === 'saved' && pngPath) {
      const missing = Array.isArray(missingReferences)
        ? missingReferences.filter((entry): entry is string => typeof entry === 'string' && entry.length <= 1024 && entry.trim() !== '' && !/[\x00-\x1f]/.test(entry))
        : [];
      return { status, artifactPath: pngPath, ...(missing.length ? { missingReferences: missing } : {}) };
    }
    if (status === 'save_failed') return pngPath ? { status, artifactPath: pngPath } : { status };
    if (status === 'missing_attachment' && typeof inputPath === 'string' && inputPath.length <= 1024
      && isAbsolute(inputPath) && !/[\x00-\x1f]/.test(inputPath)) {
      return { status, inputPath };
    }
    if (status === 'tool_unavailable' || status === 'tool_failed' || status === 'unknown') return { status };
  } catch { /* Malformed or absent reports provide no evidence. */ }
}

/** Older callers and injected Codex implementations may supply only the legacy result fields. */
export function reviewedImageFailure(result: CodexResult): string | undefined {
  const handoff = result.imageHandoff;
  if (!handoff) return;
  switch (handoff.agentReport?.status) {
    case 'missing_attachment': return `Generation stopped before the image tool ran. A required reference image was absent from the approved attachments. The prompt references ${handoff.agentReport.inputPath}. Add the intended image in Reference Images and submit a new review.`;
    case 'tool_unavailable': return 'The agent reported that the image tool is unavailable. Check that the configured Codex CLI session exposes its image capability.';
    case 'tool_failed': return 'The agent reported that the image tool failed. Check the configured Codex session for the tool error.';
    case 'save_failed': return handoff.agentReport.artifactPath
      ? 'The agent reported that it could not save the PNG. Check access to the returned artifact and the destination.'
      : 'The agent reported that it could not save the PNG. Check whether the configured tool returns a readable local PNG path.';
    case 'saved':
      if (!handoff.destinationPresent) return 'The agent reported a copy, but the requested destination is missing. Check whether Codex and the editor can access the same local files.';
      if (result.exitCode === 0) return;
      return `Codex exited with exit ${result.exitCode} after the agent reported a copy. Check the Codex session for the exit error.`;
    default:
      return `Codex exit ${result.exitCode}. ${handoff.destinationPresent ? '' : 'No image was saved to staging. '}The image outcome is unknown. Check the configured Codex session for an image-tool result and its exact saved path.`;
  }
}

/** Stage code depends on this interface so tests can stub the process launcher. */
export interface RunHooks {
  /** Called with each chunk of output as the process writes it. */
  onOutput?: (chunk: string) => void;
  /** Aborting force-kills the process (and its children). */
  signal?: AbortSignal;
  /** Image file this prompt writes; lets a wrapper apply the comic's generation rules to it. */
  generates?: string;
  /** Revision of the reviewed request being executed; the prompt is final and must not be rewritten or retried by wrappers. */
  reviewed?: string;
}

export interface Codex {
  /** `codex exec`: runs the prompt, waits for exit, returns the captured output. */
  runNonInteractive(comicDir: string, prompt: string, hooks?: RunHooks): Promise<CodexResult>;
  /** Hands over the terminal until the user exits Codex; returns its exit code. */
  runInteractive(comicDir: string, prompt: string): Promise<number>;
}

/** Writes the prompt to <comicDir>/logs/ so a run can be retraced. Returns the prompt file path. */
export function logPrompt(comicDir: string, prompt: string): string {
  const logs = join(comicDir, 'logs');
  mkdirSync(logs, { recursive: true });
  const n = String(readdirSync(logs).filter((f) => f.endsWith('.prompt.md')).length).padStart(3, '0');
  const path = join(logs, `${n}.prompt.md`);
  writeFileAtomic(path, prompt);
  return path;
}

function run(command: string, args: string[], opts: { input?: string; capture: boolean; hooks?: RunHooks; image?: { revision: string; destination: string } }): Promise<CodexResult> {
  return new Promise((resolve, reject) => {
    // codex is a .cmd shim on Windows, which spawn only accepts through a shell.
    const child = spawn(command, args, {
      shell: process.platform === 'win32',
      stdio: opts.capture ? ['pipe', 'pipe', 'pipe'] : 'inherit',
    });
    let output = '';
    const collect = (d: Buffer | string) => { output += d; opts.hooks?.onOutput?.(String(d)); };
    let threadId: string | undefined;
    let agentReport: ImageHandoffReport | undefined;
    if (opts.image && child.stdout) {
      createInterface({ input: child.stdout, crlfDelay: Infinity }).on('line', line => {
        // Only retain the thread ID and the approved fields in the final agent message.
        // Other event types may contain tool output, including credentials or media.
        try {
          const event = JSON.parse(line);
          if (event?.type === 'thread.started' && typeof event.thread_id === 'string' && /^[\da-f-]{36}$/i.test(event.thread_id)) {
            threadId = event.thread_id;
            collect(`Codex session ${threadId} started.\n`);
          }
          if (event?.type === 'item.completed' && event.item?.type === 'agent_message') {
            agentReport = typeof event.item.text === 'string' ? readAgentReport(event.item.text) : undefined;
          }
        } catch { /* This stream only provides evidence through recognized JSONL events. */ }
      });
      child.stderr?.resume();
    } else {
      child.stdout?.on('data', collect);
      child.stderr?.on('data', collect);
    }
    const kill = () => {
      if (child.pid === undefined) return;
      // The shell wrapper on Windows hides the real process, so kill the whole tree.
      if (process.platform === 'win32') spawn('taskkill', ['/pid', String(child.pid), '/T', '/F'], { stdio: 'ignore' });
      else child.kill('SIGKILL');
    };
    const signal = opts.hooks?.signal;
    if (signal?.aborted) kill(); else signal?.addEventListener('abort', kill, { once: true });
    child.on('error', reject);
    child.on('close', code => {
      signal?.removeEventListener('abort', kill);
      const exitCode = code ?? 1;
      if (!opts.image) { resolve({ exitCode, output }); return; }
      const imageHandoff: ImageHandoff = {
        revision: opts.image.revision, method: 'agent-copy-local-png', threadId,
        destinationPresent: existsSync(opts.image.destination), agentReport,
      };
      collect(`Reviewed image handoff ${JSON.stringify({ ...imageHandoff, exitCode })}\n`);
      resolve({ exitCode, output, imageHandoff });
    });
    if (opts.input !== undefined) {
      child.stdin?.on('error', (error: NodeJS.ErrnoException) => { if (error.code !== 'EPIPE') reject(error); });
      child.stdin?.end(opts.input);
    }
  });
}

export function createCodex(command = 'codex', baseArgs: string[] = []): Codex {
  return {
    async runNonInteractive(comicDir, prompt, hooks) {
      const promptPath = logPrompt(comicDir, prompt);
      const image = hooks?.reviewed && hooks.generates ? { revision: hooks.reviewed, destination: hooks.generates } : undefined;
      const result = await run(command, [...baseArgs, 'exec', '-C', comicDir, '-s', 'workspace-write', '--skip-git-repo-check', ...(image ? ['--json'] : []), '-'], { input: prompt, capture: true, hooks, image });
      try { writeFileAtomic(promptPath.replace('.prompt.md', '.output.txt'), result.output); }
      catch (error) {
        if (!image) throw error;
        const warning = 'Could not write the Codex output log. Check write access to the comic logs.\n';
        result.output += warning;
        hooks?.onOutput?.(warning);
      }
      return result;
    },
    async runInteractive(comicDir, prompt) {
      const promptPath = logPrompt(comicDir, prompt);
      // A short instruction avoids multi-line prompts having to survive shell quoting.
      const instruction = `"Read ${promptPath} and follow the instructions in it."`;
      return (await run(command, [...baseArgs, instruction], { capture: false })).exitCode;
    },
  };
}
