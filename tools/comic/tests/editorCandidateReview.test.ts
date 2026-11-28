import { afterEach, expect, it } from 'vitest';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import sharp from 'sharp';
import { panelsTemplate } from '../panels';
import { EditorJobs } from '../editor/jobs';
import { routeActions } from '../editor/actions';
import { revision } from '../editor/panelEditor';
import { writeCharacterRecord } from '../editor/characterScene';

/**
 * Panel Detail edits pause for review. Speech tweaks generate directly from the editor action.
 */
const roots: string[] = [];
afterEach(() => roots.splice(0).forEach(r => rmSync(r, { recursive: true, force: true })));
const solid = (colour: string | { r: number; g: number; b: number }, size = 400) => sharp({ create: { width: size, height: size, channels: 3, background: colour } }).png().toBuffer();
async function at(path: string, x: number, y: number) {
  const { data, info } = await sharp(path).raw().toBuffer({ resolveWithObject: true });
  const i = (y * info.width + x) * info.channels; return Array.from(data.subarray(i, i + 3));
}
const ID = '000_test';
const box = { x: '100', y: '100', width: '200', height: '150' };

async function fixture() {
  const root = mkdtempSync(join(tmpdir(), 'editor-candidate-review-')); roots.push(root);
  const dir = join(root, 'comic_src', ID); mkdirSync(dir, { recursive: true });
  const panels = panelsTemplate('scene.md');
  panels.panels = [{ ...panels.panels[0], width: 100, height: 100, row: 0, column: 0, background: { mode: 'generate', description: 'A room' }, characters: [] }];
  const text = JSON.stringify(panels);
  writeFileSync(join(dir, 'panels.json'), text);
  writeFileSync(join(dir, 'status.json'), JSON.stringify({ stage: 6, completed: [3, 4, 5], accepted: { '3': [0], '4': [0], '5': [0] } }));
  writeFileSync(join(dir, '00_background.png'), await solid('red'));
  writeFileSync(join(dir, '00_background_and_character.png'), await solid('red'));
  writeFileSync(join(dir, '00_speech.png'), await sharp({ create: { width: 400, height: 400, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } } }).png().toBuffer());
  writeFileSync(join(dir, '00_background_character_speech.png'), await solid('red'));
  const prepared: string[] = [], generated: { prompt: string; inputs: { path: string; role: string }[]; destination: string }[] = [];
  const state = { colour: 'blue', fail: false };
  const codex = { runInteractive: async () => { throw new Error('interactive'); }, runNonInteractive: async (_: string, prompt: string) => {
    if (prompt.startsWith('PREPARE IMAGE REQUEST ONLY.') && prompt.includes('You may NOT rewrite it.')) {
      prepared.push(prompt);
      const instruction = /Source user instruction:\n([\s\S]*?)\n\nWrite ONLY/.exec(prompt)![1];
      writeFileSync(JSON.parse(/Write ONLY this JSON to (.+), with exactly these keys/.exec(prompt)![1]), JSON.stringify({ userInstruction: instruction === '(none)' ? '' : instruction, attach: [], unresolved: [] }));
      return { exitCode: 0, output: '' };
    }
    if (prompt.startsWith('PREPARE IMAGE REQUEST ONLY.')) {
      prepared.push(prompt);
      const output = JSON.parse(/Write ONLY the prepared request JSON to (.+) with this shape:/.exec(prompt)![1]);
      const template = JSON.parse(prompt.split('\n\n').find(s => s.startsWith('{"prompt"'))!);
      const inputs = JSON.parse(/Known image inputs \(inspect and complete this list\): (.+)/.exec(prompt)![1]);
      writeFileSync(output, JSON.stringify({ ...template, prompt: prompt.split('Source instructions to resolve:\n')[1].split('\n\nWrite ONLY')[0], inputs }));
      return { exitCode: 0, output: '' };
    }
    expect(prompt).toMatch(/^GENERATE (REVIEWED )?IMAGE\./);
    const parsed = JSON.parse(prompt.slice(prompt.indexOf('{\n'))), request = { prompt: parsed.prompt, inputs: parsed.attach ?? parsed.inputs, options: parsed.options, destination: parsed.destination };
    generated.push(request);
    if (state.fail) return { exitCode: 1, output: 'boom' };
    writeFileSync(request.destination, await solid(state.colour));
    return { exitCode: 0, output: '' };
  } };
  const jobs = new EditorJobs(root, codex as never);
  const body = (extra: Record<string, string>) => new URLSearchParams({ panel: '1', revision: revision(text), generator: 'character', request: 'add a window', ...extra }).toString();
  const idle = async (j = jobs) => { for (let i = 0; i < 400 && (j.get(ID).tweaking || j.get(ID).state === 'running'); i++) await new Promise(r => setTimeout(r, 5)); };
  const review = () => jobs.get(ID).promptReview!;
  const form = (edits: Record<string, string | string[]> = {}) => {
    const r = review(), f = new URLSearchParams({ revision: r.request.revision, prompt: r.request.prompt, options: JSON.stringify(r.request.options), unresolved: r.request.unresolved.join('\n') });
    for (const i of r.request.inputs) { f.append('path', i.path); f.append('role', i.role); }
    for (const [k, v] of Object.entries(edits)) { f.delete(k); for (const x of [v].flat()) f.append(k, x); }
    return f.toString();
  };
  const held = () => join(jobs.candidatePath(jobs.get(ID)), '00_background_and_character.png');
  return { root, dir, jobs, prepared, generated, state, body, idle, review, form, held };
}

