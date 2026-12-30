/**
 * A small strict JSON (RFC 8259) scanner behind `JsonInput`.
 *
 * `JSON.parse` is not enough here for two reasons:
 * - its error text differs per engine and Safari reports no position at all,
 *   so a line and column can't be derived from it reliably;
 * - `JSON.stringify(JSON.parse(text))` rewrites the data: integers beyond
 *   2^53 lose precision, `1.0` becomes `1`, and duplicate keys collapse.
 *   Formatting from tokens changes whitespace only.
 *
 * The scanner is iterative (an explicit container stack), so deeply nested
 * input can't overflow the call stack.
 */

/** Where and why a text is not valid JSON. */
export interface JsonSyntaxError {
  /** Human-readable reason, without the position. */
  message: string;
  /** Zero-based index into the text (UTF-16 code units). */
  offset: number;
  /** One-based line of `offset`. */
  line: number;
  /** One-based column of `offset` within its line. */
  column: number;
}

interface Token {
  /** A structural character, or the kind of scalar. */
  type: '{' | '}' | '[' | ']' | ':' | ',' | 'scalar';
  start: number;
  end: number;
}

type ScanResult = { tokens: Token[]; error: null } | { tokens: null; error: JsonSyntaxError };

/** What the grammar allows next. */
type Expect =
  | 'value' // a value must follow (document start, after ':' or ',' in an array)
  | 'value-or-close' // right after '[': a value or ']'
  | 'key-or-close' // right after '{': a key or '}'
  | 'key' // after ',' in an object
  | 'colon' // after a key
  | 'comma-or-close' // after a value inside a container
  | 'end'; // after the top-level value

const WHITESPACE = /[ \t\n\r]/;
const DIGIT = /[0-9]/;
const HEX4 = /^[0-9a-fA-F]{4}$/;
const WORD = /[A-Za-z0-9_$]/;

function positionOf(text: string, offset: number): { line: number; column: number } {
  let line = 1;
  let lineStart = 0;
  for (let i = 0; i < offset; i++) {
    const code = text.charCodeAt(i);
    // \r\n counts once (on the \n); a lone \r is a line break too.
    if (code === 10 || (code === 13 && text.charCodeAt(i + 1) !== 10)) {
      line += 1;
      lineStart = i + 1;
    }
  }
  return { line, column: offset - lineStart + 1 };
}

