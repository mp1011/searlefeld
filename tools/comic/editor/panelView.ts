import { existsSync } from 'node:fs';
import { dialogueLines } from '../stages/speech';
import { loadFont, reconcileBubbles } from '../stages/bubbles';
import { assetUrl, type Comic } from './app';
import { escape } from './views';
import { BACKGROUND_ADJUST_VIEW, CHARACTER_MEASUREMENT_VIEW, editorStageForNavigation, initialSelection, type Selection } from './panelEditor';
import { imageActions } from './imageActions';
import { join } from 'node:path';
import { COMIC_SRC_DIR } from '../scaffold';
import { cropEditorHtml } from './backgroundCrop';
import { layersPageHtml } from './backgroundLayers';
import { canEditSpeechPositions, speechPositionEditor } from './speechPositions';
import { characterPromptPanel } from './characterPromptPanel';
import { characterStageView, characterPlacement, characterShownImage, characterImageArt, characterLayerControl, characterMenuInfo } from './characterStageView';
import { backgroundMainView } from './backgroundMain';
import { characterMainView, characterActionsMenu, findCharacterIndex, imageSwitcherView, resolveImageView, characterSlug } from './characterMain';
import { measureHref, savedMeasure } from './characterMeasure';
import { panelPlacementView } from './panelPlacement';
import { comparisonView, fullComparisonView } from './comparison';
import { BACKGROUND_ADJUST_STAGE, NAV_STAGES, NAV_STAGE_ORDER, backgroundAccepted, canAdvance, currentStage, fullBackgroundBlocked, originalBackgroundDigest, pendingBackgrounds, placementFileName } from '../navigation';
import type { Status } from '../status';
import { validScene } from '../uiCharacter';
import { acceptedAdjustment, backgroundAdjustmentBatch, effectiveBackgroundName, previewBackground } from '../adjustedBackground';

const phases = ['Panel Review', 'Background Generation', 'Character Generation', 'Speech'];
const hidden = (name: string, value: string | number) => `<input type="hidden" name="${name}" value="${escape(String(value))}">`;
const field = (name: string, label: string, value: string | number, type = 'text') => `<label>${label}<input name="${name}" type="${type}" value="${escape(String(value))}"${type === 'number' ? ' step="any" required' : ''}></label>`;
const area = (name: string, label: string, value: string) => `<label>${label}<textarea name="${name}">${escape(value)}</textarea></label>`;

function panelReviewLabel({ accepted, completed }: Status, index: number, comicDir?: string): string {
  if (!accepted?.['3']?.includes(index)) return 'Pending Panel Approval';
  if (!accepted['4']?.includes(index)) return 'Pending Background Approval';
  const detailApproved = accepted['5']?.includes(index);
  const speechApproved = accepted['6']?.includes(index);
  // Earlier finished comics recorded their approvals before placement PNGs existed.
  if (completed.includes(7) && detailApproved && speechApproved) return 'Reviewed';
  if (!comicDir || !existsSync(join(comicDir, placementFileName(index)))) return 'Pending Character Placement';
  if (!detailApproved) return 'Pending Panel Detail Approval';
  if (!speechApproved) return 'Pending Speech Approval';
  return 'Reviewed';
}

