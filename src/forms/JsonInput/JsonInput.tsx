import * as React from 'react';
import { Braces, ChevronsRightLeft } from 'lucide-react';
import { CheckCircleIcon, ChevronRightIcon, ErrorCircleIcon } from '../../icons';
import { IconButton } from '../../actions/IconButton/IconButton';
import { Tooltip } from '../../overlays/Tooltip/Tooltip';
import { cx, useControllableState } from '../../utils';
import { Textarea, type TextareaProps } from '../Textarea/Textarea';
import {
  addFold,
  describeLines,
  foldTargets,
  fromDisplay,
  removeFolds,
  toDisplay,
  toDisplayOffset,
  toTextOffset,
  type Fold,
} from './folding';
import {
  formatJson,
  minifyJson,
  tokenizeJsonLine,
  validateJson,
  type JsonSyntaxError,
} from './json';
import '../../base.css';
import './JsonInput.css';

/** How long typing must pause before the validation result is announced. */
const ANNOUNCE_DELAY_MS = 1000;

/** Above this many characters the text is shown uncoloured and unfoldable to keep typing fast. */
const HIGHLIGHT_LIMIT = 200_000;

const NO_FOLDS: readonly Fold[] = [];
const NO_TARGETS: ReadonlyMap<number, readonly [number, number]> = new Map();

/**
 * `value`/`onChange` are replaced by the string-based `value`/`onValueChange`.
 * `wrap` is fixed to off: line numbers, colours and folding rely on one text
 * line per visual line.
 */
export interface JsonInputProps extends Omit<
  TextareaProps,
  'value' | 'defaultValue' | 'onChange' | 'wrap'
> {
  /** The JSON text. Use when controlled. */
  value?: string;
  /** Initial JSON text for uncontrolled use. */
  defaultValue?: string;
  /**
   * Called on every edit and after Format / Minify with the new text and its
   * syntax error — `null` when the text is valid JSON or empty. Folding never
   * changes the text, so it does not call this.
   */
  onValueChange?: (value: string, error: JsonSyntaxError | null) => void;
  /** Indentation used by Format: spaces per level, or a string such as `'\t'`. @default 2 */
  indent?: number | string;
  /** Hides the Format and Minify buttons (validation stays). */
  hideActions?: boolean;
  /**
   * Set to `false` for text that is not strict JSON, such as a payload
   * template with `{{placeholders}}`. The field then shows no status line,
   * error styling or error marker, reports `null` as the error, and has no
   * Format / Minify (they need valid JSON). Line numbers, colours and
   * folding stay. An explicit `error` still shows the error state.
   * @default true
   */
  validate?: boolean;
}

/** Empty (or whitespace-only) text is "nothing entered", not a syntax error. */
function syntaxErrorOf(text: string): JsonSyntaxError | null {
  return text.trim() === '' ? null : validateJson(text);
}

function describeError(error: JsonSyntaxError): string {
  return `Line ${error.line}, column ${error.column}: ${error.message}`;
}

/**
 * A textarea reports its value with `\r\n` collapsed to `\n`, so offsets
 * into text that still contains `\r\n` are ahead of the DOM's by one per pair.
 */
function toDomOffset(text: string, offset: number): number {
  if (!text.includes('\r\n')) return offset;
  return offset - (text.slice(0, offset).split('\r\n').length - 1);
}

interface CodeLineProps {
  text: string;
  /** Placeholder characters of the active folds. */
  foldIds: string;
}

/** One coloured line. Memoised so an edit re-colours only the lines it changed. */
const CodeLine = React.memo(function CodeLine({ text, foldIds }: CodeLineProps) {
  const parts: React.ReactNode[] = [];
  tokenizeJsonLine(text).forEach((token, index) => {
    if (token.kind !== 'text') {
      parts.push(
        <span key={index} data-token={token.kind}>
          {token.text}
        </span>
      );
      return;
    }
    // Plain text may hold fold placeholders: draw each as a "⋯" chip.
    let plain = '';
    for (const char of token.text) {
      if (foldIds !== '' && foldIds.includes(char)) {
        if (plain) parts.push(plain);
        plain = '';
        parts.push(
          <span key={`${index}-${parts.length}`} className="zest-json-input__fold">
            {char}
          </span>
        );
      } else plain += char;
    }
    if (plain) parts.push(plain);
  });
  return <div className="zest-json-input__line">{parts}</div>;
});

