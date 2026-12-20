import { effectiveBackgroundName } from '../adjustedBackground';
import { randomUUID } from 'node:crypto';
import { copyFileSync, existsSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import sharp from 'sharp';
import { COMIC_SRC_DIR } from '../scaffold';
import { characterFileName } from '../stages/character';
import { imageSize } from '../stages/background_reference';
import { KEY_COLOR, KEY_COLOR_HEX, keyToAlpha, composite as compositeLayer } from '../stages/layers';
import { speechFileName, speechLayerFileName } from '../stages/speech';
import type { OnepassPlan } from './characterOnepass';
import { contextDigests } from './promptReview';
import { candidateTweakPrompt, seamBand } from './tweak';
import { panelRequestFields, renderImagePrompt } from './panelRequest';
import type { Job } from './jobs';

/**
 * `candidate`: character scene tweak; `speech`: speech-layer tweak; `region`: region edit pasted back mechanically;
 * `seams`: blend of a region border. Each is a separate reviewed image request on the held candidate.
 */
export type CandidateFlow = 'candidate' | 'speech' | 'region' | 'seams';
export const CANDIDATE_FLOWS: readonly string[] = ['candidate', 'speech', 'region', 'seams'];
export const isCandidateFlow = (flow?: string): flow is CandidateFlow => !!flow && CANDIDATE_FLOWS.includes(flow);

const temp = (dir: string, suffix: string) => join(dir, `${randomUUID()}.${suffix}.png`);
const lastOriginalPrompt = (job: Job) => (job.prompts ?? []).filter(p => p.label.startsWith('Prompt ')).at(-1)?.text;

/** Prepares the inputs of a speech, region or seam request (never starts generation). `target` is the held candidate's final file. */
export async function prepareCandidatePlan(root: string, job: Job, flow: Exclude<CandidateFlow, 'candidate'>, text: string, target: string): Promise<OnepassPlan> {
  const dir = join(root, COMIC_SRC_DIR, job.comic), i = job.panel! - 1;
  const relative = (path: string) => path.slice(dir.length + 1);
  const created: string[] = [];
  try {
    const watched = ['panels.json', 'status.json', relative(target)];
    const inputs: OnepassPlan['inputs'] = [];
    const destination = temp(dir, flow === 'seams' ? 'seams' : flow === 'region' ? 'region-edit' : 'speech-tweak');
    let prompt: string, request: OnepassPlan['request'];
    const editFields = async (operation: 'region' | 'seams', size: { width: number; height: number }, instruction: string) => ({
      ...panelRequestFields(dir, job.panel!, operation, 'image', instruction), imageWidth: size.width, imageHeight: size.height, region: job.region!, characters: [], comicRules: '',
    });
    if (flow === 'speech') {
      const layer = join(dirname(target), speechLayerFileName(i)), scene = join(dir, characterFileName(i)), guide = temp(dir, 'speech-guide');
      const size = await imageSize(layer);
      writeFileSync(guide, await sharp({ create: { width: size.width, height: size.height, channels: 3, background: KEY_COLOR } }).composite([{ input: layer }]).png().toBuffer());
      created.push(guide);
      inputs.push({ path: guide, role: `edit target: speech layer on flat ${KEY_COLOR_HEX} key colour` });
      if (existsSync(scene)) inputs.push({ path: scene, role: 'scene the speech layer is composited over (context only)' });
      watched.push(relative(layer), characterFileName(i));
      const note = ` The image contains only speech bubbles on a flat ${KEY_COLOR_HEX} (pure magenta) background; keep it that way, keep that colour out of the bubbles and text, and keep every line of text spelled exactly as it is unless the request says otherwise.`;
      prompt = candidateTweakPrompt(lastOriginalPrompt(job), guide, destination, text) + note;
    } else if (flow === 'region') {
      const published = join(dir, relative(target).split(/[\\/]/).at(-1)!), size = await imageSize(published), copy = temp(dir, 'region-input');
      copyFileSync(published, copy); created.push(copy);
      inputs.push({ path: copy, role: `edit target: published image; change only the region at x=${job.region!.x}, y=${job.region!.y}, ${job.region!.width}x${job.region!.height}` });
      watched.push(relative(published), effectiveBackgroundName(dir, i));
      const mask = temp(dir, 'region-mask'), r = job.region!;
      writeFileSync(mask, await sharp({ create: { width: size.width, height: size.height, channels: 3, background: '#000000' } }).composite([{ input: { create: { width: r.width, height: r.height, channels: 3, background: '#ffffff' } }, left: r.x, top: r.y }]).png().toBuffer());
      created.push(mask);
      inputs.push({ path: mask, role: 'region mask: white is the area to change, black must stay as it is' });
      request = await editFields('region', size, text); prompt = renderImagePrompt(request);
    } else {
      const size = await imageSize(target), copy = temp(dir, 'seams-input');
      copyFileSync(target, copy); created.push(copy);
      inputs.push({ path: copy, role: 'edit target: composited image; blend only the region border band' });
      request = await editFields('seams', size, ''); prompt = renderImagePrompt(request);
    }
    return { prompt, destination, temporaryInputs: created, inputs, context: contextDigests(dir, watched), ...(request ? { request, available: [] } : {}) };
  } catch (error) { for (const f of created) rmSync(f, { force: true }); throw error; }
}

const sameSize = (a: { width: number; height: number }, b: { width: number; height: number }, what: string) => {
  if (a.width !== b.width || a.height !== b.height) throw new Error(`${what} is ${b.width}x${b.height}, expected ${a.width}x${a.height}.`);
};

/** Turns a reviewed generation into the held candidate's next version. Any failure leaves the held files unchanged. */
export async function finishCandidate(root: string, job: Job, flow: CandidateFlow, target: string, destination: string, assertCurrent: () => void): Promise<void> {
  const dir = join(root, COMIC_SRC_DIR, job.comic), held = dirname(target);
  if (!existsSync(destination)) throw new Error('The agent did not write the adjusted image.');
  if (flow === 'candidate') {
    sameSize(await imageSize(target), await imageSize(destination), 'Tweaked image');
    assertCurrent();
    renameSync(destination, target);
    return;
  }
  const scratch: string[] = [];
  try {
    if (flow === 'speech') {
      const i = job.panel! - 1, layer = join(held, speechLayerFileName(i)), composite = join(held, speechFileName(i));
      sameSize(await imageSize(layer), await imageSize(destination), 'Tweaked image');
      const keyed = temp(held, 'keyed'), rebuilt = temp(held, 'composite');
      scratch.push(keyed, rebuilt);
      writeFileSync(keyed, await keyToAlpha(readFileSync(destination)));
      await compositeLayer(keyed, join(dir, characterFileName(i)), rebuilt);
      assertCurrent();
      renameSync(rebuilt, composite); renameSync(keyed, layer);
    } else if (flow === 'region') {
      const published = join(dir, target.slice(held.length + 1)), before = await imageSize(published);
      sameSize(before, await imageSize(destination), 'Tweaked image');
      const { x: left, y: top, width, height } = job.region!;
      // The script pastes the rectangle (no blending), so pixels outside it stay identical to the published image.
      const piece = await sharp(destination).extract({ left, top, width, height }).toBuffer();
      const out = temp(held, 'region'); scratch.push(out);
      writeFileSync(out, await sharp(published).composite([{ input: piece, left, top }]).png().toBuffer());
      assertCurrent();
      renameSync(out, target);
    } else {
      const before = await imageSize(target);
      sameSize(before, await imageSize(destination), 'Seam-fixed image');
      const pieces = await Promise.all(seamBand(job.region!, before).map(async r => ({ input: await sharp(destination).extract(r).toBuffer(), left: r.left, top: r.top })));
      const out = temp(held, 'seams'); scratch.push(out);
      writeFileSync(out, await sharp(target).composite(pieces).png().toBuffer());
      assertCurrent();
      renameSync(out, target);
    }
  } finally { for (const f of scratch) rmSync(f, { force: true }); }
}
