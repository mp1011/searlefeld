import { expect, it } from 'vitest';
import { characterMainView, characterSlug } from '../editor/characterMain';

const state = (over: Partial<Parameters<typeof characterMainView>[0]> = {}) => ({
  base: '/comics/000_test', token: '<input type="hidden" name="panel" value="1">', hiddenStage: '<input type="hidden" name="stage" value="5">', panel: 1,
  characters: [{ character: 'Ailan' }, { character: 'Bea Smith' }], backgroundApproved: true, approved: false, ...over,
});

it('with an image: one img, an Edit link per character, Accept and Approve', () => {
  const v = characterMainView(state({ image: '/assets/x.png' }));
  expect(v.art.match(/<img/g)).toHaveLength(1);
  expect(v.controls).toContain('>Edit Ailan<');
  expect(v.controls).toContain('>Edit Bea Smith<');
  expect(v.controls).toContain('character=bea-smith');
  expect(v.controls).toContain('action="/comics/000_test/character-panel-image-accept"');
  expect(v.controls).toContain('Accept Character Image');
  expect(v.controls).toMatch(/<button>Approve Panel Character/);
});

it('without an image: no img and Approve disabled', () => {
  const v = characterMainView(state());
  expect(v.art).not.toContain('<img');
  expect(v.controls).toMatch(/<button disabled>Approve Panel Character/);
});

it('Approve is disabled until the background is approved', () => {
  expect(characterMainView(state({ image: '/x.png', backgroundApproved: false })).controls).toMatch(/<button disabled>Approve Panel Character/);
});

it('slugs names', () => { expect(characterSlug(' Bea  Smith!')).toBe('bea-smith'); });

