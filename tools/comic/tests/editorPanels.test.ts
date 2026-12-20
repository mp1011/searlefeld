import { afterEach, expect, it } from 'vitest';
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { panelsTemplate } from '../panels';
import { readStatus } from '../status';
import { approvePanel, initialSelection, nextSelection, revision, savePanel } from '../editor/panelEditor';
import { routeActions } from '../editor/actions';
import { routeEditor } from '../editor/app';
import { EditorJobs } from '../editor/jobs';

const roots: string[] = [];
afterEach(() => roots.splice(0).forEach(root => rmSync(root, { recursive: true, force: true })));
function fixture() {
  const root = mkdtempSync(join(tmpdir(), 'editor-panels-')); roots.push(root);
  const dir = join(root, 'comic_src', '000_test'); mkdirSync(dir, { recursive: true });
  const panels = { ...panelsTemplate('scene.md'), title: 'Test', extra: 'keep' };
  panels.panels = panels.panels.slice(0, 2).map((p, i) => ({ ...p, width: 100, height: 50, row: i, column: 0, style: 'inked' as const }));
  Object.assign(panels.panels[0].characters[0], { extra: 'identity' });
  writeFileSync(join(dir, 'panels.json'), JSON.stringify(panels));
  writeFileSync(join(dir, 'status.json'), JSON.stringify({ stage: 3, completed: [1, 2], extra: 'status' }));
  const text = () => readFileSync(join(dir, 'panels.json'), 'utf8');
  const form = () => new URLSearchParams({ revision: revision(text()), panel: '1', title: 'Edited', width: '100', height: '60', row: '0', column: '0', mode: 'reference', reference: '', description: 'A room', foreground: 'sofa', characterCount: '2', 'character.0.character': 'Max', 'character.0.action': 'Sitting left', 'character.0.mood': 'Happy', 'character.0.dialogue': '<Hello>', 'character.1.character': 'Roko', 'character.1.action': 'Standing', 'character.1.mood': 'Calm', 'character.1.dialogue': '' });
  return { root, dir, text, form };
}
it('round trips editable fields, preserving unknown fields, other panels, status and artwork', () => {
  const f = fixture();
  const before = JSON.parse(f.text());
  const status = readFileSync(join(f.dir, 'status.json'), 'utf8');
  writeFileSync(join(f.dir, '00_background_character_speech.png'), 'untouched');
  const form = f.form(); form.set('mode', 'generate');
  savePanel(f.root, '000_test', form);
  const saved = JSON.parse(f.text());
  expect(saved).toMatchObject({ title: 'Edited', source: 'scene.md', extra: 'keep' });
  expect(saved.panels[0]).toMatchObject({ style: 'inked', height: 60, background: { mode: 'generate', description: 'A room', foreground: 'sofa' }, characters: [{ character: 'Max', action: 'Sitting left', mood: 'Happy', dialogue: '<Hello>', extra: 'identity' }, { character: 'Roko' }] });
  expect(saved.panels[1]).toEqual(before.panels[1]);
  expect(readFileSync(join(f.dir, 'status.json'), 'utf8')).toBe(status);
  expect(readFileSync(join(f.dir, '00_background_character_speech.png'), 'utf8')).toBe('untouched');
  const html = String(routeEditor(f.root, '/comics/000_test?panel=1&stage=3').body);
  expect(html).toContain('&lt;Hello&gt;'); expect(html).toContain('Sitting left'); expect(html).toContain('Full Comic');
});
it('rejects invalid schema/layout and stale forms without changing persisted data', () => {
  const f = fixture(); const original = f.text();
  for (const [key, value] of [['height', ''], ['mode', 'other'], ['characterCount', '-1']]) {
    const form = f.form(); form.set(key, value);
    expect(() => savePanel(f.root, '000_test', form)).toThrow(); expect(f.text()).toBe(original);
  }
  const form = f.form(); writeFileSync(join(f.dir, 'panels.json'), original + '\n');
  expect(() => savePanel(f.root, '000_test', form)).toThrow(/changed|conflict/i);
  expect(f.text()).toBe(original + '\n');
  expect(() => savePanel(f.root, '../000_test', form)).toThrow();
});
it('saves and approves panels whose sizes are momentarily inconsistent, and only rejects them when generating an image', () => {
  const f = fixture(); const jobs = new EditorJobs(f.root, {} as never);
  const form = f.form(); form.set('width', '70');
  expect(() => savePanel(f.root, '000_test', form)).not.toThrow();
  expect(JSON.parse(f.text()).panels[0].width).toBe(70);
  expect(() => approvePanel(f.root, '000_test', new URLSearchParams({ panel: '1', stage: '3', revision: revision(f.text()) }))).not.toThrow();
  expect(() => jobs.background('000_test', 1)).toThrow(/summing to/);
});
it('persists review acceptance and next selection, including revisits with downstream approval intact', () => {
  const f = fixture();
  writeFileSync(join(f.dir, 'status.json'), JSON.stringify({ stage: 7, completed: [1, 2, 3, 4, 5, 6], accepted: { '3': [0, 1], '4': [0, 1], '5': [0, 1], '6': [0, 1] }, extra: 'status' }));
  const approve = (panel: string) => approvePanel(f.root, '000_test', new URLSearchParams({ panel, stage: '3', revision: revision(f.text()) }));
  expect(approve('1')).toEqual({ stage: 3, panel: 2 });
  expect(initialSelection(readStatus(f.dir), 2)).toEqual({ stage: 3, panel: 2 });
  expect(approve('2')).toEqual({ stage: 4, panel: 1 });
  const status = JSON.parse(readFileSync(join(f.dir, 'status.json'), 'utf8'));
  expect(status.accepted).toEqual({ '3': [0, 1], '4': [0, 1], '5': [0, 1], '6': [0, 1] });
  expect(status.extra).toBe('status'); expect(status.completed).toContain(6);
  expect(nextSelection({ stage: 6, panel: 2 }, 2)).toEqual({ stage: 7, panel: 0 });
});
it('starts from the first unapproved review, completes the stage only after every panel is accepted', () => {
  const f = fixture();
  const form = (panel: string) => new URLSearchParams({ panel, stage: '3', revision: revision(f.text()) });
  approvePanel(f.root, '000_test', form('2'));
  expect(readStatus(f.dir).completed).not.toContain(3);
  expect(initialSelection(readStatus(f.dir), 2)).toEqual({ stage: 3, panel: 1 });
  approvePanel(f.root, '000_test', form('1'));
  expect(readStatus(f.dir).completed).toContain(3);
  expect(readStatus(f.dir).stage).toBe(4);
});
it('shows the first unfinished review step for each panel in the sidebar', () => {
  const f = fixture();
  const labels = (accepted?: Record<string, number[]>, completed = [1, 2, 3, 4, 5]) => {
    writeFileSync(join(f.dir, 'status.json'), JSON.stringify({ stage: 6, completed, accepted }));
    const html = String(routeEditor(f.root, '/comics/000_test?panel=1&stage=3').body);
    const sidebar = html.match(/<aside class="panels"[^>]*>(.*?)<\/aside>/)?.[1] ?? '';
    return [...sidebar.matchAll(/<small>\s*([^<]+)<\/small>/g)].map(match => match[1]);
  };

  expect(labels()).toEqual(['Pending Panel Approval', 'Pending Panel Approval']);
  expect(labels({ '3': [0, 1], '4': [1], '5': [0, 1] })).toEqual([
    'Pending Background Approval', 'Pending Character Placement',
  ]);
  expect(labels({ '3': [0, 1], '4': [0, 1], '5': [0, 1], '6': [0, 1] }, [1, 2, 3, 4, 5, 6, 7]))
    .toEqual(['Reviewed', 'Reviewed']);

  for (const index of ['00', '01']) writeFileSync(join(f.dir, `${index}_character_placement.png`), 'fixture');
  const approved = { '3': [0, 1], '4': [0, 1], '5': [1] };
  expect(labels(approved)).toEqual(['Pending Panel Detail Approval', 'Pending Speech Approval']);
  expect(labels({ ...approved, '6': [1] })).toEqual(['Pending Panel Detail Approval', 'Reviewed']);
});
it('routes rendered forms through save/approve redirects and reports conflict or validation errors', () => {
  const f = fixture(); const jobs = new EditorJobs(f.root, {} as never);
  const form = f.form(); form.set('mode', 'generate');
  const result = routeActions(jobs, 'POST', '/comics/000_test/save', form.toString());
  expect(result.status).toBe(303); expect(result.location).toBe('/comics/000_test?panel=1&stage=3');
  const invalid = f.form(); invalid.set('characterCount', '-1');
  const rejected = routeActions(jobs, 'POST', '/comics/000_test/save', invalid.toString());
  expect(rejected.status).toBe(422); expect(String(rejected.body)).toContain('character count');
  expect(routeActions(jobs, 'POST', '/comics/000_test/save', form.toString()).status).toBe(409);
  const approval = new URLSearchParams({ panel: '1', stage: '3', revision: revision(f.text()) });
  expect(routeActions(jobs, 'POST', '/comics/000_test/approve', approval.toString()).location).toBe('/comics/000_test?panel=2&stage=3');
  expect(String(routeActions(jobs, 'GET', '/comics/000_test').body)).toContain('Panel 2');
  expect(routeActions(jobs, 'POST', '/comics/000_test/save', '').status).toBeGreaterThanOrEqual(400);
});
// Read the server-rendered form just as a browser submission would, including escaped values.
function renderedForm(html: string, action: string) {
  const markup = [...html.matchAll(/<form\b[^>]*action="([^"]+)"[^>]*>([\s\S]*?)<\/form>/g)].find(match => match[1] === action)?.[2];
  if (!markup) throw new Error(`Missing form ${action}`);
  const decode = (text: string) => text.replace(/&(amp|lt|gt|quot|#39);/g, (_, entity: string) => ({ amp: '&', lt: '<', gt: '>', quot: '"', '#39': "'" })[entity]!);
  const form = new URLSearchParams();
  for (const match of markup.matchAll(/<input\b[^>]*name="([^"]+)"[^>]*value="([^"]*)"[^>]*>/g)) form.set(match[1], decode(match[2]));
  for (const match of markup.matchAll(/<textarea name="([^"]+)">([\s\S]*?)<\/textarea>/g)) form.set(match[1], decode(match[2]));
  for (const match of markup.matchAll(/<select name="([^"]+)">([\s\S]*?)<\/select>/g)) {
    const option = /<option value="([^"]+)" selected>/.exec(match[2]);
    if (!option) throw new Error('No selected option');
    form.set(match[1], decode(option[1]));
  }
  return form;
}
it('submits the actual rendered forms, edits references/layout/dialogue, and adds/removes character entries', () => {
  const f = fixture(); const jobs = new EditorJobs(f.root, {} as never);
  const refs = join(f.root, 'agent_docs/comic_notes/reference_images'); mkdirSync(refs, { recursive: true });
  writeFileSync(join(refs, 'room.png'), 'fixture');
  const action = '/comics/000_test/save';
  const html = () => String(routeActions(jobs, 'GET', '/comics/000_test?panel=1&stage=3').body);
  const form = () => renderedForm(html(), action);
  const seed = f.form(); seed.set('reference', 'room.png'); seed.set('mode', 'reference');
  savePanel(f.root, '000_test', seed);
  expect(form().has('mode')).toBe(false);
  expect(form().has('reference')).toBe(false);
  expect(html()).toContain('>Remove this Character</button>');
  expect(html()).toContain('>Add Character</button>');
  const edit = form(); edit.set('title', 'A & B'); edit.set('character.0.dialogue', '<Hi> & "Bye"'); edit.set('column', '2');
  expect(routeActions(jobs, 'POST', action, edit.toString()).status).toBe(303);
  expect(form().get('character.0.dialogue')).toBe('<Hi> & "Bye"');
  expect(form().get('column')).toBe('2');
  expect(form().get('title')).toBe('A & B');
  const add = form(); add.set('characterOp', 'add');
  expect(routeActions(jobs, 'POST', action, add.toString()).status).toBe(303);
  expect(form().get('characterCount')).toBe('3');
  const remove = form(); remove.set('characterOp', 'remove:1');
  expect(routeActions(jobs, 'POST', action, remove.toString()).status).toBe(303);
  expect(form().get('characterCount')).toBe('2');
  expect(JSON.parse(f.text()).panels[0].characters[0].extra).toBe('identity');
  const missing = form(); missing.set('reference', 'missing.png');
  expect(routeActions(jobs, 'POST', action, missing.toString()).status).toBe(422);
  expect(JSON.parse(f.text()).panels[0].background).toMatchObject({ mode: 'reference', reference: 'room.png' });
});
it('walks review in order after reload, leaves GET selection independent of persisted state', () => {
  const f = fixture(); const jobs = new EditorJobs(f.root, {} as never);
  for (const panel of [1, 2]) {
    const url = `/comics/000_test?panel=${panel}&stage=3`;
    const html = String(routeActions(jobs, 'GET', url).body);
    const form = renderedForm(html, '/comics/000_test/approve');
    expect(form.get('panel')).toBe(String(panel));
    const result = routeActions(jobs, 'POST', '/comics/000_test/approve', form.toString());
    expect(result.location).toBe(panel === 1 ? '/comics/000_test?panel=2&stage=3' : '/comics/000_test?panel=1&stage=4');
    expect(routeActions(new EditorJobs(f.root, {} as never), 'GET', result.location!).status).toBe(200);
  }
  const before = readFileSync(join(f.dir, 'status.json'), 'utf8');
  const revisit = String(routeActions(jobs, 'GET', '/comics/000_test?panel=1&stage=3').body);
  expect(renderedForm(revisit, '/comics/000_test/approve').get('panel')).toBe('1');
  expect(readFileSync(join(f.dir, 'status.json'), 'utf8')).toBe(before);
  expect(String(routeActions(jobs, 'GET', '/comics/000_test?panel=0&stage=7').body)).toContain('No assembled comic yet');
});
