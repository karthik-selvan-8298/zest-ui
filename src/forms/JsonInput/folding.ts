/**
 * Folding for `JsonInput`.
 *
 * A `<textarea>` shows all of its text, so a folded block cannot simply be
 * hidden. Instead the textarea is given a *display* text in which each folded
 * region is replaced by one placeholder character; the real text (what the
 * component reports and validates) keeps the region. These functions convert
 * between the two and keep folds attached to their placeholders while the
 * user edits around them.
 *
 * Offsets named "text" index the real text; "display" offsets index what the
 * textarea holds.
 */
import { tokenizeJsonLine } from './json';

/** A hidden region `text.slice(start, end)`, shown as the single character `id`. */
export interface Fold {
  /** The placeholder character standing in for the region. Unique per fold. */
  id: string;
  /** Text offset just after the opening bracket. */
  start: number;
  /** Text offset of the matching closing bracket. */
  end: number;
}

/**
 * Characters used as placeholders. Box-drawing characters come first: common
 * monospace fonts draw them exactly one cell wide, so the caret after a fold
 * stays aligned. A placeholder is only ever a character that does not occur
 * in the text, so real content is never mistaken for a fold.
 */
const ID_RANGES: ReadonlyArray<readonly [number, number]> = [
  [0x2500, 0x257f],
  [0xe000, 0xe0ff],
];

function pickId(text: string, folds: readonly Fold[]): string | null {
  for (const [first, last] of ID_RANGES) {
    for (let code = first; code <= last; code++) {
      const id = String.fromCharCode(code);
      if (!text.includes(id) && !folds.some((fold) => fold.id === id)) return id;
    }
  }
  return null;
}

/** The text the textarea shows: each fold replaced by its placeholder. Folds must be sorted. */
export function toDisplay(text: string, folds: readonly Fold[]): string {
  if (folds.length === 0) return text;
  let out = '';
  let position = 0;
  for (const fold of folds) {
    out += text.slice(position, fold.start) + fold.id;
    position = fold.end;
  }
  return out + text.slice(position);
}

/**
 * Recovers the real text and the surviving folds after the user edited the
 * display text. A placeholder that is gone took its hidden region with it
 * (like deleting a folded block in a code editor); one that appears twice
 * (e.g. dragged as a copy) stays a fold once and is expanded the second time.
 */
export function fromDisplay(
  display: string,
  text: string,
  folds: readonly Fold[]
): { text: string; folds: Fold[] } {
  if (folds.length === 0) return { text: display, folds: [] };
  const hidden = new Map(folds.map((fold) => [fold.id, text.slice(fold.start, fold.end)]));
  const seen = new Set<string>();
  const next: Fold[] = [];
  let out = '';
  let copied = 0;
  for (let i = 0; i < display.length; i++) {
    const region = hidden.get(display[i] as string);
    if (region === undefined) continue;
    out += display.slice(copied, i);
    copied = i + 1;
    const id = display[i] as string;
    if (!seen.has(id)) {
      seen.add(id);
      next.push({ id, start: out.length, end: out.length + region.length });
    }
    out += region;
  }
  return { text: out + display.slice(copied), folds: next };
}

/** Text offset → display offset. An offset inside a fold maps to its placeholder. */
export function toDisplayOffset(offset: number, folds: readonly Fold[]): number {
  let shift = 0;
  for (const fold of folds) {
    if (offset <= fold.start) break;
    if (offset < fold.end) return fold.start - shift;
    shift += fold.end - fold.start - 1;
  }
  return offset - shift;
}

/** Display offset → text offset. Just after a placeholder maps to just after its region. */
export function toTextOffset(offset: number, folds: readonly Fold[]): number {
  let shift = 0;
  for (const fold of folds) {
    // Display position of this fold's placeholder.
    if (offset <= fold.start - shift) break;
    shift += fold.end - fold.start - 1;
  }
  return offset + shift;
}

/**
 * Folds `text.slice(start, end)`. Folds already inside that region are
 * absorbed. Returns the same array when nothing can be folded.
 */
export function addFold(
  text: string,
  folds: readonly Fold[],
  start: number,
  end: number
): readonly Fold[] {
  if (end <= start) return folds;
  const kept = folds.filter((fold) => fold.end <= start || fold.start >= end);
  const id = pickId(text, kept);
  if (id === null) return folds;
  return [...kept, { id, start, end }].sort((a, b) => a.start - b.start);
}

