import { describe, expect, it } from 'vitest';
import { indentGuides, indentOf } from './guides';

describe('indentOf', () => {
  it('counts leading spaces', () => {
    expect(indentOf('{')).toBe(0);
    expect(indentOf('    "a": 1')).toBe(4);
    expect(indentOf('')).toBe(0);
    expect(indentOf('   ')).toBe(3);
  });

  it('advances a tab to the next tab stop', () => {
    expect(indentOf('\t"a"')).toBe(2);
    expect(indentOf('\t\t"a"')).toBe(4);
    expect(indentOf(' \t"a"')).toBe(2);
  });

  it('ignores whitespace after the text starts', () => {
    expect(indentOf('  "a":   1')).toBe(2);
  });
});

describe('indentGuides', () => {
  const lines = (text: string) => text.split('\n');

  it('gives each line its nesting depth', () => {
    const text = '{\n  "a": {\n    "b": [\n      1\n    ]\n  }\n}';
    expect(indentGuides(lines(text))).toEqual({
      indents: [0, 2, 4, 6, 4, 2, 0],
      depths: [0, 1, 2, 3, 2, 1, 0],
      step: 2,
    });
  });

  it('takes the step from the smallest indentation', () => {
    const { step, depths } = indentGuides(lines('{\n    "a": {\n        "b": 1\n    }\n}'));
    expect(step).toBe(4);
    expect(depths).toEqual([0, 1, 2, 1, 0]);
  });

  it('counts a tab as one level', () => {
    const { step, depths } = indentGuides(lines('{\n\t"a": [\n\t\t1\n\t]\n}'));
    expect(step).toBe(2);
    expect(depths).toEqual([0, 1, 2, 1, 0]);
  });

  it('runs guides through blank lines', () => {
    const { depths } = indentGuides(lines('{\n  "a": [\n\n    1\n  ],\n   \n  "b": 2\n}\n'));
    expect(depths).toEqual([0, 1, 2, 2, 1, 1, 1, 0, 0]);
  });

  it('has no guides for text without indentation', () => {
    expect(indentGuides(lines('{"a":1}'))).toEqual({ indents: [0], depths: [0], step: 2 });
    expect(indentGuides(lines('{\n"a": 1\n}')).depths).toEqual([0, 0, 0]);
  });

  it('never packs guides closer than two columns', () => {
    const { step, depths } = indentGuides(lines('{\n "a": {\n  "b": 1\n }\n}'));
    expect(step).toBe(2);
    expect(depths).toEqual([0, 0, 1, 0, 0]);
  });

  it('works on half-typed text', () => {
    expect(indentGuides(lines('{\n  "a": [\n    1,')).depths).toEqual([0, 1, 2]);
  });
});
