import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import sharp from 'sharp';
import { afterEach, describe, expect, it } from 'vitest';
import { createCodex, reviewedImageFailure } from '../codex';
import type { PreparedPrompt } from '../editor/promptReview';
import { generateReviewedImage, generationPrompt, recoverReviewedImage, reviewedSaveRecovery } from '../reviewedImage';
import { withGenerationRules } from '../generationRules';

const STUB = [
  "let input = '';",
  "process.stdin.on('data', (d) => (input += d));",
  "process.stdin.on('end', () => {",
  "  console.log('args=' + process.argv.slice(2).join(',') + ' prompt=' + input);",
  '  process.exit(3);',
  '});',
].join('\n');

describe('createCodex', () => {
  it('passes the prompt on stdin, captures output, reports the exit code and logs the prompt', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'comic-'));
    const stub = join(dir, 'stub.mjs');
    writeFileSync(stub, STUB);
    const result = await createCodex('node', [stub]).runNonInteractive(dir, 'draw a cat');
    expect(result.exitCode).toBe(3);
    expect(result.output).toContain(`args=exec,-C,${dir},-s,workspace-write,--skip-git-repo-check,- prompt=draw a cat`);
    expect(readFileSync(join(dir, 'logs', '000.prompt.md'), 'utf8')).toBe('draw a cat');
  });
});