async function regionReview() {
  const f = await fixture();
  expect(routeActions(f.jobs, 'POST', `/comics/${ID}/region`, f.body(box)).status).toBe(303);
  await f.idle();
  return f;
}

it('prepares a region edit for review without any generation run, showing real input bytes and dimensions', async () => {
  const { jobs, prepared, generated, review, dir } = await regionReview();
  expect(jobs.get(ID).state).toBe('awaiting_prompt_review');
  expect(prepared).toHaveLength(1); expect(generated).toHaveLength(0);
  expect(review().flow).toBe('region');
  const [target] = review().request.inputs;
  expect(readFileSync(target.path).equals(readFileSync(join(dir, '00_background_and_character.png')))).toBe(true);
  const page = String(routeActions(jobs, 'GET', `/jobs/${ID}`).body);
  expect(page).toContain('Review image prompt'); expect(page).toContain('<textarea name="prompt"'); expect(page).toContain('400x400 px');
  expect(page).toContain(`?v=${target.digest}`);
  expect(review().request.prompt).toContain('x=100, y=100'); expect(review().request.prompt).toContain('200 pixels wide and 150 pixels high');
  expect(generated).toHaveLength(0); // a page refresh submits nothing
});

it('sends the edited prompt and ordered inputs unchanged, then pastes only the region', async () => {
  const f = await regionReview();
  const extra = join(f.dir, 'extra.png'); writeFileSync(extra, await solid('green'));
  const original = f.review().request.inputs[0];
  routeActions(f.jobs, 'POST', `/jobs/${ID}/prompt/save`, f.form({ prompt: 'EDITED REGION PROMPT', path: [extra, original.path], role: ['extra reference', original.role] }));
  expect(f.generated).toHaveLength(0);
  const saved = f.review().request;
  routeActions(f.jobs, 'POST', `/jobs/${ID}/prompt/submit`, new URLSearchParams({ revision: saved.revision }).toString());
  await f.idle();
  expect(f.generated).toHaveLength(1);
  expect(f.generated[0]).toMatchObject({ prompt: 'EDITED REGION PROMPT', inputs: [{ path: extra, role: 'extra reference' }, { path: original.path, role: original.role }], options: saved.options });
  expect(f.generated[0].destination).not.toBe(saved.destination);
  expect(await at(f.held(), 150, 150)).toEqual([0, 0, 255]);
  expect(await at(f.held(), 99, 100)).toEqual([255, 0, 0]);
  expect(await at(f.held(), 300, 249)).toEqual([255, 0, 0]);
  expect(existsSync(original.path)).toBe(false); // temporary inputs are cleaned up after submission
});

