import type { Ask } from './menu';
import { chooseOption } from './menu';

export interface ComicEntry {
  /** Folder name, e.g. 003_morning_coffee. */
  name: string;
  finished: boolean;
}

export interface MainMenuDeps {
  ask: Ask;
  log: (message: string) => void;
  /** Every comic under comic_src/, sorted by name. */
  listComics: () => ComicEntry[];
  /** Situation files (.md) that a new comic can be started from, as display names. */
  listSituations: () => string[];
  /** Runs the stage dispatcher for a comic folder name. */
  continueComic: (name: string) => Promise<void>;
  /** Scaffolds a comic from a situation display name and returns its folder name. */
  startComic: (situation: string) => Promise<string>;
  /** Launches an interactive agent session about a finished comic. */
  modifyComic: (name: string) => Promise<void>;
}

/** The single entry point: continue an unfinished comic, modify a finished one, or start a new one. */
export async function runMainMenu(deps: MainMenuDeps): Promise<void> {
  const comics = deps.listComics();
  const unfinished = comics.filter((c) => !c.finished);
  const finished = comics.filter((c) => c.finished);
  const options = [
    ...unfinished.map((c) => `Continue ${c.name}`),
    'Modify Finished Comic',
    'Start New Comic',
  ];
  const choice = await chooseOption(deps.ask, 'What would you like to do?', options);

  if (choice < unfinished.length) {
    await deps.continueComic(unfinished[choice].name);
  } else if (choice === unfinished.length) {
    if (finished.length === 0) {
      deps.log('There are no finished comics to modify.');
      return;
    }
    const names = finished.map((c) => c.name);
    await deps.modifyComic(names[await chooseOption(deps.ask, 'Which comic do you want to modify?', names)]);
  } else {
    const situations = deps.listSituations();
    if (situations.length === 0) {
      deps.log('There are no situation files to start a comic from.');
      return;
    }
    const situation = situations[await chooseOption(deps.ask, 'Which situation do you want to start from?', situations)];
    await deps.continueComic(await deps.startComic(situation));
  }
}

/** Prompt handed to the agent for a "Modify Finished Comic" session: text edits and request preparation only. */
export function modifyPrompt(comicDir: string): string {
  return [
    'The user wants to change a finished comic.',
    `The comic folder is: ${comicDir}`,
    'Ask the user what they wish to change. You may edit text data (panels.json) within that folder directly.',
    'Do NOT generate, edit or redraw any image in this session and do not invoke any image tool. The application generates images only after the user reviews and submits an exact request.',
    `For an image change, write the prompt with the sections of agent_docs/plans/image_generator/prompt_review/better_image_prompts/template.md (Panel, Characters, General Instructions, User Instruction, Output; image paths go only in \"inputs\", never in the prompt text) and write ${comicDir}/modify-request.json:`,
    '{"target":"<existing PNG file name directly in the comic folder>","prompt":"<the complete final image-tool prompt>","inputs":[{"path":"<absolute image path>","role":"<edit target / identity reference / ...>"}],"options":{}}',
    'List every image the tool should receive, in order, including the target itself as the edit target. Then tell the user to exit this session; the application will show the request for review and generate only after they submit it.',
  ].join(String.fromCharCode(10));
}
