import { routeEditor, renderComicWithJob, type EditorResponse } from './app';
import { page, escape } from './views';
import type { EditorJobs, Job } from './jobs';
import { progressView, jobPanelSection, candidateUrl, isPanelJob } from './progressView';
import { approvePanel, PanelError, savePanel } from './panelEditor';

const editorLocation = (job: Job): string =>
  `/comics/${encodeURIComponent(job.comic)}${job.kind !== 'panels' ? `?panel=${job.panel}&stage=${job.kind === 'speech' ? 6 : job.kind === 'character' ? 5 : 4}` : ''}`;

/** GET only observes state; every mutation uses POST followed by a redirect. */
export function routeActions(jobs: EditorJobs, method: string, rawPath: string, body = ''): EditorResponse {
  const html = (status: number, title: string, content: string): EditorResponse => ({ status, type: 'text/html; charset=utf-8', body: page(title, content) });
  const redirect = (location: string): EditorResponse => ({ status: 303, type: 'text/plain', body: '', location });
  const path = rawPath.split('?')[0];
  try {
    const stitch = /^\/comics\/([^/]+)\/stitch$/.exec(path);
    if (method === 'POST' && stitch) return redirect(`/jobs/${encodeURIComponent(jobs.stitch(decodeURIComponent(stitch[1])).id)}`);
    const edit = /^\/comics\/([^/]+)\/(save|approve|background|character|speech)$/.exec(path);
    if (method === 'POST' && edit) {
      const name = decodeURIComponent(edit[1]);
      const form = new URLSearchParams(body);
      if (edit[2] === 'background' || edit[2] === 'character' || edit[2] === 'speech') return redirect(`/jobs/${encodeURIComponent(jobs.background(name, Number(form.get('panel')), edit[2], form.get('instructions') ?? '').id)}`);
      if (jobs.list().some(job => job.comic === name && job.state === 'running')) throw new PanelError('Wait for generation to finish.', 409);
      const next = edit[2] === 'approve' ? approvePanel(jobs.root, name, form)
        : (savePanel(jobs.root, name, form), { panel: Number(form.get('panel')), stage: 3 });
      if (edit[2] === 'approve' && next.stage === 7) jobs.stitch(name);
      return redirect(`/comics/${encodeURIComponent(name)}?panel=${next.panel}&stage=${next.stage}`);
    }
    if (method === 'POST' && path === '/jobs') return redirect(`/jobs/${encodeURIComponent(jobs.start(new URLSearchParams(body).get('source') || '').id)}`);
    const match = /^\/jobs\/([^/]+)(\/retry|\/accept|\/reject|\/tweak)?$/.exec(path);
    if (method === 'POST' && match?.[2] === '/tweak') {
      const id = decodeURIComponent(match[1]);
      jobs.tweak(id, new URLSearchParams(body).get('request') ?? '');
      return redirect(`/jobs/${encodeURIComponent(id)}`);
    }
    if (method === 'POST' && (match?.[2] === '/accept' || match?.[2] === '/reject')) {
      const id = decodeURIComponent(match[1]);
      return redirect(editorLocation(match[2] === '/accept' ? jobs.accept(id) : jobs.reject(id)));
    }
    if (method === 'POST' && match?.[2]) return redirect(`/jobs/${encodeURIComponent(jobs.retry(decodeURIComponent(match[1])).id)}`);
    if (method !== 'GET' && method !== 'HEAD') return html(405, 'Method not allowed', 'Use the page forms to start generation.');
    const comic = /^\/comics\/([^/]+)$/.exec(path);
    const pending = comic && jobs.list().find(job => job.comic === decodeURIComponent(comic[1]) && job.state !== 'succeeded');
    const search = rawPath.includes('?') ? rawPath.slice(rawPath.indexOf('?')) : '';
    if (pending) return redirect(`/jobs/${encodeURIComponent(pending.id)}${isPanelJob(pending) ? search : ''}`);
    if (path === '/new') return html(200, 'Start New Comic', `<nav><a href="/">← All comics</a></nav><h1>Start New Comic</h1>${jobs.list().filter(job => job.state !== 'succeeded').map(job => `<p><a href="/jobs/${encodeURIComponent(job.id)}">${escape(job.comic)} — ${job.state === 'running' ? 'Generation pending' : 'Generation failed: resume or retry'}</a></p>`).join('')}<p>Choose an unused situation to generate its initial panel descriptions.</p>${jobs.situations().map(source => `<form method="post" action="/jobs"><input type="hidden" name="source" value="${escape(source)}"><button type="submit">${escape(source)}</button></form>`).join('') || '<p>No unused situations available.</p>'}`);
    if (match && !match[2]) {
      const job = jobs.get(decodeURIComponent(match[1]));
      if (job.kind === 'stitch' && job.state === 'succeeded') return redirect(`/comics/${encodeURIComponent(job.comic)}?panel=0&stage=7`);
      if (job.state === 'succeeded') return redirect(editorLocation(job));
      const stage = job.kind === 'speech' ? 6 : job.kind === 'character' ? 5 : 4;
      const embedded = isPanelJob(job) && job.panel ? renderComicWithJob(jobs.root, job.comic, new URLSearchParams(search), { panel: job.panel, stage, html: jobPanelSection(job), image: candidateUrl(job) }) : undefined;
      if (embedded) return { status: 200, type: 'text/html; charset=utf-8', body: embedded, ...(job.state === 'running' || job.tweaking ? { refresh: '2' } : {}) };
      return { ...html(200, 'Panel descriptions', progressView(job)), ...(job.state === 'running' || job.tweaking ? { refresh: '2' } : {}) };
    }
    return routeEditor(jobs.root, rawPath);
  } catch (error) { return html(error instanceof PanelError ? error.status : 409, 'Cannot complete action', `<p role="alert">${escape((error as Error).message)}</p><p>Your last valid files are preserved. Use Back to recover your form entries, or reopen to load current data.</p><a href="${/^\/comics\/[^/]+\/(save|approve|background|character|speech)$/.test(path) ? escape(path.replace(/\/(save|approve|background|character|speech)$/, '')) : '/new'}">Reopen</a>`); }
}




