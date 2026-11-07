import { escape } from './views';

/** One entry of the per-stage image action menu. Later subtasks append descriptors rather than editing markup. */
export interface ImageAction {
  label: string;
  /** POST target relative to the comic URL, e.g. `background`. */
  target: string;
  enabled: (state: ImageActionState) => boolean;
  /** Offer the optional extra-instructions textarea with this action. */
  instructions?: boolean;
  /** The action takes a required change request (textarea `request`) and the stage's generator as a hidden field. */
  request?: boolean;
  /** Render the reference-library picker instead of a plain button. */
  picker?: boolean;
  /** Link to the region drawing step (`region=1`) instead of a plain button. */
  region?: boolean;
  /** Extra hidden fields; `{stage}` is replaced with the current stage number. */
  fields?: Record<string, string>;
}

export interface ImageActionState {
  /** Comic URL prefix, already URL-encoded. */
  base: string;
  /** Hidden revision/panel fields shared by every form. */
  token: string;
  /** POST target segment of the stage's generator (`background`, `character`, `speech`). */
  generator: string;
  hasImage: boolean;
  /** Stage number (4-6) and the reference library with the current choice, for the picker. */
  stage?: number;
  references?: { id: string; url: string }[];
  chosen?: string;
  regionHref?: string;
}

export const IMAGE_ACTIONS: ImageAction[] = [
  { label: 'Generate Image', target: '', enabled: s => !s.hasImage, instructions: true },
  { label: 'Regenerate Image (discard current)', target: '', enabled: s => s.hasImage, instructions: true },
  { label: 'Tweak Image', target: 'tweak', enabled: s => s.hasImage, request: true },
  { label: 'Edit Region', target: 'region', enabled: s => s.hasImage && s.generator !== 'speech', region: true },
  { label: 'Generate Preview Sketch (stage only)', target: 'sketch', enabled: () => true, fields: { scope: 'stage', stage: '{stage}' } },
  { label: 'Generate Preview Sketch (all stages)', target: 'sketch', enabled: () => true, fields: { scope: 'all', stage: '{stage}' } },
  { label: 'Choose Reference Image', target: 'reference', enabled: () => true, picker: true },
];

/** The shared action menu for stages 4-6: every enabled action is its own POST form. */
export function imageActions(state: ImageActionState): string {
  const forms = IMAGE_ACTIONS.filter(a => a.enabled(state)).map(a => {
    if (a.picker) return referencePicker(state, a);
    if (a.region) return `<a role="button" href="${state.regionHref}">${escape(a.label)}</a>`;
    const textarea = a.instructions ? '<label>Extra instructions for the agent (optional)<textarea name="instructions" rows="2" placeholder="e.g. make the lamp warmer"></textarea></label>' : '';
    const ask = a.request ? `<input type="hidden" name="generator" value="${escape(state.generator)}"><label>Describe the changes you want<textarea name="request" rows="2" required placeholder="e.g. make the lamp warmer"></textarea></label>` : '';
    const extra = Object.entries(a.fields ?? {}).map(([k, v]) => `<input type="hidden" name="${k}" value="${escape(v.replace('{stage}', String(state.stage ?? '')))}">`).join('');
    return `<form method="post" action="${state.base}/${a.target || state.generator}">${state.token}${extra}${ask}${textarea}<button>${escape(a.label)}</button></form>`;
  });
  return `<div class="image-actions">${forms.join('')}</div>`;
}

/** Reference picker: a dropdown of the reference library with a preview of the selected image underneath. */
function referencePicker(state: ImageActionState, action: ImageAction): string {
  const refs = state.references ?? [];
  const current = state.chosen ? `<p>Current reference: <strong>${escape(state.chosen)}</strong></p>` : '<p>No reference chosen.</p>';
  const selected = refs.find(r => r.id === state.chosen) ?? refs[0];
  const options = refs.map(r => `<option value="${escape(r.id)}" data-url="${escape(r.url)}"${r.id === selected?.id ? ' selected' : ''}>${escape(r.id)}</option>`).join('');
  const clear = state.chosen ? `<button name="reference" value="" formnovalidate>Clear reference</button>` : '';
  const hidden = `${state.token}<input type="hidden" name="stage" value="${state.stage ?? ''}">`;
  const form = refs.length
    ? `<form method="post" action="${state.base}/${action.target}">${hidden}<label>${escape(action.label)}<select name="reference" data-preview="reference-preview">${options}</select></label><img id="reference-preview" class="reference-preview" src="${escape(selected!.url)}" alt="Reference preview"><label>Instructions for the crop (optional)<textarea name="instructions" rows="2" placeholder="e.g. zoom out a little"></textarea></label><button>Use selected reference</button></form>`
    : '<p>No reference images found.</p>';
  return `<div class="reference-choice">${current}${form}${clear ? `<form method="post" action="${state.base}/${action.target}">${hidden}${clear}</form>` : ''}</div>`;
}