/** Unfolds every fold whose placeholder is one of the characters in `ids`. */
export function removeFolds(folds: readonly Fold[], ids: string): readonly Fold[] {
  return folds.filter((fold) => !ids.includes(fold.id));
}

/**
 * For each display line that opens a block closed on a later line: the
 * display offsets of that opening bracket and of its closing bracket. When a
 * line opens several such blocks, the outermost wins. Brackets are matched
 * on tokens, so ones inside strings are ignored, and the text does not have
 * to be valid JSON.
 */
export function foldTargets(lines: readonly string[]): Map<number, readonly [number, number]> {
  const targets = new Map<number, readonly [number, number]>();
  const open: Array<{ offset: number; line: number }> = [];
  let offset = 0;
  lines.forEach((line, index) => {
    for (const token of tokenizeJsonLine(line)) {
      if (token.kind === 'punctuation') {
        if (token.text === '{' || token.text === '[') open.push({ offset, line: index });
        else if (token.text === '}' || token.text === ']') {
          const opener = open.pop();
          // Inner blocks close first, so an outer block on the same line
          // overwrites them here.
          if (opener && opener.line < index) targets.set(opener.line, [opener.offset, offset]);
        }
      }
      offset += token.text.length;
    }
    offset += 1; // the line break
  });
  return targets;
}

/**
 * The real line number of every display line (they skip the lines hidden in
 * folds), and which display lines contain a fold.
 */
export function describeLines(
  lines: readonly string[],
  text: string,
  folds: readonly Fold[]
): { numbers: number[]; folded: Set<number> } {
  const numbers: number[] = [];
  const folded = new Set<number>();
  if (folds.length === 0) {
    for (let i = 0; i < lines.length; i++) numbers.push(i + 1);
    return { numbers, folded };
  }
  const hiddenBreaks = new Map(
    folds.map((fold) => [fold.id, text.slice(fold.start, fold.end).split('\n').length - 1])
  );
  let number = 1;
  lines.forEach((line, index) => {
    numbers.push(number);
    number += 1;
    for (const char of line) {
      const breaks = hiddenBreaks.get(char);
      if (breaks === undefined) continue;
      folded.add(index);
      number += breaks;
    }
  });
  return { numbers, folded };
}

/**
 * The folds for "Collapse all". The root block stays open and each block
 * directly inside it is folded, which leaves an outline of the document:
 * `{ "data": {⋯}, "tags": [⋯] }`. A document with no block inside its root
 * has the root itself folded. Only blocks that span several lines count.
 *
 * Placeholders are limited, so in a very long list the blocks past the limit
 * stay open.
 */
export function foldAll(text: string): readonly Fold[] {
  const blocks: Array<{ start: number; end: number; depth: number }> = [];
  const open: Array<{ offset: number; line: number }> = [];
  let offset = 0;
  text.split('\n').forEach((line, index) => {
    for (const token of tokenizeJsonLine(line)) {
      if (token.kind === 'punctuation') {
        if (token.text === '{' || token.text === '[') open.push({ offset, line: index });
        else if (token.text === '}' || token.text === ']') {
          const opener = open.pop();
          if (opener && opener.line < index) {
            blocks.push({ start: opener.offset + 1, end: offset, depth: open.length });
          }
        }
      }
      offset += token.text.length;
    }
    offset += 1; // the line break
  });

  const depth = blocks.some((block) => block.depth === 1) ? 1 : 0;
  // One pass over the text finds the placeholder characters it already uses;
  // asking `pickId` per block would rescan the text for every fold.
  const taken = new Set<number>();
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i);
    if (ID_RANGES.some(([first, last]) => code >= first && code <= last)) taken.add(code);
  }
  const free: string[] = [];
  for (const [first, last] of ID_RANGES) {
    for (let code = first; code <= last; code++) {
      if (!taken.has(code)) free.push(String.fromCharCode(code));
    }
  }

  const folds: Fold[] = [];
  for (const block of blocks) {
    if (block.depth !== depth) continue;
    const id = free[folds.length];
    if (id === undefined) break;
    folds.push({ id, start: block.start, end: block.end });
  }
  // Blocks are recorded as they close; siblings close in the order they open.
  return folds.sort((a, b) => a.start - b.start);
}
