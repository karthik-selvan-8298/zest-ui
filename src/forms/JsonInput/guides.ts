/**
 * Indentation of the lines shown in `JsonInput`: where each line's text
 * starts (for the fold arrow that sits in its indentation) and how many
 * indent guides to draw beside it.
 *
 * Everything is read from leading whitespace, not from parsing, so it works
 * while the JSON is half-typed or invalid.
 */

/** Columns a tab advances to; matches `tab-size` in JsonInput.css. */
const TAB_SIZE = 2;

/** Guides closer together than this would be a solid block. */
const MIN_STEP = 2;

/** The column at which a line's text starts. */
export function indentOf(line: string): number {
  let column = 0;
  for (let i = 0; i < line.length; i++) {
    const char = line[i];
    if (char === ' ') column += 1;
    else if (char === '\t') column += TAB_SIZE - (column % TAB_SIZE);
    else break;
  }
  return column;
}

export interface IndentGuides {
  /** Per line: the column at which its text starts. */
  indents: number[];
  /** Per line: its nesting depth, which is the number of guides beside it. */
  depths: number[];
  /** Columns per indent level, taken from the text's smallest indentation. */
  step: number;
}

/**
 * A blank line takes the depth of the next line with text (or the previous
 * one at the end), so guides run through it unbroken.
 */
export function indentGuides(lines: readonly string[]): IndentGuides {
  const indents = lines.map(indentOf);
  const blank = lines.map((line) => line.trim() === '');

  let smallest = Infinity;
  indents.forEach((indent, index) => {
    if (!blank[index] && indent > 0 && indent < smallest) smallest = indent;
  });
  const step = Number.isFinite(smallest) ? Math.max(MIN_STEP, smallest) : MIN_STEP;

  const depths: number[] = new Array<number>(lines.length).fill(0);
  let below = -1; // depth of the nearest line with text below, once known
  for (let index = lines.length - 1; index >= 0; index--) {
    if (blank[index]) {
      depths[index] = below; // -1 while still unknown; filled in below
    } else {
      below = Math.floor((indents[index] ?? 0) / step);
      depths[index] = below;
    }
  }
  // Blank lines at the very end have no text below: use the text above.
  let above = 0;
  for (let index = 0; index < depths.length; index++) {
    if (depths[index] === -1) depths[index] = above;
    else if (!blank[index]) above = depths[index] ?? 0;
  }
  return { indents, depths, step };
}