it('cancel makes no generation and leaves the published image and held candidate unchanged', async () => {
  const f = await regionReview();
  const published = readFileSync(join(f.dir, '00_background_and_character.png')), candidate = readFileSync(f.held());
  const response = routeActions(f.jobs, 'POST', `/jobs/${ID}/prompt/cancel`, new URLSearchParams({ revision: f.review().request.revision }).toString());
  expect(response.status).toBe(303);
  expect(f.generated).toHaveLength(0);
  expect(readFileSync(join(f.dir, '00_background_and_character.png')).equals(published)).toBe(true);
  expect(readFileSync(f.held()).equals(candidate)).toBe(true);
  expect(f.jobs.get(ID).state).toBe('awaiting_review');
});

it('rejects duplicate, stale and changed-input submissions', async () => {
  const f = await regionReview();
  const { revision: rev, inputs } = f.review().request;
  expect(routeActions(f.jobs, 'POST', `/jobs/${ID}/prompt/submit`, new URLSearchParams({ revision: 'stale' }).toString()).status).toBe(409);
  writeFileSync(inputs[0].path, await solid('green')); // a replaced input must not be submitted under the old review
  expect(routeActions(f.jobs, 'POST', `/jobs/${ID}/prompt/submit`, new URLSearchParams({ revision: rev }).toString()).status).toBe(409);
  expect(f.generated).toHaveLength(0);
  routeActions(f.jobs, 'POST', `/jobs/${ID}/prompt/save`, f.form());
  const fresh = f.review().request.revision;
  const submit = () => routeActions(f.jobs, 'POST', `/jobs/${ID}/prompt/submit`, new URLSearchParams({ revision: fresh }).toString());
  submit(); submit();
  await f.idle();
  expect(f.generated).toHaveLength(1);
});

it('changed source files and a missing temporary input demand re-preparation; restart never auto-submits', async () => {
  const f = await regionReview();
  const rev = f.review().request.revision;
  const restarted = new EditorJobs(f.root, { runInteractive: async () => { throw new Error('x'); }, runNonInteractive: async () => { throw new Error('restart must not run the agent'); } });
  expect(restarted.get(ID).state).toBe('awaiting_prompt_review');
  rmSync(f.review().request.inputs[0].path);
  expect(() => restarted.submitPromptReview(ID, rev)).toThrow(/changed or is missing/);
  expect(restarted.get(ID).state).toBe('awaiting_prompt_review');
  expect(f.generated).toHaveLength(0);
  // Source change: the published image is replaced after preparation.
  const g = await regionReview();
  writeFileSync(join(g.dir, '00_background_and_character.png'), await solid('green'));
  expect(() => g.jobs.submitPromptReview(ID, g.review().request.revision)).toThrow(/prepare the image prompt again/);
  expect(g.generated).toHaveLength(0);
});

