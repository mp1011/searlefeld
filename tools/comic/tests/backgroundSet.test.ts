import { afterEach, expect, it, vi } from 'vitest';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { routeBackgroundSet } from '../editor/backgroundSet';
const roots: string[] = [];
afterEach(() => roots.splice(0).forEach(root => rmSync(root, { recursive: true, force: true })));
it('restores the named multi-view draft and latest selection through fresh requests', () => {
 const root = mkdtempSync(join(tmpdir(), 'background-set-')); roots.push(root);
 const location = join(root, 'agent_docs/comic_notes/reference_images/location/home');
 mkdirSync(location, { recursive: true });
 for (const name of ['a.png', 'b.png']) writeFileSync(join(location, name), 'image');
 const save = (sources: string[]) => routeBackgroundSet(root, 'POST', '/modified-backgrounds', new URLSearchParams([['name', 'Winter & lights'], ...sources.map(id => ['source', id])]).toString());
 expect(save(['home/a.png', 'home/b.png'])?.status).toBe(303);
 let html = String(routeBackgroundSet(root, 'GET', '/modified-backgrounds')?.body);
 expect(html).toContain('value="Winter &amp; lights"');
 for (const id of ['a', 'b']) expect(html).toContain(`value="home/${id}.png" checked`);
 expect(save(['home/b.png'])?.status).toBe(303);
 html = String(routeBackgroundSet(root, 'GET', '/modified-backgrounds')?.body);
 expect(html).not.toContain('value="home/a.png" checked');
 expect(html).toContain('value="home/b.png" checked');
 expect(save(['../../bad.png'])?.status).toBe(422);
 expect(String(routeBackgroundSet(root, 'GET', '/modified-backgrounds')?.body)).toBe(html);
 expect(save([])?.status).toBe(303);
 expect(String(routeBackgroundSet(root, 'GET', '/modified-backgrounds')?.body)).not.toContain(' checked');
});

it('excludes revision images from source choices, including those saved in an older draft', () => {
 const root = mkdtempSync(join(tmpdir(), 'background-set-')); roots.push(root);
 const location = join(root, 'agent_docs/comic_notes/reference_images/location/home');
 const revision = 'home/a_revisions/001.png';
 mkdirSync(join(location, 'a_revisions'), { recursive: true });
 writeFileSync(join(location, 'a.png'), 'original');
 writeFileSync(join(location, 'a_revisions/001.png'), 'preview');
 writeFileSync(join(root, 'background-set-draft.json'), JSON.stringify({name:'Winter', sources:['home/a.png', revision]}));

 const response = routeBackgroundSet(root, 'GET', '/modified-backgrounds');
 expect(response?.status).toBe(200);
 expect(response?.body).toContain('name="source" value="home/a.png" checked');
 expect(response?.body).not.toContain(revision);
 const form = new URLSearchParams({source: revision});
 expect(routeBackgroundSet(root, 'POST', '/modified-backgrounds', form.toString())?.status).toBe(422);
});

it('posts autosaves and button actions to the form URL when a named button shadows form.action', async () => {
 const { runInNewContext } = await import('node:vm');
 const { BACKGROUND_SET_SCRIPT } = await import('../editor/backgroundSet');
 const handlers: Record<string, Function> = {};
 const status = {textContent:''};
 let fields = [['name', 'First'], ['source', 'home/a.png']];
 const sent: {url: string; body: string}[] = [];
 const button = {value:'generate:home/b.png'};
 const form = {
  action: button,
  getAttribute: (name: string) => name === 'action' ? '/modified-backgrounds' : null,
  addEventListener: (event: string, handler: Function) => { handlers[event] = handler; },
  querySelectorAll: () => [],
 };
 let reloads = 0;
 runInNewContext(BACKGROUND_SET_SCRIPT, {
  document:{querySelector:(selector: string) => selector === '[data-background-set]' ? form : status},
  URLSearchParams, FormData: class { constructor() { return fields.map(pair => [...pair]); } },
  fetch:async (url: string, options: {body: URLSearchParams}) => { sent.push({url, body:options.body.toString()}); return {ok:true}; },
  location:{reload:() => { reloads++; }},
 });
 handlers.input();
 fields = [['name', 'Latest'], ['source', 'home/b.png']];
 handlers.input();
 handlers.submit({preventDefault:() => {}, submitter:button});
 await new Promise(resolve => setTimeout(resolve, 0));
 expect(sent).toEqual([
  {url:'/modified-backgrounds', body:'name=First&source=home%2Fa.png'},
  {url:'/modified-backgrounds', body:'name=Latest&source=home%2Fb.png'},
  {url:'/modified-backgrounds', body:'name=Latest&source=home%2Fb.png&action=generate%3Ahome%2Fb.png'},
 ]);
 expect(status.textContent).toBe('Draft saved.');
 expect(reloads).toBe(1);
});