interface GutterLineProps {
  /** Index of the display line, for the fold toggle. */
  index: number;
  /** Line number in the real text. */
  number: number;
  /** `open`: can be folded; `folded`: holds a fold; undefined: nothing to fold. */
  fold: 'open' | 'folded' | undefined;
  error: boolean;
}

/** One gutter row: the line number and, where a block starts, its fold toggle. */
const GutterLine = React.memo(function GutterLine({ index, number, fold, error }: GutterLineProps) {
  return (
    <div className="zest-json-input__gutter-line" data-error={error ? '' : undefined}>
      <span aria-hidden>{number}</span>
      {fold ? (
        // Not a tab stop: a long document would put dozens of them before the
        // field. Keyboard users fold with Ctrl+Shift+[ and ] instead.
        <button
          type="button"
          tabIndex={-1}
          className="zest-json-input__fold-toggle"
          data-line={index}
          aria-expanded={fold === 'open'}
          aria-label={`${fold === 'open' ? 'Collapse' : 'Expand'} line ${number}`}
        >
          <ChevronRightIcon size="1em" />
        </button>
      ) : (
        <span className="zest-json-input__fold-toggle" />
      )}
    </div>
  );
});

/**
 * JSON editor field with line numbers, coloured keys and values, folding,
 * live validation that names the line and column of the first error, and
 * Format / Minify buttons. No editor library: it is a `<textarea>` over a
 * coloured copy of its text.
 *
 * - **Folding:** the arrow beside a line number collapses that object or
 *   array to `{⋯}`; `Ctrl+Shift+[` folds the block at the caret and
 *   `Ctrl+Shift+]` unfolds. Folding is a view: `value`, validation and form
 *   submission always use the full text, and copying a folded block copies
 *   what it hides. Deleting a folded block deletes its content.
 * - **Format and Minify** only change whitespace, so large numbers, number
 *   spellings and duplicate keys are never rewritten.
 *
 * `className` styles the wrapper; other props and the ref go to the
 * `<textarea>`. Read the text from `value` / `onValueChange` (or the
 * submitted form), not from the textarea element: while a block is folded
 * the element holds a placeholder in its place.
 *
 * ```tsx
 * <JsonInput aria-label="Payload" defaultValue='{"event":"ping"}' fullWidth />
 *
 * <FormField>
 *   <Label>Custom headers</Label>
 *   <JsonInput value={text} onValueChange={(next, error) => { setText(next); setError(error); }} />
 * </FormField>
 * ```
 */
