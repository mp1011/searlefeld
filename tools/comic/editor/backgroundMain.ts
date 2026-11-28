import { escape } from './views';

export interface BackgroundMainState {
  base: string;
  token: string;
  hiddenStage: string;
  panel: number;
  image?: string;
  /** The description stage (3) is accepted for this panel. */
  descriptionAccepted: boolean;
  approved: boolean;
}

/** Stage 4 main page: the panel background and Edit Crop / Edit Layers / Approve. */
export function backgroundMainView(s: BackgroundMainState): { art: string; controls: string } {
  const art = s.image ? `<img src="${escape(s.image)}" alt="Current stage artwork" data-zoom>` : '<p class="placeholder">No artwork for this phase yet.</p>';
  const edit = (kind: string, label: string) => `<a role="button" href="${s.base}?panel=${s.panel}&amp;stage=4&amp;edit=${kind}">${label}</a>`;
  const approve = `<form method="post" action="${s.base}/approve" class="approve">${s.token}${s.hiddenStage}<button${s.image && s.descriptionAccepted ? '' : ' disabled'}>Approve Panel Background</button>${s.approved ? '<span>Background approved.</span>' : ''}</form>`;
  return { art, controls: `<div class="background-actions">${edit('crop', 'Edit Crop')}${edit('layers', 'Edit Layers')}${approve}</div>` };
}
