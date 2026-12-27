export interface PanelCharacter {
  character: string;
  /** False for a role without a name, such as an unnamed barista. */
  named?: boolean;
  /** Drawn in an overlay instead of Panel Detail. The character can still speak. */
  overlayOnly?: boolean;
  action: string;
  mood: string;
  dialogue: string;
}

export type BackgroundMode = 'generate' | 'reference';

export interface PanelBackground {
  /** 'reference': crop/resize `reference` deterministically, no AI image generation. Default 'generate'. */
  mode?: BackgroundMode;
  reference?: string;
  description: string;
  /** Background objects meant to be in front of the characters (e.g. "sofa back"); absent/empty = no foreground mask. */
  foreground?: string;
}

/** 'sketch': shapes, sizes, positions and angles only, no fine detail. 'inked': the finished look. */
export type PanelStyle = 'sketch' | 'inked';

export interface BubbleBox { x: number; y: number; width: number; height: number }
export interface BubblePoint { x: number; y: number }

/** A code-drawn speech bubble; all coordinates are in panel pixels. */
export interface Bubble {
  speaker: string;
  box: BubbleBox;
  /** The tail tip. */
  tail: BubblePoint;
  /** Where the speaker's mouth is; the tail is aimed toward it. Optional (older files and unsuggested bubbles lack it). */
  mouth?: BubblePoint;
}

export interface Panel {
  /** Chosen by the user before the first AI image step; asked for when absent. */
  style?: PanelStyle;
  width: number;
  height: number;
  row: number;
  column: number;
  background: PanelBackground;
  characters: PanelCharacter[];
  /** Speech bubbles; absent until speech is first generated. */
  bubbles?: Bubble[];
}

export interface Panels {
  source: string;
  title: string;
  /** Named characters mentioned in the situation who do not appear in the panels. */
  mentioned_characters?: string[];
  /** Comic-wide image generation rules, added to every generation prompt and checked after generation. */
  generation_rules?: string;
  panels: Panel[];
}

export function detailCast(panel: Panel): PanelCharacter[] {
  return panel.characters.filter(c => !c.overlayOnly && c.character.trim());
}

const DEFAULT_PANELS = 4;
const DEFAULT_CHARACTERS = 2;

/** The "sample" panels.json: every field present, no comic content. */
export function panelsTemplate(source: string): Panels {
  const character = (): PanelCharacter => ({ character: '', action: '', mood: '', dialogue: '' });
  const panel = (i: number): Panel => ({
    width: 0,
    height: 0,
    row: Math.floor(i / 2),
    column: i % 2,
    background: { reference: '', description: '' },
    characters: Array.from({ length: DEFAULT_CHARACTERS }, character),
  });
  return { source, title: '', panels: Array.from({ length: DEFAULT_PANELS }, (_, i) => panel(i)) };
}

function lineAndColumn(text: string, position: number): string {
  const before = text.slice(0, position);
  const line = before.split('\n').length;
  const column = position - before.lastIndexOf('\n');
  return `line ${line}, column ${column}`;
}

function syntaxMessage(text: string, e: Error): string {
  const m = /position (\d+)/.exec(e.message);
  const where = m ? ` at ${lineAndColumn(text, Number(m[1]))}` : '';
  return `JSON syntax error${where}: ${e.message}`;
}

const isObject = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);

function checkString(obj: Record<string, unknown>, key: string, path: string, errors: string[], optional = false): void {
  if (obj[key] === undefined && optional) return;
  if (typeof obj[key] !== 'string') errors.push(`${path}.${key} must be a string`);
}

function checkNumber(
  obj: Record<string, unknown>, key: string, path: string, errors: string[],
  max: number | undefined, integer: boolean,
): void {
  const v = obj[key];
  if (typeof v !== 'number' || Number.isNaN(v)) return void errors.push(`${path}.${key} must be a number`);
  if (integer && !Number.isInteger(v)) errors.push(`${path}.${key} must be an integer`);
  if (v < 0 || (max !== undefined && v > max)) {
    errors.push(`${path}.${key} must be between 0 and ${max ?? 'infinity'} (got ${v})`);
  }
}

function validateCharacter(c: unknown, path: string, errors: string[]): void {
  if (!isObject(c)) return void errors.push(`${path} must be an object`);
  for (const key of ['character', 'action', 'mood', 'dialogue']) checkString(c, key, path, errors);
  if (c.named !== undefined && typeof c.named !== 'boolean') errors.push(`${path}.named must be a boolean`);
  if (c.overlayOnly !== undefined && typeof c.overlayOnly !== 'boolean') errors.push(`${path}.overlayOnly must be a boolean`);
}

function checkCoord(obj: Record<string, unknown>, key: string, path: string, errors: string[], positive: boolean): void {
  const v = obj[key];
  if (typeof v !== 'number' || !Number.isFinite(v)) return void errors.push(`${path}.${key} must be a number`);
  if (positive ? v <= 0 : v < 0) errors.push(`${path}.${key} must be ${positive ? 'greater than 0' : 'at least 0'} (got ${v})`);
}

