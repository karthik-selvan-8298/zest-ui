import { describe, expect, it } from 'vitest';
import {
  addFold,
  describeLines,
  foldAll,
  foldTargets,
  fromDisplay,
  removeFolds,
  toDisplay,
  toDisplayOffset,
  toTextOffset,
  type Fold,
} from './folding';

const text = '{\n  "a": [\n    1,\n    2\n  ],\n  "b": {\n    "c": true\n  }\n}';

/** Folds the block opened on the given (zero-based) display line. */
function foldLine(source: string, folds: readonly Fold[], line: number): readonly Fold[] {
  const display = toDisplay(source, folds);
  const target = foldTargets(display.split('\n')).get(line);
  if (!target) throw new Error(`line ${line} is not foldable`);
  return addFold(source, folds, toTextOffset(target[0] + 1, folds), toTextOffset(target[1], folds));
}

describe('foldTargets', () => {
  it('finds each line that opens a block closed on a later line', () => {
    const targets = foldTargets(text.split('\n'));
    expect([...targets.keys()].sort()).toEqual([0, 1, 5]);
    expect(targets.get(1)).toEqual([text.indexOf('['), text.indexOf(']')]);
    expect(targets.get(5)).toEqual([text.indexOf('{', 1), text.indexOf('}')]);
    expect(targets.get(0)).toEqual([0, text.length - 1]);
  });

  it('ignores blocks that open and close on one line', () => {
    expect(foldTargets(['{"a": [1, 2], "b": {}}']).size).toBe(0);
  });

  it('ignores brackets inside strings', () => {
    const lines = ['{', '  "note": "a { b [ c",', '  "x": 1', '}'];
    expect([...foldTargets(lines).keys()]).toEqual([0]);
  });

  it('folds the outermost block when a line opens several', () => {
    const lines = ['[{', '  "a": 1', '}]'];
    expect(foldTargets(lines).get(0)).toEqual([0, lines.join('\n').length - 1]);
  });

  it('copes with text that is not valid JSON', () => {
    expect(foldTargets(['{', '  "a": [', '    1,', ']']).get(1)).toEqual([9, 18]);
    expect(foldTargets(['}', ']', '{']).size).toBe(0);
  });
});

describe('folding a block', () => {
  it('replaces the inside of the block with one placeholder', () => {
    const folds = foldLine(text, [], 1);
    expect(folds).toHaveLength(1);
    const display = toDisplay(text, folds);
    const id = (folds[0] as Fold).id;
    expect(display).toBe(`{\n  "a": [${id}],\n  "b": {\n    "c": true\n  }\n}`);
    expect(text.slice((folds[0] as Fold).start, (folds[0] as Fold).end)).toBe(
      '\n    1,\n    2\n  '
    );
  });

  it('uses a placeholder that does not occur in the text', () => {
    const source = '[\n  "\u2500\u2501\ue000"\n]';
    const folds = foldLine(source, [], 0);
    expect(source).not.toContain((folds[0] as Fold).id);
    expect(fromDisplay(toDisplay(source, folds), source, folds).text).toBe(source);
  });

  it('supports several folds, and absorbs inner folds into an outer one', () => {
    let folds = foldLine(text, [], 1);
    folds = foldLine(text, folds, 2); // "b" is now on display line 2
    expect(folds).toHaveLength(2);
    expect(toDisplay(text, folds).split('\n')).toHaveLength(4);

    folds = foldLine(text, folds, 0);
    expect(folds).toHaveLength(1);
    expect(toDisplay(text, folds)).toBe(`{${(folds[0] as Fold).id}}`);
  });

  it('unfolds by placeholder', () => {
    const folds = foldLine(text, foldLine(text, [], 1), 2);
    const rest = removeFolds(folds, (folds[0] as Fold).id);
    expect(rest).toEqual([folds[1]]);
    expect(removeFolds(folds, folds.map((fold) => fold.id).join(''))).toEqual([]);
  });
});

describe('fromDisplay', () => {
  const folds = foldLine(text, foldLine(text, [], 1), 2);
  const display = toDisplay(text, folds);
  const [first, second] = folds as [Fold, Fold];

  it('round-trips an unedited display text', () => {
    expect(fromDisplay(display, text, folds)).toEqual({ text, folds });
  });

  it('is the identity when nothing is folded', () => {
    expect(fromDisplay('anything', text, [])).toEqual({ text: 'anything', folds: [] });
  });

  it('keeps folds attached while the user types around them', () => {
    const edited = display.replace('"a"', '"renamed"').replace('"b"', '"b2"');
    const result = fromDisplay(edited, text, folds);
    expect(result.text).toBe(text.replace('"a"', '"renamed"').replace('"b"', '"b2"'));
    expect(result.folds.map((fold) => fold.id)).toEqual([first.id, second.id]);
    // The folds moved with the text and still hide the same regions.
    expect(result.text.slice(...range(result.folds[0]))).toBe(text.slice(first.start, first.end));
    expect(result.text.slice(...range(result.folds[1]))).toBe(text.slice(second.start, second.end));
    expect(toDisplay(result.text, result.folds)).toBe(edited);
  });

  it('deletes the hidden region when its placeholder is deleted', () => {
    const result = fromDisplay(display.replace(first.id, ''), text, folds);
    expect(result.text).toBe('{\n  "a": [],\n  "b": {\n    "c": true\n  }\n}');
    expect(result.folds.map((fold) => fold.id)).toEqual([second.id]);
  });

  it('expands a duplicated placeholder the second time', () => {
    const result = fromDisplay(display.replace(first.id, first.id + first.id), text, folds);
    const region = text.slice(first.start, first.end);
    expect(result.text).toContain(`[${region}${region}]`);
    expect(result.folds.filter((fold) => fold.id === first.id)).toHaveLength(1);
  });
});