it('a seam fix and a changed retry each create their own review', async () => {
  const f = await regionReview();
  routeActions(f.jobs, 'POST', `/jobs/${ID}/prompt/submit`, new URLSearchParams({ revision: f.review().request.revision }).toString());
  await f.idle();
  expect(f.generated).toHaveLength(1);
  expect(f.jobs.get(ID).state).toBe('awaiting_review');

  routeActions(f.jobs, 'POST', `/jobs/${ID}/seams`);
  await f.idle();
  expect(f.jobs.get(ID).state).toBe('awaiting_prompt_review');
  expect(f.review().flow).toBe('seams');
  expect(f.generated).toHaveLength(1); // not submitted under the earlier approval
  expect(f.review().request.prompt).toContain('Blend only the border'); expect(f.review().request.prompt).toContain('24 pixels');
  expect(f.review().request.prompt).not.toContain('add a window');
  const seamTarget = f.review().request.inputs[0];
  expect(readFileSync(seamTarget.path).equals(readFileSync(f.held()))).toBe(true);
  f.state.colour = 'lime';
  routeActions(f.jobs, 'POST', `/jobs/${ID}/prompt/submit`, new URLSearchParams({ revision: f.review().request.revision }).toString());
  await f.idle();
  expect(f.generated).toHaveLength(2);
  expect(await at(f.held(), 100, 100)).toEqual([0, 255, 0]); // inside the band
  expect(await at(f.held(), 200, 175)).toEqual([0, 0, 255]); // region interior kept

  routeActions(f.jobs, 'POST', `/jobs/${ID}/tweak`, new URLSearchParams({ request: 'a bigger window' }).toString());
  await f.idle();
  expect(f.jobs.get(ID).state).toBe('awaiting_prompt_review');
  expect(f.review().flow).toBe('region'); expect(f.review().request.prompt).toContain('a bigger window');
  expect(f.generated).toHaveLength(2);
});

it('a failed generation keeps the candidate unchanged and a retry creates a fresh review', async () => {
  const f = await regionReview();
  const before = readFileSync(f.held());
  f.state.fail = true;
  routeActions(f.jobs, 'POST', `/jobs/${ID}/prompt/submit`, new URLSearchParams({ revision: f.review().request.revision }).toString());
  await f.idle();
  expect(f.generated).toHaveLength(1);
  expect(f.jobs.get(ID).state).toBe('awaiting_review');
  expect(f.jobs.get(ID).error).toContain('Tweak failed');
  expect(readFileSync(f.held()).equals(before)).toBe(true);
  f.state.fail = false;
  routeActions(f.jobs, 'POST', `/jobs/${ID}/tweak`, new URLSearchParams({ request: 'add a window' }).toString());
  await f.idle();
  expect(f.jobs.get(ID).state).toBe('awaiting_prompt_review');
  expect(f.generated).toHaveLength(1); // the retry waits for its own explicit submission
});

it('generates a speech tweak directly and keys the generated layer back to alpha', async () => {
  const f = await fixture();
  writeCharacterRecord(f.dir, 0);
  f.state.colour = '#ff00ff';
  expect(routeActions(f.jobs, 'POST', `/comics/${ID}/tweak`, f.body({ generator: 'speech', request: 'bigger bubbles' })).status).toBe(303);
  await f.idle();
  expect(f.generated).toHaveLength(1);
  expect(f.jobs.get(ID).error).toBeUndefined();
  expect(f.jobs.get(ID).state).toBe('succeeded');
  expect(f.generated[0].prompt).toContain('bigger bubbles');
  const guide = f.generated[0].inputs[0];
  expect(guide.role).toContain('#FF00FF');
  expect(existsSync(guide.path)).toBe(false);
  const { data } = await sharp(join(f.dir, '00_speech.png')).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  expect(data[3]).toBe(0);
});

it('returns to the speech candidate after a failed generation', async () => {
  const f = await fixture();
  const published = join(f.dir, '00_background_character_speech.png');
  const original = readFileSync(published);
  f.state.fail = true;
  expect(routeActions(f.jobs, 'POST', `/comics/${ID}/tweak`, f.body({ generator: 'speech', request: 'bigger bubbles' })).status).toBe(303);
  await f.idle();
  expect(f.generated).toHaveLength(1);
  expect(f.jobs.get(ID)).toMatchObject({ state: 'awaiting_review', error: expect.stringContaining('Tweak failed') });
  expect(f.jobs.get(ID).promptReview).toBeUndefined();
  expect(readFileSync(published)).toEqual(original);
});
