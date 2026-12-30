import { describe, expect, it } from 'vitest';
import { formatJson, minifyJson, parseJsonTree, tokenizeJsonLine, validateJson } from './json';

/** Whether the platform's own parser accepts the text. */
function parses(text: string): boolean {
  try {
    JSON.parse(text);
    return true;
  } catch {
    return false;
  }
}

const valid = [
  '{}',
  '[]',
  'null',
  'true',
  'false',
  '0',
  '-0',
  '12.5e-3',
  '1E+2',
  '""',
  '"a \\" \\\\ \\/ \\b \\f \\n \\r \\t \\u00e9 é 😀"',
  ' \t\r\n{"a":[1,2,{"b":null}],"c":"d"}\n',
  '[[[[[[]]]]]]',
  '{"a":{"a":{"a":{}}}}',
  '{"dup":1,"dup":2}',
  '[1,"two",true,false,null,{"k":[]}]',
];

const invalid = [
  '',
  '   ',
  '{',
  '}',
  '[',
  ']',
  '{"a"}',
  '{"a":}',
  '{"a":1,}',
  '[1,]',
  '[,1]',
  '[1 2]',
  '{"a":1 "b":2}',
  "{'a':1}",
  '{a:1}',
  '01',
  '-',
  '1.',
  '.5',
  '1e',
  '+1',
  '0x10',
  'NaN',
  'Infinity',
  'undefined',
  'nul',
  'nulll',
  'True',
  '"unterminated',
  '"bad \\x escape"',
  '"bad \\u12g4"',
  '"line\nbreak"',
  '"tab\tinside"',
  '{} {}',
  '1 2',
  '// comment\n1',
  '/* c */ 1',
  '[1] // trailing',
  '{"a":1}}',
  '"\\',
];

describe('validateJson', () => {
  it.each(valid)('accepts %j', (text) => {
    expect(validateJson(text)).toBeNull();
    expect(parses(text)).toBe(true);
  });

  it.each(invalid)('rejects %j', (text) => {
    expect(validateJson(text)).not.toBeNull();
    expect(parses(text)).toBe(false);
  });

  it('agrees with JSON.parse on random mutations of valid documents', () => {
    // Deterministic PRNG so a failure is reproducible.
    let seed = 0x2f6e2b1;
    const random = (max: number) => {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      return seed % max;
    };
    const alphabet = '{}[]:,"\\ \n\t0123456789.-+eEtrufalsn\'/*x';
    const disagreements: string[] = [];
    for (let round = 0; round < 4000; round++) {
      const base = valid[random(valid.length)] as string;
      const chars = [...base];
      for (let edits = 1 + random(3); edits > 0; edits--) {
        const at = random(chars.length + 1);
        const kind = random(3);
        const ch = alphabet[random(alphabet.length)] as string;
        if (kind === 0) chars.splice(at, 0, ch);
        else if (kind === 1) chars.splice(at, 1);
        else chars.splice(at, 1, ch);
      }
      const text = chars.join('');
      if ((validateJson(text) === null) !== parses(text)) disagreements.push(text);
    }
    expect(disagreements).toEqual([]);
  });

  it('handles nesting far deeper than a recursive parser could', () => {
    const depth = 200_000;
    expect(validateJson('['.repeat(depth) + ']'.repeat(depth))).toBeNull();
    expect(validateJson('['.repeat(depth))?.message).toBe('Array is missing its closing "]"');
  });

  it('reports the line and column of the first error', () => {
    const text = '{\n  "name": "zest",\n  "tags": [1, 2,],\n  "ok": true\n}';
    expect(validateJson(text)).toEqual({
      message: 'Trailing commas are not allowed',
      offset: text.indexOf(',]'),
      line: 3,
      column: 16,
    });
  });

  it('counts \\r\\n as one line break', () => {
    expect(validateJson('{\r\n  "a": 1\r\n  "b": 2\r\n}')).toMatchObject({ line: 3, column: 3 });
  });

  it.each([
    ['{"a":1,}', 'Trailing commas are not allowed', 6],
    ['[1,]', 'Trailing commas are not allowed', 2],
    ["{'a':1}", 'Strings must use double quotes', 1],
    ['{a:1}', 'Property names must be in double quotes', 1],
    ['{"a" 1}', 'Expected ":" after the property name', 5],
    ['{"a":1 "b":2}', 'Expected "," or "}"', 7],
    ['[1 2]', 'Expected "," or "]"', 3],
    ['{"a":undefined}', 'Unexpected "undefined"; expected a value', 5],
    ['{"a":}', 'Unexpected "}"; expected a value', 5],
    ['{"a":', 'Unexpected end of JSON; expected a value', 5],
    ['{"a":1,', 'Unexpected end of JSON; expected a property name', 7],
    ['{"a":1', 'Object is missing its closing "}"', 6],
    ['[1', 'Array is missing its closing "]"', 2],
    ['["abc', 'String is missing its closing quote', 1],
    ['"a\nb"', 'Strings cannot span lines; use \\n for a line break', 2],
    ['"\\x"', 'Invalid escape sequence \\x', 1],
    ['"\\u12"', '\\u must be followed by four hexadecimal digits', 1],
    ['[01]', 'Numbers cannot have leading zeros', 1],
    ['[1.]', 'Expected a digit after the decimal point', 3],
    ['[-]', 'Expected a digit after the minus sign', 2],
    ['[1e]', 'Expected a digit in the exponent', 3],
    ['// note\n{}', 'Comments are not allowed in JSON', 0],
    ['{} []', 'Unexpected content after the JSON value', 3],
    ['', 'Expected a JSON value', 0],
  ])('explains %j', (text, message, offset) => {
    expect(validateJson(text)).toMatchObject({ message, offset });
  });
});

