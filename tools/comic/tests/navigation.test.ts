import { afterEach, describe, expect, it } from 'vitest';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import sharp from 'sharp';
import { panelsTemplate } from '../panels';
import { EditorJobs } from '../editor/jobs';
import { routeActions } from '../editor/actions';
import { routeEditor } from '../editor/app';
import { revision } from '../editor/panelEditor';
import { advanceStage, BACKGROUND_ADJUST_STAGE, canAdvance, currentStage, returnToStage, navigationEpoch } from '../navigation';
import { inputDigests, assertInputsUnchanged } from '../staged';
import { readStatus } from '../status';
import type { Codex } from '../codex';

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
    expect(advanceStage(dir)).toBe(BACKGROUND_ADJUST_STAGE);
  });

  it('unlocks Speech after the first Panel Detail artifact', () => {
    const { dir, touch } = fixture();
    touch('00_background.png', '01_background.png', 'full_background.png', '00_character_placement.png', '01_character_placement.png');
    for (let i = 0; i < 5; i++) advanceStage(dir);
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
    for (let i = 0; i < 6; i++) advanceStage(dir);
    const jobs = new EditorJobs(root);
    const navigate = (to: string | number) => routeActions(jobs, 'POST', '/comics/000_test/navigate', `to=${to}&panel=2`);
    const expectPreserved = () => {
      for (const name of artifacts) expect(readFileSync(join(dir, name), 'utf8'), name).toBe('x');
      expect(readStatus(dir).accepted).toEqual(accepted);
    };
    for (const stage of [5, 4, 3, BACKGROUND_ADJUST_STAGE, 2, 1]) {
      expect(navigate(stage).status).toBe(303);
      expect(currentStage(dir)).toBe(stage);
      expectPreserved();
    }
    for (const stage of [2, BACKGROUND_ADJUST_STAGE, 3, 4, 5, 6]) {
      expect(navigate('next').status).toBe(303);
      expect(currentStage(dir)).toBe(stage);
      expectPreserved();
    }
  });

  it('keeps the stage when reopened and cannot jump forward', () => {
    const { dir, touch } = fixture();
    touch('00_background.png', '01_background.png');
    advanceStage(dir); advanceStage(dir);
    expect(currentStage(dir)).toBe(BACKGROUND_ADJUST_STAGE);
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
  it('accepts the displayed originals across reloads and uses them for the full background', async () => {
    const { root, dir } = fixture();
    const panels = panelsTemplate('scene.md');
    panels.panels = [0, 1].map(column => ({ ...panels.panels[0], width: 50, height: 100, row: 0, column }));
    writeFileSync(join(dir, 'panels.json'), JSON.stringify(panels));
    const originals = await Promise.all(['red', 'blue'].map(background => sharp({
      create: { width: 8, height: 8, channels: 3, background },
    }).png().toBuffer()));
    originals.forEach((bytes, i) => writeFileSync(join(dir, `0${i}_background.png`), bytes));
    const base = '/comics/000_test';
    let jobs = new EditorJobs(root);
    const next = () => routeActions(jobs, 'POST', `${base}/navigate`, 'to=next&panel=1');
    const render = (url: string) => String(routeActions(jobs, 'GET', url).body);
    const accept = (page: string) => {
      const form = /<form method="post" action="([^"]+\/accept-background)"[^>]*>(.*?)<\/form>/.exec(page);
      expect(form).toBeTruthy();
      const fields = [...form![2].matchAll(/type="hidden" name="([^"]+)" value="([^"]*)"/g)];
      return routeActions(jobs, 'POST', form![1], new URLSearchParams(fields.map(([, key, value]) => [key, value])).toString());
    };
    expect(next().status).toBe(303);
    const adjust = next();
    const first = render(adjust.location!);
    expect(first).toContain('Panel 1 · Background Adjust');
    expect(first).toMatch(/00_background\.png\?v=.*alt="Generated background"/);
    expect(first).toContain('Global prompt');
    expect(routeActions(jobs, 'POST', `${base}/full-background`).status).toBe(409);
    const second = accept(first);
    expect(second.status).toBe(303);
    jobs = new EditorJobs(root);
    expect(render(adjust.location!)).toContain('Background accepted.');
    expect(next().status).toBe(409);
    const reloaded = render(second.location!);
    expect(reloaded).toContain('Panel 2 · Background Adjust');
    expect(reloaded).toMatch(/01_background\.png\?v=.*alt="Generated background"/);
    expect(render(base)).toContain('Panel 2 · Background Adjust');
    writeFileSync(join(dir, '01_background.png'), originals[0]);
    expect(accept(reloaded).status).toBe(409);
    expect(next().status).toBe(409);
    writeFileSync(join(dir, '01_background.png'), originals[1]);
    expect(accept(reloaded).status).toBe(303);
    expect(next().location).toBe(`${base}?panel=1&stage=7`);
    const stitch = routeActions(jobs, 'POST', `${base}/full-background`);
    expect(stitch.status).toBe(303);
    await expect.poll(() => jobs.get('full-background/000_test').state).toBe('succeeded');
    const layout = JSON.parse(readFileSync(join(dir, 'full_background.json'), 'utf8'));
    for (const [i, bytes] of originals.entries()) {
      const { x: left, y: top } = layout.panels[i];
      const pixel = await sharp(join(dir, 'full_background.png')).extract({ left, top, width: 1, height: 1 }).removeAlpha().raw().toBuffer();
      expect([...pixel]).toEqual(i === 0 ? [255, 0, 0] : [0, 0, 255]);
      expect(readFileSync(join(dir, `0${i}_background.png`))).toEqual(bytes);
    }
  }, 15000);

  it('refines a preview with shared and panel prompts, and stitches only accepted images', async () => {
    const { root, dir } = fixture();
    const panels = panelsTemplate('scene.md');
    panels.panels = [0, 1, 2].map(column => ({ ...panels.panels[0], width: 33, height: 100, row: 0, column }));
    writeFileSync(join(dir, 'panels.json'), JSON.stringify(panels));
    writeFileSync(join(dir, 'status.json'), JSON.stringify({ stage: 4, completed: [1, 2, 3, 4], navigation: { stage: BACKGROUND_ADJUST_STAGE, epoch: 0 } }));
    const [red, blue, yellow, purple, white, green] = await Promise.all(['red', 'blue', 'yellow', 'purple', 'white', '#00ff00'].map(background => sharp({
      create: { width: 8, height: 8, channels: 3, background },
    }).png().toBuffer()));
    [red, blue, yellow].forEach((bytes, i) => writeFileSync(join(dir, `0${i}_background.png`), bytes));
    const outputs = [purple, white, green, blue];
    const recorded: { prompt: string; images: Buffer[] }[] = [];
    const codex: Codex = {
      async runNonInteractive(_dir, prompt) {
        const request = JSON.parse(prompt.slice(prompt.indexOf('{\n')));
        recorded.push({ prompt: request.prompt, images: request.inputs.map(({ path }: { path: string }) => readFileSync(path)) });
        writeFileSync(request.destination, outputs[recorded.length - 1]);
        return { exitCode: 0, output: '' };
      },
      async runInteractive() { throw new Error('Unexpected interactive generation'); },
    };
    const base = '/comics/000_test';
    let jobs = new EditorJobs(root, codex);
    const get = (url: string) => routeActions(jobs, 'GET', url);
    const render = (panel: number) => String(get(`${base}?panel=${panel}&stage=9`).body);
    const form = (panel: number, action: string, fields: Record<string, string> = {}, button?: string) => {
      const matches = [...render(panel).matchAll(/<form method="post" action="([^"]+)"[^>]*>([\s\S]*?)<\/form>/g)];
      const match = matches.find(([, path, content]) => path === `${base}/${action}` && (!button || content.includes(`>${button}</button>`)));
      expect(match, `${action} form for panel ${panel}`).toBeDefined();
      const data = new URLSearchParams([...match![2].matchAll(/type="hidden" name="([^"]+)" value="([^"]*)"/g)].map(([, key, value]) => [key, value]));
      for (const [key, value] of Object.entries(fields)) data.set(key, value);
      return routeActions(jobs, 'POST', match![1], data.toString());
    };
    const adjust = async (panel: number, global: string, local: string) => {
      const started = form(panel, 'adjust-background', { global, local });
      expect(started.status).toBe(303);
      await expect.poll(() => get(started.location!).status).toBe(303);
      const preview = /<img src="([^"]+)" alt="Background adjustment preview"/.exec(render(panel));
      expect(preview).toBeTruthy();
      return get(preview![1]).body;
    };
    expect(await adjust(2, 'Add clocks', 'Use a square clock')).toEqual(purple);
    expect(form(2, 'accept-background', {}, 'Accept Preview').status).toBe(303);
    expect(render(1)).toContain('<textarea name="global">Add clocks</textarea>');
    expect(render(1)).toContain('<textarea name="local"></textarea>');
    expect(form(1, 'adjust-background', { global: 'Add old clocks', local: 'Use a round clock', action: 'save' }).status).toBe(303);
    expect(recorded).toHaveLength(1);
    expect(render(2)).toContain('Background accepted.');
    expect(await adjust(1, 'Add old clocks', 'Use a round clock')).toEqual(white);
    jobs = new EditorJobs(root, codex);
    expect(render(2)).toContain('<textarea name="global">Add old clocks</textarea>');
    expect(render(2)).toContain('<textarea name="local">Use a square clock</textarea>');
    expect(render(2)).toContain('Background accepted.');
    expect(await adjust(1, 'Add old clocks', 'Move it left')).toEqual(green);
    expect(recorded.map(request => request.images)).toEqual([[blue, red, yellow], [red, purple, yellow], [white, purple, yellow]]);
    expect(recorded[2].prompt).toContain('Add old clocks');
    expect(recorded[2].prompt).toContain('Move it left');
    expect(recorded[2].prompt).not.toContain('Use a square clock');
    expect(await adjust(3, 'Add old clocks', 'Use a wall clock')).toEqual(blue);
    expect(recorded[3].images).toEqual([yellow, red, purple]);
    expect(routeActions(jobs, 'POST', `${base}/full-background`).status).toBe(409);
    expect(form(1, 'accept-background', {}, 'Accept Preview').status).toBe(303);
    expect(form(3, 'accept-background', {}, 'Accept Original Background').status).toBe(303);
    expect(routeActions(jobs, 'POST', `${base}/navigate`, 'to=next&panel=1').status).toBe(303);
    expect(routeActions(jobs, 'POST', `${base}/full-background`).status).toBe(303);
    await expect.poll(() => jobs.get('full-background/000_test').state).toBe('succeeded');
    const layout = JSON.parse(readFileSync(join(dir, 'full_background.json'), 'utf8'));
    for (const [i, color] of [[0, 255, 0], [128, 0, 128], [255, 255, 0]].entries()) {
      const { x: left, y: top } = layout.panels[i];
      const pixel = await sharp(join(dir, 'full_background.png')).extract({ left, top, width: 1, height: 1 }).removeAlpha().raw().toBuffer();
      expect([...pixel]).toEqual(color);
    }
    expect(readFileSync(join(dir, '00_background.png'))).toEqual(red);
    const navigate = (to: string) => routeActions(jobs, 'POST', `${base}/navigate`, `to=${to}&panel=1`);
    expect(navigate(String(BACKGROUND_ADJUST_STAGE)).status).toBe(303);
    expect(form(1, 'accept-background', {}, 'Accept Original Background').status).toBe(303);
    expect(navigate('next').status).toBe(303);
    const stale = navigate('next');
    expect(stale.status).toBe(409);
    expect(stale.body).toContain('Rebuild Full Background');
    expect(routeActions(jobs, 'POST', `${base}/full-background`).status).toBe(303);
    await expect.poll(() => jobs.get('full-background/000_test').state).toBe('succeeded');
    expect(navigate('next').status).toBe(303);
  }, 15000);

  it.each([false, true])('adjusts the remaining backgrounds independently (first edit fails: %s)', async failFirst => {
    const { root, dir } = fixture();
    const panels = panelsTemplate('scene.md');
    panels.panels = [0, 1, 2].map(column => ({ ...panels.panels[0], width: 33, height: 100, row: 0, column }));
    writeFileSync(join(dir, 'panels.json'), JSON.stringify(panels));
    const [red, blue, yellow, purple, white, green, orange] = await Promise.all(
      ['red', 'blue', 'yellow', 'purple', 'white', '#00ff00', 'orange'].map(background =>
        sharp({ create: { width: 8, height: 8, channels: 3, background } }).png().toBuffer()),
    );
    [red, blue, yellow].forEach((bytes, i) => writeFileSync(join(dir, `0${i}_background.png`), bytes));
    writeFileSync(join(dir, 'status.json'), JSON.stringify({ stage: 4, completed: [1, 2, 3, 4], navigation: { stage: BACKGROUND_ADJUST_STAGE, epoch: 0 } }));
    const library = 'agent_docs/comic_notes/reference_images/objects';
    mkdirSync(join(root, library), { recursive: true });
    for (const [name, bytes] of [['gift.png', green], ['ribbon.png', orange], ['bow.png', white]] as const) {
      writeFileSync(join(root, library, name), bytes);
    }
    const gift = `${library}/gift.png`;
    const global = `Add old clocks. Gift reference: ${gift.replaceAll('/', '\\')}`;

    const requests: { prompt: string; images: Buffer[]; roles: string[] }[] = [];
    const outputs = [purple, green, orange];
    const jobs = new EditorJobs(root, {
      async runNonInteractive(_dir, prompt) {
        const request = JSON.parse(prompt.slice(prompt.indexOf('{\n')));
        const call = requests.length;
        const inputs: { path: string; role: string }[] = request.inputs;
        requests.push({ prompt: request.prompt, images: inputs.map(({ path }) => readFileSync(path)), roles: inputs.map(({ role }) => role) });
        if (failFirst && call === 1) return { exitCode: 1, output: 'Edit failed' };
        writeFileSync(request.destination, outputs[call]);
        return { exitCode: 0, output: '' };
      },
      async runInteractive() { throw new Error('Unexpected interactive generation'); },
    });
    const base = '/comics/000_test';
    const get = (url: string) => routeActions(jobs, 'GET', url);
    const render = (panel: number) => String(get(`${base}?panel=${panel}&stage=9`).body);
    const submit = (panel: number, route: string, fields: Record<string, string>, button?: string) => {
      const form = [...render(panel).matchAll(/<form method="post" action="([^"]+)"[^>]*>([\s\S]*?)<\/form>/g)]
        .find(([, path, content]) => path === `${base}/${route}` && (!button || content.includes(`>${button}</button>`)));
      expect(form).toBeDefined();
      const data = new URLSearchParams([...form![2].matchAll(/type="hidden" name="([^"]+)" value="([^"]*)"/g)]
        .map(([, key, value]) => [key, value]));
      for (const [key, value] of Object.entries(fields)) data.set(key, value);
      return routeActions(jobs, 'POST', form![1], data.toString());
    };
    const preview = (panel: number) => {
      const match = /<img src="([^"]+)" alt="Background adjustment preview"/.exec(render(panel));
      return match && get(match[1]).body;
    };
    expect(render(1)).not.toContain('Adjust remaining panels');
    const representative = submit(1, 'adjust-background', { global, local: 'Representative clock' });
    expect(representative.status).toBe(303);
    await expect.poll(() => get(representative.location!).status).toBe(303);
    expect(render(1)).toContain('Adjust remaining panels');
    if (failFirst) {
      expect(submit(1, 'accept-background', {}, 'Accept Preview').status).toBe(303);
    }
    for (const panel of [2, 3]) {
      expect(submit(panel, 'accept-background', {}, 'Accept Original Background').status).toBe(303);
    }
    expect(requests[0].images).toEqual([red, blue, yellow, green]);
    expect(requests[0].prompt).toContain('Gift reference: Supplemental reference 1');
    expect(submit(3, 'adjust-background', { action: 'save', global, local: `Wall clock next to the gift in ./${gift}` }).status).toBe(303);
    const started = submit(2, 'adjust-background', {
      action: 'remaining', global, local: `Round clock with ${library}/ribbon.png and ${library}/bow.png`,
    }, 'Adjust remaining panels');
    expect(started.status).toBe(303);
    await expect.poll(() => get(started.location!).status).toBe(failFirst ? 409 : 303);
    if (failFirst) {
      expect(get(started.location!).body).toContain('Panel 2:');
      expect(get(started.location!).body).toContain(`${base}?panel=3&amp;stage=9`);
    }
    expect(requests[1].images).toHaveLength(5);
    expect(requests[1].images[0]).toEqual(blue);
    expect(requests[1].roles[1]).toMatch(/tile 1 = Panel 1 background reference; tile 2 = Panel 3 background reference/);
    expect(requests[1].images.slice(2)).toEqual([green, orange, white]);
    expect(requests[2].images).toEqual([yellow, purple, blue, green]);
    expect(requests.slice(1).map(request => request.prompt.split('\n\n').slice(1))).toEqual([
      ['Global prompt:\nAdd old clocks. Gift reference: Supplemental reference 1', 'Panel prompt:\nRound clock with Supplemental reference 2 and Supplemental reference 3'],
      ['Global prompt:\nAdd old clocks. Gift reference: Supplemental reference 1', 'Panel prompt:\nWall clock next to the gift in Supplemental reference 1'],
    ]);
    if (failFirst) {
      expect(render(1)).toContain('Background accepted.');
      expect(render(1)).toContain('Adjust remaining panels');
    } else {
      expect(preview(1)).toEqual(purple);
      expect(render(1)).not.toContain('Adjust remaining panels');
    }
    expect(preview(2)).toEqual(failFirst ? null : green);
    expect(preview(3)).toEqual(orange);
    expect(Object.keys(readStatus(dir).backgroundAdjust!)).toEqual(failFirst ? ['0', '1', '2'] : ['1', '2']);
    expect(submit(3, 'accept-background', {}, 'Accept Preview').status).toBe(303);
    expect(Object.keys(readStatus(dir).backgroundAdjustment!.accepted)).toEqual(failFirst ? ['0', '2'] : ['2']);
    expect(preview(2)).toEqual(failFirst ? null : green);
    const missing = submit(2, 'adjust-background', { global, local: `Use ${library}/missing.png` });
    expect(missing.status).toBe(303);
    await expect.poll(() => get(missing.location!).status).toBe(409);
    expect(get(missing.location!).body).toContain(`${library}/missing.png`);
    expect(requests).toHaveLength(3);
  }, 15000);

  it('reopens a completed strip at its saved Speech stage with prior approvals and artwork intact', () => {
    const { root, dir, touch } = fixture();
    touch('00_background.png', '01_background.png', 'full_background.png', 'full_comic.png');
    const path = join(dir, 'status.json');
    const status = JSON.stringify({
      stage: 8, completed: [1, 2, 3, 4, 5, 6, 7], navigation: { stage: 6, epoch: 3 },
      accepted: { '3': [0, 1], '4': [0, 1], '5': [0, 1], '6': [0, 1] },
    });
    writeFileSync(path, status);
    const page = routeActions(new EditorJobs(root), 'GET', '/comics/000_test');
    expect(page.status).toBe(200);
    expect(page.body).toMatch(/aria-current="step">(?:<a [^>]+>)?7\. Speech/);
    expect(readFileSync(path, 'utf8')).toBe(status);
    expect(readFileSync(join(dir, 'full_comic.png'), 'utf8')).toBe('x');
  });

  it('opens every stage from a reviewed panel without advancing the comic-wide workflow', () => {
    const { root, dir, touch } = fixture();
    touch('00_character_placement.png', '01_character_placement.png');
    writeFileSync(join(dir, 'status.json'), JSON.stringify({
      stage: 5, completed: [1, 2, 3, 4],
      accepted: { '3': [0, 1], '4': [0, 1], '5': [0, 1], '6': [1] },
      navigation: { stage: 2, epoch: 3 },
    }));
    const before = readFileSync(join(dir, 'status.json'), 'utf8');
    const render = (url: string) => String(routeEditor(root, url).body);
    const page = render('/comics/000_test?panel=2');
    const stages = /<nav class="comic-stages" aria-label="Comic stages">(.*?)<\/nav>/.exec(page)?.[1] ?? '';
    const headings = [...stages.matchAll(/<a href="([^"]+)"[^>]*>(\d\. [^<]+)<\/a>/g)];
    expect(headings.map(([, , label]) => label)).toEqual([
      '1. Panel Review', '2. Background Generation', '3. Background Adjust', '4. Full Background', '5. Place Characters', '6. Panel Detail', '7. Speech',
    ]);
    const viewHeadings = [
      'Panel 2 · Panel Review', 'Panel 2 · Background Generation', 'Panel 2 · Background Adjust', 'Full Comic', 'Place Characters · Panel 2', 'Panel 2 · Character Generation', 'Panel 2 · Speech',
    ];
    for (const [index, [, href]] of headings.entries()) {
      const view = render(href.replace('&amp;', '&'));
      expect(view).toContain(`<h2>${viewHeadings[index]}</h2>`);
      expect(view).toContain(`data-state="active" aria-current="step"><a href="${href}"`);
    }
    expect(render('/comics/000_test?panel=1')).toContain('data-state="upcoming">7. Speech</li>');
    expect(readFileSync(join(dir, 'status.json'), 'utf8')).toBe(before);
  });

  it('selecting another panel does not change the stage or roll anything back', () => {
    const { root, dir, touch } = fixture();
    touch('00_background.png', '01_background.png', 'full_background.png');
    advanceStage(dir); advanceStage(dir); advanceStage(dir);
    const before = readFileSync(join(dir, 'status.json'), 'utf8');
    const res = routeEditor(root, '/comics/000_test?panel=2&stage=3');
    const html = String(res.body);
    const stages = /<nav[^>]*aria-label="Comic stages"[^>]*>(.*?)<\/nav>/.exec(html)?.[1];
    expect(stages).toContain('data-state="completed"');
    expect(stages).toContain('data-state="active" aria-current="step">4. Full Background');
    expect(stages).toContain('data-state="upcoming">5. Place Characters');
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
    const adjust = post('next');
    expect(String(routeActions(jobs, 'GET', adjust.location!).body)).toContain('Panel 2 · Background Adjust');
    expect(post('next').status).toBe(409);
    const adjustPage = (panel: number) => String(routeActions(jobs, 'GET', `/comics/000_test?panel=${panel}`).body);
    for (const panel of [1, 2]) {
      const page = adjustPage(panel);
      const digest = /name="background" value="([^"]+)"/.exec(page)?.[1];
      const form = new URLSearchParams({ panel: String(panel), background: digest!, revision: revision(readFileSync(join(dir, 'panels.json'), 'utf8')) });
      expect(routeActions(jobs, 'POST', '/comics/000_test/accept-background', form.toString()).status).toBe(303);
    }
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
