import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import opentype from 'opentype.js';
import sharp from 'sharp';
import type { Bubble, Panel } from '../panels';

export type Font = opentype.Font;
export interface Size { width: number; height: number }

const FONT_FILE = join(dirname(fileURLToPath(import.meta.url)), '..', 'fonts', 'comic-neue-latin-700-normal.woff');
let cachedFont: Font | undefined;

/** The bundled Comic Neue Bold (OFL), so rendering never depends on installed fonts. */
export function loadFont(): Font {
  if (!cachedFont) {
    const b = readFileSync(FONT_FILE);
    cachedFont = opentype.parse(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer);
  }
  return cachedFont;
}

const LINE_HEIGHT = 1.2;
const STROKE = 3;

/** Font size, padding and tail length scale with the panel so bubbles look alike at any resolution. */
export function metrics(size: Size): { fontSize: number; pad: number; tailLength: number } {
  const fontSize = Math.max(10, Math.round(size.height * 0.05));
  return { fontSize, pad: Math.max(3, Math.round(fontSize * 0.3)), tailLength: Math.round(size.height * 0.08) };
}

/** Smallest box a bubble may be resized to, so it can't collapse. */
export function minBoxSize(size: Size): Size {
  const { fontSize, pad } = metrics(size);
  return { width: Math.ceil(fontSize * 4 + 2 * pad), height: Math.ceil(fontSize * LINE_HEIGHT + 2 * pad) };
}

export function textWidth(font: Font, text: string, fontSize: number): number {
  return font.getAdvanceWidth(text, fontSize);
}

/**
 * Greedy word wrap. Words are split on single spaces, so `lines.join(' ')` is exactly the input
 * (a word wider than the box is broken across lines at character boundaries).
 */
export function wrapText(font: Font, text: string, fontSize: number, maxWidth: number): string[] {
  return wrapLines(text, maxWidth, (line) => textWidth(font, line, fontSize)).map((line) => line.text);
}

function wrapLines(text: string, maxWidth: number, measure: (line: string, start: number) => number) {
  const lines: { text: string; start: number }[] = [];
  let offset = 0;
  for (const paragraph of text.split('\n')) {
    let line: string | null = null;
    let start = offset;
    for (const word of paragraph.split(' ')) {
      if (line !== null && measure(line + ' ' + word, start) <= maxWidth) {
        line += ' ' + word;
      } else {
        if (line !== null) lines.push({ text: line, start });
        line = '';
        start = offset;
        let characterOffset = offset;
        for (const ch of word) {
          if (line !== '' && measure(line + ch, start) > maxWidth) {
            lines.push({ text: line, start });
            start = characterOffset;
            line = '';
          }
          line += ch;
          characterOffset += ch.length;
        }
      }
      offset += word.length + 1;
    }
    lines.push({ text: line ?? '', start });
  }
  return lines;
}

const TRAILOFF_END_SCALE = 0.1;

function bubbleTextLayout(font: Font, dialogue: string) {
  let trailStart = dialogue.length;
  const text = dialogue.replace(/(?<!\S)\$TRAILOFF(?: |(?=\s|$))/g, (_marker, offset: number) => {
    trailStart = Math.min(trailStart, offset);
    return '';
  });
  const tail = Array.from(text.slice(trailStart));
  const count = tail.filter((character) => /\S/.test(character)).length;
  const scales = new Map<number, number>();
  let offset = trailStart;
  let printed = 0;
  for (const character of tail) {
    if (/\S/.test(character)) printed++;
    const progress = printed / Math.max(1, count);
    scales.set(offset, 1 - progress + progress * TRAILOFF_END_SCALE);
    offset += character.length;
  }
  function runs(line: string, start: number, fontSize: number) {
    const plain = line.slice(0, Math.max(0, trailStart - start));
    const result = plain ? [{ text: plain, fontSize }] : [];
    let position = start + plain.length;
    for (const character of line.slice(plain.length)) {
      result.push({ text: character, fontSize: fontSize * scales.get(position)! });
      position += character.length;
    }
    return result;
  }

  return (fontSize: number, maxWidth: number) => {
    const measure = (line: string, start: number) => runs(line, start, fontSize)
      .reduce((width, run) => width + textWidth(font, run.text, run.fontSize), 0);
    const lines = wrapLines(text, maxWidth, measure).map((line) => {
      const lineRuns = runs(line.text, line.start, fontSize);
      const largestFont = lineRuns.length
        ? Math.max(...lineRuns.map((run) => run.fontSize))
        : fontSize * (scales.get(line.start) ?? 1);
      return {
        width: measure(line.text, line.start),
        height: largestFont * LINE_HEIGHT,
        runs: lineRuns,
        hasTrailoff: line.start + line.text.length > trailStart,
      };
    });
    return { lines, height: lines.reduce((height, line) => height + line.height, 0) };
  };
}

