import { randomUUID } from 'node:crypto';
import { copyFileSync, existsSync, readFileSync, rmSync } from 'node:fs';
import { basename, extname, isAbsolute, join, relative, resolve } from 'node:path';
import sharp from 'sharp';
import type { Codex } from './codex';
import { reviewAndGenerate, readPending, type CliReviewContext } from './cliReview';
import { writeFileAtomic } from './fsutil';
import { modifyPrompt } from './mainMenu';

/** Written by the interactive session (or the comic-edit skill); consumed by the application, which owns review and generation. */
export const MODIFY_REQUEST_FILE = 'modify-request.json';
export const MODIFY_KEY = 'modify-00';

interface ModifyRequest { target: string; prompt: string; inputs: { path: string; role: string }[]; options: Record<string, string | number | boolean> }

/** Validates the session's fully specified request; the target must be an existing PNG inside the comic folder. */
export function parseModifyRequest(comicDir: string, text: string): ModifyRequest {
  let v: Record<string, unknown>;
  try { v = JSON.parse(text); } catch { throw new Error(`${MODIFY_REQUEST_FILE} is not valid JSON.`); }
  if (!v || typeof v.target !== 'string' || typeof v.prompt !== 'string' || !v.prompt.trim() || !Array.isArray(v.inputs)) {
    throw new Error(`${MODIFY_REQUEST_FILE} needs target, prompt and inputs.`);
  }
  const target = v.target.trim(), full = resolve(comicDir, target), rel = relative(comicDir, full);
  if (!target || isAbsolute(target) || rel.startsWith('..') || isAbsolute(rel) || rel.includes('/') || rel.includes(String.fromCharCode(92)) || extname(target).toLowerCase() !== '.png') {
    throw new Error('The target must be a PNG file directly inside the comic folder.');
  }
  if (!existsSync(full)) throw new Error(`The target ${target} does not exist; only existing images can be edited here.`);
  const options = (v.options ?? {}) as Record<string, string | number | boolean>;
  return { target: rel, prompt: v.prompt, inputs: v.inputs as ModifyRequest['inputs'], options };
}

/**
 * "Modify Finished Comic": an interactive session may edit text and *prepare* an image request, but never
 * generates. The prepared request goes through the same browser review; only explicit submission generates, and the
 * result replaces the target only after validation (the previous image is kept as `<name>.prev.png`).
 */
export async function modifyFinishedComic(ctx: CliReviewContext & { codex: Codex }): Promise<void> {
  const requestPath = join(ctx.comicDir, MODIFY_REQUEST_FILE);
  if (!readPending(ctx.comicDir, MODIFY_KEY) && !existsSync(requestPath)) {
    await ctx.codex.runInteractive(ctx.comicDir, modifyPrompt(ctx.comicDir));
  }
  const outcome = await reviewAndGenerate(ctx, async () => {
    if (!existsSync(requestPath)) return undefined;
    let request: ModifyRequest;
    try { request = parseModifyRequest(ctx.comicDir, readFileSync(requestPath, 'utf8')); }
    catch (e) { ctx.log(`${(e as Error).message} Nothing was generated.`); rmSync(requestPath, { force: true }); return undefined; }
    rmSync(requestPath, { force: true });
    return {
      key: MODIFY_KEY, title: `Edit of ${request.target}`, destination: join(ctx.comicDir, `${randomUUID()}.cli-modify.png`), instructions: '',
      inputs: request.inputs, temporaryInputs: [], contextFiles: ['panels.json', request.target], target: request.target,
      prepared: { prompt: request.prompt, options: request.options },
    };
  }, MODIFY_KEY);
  if (outcome.status !== 'generated') { ctx.log(outcome.status === 'cancelled' && outcome.message === 'Nothing to review.' ? 'No image change was requested; nothing was generated.' : outcome.message); return; }
  const pending = readPending(ctx.comicDir, MODIFY_KEY)!;
  const target = join(ctx.comicDir, pending.target!);
  const bytes = readFileSync(outcome.destination);
  try { const m = await sharp(bytes).metadata(); if (m.format !== 'png') throw new Error('not a PNG'); }
  catch (e) { rmSync(outcome.destination, { force: true }); ctx.log(`The generated image is not a usable PNG (${(e as Error).message}); existing artwork is unchanged and the review is still pending.`); return; }
  try { outcome.assertCurrent(); } catch (e) { ctx.log((e as Error).message); return; }
  const previous = target.replace(/\.png$/i, '.prev.png');
  copyFileSync(target, previous);
  writeFileAtomic(target, bytes);
  outcome.complete();
  ctx.log(`Replaced ${basename(target)}; the previous image is kept as ${basename(previous)}. Downstream stages are not rebuilt or re-approved.`);
}
