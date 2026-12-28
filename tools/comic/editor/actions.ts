import { routeBackgroundSet } from './backgroundSet';
import { confined, routeEditor, renderComicWithJob, type EditorResponse } from './app';
import { page, escape } from './views';
import type { EditorJobs, Job } from './jobs';
import { isCandidateFlow } from './candidateReview';
import { progressView, jobPanelSection, candidateUrl, isPanelJob } from './progressView';
import { chooseReference } from './referenceChoice';
import { missingReferenceWarning, panelPrompt } from './characterPromptReview';
import { saveSpeechPositions } from './speechPositions';
import { layerSplitterView, parseSplitRequest } from './layerSplitterView';
import { layerJobView } from './layerJobs';
import { floorScaleView, saveScale, scaleFromForm, MEASURE_BASE, measureLink } from './floorScale';
import { estimateJobView } from './floorEstimate';
import { characterSizesView, characterSizeJobView, saveSecondarySize, SIZES_BASE } from './characterSizes';
import { deleteLayer, listLayers, updateLayer } from './layerStore';
import { confirmDeleteView } from './layerListView';
import { acceptBackgroundImage, approvePanel, BACKGROUND_ADJUST_VIEW, editorStageForNavigation, PanelError, saveOverlayCharacters, savePanel } from './panelEditor';
import { advanceStage, returnToStage } from '../navigation';
import { applyCrop, previewCrop } from './backgroundCrop';
import { applyLayers, previewLayers } from './backgroundLayers';
import { acceptCharacterImage, acceptCharacters, returnToRender, saveLayerOrder } from './characterStore';
import { characterSlug } from './characterMain';
import { acceptPanelCharacterImage } from './characterPanelImage';
import { routeRepositionAction } from './characterReposition';
import { routeMeasureAction } from './characterMeasure';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { loadPanels } from '../panels';
import { COMIC_SRC_DIR } from '../scaffold';
import { ratioWarning } from './panelCrop';
import { promptReviewView } from './promptReview';
import { cancelCliReview, cliReviewView, saveCliReview } from '../cliReview';
import { routeFullDetailSelection } from './fullDetailSelection';
import { routePoseEditor } from './poseEditor';
import { routePanelPlacement } from './panelPlacement';
import { routeAnonymousCharacters } from './anonymousCharacters';
import { routeImageModification } from './imageModification';
import { routeCarosel } from './carosel';
import { routeOverlays } from './overlayView';
import { overlayUrl } from './overlayJobs';

export async function routeEditorRequest(jobs: EditorJobs, method: string, path: string, body = ''): Promise<EditorResponse> {
  const overlays = routeOverlays(jobs.overlays, method, path, body);
  if (overlays) return overlays;
  return routeCarosel(jobs.root, method, path, body)
    ?? routeBackgroundSet(jobs.root, method, path, body, jobs.imageRevisions) ?? routeImageModification(jobs.imageRevisions, method, path, body)
    ?? await routePoseEditor(jobs.root, jobs.codex, method, path, body)
    ?? await routePanelPlacement(jobs.root, method, path, body)
    ?? await routeFullDetailSelection(jobs, method, path, body)
    ?? await routeCropAction(jobs, method, path, body)
    ?? routeActions(jobs, method, path, body);
}

const jobStage = (job: Job): number => job.kind === 'sketch' ? job.stage ?? 4 : job.kind === 'speech' ? 6 : job.kind === 'character' ? 5 : 4;
/** The character's edit page (opens at its current phase), or the panel's Character stage when the character is unknown. */
function characterLocation(root: string, comic: string, panel: number, character: number): string {
  const base = `/comics/${encodeURIComponent(comic)}?panel=${panel}&stage=5`;
  try {
    const dir = join(root, COMIC_SRC_DIR, comic);
    const c = loadPanels(readFileSync(join(dir, 'panels.json'), 'utf8')).panels[panel - 1]?.characters[character];
    return c ? `${base}&character=${encodeURIComponent(characterSlug(c.character))}` : base;
  } catch { return base; }
}
const editorLocation = (job: Job, root?: string): string =>
  job.kind === 'stitch' || job.kind === 'full-background' || job.kind === 'full-detail' ? `/comics/${encodeURIComponent(job.comic)}?panel=0&stage=7`
    : job.kind === 'character' && root !== undefined && (job.onepass || job.extract || job.tweakImage) && job.panel
    ? characterLocation(root, job.comic, job.panel, (job.onepass ?? job.extract ?? job.tweakImage)!.character)
    : `/comics/${encodeURIComponent(job.comic)}${job.kind !== 'panels' ? `?panel=${job.panel}&stage=${jobStage(job)}` : ''}`;

