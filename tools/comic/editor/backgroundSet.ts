import { existsSync, readFileSync, writeFileSync, renameSync, mkdirSync, lstatSync, rmSync } from 'node:fs';
import { join, dirname, basename, extname } from 'node:path';
import type { EditorResponse } from './app';
import { listLocationImages, assetUrl } from './layerSplitterView';
import { escape, page } from './views';
import { referenceUrl } from './referenceCompare';
import { randomUUID } from 'node:crypto';
import type { ImageRevisionJobs } from './imageRevisionJobs';
import { editableReference, ORIGINAL, revisionImage, revisionSlot } from './imageRevisionStore';
import { poseCutoutRef } from './poseGeneration';
import { SPINNER_STYLE } from './progressView';

const BASE = '/modified-backgrounds';
const PROGRESS = BASE + '/progress';
interface ViewDraft { prompt: string; previous: boolean; approved: boolean; preview?: string; pending?: string; error?: string }
interface BackgroundSetDraft { name: string; sources: string[]; globalPrompt?: string; views?: Record<string, ViewDraft> }

function previewUrl(root: string, id: string, view: ViewDraft): string | undefined {
 if (!view.preview) return;
 const image = revisionImage(revisionSlot(root, 'location/' + id, 'reference'), view.preview);
 return referenceUrl(image.id, image.version);
}

export const BACKGROUND_SET_SCRIPT = `
const form = document.querySelector('[data-background-set]');
if (form) {
 const endpoint = form.getAttribute('action');
 const status = document.querySelector('[data-save-status]');
 const post = async (body, keepalive = false) => {
  const response = await fetch(endpoint, {method:'POST', body, keepalive});
  if (response.ok) return;
  const content = await response.text();
  const message = response.headers.get('content-type')?.includes('text/html')
   ? new DOMParser().parseFromString(content, 'text/html').querySelector('[role="alert"]')?.textContent
   : content.trim();
  throw new Error(message || ('Request failed (HTTP ' + response.status + ').'));
 };
 let queue = Promise.resolve();
 const save = () => {
  const body = new URLSearchParams(new FormData(form));
  status.textContent = 'Saving…';
  queue = queue.catch(() => {}).then(async () => {
   await post(body, true);
   status.textContent = 'Draft saved.';
  }).catch(error => { status.textContent = error.message; });
 };
 form.addEventListener('input', save);
 form.addEventListener('submit', event => {
  event.preventDefault();
  const body = new URLSearchParams(new FormData(form));
  if (event.submitter?.value) body.set('action', event.submitter.value);
  queue = queue.then(async () => {
   await post(body);
   location.reload();
  }).catch(error => { status.textContent = error.message; });
 });
 for (const view of form.querySelectorAll('[data-background-progress]')) {
  const poll = async () => {
   let progress;
   try {
    const response = await fetch(view.dataset.backgroundProgress);
    if (response.ok) progress = await response.json();
   } catch {
    // Keep checking if the editor is temporarily unavailable.
   }
   if (!progress || progress.pending) {
    setTimeout(poll, 2000);
    return;
   }
   if (progress.preview) {
    const preview = view.querySelector('[data-background-preview]');
    if (preview.getAttribute('src') !== progress.preview) preview.src = progress.preview;
    preview.hidden = false;
   }
   view.querySelector('[data-background-spinner]').hidden = true;
   view.querySelector('[data-background-state]').textContent = progress.approved ? 'Approved' : 'Needs review';
   const error = view.querySelector('[data-background-error]');
   error.textContent = progress.error || '';
   error.hidden = !progress.error;
   view.querySelector('[data-background-generate]').disabled = false;
   view.querySelector('[data-background-approve]').disabled = !progress.preview;
  };
  setTimeout(poll, 2000);
 }
}
`;

