import { join } from 'node:path';
import { COMIC_SRC_DIR } from '../scaffold';
import { confinedFile } from './app';
import { PanelError } from './panelEditor';
import { REFERENCE_ROOT } from './referenceChoice';

const promptImagePath = /(?<![\w.:/\\-])(?:\.[/\\])?(agent_docs[/\\]comic_notes[/\\]reference_images|comic_src)[/\\]([^\r\n"'\x60<>|()[\]]+?\.(?:png|jpe?g|webp|gif))(?=$|[\s"'\x60)\],.;!?])/gi;

export function replacePromptImagePaths(root: string, prompt: string, replace: (path: string, id: string) => string): string {
  return prompt.replace(promptImagePath, (mention: string, directory: string, filename: string) => {
    const base = directory.toLowerCase() === COMIC_SRC_DIR ? COMIC_SRC_DIR : REFERENCE_ROOT;
    const id = filename.replaceAll('\\', '/');
    const path = id.split('/').some(part => part === '..' || part === '.' || part.includes(':'))
      ? undefined : confinedFile(join(root, base), id);
    if (!path) throw new PanelError(`Reference image is missing or outside its library folder: ${mention}`, 422);
    return replace(path, `${base}/${id}`);
  });
}