/** Manual background crop (async: it renders with sharp). Undefined when the request is not a crop POST. */
export async function routeCropAction(jobs: EditorJobs, method: string, rawPath: string, body = ''): Promise<EditorResponse | undefined> {
  const path = rawPath.split('?')[0];
  const panelAccept = /^\/comics\/([^/]+)\/character-panel-image-accept$/.exec(path);
  const jobAccept = /^\/jobs\/([^/]+)\/accept$/.exec(path);
  if (method === 'POST' && (panelAccept || jobAccept)) {
    try {
      let location: string;
      if (panelAccept) {
        const name = decodeURIComponent(panelAccept[1]);
        if (jobs.list().some(job => job.comic === name && ['running', 'awaiting_review', 'awaiting_prompt_review'].includes(job.state))) throw new PanelError('Wait for the current generation or review to finish.', 409);
        const panel = await acceptPanelCharacterImage(jobs.root, name, Number(new URLSearchParams(body).get('panel')));
        location = `/comics/${encodeURIComponent(name)}?panel=${panel}&stage=5`;
      } else {
        location = editorLocation(await jobs.accept(decodeURIComponent(jobAccept![1])), jobs.root);
      }
      return { status: 303, type: 'text/plain', body: '', location };
    } catch (error) {
      return { status: error instanceof PanelError ? error.status : 400, type: 'text/plain; charset=utf-8', body: (error as Error).message };
    }
  }
  const repositioned = await routeRepositionAction(jobs, method, rawPath, body);
  if (repositioned) return repositioned;
  const measured = await routeMeasureAction(jobs, method, rawPath, body);
  if (measured) return measured;
  const generatedAction = /^\/jobs\/([^/]+)\/generated\/(accept|resize|crop|discard)$/.exec(rawPath.split('?')[0]);
  if (method === 'POST' && generatedAction) {
    try {
      const job = await jobs.settleGenerated(decodeURIComponent(generatedAction[1]), generatedAction[2] as 'accept' | 'resize' | 'crop' | 'discard', new URLSearchParams(body));
      return { status: 303, type: 'text/plain', body: '', location: editorLocation(job, jobs.root) };
    } catch (error) {
      return { status: error instanceof PanelError ? error.status : 400, type: 'text/plain; charset=utf-8', body: (error as Error).message };
    }
  }
  const sizeFix = /^\/comics\/([^/]+)\/character-size-fix$/.exec(rawPath.split('?')[0]);
  if (method === 'POST' && sizeFix) {
    try {
      const choice = new URLSearchParams(body).get('choice');
      if (choice !== 'resize' && choice !== 'accept') throw new PanelError('Choose resize or accept.', 400);
      const job = await jobs.resolveSizeMismatch(decodeURIComponent(sizeFix[1]), choice);
      return { status: 303, type: 'text/plain', body: '', location: editorLocation(job, jobs.root) };
    } catch (error) {
      return { status: error instanceof PanelError ? error.status : 400, type: 'text/plain; charset=utf-8', body: (error as Error).message };
    }
  }
  const match = /^\/comics\/([^/]+)\/crop$/.exec(rawPath.split('?')[0]);
  const previewMatch = /^\/comics\/([^/]+)\/crop-preview$/.exec(rawPath.split('?')[0]);
  if (method === 'GET' && previewMatch) {
    try {
      const query = new URL(rawPath, 'http://local').searchParams;
      return { status: 200, type: 'image/png', body: await previewCrop(jobs.root, decodeURIComponent(previewMatch[1]), query) };
    } catch (error) {
      return { status: error instanceof PanelError ? error.status : 400, type: 'text/plain; charset=utf-8', body: (error as Error).message };
    }
  }
  const layersPreview = /^\/comics\/([^/]+)\/layers-preview$/.exec(rawPath.split('?')[0]);
  if (method === 'GET' && layersPreview) {
    try {
      return { status: 200, type: 'image/png', body: await previewLayers(jobs.root, decodeURIComponent(layersPreview[1]), new URL(rawPath, 'http://local').searchParams) };
    } catch (error) {
      return { status: error instanceof PanelError ? error.status : 400, type: 'text/plain; charset=utf-8', body: (error as Error).message };
    }
  }
  const layersSave = /^\/comics\/([^/]+)\/layers$/.exec(rawPath.split('?')[0]);
  if (method === 'POST' && layersSave) {
    const name = decodeURIComponent(layersSave[1]);
    try {
      if (jobs.list().some(job => job.comic === name && (job.state === 'running' || job.state === 'awaiting_review' || job.state === 'awaiting_prompt_review'))) throw new PanelError('Wait for the current generation or review to finish.', 409);
      const panel = await applyLayers(jobs.root, name, new URLSearchParams(body));
      return { status: 303, type: 'text/plain', body: '', location: `/comics/${encodeURIComponent(name)}?panel=${panel}&stage=4` };
    } catch (error) {
      const status = error instanceof PanelError ? error.status : 409;
      return { status, type: 'text/html; charset=utf-8', body: page('Cannot apply layer blur', `<p role="alert">${escape((error as Error).message)}</p><p>Nothing was changed. Use Back to adjust the blur.</p>`) };
    }
  }
  if (method !== 'POST' || !match) return undefined;
  const name = decodeURIComponent(match[1]);
  try {
    if (jobs.list().some(job => job.comic === name && (job.state === 'running' || job.state === 'awaiting_review' || job.state === 'awaiting_prompt_review'))) throw new PanelError('Wait for the current generation or review to finish.', 409);
    const panel = await applyCrop(jobs.root, name, new URLSearchParams(body));
    return { status: 303, type: 'text/plain', body: '', location: `/comics/${encodeURIComponent(name)}?panel=${panel}&stage=4` };
  } catch (error) {
    const status = error instanceof PanelError ? error.status : 409;
    return { status, type: 'text/html; charset=utf-8', body: page('Cannot apply crop', `<p role="alert">${escape((error as Error).message)}</p><p>Nothing was changed. Use Back to adjust the crop.</p>`) };
  }
}

