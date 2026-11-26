import { expect, it } from 'vitest';
import { characterActionsMenu, characterMainView, characterSelectorView, characterSlug } from '../editor/characterMain';

const state = (over: Partial<Parameters<typeof characterMainView>[0]> = {}) => ({
  base: '/comics/000_test', token: '<input type="hidden" name="panel" value="1">', hiddenStage: '<input type="hidden" name="stage" value="5">', panel: 1,
  characters: [{ character: 'Ailan' }, { character: 'Bea Smith' }], backgroundApproved: true, approved: false, ...over,
});

it('main view: one img when an image exists, none otherwise; no action buttons', () => {
  const v = characterMainView(state({ image: '/assets/x.png' }));
  expect(v.art.match(/<img/g)).toHaveLength(1);
  expect(v.controls).toBe('');
  expect(characterMainView(state()).art).not.toContain('<img');
});

const info = { index: 1, hasImage: true, extracted: false, accepted: false };
const menu = (over: object = {}) => characterActionsMenu({ ...state({ image: '/x.png', measure: { href: '/comics/000_test/measure?panel=1' } }), ...over });

it('actions toggle targets a closed native popover that escapes the dock clipping', () => {
  const html = menu();
  const target = html.match(/<button\b[^>]*popovertarget="([^"]+)"[^>]*>/);
  expect(target).not.toBeNull();
  expect(target![0]).toContain('aria-label="Actions"');
  expect(html).toContain(`id="${target![1]}" popover="auto"`);
  expect(html).not.toContain('autofocus');
});
it('All: Measure and Accept Panel, no Extract', () => {
  const html = menu();
  expect(html).toContain('href="/comics/000_test/measure?panel=1"');
  expect(html).toContain('Not measured');
  expect(html).toMatch(/action="\/comics\/000_test\/approve"[^]*?<button>Accept Panel<\/button>/);
  expect(html).toContain('action="/comics/000_test/character-panel-image-accept"');
  expect(html).not.toContain('character-extract');
});
it('Accept Panel is disabled without a background approval or image', () => {
  expect(menu({ backgroundApproved: false })).toMatch(/<button disabled>Accept Panel</);
  expect(menu({ image: undefined })).toMatch(/<button disabled>Accept Panel</);
});
it('character: Measure, Extract and Accept with the hidden character index', () => {
  const html = menu({ character: info });
  expect(html).toContain('Measure Characters');
  expect(html).toMatch(/action="\/comics\/000_test\/character-extract"><input type="hidden" name="panel" value="1"><input type="hidden" name="character" value="1"><button>Extract Current Character/);
  expect(html).toContain('action="/comics/000_test/character-image-accept"');
  expect(html).toContain('>Accept Character<');
  expect(html).not.toContain('Reposition');
});
it('character without an image: Extract and Accept disabled', () => {
  const html = menu({ character: { ...info, hasImage: false } });
  expect(html).toMatch(/<button disabled>Extract Current Character/);
  expect(html).toMatch(/<button disabled>Accept Character</);
});
it('character: Reposition when extracted, Back to Render when accepted', () => {
  expect(menu({ character: { ...info, extracted: true } })).toContain('character-reposition?panel=1&amp;character=1');
  const accepted = menu({ character: { ...info, accepted: true } });
  expect(accepted).toContain('action="/comics/000_test/character-back"');
  expect(accepted).not.toContain('character-image-accept');
});

it('slugs names', () => { expect(characterSlug(' Bea  Smith!')).toBe('bea-smith'); });


const chars = [{ character: 'Ailan' }, { character: 'Bea Smith' }];
it('selector lists All plus each character and preselects All when none is selected', () => {
  const html = characterSelectorView({ base: '/comics/x', panel: 2, characters: chars, selected: -1 });
  expect(html).toContain('<option value="" selected>All</option>');
  expect(html).toContain('<option value="ailan">Ailan</option>');
  expect(html).toContain('<option value="bea-smith">Bea Smith</option>');
  expect(html).toContain('method="get"'); expect(html).toContain('name="panel" value="2"');
  expect(html).not.toContain('>Edit ');
  expect(html).not.toContain('<button'); expect(html).toContain('<select name="character" data-autosubmit>');
});
it('selector preselects the selected character by slug', () => {
  const html = characterSelectorView({ base: '/comics/x', panel: 1, characters: chars, selected: 1 });
  expect(html).toContain('<option value="bea-smith" selected>Bea Smith</option>');
  expect(html).not.toContain('value="" selected');
});
