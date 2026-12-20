import { existsSync, readdirSync } from 'node:fs';
import { basename, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createCodex } from './codex';
import { withGenerationRules } from './generationRules';
import { dispatch } from './dispatch';
import { modifyFinishedComic } from './modifyComic';
import { runMainMenu } from './mainMenu';
import { createAsk } from './menu';
import { COMIC_SRC_DIR, SITUATIONS_DIR, scaffoldComic } from './scaffold';
import { stageHandlers } from './stages';
import { LAST_STAGE, readStatus } from './status';
import { NAV_STAGES, advanceStage, currentStage, returnToStage } from './navigation';

const repoRoot = resolve(fileURLToPath(new URL('../..', import.meta.url)));

function listComics(): string[] {
  const dir = join(repoRoot, COMIC_SRC_DIR);
  return existsSync(dir) ? readdirSync(dir).filter((n) => /^\d{3}_/.test(n)).sort() : [];
}

function listSituations(): string[] {
  const dir = join(repoRoot, SITUATIONS_DIR);
  return existsSync(dir) ? readdirSync(dir).filter((n) => n.endsWith('.md') && n !== 'README.md').sort() : [];
}

async function main(args: string[]): Promise<void> {
  if (args[0] === 'new') {
    if (!args[1]) throw new Error('Usage: npm run comic -- new <path to situations/*.md>');
    console.log(scaffoldComic(repoRoot, args[1]));
    return;
  }
  if (args[0] === 'stage') {
    if (!args[1]) throw new Error('Usage: npm run comic -- stage <comic folder> [next|<stage ID 1-7>]');
    const dir = resolve(args[1]);
    if (args[2] === 'next') advanceStage(dir); else if (args[2] !== undefined) returnToStage(dir, Number(args[2]));
    const stage = currentStage(dir);
    console.log(`Stage ${stage}: ${NAV_STAGES[stage - 1]}`);
    return;
  }
  const { ask, close } = createAsk();
  try {
    const codex = withGenerationRules(createCodex(), console.log);
    const comicPath = (name: string) => join(repoRoot, COMIC_SRC_DIR, name);
    const run = (dir: string) => dispatch(dir, { handlers: stageHandlers, codex, ask, log: console.log });
    if (args[0]) return await run(resolve(args[0]));
    await runMainMenu({
      ask,
      log: console.log,
      listComics: () =>
        listComics().map((name) => ({ name, finished: readStatus(comicPath(name)).stage > LAST_STAGE })),
      listSituations,
      continueComic: (name) => run(comicPath(name)),
      startComic: async (situation) =>
        basename(scaffoldComic(repoRoot, join(repoRoot, SITUATIONS_DIR, situation))),
      modifyComic: async (name) => {
        await modifyFinishedComic({ comicDir: comicPath(name), codex, ask, log: console.log });
      },
    });
  } finally {
    close();
  }
}

main(process.argv.slice(2)).catch((e) => {
  console.error((e as Error).message);
  process.exit(1);
});