function scan(text: string): ScanResult {
  const tokens: Token[] = [];
  const stack: Array<'{' | '['> = [];
  const length = text.length;
  let expect: Expect = 'value';
  let lastComma = -1;
  let i = 0;

  const fail = (message: string, offset: number): ScanResult => ({
    tokens: null,
    error: { message, offset, ...positionOf(text, offset) },
  });

  /** State after a complete value: depends on whether we are inside a container. */
  const afterValue = (): Expect => (stack.length > 0 ? 'comma-or-close' : 'end');

  /** Scans a string starting at the opening quote; returns its end or an error. */
  const scanString = (start: number): number | ScanResult => {
    let j = start + 1;
    while (j < length) {
      const ch = text[j];
      if (ch === '"') return j + 1;
      if (ch === '\\') {
        const escape = text[j + 1];
        if (escape === 'u') {
          if (!HEX4.test(text.slice(j + 2, j + 6))) {
            return fail('\\u must be followed by four hexadecimal digits', j);
          }
          j += 6;
        } else if (escape !== undefined && '"\\/bfnrt'.includes(escape)) {
          j += 2;
        } else if (escape === undefined) {
          break;
        } else {
          return fail(`Invalid escape sequence \\${escape}`, j);
        }
      } else if (ch === '\n' || ch === '\r') {
        return fail('Strings cannot span lines; use \\n for a line break', j);
      } else if (text.charCodeAt(j) < 0x20) {
        return fail('Control characters in a string must be escaped', j);
      } else {
        j += 1;
      }
    }
    return fail('String is missing its closing quote', start);
  };

  /** Scans a number starting at `-` or a digit; returns its end or an error. */
  const scanNumber = (start: number): number | ScanResult => {
    let j = start;
    if (text[j] === '-') j += 1;
    if (!DIGIT.test(text[j] ?? '')) return fail('Expected a digit after the minus sign', j);
    if (text[j] === '0') {
      j += 1;
      if (DIGIT.test(text[j] ?? '')) return fail('Numbers cannot have leading zeros', start);
    } else {
      while (DIGIT.test(text[j] ?? '')) j += 1;
    }
    if (text[j] === '.') {
      j += 1;
      if (!DIGIT.test(text[j] ?? '')) return fail('Expected a digit after the decimal point', j);
      while (DIGIT.test(text[j] ?? '')) j += 1;
    }
    if (text[j] === 'e' || text[j] === 'E') {
      j += 1;
      if (text[j] === '+' || text[j] === '-') j += 1;
      if (!DIGIT.test(text[j] ?? '')) return fail('Expected a digit in the exponent', j);
      while (DIGIT.test(text[j] ?? '')) j += 1;
    }
    return j;
  };

  /** Explains a character that cannot start a value or key here. */
  const unexpected = (offset: number, wanted: string): ScanResult => {
    const ch = text[offset] as string;
    if (ch === "'") return fail('Strings must use double quotes', offset);
    if (ch === '/' && (text[offset + 1] === '/' || text[offset + 1] === '*')) {
      return fail('Comments are not allowed in JSON', offset);
    }
    if (WORD.test(ch)) {
      let end = offset;
      while (end < length && WORD.test(text[end] as string)) end += 1;
      const word = text.slice(offset, end);
      if (wanted === 'a property name') {
        return fail('Property names must be in double quotes', offset);
      }
      return fail(`Unexpected "${word}"; expected ${wanted}`, offset);
    }
    return fail(`Unexpected "${ch}"; expected ${wanted}`, offset);
  };

  for (;;) {
    while (i < length && WHITESPACE.test(text[i] as string)) i += 1;

    if (i >= length) {
      if (expect === 'end') return { tokens, error: null };
      if (tokens.length === 0) return fail('Expected a JSON value', i);
      if (expect === 'colon') return fail('Expected ":" after the property name', i);
      if (expect === 'value') return fail('Unexpected end of JSON; expected a value', i);
      if (expect === 'key') return fail('Unexpected end of JSON; expected a property name', i);
      return stack[stack.length - 1] === '{'
        ? fail('Object is missing its closing "}"', i)
        : fail('Array is missing its closing "]"', i);
    }

    const ch = text[i] as string;

    if (expect === 'end') return fail('Unexpected content after the JSON value', i);

    if (expect === 'colon') {
      if (ch !== ':') return fail('Expected ":" after the property name', i);
      tokens.push({ type: ':', start: i, end: i + 1 });
      i += 1;
      expect = 'value';
      continue;
    }

    if (expect === 'comma-or-close') {
      const open = stack[stack.length - 1] as '{' | '[';
      const close = open === '{' ? '}' : ']';
      if (ch === ',') {
        tokens.push({ type: ',', start: i, end: i + 1 });
        lastComma = i;
        i += 1;
        expect = open === '{' ? 'key' : 'value';
      } else if (ch === close) {
        tokens.push({ type: close, start: i, end: i + 1 });
        stack.pop();
        i += 1;
        expect = afterValue();
      } else {
        return fail(`Expected "," or "${close}"`, i);
      }
      continue;
    }

    if (expect === 'key' || expect === 'key-or-close') {
      if (ch === '"') {
        const end = scanString(i);
        if (typeof end !== 'number') return end;
        tokens.push({ type: 'scalar', start: i, end });
        i = end;
        expect = 'colon';
      } else if (ch === '}' && expect === 'key-or-close') {
        tokens.push({ type: '}', start: i, end: i + 1 });
        stack.pop();
        i += 1;
        expect = afterValue();
      } else if (ch === '}') {
        return fail('Trailing commas are not allowed', lastComma);
      } else {
        return unexpected(i, 'a property name');
      }
      continue;
    }

    // expect is 'value' or 'value-or-close'
    if (ch === '{' || ch === '[') {
      tokens.push({ type: ch, start: i, end: i + 1 });
      stack.push(ch);
      i += 1;
      expect = ch === '{' ? 'key-or-close' : 'value-or-close';
    } else if (ch === ']' && expect === 'value-or-close') {
      tokens.push({ type: ']', start: i, end: i + 1 });
      stack.pop();
      i += 1;
      expect = afterValue();
    } else if (ch === ']' && stack[stack.length - 1] === '[') {
      return fail('Trailing commas are not allowed', lastComma);
    } else if (ch === '"') {
      const end = scanString(i);
      if (typeof end !== 'number') return end;
      tokens.push({ type: 'scalar', start: i, end });
      i = end;
      expect = afterValue();
    } else if (ch === '-' || DIGIT.test(ch)) {
      const end = scanNumber(i);
      if (typeof end !== 'number') return end;
      tokens.push({ type: 'scalar', start: i, end });
      i = end;
      expect = afterValue();
    } else {
      const literal = ['true', 'false', 'null'].find((word) => text.startsWith(word, i));
      // `nullx` is not `null` followed by junk — reject the whole word.
      if (!literal || WORD.test(text[i + literal.length] ?? '')) return unexpected(i, 'a value');
      tokens.push({ type: 'scalar', start: i, end: i + literal.length });
      i += literal.length;
      expect = afterValue();
    }
  }
}

