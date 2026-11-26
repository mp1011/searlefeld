import { dialogueLines } from '../stages/speech';
import { loadFont, reconcileBubbles } from '../stages/bubbles';
import type { Comic } from './app';
import { escape } from './views';
import { initialSelection, type Selection } from './panelEditor';
import { imageActions } from './imageActions';
import { join } from 'node:path';
import { COMIC_SRC_DIR } from '../scaffold';
import { cropEditorHtml, readBackgroundRecord } from './backgroundCrop';
import { layersPageHtml } from './backgroundLayers';
import { canEditSpeechPositions, speechPositionEditor } from './speechPositions';
import { characterPromptPanel } from './characterPromptPanel';
import { characterStageView, characterPlacement, characterShownImage, characterImageArt, characterLayerControl, canAcceptCharacters, characterMenuInfo } from './characterStageView';
import { backgroundMainView } from './backgroundMain';
import { characterMainView, characterActionsMenu, characterSelectorView, findCharacterIndex, imageSwitcherView, resolveImageView, characterSlug } from './characterMain';
import { measureHref, savedMeasure } from './characterMeasure';
import { comparisonView, fullComparisonView } from './comparison';

const phases = ['Panel Review', 'Background Generation', 'Character Generation', 'Speech'];
const hidden = (name: string, value: string | number) => `<input type="hidden" name="${name}" value="${escape(String(value))}">`;
const field = (name: string, label: string, value: string | number, type = 'text') => `<label>${label}<input name="${name}" type="${type}" value="${escape(String(value))}"${type === 'number' ? ' step="any" required' : ''}></label>`;
const area = (name: string, label: string, value: string) => `<label>${label}<textarea name="${name}">${escape(value)}</textarea></label>`;
/** A running/reviewable panel job shown in place of the panel's phase content, keeping the Compare pane. */
export interface JobOverride { panel: number; stage: number; html: string; image?: string }
export function panelView(comic: Comic, query: URLSearchParams, job?: JobOverride): string {
  const panels = comic.panels!; const status = comic.status!;
  const count = panels.panels.length;
  const fallback = initialSelection(status, count);
  const requested = { panel: Number(query.get('panel')), stage: Number(query.get('stage')) };
  const highest = Math.min(6, Math.max(3, status.stage, fallback.stage));
  const selected: Selection = job ? { panel: job.panel, stage: job.stage } : query.has('stage') && Number.isInteger(requested.stage) && requested.stage >= 3 && requested.stage <= highest && Number.isInteger(requested.panel) && requested.panel >= 1 && requested.panel <= count
    ? requested : query.get('stage') === '7' ? { stage: 7, panel: 0 } : fallback;
  const base = `/comics/${encodeURIComponent(comic.name)}`;
  const url = (panel: number, stage: number) => `${base}?panel=${panel}&amp;stage=${stage}`;
  const sidebar = `<aside class="panels" aria-label="Panels">${panels.panels.map((_, i) => `<a href="${url(i + 1, selected.stage === 7 ? 3 : selected.stage)}"${selected.panel === i + 1 ? ' aria-current="page"' : ''}>Panel ${i + 1}${comic.panelImages[i] ? `<img src="${escape(comic.panelImages[i]!)}" alt="Panel ${i + 1} preview">` : ''}${status.accepted?.['3']?.includes(i) ? '<small> Review accepted</small>' : ''}</a>`).join('')}<a href="${url(0, 7)}"${selected.stage === 7 ? ' aria-current="page"' : ''}>Full Comic</a></aside>`;
  const bar = `<nav class="phases" aria-label="Phase">${phases.map((label, i) => i + 3 <= highest ? `<a href="${url(selected.panel || 1, i + 3)}"${selected.stage === i + 3 ? ' aria-current="step"' : ''}>${label}</a>` : `<span>${label}</span>`).join('')}</nav>`;
  let content: string;
  if (selected.stage === 7) {
    const ready = panels.panels.every((_, i) => status.accepted?.['6']?.includes(i));
    content = `<section><h2>Full Comic</h2>${comic.fullImage ? `<img src="${escape(comic.fullImage)}" alt="Full Comic" data-zoom>` : '<p>No assembled comic yet. Complete the panel stages first.</p>'}${status.completed.includes(7) ? '<p>Comic assembly complete.</p>' : ''}<h3>Layout preview</h3>${comic.previewImage ? `<img src="${escape(comic.previewImage)}" alt="Preview sketch of the full comic" data-zoom>` : ''}<form method="post" action="${base}/preview-sketch"><button>Generate Preview Sketch</button></form><p>Sketches every panel (all stages) and stitches them to preview the layout. Approvals and finished images are untouched.</p>${ready || comic.fullImage ? `<form method="post" action="${base}/stitch"><button>${comic.fullImage ? 'Rebuild comic' : 'Assemble comic'}</button></form><p>Rebuild after revisiting and approving panel changes.</p>` : '<p>Complete and approve Speech for every panel to assemble the comic.</p>'}</section>`;
  }
  else {
    const panel = panels.panels[selected.panel - 1];
    const token = hidden('revision', comic.revision || '') + hidden('panel', selected.panel);
    const form = `<form method="post" action="${base}/save">${token}${field('title', 'Comic title', panels.title)}${area('generation_rules', 'Generation rules (extremely important; added to every image prompt and checked after generation)', panels.generation_rules || '')}<fieldset><legend>Dimensions and layout</legend><div class="numbers">${(['width', 'height', 'row', 'column'] as const).map(key => field(key, key === 'width' || key === 'height' ? `${key} (%)` : `${key} (0-based)`, panel[key], 'number')).join('')}</div></fieldset><fieldset><legend>Background</legend><label>Mode<select name="mode"><option value="generate"${panel.background.mode !== 'reference' ? ' selected' : ''}>Generate</option><option value="reference"${panel.background.mode === 'reference' ? ' selected' : ''}>Reference</option></select></label>${field('reference', 'Reference path', panel.background.reference || '')}${area('description', 'Background description', panel.background.description)}${area('foreground', 'Foreground objects', panel.background.foreground || '')}</fieldset>${hidden('characterCount', panel.characters.length)}${panel.characters.map((character, i) => `<fieldset><legend>Character ${i + 1}</legend>${field(`character.${i}.character`, 'Identity', character.character)}${area(`character.${i}.action`, 'Action and staging', character.action)}${field(`character.${i}.mood`, 'Mood', character.mood)}${area(`character.${i}.dialogue`, 'Dialogue', character.dialogue)}<button name="characterOp" value="remove:${i}">Save and remove this character</button></fieldset>`).join('')}<button name="characterOp" value="add">Save and add character</button><button>Save panel</button></form><form method="post" action="${base}/approve">${token}${hidden('stage', 3)}<p>Save changes before approving. Earlier edits keep later artwork and approvals.</p><button>Approve Panel ${selected.panel} description</button></form>`;
    const description = `<div class="description"><p>${escape(panel.background.description)}</p>${panel.characters.map(c => `<p><strong>${escape(c.character)}</strong> ${escape(c.action)} [${escape(c.mood)}]<br>${escape(c.dialogue)}</p>`).join('')}</div>`;
    const image = job?.image ?? comic.stageImages?.[selected.stage]?.[selected.panel - 1];
    const menu = (generator: string) => imageActions({ base, token, generator, hasImage: !!image, stage: selected.stage, regionHref: `${base}?panel=${selected.panel}&amp;stage=${selected.stage}&amp;region=1`, references: comic.references, chosen: comic.chosenReferences?.[selected.stage]?.[selected.panel - 1] });
    // Approval sits directly under the artwork; the longer action menu follows it.
    const backgroundMain = backgroundMainView({ root: comic.root, base, token, hiddenStage: hidden('stage', 4), panel: selected.panel, image, record: comic.backgroundRecords?.[selected.panel - 1], reference: panel.background.reference, descriptionAccepted: !!status.accepted?.['3']?.includes(selected.panel - 1), approved: !!status.accepted?.['4']?.includes(selected.panel - 1) });
    const editing = selected.stage === 4 && query.get('edit') === 'crop' || query.get('crop') === '1';
    const editingLayers = selected.stage === 4 && !job && query.get('edit') === 'layers';
    const menuBase = { base, token, hiddenStage: hidden('stage', 5), panel: selected.panel, image, characters: panel.characters, backgroundApproved: !!status.accepted?.['4']?.includes(selected.panel - 1), approved: !!status.accepted?.['5']?.includes(selected.panel - 1),
      measure: comic.root ? { href: measureHref(comic.name, selected.panel), measuredAt: savedMeasure(comic.root, join(comic.root, COMIC_SRC_DIR, comic.name), selected.panel - 1, panel.characters)?.updated } : undefined };
    const characterMain = characterMainView(menuBase);
    // `?character=<slug>` opens the per-character edit page; `phase=<n>` picks the phase.
    const editedIndex = query.has('character') ? findCharacterIndex(panel.characters, query.get('character')!) : -1;
    const editingCharacter = selected.stage === 5 && !job && comic.root && editedIndex >= 0;
    const sceneImage = comic.stageImages?.[5]?.[selected.panel - 1];
    const sceneSize = comic.characterSizes?.[selected.panel - 1];
    const characterState = { root: comic.root ?? '', comicDir: join(comic.root ?? '', COMIC_SRC_DIR, comic.name), base, comicName: comic.name, panelNumber: selected.panel, characters: panel.characters, image: comic.stageImages?.[4]?.[selected.panel - 1], only: editedIndex, phase: query.has('phase') ? Number(query.get('phase')) : undefined };
    const canEditPositions = !!sceneSize && canEditSpeechPositions(panel, !!sceneImage);
    const speech = `<form method="post" action="${base}/approve" class="approve">${token}${hidden('stage', 6)}<button${image && status.accepted?.['5']?.includes(selected.panel - 1) ? '' : ' disabled'}>Approve Panel ${selected.panel} speech</button>${status.accepted?.['6']?.includes(selected.panel - 1) ? '<span>Speech approved.</span>' : ''}</form><p>Dialogue comes from the saved panel form. <a href="${url(selected.panel, 3)}">Edit dialogue</a></p>${canEditPositions ? `<a role="button" href="${base}?panel=${selected.panel}&amp;stage=6&amp;positions=1">Edit Speech Positions</a>` : ''}${sceneImage && panel.style !== 'sketch' && dialogueLines(panel).length ? `<form method="post" action="${base}/suggest-positions" class="suggest">${token}<button>Suggest positions</button> <small>Asks the AI for a starting layout; replaces the current bubble positions.</small></form>` : ''}${menu('speech')}`;
    // Artwork first so the whole image is on screen without scrolling; controls follow.
    // Stage 5 view switcher: Background / Measurement / Current share the one image slot (`view=` query).
    const placement = editingCharacter ? characterPlacement({ ...characterState, root: comic.root! }) : undefined;
    const backgroundUrl = comic.stageImages?.[4]?.[selected.panel - 1];
    const view = resolveImageView(query.get('view'), { background: !!backgroundUrl, measure: !!placement?.guideUrl, current: true });
    const viewUrl = view === 'background' ? backgroundUrl : view === 'measure' ? placement?.guideUrl : undefined;
    const switcher = selected.stage === 5 && !job ? imageSwitcherView({ href: `${base}?panel=${selected.panel}&amp;stage=5${editingCharacter ? `&amp;character=${encodeURIComponent(characterSlug(panel.characters[editedIndex].character))}` : ''}`, view, available: { background: !!backgroundUrl, measure: !!placement?.guideUrl, current: true } }) : '';
    const viewArt = viewUrl ? `<img src="${escape(viewUrl)}" alt="${view === 'background' ? 'Panel background' : 'Placement guide'}" data-zoom>` : undefined;
    const art = selected.stage === 6 && !job && query.get('positions') === '1' && canEditPositions
      ? speechPositionEditor({ base, token, panel: selected.panel, image: sceneImage!, bubbles: reconcileBubbles(panel, sceneSize!, loadFont()), size: sceneSize! })
      : selected.stage === 4 && comic.root && editingLayers
      ? layersPageHtml(comic.root, base, token, selected.panel, comic.backgroundRecords?.[selected.panel - 1], escape)
      : selected.stage === 4 && comic.root && editing
      ? cropEditorHtml(comic.root, base, token, selected.panel, panel, comic.backgroundRecords?.[selected.panel - 1], panel.background.reference, escape)
      : selected.stage === 4 ? backgroundMain.art
      : selected.stage === 5 && viewArt ? viewArt
      : selected.stage === 5 && !editingCharacter ? characterMain.art
      : selected.stage === 5 && comic.root ? characterImageArt({ ...characterState, root: comic.root })
      : image ? `<img src="${escape(image)}" alt="Current stage artwork" data-zoom>` : '<p class="placeholder">No artwork for this phase yet.</p>';
    // The comparison's left side is whatever this page displays: the per-character phase image, the live layers preview, else the stage artwork.
    const shownImage = selected.stage === 5 && viewUrl ? viewUrl
      : editingCharacter ? characterShownImage(characterState)
      : editingLayers ? `${base}/layers-preview?panel=${selected.panel}` : image;
    const selector = characterSelectorView({ base, panel: selected.panel, characters: panel.characters, selected: editingCharacter ? editedIndex : -1, view });
    const menuState = { ...menuBase, canAcceptAll: comic.root ? canAcceptCharacters({ ...characterState, root: comic.root }) : false, character: editingCharacter ? characterMenuInfo({ ...characterState, root: comic.root! }) : undefined };
    const actionsMenu = characterActionsMenu(menuState);
    const stageControls = selected.stage === 4 ? backgroundMain.controls : selected.stage === 5 ? (editingCharacter ? `${actionsMenu}${selector}${characterLayerControl({ ...characterState, root: comic.root! })}${characterStageView({ ...characterState, root: comic.root! })}` : `${actionsMenu}${selector}`) : speech;
    const promptPanel = selected.stage === 5 && !job && comic.root ? characterPromptPanel({ ...characterState, root: comic.root, only: editingCharacter ? editedIndex : undefined, sceneImage: !!sceneImage }) : '';
    // Stage 5 is a docked workspace: image fills the free height, prompt area above the bottom-docked controls.
    const stageView = selected.stage === 5
      ? `<div class="stage-view character-workspace"><div class="stage-art" data-region="image">${switcher}${art}${placement?.text ?? ''}</div><div class="workspace-prompt" data-region="prompt">${promptPanel}</div><div class="stage-controls" data-region="controls">${stageControls}</div></div>`
      : `<div class="stage-view"><div class="stage-art">${art}</div><div class="stage-controls">${stageControls}</div></div>`;
    const siblings = panels.panels.flatMap((_, i) => i + 1 === selected.panel ? [] : [{ id: `panel:${i + 1}`, label: `Panel ${i + 1} · ${phases[selected.stage - 3]}`, url: comic.stageImages?.[selected.stage]?.[i], message: `No artwork for panel ${i + 1} in this phase yet.` }]);
    const previous = comic.previousImages?.[selected.stage]?.[selected.panel - 1];
    const previousOption = previous ? [{ id: 'previous', label: 'Previous version', url: previous }] : [];
    const chosen = comic.chosenReferences?.[selected.stage]?.[selected.panel - 1];
    const chosenUrl = comic.references?.find(r => r.id === chosen)?.url;
    const chosenOption = chosen ? [{ id: 'chosen-reference', label: `Chosen reference · ${chosen}`, url: chosenUrl, message: `Chosen reference not found in the reference library: ${chosen}` }] : [];
    const compareOptions = [...(comic.comparisons?.[selected.panel - 1] || [{ id: 'background', label: 'Panel background' }]), ...chosenOption, ...previousOption, ...(selected.stage >= 4 ? siblings : []), ...(comic.library || [])];
    content = `<div class="split"><section><h2>Panel ${selected.panel} · ${phases[selected.stage - 3]}</h2>${job ? job.html : selected.stage === 3 ? description + form : stageView}</section>${comparisonView(compareOptions, base, selected.panel, selected.stage, query)}</div>${query.get('full') === '1' ? fullComparisonView(compareOptions, base, selected.panel, selected.stage, query, shownImage) : ''}`;
  }
  return `<div class="editor">${sidebar}<div>${bar}${content}<p class="hint">Refresh or reopen to load changes saved on disk.</p></div></div>`;
}