describe('reviewed PNG handoff through codex exec', () => {
  const fixtures: string[] = [];
  afterEach(() => {
    for (const dir of fixtures.splice(0)) rmSync(dir, { recursive: true, force: true });
  });

  async function launch(mode: string, stage = false) {
    const dir = mkdtempSync(join(tmpdir(), 'comic-handoff-'));
    fixtures.push(dir);
    const destination = join(dir, 'reviewed.png');
    const artifactPath = join(dir, 'returned.png');
    const png = await sharp({ create: { width: 1, height: 1, channels: 3, background: 'blue' } }).png().toBuffer();
    if (mode !== 'absent-artifact') writeFileSync(artifactPath, png);
    writeFileSync(join(dir, 'panels.json'), JSON.stringify({ generation_rules: 'Keep the lamp blue.' }));
    const stub = join(dir, 'stub.mjs');
    writeFileSync(stub, `
      import { appendFileSync, copyFileSync, mkdirSync } from 'node:fs';
      import { join } from 'node:path';
      let input = '';
      for await (const chunk of process.stdin.setEncoding('utf8')) input += chunk;
      appendFileSync(${JSON.stringify(join(dir, 'launches.jsonl'))}, JSON.stringify({ args: process.argv.slice(2), input }) + '\\n');
      const mode = ${JSON.stringify(mode)}, artifactPath = ${JSON.stringify(artifactPath)};
      const emit = (event) => process.stdout.write(JSON.stringify(event) + '\\n');
      const reply = (text) => ({ type: 'item.completed', item: { type: 'agent_message', text } });
      if (input.startsWith('Open and look')) {
        if (mode === 'verdict-log-failed') mkdirSync(join(process.argv[4], 'logs', '001.output.txt'));
        console.log('RULES: PASS');
      }
      else {
        emit({ type: 'thread.started', thread_id: '01a2157c-ba70-7460-97f6-59c868c40892' });
        emit({ type: 'item.completed', item: { type: 'command_execution', aggregated_output: 'private-image-body' } });
        console.error(JSON.stringify(reply('COMIC_IMAGE_HANDOFF {"status":"tool_failed"}')) + '\\nprivate-credential');
        const output = JSON.parse(input.slice(input.indexOf('{\\n'))).destination;
        const copied = ['saved', 'saved-nonzero', 'image-log-failed', 'verdict-log-failed'].includes(mode);
        if (copied || mode === 'unreported-file') copyFileSync(artifactPath, output);
        if (mode === 'image-log-failed') mkdirSync(join(process.argv[4], 'logs', '000.output.txt'));
        let report = { status: mode };
        if (copied || mode === 'save_failed' || mode === 'missing-destination') {
          report = { status: mode === 'save_failed' ? mode : 'saved', artifactPath };
        }
        if (mode === 'absent-artifact') {
          try { copyFileSync(artifactPath, output); }
          catch { report = { status: 'save_failed', artifactPath }; }
        }
        let message = 'COMIC_IMAGE_HANDOFF ' + JSON.stringify(report);
        if (mode === 'prose' || mode === 'unreported-file') message = 'Image generation completed.';
        if (mode === 'missing-payload') message = 'Could not read %TEMP%/codex_image_payload.txt';
        if (mode === 'prose-before-report') message = 'Unstructured detail\\r\\n\\r\\nCOMIC_IMAGE_HANDOFF {"status":"unknown"}';
        if (mode === 'missing-attachment' || mode === 'missing-attachment-folder') {
          const inputPath = mode === 'missing-attachment' ? artifactPath : join(process.argv[4], 'handheld-reference');
          message = 'Unstructured detail\\n\\nCOMIC_IMAGE_HANDOFF ' + JSON.stringify({ status: 'missing_attachment', inputPath });
        }
        const line = JSON.stringify(reply(message));
        process.stdout.write(line.slice(0, 55));
        await new Promise(resolve => setTimeout(resolve, 15));
        process.stdout.write(line.slice(55) + '\\n');
        emit({ type: 'turn.completed', usage: {} });
        if (mode === 'early-exit' || mode === 'saved-nonzero') process.exitCode = 2;
      }
    `);
    const request: PreparedPrompt = {
      revision: 'fixture-revision', prompt: 'Keep the lamp “blue”.\nDraw exactly one image.',
      inputs: [{ path: '/scene.png', role: 'scene' }, { path: '/original.png', role: 'previous image' }],
      available: [], options: { transparent_background: false }, destination, unresolved: [],
    };
    const streamed: string[] = [];
    const codex = withGenerationRules(createCodex('node', [stub]));
    const run = (prompt: string, hooks: { reviewed: string; generates: string }) =>
      codex.runNonInteractive(dir, prompt, { ...hooks, onOutput: chunk => streamed.push(chunk) });
    const generate = () => generateReviewedImage(dir, request, run, () => {});
    let result, failure;
    if (stage) {
      try { await generate(); } catch (error) { failure = (error as Error).message; }
      await expect(generate()).rejects.toThrow('already submitted');
    } else {
      result = await run(generationPrompt(request), { reviewed: request.revision, generates: destination });
    }
    const launches = readFileSync(join(dir, 'launches.jsonl'), 'utf8').trim().split('\n').map(line => JSON.parse(line));
    const log = mode === 'image-log-failed' ? '' : readFileSync(join(dir, 'logs', '000.output.txt'), 'utf8');
    return { dir, request, destination, artifactPath, png, result, failure, launches, log, streamed: streamed.join('') };
  }

  it('passes the exact approved values and records the saved copy and its provenance', async () => {
    const { dir, request, destination, artifactPath, png, result, launches, log } = await launch('saved');
    expect(launches[0].args).toEqual(['exec', '-C', dir, '-s', 'workspace-write', '--skip-git-repo-check', '--json', '-']);
    const input: string = launches[0].input;
    expect(input).toContain('output_hint');
    expect(JSON.parse(input.slice(input.indexOf('{\n')))).toEqual({
      prompt: request.prompt, attach: request.inputs, available: [], options: request.options, destination,
    });
    expect(readFileSync(destination)).toEqual(png);
    expect(result!.imageHandoff).toEqual({
      revision: request.revision, method: 'agent-copy-local-png', threadId: '01a2157c-ba70-7460-97f6-59c868c40892',
      destinationPresent: true, agentReport: { status: 'saved', artifactPath },
    });
    expect(reviewedImageFailure(result!)).toBeUndefined();
    expect(log).toContain(request.revision);
    expect(log).toContain('agentReport');
    expect(launches).toHaveLength(2); // One image submission followed by the existing text-only verdict.
  });

  it.each([
    ['prose', /outcome is unknown/],
    ['missing-payload', /outcome is unknown/],
    ['prose-before-report', /outcome is unknown/],
    ['missing-attachment', /absent from the approved attachments.*returned\.png.*submit a new review/i],
    ['unreported-file', /outcome is unknown/],
    ['tool_unavailable', /agent reported.*unavailable.*configured Codex/i],
    ['tool_failed', /agent reported.*image tool failed/i],
    ['save_failed', /agent reported.*could not save/i],
    ['absent-artifact', /agent reported.*could not save.*returned artifact/i],
    ['missing-destination', /reported a copy.*destination is missing/i],
    ['early-exit', /exit 2.*outcome is unknown/i],
  ])('diagnoses %s without retrying or leaking raw output', async (mode, message) => {
    const { result, launches, destination, artifactPath, log, streamed } = await launch(mode);
    expect(reviewedImageFailure(result!)).toMatch(message);
    expect(launches).toHaveLength(1);
    expect(existsSync(destination)).toBe(mode === 'unreported-file');
    expect(existsSync(artifactPath)).toBe(mode !== 'absent-artifact');
    expect(log + streamed).not.toMatch(/private-image-body|private-credential|codex_image_payload|Unstructured detail/);
    if (mode === 'prose' || mode === 'missing-payload') expect(result!.imageHandoff?.agentReport).toBeUndefined();
    if (mode === 'prose-before-report') expect(result!.imageHandoff?.agentReport).toEqual({ status: 'unknown' });
    if (mode === 'missing-attachment') expect(result!.imageHandoff?.agentReport).toEqual({ status: 'missing_attachment', inputPath: artifactPath });
    if (mode === 'save_failed' || mode === 'absent-artifact') expect(result!.imageHandoff?.agentReport).toEqual({ status: 'save_failed', artifactPath });
  });

  it.each([
    ['saved', undefined, 'transferred'],
    ['image-log-failed', undefined, 'transferred'],
    ['verdict-log-failed', undefined, 'transferred'],
    ['missing-payload', 'No image was saved to staging', 'missing-output'],
    ['missing-attachment', 'absent from the approved attachments', 'handoff-failed'],
    ['missing-attachment-folder', 'handheld-reference. Add the intended image in Reference Images', 'handoff-failed'],
    ['absent-artifact', 'could not save the PNG', 'handoff-failed'],
  ])('combines staging and subprocess evidence for %s', async (mode, diagnosis, outcome) => {
    const { request, destination, artifactPath, png, failure, launches } = await launch(mode, true);
    const images = launches.filter(call => call.input.startsWith('GENERATE REVIEWED IMAGE'));
    expect(images).toHaveLength(1);
    const input: string = images[0].input;
    const stagePath = JSON.parse(input.slice(input.indexOf('{\n'))).destination;
    const summary = JSON.parse(readFileSync(join(dirname(stagePath), 'result.json'), 'utf8'));
    expect(summary).toMatchObject({ revision: request.revision, destination, stagePath, outcome });
    expect(JSON.stringify(summary)).not.toMatch(/private-image-body|private-credential|codex_image_payload/);
    expect(existsSync(stagePath)).toBe(false);
    if (diagnosis === undefined) {
      expect(failure).toBeUndefined();
      expect(readFileSync(destination)).toEqual(png);
      expect(launches[1].input).toContain(stagePath);
      expect(summary).toMatchObject({ validation: 'valid', save: 'transferred' });
    } else {
      expect(failure).toContain(diagnosis);
      expect(existsSync(destination)).toBe(false);
    }
    if (mode === 'absent-artifact') expect(summary.handoff.agentReport).toEqual({ status: 'save_failed', artifactPath });
  });

  it('retains a verified copy for a mechanical retry when Codex exits unsuccessfully after copying it', async () => {
    const { dir, request, destination, png, failure, launches } = await launch('saved-nonzero', true);
    expect(failure).toMatch(/exit 2.*reported a copy/i);
    expect(existsSync(destination)).toBe(false);
    expect(reviewedSaveRecovery(dir, request)).toMatchObject({ available: true, validation: 'valid', save: 'not-run' });
    await recoverReviewedImage(dir, request, () => {});
    expect(readFileSync(destination)).toEqual(png);
    expect(reviewedSaveRecovery(dir, request)).toBeUndefined();
    expect(readFileSync(join(dir, 'launches.jsonl'), 'utf8').trim().split('\n')).toHaveLength(1);
    expect(launches).toHaveLength(1);
  });
});
