import { afterEach, describe, expect, it } from 'vitest';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { panelsTemplate } from '../panels';
import { EditorJobs } from '../editor/jobs';
import { routeActions } from '../editor/actions';
import { routeEditor } from '../editor/app';
import { revision } from '../editor/panelEditor';
import { advanceStage, canAdvance, currentStage, returnToStage, navigationEpoch } from '../navigation';
import { inputDigests, assertInputsUnchanged } from '../staged';
import { readStatus } from '../status';

const roots: string[] = [];
afterEach(() => roots.splice(0).forEach(r => rmSync(r, { recursive: true, force: true })));

function fixture() {
  const root = mkdtempSync(join(tmpdir(), 'nav-')); roots.push(root);
  const dir = join(root, 'comic_src/000_test'); mkdirSync(dir, { recursive: true });
  const panels = panelsTemplate('scene.md');
  panels.panels = [panels.panels[0], { ...panels.panels[0] }];
  writeFileSync(join(dir, 'panels.json'), JSON.stringify(panels));
  writeFileSync(join(dir, 'status.json'), JSON.stringify({ stage: 3, completed: [1, 2], accepted: { '3': [0, 1], '4': [0, 1] }, navigation: { stage: 1, epoch: 0 } }));
  const touch = (...names: string[]) => names.forEach(n => writeFileSync(join(dir, n), 'x'));
  return { root, dir, touch };
}

describe('comic-wide navigation', () => {
  it('starts at Panel Review and advances once panels.json is valid', () => {
    const { dir } = fixture();
    expect(currentStage(dir)).toBe(1);
    expect(canAdvance(dir).ok).toBe(true);
    expect(advanceStage(dir)).toBe(2);
    expect(readStatus(dir).navigation?.stage).toBe(2);
  });

  it('refuses Background Generation advance until every panel has a background', () => {
    const { dir, touch } = fixture(); advanceStage(dir);
    touch('00_background.png');
    expect(canAdvance(dir).ok).toBe(false);
    expect(() => advanceStage(dir)).toThrow(/not finished/);
    touch('01_background.png');
    expect(advanceStage(dir)).toBe(3);
  });

  it('unlocks Speech after the first Panel Detail artifact', () => {
    const { dir, touch } = fixture();
    touch('00_background.png', '01_background.png', 'full_background.png', '00_character_placement.png', '01_character_placement.png');
    for (let i = 0; i < 4; i++) advanceStage(dir);
    expect(currentStage(dir)).toBe(5);
    expect(canAdvance(dir).ok).toBe(false);
    touch('full_detail.png');
    expect(advanceStage(dir)).toBe(6);
  });

  it('returns to any earlier stage and advances again with the saved files and approvals intact', () => {
    const { root, dir, touch } = fixture();
    const artifacts = ['00_background.png', '01_background.png', 'full_background.png', '00_character_placement.png', '01_character_placement.png', 'character_measurements.png', '00_measure.json', 'all_characters.png', 'full_comic.png', '00_speech.png', '.candidates/held.png'];
    mkdirSync(join(dir, '.candidates'));
    touch(...artifacts);
    const accepted = { '3': [0, 1], '4': [0, 1], '5': [0, 1], '6': [0, 1] };
    writeFileSync(join(dir, 'status.json'), JSON.stringify({ ...readStatus(dir), accepted }));
    for (let i = 0; i < 5; i++) advanceStage(dir);
    const jobs = new EditorJobs(root);
    const navigate = (to: string | number) => routeActions(jobs, 'POST', '/comics/000_test/navigate', `to=${to}&panel=2`);
    const expectPreserved = () => {
      for (const name of artifacts) expect(readFileSync(join(dir, name), 'utf8'), name).toBe('x');
      expect(readStatus(dir).accepted).toEqual(accepted);
    };
    for (let stage = 5; stage >= 1; stage--) {
      expect(navigate(stage).status).toBe(303);
      expect(currentStage(dir)).toBe(stage);
      expectPreserved();
    }
    for (let stage = 2; stage <= 6; stage++) {
      expect(navigate('next').status).toBe(303);
      expect(currentStage(dir)).toBe(stage);
      expectPreserved();
    }
  });

  it('keeps the stage when reopened and cannot jump forward', () => {
    const { dir, touch } = fixture();
    touch('00_background.png', '01_background.png');
    advanceStage(dir); advanceStage(dir);
    expect(currentStage(dir)).toBe(3);
    expect(() => returnToStage(dir, 5)).toThrow();
  });

  it('invalidates a job started before a rollback', () => {
    const { dir, touch } = fixture();
    touch('00_background.png', '01_background.png', 'full_background.png');
    advanceStage(dir); advanceStage(dir); advanceStage(dir);
    const inputs = inputDigests(dir, ['panels.json']);
    expect(() => assertInputsUnchanged(dir, inputs)).not.toThrow();
    returnToStage(dir, 2);
    expect(navigationEpoch(dir)).toBe(1);
    expect(() => assertInputsUnchanged(dir, inputs)).toThrow(/earlier stage/);
  });
});

