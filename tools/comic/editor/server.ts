import { createServer } from 'node:http';
import { fileURLToPath } from 'node:url';
import { routeActions, routeCropAction } from './actions';
import { EditorJobs } from './jobs';
import { createCodex } from '../codex';
import { withGenerationRules } from '../generationRules';

const repoRoot = fileURLToPath(new URL('../../../', import.meta.url));
const port = Number(process.env.COMIC_EDITOR_PORT || 4310);
if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('COMIC_EDITOR_PORT must be an integer from 1 to 65535');
const jobs = new EditorJobs(repoRoot, withGenerationRules(createCodex(), message => console.warn(message)));
const server = createServer(async (request, response) => {
  if (request.headers.host !== `127.0.0.1:${port}` && request.headers.host !== `localhost:${port}`) {
    response.writeHead(403); response.end('Use the local editor address'); return;
  }
  let body = '';
  if (request.method === 'POST') {
    // Reject cross-origin form submissions to this local mutation endpoint.
    if (request.headers.origin !== `http://${request.headers.host}` ||
        !/^application\/x-www-form-urlencoded(?:;|$)/i.test(request.headers['content-type'] || '')) {
      response.writeHead(403); response.end('Invalid form origin or content type'); return;
    }
    for await (const chunk of request) {
      body += chunk;
      if (Buffer.byteLength(body) > 262144) { response.writeHead(413); response.end(); return; }
    }
  }
  const result = (await routeCropAction(jobs, request.method || 'GET', request.url || '/', body)) ?? routeActions(jobs, request.method || 'GET', request.url || '/', body);
  response.writeHead(result.status, {
    'Content-Type': result.type,
    ...(result.location ? { Location: result.location } : {}),
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
    'Content-Security-Policy': "default-src 'none'; img-src 'self'; connect-src 'self'; script-src 'self'; style-src 'unsafe-inline'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'",
  });
  response.end(request.method === 'HEAD' ? undefined : result.body);
});
server.on('error', error => { console.error(`Cannot start Image Creator: ${error.message}`); process.exitCode = 1; });
server.listen(port, '127.0.0.1', () => console.log(`Image Creator: http://127.0.0.1:${port} (Ctrl+C to stop)`));