describe('formatJson', () => {
  it('puts one member per line with the given indent', () => {
    expect(formatJson('{"a":1,"b":[true,null,{"c":"d"}],"e":{}}')).toBe(
      [
        '{',
        '  "a": 1,',
        '  "b": [',
        '    true,',
        '    null,',
        '    {',
        '      "c": "d"',
        '    }',
        '  ],',
        '  "e": {}',
        '}',
      ].join('\n')
    );
  });

  it('accepts a custom indent width or string', () => {
    expect(formatJson('[1,[2]]', 4)).toBe('[\n    1,\n    [\n        2\n    ]\n]');
    expect(formatJson('{"a":[1]}', '\t')).toBe('{\n\t"a": [\n\t\t1\n\t]\n}');
    expect(formatJson('[1,2]', 0)).toBe('[\n1,\n2\n]');
  });

  it('keeps empty containers and scalars on one line', () => {
    expect(formatJson(' [ ] ')).toBe('[]');
    expect(formatJson('{ }')).toBe('{}');
    expect(formatJson('  "text"  ')).toBe('"text"');
    expect(formatJson('{"a":[],"b":{}}')).toBe('{\n  "a": [],\n  "b": {}\n}');
  });

  it('changes whitespace only: values are never rewritten', () => {
    const text = '{"id":12345678901234567890,"price":1.0,"big":1e400,"dup":1,"dup":2,"s":"a  b"}';
    const formatted = formatJson(text);
    expect(formatted).toContain('"id": 12345678901234567890');
    expect(formatted).toContain('"price": 1.0');
    expect(formatted).toContain('"big": 1e400');
    expect(formatted.match(/"dup"/g)).toHaveLength(2);
    expect(formatted).toContain('"s": "a  b"');
    // …which JSON.stringify(JSON.parse(text)) would not preserve.
    expect(JSON.stringify(JSON.parse(text))).not.toContain('12345678901234567890');
    expect(minifyJson(formatted)).toBe(text);
  });

  it('matches JSON.stringify for data it can represent exactly', () => {
    const data = { a: [1, 'two', { b: null, c: [] }], d: { e: {} }, f: 'x "y"' };
    expect(formatJson(JSON.stringify(data))).toBe(JSON.stringify(data, null, 2));
    expect(formatJson(JSON.stringify(data, null, 7), 3)).toBe(JSON.stringify(data, null, 3));
  });

  it('is idempotent', () => {
    const once = formatJson('{"a":[1,{"b":[]}]}');
    expect(formatJson(once)).toBe(once);
  });

  it('returns invalid JSON unchanged', () => {
    expect(formatJson('{"a":1,}')).toBe('{"a":1,}');
    expect(formatJson('')).toBe('');
  });
});