/**
 * Checks that `text` is one valid JSON value. Returns `null` when it is, or
 * the first syntax error with its line and column.
 *
 * ```ts
 * validateJson('{"a": 1,}');
 * // → { message: 'Trailing commas are not allowed', offset: 7, line: 1, column: 8 }
 * ```
 */
export function validateJson(text: string): JsonSyntaxError | null {
  return scan(text).error;
}

/**
 * Pretty-prints JSON with one member per line. Only whitespace changes, so
 * number spellings, key order and duplicate keys are preserved exactly.
 * Invalid JSON is returned unchanged.
 *
 * @param indent Spaces per level (clamped to 0–10), or the string to indent with.
 */
export function formatJson(text: string, indent: number | string = 2): string {
  const { tokens } = scan(text);
  if (!tokens) return text;
  const unit = typeof indent === 'number' ? ' '.repeat(Math.min(Math.max(indent, 0), 10)) : indent;
  let depth = 0;
  let out = '';
  const newline = () => `\n${unit.repeat(depth)}`;
  tokens.forEach((token, index) => {
    const lexeme = text.slice(token.start, token.end);
    const next = tokens[index + 1];
    switch (token.type) {
      case '{':
      case '[':
        out += lexeme;
        // Empty containers stay on one line: `{}` / `[]`.
        if (next && next.type !== '}' && next.type !== ']') {
          depth += 1;
          out += newline();
        }
        break;
      case '}':
      case ']': {
        const previous = tokens[index - 1];
        if (previous && previous.type !== '{' && previous.type !== '[') {
          depth -= 1;
          out += newline();
        }
        out += lexeme;
        break;
      }
      case ',':
        out += lexeme + newline();
        break;
      case ':':
        out += ': ';
        break;
      default:
        out += lexeme;
    }
  });
  return out;
}

/**
 * Removes all insignificant whitespace. Like {@link formatJson} it never
 * rewrites values. Invalid JSON is returned unchanged.
 */
export function minifyJson(text: string): string {
  const { tokens } = scan(text);
  if (!tokens) return text;
  return tokens.map((token) => text.slice(token.start, token.end)).join('');
}