function range(fold: Fold | undefined): [number, number] {
  if (!fold) throw new Error('missing fold');
  return [fold.start, fold.end];
}

describe('offset mapping', () => {
  const folds = foldLine(text, foldLine(text, [], 1), 2);
  const display = toDisplay(text, folds);
  const [first, second] = folds as [Fold, Fold];

  it('maps text offsets to display offsets', () => {
    expect(toDisplayOffset(0, folds)).toBe(0);
    expect(toDisplayOffset(first.start, folds)).toBe(display.indexOf(first.id));
    // Anywhere inside a fold lands on its placeholder.
    expect(toDisplayOffset(first.start + 3, folds)).toBe(display.indexOf(first.id));
    expect(toDisplayOffset(first.end, folds)).toBe(display.indexOf(first.id) + 1);
    expect(toDisplayOffset(text.indexOf('"b"'), folds)).toBe(display.indexOf('"b"'));
    expect(toDisplayOffset(second.start + 1, folds)).toBe(display.indexOf(second.id));
    expect(toDisplayOffset(text.length, folds)).toBe(display.length);
  });

  it('maps display offsets back to text offsets', () => {
    expect(toTextOffset(0, folds)).toBe(0);
    expect(toTextOffset(display.indexOf(first.id), folds)).toBe(first.start);
    expect(toTextOffset(display.indexOf(first.id) + 1, folds)).toBe(first.end);
    expect(toTextOffset(display.indexOf('"b"'), folds)).toBe(text.indexOf('"b"'));
    expect(toTextOffset(display.length, folds)).toBe(text.length);
  });

  it('round-trips every offset outside a fold', () => {
    for (let offset = 0; offset <= text.length; offset++) {
      const inside = folds.some((fold) => offset > fold.start && offset < fold.end);
      if (!inside) expect(toTextOffset(toDisplayOffset(offset, folds), folds)).toBe(offset);
    }
  });

  it('is the identity when nothing is folded', () => {
    expect(toDisplayOffset(7, [])).toBe(7);
    expect(toTextOffset(7, [])).toBe(7);
  });
});

describe('describeLines', () => {
  it('numbers lines 1..n when nothing is folded', () => {
    expect(describeLines(text.split('\n'), text, [])).toEqual({
      numbers: [1, 2, 3, 4, 5, 6, 7, 8, 9],
      folded: new Set(),
    });
  });

  it('skips the line numbers hidden inside folds', () => {
    const folds = foldLine(text, foldLine(text, [], 1), 2);
    const lines = toDisplay(text, folds).split('\n');
    expect(describeLines(lines, text, folds)).toEqual({
      numbers: [1, 2, 6, 9],
      folded: new Set([1, 2]),
    });
  });
});

describe('foldAll', () => {
  const outline = (source: string) =>
    toDisplay(source, foldAll(source)).replace(/[\u2500-\u257f\ue000-\ue0ff]/g, '⋯');

  it('folds every block inside the root, leaving an outline', () => {
    const source =
      '{\n  "id": 7,\n  "tags": [\n    "a"\n  ],\n  "meta": {\n    "deep": {\n      "x": 1\n    }\n  }\n}';
    expect(outline(source)).toBe('{\n  "id": 7,\n  "tags": [⋯],\n  "meta": {⋯}\n}');
  });

  it('folds each item of a top-level list', () => {
    expect(outline('[\n  {\n    "a": 1\n  },\n  {\n    "b": 2\n  }\n]')).toBe(
      '[\n  {⋯},\n  {⋯}\n]'
    );
  });

  it('folds the root when nothing inside it spans several lines', () => {
    expect(outline('{\n  "ok": true,\n  "tags": ["a", "b"]\n}')).toBe('{⋯}');
  });

  it('returns no folds for text without a multi-line block', () => {
    expect(foldAll('{"ok":true}')).toEqual([]);
    expect(foldAll('')).toEqual([]);
  });

  it('ignores brackets inside strings and tolerates text that is not JSON', () => {
    expect(outline('{\n  "a": "}{",\n  "b": [\n    {{x}}\n  ]\n}')).toBe(
      '{\n  "a": "}{",\n  "b": [⋯]\n}'
    );
  });

  it('returns sorted folds that round-trip to the same text', () => {
    const source = '{\n  "a": {\n    "x": 1\n  },\n  "b": [\n    2\n  ]\n}';
    const folds = foldAll(source);
    expect(folds.map((fold) => fold.start)).toEqual([...folds.map((fold) => fold.start)].sort());
    expect(new Set(folds.map((fold) => fold.id)).size).toBe(folds.length);
    expect(fromDisplay(toDisplay(source, folds), source, folds).text).toBe(source);
  });

  it('never uses a placeholder character the text already contains', () => {
    const source = '{\n  "box": "\u2500\u2501",\n  "a": [\n    1\n  ]\n}';
    const [fold] = foldAll(source);
    expect(fold && source.includes(fold.id)).toBe(false);
  });

  it('stops at the placeholder limit and leaves later blocks open', () => {
    const items = Array.from({ length: 500 }, () => '  {\n    "a": 1\n  }').join(',\n');
    const folds = foldAll(`[\n${items}\n]`);
    expect(folds.length).toBeGreaterThan(300);
    expect(folds.length).toBeLessThan(500);
  });
});