describe('minifyJson', () => {
  it('removes whitespace outside strings only', () => {
    expect(minifyJson('{\n  "a b" : [ 1 , 2 ] ,\n  "c" : " d "\n}')).toBe(
      '{"a b":[1,2],"c":" d "}'
    );
  });

  it('matches JSON.stringify for data it can represent exactly', () => {
    const data = { a: [1, 'two', { b: null }], c: 'x' };
    expect(minifyJson(JSON.stringify(data, null, 4))).toBe(JSON.stringify(data));
  });

  it('returns invalid JSON unchanged', () => {
    expect(minifyJson('[1, 2')).toBe('[1, 2');
  });
});

describe('tokenizeJsonLine', () => {
  const kinds = (line: string) => tokenizeJsonLine(line).map((t) => `${t.kind}:${t.text}`);

  it('tells keys from string values', () => {
    expect(kinds('  "name": "zest",')).toEqual([
      'text:  ',
      'key:"name"',
      'punctuation::',
      'text: ',
      'string:"zest"',
      'punctuation:,',
    ]);
    expect(kinds('"a" : 1')).toEqual(['key:"a"', 'text: ', 'punctuation::', 'text: ', 'number:1']);
  });

  it('classifies numbers, literals and punctuation', () => {
    expect(kinds('[-1.5e+3, true, false, null]')).toEqual([
      'punctuation:[',
      'number:-1.5e+3',
      'punctuation:,',
      'text: ',
      'literal:true',
      'punctuation:,',
      'text: ',
      'literal:false',
      'punctuation:,',
      'text: ',
      'literal:null',
      'punctuation:]',
    ]);
  });

  it('keeps escaped quotes and colons inside a string', () => {
    expect(kinds('"say \\"hi\\": now": "a: b"')).toEqual([
      'key:"say \\"hi\\": now"',
      'punctuation::',
      'text: ',
      'string:"a: b"',
    ]);
  });

  it('never fails on text that is not valid JSON', () => {
    expect(kinds('"unterminated')).toEqual(['string:"unterminated']);
    expect(kinds('{name: nullx, 12abc}')).toEqual([
      'punctuation:{',
      'text:name',
      'punctuation::',
      'text: nullx',
      'punctuation:,',
      'text: 12abc',
      'punctuation:}',
    ]);
    expect(kinds('')).toEqual([]);
    expect(kinds("  'single' // note")).toEqual(["text:  'single' // note"]);
  });

  it('loses no characters', () => {
    const lines = [
      '{"a":[1,2,{"b":null}],"c":"d"}',
      '  "x" :  -0.5e10 , tru',
      '\t"é😀\\u00e9"\t:\t[]',
      '}}}]]]',
    ];
    for (const line of lines) {
      expect(
        tokenizeJsonLine(line)
          .map((t) => t.text)
          .join('')
      ).toBe(line);
    }
  });
});

describe('parseJsonTree', () => {
  it('builds objects, arrays and scalars in source order', () => {
    expect(parseJsonTree('{"a": 1, "b": [true, "x", null], "c": {}}')).toEqual({
      kind: 'object',
      key: undefined,
      children: [
        { kind: 'number', key: '"a"', text: '1' },
        {
          kind: 'array',
          key: '"b"',
          children: [
            { kind: 'literal', key: undefined, text: 'true' },
            { kind: 'string', key: undefined, text: '"x"' },
            { kind: 'literal', key: undefined, text: 'null' },
          ],
        },
        { kind: 'object', key: '"c"', children: [] },
      ],
    });
  });

  it('accepts a scalar document', () => {
    expect(parseJsonTree(' "only" ')).toEqual({ kind: 'string', key: undefined, text: '"only"' });
  });

  it('keeps what the text says: big numbers and duplicate keys', () => {
    const tree = parseJsonTree('{"id": 12345678901234567890, "dup": 1.0, "dup": 2}');
    expect(tree?.children?.map((node) => `${node.key}=${node.text}`)).toEqual([
      '"id"=12345678901234567890',
      '"dup"=1.0',
      '"dup"=2',
    ]);
  });

  it('returns null for invalid JSON', () => {
    expect(parseJsonTree('{"a": }')).toBeNull();
    expect(parseJsonTree('')).toBeNull();
  });

  it('handles very deep nesting', () => {
    const depth = 50_000;
    let node = parseJsonTree('['.repeat(depth) + ']'.repeat(depth));
    let levels = 0;
    while (node) {
      levels += 1;
      node = node.children?.[0] ?? null;
    }
    expect(levels).toBe(depth);
  });
});