/** A character's dialogue as separate speech bubbles: blank lines are separators. */
export function splitDialogue(dialogue: string): string[] {
  return dialogue.trim().split(/\n\s*\n/).map((t) => t.trim()).filter(Boolean);
}

/** Speech bubbles to draw (one per dialogue segment), in panel order. */
export function speakers(panel: Panel): { speaker: string; text: string; index: number }[] {
  return panel.characters.flatMap((c, index) => {
    const speaker = c.character.trim();
    return speaker ? splitDialogue(c.dialogue).map((text) => ({ speaker, text, index })) : [];
  });
}

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

/** Default bubbles: stacked down from the top in reading order, tails pointing down toward each speaker's side. */
export function defaultBubbles(panel: Panel, size: Size, font: Font): Bubble[] {
  const { fontSize, pad, tailLength } = metrics(size);
  const margin = Math.round(fontSize * 0.8); // distance from the panel edge, separate from the text padding
  const count = Math.max(1, panel.characters.length);
  let y = margin;
  return speakers(panel).map(({ speaker, text, index }) => {
    const layout = bubbleTextLayout(font, text)(fontSize, Math.max(fontSize, size.width * 0.6 - 2 * pad));
    const { lines } = layout;
    const width = Math.min(size.width - 2 * margin, Math.ceil(Math.max(...lines.map((line) => line.width))) + 2 * pad);
    const height = Math.ceil(layout.height) + 2 * pad;
    const cx = (size.width * (index + 0.5)) / count;
    const x = Math.round(clamp(cx - width / 2, margin, size.width - margin - width));
    const bubble: Bubble = {
      speaker,
      box: { x, y, width, height },
      tail: { x: Math.round(cx), y: Math.min(size.height - 1, y + height + tailLength) },
    };
    y += height + tailLength + margin / 2;
    return bubble;
  });
}

/**
 * Brings saved bubbles in line with the panel's current dialogue. Bubbles are matched to lines by speaker name
 * and order of appearance among that speaker's lines. A matched bubble keeps its box and tail (the font
 * shrinks to fit, see fitFontSize), only clamped into the panel; new speakers get the default placement; bubbles with
 * no line are dropped. The result is in dialogue order.
 */
export function reconcileBubbles(panel: Panel, size: Size, font: Font): Bubble[] {
  const pool = new Map<string, Bubble[]>();
  for (const b of panel.bubbles ?? []) pool.set(b.speaker, [...(pool.get(b.speaker) ?? []), b]);
  const defaults = defaultBubbles(panel, size, font);
  return speakers(panel).map(({ speaker }, i) => {
    const kept = pool.get(speaker)?.shift();
    if (!kept) return defaults[i];
    const box = { ...kept.box };
    box.width = Math.min(box.width, size.width);
    box.height = Math.min(box.height, size.height);
    box.x = clamp(box.x, 0, size.width - box.width);
    box.y = clamp(box.y, 0, size.height - box.height);
    const same = box.x === kept.box.x && box.y === kept.box.y && box.width === kept.box.width && box.height === kept.box.height;
    return same ? kept : { speaker, box, tail: kept.tail, ...(kept.mouth ? { mouth: kept.mouth } : {}) };
  });
}

/** The text each bubble shows: the nth bubble of a speaker shows that speaker's nth dialogue segment. */
export function bubbleTexts(panel: Panel, bubbles: Bubble[]): string[] {
  const segments = new Map<string, string[]>();
  for (const { speaker, text } of speakers(panel)) segments.set(speaker, [...(segments.get(speaker) ?? []), text]);
  const seen = new Map<string, number>();
  return bubbles.map((b) => {
    const n = seen.get(b.speaker) ?? 0;
    seen.set(b.speaker, n + 1);
    return segments.get(b.speaker)?.[n] ?? '';
  });
}

const MIN_FONT = 6;
const MAX_FONT_SCALE = 2.5;

/** Largest font size (up to MAX_FONT_SCALE times the default) at which the wrapped text fits the box; never below a small floor. */
export function fitFontSize(font: Font, text: string, box: Size, size: Size): number {
  return fitBubbleFontSize(bubbleTextLayout(font, text), box, size);
}

function fitBubbleFontSize(layout: ReturnType<typeof bubbleTextLayout>, box: Size, size: Size): number {
  const { fontSize, pad } = metrics(size);
  const fits = (fs: number) => {
    const { lines, height } = layout(fs, Math.max(1, box.width - 2 * pad));
    return height + 2 * pad <= box.height
      && lines.every((line) => line.width <= box.width - 2 * pad);
  };
  let fs = Math.max(fontSize, Math.floor(fontSize * MAX_FONT_SCALE));
  while (fs > MIN_FONT && !fits(fs)) fs--;
  return fs;
}