/** What a piece of a line is, for syntax colouring. */
export type JsonTokenKind = 'key' | 'string' | 'number' | 'literal' | 'punctuation' | 'text';

export interface JsonLineToken {
  kind: JsonTokenKind;
  text: string;
}

// string (possibly unterminated) | number | literal | punctuation | anything else
const LINE_TOKEN =
  /("(?:[^"\\]|\\.)*"?)|(-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?)(?![\w$.])|((?:true|false|null)(?![\w$]))|([{}[\],:])|(\s+|[^\s"{}[\],:]+)/gy;

/**
 * Splits one line into coloured pieces. Unlike {@link validateJson} it never
 * fails: it runs on text that is mid-edit and usually not valid JSON yet.
 * Working a line at a time is exact for JSON, because no token spans lines
 * (a string cannot contain a line break), and it lets the editor re-colour
 * only the lines that changed. A string is a key when a `:` follows it.
 */
export function tokenizeJsonLine(line: string): JsonLineToken[] {
  const tokens: JsonLineToken[] = [];
  LINE_TOKEN.lastIndex = 0;
  let match: RegExpExecArray | null;
  while (LINE_TOKEN.lastIndex < line.length && (match = LINE_TOKEN.exec(line))) {
    const [text, string, number, literal, punctuation] = match;
    let kind: JsonTokenKind = 'text';
    if (string !== undefined) {
      kind = /^\s*:/.test(line.slice(LINE_TOKEN.lastIndex)) ? 'key' : 'string';
    } else if (number !== undefined) kind = 'number';
    else if (literal !== undefined) kind = 'literal';
    else if (punctuation !== undefined) kind = 'punctuation';
    const last = tokens[tokens.length - 1];
    // Merge runs of plain text so whitespace doesn't become its own element.
    if (kind === 'text' && last?.kind === 'text') last.text += text;
    else tokens.push({ kind, text });
  }
  return tokens;
}

/** A value in the document tree, with scalars kept exactly as written. */
export interface JsonNode {
  kind: 'object' | 'array' | 'string' | 'number' | 'literal';
  /** The member's key as written (quotes included), when the parent is an object. */
  key?: string;
  /** Source text of a scalar. */
  text?: string;
  /** Members of an object or items of an array, in source order. */
  children?: JsonNode[];
}

/**
 * Builds the document tree for the read-only tree view, or `null` when the
 * text is not valid JSON. Built from tokens rather than `JSON.parse`, so it
 * shows what the text says: full-precision numbers and every duplicate key.
 */
export function parseJsonTree(text: string): JsonNode | null {
  const { tokens } = scan(text);
  if (!tokens) return null;
  let root: JsonNode | null = null;
  const stack: JsonNode[] = [];
  let pendingKey: string | undefined;

  const attach = (node: JsonNode) => {
    const parent = stack[stack.length - 1];
    if (parent) (parent.children as JsonNode[]).push(node);
    else root = node;
  };

  tokens.forEach((token, index) => {
    const lexeme = text.slice(token.start, token.end);
    if (token.type === '{' || token.type === '[') {
      const node: JsonNode = {
        kind: token.type === '{' ? 'object' : 'array',
        key: pendingKey,
        children: [],
      };
      pendingKey = undefined;
      attach(node);
      stack.push(node);
    } else if (token.type === '}' || token.type === ']') {
      stack.pop();
    } else if (token.type === 'scalar') {
      // In valid JSON only a property name is followed by ':'.
      if (tokens[index + 1]?.type === ':') {
        pendingKey = lexeme;
        return;
      }
      const first = lexeme[0];
      attach({
        kind:
          first === '"'
            ? 'string'
            : first === 't' || first === 'f' || first === 'n'
              ? 'literal'
              : 'number',
        key: pendingKey,
        text: lexeme,
      });
      pendingKey = undefined;
    }
  });
  return root;
}