export const JsonInput = React.forwardRef<HTMLTextAreaElement, JsonInputProps>(function JsonInput(
  {
    value: valueProp,
    defaultValue = '',
    onValueChange,
    indent = 2,
    hideActions = false,
    validate = true,
    size = 'md',
    error,
    fullWidth,
    disabled,
    readOnly,
    rows = 8,
    className,
    style,
    onScroll,
    onKeyDown,
    onCopy,
    onCut,
    'aria-describedby': describedBy,
    ...props
  },
  ref
) {
  const [value, setValue] = useControllableState<string>({
    value: valueProp,
    defaultValue,
    onChange: (next) => onValueChange?.(next, validate ? syntaxErrorOf(next) : null),
  });

  const textareaRef = React.useRef<HTMLTextAreaElement | null>(null);
  const editorRef = React.useRef<HTMLDivElement | null>(null);
  const highlightRef = React.useRef<HTMLDivElement | null>(null);
  const gutterRef = React.useRef<HTMLDivElement | null>(null);
  React.useImperativeHandle(ref, () => textareaRef.current as HTMLTextAreaElement);

  const syntaxError = React.useMemo(
    () => (validate ? syntaxErrorOf(value) : null),
    [validate, value]
  );
  const isEmpty = value.trim() === '';
  const statusId = React.useId();

  // ── Folding ───────────────────────────────────────────────────────────
  // Folds are remembered together with the text they were made for. When the
  // text changes some other way (Format, a new controlled value, a parent
  // that rejected an edit) they no longer apply and are dropped.
  const [foldState, setFoldState] = React.useState<{ text: string; folds: readonly Fold[] }>({
    text: value,
    folds: NO_FOLDS,
  });
  const folds = foldState.text === value ? foldState.folds : NO_FOLDS;
  const foldIds = React.useMemo(() => folds.map((fold) => fold.id).join(''), [folds]);

  /** What the textarea holds: the text with every folded block replaced by its placeholder. */
  const display = React.useMemo(() => toDisplay(value, folds), [value, folds]);
  const lines = React.useMemo(() => display.split('\n'), [display]);
  const tooLarge = display.length > HIGHLIGHT_LIMIT;
  const targets = React.useMemo(
    () => (tooLarge ? NO_TARGETS : foldTargets(lines)),
    [tooLarge, lines]
  );
  const { numbers, folded } = React.useMemo(
    () => describeLines(lines, value, folds),
    [lines, value, folds]
  );

  /** Where the error sits in the display text, and on which display line. */
  const errorAt = React.useMemo(() => {
    if (!syntaxError) return null;
    const offset = toDisplayOffset(syntaxError.offset, folds);
    return { offset, line: display.slice(0, offset).split('\n').length - 1 };
  }, [syntaxError, folds, display]);

  // The caret is kept on the same text across a fold/unfold, which replaces
  // the textarea's content.
  const caretAfterFold = React.useRef<number | null>(null);
  const applyFolds = (next: readonly Fold[]) => {
    if (next === folds) return;
    const textarea = textareaRef.current;
    if (textarea) caretAfterFold.current = toTextOffset(textarea.selectionStart, folds);
    setFoldState({ text: value, folds: next });
  };
  React.useEffect(() => {
    const textarea = textareaRef.current;
    if (caretAfterFold.current === null || !textarea) return;
    const offset = toDomOffset(display, toDisplayOffset(caretAfterFold.current, folds));
    caretAfterFold.current = null;
    textarea.setSelectionRange(offset, offset);
  }, [display, folds]);

  const foldLine = (line: number) => {
    const target = targets.get(line);
    if (!target) return;
    applyFolds(
      addFold(value, folds, toTextOffset(target[0] + 1, folds), toTextOffset(target[1], folds))
    );
  };
  const unfoldLine = (line: number) => applyFolds(removeFolds(folds, lines[line] ?? ''));
  const toggleLine = (line: number) => (folded.has(line) ? unfoldLine(line) : foldLine(line));

  // While a block is folded the textarea holds a placeholder in its place.
  // A form must still receive the real text, so it is swapped in as the form
  // collects its data (this also covers `new FormData(form)`).
  React.useEffect(() => {
    const textarea = textareaRef.current;
    const form = textarea?.form;
    if (!textarea || !form || folds.length === 0) return;
    const submitRealText = (event: FormDataEvent) => {
      if (textarea.name && event.formData.has(textarea.name)) {
        event.formData.set(textarea.name, value);
      }
    };
    form.addEventListener('formdata', submitRealText);
    return () => form.removeEventListener('formdata', submitRealText);
  }, [folds, value]);

  // ── Status announcement ───────────────────────────────────────────────
  // The visible status changes on every keystroke; announcing each change
  // would flood a screen reader, so a separate live region repeats the result
  // only once typing has paused.
  const statusText = syntaxError
    ? describeError(syntaxError)
    : isEmpty || !validate
      ? ''
      : 'Valid JSON';
  const [announcement, setAnnouncement] = React.useState('');
  React.useEffect(() => {
    const timer = setTimeout(() => setAnnouncement(statusText), ANNOUNCE_DELAY_MS);
    return () => clearTimeout(timer);
  }, [statusText]);

  // ── Scrolling ─────────────────────────────────────────────────────────
  /** The textarea is the scroller; the colour layer and gutter follow it. */
  const syncScroll = React.useCallback(() => {
    const textarea = textareaRef.current;
    if (!textarea) return;
    if (highlightRef.current) {
      highlightRef.current.scrollTop = textarea.scrollTop;
      highlightRef.current.scrollLeft = textarea.scrollLeft;
    }
    if (gutterRef.current) gutterRef.current.scrollTop = textarea.scrollTop;
    // Keeps the floating buttons clear of a classic (space-taking) scrollbar.
    editorRef.current?.style.setProperty(
      '--_scrollbar',
      `${textarea.offsetWidth - textarea.clientWidth}px`
    );
  }, []);
  // Safety net for changes that move the scroll position without the user
  // scrolling (Format, folding, a new controlled value).
  React.useEffect(syncScroll, [syncScroll, display]);

  // ── Go to the error ───────────────────────────────────────────────────
  // If the error is inside a folded block the block is unfolded first, so the
  // jump itself waits for that render: a request counter triggers it.
  const [jumpRequest, setJumpRequest] = React.useState(0);
  const jumpHandled = React.useRef(0);
  React.useEffect(() => {
    if (jumpRequest === jumpHandled.current) return;
    jumpHandled.current = jumpRequest;
    const textarea = textareaRef.current;
    if (!textarea || !errorAt) return;
    const offset = toDomOffset(display, errorAt.offset);
    textarea.focus();
    textarea.setSelectionRange(offset, Math.min(offset + 1, textarea.value.length));
    // Setting a selection doesn't scroll a focused textarea; centre the line.
    const lineHeight = parseFloat(getComputedStyle(textarea).lineHeight);
    if (Number.isFinite(lineHeight)) {
      textarea.scrollTop = Math.max(0, errorAt.line * lineHeight - textarea.clientHeight / 2);
    }
  }, [jumpRequest, errorAt, display]);
  const goToError = () => {
    if (!syntaxError) return;
    const { offset } = syntaxError;
    const hiding = folds.filter((fold) => offset >= fold.start && offset < fold.end);
    if (hiding.length > 0) applyFolds(folds.filter((fold) => !hiding.includes(fold)));
    setJumpRequest((request) => request + 1);
  };

  // ── Editing ───────────────────────────────────────────────────────────
  /** Takes an edited display text and stores the real text it stands for. */
  const commitDisplay = (nextDisplay: string) => {
    const next = fromDisplay(nextDisplay, value, folds);
    setFoldState(next);
    setValue(next.text);
  };

  const handleKeyDown = (event: React.KeyboardEvent<HTMLTextAreaElement>) => {
    onKeyDown?.(event);
    if (event.defaultPrevented || !event.ctrlKey || !event.shiftKey) return;
    if (event.code !== 'BracketLeft' && event.code !== 'BracketRight') return;
    event.preventDefault();
    const caret = event.currentTarget.selectionStart;
    const line = event.currentTarget.value.slice(0, caret).split('\n').length - 1;
    if (event.code === 'BracketRight') {
      unfoldLine(line);
      return;
    }
    if (targets.has(line)) {
      foldLine(line);
      return;
    }
    // Otherwise fold the innermost block around the caret.
    let innermost = -1;
    targets.forEach(([open, close], start) => {
      if (open < caret && caret <= close && start > innermost) innermost = start;
    });
    if (innermost >= 0) foldLine(innermost);
  };

  /** Copying a selection that includes a folded block copies what it hides. */
  const copySelection = (event: React.ClipboardEvent<HTMLTextAreaElement>): boolean => {
    const { selectionStart, selectionEnd, value: shown } = event.currentTarget;
    const selected = shown.slice(selectionStart, selectionEnd);
    if (![...selected].some((char) => foldIds.includes(char))) return false;
    event.clipboardData.setData(
      'text/plain',
      value.slice(toTextOffset(selectionStart, folds), toTextOffset(selectionEnd, folds))
    );
    event.preventDefault();
    return true;
  };
  const handleCopy = (event: React.ClipboardEvent<HTMLTextAreaElement>) => {
    onCopy?.(event);
    if (!event.defaultPrevented) copySelection(event);
  };
  const handleCut = (event: React.ClipboardEvent<HTMLTextAreaElement>) => {
    onCut?.(event);
    if (event.defaultPrevented || disabled || readOnly) return;
    const textarea = event.currentTarget;
    const { selectionStart, selectionEnd } = textarea;
    if (!copySelection(event)) return;
    // The default cut was cancelled to control the clipboard: remove the
    // selection ourselves.
    textarea.setRangeText('', selectionStart, selectionEnd, 'start');
    commitDisplay(textarea.value);
  };

  const canTransform = !isEmpty && !syntaxError;
  // Nothing to run them on when the field can't be edited, and they only work
  // on text known to be valid JSON.
  const showActions = validate && !hideActions && !disabled && !readOnly;
  const describedIds = [describedBy, validate ? statusId : undefined].filter(Boolean).join(' ');

  return (
    <div
      className={cx('zest-json-input', className)}
      style={
        {
          '--_digits': String(numbers[numbers.length - 1] ?? 1).length,
          ...style,
        } as React.CSSProperties
      }
      data-size={size}
      data-invalid={syntaxError ? '' : undefined}
      data-error={error || syntaxError ? '' : undefined}
      data-full-width={fullWidth ? '' : undefined}
      data-disabled={disabled ? '' : undefined}
    >
      <div ref={editorRef} className="zest-json-input__editor">
        <div
          ref={gutterRef}
          className="zest-json-input__gutter"
          // Keeps focus (and the caret) in the textarea when a toggle is clicked.
          onMouseDown={(event) => event.preventDefault()}
          onClick={(event) => {
            const toggle = (event.target as Element).closest<HTMLElement>('button[data-line]');
            if (toggle) toggleLine(Number(toggle.dataset.line));
          }}
        >
          {lines.map((_, index) => (
            <GutterLine
              key={index}
              index={index}
              number={numbers[index] ?? index + 1}
              fold={folded.has(index) ? 'folded' : targets.has(index) ? 'open' : undefined}
              error={errorAt?.line === index}
            />
          ))}
        </div>
        <div className="zest-json-input__code">
          <div ref={highlightRef} className="zest-json-input__highlight" aria-hidden>
            {tooLarge ? (
              <div className="zest-json-input__line">{display}</div>
            ) : (
              lines.map((line, index) => <CodeLine key={index} text={line} foldIds={foldIds} />)
            )}
          </div>
          <Textarea
            ref={textareaRef}
            className="zest-json-input__control"
            size={size}
            rows={rows}
            fullWidth
            // Code, not prose: no spelling or casing help.
            spellCheck={false}
            autoCapitalize="off"
            autoCorrect="off"
            autoComplete="off"
            {...props}
            wrap="off"
            disabled={disabled}
            readOnly={readOnly}
            error={Boolean(error) || syntaxError !== null}
            aria-describedby={describedIds || undefined}
            value={display}
            onChange={(event) => commitDisplay(event.target.value)}
            onKeyDown={handleKeyDown}
            onCopy={handleCopy}
            onCut={handleCut}
            onScroll={(event) => {
              syncScroll();
              onScroll?.(event);
            }}
          />
        </div>
        {showActions ? (
          <div className="zest-json-input__actions">
            <Tooltip title="Format">
              <IconButton
                aria-label="Format"
                size="sm"
                color="neutral"
                disabled={!canTransform}
                onClick={() => setValue(formatJson(value, indent))}
              >
                <Braces size="1.25em" strokeWidth={2.2} aria-hidden />
              </IconButton>
            </Tooltip>
            <Tooltip title="Minify">
              <IconButton
                aria-label="Minify"
                size="sm"
                color="neutral"
                disabled={!canTransform}
                onClick={() => setValue(minifyJson(value))}
              >
                <ChevronsRightLeft size="1.25em" strokeWidth={2.2} aria-hidden />
              </IconButton>
            </Tooltip>
          </div>
        ) : null}
      </div>

      {validate ? (
        <div id={statusId} className="zest-json-input__status">
          {syntaxError ? (
            <button
              type="button"
              className="zest-json-input__error zest-focusable"
              title="Go to the error"
              onClick={goToError}
            >
              <ErrorCircleIcon />
              <span>{statusText}</span>
            </button>
          ) : isEmpty ? null : (
            <span className="zest-json-input__valid">
              <CheckCircleIcon />
              <span>{statusText}</span>
            </span>
          )}
        </div>
      ) : null}
      <span role="status" className="zest-visually-hidden">
        {announcement}
      </span>
    </div>
  );
});