export function routeBackgroundSet(root: string, method: string, path: string, body = '', jobs?: ImageRevisionJobs): EditorResponse | undefined {
 const pathname = path.split('?')[0];
 if (pathname === '/assets/background-set.js' && ['GET', 'HEAD'].includes(method)) return {status:200, type:'text/javascript', body:BACKGROUND_SET_SCRIPT};
 if (pathname !== BASE && pathname !== PROGRESS) return;
 const html = (status: number, content: string): EditorResponse => ({status, type:'text/html; charset=utf-8', body:page('Create Modified Backgrounds', content)});
 if (!(pathname === PROGRESS ? ['GET', 'HEAD'] : ['GET', 'HEAD', 'POST']).includes(method)) return html(405, 'Use the draft form.');
 try {
  const file = join(root, 'background-set-draft.json');
  const draft: BackgroundSetDraft = existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : {name:'', sources:[]};
  if (typeof draft.name !== 'string' || !Array.isArray(draft.sources) || draft.sources.some(id => typeof id !== 'string')) throw new Error('The saved background draft is invalid.');
  const persist = (value: BackgroundSetDraft) => {
   writeFileSync(file + '.tmp', JSON.stringify(value, null, 2) + '\n');
   renameSync(file + '.tmp', file);
  };
  draft.views ??= {};
  for (const view of Object.values(draft.views)) {
   if (view.pending && !jobs?.get(view.pending)) {
    delete view.pending;
    view.error = 'Generation was interrupted. Please regenerate this view.';
    persist(draft);
   }
  }
  if (pathname === PROGRESS) {
   const id = new URLSearchParams(path.split('?')[1]).get('source') ?? '';
   const view = editableReference(id) && Object.hasOwn(draft.views, id) ? draft.views[id] : undefined;
   const progress = view?.pending ? {pending:true} : {
    pending:false, preview:view && previewUrl(root, id, view), approved:view?.approved,
    error:view ? view.error : 'This view is no longer in the draft.',
   };
   return {status:200, type:'application/json; charset=utf-8', body:JSON.stringify(progress)};
  }
  const ids = listLocationImages(root).filter(editableReference);
  draft.sources = draft.sources.filter(editableReference);
  if (method === 'POST') {
   const form = new URLSearchParams(body);
   const sources = [...new Set(form.getAll('source'))];
   if (sources.some(id => !ids.includes(id) && !draft.sources.includes(id))) throw new Error('Choose backgrounds from the library.');
   const next = {...draft, name:form.get('name') ?? '', sources, globalPrompt:form.get('globalPrompt') ?? draft.globalPrompt ?? ''};
   for (const id of sources) {
    const view = next.views![id] ??= {prompt:'', previous:false, approved:false};
    view.prompt = form.get('prompt:'+id) ?? view.prompt;
    view.previous = form.has('previous:'+id);
   }
   const action = form.get('action') ?? '';
   const id = action.slice(action.indexOf(':') + 1);
   if (action === 'publish') {
    if (!sources.length || sources.some(source => !next.views![source]?.approved || !next.views![source]?.preview || next.views![source]?.pending)) throw new Error('Approve every selected preview before publishing.');
    if (!/^[a-zA-Z0-9][a-zA-Z0-9_-]*$/.test(next.name) || /^(con|prn|aux|nul|com[0-9]|lpt[0-9])$/i.test(next.name)) throw new Error('Use a set name containing letters, numbers, hyphens or underscores.');
    const outputs: {path:string; bytes:Buffer}[] = [];
    for (const source of sources) {
     const slot = revisionSlot(root,'location/'+source,'reference');
     const preview = revisionImage(slot,next.views![source].preview!);
     const folder = join(dirname(slot.original.path),next.name);
     const info = lstatSync(folder,{throwIfNoEntry:false});
     if (info && !info.isDirectory()) throw new Error('The destination folder is unavailable or redirected.');
     mkdirSync(folder,{recursive:true});
     const name = basename(source,extname(source))+'_'+next.name+'.png';
     const destination = join(folder,name);
     const destinationId = [dirname(source),next.name,name].filter(part=>part!=='.').join('/');
     outputs.push({path:destination,bytes:readFileSync(preview.path)});
     for (const suffix of ['.scale.json','.png.poses.json']) {
      const original = suffix === '.scale.json' ? slot.original.path.slice(0,-extname(source).length)+suffix : slot.original.path+'.poses.json';
      if (!existsSync(original)) continue;
      const metadata = JSON.parse(readFileSync(original,'utf8'));
      if (suffix !== '.scale.json') for (const pose of metadata) {
       const library = join(root,'agent_docs/comic_notes/reference_images');
       const cutout = join(library,poseCutoutRef(source,pose.id,pose.character));
       if (existsSync(cutout)) outputs.push({path:join(library,poseCutoutRef(destinationId,pose.id,pose.character)),bytes:readFileSync(cutout)});
      }
      if (suffix === '.scale.json') metadata.source = [dirname(source),next.name,name].filter(part=>part!=='.').join('/');
      outputs.push({path:destination.slice(0,-4)+suffix,bytes:Buffer.from(JSON.stringify(metadata))});
     }
    }
    // Stage all bytes first. A failed replacement keeps the approved draft;
    // retry overwrites the complete set, including any earlier replacements.
    const staged: {path:string; temporary:string}[] = [];
    persist(next);
    try {
     for (const output of outputs) {
      const info = lstatSync(output.path,{throwIfNoEntry:false});
      if (info && !info.isFile()) throw new Error('The destination is unavailable or redirected.');
      const temporary = output.path+'.'+randomUUID()+'.tmp';
      staged.push({path:output.path,temporary});
      writeFileSync(temporary,output.bytes,{flag:'wx'});
     }
     for (const output of staged) renameSync(output.temporary,output.path);
     persist({name:'',sources:[]});
    } finally {
     for (const output of staged) rmSync(output.temporary,{force:true});
    }
    return {status:303,type:'text/plain',body:'',location:BASE};
   }
   if (action) {
    if (!sources.includes(id)) throw new Error('Select this view first.');
    const view = next.views![id];
    if (view.pending) throw new Error('Wait for generation to finish.');
    if (action.startsWith('approve:')) {
     if (!view.preview) throw new Error('Generate a preview first.');
     view.approved = true;
    } else if (action.startsWith('generate:')) {
     if (!jobs) throw new Error('Generation is unavailable.');
     const image = 'location/'+id;
     const slot = revisionSlot(root,image,'reference');
     const basis = view.previous && view.preview ? view.preview : ORIGINAL;
     const references = sources.filter(peer => peer !== id && next.views![peer]?.approved && next.views![peer].preview).map(peer => {
      const revision = revisionImage(revisionSlot(root,'location/'+peer,'reference'),next.views![peer].preview!);
      return `Approved peer view, decoration reference only: agent_docs/comic_notes/reference_images/${revision.id}`;
     });
     const prompt = [next.globalPrompt,view.prompt,'Preserve source dimensions, camera angles, positions, perspective and geometry exactly so existing poses and measurements remain valid. Apply consistent decorations across views. Edit only the first image; peer images are visual references.',...references].join('\n');
     view.pending = randomUUID(); view.approved = false; delete view.error;
     const request = view.pending;
     jobs.start({image,source:'reference',basis,sourceVersion:revisionImage(slot,basis).version,prompt,request}, job => {
      const latest: BackgroundSetDraft = JSON.parse(readFileSync(file,'utf8'));
      const current = latest.views?.[id];
      if (current?.pending !== request) return;
      delete current.pending;
      if (job.state === 'succeeded') current.preview = job.revision;
      else current.error = job.error;
      persist(latest);
     });
    } else throw new Error('Unknown action.');
   }
   persist(next);
   return {status:303, type:'text/plain', body:'', location:BASE};
  }
  const choices = [...new Set([...ids, ...draft.sources])].map(id => `<label><input type="checkbox" name="source" value="${escape(id)}"${draft.sources.includes(id) ? ' checked' : ''}>${escape(id)}${ids.includes(id) ? `<img src="${escape(assetUrl(id, 0))}" alt="${escape(id)}" loading="lazy">` : ' (unavailable)'}</label>`).join('');
  const views = draft.sources.map(id => {
   const view = draft.views![id] ?? {prompt:'',previous:false,approved:false};
   const preview = previewUrl(root, id, view);
   const progress = view.pending ? ` data-background-progress="${PROGRESS}?source=${encodeURIComponent(id)}"` : '';
   return `<fieldset${progress}><legend>${escape(id)}</legend><img src="${escape(assetUrl(id,0))}" alt="Original ${escape(id)}" data-zoom>
    <img data-background-preview data-zoom alt="Preview ${escape(id)}"${preview ? ` src="${escape(preview)}"` : ' hidden'}>
    <label>View prompt<textarea name="prompt:${escape(id)}">${escape(view.prompt)}</textarea></label>
    <label><input type="checkbox" name="previous:${escape(id)}"${view.previous ? ' checked' : ''}>Use previous image as context</label>
    <p role="status"><span class="spinner" data-background-spinner aria-hidden="true"${view.pending ? '' : ' hidden'}></span> <span data-background-state>${view.pending ? 'Generating…' : view.approved ? 'Approved' : 'Needs review'}</span></p>
    <p role="alert" data-background-error${view.error ? '' : ' hidden'}>${escape(view.error ?? '')}</p>
    <button data-background-generate name="action" value="generate:${escape(id)}"${view.pending ? ' disabled' : ''}>Generate view</button>
    <button data-background-approve name="action" value="approve:${escape(id)}"${view.pending || !preview ? ' disabled' : ''}>Approve view</button></fieldset>`;
  }).join('');
  return html(200, `${SPINNER_STYLE}<style>[data-background-spinner]:not([hidden]){display:inline-block;vertical-align:middle}</style>
   <nav><a href="/">← Home</a></nav><h1>Create Modified Backgrounds</h1><form method="post" action="${BASE}" data-background-set><label>Set name<input name="name" value="${escape(draft.name)}"></label><fieldset><legend>Source backgrounds</legend><div class="detail-choices">${choices || '<p>No location backgrounds available.</p>'}</div></fieldset><label>Global prompt<textarea name="globalPrompt">${escape(draft.globalPrompt ?? '')}</textarea></label>${views}<button>Save draft</button><button name="action" value="publish"${draft.sources.length && draft.sources.every(id => draft.views![id]?.approved && draft.views![id]?.preview && !draft.views![id]?.pending) ? '' : ' disabled'}>Publish All</button><p role="status" data-save-status>Edits are saved automatically.</p></form><script src="/assets/background-set.js" defer></script>`);
 } catch (error) { return html(422, `<p role="alert">${escape((error as Error).message)}</p><a href="${BASE}">Reopen draft</a>`); }
}