it('generates individual views with approved peers and restores independent approvals', async () => {
 const { ImageRevisionJobs } = await import('../editor/imageRevisionJobs');
 const { readFileSync } = await import('node:fs');
 const { default: sharp } = await import('sharp');
 const root = mkdtempSync(join(tmpdir(), 'background-set-')); roots.push(root);
 const location = join(root, 'agent_docs/comic_notes/reference_images/location/home');
 mkdirSync(location, { recursive:true });
 const png = (background: string) => sharp({create:{width:4,height:3,channels:3,background}}).png().toBuffer();
 const a = await png('red'), b = await png('blue'), preview = await png('green');
 writeFileSync(join(location,'a.png'), a); writeFileSync(join(location,'b.png'), b);
 const requests: {inputs: Buffer[]; prompt:string}[] = [];
 const jobs = new ImageRevisionJobs(root, {runInteractive:async () => {throw Error('unexpected');}, runNonInteractive:async (_work, prompt) => {
  const request = JSON.parse(prompt.slice(prompt.indexOf('{\n')));
  requests.push({inputs:request.inputs.map((input: {path:string}) => readFileSync(input.path)), prompt:request.prompt});
  writeFileSync(request.destination, preview); return {exitCode:0,output:''};
 }});
 const send = (action = '', previous = false) => routeBackgroundSet(root,'POST','/modified-backgrounds',new URLSearchParams([
  ['name','Winter'],['source','home/a.png'],['source','home/b.png'],['globalPrompt','Snow'],['prompt:home/b.png','Lights'],['action',action],...(previous ? [['previous:home/b.png','on']] : [])
 ]).toString(), jobs);
 const state = () => JSON.parse(readFileSync(join(root,'background-set-draft.json'),'utf8'));
 const generate = async (id: string, previous = false) => {
  expect(send('generate:'+id,previous)?.status).toBe(303);
  await vi.waitFor(() => expect(state().views[id].pending).toBeUndefined());
 };
 await generate('home/a.png'); send('approve:home/a.png');
 await generate('home/b.png');
 expect(requests[1].inputs).toEqual([b,preview]);
 expect(requests[1].prompt).toContain('Snow'); expect(requests[1].prompt).toContain('Lights');
 await generate('home/b.png',true); expect(requests[2].inputs[0]).toEqual(preview);
 await generate('home/b.png'); expect(requests[3].inputs[0]).toEqual(b);
 send('approve:home/b.png',true); await generate('home/a.png',true);
 expect(state().views['home/a.png'].approved).toBe(false);
 expect(state().views['home/b.png']).toMatchObject({approved:true,prompt:'Lights',previous:true});
 const html = String(routeBackgroundSet(root,'GET','/modified-backgrounds')?.body);
 expect(html).toContain('Approved'); expect(html).toContain('Lights'); expect(html).toContain('Snow');
});

it('polls each generating view and updates its preview in place on completion', async () => {
 const { runInNewContext } = await import('node:vm');
 const { ImageRevisionJobs } = await import('../editor/imageRevisionJobs');
 const root = mkdtempSync(join(tmpdir(), 'background-progress-')); roots.push(root);
 const location = join(root, 'agent_docs/comic_notes/reference_images/location/home');
 const sources = ['home/a.png', 'home/b.png'];
 const views = Object.fromEntries<{prompt:string; previous:boolean; approved:boolean; pending?:string; preview?:string; error?:string}>(
  sources.map(id => [id, {prompt:'', previous:false, approved:false, pending:id}]),
 );
 const jobs = new ImageRevisionJobs(root, {
  runInteractive: async () => { throw Error('unexpected'); },
  runNonInteractive: async () => { throw Error('unexpected'); },
 });
 vi.spyOn(jobs, 'get').mockImplementation(request => ({
  request, image:'location/' + request, source:'reference', basis:'original',
  sourceVersion:'', prompt:'', state:'running',
 }));
 mkdirSync(join(location, 'a_revisions'), {recursive:true});
 for (const name of ['a.png', 'b.png']) writeFileSync(join(location, name), 'original');
 writeFileSync(join(location, 'a_revisions/001.png'), 'generated');
 const save = () => writeFileSync(join(root, 'background-set-draft.json'), JSON.stringify({name:'Winter', sources, views}));
 const get = (url: string) => routeBackgroundSet(root, 'GET', url, '', jobs);
 save();
 const html = String(get('/modified-backgrounds')?.body);
 const cards = Array.from(html.matchAll(/<fieldset data-background-progress="([^"]+)">([\s\S]*?)<\/fieldset>/g), ([, url, markup]) => {
  const elements = {
   '[data-background-spinner]': {hidden: !/<span [^>]*data-background-spinner(?![^>]* hidden)[^>]*>/.test(markup)},
   '[data-background-preview]': {hidden:true, src:'', getAttribute() { return this.src; }},
   '[data-background-state]': {textContent:'Generating…'},
   '[data-background-error]': {hidden:true, textContent:''},
   '[data-background-generate]': {disabled:true},
   '[data-background-approve]': {disabled:true},
  };
  return {dataset:{backgroundProgress:url}, elements, querySelector: (selector: keyof typeof elements) => elements[selector]};
 });
 const timers: (() => Promise<void>)[] = [];
 const fetch = vi.fn(async (url: string) => {
  const response = get(url);
  return {ok:response?.status === 200, json:async () => JSON.parse(String(response?.body))};
 });
 const reload = vi.fn();
 runInNewContext(String(get('/assets/background-set.js')?.body), {
  document:{querySelector: () => ({
   getAttribute: () => '/modified-backgrounds',
   addEventListener() {},
   querySelectorAll: () => cards,
  })},
  fetch, location:{reload}, setTimeout: (callback: () => Promise<void>) => timers.push(callback),
 });
 const tick = () => Promise.all(timers.splice(0).map(run => run()));
 expect(cards).toHaveLength(2);
 expect(cards.map(card => card.elements['[data-background-spinner]'].hidden)).toEqual([false, false]);
 await tick();
 expect(fetch).toHaveBeenCalledTimes(2);
 const [a, b] = cards.map(card => card.elements);
 expect(a['[data-background-approve]'].disabled).toBe(true);
 views[sources[0]] = {prompt:'', previous:false, approved:false, preview:'001.png'};
 save();
 await tick();
 expect(a['[data-background-preview]']).toMatchObject({hidden:false, src:expect.stringContaining('/home/a_revisions/001.png')});
 expect(a['[data-background-spinner]'].hidden).toBe(true);
 expect(a['[data-background-approve]'].disabled).toBe(false);
 expect(b['[data-background-spinner]'].hidden).toBe(false);
 views[sources[1]] = {prompt:'', previous:false, approved:false, error:'Generation failed.'};
 save();
 await tick();
 expect(b['[data-background-error]']).toEqual({hidden:false, textContent:'Generation failed.'});
 expect(b['[data-background-spinner]'].hidden).toBe(true);
 expect(b['[data-background-generate]'].disabled).toBe(false);
 expect(timers).toHaveLength(0);
 expect(reload).not.toHaveBeenCalled();
});