const f = (n: number) => String(Math.abs(n) < 0.005 ? 0 : Math.round(n * 100) / 100);

type Edge = 'top' | 'bottom' | 'left' | 'right';

/** The box edge nearest a tip outside the box (the axis it is furthest beyond wins). */
function nearestEdge(box: Bubble['box'], tip: Bubble['tail']): Edge {
  const { x, y, width, height } = box;
  const dx = Math.max(x - tip.x, tip.x - (x + width), 0);
  const dy = Math.max(y - tip.y, tip.y - (y + height), 0);
  if (dx > dy) return tip.x < x ? 'left' : 'right';
  return tip.y < y ? 'top' : 'bottom';
}

/**
 * A tip inside the bubble body is pushed out through the nearest edge to just outside it, and every tip is
 * kept within the panel. The saved tip and the drawn tail both go through this, so preview and save agree.
 */
export function clampTail(box: Bubble['box'], tip: Bubble['tail'], size: Size): Bubble['tail'] {
  const { x, y, width, height } = box;
  const gap = Math.max(2, Math.round(metrics(size).tailLength / 2));
  let tx = clamp(Math.round(tip.x), 0, size.width - 1);
  let ty = clamp(Math.round(tip.y), 0, size.height - 1);
  if (tx > x && tx < x + width && ty > y && ty < y + height) {
    const out = [
      { d: tx - x, set: () => { tx = x - gap; } },
      { d: x + width - tx, set: () => { tx = x + width + gap; } },
      { d: ty - y, set: () => { ty = y - gap; } },
      { d: y + height - ty, set: () => { ty = y + height + gap; } },
    ].sort((a, b) => a.d - b.d);
    const fits = (o: { set: () => void }) => { const sx = tx, sy = ty; o.set(); const ok = tx >= 0 && tx < size.width && ty >= 0 && ty < size.height; if (!ok) { tx = sx; ty = sy; } return ok; };
    out.some(fits);
    tx = clamp(tx, 0, size.width - 1); ty = clamp(ty, 0, size.height - 1);
  }
  return { x: tx, y: ty };
}

/** The box edge a point attaches to: the nearest outside edge, or the closest edge when the point is inside the body. */
function attachEdge(box: Bubble['box'], p: Bubble['tail']): Edge {
  const { x, y, width, height } = box;
  if (p.x >= x && p.x <= x + width && p.y >= y && p.y <= y + height) { // inside or exactly on the boundary (a snapped tail point)
    const d: [number, Edge][] = [[p.x - x, 'left'], [x + width - p.x, 'right'], [p.y - y, 'top'], [y + height - p.y, 'bottom']];
    return d.sort((m, n) => m[0] - n[0])[0][1];
  }
  return nearestEdge(box, p);
}

/** Where a tail with a mouth starts: the dot moved onto the nearest edge of the box (the point the tail is attached at). */
export function snapToEdge(box: Bubble['box'], p: Bubble['tail']): Bubble['tail'] {
  const { x, y, width, height } = box;
  const edge = attachEdge(box, p);
  if (edge === 'top' || edge === 'bottom') return { x: Math.round(clamp(p.x, x, x + width)), y: edge === 'top' ? y : y + height };
  return { x: edge === 'left' ? x : x + width, y: Math.round(clamp(p.y, y, y + height)) };
}

/**
 * The tail triangle. Without a mouth, `tail` is the tip and the base sits on the nearest edge. With a mouth,
 * `tail` only says where the tail starts (the point on the nearest edge) and the mouth says where it points:
 * the tip is a tail length from the base toward the mouth, or just short of a nearer mouth. The base is computed, never stored.
 */
