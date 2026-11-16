import { expect, it } from 'vitest';
import { REGION_MATH, REGION_SCRIPT } from '../editor/regionView';

const math = new Function(`${REGION_MATH}; return { insideBox, moveBox };`)() as {
  insideBox: (p: { x: number; y: number }, b: Box) => boolean;
  moveBox: (b: Box, dx: number, dy: number, bounds: { width: number; height: number }) => Box;
};
interface Box { x: number; y: number; width: number; height: number }
const bounds = { width: 1000, height: 500 };
const box = { x: 100, y: 50, width: 200, height: 100 };

it('moves the box by the drag delta without resizing it', () => {
  expect(math.moveBox(box, 30, 20, bounds)).toEqual({ x: 130, y: 70, width: 200, height: 100 });
});

it('clamps the box inside the image on every side', () => {
  expect(math.moveBox(box, -500, -500, bounds)).toEqual({ x: 0, y: 0, width: 200, height: 100 });
  expect(math.moveBox(box, 5000, 5000, bounds)).toEqual({ x: 800, y: 400, width: 200, height: 100 });
});

it('detects points inside the box and ignores empty boxes', () => {
  expect(math.insideBox({ x: 150, y: 80 }, box)).toBe(true);
  expect(math.insideBox({ x: 99, y: 80 }, box)).toBe(false);
  expect(math.insideBox({ x: 150, y: 80 }, { x: 0, y: 0, width: 0, height: 0 })).toBe(false);
});

it('the browser script wires the move into pointer handling', () => {
  expect(REGION_SCRIPT).toContain('moveBox(');
  expect(REGION_SCRIPT).toContain('insideBox(');
});
