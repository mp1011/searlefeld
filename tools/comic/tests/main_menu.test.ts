import { describe, expect, it, vi } from 'vitest';
import { modifyPrompt, runMainMenu, type MainMenuDeps } from '../mainMenu';

function setup(answers: string[], comics: { name: string; finished: boolean }[], situations = ['a.md', 'b.md']) {
  const prompts: string[] = [];
  const queue = [...answers];
  const deps: MainMenuDeps = {
    ask: async (q) => {
      prompts.push(q);
      return queue.shift() ?? '';
    },
    log: vi.fn(),
    listComics: () => comics,
    listSituations: () => situations,
    continueComic: vi.fn(async () => {}),
    startComic: vi.fn(async () => '009_new'),
    modifyComic: vi.fn(async () => {}),
  };
  return { deps, prompts };
}

const comics = [
  { name: '000_done', finished: true },
  { name: '001_wip', finished: false },
  { name: '002_wip2', finished: false },
];

describe('main menu', () => {
  it('lists unfinished comics first, then the two fixed options', async () => {
    const { deps, prompts } = setup(['1'], comics);
    await runMainMenu(deps);
    const menu = prompts[0];
    expect(menu).toMatch(/1\. Continue 001_wip\n\s+2\. Continue 002_wip2\n\s+3\. Modify Finished Comic\n\s+4\. Start New Comic/);
    expect(menu).not.toContain('000_done');
    expect(deps.continueComic).toHaveBeenCalledWith('001_wip');
  });

  it('modify asks which finished comic, then launches the agent session for it', async () => {
    const { deps, prompts } = setup(['3', '1'], comics);
    await runMainMenu(deps);
    expect(prompts[1]).toContain('000_done');
    expect(deps.modifyComic).toHaveBeenCalledWith('000_done');
  });

  it('start new scaffolds the chosen situation and continues it', async () => {
    const { deps } = setup(['4', '2'], comics);
    await runMainMenu(deps);
    expect(deps.startComic).toHaveBeenCalledWith('b.md');
    expect(deps.continueComic).toHaveBeenCalledWith('009_new');
  });

  it('says so when there is nothing finished to modify', async () => {
    const { deps } = setup(['1'], [{ name: '001_wip', finished: false }].slice(0, 0));
    await runMainMenu(deps);
    expect(deps.log).toHaveBeenCalledWith('There are no finished comics to modify.');
    expect(deps.modifyComic).not.toHaveBeenCalled();
  });

  it('gives the agent the comic folder path', () => {
    expect(modifyPrompt('/x/comic_src/000_done')).toContain('/x/comic_src/000_done');
  });
});