describe('navigation in the editor', () => {
  it('selecting another panel does not change the stage or roll anything back', () => {
    const { root, dir, touch } = fixture();
    touch('00_background.png', '01_background.png', 'full_background.png');
    advanceStage(dir); advanceStage(dir);
    const before = readFileSync(join(dir, 'status.json'), 'utf8');
    const res = routeEditor(root, '/comics/000_test?panel=2&stage=3');
    const html = String(res.body);
    const stages = /<nav[^>]*aria-label="Comic stages"[^>]*>(.*?)<\/nav>/.exec(html)?.[1];
    expect(stages).toContain('data-state="completed"');
    expect(stages).toContain('data-state="active" aria-current="step">3. Full Background');
    expect(stages).toContain('data-state="upcoming">4. Place Characters');
    expect(html).not.toContain('aria-label="Phase"');
    expect(readFileSync(join(dir, 'status.json'), 'utf8')).toBe(before);
    expect(existsSync(join(dir, 'full_background.png'))).toBe(true);
  });

  it('requires both saved backgrounds and recorded approvals before advancing from Background Generation', () => {
    const { root, dir, touch } = fixture();
    writeFileSync(join(dir, 'status.json'), JSON.stringify({ ...readStatus(dir), accepted: { '3': [0, 1] } }));
    const jobs = new EditorJobs(root);
    const post = (to: string) => routeActions(jobs, 'POST', '/comics/000_test/navigate', `to=${to}&panel=2`);
    const background = post('next');
    expect(background.location).toBe('/comics/000_test?panel=2&stage=4');
    expect(String(routeActions(jobs, 'GET', background.location!).body)).toContain('Edit Crop');
    expect(currentStage(dir)).toBe(2);
    expect(post('next').status).toBe(409);
    touch('00_background.png', '01_background.png');
    const blocked = post('next');
    expect(blocked.status).toBe(409);
    expect(blocked.body).toContain('Approve the backgrounds for panels 1, 2.');
    const page = () => String(routeActions(jobs, 'GET', background.location!).body);
    expect(page()).toContain('Approve the backgrounds for panels 1, 2.');
    const approve = (panel: number) => {
      const token = revision(readFileSync(join(dir, 'panels.json'), 'utf8'));
      return routeActions(jobs, 'POST', '/comics/000_test/approve', `panel=${panel}&stage=4&revision=${token}`);
    };
    expect(approve(1).status).toBe(303);
    expect(page()).toContain('Approve the background for panel 2.');
    expect(approve(2).location).toBe(background.location);
    expect(page()).not.toContain('Approve the background for panel 2.');
    const full = post('next');
    expect(full.location).toBe('/comics/000_test?panel=2&stage=7');
    expect(String(routeActions(jobs, 'GET', full.location!).body)).toContain('Generate Full Background');
    touch('full_background.png');
    const placement = post('next');
    expect(String(routeActions(jobs, 'GET', placement.location!).body)).toContain('Place Characters · Panel 2');
    expect(post('1').location).toBe('/comics/000_test?panel=2&stage=3');
    expect(currentStage(dir)).toBe(1);
  });

  it('opens Place Characters directly when the stage is inferred from an older workspace', () => {
    const { root, dir, touch } = fixture();
    writeFileSync(join(dir, 'status.json'), JSON.stringify({
      stage: 5, completed: [1, 2, 3, 4], editorSelection: { stage: 5, panel: 2 },
    }));
    touch('00_background.png', '01_background.png', 'full_background.png');
    expect(currentStage(dir)).toBe(4);
    const page = (query = '') => String(routeEditor(root, `/comics/000_test${query}`).body);
    expect(page()).toContain('Place Characters · Panel 2');
    expect(page()).not.toContain('data-region="prompt"');
    expect(page('?panel=1&stage=8')).toContain('Place Characters · Panel 1');
  });
});
