import { join } from 'node:path';
import { listReferences } from './referenceCompare';

/** Available images for an unregistered character, in library order. */
export function secondaryReferences(root: string, name: string): { path: string; role: string }[] {
  const folder = name.trim().toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '');
  if (!folder) return [];
  const prefix = `character/secondary/${folder}/`;
  return listReferences(root).filter(id => id.startsWith(prefix)).map(id => ({
    path: join(root, 'agent_docs/comic_notes/reference_images', id),
    role: `identity reference: ${name} (${id.slice(prefix.length)})`,
  }));
}
