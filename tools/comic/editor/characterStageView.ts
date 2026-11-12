import { existsSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { escape } from './views';
import { backgroundFileName } from '../stages/background';
import { fullImageName } from './characterFull';
import { placeholderLayerName, positionalImageName } from './characterPositional';
import { placeholderHandles } from './characterPlaceholder';
import { CHARACTER_PHASES, characterPhaseNav, characterSlug, resolvePhase } from './characterMain';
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
  /** Edit page: restrict the view to this character index. */
  only?: number;
  /** Edit page: requested phase (1-based); falls back to the character's current phase when unreached. */
  phase?: number;
  /** Edit page, Position phase: show the Adjust Position page. */
  adjust?: boolean;
  /** Edit page, Full Render phase: show the Area of Effect page. */
  effect?: boolean;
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
    if (s.only !== undefined && s.only !== i) return '';
    const real = record.characters[i];
    const phase = s.only !== undefined ? resolvePhase(real.stage, s.phase) : undefined;
    // Viewing an earlier phase shows that phase's UI without touching the saved record.
    const e = phase ? { ...real, stage: CHARACTER_PHASES[phase - 1].stage } : real;
    const ids = hidden('panel', s.panelNumber) + hidden('character', i);
    const nav = phase ? characterPhaseNav(real.stage, `${s.base}?panel=${s.panelNumber}&amp;stage=5&amp;character=${encodeURIComponent(characterSlug(c.character))}`, phase) : '';
    const title = nav + `<legend>Character ${i + 1}: ${escape(c.character)} <small>(${escape(real.stage)})</small></legend>`;
    if (e.stage !== 'pre-render') {
      const r = e.drawRegion;
      const url = (name: string) => `/assets/comics/${encodeURIComponent(s.comicName)}/${name}?v=${versionOf(s.comicDir, name)}`;
      const flat = existsSync(join(s.comicDir, positionalImageName(s.panelNumber - 1, i))), layer = existsSync(join(s.comicDir, placeholderLayerName(s.panelNumber - 1, i)));
      const p = e.placeholderRect;
      const info = `<p>Layer order ${e.layerOrder}${r ? `, region ${r.x},${r.y} ${r.w}x${r.h}` : ''}.</p><p>${escape(e.prompt)}</p>`;
      const optionalPrompt = '<label>Prompt (optional)<textarea name="tweak" placeholder="Describe what you want from this render"></textarea></label>';
      if (e.stage === 'positional' && s.adjust && p && layer) {
        // Adjust Position page: move/scale the placeholder over the live preview, then commit.
        const previewUrl = `${s.base}/character-preview?panel=${s.panelNumber}&character=${i}`;
        const field = (n: string, k: 'x' | 'y' | 'w' | 'h') => `<label>${n}<input name="${n}" type="number" min="0" step="1" data-placeholder-field="${k}" value="${p[k]}"></label>`;
        return `<fieldset>${title}${info}<div class="placeholder-editor"><p>Drag the yellow box to move the character; drag a handle to scale it. The preview shows layers above order ${e.layerOrder} in front of it.</p>`
          + `<div style="position:relative;display:inline-block;max-width:100%;touch-action:none"><img data-placeholder-image data-placeholder-preview data-preview-url="${escape(previewUrl)}" src="${escape(`${previewUrl}&v=${versionOf(s.comicDir, placeholderLayerName(s.panelNumber - 1, i))}`)}" alt="Adjust position preview for character ${i + 1}" style="display:block;max-width:100%">${placeholderHandles()}</div>`
          + `<form method="post" action="${s.base}/character-placeholder">${ids}<div class="numbers">${field('x', 'x')}${field('y', 'y')}${field('width', 'w')}${field('height', 'h')}</div><button>Commit Position</button></form></div></fieldset>`;
      }
      if (e.stage === 'positional') {
        const shown = flat ? `<figure><img data-zoom src="${escape(url(positionalImageName(s.panelNumber - 1, i)))}" alt="Positional render for character ${i + 1}"></figure>` : '';
        const render = `<form method="post" action="${s.base}/character-render">${ids}${optionalPrompt}<button>${flat ? 'Regenerate' : 'Render Positional'}</button></form>`;
        const reposition = flat && p && layer ? `<a role="button" href="${s.base}?panel=${s.panelNumber}&amp;stage=5&amp;character=${encodeURIComponent(characterSlug(c.character))}&amp;phase=2&amp;adjust=1">Reposition Character</a>` : '';
        const confirm = flat && p ? `<form method="post" action="${s.base}/character-positional-confirm">${ids}<button>Confirm Positional</button></form>` : '';
        return `<fieldset>${title}${info}${shown}${render}${reposition}${confirm}</fieldset>`;
      }
      const fullFile = fullImageName(s.panelNumber - 1, i), hasFull = existsSync(join(s.comicDir, fullFile));
      const charUrl = `${s.base}?panel=${s.panelNumber}&amp;stage=5&amp;character=${encodeURIComponent(characterSlug(c.character))}`;
      if (e.stage === 'full' && s.effect && p) {
        // Area of Effect page: the region the agent may change; defaults to the positional rectangle until set.
        const a = e.effectRect ?? p, shownImage = hasFull ? fullFile : backgroundFileName(s.panelNumber - 1);
        const field = (n: string, k: 'x' | 'y' | 'w' | 'h') => `<label>${n}<input name="${n}" type="number" min="0" step="1" data-placeholder-field="${k}" value="${a[k]}"></label>`;
        return `<fieldset>${title}${info}<div class="placeholder-editor"><p>${e.effectRect ? 'Drag the yellow box to change the area the Full Render may alter (shadows and other effects).' : 'No area of effect is saved yet: the agent will choose one on the next Full Render. Adjust and save to set it yourself.'} It must contain the character's positional rectangle (${p.x},${p.y} ${p.w}x${p.h}).</p>`
          + `<div style="position:relative;display:inline-block;max-width:100%;touch-action:none"><img data-placeholder-image src="${escape(url(shownImage))}" alt="Area of effect for character ${i + 1}" style="display:block;max-width:100%">${placeholderHandles()}</div>`
          + `<form method="post" action="${s.base}/character-effect">${ids}<div class="numbers">${field('x', 'x')}${field('y', 'y')}${field('width', 'w')}${field('height', 'h')}</div><button>Save Area of Effect</button></form><a role="button" href="${charUrl}">Back to Full Render</a></div></fieldset>`;
      }
      const effectButton = e.stage === 'full' && p ? `<a role="button" href="${charUrl}&amp;effect=1">Show Area of Effect</a>` : '';
      const fullControls = e.stage === 'full' ? `<form method="post" action="${s.base}/character-full-render">${ids}${optionalPrompt}<button>Render Full</button></form>${hasFull ? `<form method="post" action="${s.base}/character-full-confirm">${ids}<button>Confirm Full Render</button></form>` : ''}` : '';
      const fullShown = hasFull ? `<figure><img data-zoom src="${escape(url(fullFile))}" alt="Full render for character ${i + 1}">${e.stage === 'approved' ? '<figcaption>Approved Character</figcaption>' : ''}</figure>` : '';
      return `<fieldset>${title}${info}${fullShown}${fullControls}${effectButton}</fieldset>`;
    }
    const num = (name: string, value?: number) => `<label>${name}<input name="${name}" type="number" min="0" step="1" data-region-field="${name}"${value !== undefined ? ` value="${value}"` : ''}></label>`;
    const r = e.drawRegion;
    const stage = s.image
      ? `<div class="region-stage" style="position:relative;display:inline-block;max-width:100%;touch-action:none"><img data-region-image src="${escape(s.image)}" alt="Background for character ${i + 1}" style="display:block;max-width:100%;cursor:crosshair"><div data-region-rect hidden style="position:absolute;box-sizing:border-box;border:3px solid #ffeb00;outline:1px solid #000;pointer-events:none"></div></div>`
      : '<p class="placeholder">No background image yet. Complete the Background stage first.</p>';
    return `<fieldset>${title}<div class="region-editor"><p>Drag a rectangle over the background where this character should be drawn.</p>${stage}`
      + `<form method="post" action="${s.base}/character-confirm">${ids}`
      + `<label>Layer order<select name="layerOrder">${orders.map(o => `<option value="${o}"${o === e.layerOrder ? ' selected' : ''}>${o}</option>`).join('')}</select></label>`
      + `<div class="numbers">${num('x', r?.x)}${num('y', r?.y)}${num('width', r?.w)}${num('height', r?.h)}</div>`
      + `<label>Extra prompt<textarea name="prompt">${escape(e.prompt)}</textarea></label><button>Confirm Pre-Render</button></form></div></fieldset>`;
  }).join('');
}
