import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, rmSync } from 'node:fs';
import { basename, join, resolve } from 'node:path';
import type { Codex } from '../codex';
import { fileDigest, writeFileAtomic } from '../fsutil';
import { readGenerationRules, rulesBlock } from '../generationRules';
import { loadPanels } from '../panels';
import { generateReviewedImage, MAX_REFERENCE_IMAGES } from '../reviewedImage';
import { COMIC_SRC_DIR } from '../scaffold';
import { characterFileName } from '../stages/character';
import { characterReference } from '../stages/character_references';
import { panelRect, readComicLayout, type Rect } from '../stages/stitch';
import { readStatus } from '../status';
import { validScene } from '../uiCharacter';
import { confined, confinedFile } from './app';
import { publishOverlayDetail } from './fullDetailPublish';
import { compositeOverlay, OVERLAY_STYLES, type OverlayStyle } from './overlayComposite';
import { PanelError } from './panelEditor';
import { assertPromptCurrent, preparedPrompt, reviewContents, type PreparedPrompt } from './promptReview';
import { addTextReferences, REFERENCE_ROOT } from './referenceChoice';
import { secondaryReferences } from './secondaryReferences';
import { characterImageSize } from './speechPositions';

export const overlayUrl = (comic: string, panel: number) => `/comics/${encodeURIComponent(comic)}/overlays?panel=${panel}`;
const indexFile = (panel: number) => `logs/overlays/panel-${panel}.json`;
export const overlayPreviewFile = (id: string) => `logs/overlays/${id}-preview.png`;

interface Placement { rect: Rect; style: OverlayStyle }
interface Preview { id: string; basis: string; digest: string }
export interface OverlayDraft extends Placement {
  version: string;
  instructions: string;
  request: PreparedPrompt;
  state: 'review' | 'running' | 'candidate' | 'failed';
  preview?: Preview;
  error?: string;
}

export function overlayPanel(root: string, comic: string, panel: number) {
  if (!comic || /[\\/:\0]/.test(comic) || comic === '.' || comic === '..') throw new PanelError('Comic not found.', 404);
  const dir = confined(join(root, COMIC_SRC_DIR), comic);
  if (!dir || !Number.isSafeInteger(panel) || panel < 1) throw new PanelError('Panel not found.', 404);
  const panelsFile = confinedFile(dir, 'panels.json');
  if (!panelsFile || !confinedFile(dir, 'status.json')) throw new PanelError('Comic not found.', 404);
  const { panels, title } = loadPanels(readFileSync(panelsFile, 'utf8'));
  const index = panel - 1;
  if (!panels[index]) throw new PanelError('Panel not found.', 404);
  const name = characterFileName(index);
  const image = confinedFile(dir, name);
  if (!image || !readStatus(dir).accepted?.['5']?.includes(index) || !validScene(dir, index)) {
    throw new PanelError('Approve Panel Detail before adding overlays.', 409);
  }
  const size = characterImageSize(dir, index);
  if (!size) throw new PanelError('Panel Detail must be a readable PNG.', 409);
  const layout = readComicLayout(dir, panels);
  const geometry = [layout.width, layout.height, panelRect(layout.panels[index])];
  const overlayCharacter = panels[index].characters.find(c => c.overlayOnly && c.character.trim())?.character.trim();
  return { dir, image, name, size, basis: JSON.stringify([fileDigest(image), size, geometry]), title, count: panels.length, overlayCharacter };
}

type PanelArtwork = ReturnType<typeof overlayPanel>;

const overlayExpressionRole = 'Expression sheet for overlay character: ';

function expressionSheet(root: string, name: string): string | undefined {
  const isExpressionSheet = (file: string) => /(?:^|[-_ ])expressions?(?=[-_. ])/i.test(basename(file));
  const reference = characterReference(name);
  const registered = reference?.expressions ?? (reference && isExpressionSheet(reference.sheet) ? reference.sheet : undefined);
  return registered ? resolve(root, REFERENCE_ROOT, registered)
    : secondaryReferences(root, name).find(({ path }) => isExpressionSheet(path))?.path;
}

function placement(form: URLSearchParams, { width, height }: PanelArtwork['size']): Placement {
  const read = (field: string) => /^\d+$/.test(form.get(field) ?? '') ? Number(form.get(field)) : NaN;
  const rect = { left: read('x'), top: read('y'), width: read('width'), height: read('height') };
  if (!Object.values(rect).every(Number.isSafeInteger) || rect.width < 1 || rect.height < 1
    || rect.left + rect.width > width || rect.top + rect.height > height) {
    throw new PanelError('Draw a rectangle within the panel.', 422);
  }
  const style = form.get('style');
  if (style !== 'bordered' && style !== 'faded') throw new PanelError('Choose a composite style.', 422);
  return { rect, style };
}