/** GET only observes state; every mutation uses POST followed by a redirect. */
export function routeActions(jobs: EditorJobs, method: string, rawPath: string, body = ''): EditorResponse {
  const html = (status: number, title: string, content: string): EditorResponse => ({ status, type: 'text/html; charset=utf-8', body: page(title, content) });
  const redirect = (location: string): EditorResponse => ({ status: 303, type: 'text/plain', body: '', location });
  const path = rawPath.split('?')[0];
  try {
    const anonymous = routeAnonymousCharacters(jobs.anonymousCharacters, method, rawPath, body);
    if (anonymous) return anonymous;
    if (method === 'POST' && path === '/layer-splitter') {
      try {
        const request = parseSplitRequest(jobs.root, new URLSearchParams(body));
        return redirect(`/layer-splitter/jobs/${encodeURIComponent(jobs.layers.start(request).id)}`);
      } catch (error) {
        if (!(error instanceof PanelError)) throw error;
        return html(error.status, 'Background Layer Splitter', layerSplitterView(jobs.root, `<p role="alert">${escape(error.message)}</p>`, '', jobs.layers.running()));
      }
    }
    if (method === 'POST' && path === MEASURE_BASE) {
      const form = new URLSearchParams(body);
      try {
        return redirect(measureLink(saveScale(jobs.root, form).source));
      } catch (error) {
        if (!(error instanceof PanelError)) throw error;
        const source = (form.get('source') ?? '').trim();
        return html(error.status, 'Background Measurement', floorScaleView(jobs.root, source, `<p role="alert">${escape(error.message)}</p>`, scaleFromForm(form, source), jobs.estimates));
      }
    }
    if (method === 'POST' && path === `${MEASURE_BASE}/estimate`) {
      const source = (new URLSearchParams(body).get('source') ?? '').trim();
      try {
        jobs.estimates.start(source);
        return redirect(measureLink(source));
      } catch (error) {
        if (!(error instanceof PanelError)) throw error;
        return html(error.status, 'Background Measurement', floorScaleView(jobs.root, source, `<p role="alert">${escape(error.message)}</p>`, undefined, jobs.estimates));
      }
    }
    if (method === 'GET' && path === MEASURE_BASE) return html(200, 'Background Measurement', floorScaleView(jobs.root, new URLSearchParams(rawPath.split('?')[1] ?? '').get('source') ?? '', '', undefined, jobs.estimates));
    const estAgent = /^\/background-measurement\/jobs\/([^/]+)\/(progress|terminate)$/.exec(path);
    if (estAgent) {
      const id = decodeURIComponent(estAgent[1]);
      if (method === 'POST' && estAgent[2] === 'terminate') { const job = jobs.estimates.terminate(id); return redirect(measureLink(job.source)); }
      if (method === 'GET' && estAgent[2] === 'progress') return { status: 200, type: 'application/json; charset=utf-8', body: JSON.stringify(jobs.estimates.progress(id)) };
    }
    const estJob = /^\/background-measurement\/jobs\/([^/]+)$/.exec(path);
    if (method === 'GET' && estJob) return html(200, 'Background Measurement', estimateJobView(jobs.estimates.get(decodeURIComponent(estJob[1]))));
    if (method === 'POST' && path === `${SIZES_BASE}/save`) {
      try {
        saveSecondarySize(jobs.root, new URLSearchParams(body));
        return redirect(SIZES_BASE);
      } catch (error) {
        const status = error instanceof PanelError ? error.status : 422;
        return html(status, 'Character Sizes', characterSizesView(jobs.root, jobs.sizes.running(), `<p role="alert">${escape((error as Error).message)}</p>`));
      }
    }
    if (method === 'POST' && path === `${SIZES_BASE}/generate`) {
      try {
        const form = new URLSearchParams(body);
        const job = jobs.sizes.start(form.get('character') ?? '', form.get('pose') ?? '');
        return redirect(`${SIZES_BASE}/jobs/${encodeURIComponent(job.id)}`);
      } catch (error) {
        if (!(error instanceof PanelError)) throw error;
        return html(error.status, 'Character Sizes', characterSizesView(jobs.root, jobs.sizes.running(), `<p role="alert">${escape(error.message)}</p>`));
      }
    }
    if (method === 'GET' && path === SIZES_BASE) return html(200, 'Character Sizes', characterSizesView(jobs.root, jobs.sizes.running()));
    const sizeAgent = /^\/character-sizes\/jobs\/([^/]+)\/(progress|terminate)$/.exec(path);
    if (sizeAgent) {
      const id = decodeURIComponent(sizeAgent[1]);
      if (method === 'POST' && sizeAgent[2] === 'terminate') { jobs.sizes.terminate(id); return redirect(SIZES_BASE); }
      if (method === 'GET' && sizeAgent[2] === 'progress') return { status: 200, type: 'application/json; charset=utf-8', body: JSON.stringify(jobs.sizes.progress(id)) };
    }
    const sizeJob = /^\/character-sizes\/jobs\/([^/]+)$/.exec(path);
    if (method === 'GET' && sizeJob) return html(200, 'Character Sizes', characterSizeJobView(jobs.sizes.get(decodeURIComponent(sizeJob[1]))));
    const layerEdit = /^\/layer-splitter\/layers\/(update|delete)$/.exec(path);
    if (method === 'POST' && layerEdit) {
      const form = new URLSearchParams(body);
      const source = form.get('source') ?? '', slug = form.get('slug') ?? '';
      const back = `/layer-splitter?source=${encodeURIComponent(source)}`;
      try {
        if (layerEdit[1] === 'update') updateLayer(jobs.root, source, slug, form.get('name') ?? '', form.get('order') ?? '');
        else if (form.get('confirm') !== '1') {
          const layer = listLayers(jobs.root, source).find(l => l.slug === slug);
          if (!layer) throw new PanelError('That layer no longer exists.', 404);
          return html(200, 'Delete layer', confirmDeleteView(source, layer));
        } else deleteLayer(jobs.root, source, slug);
        return redirect(back);
      } catch (error) {
        if (!(error instanceof PanelError)) throw error;
        return html(error.status, 'Background Layer Splitter', layerSplitterView(jobs.root, `<p role="alert">${escape(error.message)}</p>`, source, jobs.layers.running()));
      }
    }
    if (method === 'GET' && path === '/layer-splitter') return html(200, 'Background Layer Splitter', layerSplitterView(jobs.root, '', new URL(rawPath, 'http://local').searchParams.get('source') ?? '', jobs.layers.running()));
    const layerAgent = /^\/layer-splitter\/jobs\/([^/]+)\/(progress|terminate)$/.exec(path);
    if (layerAgent) {
      const id = decodeURIComponent(layerAgent[1]);
      if (method === 'POST' && layerAgent[2] === 'terminate') { jobs.layers.terminate(id); return redirect('/layer-splitter'); }
      if (method === 'GET' && layerAgent[2] === 'progress') return { status: 200, type: 'application/json; charset=utf-8', body: JSON.stringify(jobs.layers.progress(id)) };
    }
    const layerRetry = /^\/layer-splitter\/jobs\/([^/]+)\/retry$/.exec(path);
    if (method === 'POST' && layerRetry) {
      const job = jobs.layers.retry(decodeURIComponent(layerRetry[1]));
      return redirect(`/layer-splitter/jobs/${encodeURIComponent(job.id)}`);
    }
    const layerJob = /^\/layer-splitter\/jobs\/([^/]+)$/.exec(path);
    if (method === 'GET' && layerJob) return html(200, 'Background Layer Splitter', layerJobView(jobs.layers.get(decodeURIComponent(layerJob[1]))));
    const stitch = /^\/comics\/([^/]+)\/stitch$/.exec(path);
    if (method === 'POST' && stitch) return redirect(`/jobs/${encodeURIComponent(jobs.stitch(decodeURIComponent(stitch[1])).id)}`);
    const preview = /^\/comics\/([^/]+)\/preview-sketch$/.exec(path);
    if (method === 'POST' && preview) return redirect(`/jobs/${encodeURIComponent(jobs.previewSketch(decodeURIComponent(preview[1])).id)}`);
    const fullBackground = /^\/comics\/([^/]+)\/full-background$/.exec(path);
    if (method === 'POST' && fullBackground) return redirect(`/jobs/${encodeURIComponent(jobs.fullBackground(decodeURIComponent(fullBackground[1])).id)}`);
    const charGenerate = /^\/comics\/([^/]+)\/character-generate$/.exec(path);
    if (method === 'POST' && charGenerate) {
      // Unified prompt panel: delegate to the existing render / tweak / scene routes.
      const form = new URLSearchParams(body), name = charGenerate[1];
      const text = (form.get('tweak') ?? '').trim(), context = form.get('context') === '1';
      if (context && !text) throw new PanelError('Enter a prompt to use the existing image as context.', 422);
      if (form.get('generation') === 'basic') {
        const character = form.get('character');
        const job = jobs.basicGenerate(decodeURIComponent(name), Number(form.get('panel')), text, context, character ? Number(character) : undefined);
        return redirect(`/jobs/${encodeURIComponent(job.id)}`);
      }
      const forward = (route: string, fields: Record<string, string>) => routeActions(jobs, 'POST', `/comics/${name}/${route}`, new URLSearchParams(fields).toString());
      const panel = form.get('panel') ?? '';
      if (form.get('character')) return forward(context ? 'character-tweak' : 'character-render', { panel, character: form.get('character')!, tweak: text, ...(form.has('layerOrder') ? { layerOrder: form.get('layerOrder')! } : {}) });
      return forward(context ? 'tweak' : 'character', context ? { panel, generator: 'character', request: text } : { panel, instructions: text });
    }
    const charRender = /^\/comics\/([^/]+)\/character-render$/.exec(path);
    if (method === 'POST' && charRender) {
      const form = new URLSearchParams(body);
      const pending = jobs.list().find(job => job.comic === decodeURIComponent(charRender[1]) && job.onepass && ['running', 'awaiting_prompt_review'].includes(job.state));
      if (pending && pending.panel === Number(form.get('panel')) && pending.onepass!.character === Number(form.get('character'))) return redirect(`/jobs/${encodeURIComponent(pending.id)}`);
      if (jobs.list().some(job => job.kind !== 'full-background' && (job.state === 'running' || job.state === 'awaiting_review' || job.state === 'awaiting_prompt_review'))) throw new PanelError('Wait for the current generation or review to finish.', 409);
      if (form.has('layerOrder')) saveLayerOrder(jobs.root, decodeURIComponent(charRender[1]), form);
      return redirect(`/jobs/${encodeURIComponent(jobs.onepass(decodeURIComponent(charRender[1]), Number(form.get('panel')), Number(form.get('character')), form.get('tweak') ?? '').id)}`);
    }
    const charLayer = /^\/comics\/([^/]+)\/character-layer$/.exec(path);
    if (method === 'POST' && charLayer) {
      const form = new URLSearchParams(body);
      const name = decodeURIComponent(charLayer[1]);
      saveLayerOrder(jobs.root, name, form);
      return redirect(characterLocation(jobs.root, name, Number(form.get('panel')), Number(form.get('character'))));
    }
    const charExtract = /^\/comics\/([^/]+)\/character-extract$/.exec(path);
    if (method === 'POST' && charExtract) {
      const form = new URLSearchParams(body);
      return redirect(`/jobs/${encodeURIComponent(jobs.extractCharacter(decodeURIComponent(charExtract[1]), Number(form.get('panel')), Number(form.get('character'))).id)}`);
    }
    const charTweak = /^\/comics\/([^/]+)\/character-tweak$/.exec(path);
    if (method === 'POST' && charTweak) {
      const form = new URLSearchParams(body);
      return redirect(`/jobs/${encodeURIComponent(jobs.tweakCharacter(decodeURIComponent(charTweak[1]), Number(form.get('panel')), Number(form.get('character')), form.get('tweak') ?? '').id)}`);
    }
    const charStep =/^\/comics\/([^/]+)\/(character-image-accept|character-back|character-accept)$/.exec(path);
    if (method === 'POST' && charStep) {
      const name = decodeURIComponent(charStep[1]);
      if (jobs.list().some(job => job.comic === name && (job.state === 'running' || job.state === 'awaiting_review' || job.state === 'awaiting_prompt_review'))) throw new PanelError('Wait for the current generation or review to finish.', 409);
      const form = new URLSearchParams(body);
      const steps: Record<string, (root: string, comic: string, form: URLSearchParams) => number> = { 'character-image-accept': acceptCharacterImage, 'character-back': returnToRender, 'character-accept': (r, c, f) => acceptCharacters(r, c, Number(f.get('panel'))) };
      const step = steps[charStep[2]];
      const panel = step(jobs.root, name, form);
      return redirect(charStep[2] === 'character-accept' ? `/comics/${encodeURIComponent(name)}?panel=${panel}&stage=5` : characterLocation(jobs.root, name, panel, Number(form.get('character'))));
    }
    const navigate = /^\/comics\/([^/]+)\/navigate$/.exec(path);
    if (method === 'POST' && navigate) {
      const name = decodeURIComponent(navigate[1]);
      jobs.backgroundAdjustments.assertIdle(name);
      if (jobs.list().some(job => job.comic === name && (job.state === 'running' || job.state === 'awaiting_review' || job.state === 'awaiting_prompt_review'))) throw new PanelError('Wait for the current generation or review to finish.', 409);
      const form = new URLSearchParams(body);
      const dir = confined(join(jobs.root, COMIC_SRC_DIR), name);
      if (!dir || !confined(dir, 'status.json')) throw new PanelError('Comic not found.', 404);
      let stage: number;
      try { stage = form.get('to') === 'next' ? advanceStage(dir) : returnToStage(dir, Number(form.get('to'))); }
      catch (error) { throw new PanelError((error as Error).message, 409); }
      const panel = Number(form.get('panel'));
      return redirect(`/comics/${encodeURIComponent(name)}?panel=${Number.isSafeInteger(panel) && panel > 0 ? panel : 1}&stage=${editorStageForNavigation(stage)}`);
    }
    const backgroundAdjustment = /^\/comics\/([^/]+)\/(accept-background|adjust-background)$/.exec(path);
    if (method === 'POST' && backgroundAdjustment) {
      const name = decodeURIComponent(backgroundAdjustment[1]);
      const form = new URLSearchParams(body);
      jobs.backgroundAdjustments.assertIdle(name);
      if (backgroundAdjustment[2] === 'adjust-background') {
        const { panel, id } = jobs.backgroundAdjustments.submit(name, form);
        return redirect(id ? `/background-adjustments/${id}` : `/comics/${encodeURIComponent(name)}?panel=${panel}&stage=${BACKGROUND_ADJUST_VIEW}`);
      }
      const panel = acceptBackgroundImage(jobs.root, name, form);
      return redirect(`/comics/${encodeURIComponent(name)}?panel=${panel}&stage=${BACKGROUND_ADJUST_VIEW}`);
    }
    const adjustmentJob = /^\/background-adjustments\/([a-f0-9-]+)$/.exec(path);
    if (method === 'GET' && adjustmentJob) {
      const job = jobs.backgroundAdjustments.get(adjustmentJob[1]);
      if (!job) return html(404, 'Background adjustment unavailable', '<p>Reopen the comic to continue adjusting its backgrounds.</p><a href="/">All comics</a>');
      const panelUrl = (panel: number) => `/comics/${encodeURIComponent(job.comic)}?panel=${panel}&stage=${BACKGROUND_ADJUST_VIEW}`;
      const back = panelUrl(job.panel);
      if (job.state === 'succeeded') return redirect(back);
      if (job.remaining && job.state === 'failed') {
        const failures = job.failures.map(({ panel, error }) => `<li>Panel ${panel}: ${escape(error)}</li>`).join('');
        const links = job.remaining.map(panel => `<li><a href="${escape(panelUrl(panel))}">Open Panel ${panel}</a></li>`).join('');
        return html(409, 'Background adjustments', `<p role="alert">Some background adjustments failed.</p><ul>${failures}</ul><ul>${links}</ul>`);
      }
      const status = job.state === 'running' ? '<meta http-equiv="refresh" content="2"><p role="status">Adjusting background…</p>'
        : `<p role="alert">${escape(job.failures[0]?.error ?? 'Generation failed.')}</p>`;
      return html(job.state === 'running' ? 200 : 409, 'Background adjustment', `${status}<a href="${escape(back)}">Back to panel</a>`);
    }
    const edit = /^\/comics\/([^/]+)\/(save|overlay-characters|approve|background|character|speech|suggest-positions|speech-positions|tweak|region|reference|sketch)$/.exec(path);
    if (method === 'POST' && edit) {
      const name = decodeURIComponent(edit[1]);
      const form = new URLSearchParams(body);
      const manual = 'The Background stage is manual: crop the image in the editor.';
      if (edit[2] === 'background' || ((edit[2] === 'tweak' || edit[2] === 'region') && form.get('generator') === 'background')) throw new PanelError(manual, 400);
      if ((edit[2] === 'reference' || edit[2] === 'sketch') && form.get('stage') === '4') throw new PanelError(manual, 400);
      if (edit[2] === 'reference') {
        if (jobs.list().some(job => job.kind !== 'full-background' && (job.state === 'running' || job.state === 'awaiting_review' || job.state === 'awaiting_prompt_review'))) throw new PanelError('Wait for the current generation or review to finish.', 409);
        const next = chooseReference(jobs.root, name, form);
        const reference = (form.get('reference') ?? '').trim().replaceAll('\\', '/');
        if (reference) {
          const kind = next.stage === 5 ? 'character' : 'speech';
          return redirect(`/jobs/${encodeURIComponent(jobs.background(name, next.panel, kind, form.get('instructions') ?? '', false, reference).id)}`);
        }
        return redirect(`/comics/${encodeURIComponent(name)}?panel=${next.panel}&stage=${next.stage}`);
      }
      if (edit[2] === 'character' || edit[2] === 'speech') return redirect(`/jobs/${encodeURIComponent(jobs.background(name, Number(form.get('panel')), edit[2], form.get('instructions') ?? '').id)}`);
      if (edit[2] === 'suggest-positions') return redirect(`/jobs/${encodeURIComponent(jobs.suggestPositions(name, Number(form.get('panel'))).id)}`);
      if (edit[2] === 'speech-positions') {
        if (jobs.list().some(job => job.comic === name && job.state === 'running')) throw new PanelError('Wait for generation to finish.', 409);
        // Bubbles are drawn from code, so re-rendering after the save is the ordinary speech job (no AI call).
        const panel = saveSpeechPositions(jobs.root, name, form);
        return redirect(`/jobs/${encodeURIComponent(jobs.background(name, panel, 'speech', '').id)}`);
      }
      if (edit[2] === 'sketch') return redirect(`/jobs/${encodeURIComponent(jobs.sketch(name, Number(form.get('panel')), Number(form.get('stage')), form.get('scope') ?? '').id)}`);
      if (edit[2] === 'region') {
        const generator = form.get('generator');
        if (generator !== 'character') throw new PanelError('Edit Region is not available for this stage.', 400);
        const num = (key: string) => form.get(key)?.trim() ? Number(form.get(key)) : NaN;
        const box = { x: num('x'), y: num('y'), width: num('width'), height: num('height') };
        return redirect(`/jobs/${encodeURIComponent(jobs.tweakImage(name, Number(form.get('panel')), generator, form.get('request') ?? '', box).id)}`);
      }
      if (edit[2] === 'tweak') {
        const generator = form.get('generator');
        if (generator !== 'character' && generator !== 'speech') throw new PanelError('Tweak Image is not available for this stage.', 400);
        return redirect(`/jobs/${encodeURIComponent(jobs.tweakImage(name, Number(form.get('panel')), generator, form.get('request') ?? '').id)}`);
      }
      if (jobs.list().some(job => job.comic === name && (job.state === 'running' || job.state === 'awaiting_cast_review'))) throw new PanelError('Finish panel generation and character review first.', 409);
      if (edit[2] === 'overlay-characters') {
        const panel = saveOverlayCharacters(jobs.root, name, form);
        return redirect(`/comics/${encodeURIComponent(name)}?panel=${panel}&stage=5`);
      }
      const next = edit[2] === 'approve' ? approvePanel(jobs.root, name, form)
        : (savePanel(jobs.root, name, form), { panel: Number(form.get('panel')), stage: 3 });
      if (edit[2] === 'approve' && form.get('stage') === '5' && form.get('afterDetail') === 'overlays') {
        return redirect(overlayUrl(name, Number(form.get('panel'))));
      }
      if (edit[2] === 'approve' && next.stage === 7) jobs.stitch(name);
      return redirect(`/comics/${encodeURIComponent(name)}?panel=${next.panel}&stage=${next.stage}`);
    }
    if (method === 'POST' && path === '/jobs') return redirect(`/jobs/${encodeURIComponent(jobs.start(new URLSearchParams(body).get('source') || '').id)}`);
    const cliAction = /^\/cli-review\/([^/]+)\/([^/]+)(?:\/(save|cancel))?$/.exec(path);
    if (cliAction) {
      const [comic, key] = [decodeURIComponent(cliAction[1]), decodeURIComponent(cliAction[2])], back = `/cli-review/${cliAction[1]}/${cliAction[2]}`;
      if (method === 'GET' && !cliAction[3]) return html(200, 'CLI image review', cliReviewView(jobs.root, comic, key));
      if (method === 'POST' && cliAction[3]) {
        const form = new URLSearchParams(body);
        if (cliAction[3] === 'save') saveCliReview(jobs.root, comic, key, form); else cancelCliReview(jobs.root, comic, key, form.get('revision') ?? '');
        return redirect(back);
      }
    }
    const promptAction = /^\/jobs\/([^/]+)\/prompt\/(save|submit|cancel|recover|discard-save)$/.exec(path);
    if (method === 'POST' && promptAction) {
      const id = decodeURIComponent(promptAction[1]), form = new URLSearchParams(body), revision = form.get('revision') ?? '';
      const job = promptAction[2] === 'save' ? jobs.savePromptReview(id, form)
        : promptAction[2] === 'submit' ? jobs.submitPromptReview(id, revision, form)
        : promptAction[2] === 'recover' ? jobs.recoverPromptSave(id, revision)
        : promptAction[2] === 'discard-save' ? jobs.discardPromptSave(id, revision)
        : jobs.cancelPromptReview(id, revision);
      return redirect(job.state === 'succeeded' ? editorLocation(job, jobs.root) : `/jobs/${encodeURIComponent(id)}`);
    }
    const match = /^\/jobs\/([^/]+)(\/retry|\/dismiss|\/accept|\/reject|\/tweak|\/seams|\/terminate|\/progress|\/characters)?$/.exec(path);
    if (method === 'POST' && match?.[2] === '/characters') {
      const form = new URLSearchParams(body);
      const choice = form.get('choice');
      if (choice !== 'add' && choice !== 'skip') throw new PanelError('Choose whether to add the new characters.', 400);
      const job = jobs.settleCast(decodeURIComponent(match[1]), choice, form.get('revision') ?? '');
      return redirect(job.state === 'succeeded' ? editorLocation(job, jobs.root) : `/jobs/${encodeURIComponent(job.id)}`);
    }
    if (method === 'POST' && match?.[2] === '/tweak') { // Only reached by the Retry tweak button after a failed region edit.
      const id = decodeURIComponent(match[1]);
      jobs.tweak(id, new URLSearchParams(body).get('request') ?? '');
      return redirect(`/jobs/${encodeURIComponent(id)}`);
    }
    if (method === 'POST' && match?.[2] === '/dismiss') return redirect(editorLocation(jobs.dismiss(decodeURIComponent(match[1])), jobs.root));
    if (method === 'POST' && match?.[2] === '/terminate') {
      const id = decodeURIComponent(match[1]);
      jobs.terminate(id);
      return redirect(`/jobs/${encodeURIComponent(id)}`);
    }
    if (method === 'POST' && match?.[2] === '/seams') {
      const id = decodeURIComponent(match[1]);
      jobs.fixSeams(id);
      return redirect(`/jobs/${encodeURIComponent(id)}`);
    }
    if (method === 'POST' && match?.[2] === '/reject') {
      const id = decodeURIComponent(match[1]);
      const settled = jobs.reject(id);
      return redirect(editorLocation(settled, jobs.root) + (settled.region && settled.resolution === 'rejected' ? '&region=1' : ''));
    }
    if (method === 'POST' && match?.[2] && match[2] !== '/progress') return redirect(`/jobs/${encodeURIComponent(jobs.retry(decodeURIComponent(match[1])).id)}`);
    if (method === 'GET' && match?.[2] === '/progress') return { status: 200, type: 'application/json; charset=utf-8', body: JSON.stringify(jobs.progress(decodeURIComponent(match[1]))) };
    if (method !== 'GET' && method !== 'HEAD') return html(405, 'Method not allowed', 'Use the page forms to start generation.');
    const comic = /^\/comics\/([^/]+)$/.exec(path);
    const search = rawPath.includes('?') ? rawPath.slice(rawPath.indexOf('?')) : '';
    const query = new URLSearchParams(search);
    // Jobs shown in the editor only capture their own tab or a bare comic link.
    const elsewhere = (job: Job) => {
      if (job.kind === 'full-background') return query.has('stage') && query.get('stage') !== '7';
      return isPanelJob(job) && (query.has('panel') || query.has('stage')) && (Number(query.get('panel')) !== job.panel || Number(query.get('stage')) !== jobStage(job));
    };
    const pendingJobs = comic ? jobs.list().filter(job => job.comic === decodeURIComponent(comic[1]) && job.state !== 'succeeded' && !elsewhere(job)) : [];
    const pending = (query.get('stage') === '7' ? pendingJobs.find(job => job.kind === 'full-background') : undefined) ?? pendingJobs[0];
    if (pending) return redirect(`/jobs/${encodeURIComponent(pending.id)}${isPanelJob(pending) ? search : ''}`);
    if (path === '/new') {
      const pending = jobs.list().filter(job => job.state !== 'succeeded').map(job => {
        const label = job.state === 'awaiting_cast_review' ? 'Review new characters'
          : job.state === 'running' ? 'Generation pending' : 'Generation failed: resume or retry';
        return `<p><a href="/jobs/${encodeURIComponent(job.id)}">${escape(job.comic)} — ${label}</a></p>`;
      });
      return html(200, 'Start New Comic', `<nav><a href="/">← All comics</a></nav><h1>Start New Comic</h1>${pending.join('')}<p>Choose an unused situation to generate its initial panel descriptions.</p>${jobs.situations().map(source => `<form method="post" action="/jobs"><input type="hidden" name="source" value="${escape(source)}"><button type="submit">${escape(source)}</button></form>`).join('') || '<p>No unused situations available.</p>'}`);
    }
    if (match && !match[2]) {
      const job = jobs.get(decodeURIComponent(match[1]));
      if (job.state === 'succeeded') return redirect(editorLocation(job, jobs.root));
      const stage = jobStage(job);
      let review: string | undefined;
      if (job.state === 'awaiting_prompt_review' && job.promptReview) {
        const { request, missing } = panelPrompt(jobs.root, job.promptReview);
        const docked = stage === 5 && isPanelJob(job) && job.panel && !isCandidateFlow(job.promptReview.flow);
        review = promptReviewView(job.promptReview.request, job.comic, jobs.root, join(jobs.root, COMIC_SRC_DIR, job.comic), job.promptReview.message, {
          effectiveRequest: request,
          warning: job.warning ?? missingReferenceWarning(missing),
          ratioWarning: ratioWarning(job.promptReview.plan),
          ...(job.kind === 'full-detail' ? { fixedInputs: true } : {}),
          ...(docked ? { layout: 'docked', image: candidateUrl(job), jobId: job.id, generated: job.generated } : {}),
        });
      }
      const recovery = jobs.saveRecovery(job);
      const override = job.kind === 'full-background' ? { panel: 0, stage: 7, html: jobPanelSection(job) }
        : isPanelJob(job) && job.panel ? { panel: job.panel, stage, html: review ?? jobPanelSection(job, recovery), image: candidateUrl(job) } : undefined;
      const embedded = override && renderComicWithJob(jobs.root, job.comic, query, override);
      if (embedded) return { status: 200, type: 'text/html; charset=utf-8', body: embedded };
      return { ...html(200, 'Generation progress', review ?? progressView(job, recovery)) };
    }
    return routeEditor(jobs.root, rawPath);
  } catch (error) { return html(error instanceof PanelError ? error.status : 409, 'Cannot complete action', `<p role="alert">${escape((error as Error).message)}</p><p>Your last valid files are preserved. Use Back to recover your form entries, or reopen to load current data.</p><a href="${escape(/^\/comics\/[^/]+(?=\/(?:save|approve|accept-background|adjust-background|background|character|speech|suggest-positions|speech-positions|tweak|region|reference|sketch)$)/.exec(path)?.[0] ?? '/new')}">Reopen</a>`); }
}