it('publishes approved views across folders and preserves the draft on failure for retry', async () => {
 const { readFileSync } = await import('node:fs');
 const root = mkdtempSync(join(tmpdir(), 'background-publish-')); roots.push(root);
 const base = join(root,'agent_docs/comic_notes/reference_images/location');
 const { poseCutoutRef } = await import('../editor/poseGeneration');
 mkdirSync(join(base,'../location_poses'),{recursive:true});
 const sources = ['home/a.png','office/b.png'];
 const views: Record<string, object> = {};
 for (const id of sources) {
  const [folder, name] = id.split('/');
  mkdirSync(join(base,folder,name.slice(0,-4)+'_revisions'),{recursive:true});
  writeFileSync(join(base,id),'original');
  writeFileSync(join(base,folder,name.slice(0,-4)+'_revisions/001.png'),'preview-'+id);
  writeFileSync(join(base,id.replace('.png','.scale.json')),JSON.stringify({source:id,widthCm:42}));
  writeFileSync(join(base,id+'.poses.json'),JSON.stringify([{id:'pose',character:folder}]));
  writeFileSync(join(base,'..',poseCutoutRef(id,'pose',folder)),'cutout');
  views[id] = {approved:true,preview:'001.png',prompt:'',previous:false};
 }
 const draft = join(root,'background-set-draft.json');
 const save = () => writeFileSync(draft,JSON.stringify({name:'holiday',sources,views}));
 const publish = () => routeBackgroundSet(root,'POST','/modified-backgrounds',new URLSearchParams([['name','holiday'],...sources.map(id=>['source',id]),['action','publish']]).toString());
 save();
 views[sources[1]] = {...views[sources[1]],approved:false}; save();
 expect(publish()?.status).toBe(422);
 expect(String(routeBackgroundSet(root,'GET','/modified-backgrounds')?.body)).toContain('value="publish" disabled');
 views[sources[1]] = {...views[sources[1]],approved:true}; save();
 mkdirSync(join(base,'home/holiday'),{recursive:true});
 writeFileSync(join(base,'home/holiday/a_holiday.png'),'old');
 writeFileSync(join(base,'office/holiday'),'blocked');
 expect(publish()?.status).toBe(422);
 expect(JSON.parse(readFileSync(draft,'utf8')).views[sources[1]].approved).toBe(true);
 rmSync(join(base,'office/holiday'));
 expect(publish()?.status).toBe(303);
 for (const id of sources) {
  const dest = id.replace(/\/([^/]+)\.png$/, '/holiday/$1_holiday.png');
  expect(readFileSync(join(base,'..',poseCutoutRef(dest,'pose',id.split('/')[0])),'utf8')).toBe('cutout');
  expect(readFileSync(join(base,dest),'utf8')).toBe('preview-'+id);
  expect(JSON.parse(readFileSync(join(base,dest.replace('.png','.scale.json')),'utf8'))).toEqual({source:dest,widthCm:42});
  expect(readFileSync(join(base,dest+'.poses.json'),'utf8')).toBe(readFileSync(join(base,id+'.poses.json'),'utf8'));
  expect(String(routeBackgroundSet(root,'GET','/modified-backgrounds')?.body)).toContain(dest);
 }
 expect(JSON.parse(readFileSync(draft,'utf8')).sources).toEqual([]);
});

