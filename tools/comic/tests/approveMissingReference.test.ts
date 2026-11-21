import { afterEach, expect, it } from 'vitest';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { panelsTemplate } from '../panels';
import { approvePanel, revision } from '../editor/panelEditor';

const roots: string[] = [];
afterEach(() => roots.splice(0).forEach(r => rmSync(r, { recursive: true, force: true })));

it('approving an image does not need background references that no longer exist', () => {
  const root = mkdtempSync(join(tmpdir(), 'approve-ref-')); roots.push(root);
  const dir = join(root, 'comic_src/000_test'); mkdirSync(dir, { recursive: true });
  const panels = panelsTemplate('scene.md');
  panels.panels[0].background.reference = 'location/apartment/deleted.png';
  const text = JSON.stringify(panels);
  writeFileSync(join(dir, 'panels.json'), text);
  writeFileSync(join(dir, 'status.json'), JSON.stringify({ stage: 3, completed: [2], accepted: {} }));
  expect(() => approvePanel(root, '000_test', new URLSearchParams({ revision: revision(text), panel: '1', stage: '3' }))).not.toThrow();
});