const save = (dir: string, panel: number, draft: OverlayDraft) => writeFileAtomic(join(dir, indexFile(panel)), JSON.stringify(draft, null, 2) + '\n');

function removeFiles(draft: OverlayDraft, dir: string): void {
  // The finished art is already saved before scratch cleanup. Cleanup cannot invalidate it.
  for (const file of [draft.request.destination, draft.preview && join(dir, overlayPreviewFile(draft.preview.id))]) {
    if (file) try { rmSync(file, { force: true }); } catch { /* A scratch file can be removed later. */ }
  }
}

export class OverlayJobs {
  private running = new Set<string>();
  constructor(readonly root: string, private codex: Codex) {}

  read(dir: string, panel: number): OverlayDraft | undefined {
    const path = join(dir, indexFile(panel));
    if (!existsSync(path)) return;
    const draft = JSON.parse(readFileSync(path, 'utf8')) as OverlayDraft;
    if (draft.state === 'running' && !this.running.has(path)) {
      return { ...draft, state: 'failed', error: 'Generation was interrupted. Review the prompt and try again.' };
    }
    return draft;
  }

  prepare(art: PanelArtwork, panel: number, form: URLSearchParams, old?: OverlayDraft): void {
    const { dir, size, overlayCharacter } = art;
    const config = placement(form, size);
    const instructions = form.get('instructions')?.trim() ?? '';
    if (!instructions) throw new PanelError('Enter a prompt for the overlay.', 422);
    const rules = readGenerationRules(dir);
    const inputs: { path: string; role: string }[] = [];
    if (overlayCharacter) {
      const path = expressionSheet(this.root, overlayCharacter);
      if (path) inputs.push({ path: resolve(path), role: overlayExpressionRole + overlayCharacter });
    }
    addTextReferences(this.root, dir, inputs, instructions, 'user instruction');
    addTextReferences(this.root, dir, inputs, rules, 'comic rules');
    for (const input of old?.request.inputs ?? []) {
      if (!input.role.startsWith(overlayExpressionRole) && !inputs.some(({ path }) => path === input.path)) inputs.push(input);
    }
    mkdirSync(join(dir, 'logs/overlays'), { recursive: true });
    const destination = join(dir, 'logs/overlays', `${randomUUID()}-overlay.png`);
    const { width, height } = config.rect;
    const prompt = [
      `Draw a standalone ${width}:${height} image for a ${OVERLAY_STYLES[config.style].toLowerCase()} comic overlay. Draw only the requested subject and any requested backdrop. Do not draw a frame, a comic panel, speech, or lettering.`,
      config.style === 'faded' ? 'Keep important details near the center, with room around them for feathering. Use true transparency around an isolated subject. The editor adds the soft halo.' : 'Compose the image to fill the rectangle. The editor draws the border.',
      instructions,
    ].join('\n\n') + (rules ? rulesBlock(rules) : '');
    const request = preparedPrompt(this.root, dir, { prompt, inputs, options: { transparent_background: config.style === 'faded' }, destination, unresolved: [] }, destination, true);
    save(dir, panel, { ...config, instructions, request, version: randomUUID(), state: 'review' });
    if (old) removeFiles(old, dir);
  }

