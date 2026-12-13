import { afterEach, describe, expect, it } from 'vitest';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync, symlinkSync, unlinkSync, utimesSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import sharp from 'sharp';
import { panelsTemplate } from '../panels';
import { routeEditor } from '../editor/app';

const roots: string[] = [];
function fixture() {
  const root = mkdtempSync(join(tmpdir(), 'comic-editor-'));
  roots.push(root);
  function comic(name: string, title: string, stage = 3) {
    const dir = join(root, 'comic_src', name);
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, 'panels.json'), JSON.stringify({ ...panelsTemplate('scene.md'), title }));
    writeFileSync(join(dir, 'status.json'), JSON.stringify({ stage, completed: [] }));
    return dir;
  }
  return { root, comic };
}
afterEach(() => roots.splice(0).forEach(root => rmSync(root, { recursive: true, force: true })));

describe('local editor routes', () => {
  it('lists finished, unfinished, empty and malformed comics independently and opens the selected comic', async () => {
    const { root, comic } = fixture();
    const png = await sharp({ create: { width: 2, height: 2, channels: 4, background: 'red' } }).png().toBuffer();
    writeFileSync(join(comic('000_done', 'Finished', 8), 'comic_full.png'), png);
    const partial = comic('001_partial', '<Unfinished>');
    writeFileSync(join(partial, '00_background.png'), png);
    writeFileSync(join(partial, '01_background_character_speech.png'), png);
    utimesSync(join(partial, '00_background.png'), 100, 100);
    utimesSync(join(partial, '01_background_character_speech.png'), 200, 200);
    comic('002_empty', 'No images');
    writeFileSync(join(comic('003_broken', 'Broken'), 'panels.json'), '{');
    writeFileSync(join(comic('004_status', 'Bad status'), 'status.json'), '{}');
    const response = routeEditor(root, '/');
    expect(response.status).toBe(200);
    const html = String(response.body);
    expect(html).toContain('Finished');
    expect(html).toContain('&lt;Unfinished&gt;');
    expect(html).toContain('No artwork yet');
    expect(html).toContain('Invalid panels.json');
    expect(html).toContain('status.json');
    expect(html).toContain('/comics/001_partial');
    expect(html).toContain('01_background_character_speech.png');
    const opened = routeEditor(root, '/comics/001_partial');
    expect(opened.status).toBe(200);
    expect(String(opened.body)).toContain('Panel 1');
    utimesSync(join(partial, '00_background.png'), 300, 300);
    expect(String(routeEditor(root, '/').body)).toContain('/001_partial/00_background.png');
    const changed = { ...panelsTemplate('scene.md'), title: 'External edit' };
    writeFileSync(join(partial, 'panels.json'), JSON.stringify(changed));
    expect(String(routeEditor(root, '/comics/001_partial').body)).toContain('External edit');
    expect(routeEditor(root, '/assets/comics/000_done/comic_full.png').body).toEqual(png);
    expect(routeEditor(root, '/comics/003_broken').status).toBe(422);
    expect(routeEditor(root, '/comics/missing').status).toBe(404);
  });

  it('constrains assets to image files in comic/reference roots, including real paths', () => {
    const { root, comic } = fixture();
    const dir = comic('000_test', 'Test');
    writeFileSync(join(root, 'secret.png'), 'secret');
    const refs = join(root, 'agent_docs/comic_notes/reference_images');
    mkdirSync(refs, { recursive: true });
    writeFileSync(join(refs, 'room.png'), 'reference');
    expect(routeEditor(root, '/assets/references/room.png').body).toEqual(Buffer.from('reference'));
    for (const path of ['/assets/comics/../../secret.png', '/assets/comics/%2e%2e/%2e%2e/secret.png', '/assets/comics/..%5c..%5csecret.png', '/assets/comics/000_test/panels.json', '/assets/references/%00.png', '/assets/references/C:%5csecret.png']) {
      expect(routeEditor(root, path).status).toBeGreaterThanOrEqual(400);
    }
    const escape = join(dir, 'escape');
    symlinkSync(root, escape, 'junction');
    try {
      expect(routeEditor(root, '/assets/comics/000_test/escape/secret.png').status).toBe(404);
      expect(routeEditor(root, '/comics/000_test%2fescape').status).toBe(404);
    } finally {
      unlinkSync(escape);
    }
  });

  it('renders a useful empty catalog', () => {
    const { root } = fixture();
    expect(String(routeEditor(root, '/').body)).toContain('No comics yet');
  });
});

