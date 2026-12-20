import { expect, it } from 'vitest';
import { characterActionsMenu, characterMainView, characterSlug } from '../editor/characterMain';

const state = (over: Partial<Parameters<typeof characterMainView>[0]> = {}) => ({
  base: '/comics/000_test', token: '<input type="hidden" name="panel" value="1">', hiddenStage: '<input type="hidden" name="stage" value="5">', panel: 1,
  backgroundApproved: true, approved: false, ...over,
});

it('main view: one img when an image exists, none otherwise; no action buttons', () => {
  const v = characterMainView(state({ image: '/assets/x.png' }));
  expect(v.art.match(/<img/g)).toHaveLength(1);
  expect(v.controls).toBe('');
  expect(characterMainView(state()).art).not.toContain('<img');
});

const info = { index: 1, hasImage: true, extracted: false, accepted: false };
const menu = (over: Partial<Parameters<typeof characterActionsMenu>[0]> = {}) => characterActionsMenu({ ...state({ image: '/x.png', measure: { href: '/comics/000_test/measure?panel=1' } }), character: info, ...over });

it('actions toggle targets a closed native popover that escapes the dock clipping', () => {
  const html = menu();
  const target = html.match(/<button\b[^>]*popovertarget="([^"]+)"[^>]*>/);
  expect(target).not.toBeNull();
  expect(target![0]).toContain('aria-label="Actions"');
  expect(html).toContain(`id="${target![1]}" popover="auto"`);
  expect(html).not.toContain('autofocus');
});
it('Approve Panel Character is disabled without a background approval or image', () => {
  expect(menu({ backgroundApproved: false })).toMatch(/<button disabled>Approve Panel Character</);
  expect(menu({ image: undefined })).toMatch(/<button disabled>Approve Panel Character</);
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
