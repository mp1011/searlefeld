import { listLocationImages } from './layerSplitterView';
import { preselectSource, type BackgroundRecord } from './backgroundCrop';
import { escape } from './views';

export interface BackgroundMainState {
  root?: string;
  base: string;
  token: string;
  hiddenStage: string;
  panel: number;
  image?: string;
  record?: BackgroundRecord;
  reference?: string;
  /** The description stage (3) is accepted for this panel. */
  descriptionAccepted: boolean;
  approved: boolean;
}

/** Stage 4 main page: the panel background (if any), the reference selector, and Edit Crop / Edit Layers / Approve. */
export function backgroundMainView(s: BackgroundMainState): { art: string; controls: string } {
  const art = s.image ? `<img src="${escape(s.image)}" alt="Current stage artwork" data-zoom>` : '<p class="placeholder">No artwork for this phase yet.</p>';
  const ids = s.root ? listLocationImages(s.root) : [];
  const current = preselectSource(ids, s.record, s.reference) ?? ids[0];
  const selector = ids.length
    ? `<form method="get" action="${s.base}" class="reference-select"><input type="hidden" name="panel" value="${s.panel}"><input type="hidden" name="stage" value="4"><input type="hidden" name="edit" value="crop"><label>Reference image<select name="source">${ids.map(id => `<option value="${escape(id)}"${id === current ? ' selected' : ''}>${escape(id)}</option>`).join('')}</select></label></form>`
    : '<p role="status">No location reference images found.</p>';
  const edit = (kind: string, label: string) => `<a role="button" href="${s.base}?panel=${s.panel}&amp;stage=4&amp;edit=${kind}">${label}</a>`;
  const approve = `<form method="post" action="${s.base}/approve" class="approve">${s.token}${s.hiddenStage}<button${s.image && s.descriptionAccepted ? '' : ' disabled'}>Approve Panel Background</button>${s.approved ? '<span>Background approved.</span>' : ''}</form>`;
  return { art: `${selector}${art}`, controls: `<div class="background-actions">${edit('crop', 'Edit Crop')}${edit('layers', 'Edit Layers')}${approve}</div>` };
}