/** A job displayed inside the selected editor tab. */
export interface JobOverride { panel: number; stage: number; html: string; image?: string }
export function panelView(comic: Comic, query: URLSearchParams, job?: JobOverride): string {
  const panels = comic.panels!; const status = comic.status!;
  const count = panels.panels.length;
  const comicDir = comic.root ? join(comic.root, COMIC_SRC_DIR, comic.name) : undefined;
  const navStage = comicDir ? currentStage(comicDir) : 1;
  const navIndex = NAV_STAGE_ORDER.indexOf(navStage);
  const fallback = initialSelection(status, count);
  const navigationView = editorStageForNavigation(navStage);
  const adjusting = navStage === BACKGROUND_ADJUST_STAGE;
  const editorStage = status.navigation || adjusting || navigationView === CHARACTER_MEASUREMENT_VIEW ? navigationView : fallback.stage;
  const placing = editorStage === CHARACTER_MEASUREMENT_VIEW;
  const requested = { panel: Number(query.get('panel')), stage: Number(query.get('stage')) };
  const panelNumber = Number.isInteger(requested.panel) && requested.panel >= 1 && requested.panel <= count
    ? requested.panel : (adjusting && comicDir ? pendingBackgrounds(comicDir, status, count)[0] : fallback.panel) || 1;
  const reviewLabels = panels.panels.map((_, i) => panelReviewLabel(status, i, comicDir));
  const reviewedPanel = reviewLabels[panelNumber - 1] === 'Reviewed';
  const panelStageLimit = placing ? 5 : adjusting || editorStage === 7 ? 4 : editorStage;
  const highest = reviewedPanel ? 6 : Math.min(6, Math.max(3, status.stage, fallback.stage, panelStageLimit));
  const requestedPanelStage = Number.isInteger(requested.stage) && requested.stage >= 3 && requested.stage <= highest;
  const requestedPlacement = (placing || reviewedPanel) && requested.stage === CHARACTER_MEASUREMENT_VIEW;
  const requestedAdjust = requested.stage === BACKGROUND_ADJUST_VIEW && (adjusting || reviewedPanel);
  const viewStage = requested.stage === 7 || requestedPlacement || requestedPanelStage || requestedAdjust ? requested.stage : editorStage;
  const selected: Selection = job ? { panel: job.panel, stage: job.stage } : { panel: panelNumber, stage: viewStage };
  const base = `/comics/${encodeURIComponent(comic.name)}`;
  const url = (panel: number, stage: number) => `${base}?panel=${panel}&amp;stage=${stage}`;
  const panelStage = selected.stage === 7 && navStage !== 3 ? (editorStage === 7 ? 3 : editorStage) : selected.stage;
  const highlightPanel = selected.stage !== 7 || (navStage === 3 || reviewedPanel) && requested.panel === panelNumber;
  const reviewedNavigation = !job && highlightPanel && reviewedPanel;
  const reviewDetail = selected.stage === 7 && comic.allCharactersImage && highest >= 5;
  const sidebar = `<aside class="panels" aria-label="Panels">${panels.panels.map((_, i) => `<a href="${url(i + 1, reviewDetail && comic.stageImages?.[5]?.[i] ? 5 : panelStage)}"${highlightPanel && selected.panel === i + 1 ? ' aria-current="page"' : ''}>Panel ${i + 1}${comic.panelImages[i] ? `<img src="${escape(comic.panelImages[i]!)}" alt="Panel ${i + 1} preview">` : ''}<small>${reviewLabels[i]}</small></a>`).join('')}<a href="${url(0, 7)}"${!highlightPanel ? ' aria-current="page"' : ''}>Full Comic</a></aside>`;
  const navButton = (to: string | number, label: string, disabled = false, title = label) =>
    `<form method="post" action="${base}/navigate" class="stage-nav">${hidden('to', to)}${hidden('panel', selected.panel || panelNumber)}<button title="${title}"${disabled ? ' disabled' : ''}>${label}</button></form>`;
  const next = NAV_STAGE_ORDER[navIndex + 1];
  const advance = comicDir && next ? canAdvance(comicDir) : undefined;
  const advanceReason = (navStage === 2 || navStage === 4 || adjusting || (navStage === 3 && fullBackgroundBlocked(comicDir!))) && advance?.reason;
  const progress = comicDir ? `<nav class="comic-stages" aria-label="Comic stages"><ol role="list">${NAV_STAGE_ORDER.map((stage, i) => {
    const label = NAV_STAGES[stage - 1];
    const view = editorStageForNavigation(stage);
    const active = reviewedNavigation ? view === selected.stage : stage === navStage;
    const state = active ? 'active' : reviewedNavigation || i < navIndex ? 'completed' : 'upcoming';
    const name = `${i + 1}. ${label}`;
    const heading = reviewedNavigation ? `<a href="${url(selected.panel, view)}">${name}</a>`
      : state === 'completed' ? navButton(stage, name, false, `Return to ${label}`) : name;
    return `<li data-state="${state}"${active ? ' aria-current="step"' : ''}>${heading}</li>`;
  }).join('')}</ol>${advance ? navButton('next', `Next: ${NAV_STAGES[next - 1]}`, !advance.ok) : ''}${advanceReason ? `<p role="status">${escape(advanceReason)}</p>` : ''}</nav>` : '';
  let content: string;
  if (selected.stage === 7) {
    const ready = panels.panels.every((_, i) => status.accepted?.['6']?.includes(i));
    const showCharacters = query.get('view') !== 'hide-characters';
    content = `<section><h2>Full Comic</h2>
      <form method="get" action="${base}/full-detail"><button${comic.fullDetailReady ? '' : ' disabled'}>Generate Character Detail</button></form>
      ${comic.fullDetailReady ? '' : '<p class="hint">Generate the full comic background before choosing panels for detail.</p>'}
      ${comic.allCharactersImage ? `<form method="get" action="${base}">${hidden('panel', 0)}${hidden('stage', 7)}${showCharacters ? hidden('view', 'hide-characters') : ''}<button>${showCharacters ? 'Hide' : 'Show'} Full Comic with Characters</button></form>
      ${showCharacters ? `<img src="${escape(comic.allCharactersImage)}" alt="Full comic with speech-free panel artwork" data-zoom>` : ''}` : ''}
      ${comic.fullImage ? `<img src="${escape(comic.fullImage)}" alt="Full Comic" data-zoom>` : '<p>No assembled comic yet. Complete the panel stages first.</p>'}
      ${status.completed.includes(7) ? '<p>Comic assembly complete.</p>' : ''}
      <h3>Full background</h3>
      ${job?.html ?? `<form method="post" action="${base}/full-background"><button${comicDir && fullBackgroundBlocked(comicDir) ? ' disabled' : ''}>Generate Full Background</button></form>`}
      ${comic.fullBackgroundImage ? `<img src="${escape(comic.fullBackgroundImage)}" alt="Full comic background" data-zoom>` : ''}
      <h3>Layout preview</h3>
      ${comic.previewImage ? `<img src="${escape(comic.previewImage)}" alt="Preview sketch of the full comic" data-zoom>` : ''}
      <form method="post" action="${base}/preview-sketch"><button>Generate Preview Sketch</button></form><p>Generates a rough sketch of the entire comic.</p>
      ${ready || comic.fullImage ? `<form method="post" action="${base}/stitch"><button>${comic.fullImage ? 'Rebuild comic' : 'Assemble comic'}</button></form><p>Rebuild after revisiting and approving panel changes.</p>` : '<p>Complete and approve Speech for every panel to assemble the comic.</p>'}
    </section>`;
  }
  else if (selected.stage === BACKGROUND_ADJUST_VIEW && comicDir) {
    const index = selected.panel - 1;
    const image = comic.stageImages?.[4]?.[index];
    const digest = image && originalBackgroundDigest(comicDir, index);
    const accepted = !!digest && backgroundAccepted(comicDir, status, index, digest);
    const preview = digest && previewBackground(comicDir, status, index, digest);
    const adjusted = digest && acceptedAdjustment(comicDir, status, index, digest);
    const prompts = status.backgroundAdjustment;
    const common = hidden('panel', selected.panel) + hidden('revision', comic.revision || '') + hidden('background', digest || '');
    const acceptForm = (label: string, input = '') => `<form method="post" action="${base}/accept-background" class="approve">${common}${input}<button>${label}</button></form>`;
    content = `<section><h2>Panel ${selected.panel} · Background Adjust</h2>
      <div class="stage-art">${image ? `<img src="${escape(image)}" alt="Generated background" data-zoom>` : '<p class="placeholder">Generate this panel’s background first.</p>'}</div>
      ${adjusted ? `<div class="stage-art"><img src="${escape(assetUrl(comic.name, adjusted))}" alt="Accepted background adjustment" data-zoom></div>` : ''}
      ${accepted ? '<p role="status">Background accepted.</p>' : ''}
      ${preview ? `<div class="stage-art"><img src="${escape(assetUrl(comic.name, preview))}" alt="Background adjustment preview" data-zoom></div>` : ''}
      ${adjusting && digest ? `<form method="post" action="${base}/adjust-background">${common}${hidden('basis', preview || effectiveBackgroundName(comicDir, index, status))}
        ${area('global', 'Global prompt', prompts?.global ?? '')}${area('local', 'Panel prompt', prompts?.prompts[index] ?? '')}
        <button>Adjust this panel</button>
        ${backgroundAdjustmentBatch(comicDir, status, count) ? '<button name="action" value="remaining">Adjust remaining panels</button>' : ''}
        <button name="action" value="save">Save prompts</button></form>
        ${preview ? acceptForm('Accept Preview', hidden('preview', preview)) : ''}
        ${!accepted || adjusted || preview ? acceptForm('Accept Original Background') : ''}` : ''}</section>`;
  }
  else if (selected.stage === CHARACTER_MEASUREMENT_VIEW && comic.root) {
    content = `<section>${panelPlacementView(comic.root, comic.name, comicDir!, selected.panel, panels.panels[selected.panel - 1])}</section>`;
  }
  else {
    const panel = panels.panels[selected.panel - 1];
    const token = hidden('revision', comic.revision || '') + hidden('panel', selected.panel);
    const form = `<form method="post" action="${base}/save">${token}${field('title', 'Comic title', panels.title)}${area('generation_rules', 'Generation rules (extremely important; added to every image prompt and checked after generation)', panels.generation_rules || '')}<fieldset><legend>Dimensions and layout</legend><div class="numbers">${(['width', 'height', 'row', 'column'] as const).map(key => field(key, key === 'width' || key === 'height' ? `${key} (%)` : `${key} (0-based)`, panel[key], 'number')).join('')}</div></fieldset><fieldset><legend>Background</legend>${area('description', 'Background description', panel.background.description)}${area('foreground', 'Foreground objects', panel.background.foreground || '')}</fieldset>${hidden('characterCount', panel.characters.length)}${panel.characters.map((character, i) => `<fieldset><legend>Character ${i + 1}</legend>${field(`character.${i}.character`, 'Identity', character.character)}${area(`character.${i}.action`, 'Action and staging', character.action)}${field(`character.${i}.mood`, 'Mood', character.mood)}${area(`character.${i}.dialogue`, 'Dialogue', character.dialogue)}<button name="characterOp" value="remove:${i}">Remove this Character</button></fieldset>`).join('')}<button name="characterOp" value="add">Add Character</button><button>Save panel</button></form><form method="post" action="${base}/approve">${token}${hidden('stage', 3)}<p>Save changes before approving. Earlier edits keep later artwork and approvals.</p><button>Approve Panel ${selected.panel} description</button></form>`;
    const description = `<div class="description"><p>${escape(panel.background.description)}</p>${panel.characters.map(c => `<p><strong>${escape(c.character)}</strong> ${escape(c.action)} [${escape(c.mood)}]<br>${escape(c.dialogue)}</p>`).join('')}</div>`;
    const image = job?.image ?? comic.stageImages?.[selected.stage]?.[selected.panel - 1];
    const menu = (generator: string) => imageActions({ base, token, generator, hasImage: !!image, stage: selected.stage, regionHref: `${base}?panel=${selected.panel}&amp;stage=${selected.stage}&amp;region=1`, references: comic.references, chosen: comic.chosenReferences?.[selected.stage]?.[selected.panel - 1] });
    // Approval sits directly under the artwork; the longer action menu follows it.
    const backgroundMain = backgroundMainView({ base, token, hiddenStage: hidden('stage', 4), panel: selected.panel, image, descriptionAccepted: !!status.accepted?.['3']?.includes(selected.panel - 1), approved: !!status.accepted?.['4']?.includes(selected.panel - 1) });
    const editing = selected.stage === 4 && query.get('edit') === 'crop' || query.get('crop') === '1';
    const editingLayers = selected.stage === 4 && !job && query.get('edit') === 'layers';
    const backgroundApproved = !!status.accepted?.['4']?.includes(selected.panel - 1);
    const detailApproved = !!status.accepted?.['5']?.includes(selected.panel - 1);
    const menuBase = { base, token, hiddenStage: hidden('stage', 5), panel: selected.panel, image, backgroundApproved, approved: detailApproved };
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
    let detailControls = '';
    if (selected.stage === 5) {
      if (editingCharacter) {
        const measure = { href: measureHref(comic.name, selected.panel), measuredAt: savedMeasure(comic.root!, comicDir!, selected.panel - 1, panel.characters)?.updated };
        const actionsMenu = characterActionsMenu({ ...menuBase, measure, character: characterMenuInfo(characterState)! });
        detailControls = actionsMenu + characterLayerControl(characterState) + characterStageView(characterState);
      } else {
        const canApprove = backgroundApproved && sceneImage && comicDir && validScene(comicDir, selected.panel - 1);
        detailControls = `<form method="post" action="${base}/approve" class="approve">${token}${menuBase.hiddenStage}<button${canApprove ? '' : ' disabled'}>Approve Panel Detail</button>${detailApproved ? '<span>Panel detail approved.</span>' : ''}</form>`;
      }
    }
    const stageControls = selected.stage === 4 ? backgroundMain.controls : selected.stage === 5 ? detailControls : speech;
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
  return `<div class="editor">${sidebar}<div>${progress}${content}<p class="hint">Refresh or reopen to load changes saved on disk.</p></div></div>`;
}