function validateBubble(b: unknown, path: string, errors: string[]): void {
  if (!isObject(b)) return void errors.push(`${path} must be an object`);
  checkString(b, 'speaker', path, errors);
  if (!isObject(b.box)) {
    errors.push(`${path}.box must be an object`);
  } else {
    checkCoord(b.box, 'x', `${path}.box`, errors, false);
    checkCoord(b.box, 'y', `${path}.box`, errors, false);
    checkCoord(b.box, 'width', `${path}.box`, errors, true);
    checkCoord(b.box, 'height', `${path}.box`, errors, true);
  }
  if (!isObject(b.tail)) {
    errors.push(`${path}.tail must be an object`);
  } else {
    checkCoord(b.tail, 'x', `${path}.tail`, errors, false);
    checkCoord(b.tail, 'y', `${path}.tail`, errors, false);
  }
  if (b.mouth !== undefined) {
    if (!isObject(b.mouth)) {
      errors.push(`${path}.mouth must be an object`);
    } else {
      checkCoord(b.mouth, 'x', `${path}.mouth`, errors, false);
      checkCoord(b.mouth, 'y', `${path}.mouth`, errors, false);
    }
  }
}

function validatePanel(p: unknown, path: string, errors: string[]): void {
  if (!isObject(p)) return void errors.push(`${path} must be an object`);
  if (p.style !== undefined && p.style !== 'sketch' && p.style !== 'inked') {
    errors.push(`${path}.style must be "sketch" or "inked"`);
  }
  checkNumber(p, 'width', path, errors, 100, false);
  checkNumber(p, 'height', path, errors, 100, false);
  checkNumber(p, 'row', path, errors, undefined, true);
  checkNumber(p, 'column', path, errors, undefined, true);
  if (!isObject(p.background)) {
    errors.push(`${path}.background must be an object`);
  } else {
    checkString(p.background, 'reference', `${path}.background`, errors, true);
    const mode = p.background.mode;
    if (mode !== undefined && mode !== 'generate' && mode !== 'reference') {
      errors.push(`${path}.background.mode must be "generate" or "reference"`);
    }
    checkString(p.background, 'description', `${path}.background`, errors);
    checkString(p.background, 'foreground', `${path}.background`, errors, true);
  }
  if (!Array.isArray(p.characters)) {
    errors.push(`${path}.characters must be an array`);
  } else {
    p.characters.forEach((c, i) => validateCharacter(c, `${path}.characters[${i}]`, errors));
  }
  if (p.bubbles !== undefined) {
    if (!Array.isArray(p.bubbles)) errors.push(`${path}.bubbles must be an array`);
    else p.bubbles.forEach((b, i) => validateBubble(b, `${path}.bubbles[${i}]`, errors));
  }
}

/** Returns readable error messages; an empty array means the text is a valid panels.json. */
export function validatePanels(text: string): string[] {
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch (e) {
    return [syntaxMessage(text, e as Error)];
  }
  if (!isObject(data)) return ['panels.json must contain a JSON object'];
  const errors: string[] = [];
  checkString(data, 'source', 'panels', errors);
  checkString(data, 'title', 'panels', errors);
  checkString(data, 'generation_rules', 'panels', errors, true);
  if (data.mentioned_characters !== undefined &&
    (!Array.isArray(data.mentioned_characters) || data.mentioned_characters.some(name => typeof name !== 'string'))) {
    errors.push('panels.mentioned_characters must be an array of names');
  }
  if (!Array.isArray(data.panels)) {
    errors.push('panels.panels must be an array');
  } else {
    data.panels.forEach((p, i) => validatePanel(p, `panels.panels[${i}]`, errors));
  }
  return errors;
}

/** Loads and validates panels.json; throws one Error listing every problem. */
export function loadPanels(text: string): Panels {
  const errors = validatePanels(text);
  if (errors.length > 0) throw new Error(`Invalid panels.json:\n- ${errors.join('\n- ')}`);
  return JSON.parse(text) as Panels;
}

const WIDTH_TOLERANCE = 0.5;

/** Layout errors for a syntactically valid Panels: duplicate cells and rows whose widths don't fill 100%. */
export function validateLayout(panels: Panels): string[] {
  const errors: string[] = [];
  const cells = new Map<string, number>();
  const rowWidths = new Map<number, number>();
  panels.panels.forEach((p, i) => {
    const cell = `row ${p.row}, column ${p.column}`;
    const other = cells.get(cell);
    if (other !== undefined) errors.push(`panels.panels[${i}] overlaps panels.panels[${other}] (both at ${cell})`);
    else cells.set(cell, i);
    rowWidths.set(p.row, (rowWidths.get(p.row) ?? 0) + p.width);
  });
  for (const [row, sum] of rowWidths) {
    if (Math.abs(sum - 100) > WIDTH_TOLERANCE) errors.push(`panels in row ${row} have widths summing to ${sum}%, expected 100%`);
  }
  return errors;
}

/** Errors for every background.reference that `exists` rejects. */
export function validateReferences(panels: Panels, exists: (reference: string) => boolean): string[] {
  const errors: string[] = [];
  panels.panels.forEach((p, i) => {
    const ref = p.background.reference?.trim();
    if (ref && !exists(ref)) errors.push(`panels.panels[${i}].background.reference does not exist: ${ref}`);
  });
  return errors;
}