export function tailPoints(b: Bubble, radius: number, half: number, size: Size): [number, number][] {
  const { x, y, width, height } = b.box;
  const inset = radius + half;
  const along = (v: number, lo: number, len: number) => (len >= 2 * inset ? clamp(v, lo + inset, lo + len - inset) : lo + len / 2);
  if (!b.mouth) {
    const { x: tx, y: ty } = clampTail(b.box, b.tail, size);
    const edge = nearestEdge(b.box, { x: tx, y: ty });
    if (edge === 'top' || edge === 'bottom') {
      const c = along(tx, x, width), ey = edge === 'top' ? y + 1 : y + height - 1;
      return [[c - half, ey], [c + half, ey], [tx, ty]];
    }
    const c = along(ty, y, height), ex = edge === 'left' ? x + 1 : x + width - 1;
    return [[ex, c - half], [ex, c + half], [tx, ty]];
  }
  const edge = attachEdge(b.box, b.tail);
  const vertical = edge === 'top' || edge === 'bottom';
  const c = vertical ? along(b.tail.x, x, width) : along(b.tail.y, y, height);
  const base: [number, number] = vertical ? [c, edge === 'top' ? y + 1 : y + height - 1] : [edge === 'left' ? x + 1 : x + width - 1, c];
  const { tailLength } = metrics(size);
  const gap = Math.max(2, Math.round(tailLength / 2));
  const out: [number, number] = edge === 'top' ? [0, -1] : edge === 'bottom' ? [0, 1] : edge === 'left' ? [-1, 0] : [1, 0];
  const dx = b.mouth.x - base[0], dy = b.mouth.y - base[1], d = Math.hypot(dx, dy);
  const len = Math.min(Math.max(d - gap, gap), tailLength);
  const [ux, uy] = d === 0 ? out : [dx / d, dy / d];
  const tip: [number, number] = [clamp(base[0] + ux * len, 0, size.width - 1), clamp(base[1] + uy * len, 0, size.height - 1)];
  return vertical ? [[c - half, base[1]], [c + half, base[1]], tip] : [[base[0], c - half], [base[0], c + half], tip];
}

function tailPolygon(b: Bubble, radius: number, half: number, size: Size): string {
  return tailPoints(b, radius, half, size).map(([px, py]) => `${f(px)},${f(py)}`).join(' ');
}

/** SVG path data with plain decimals (toPathData can emit exponent notation, which the rasteriser rejects). */
function pathData(path: opentype.Path): string {
  return path.commands.map((c) => {
    switch (c.type) {
      case 'M': case 'L': return `${c.type}${f(c.x)} ${f(c.y)}`;
      case 'Q': return `Q${f(c.x1)} ${f(c.y1)} ${f(c.x)} ${f(c.y)}`;
      case 'C': return `C${f(c.x1)} ${f(c.y1)} ${f(c.x2)} ${f(c.y2)} ${f(c.x)} ${f(c.y)}`;
      default: return 'Z';
    }
  }).join('');
}

/** Pure drawing: bubbles plus their text (outlined paths) in, SVG string out. */
export function buildBubblesSvg(bubbles: { bubble: Bubble; text: string }[], size: Size, font: Font): string {
  const { fontSize: baseFont, pad } = metrics(size);
  const radius = Math.round(baseFont * 0.7); // small enough that the tight text padding clears the rounded corners
  const half = Math.round(baseFont * 0.7);
  const shapes = bubbles.map(({ bubble, text }) => {
    const { x, y, width, height } = bubble.box;
    const rect = (attrs: string) => `<rect x="${f(x)}" y="${f(y)}" width="${f(width)}" height="${f(height)}" rx="${radius}" ry="${radius}" ${attrs}/>`;
    const tail = tailPolygon(bubble, radius, half, size);
    const layout = bubbleTextLayout(font, text);
    const fontSize = fitBubbleFontSize(layout, bubble.box, size);
    const { lines, height: blockHeight } = layout(fontSize, Math.max(1, width - 2 * pad));
    let lineTop = y + (height - blockHeight) / 2;
    const paths = lines.map((line) => {
      let lx = x + (line.hasTrailoff ? pad : (width - line.width) / 2);
      const baseline = lineTop + line.height * 0.75;
      lineTop += line.height;
      return line.runs.map((run) => {
        const path = pathData(font.getPath(run.text, lx, baseline, run.fontSize));
        lx += textWidth(font, run.text, run.fontSize);
        return path;
      }).join(' ');
    }).join(' ');
    // Outline both shapes, then fill both without a stroke so the seam where the tail joins the body disappears.
    return [
      rect(`fill="#fff" stroke="#000" stroke-width="${STROKE}" stroke-linejoin="round"`),
      `<polygon points="${tail}" fill="#fff" stroke="#000" stroke-width="${STROKE}" stroke-linejoin="round"/>`,
      rect('fill="#fff"'),
      `<polygon points="${tail}" fill="#fff"/>`,
      `<path d="${paths}" fill="#000"/>`,
    ].join('');
  });
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${size.width}" height="${size.height}" viewBox="0 0 ${size.width} ${size.height}">${shapes.join('')}</svg>`;
}

/** Transparent PNG layer of the panel's bubbles, `size` pixels. */
export async function renderBubblesLayer(panel: Panel, bubbles: Bubble[], size: Size): Promise<Buffer> {
  const font = loadFont();
  const texts = bubbleTexts(panel, bubbles);
  const svg = buildBubblesSvg(bubbles.map((bubble, i) => ({ bubble, text: texts[i] })), size, font);
  return sharp(Buffer.from(svg)).ensureAlpha().png().toBuffer();
}
