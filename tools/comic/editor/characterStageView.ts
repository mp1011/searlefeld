import { existsSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { escape } from './views';
import { fullImageName } from './characterFull';
import { placeholderLayerName, positionalImageName } from './characterPositional';
import { placeholderHandles } from './characterPlaceholder';
import { canAccept, readCharacterRecord, validLayerOrders } from './characterStore';

interface StageState {
  root: string;
  comicDir: string;
  base: string;
  comicName: string;
  panelNumber: number;
  characters: { character: string }[];
  /** Panel-sized background image URL; the rectangle is drawn over it. */
  image?: string;
}

const versionOf = (dir: string, name: string): number => { try { return Math.floor(statSync(join(dir, name)).mtimeMs); } catch { return 0; } };
const hidden = (name: string, value: string | number) => `<input type="hidden" name="${name}" value="${escape(String(value))}">`;

/** The Character stage: per character a layer order, prompt and draw region, plus Confirm / Return controls. */
export function characterStageView(s: StageState): string {
  const record = readCharacterRecord(s.comicDir, s.panelNumber - 1, s.characters.length);
  const orders = validLayerOrders(s.root, s.comicDir, s.panelNumber - 1);
  const accept = `<form method="post" action="${s.base}/character-accept">${hidden('panel', s.panelNumber)}<button${canAccept(record) ? '' : ' disabled'}>Accept Characters</button></form>`;
  if (!s.characters.length) return `<p>This panel has no characters.</p>${accept}`;
  return accept + s.characters.map((c, i) => {
    const e = record.characters[i];
    const ids = hidden('panel', s.panelNumber) + hidden('character', i);
    const title = `<legend>Character ${i + 1}: ${escape(c.character)} <small>(${escape(e.stage)})</small></legend>`;
    if (e.stage !== 'pre-render') {
      const r = e.drawRegion;
      const url = (name: string) => `/assets/comics/${encodeURIComponent(s.comicName)}/${name}?v=${versionOf(s.comicDir, name)}`;
      const flat = existsSync(join(s.comicDir, positionalImageName(s.panelNumber - 1, i))), layer = existsSync(join(s.comicDir, placeholderLayerName(s.panelNumber - 1, i)));
      const p = e.placeholderRect;
      const render = e.stage === 'positional'
        ? `<form method="post" action="${s.base}/character-render">${ids}<button>${flat ? 'Re-render Positional' : 'Render Positional'}</button></form>` : '';
      const shown = (flat ? `<figure><img data-zoom src="${escape(url(positionalImageName(s.panelNumber - 1, i)))}" alt="Positional render for character ${i + 1}"><figcaption>Positional render</figcaption></figure>` : '')
        + (layer ? `<figure><div style="position:relative;display:inline-block">${s.image ? `<img data-zoom src="${escape(s.image)}" alt="Background">` : ''}<img src="${escape(url(placeholderLayerName(s.panelNumber - 1, i)))}" alt="Placeholder layer for character ${i + 1}" style="${s.image ? 'position:absolute;left:0;top:0;width:100%;height:100%' : ''}"></div><figcaption>Placeholder layer${p ? ` (rect ${p.x},${p.y} ${p.w}x${p.h})` : ''}</figcaption></figure>` : '');
      const editor = e.stage === 'positional' && p && layer && s.image
        ? `<div class="placeholder-editor"><p>Drag the yellow box to move the placeholder; drag a handle to resize it freely. The preview shows layers above order ${e.layerOrder} in front of it.</p>`
          + `<div style="position:relative;display:inline-block;max-width:100%;touch-action:none"><img data-placeholder-image data-placeholder-preview data-preview-url="${escape(`${s.base}/character-preview?panel=${s.panelNumber}&character=${i}`)}" src="${escape(`${s.base}/character-preview?panel=${s.panelNumber}&character=${i}&v=${versionOf(s.comicDir, placeholderLayerName(s.panelNumber - 1, i))}`)}" alt="Placeholder preview for character ${i + 1}" style="display:block;max-width:100%">${placeholderHandles()}</div>`
          + `<form method="post" action="${s.base}/character-placeholder">${ids}<div class="numbers">${(['x', 'y', 'width', 'height'] as const).map(n => `<label>${n}<input name="${n}" type="number" min="0" step="1" data-placeholder-field="${n === 'width' ? 'w' : n === 'height' ? 'h' : n}" value="${p[n === 'width' ? 'w' : n === 'height' ? 'h' : n]}"></label>`).join('')}</div><button>Save placeholder</button></form>`
          + `<form method="post" action="${s.base}/character-positional-confirm">${ids}<button>Confirm Positional</button></form></div>` : '';
      const fullFile = fullImageName(s.panelNumber - 1, i), hasFull = existsSync(join(s.comicDir, fullFile));
      const fullControls = e.stage === 'full' ? `<form method="post" action="${s.base}/character-full-render">${ids}${hasFull ? '<label>Tweak prompt<textarea name="tweak" placeholder="Describe what to change in this render"></textarea></label>' : ''}<button>${hasFull ? 'Tweak / Re-render Full' : 'Render Full'}</button></form>${hasFull ? `<form method="post" action="${s.base}/character-full-confirm">${ids}<button>Confirm Full Render</button></form>` : ''}` : '';
      const fullShown = hasFull ? `<figure><img data-zoom src="${escape(url(fullFile))}" alt="Full render for character ${i + 1}"><figcaption>Full render${e.stage === 'approved' ? ' (Approved Character)' : ''}</figcaption></figure>` : '';
      const backToPositional = e.stage === 'full' || e.stage === 'approved' ? `<form method="post" action="${s.base}/character-positional-back">${ids}<button>Return to Positional</button></form>` : '';
      return `<fieldset>${title}<p>Layer order ${e.layerOrder}${r ? `, region ${r.x},${r.y} ${r.w}x${r.h}` : ''}.</p><p>${escape(e.prompt)}</p>${render}${shown}${editor}${fullControls}${fullShown}${backToPositional}<form method="post" action="${s.base}/character-back">${ids}<button>Return to Pre-Render</button></form></fieldset>`;
    }
    const num = (name: string, value?: number) => `<label>${name}<input name="${name}" type="number" min="0" step="1" data-region-field="${name}"${value !== undefined ? ` value="${value}"` : ''}></label>`;
    const r = e.drawRegion;
    const stage = s.image
      ? `<div class="region-stage" style="position:relative;display:inline-block;max-width:100%;touch-action:none"><img data-region-image src="${escape(s.image)}" alt="Background for character ${i + 1}" style="display:block;max-width:100%;cursor:crosshair"><div data-region-rect hidden style="position:absolute;box-sizing:border-box;border:3px solid #ffeb00;outline:1px solid #000;pointer-events:none"></div></div>`
      : '<p class="placeholder">No background image yet. Complete the Background stage first.</p>';
    return `<fieldset>${title}<div class="region-editor"><p>Drag a rectangle over the background where this character should be drawn.</p>${stage}`
      + `<form method="post" action="${s.base}/character-inputs">${ids}`
      + `<label>Layer order<select name="layerOrder">${orders.map(o => `<option value="${o}"${o === e.layerOrder ? ' selected' : ''}>${o}</option>`).join('')}</select></label>`
      + `<div class="numbers">${num('x', r?.x)}${num('y', r?.y)}${num('width', r?.w)}${num('height', r?.h)}</div>`
      + `<label>Extra prompt<textarea name="prompt">${escape(e.prompt)}</textarea></label><button>Save inputs</button></form></div>`
      + `<form method="post" action="${s.base}/character-confirm">${ids}<button${r ? '' : ' disabled'}>Confirm Pre-Render</button></form></fieldset>`;
  }).join('');
}
