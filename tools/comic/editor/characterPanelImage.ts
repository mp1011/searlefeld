import { effectiveBackgroundName } from '../adjustedBackground';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { basename, join } from 'node:path';
import { confined } from './app';
import { PanelError } from './panelEditor';
import { onepassImageName, overlayImageName, readCharacterRecord } from './characterStore';
import { writeCharacterRecord } from './characterScene';
import { loadPanels } from '../panels';
import { COMIC_SRC_DIR } from '../scaffold';
import { characterFileName } from '../stages/character';
import { writeFileAtomic } from '../fsutil';
import { readStatus, writeStatus } from '../status';
import { revisitPanel } from '../revisit';
import { preparePanelDetail, watchArtwork } from '../detailStrip';

/** Publishes the newest individual character's cumulative scene, copying its bytes unchanged. */
export async function acceptPanelCharacterImage(root: string, comic: string, panelNumber: number): Promise<number> {
  const dir = confined(join(root, COMIC_SRC_DIR), comic);
  if (!dir || !statSync(dir).isDirectory()) throw new PanelError('Comic not found.', 404);
  const i = panelNumber - 1;
  const panel = loadPanels(readFileSync(join(dir, 'panels.json'), 'utf8')).panels[i];
  if (!Number.isInteger(panelNumber) || !panel) throw new PanelError('Choose a valid panel.', 400);
  const status = readStatus(dir);
  if (!status.accepted?.['4']?.includes(i)) throw new PanelError('Approve the background before accepting the character image.', 400);
  const record = readCharacterRecord(dir, i, panel.characters.length);
  const candidates = panel.characters.flatMap((c, k) => {
    if (c.overlayOnly) return [];
    const entry = record.characters[k];
    return join(dir, entry.image === 'extracted' ? overlayImageName(i, c.character) : onepassImageName(i, c.character));
  }).filter(path => existsSync(path));
  // Later characters win timestamp ties because their images contain earlier characters.
  candidates.sort((a, b) => statSync(a).mtimeMs - statSync(b).mtimeMs);
  const source = candidates.at(-1) ?? (panel.characters.every(c => c.overlayOnly) ? join(dir, effectiveBackgroundName(dir, i)) : undefined);
  if (!source || !existsSync(source)) throw new PanelError('Render a character before accepting the panel image.', 400);
  const check = watchArtwork(dir, ['panels.json', 'status.json', basename(source)]);
  const bytes = readFileSync(source);
  const publishDetail = await preparePanelDetail(dir, i, bytes);
  check();
  publishDetail();
  writeFileAtomic(join(dir, characterFileName(i)), bytes);
  writeCharacterRecord(dir, i);
  writeStatus(dir, { ...status, ...revisitPanel(status, 5, i) });
  return panelNumber;
}