  review(comic: string, dir: string, panel: number, draft: OverlayDraft, form: URLSearchParams, submit: boolean): void {
    if (draft.state !== 'review' && draft.state !== 'failed') throw new PanelError('Reopen the current review.', 409);
    const paths = form.getAll('path'), roles = form.getAll('role');
    if (paths.length !== roles.length) throw new PanelError('Every reference image needs a role.', 422);
    let options: unknown;
    try { options = JSON.parse(form.get('options') ?? '{}'); } catch { throw new PanelError('Generation options must be valid JSON.', 422); }
    const inputs = paths.map((path, i) => ({ path: path.trim(), role: roles[i].trim() })).filter(({ path, role }) => path || role);
    if (inputs.length > MAX_REFERENCE_IMAGES) throw new PanelError(`Use at most ${MAX_REFERENCE_IMAGES} reference images.`, 422);
    const edited = preparedPrompt(this.root, dir, {
      prompt: form.get('prompt'), inputs, options, destination: draft.request.destination,
      unresolved: (form.get('unresolved') ?? '').split(/\r?\n/).map(value => value.trim()).filter(Boolean),
    }, draft.request.destination, true);
    if (!submit || reviewContents(edited) !== reviewContents(draft.request)) {
      save(dir, panel, { ...draft, request: edited, version: randomUUID(), state: 'review', error: undefined });
      return;
    }
    assertPromptCurrent(this.root, dir, edited);
    const running: OverlayDraft = { ...draft, request: edited, state: 'running', error: undefined };
    const key = join(dir, indexFile(panel));
    save(dir, panel, running);
    this.running.add(key);
    const current = () => {
      if (this.read(dir, panel)?.version !== running.version) throw new Error('The overlay draft changed.');
      assertPromptCurrent(this.root, dir, edited);
    };
    void generateReviewedImage(dir, edited, (prompt, hooks) => this.codex.runNonInteractive(dir, prompt, hooks), current, 'direct')
      .then(async () => {
        const candidate: OverlayDraft = { ...running, version: randomUUID(), state: 'candidate' };
        save(dir, panel, candidate);
        try { await this.preview(comic, panel, overlayPanel(this.root, comic, panel), candidate); }
        catch { /* The portrait can still be positioned and previewed on the latest panel. */ }
      })
      .catch(error => save(dir, panel, { ...running, version: randomUUID(), state: 'failed', error: (error as Error).message }))
      .finally(() => this.running.delete(key))
      .catch(() => { /* A failed status write is treated as an interrupted generation on reopening. */ });
  }

  discard(dir: string, panel: number, draft: OverlayDraft): void {
    rmSync(join(dir, indexFile(panel)), { force: true });
    removeFiles(draft, dir);
  }

  async preview(comic: string, panel: number, art: PanelArtwork, draft: OverlayDraft, { rect, style }: Placement = draft): Promise<void> {
    const bytes = await compositeOverlay(readFileSync(art.image), readFileSync(draft.request.destination), rect, style);
    if (overlayPanel(this.root, comic, panel).basis !== art.basis || this.read(art.dir, panel)?.version !== draft.version) {
      throw new PanelError('The panel or overlay changed. Reopen the preview.', 409);
    }
    const id = randomUUID();
    const file = join(art.dir, overlayPreviewFile(id));
    writeFileAtomic(file, bytes);
    try {
      save(art.dir, panel, { ...draft, rect, style, version: randomUUID(), preview: { id, basis: art.basis, digest: fileDigest(file) } });
    } catch (error) {
      rmSync(file, { force: true });
      throw error;
    }
    if (draft.preview) rmSync(join(art.dir, overlayPreviewFile(draft.preview.id)), { force: true });
  }

  async apply(comic: string, panel: number, art: PanelArtwork, draft: OverlayDraft, form: URLSearchParams): Promise<void> {
    const config = placement(form, art.size);
    const preview = draft.preview;
    if (!preview || config.style !== draft.style || JSON.stringify(config.rect) !== JSON.stringify(draft.rect)) {
      throw new PanelError('Preview the updated placement before applying it.', 409);
    }
    const path = join(art.dir, overlayPreviewFile(preview.id));
    const current = () => {
      if (this.read(art.dir, panel)?.version !== draft.version || overlayPanel(this.root, comic, panel).basis !== preview.basis
        || !existsSync(path) || fileDigest(path) !== preview.digest) {
        throw new PanelError('The panel or preview changed. Preview the overlay again before applying.', 409);
      }
    };
    current();
    await publishOverlayDetail(art.dir, panel - 1, readFileSync(path), indexFile(panel), current);
    removeFiles(draft, art.dir);
  }

  async action(comic: string, panel: number, art: PanelArtwork, action: string, form: URLSearchParams): Promise<void> {
    const draft = this.read(art.dir, panel);
    if (draft?.state === 'running') throw new PanelError('Wait for the overlay image to finish generating.', 409);
    if (action === 'prepare' && !draft) return this.prepare(art, panel, form);
    const promptAction = action === 'save' || action === 'submit' || action === 'cancel';
    const matches = promptAction ? draft?.request.revision === form.get('revision') : draft?.version === form.get('version');
    if (!draft || !matches) {
      throw new PanelError('This overlay draft changed. Reopen it and try again.', 409);
    }
    if (action === 'cancel' || action === 'discard') return this.discard(art.dir, panel, draft);
    if (action === 'save' || action === 'submit') return this.review(comic, art.dir, panel, draft, form, action === 'submit');
    if (draft.state === 'candidate') {
      if (action === 'prepare') return this.prepare(art, panel, form, draft);
      if (action === 'preview') return this.preview(comic, panel, art, draft, placement(form, art.size));
      if (action === 'apply') return this.apply(comic, panel, art, draft, form);
    }
    throw new PanelError('This action is unavailable for the current overlay.', 409);
  }
}
