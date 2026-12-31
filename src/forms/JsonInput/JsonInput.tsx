import * as React from 'react';
import { Braces, ChevronsDownUp, ChevronsRightLeft, ChevronsUpDown, Text } from 'lucide-react';
import {
  CheckCircleIcon,
  CheckIcon,
  ChevronRightIcon,
  CopyIcon,
  ErrorCircleIcon,
} from '../../icons';
import { IconButton } from '../../actions/IconButton/IconButton';
import { Toggle } from '../../actions/Toggle/Toggle';
import { Tooltip } from '../../overlays/Tooltip/Tooltip';
import { cx, useControllableState } from '../../utils';
import { Textarea, type TextareaProps } from '../Textarea/Textarea';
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
import { indentGuides } from './guides';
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

/** How long the Copy button shows "Copied" after a successful copy. */
const COPIED_RESET_MS = 2000;

/** Above this many characters the text is shown uncoloured and unfoldable to keep typing fast. */
const HIGHLIGHT_LIMIT = 200_000;

const NO_FOLDS: readonly Fold[] = [];
const NO_TARGETS: ReadonlyMap<number, readonly [number, number]> = new Map();

/**
 * How a read-only field shows its text. `formatted`: pretty-printed,
 * coloured and foldable. `raw`: exactly the characters of `value`, plain.
 */
export type JsonInputView = 'formatted' | 'raw';

/**
 * `value`/`onChange` are replaced by the string-based `value`/`onValueChange`.
 * `wrap` is fixed to off: colours, folding and indent guides rely on one
 * text line per visual line.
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
  /** Hides the buttons (validation stays). */
  hideActions?: boolean;
  /**
   * Where the icon buttons sit. `floating`: over the editor's top corner.
   * `top` / `bottom`: in a bar above or below the code, which never covers
   * the text.
   * @default 'floating'
   */
  actionsPlacement?: 'floating' | 'top' | 'bottom';
  /**
   * `dark` gives the editor a fixed dark panel in light and dark mode alike,
   * like `CodeBlock`. `auto` follows the theme.
   * @default 'auto'
   */
  appearance?: 'auto' | 'dark';
  /** Shows a line-number column beside the code. @default false */
  lineNumbers?: boolean;
  /**
   * Read-only fields only: which view is shown. `formatted` pretty-prints
   * valid JSON for reading without changing `value`; `raw` shows `value`
   * exactly as given, uncoloured. Use when controlled.
   */
  view?: JsonInputView;
  /** Initial view of a read-only field for uncontrolled use. @default 'formatted' */
  defaultView?: JsonInputView;
  /** Called when the user switches a read-only field between Formatted and Raw. */
  onViewChange?: (view: JsonInputView) => void;
  /**
   * Set to `false` for text that is not strict JSON, such as a payload
   * template with `{{placeholders}}`. The field then shows no status line,
   * error styling or error marker, reports `null` as the error, and has no
   * Format / Minify (they need valid JSON). Colours, folding, indent guides
   * and Copy stay. An explicit `error` still shows the error state.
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

interface ActionButtonProps {
  /** The button's name, shown as its tooltip. */
  label: string;
  icon: React.ReactNode;
  disabled?: boolean;
  onClick: () => void;
}

/** One of the editor's icon buttons. */
function ActionButton({ label, icon, disabled, onClick }: ActionButtonProps) {
  return (
    <Tooltip title={label}>
      <IconButton
        aria-label={label}
        size="sm"
        color="neutral"
        disabled={disabled}
        onClick={onClick}
      >
        {icon}
      </IconButton>
    </Tooltip>
  );
}

interface CodeLineProps {
  text: string;
  /** Placeholder characters of the active folds. */
  foldIds: string;
  /** The line's nesting depth: how many indent guides run beside it. */
  depth: number;
  /** Columns per indent level. */
  step: number;
  /** The line holding the syntax error. */
  error: boolean;
}

/** One coloured line. Memoised so an edit re-colours only the lines it changed. */
const CodeLine = React.memo(function CodeLine({
  text,
  foldIds,
  depth,
  step,
  error,
}: CodeLineProps) {
  const parts: React.ReactNode[] = [];
  tokenizeJsonLine(text).forEach((token, index) => {
    if (token.kind === 'key') {
      // The quotes stay (the text must remain JSON) but are drawn dim, so the
      // name itself stands out.
      const closed = token.text.length > 1 && token.text.endsWith('"');
      parts.push(
        <span key={index} data-token="key">
          <span className="zest-json-input__quote">&quot;</span>
          {token.text.slice(1, closed ? -1 : undefined)}
          {closed ? <span className="zest-json-input__quote">&quot;</span> : null}
        </span>
      );
      return;
    }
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
  return (
    <div className="zest-json-input__line" data-error={error ? '' : undefined}>
      {depth > 0 ? (
        <span
          className="zest-json-input__guides"
          style={{ '--_depth': depth, '--_step': step } as React.CSSProperties}
        />
      ) : null}
      {parts}
    </div>
  );
});

interface GutterLineProps {
  /** Line number in the real text. */
  number: number;
  error: boolean;
}

/** One row of the optional line-number column. */
const GutterLine = React.memo(function GutterLine({ number, error }: GutterLineProps) {
  return (
    <div className="zest-json-input__gutter-line" data-error={error ? '' : undefined}>
      {number}
    </div>
  );
});

interface FoldRowProps {
  /** Index of the display line, for the fold toggle. */
  index: number;
  /** Line number in the real text, for the toggle's name. */
  number: number;
  /** `open`: can be folded; `folded`: holds a fold; undefined: nothing to fold. */
  fold: 'open' | 'folded' | undefined;
  /** The column at which the line's text starts: the arrow sits just before it. */
  indent: number;
}

/**
 * One row of the layer that holds the fold arrows. Every line gets a row so
 * the arrows are placed by the same line layout as the text beneath them.
 */
const FoldRow = React.memo(function FoldRow({ index, number, fold, indent }: FoldRowProps) {
  return (
    <div className="zest-json-input__fold-row">
      {fold ? (
        // Not a tab stop: a long document would put dozens of them before the
        // field. Keyboard users fold with Ctrl+Shift+[ and ] instead.
        <button
          type="button"
          tabIndex={-1}
          className="zest-json-input__fold-toggle"
          style={{ '--_indent': indent } as React.CSSProperties}
          data-line={index}
          aria-expanded={fold === 'open'}
          aria-label={`${fold === 'open' ? 'Collapse' : 'Expand'} line ${number}`}
        >
          <ChevronRightIcon size="0.85em" />
        </button>
      ) : null}
    </div>
  );
});

/**
 * JSON editor field with coloured keys and values, folding, indent guides, coloured keys and values, folding,
 * live validation that names the line and column of the first error, and
 * Format / Minify / Copy buttons. No editor library: it is a `<textarea>`
 * over a coloured copy of its text. It looks the same whether editable or
 * read-only.
 *
 * - **Folding:** the arrow in a block's indentation collapses that object or
 *   array to `{⋯}`; `Ctrl+Shift+[` folds the block at the caret and
 *   `Ctrl+Shift+]` unfolds. Folding is a view: `value`, validation and form
 *   submission always use the full text, and copying a folded block copies
 *   what it hides. Deleting a folded block deletes its content.
 *   The Collapse all button folds every block inside the root, leaving an
 *   outline; pressed again it expands everything.
 * - **Format and Minify** only change whitespace, so large numbers, number
 *   spellings and duplicate keys are never rewritten.
 * - **Copy** copies the whole text of the current view, including what is
 *   folded.
 * - The icon buttons float over the top corner, or sit in a bar above or
 *   below the code with `actionsPlacement="top"` / `"bottom"`.
 *   `appearance="dark"` keeps the editor dark in both themes, and
 *   `lineNumbers` adds a line-number column.
 * - **Read-only fields** are viewers: valid JSON is pretty-printed for
 *   reading, and the Raw toggle shows `value` exactly as given, uncoloured.
 *   They show no "Valid JSON" line, only an error when the text is not JSON.
 *   `value` and the submitted form value are never reformatted.
 *
 * `className` styles the wrapper; other props and the ref go to the
 * `<textarea>`. Read the text from `value` / `onValueChange` (or the
 * submitted form), not from the textarea element: while a block is folded
 * the element holds a placeholder in its place, and a read-only field holds
 * the pretty-printed text.
 *
 * ```tsx
 * <JsonInput aria-label="Payload" defaultValue='{"event":"ping"}' fullWidth />
 *
 * <JsonInput aria-label="Response body" value={body} readOnly fullWidth />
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
    actionsPlacement = 'floating',
    appearance = 'auto',
    lineNumbers = false,
    validate = true,
    view: viewProp,
    defaultView = 'formatted',
    onViewChange,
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
  const foldsRef = React.useRef<HTMLDivElement | null>(null);
  React.useImperativeHandle(ref, () => textareaRef.current as HTMLTextAreaElement);

  const syntaxError = React.useMemo(
    () => (validate ? syntaxErrorOf(value) : null),
    [validate, value]
  );
  const isEmpty = value.trim() === '';
  const statusId = React.useId();
  /** Format, Minify and the formatted view only work on text known to be valid JSON. */
  const canTransform = validate && !isEmpty && !syntaxError;

  // ── Formatted / Raw (read-only fields) ────────────────────────────────
  const [view, setView] = useControllableState<JsonInputView>({
    value: viewProp,
    defaultValue: defaultView,
    onChange: onViewChange,
  });
  const isRaw = Boolean(readOnly) && view === 'raw';
  /**
   * The text the editor shows, before folding. An editable field shows
   * `value`; a read-only one shows it pretty-printed unless Raw is on or the
   * text can't be formatted.
   */
  const source = React.useMemo(
    () => (readOnly && !isRaw && canTransform ? formatJson(value, indent) : value),
    [readOnly, isRaw, canTransform, value, indent]
  );

  // ── Folding ───────────────────────────────────────────────────────────
  // Folds are remembered together with the text they were made for. When the
  // text changes some other way (Format, a new controlled value, a parent
  // that rejected an edit, switching to Raw) they no longer apply and are
  // dropped.
  const [foldState, setFoldState] = React.useState<{ text: string; folds: readonly Fold[] }>({
    text: source,
    folds: NO_FOLDS,
  });
  const folds = foldState.text === source ? foldState.folds : NO_FOLDS;
  const foldIds = React.useMemo(() => folds.map((fold) => fold.id).join(''), [folds]);

  /** What the textarea holds: the text with every folded block replaced by its placeholder. */
  const display = React.useMemo(() => toDisplay(source, folds), [source, folds]);
  const lines = React.useMemo(() => display.split('\n'), [display]);
  /** Shown without colours or fold toggles: the Raw view, or too much text to colour. */
  const plain = isRaw || display.length > HIGHLIGHT_LIMIT;
  const targets = React.useMemo(() => (plain ? NO_TARGETS : foldTargets(lines)), [plain, lines]);
  const { numbers, folded } = React.useMemo(
    () => describeLines(lines, source, folds),
    [lines, source, folds]
  );

  /** Where each line's text starts and how many indent guides it gets. */
  const guides = React.useMemo(() => indentGuides(lines), [lines]);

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
    setFoldState({ text: source, folds: next });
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
      addFold(source, folds, toTextOffset(target[0] + 1, folds), toTextOffset(target[1], folds))
    );
  };
  const unfoldLine = (line: number) => applyFolds(removeFolds(folds, lines[line] ?? ''));
  const toggleLine = (line: number) => (folded.has(line) ? unfoldLine(line) : foldLine(line));
  const toggleAll = () => applyFolds(folds.length > 0 ? NO_FOLDS : foldAll(source));

  // While a block is folded the textarea holds a placeholder in its place,
  // and a read-only field holds the pretty-printed text. A form must still
  // receive the real text, so it is swapped in as the form collects its data
  // (this also covers `new FormData(form)`).
  React.useEffect(() => {
    const textarea = textareaRef.current;
    const form = textarea?.form;
    if (!textarea || !form || display === value) return;
    const submitRealText = (event: FormDataEvent) => {
      if (textarea.name && event.formData.has(textarea.name)) {
        event.formData.set(textarea.name, value);
      }
    };
    form.addEventListener('formdata', submitRealText);
    return () => form.removeEventListener('formdata', submitRealText);
  }, [display, value]);

  // ── Status announcement ───────────────────────────────────────────────
  // The visible status changes on every keystroke; announcing each change
  // would flood a screen reader, so a separate live region repeats the result
  // only once typing has paused.
  // A read-only field is not being typed into, so it has nothing to confirm:
  // it only speaks up when its text is not valid JSON.
  const statusText = syntaxError
    ? describeError(syntaxError)
    : isEmpty || !validate || readOnly
      ? ''
      : 'Valid JSON';
  /** An editable field keeps the line reserved so typing doesn't move the layout. */
  const showStatus = validate && (!readOnly || syntaxError !== null);
  const [announcement, setAnnouncement] = React.useState('');
  React.useEffect(() => {
    const timer = setTimeout(() => setAnnouncement(statusText), ANNOUNCE_DELAY_MS);
    return () => clearTimeout(timer);
  }, [statusText]);

  // ── Scrolling ─────────────────────────────────────────────────────────
  /** The textarea is the scroller; the layers around it follow. */
  const syncScroll = React.useCallback(() => {
    const textarea = textareaRef.current;
    if (!textarea) return;
    if (highlightRef.current) {
      highlightRef.current.scrollTop = textarea.scrollTop;
      highlightRef.current.scrollLeft = textarea.scrollLeft;
    }
    if (gutterRef.current) gutterRef.current.scrollTop = textarea.scrollTop;
    if (foldsRef.current) foldsRef.current.scrollTop = textarea.scrollTop;
    const editor = editorRef.current;
    if (!editor) return;
    // The fold arrows are positioned across, not scrolled: see the CSS.
    editor.style.setProperty('--_scroll-x', `${textarea.scrollLeft}px`);
    // Keeps the floating buttons and the arrows clear of classic
    // (space-taking) scrollbars.
    editor.style.setProperty('--_scrollbar', `${textarea.offsetWidth - textarea.clientWidth}px`);
    editor.style.setProperty(
      '--_scrollbar-x',
      `${textarea.offsetHeight - textarea.clientHeight}px`
    );
    // The buttons float over the ends of the first lines. A textarea can't be
    // scrolled past the end of its text, so once it is scrolled sideways they
    // step aside (see the CSS) instead of covering text for good.
    editor.toggleAttribute('data-scrolled-x', textarea.scrollLeft > 0);
  }, []);
  // Safety net for changes that move the scroll position without the user
  // scrolling (Format, folding, Raw, a new controlled value).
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
    const next = fromDisplay(nextDisplay, source, folds);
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
      source.slice(toTextOffset(selectionStart, folds), toTextOffset(selectionEnd, folds))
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

  // ── Copy ──────────────────────────────────────────────────────────────
  const [copied, setCopied] = React.useState(false);
  const copiedTimer = React.useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  // Drop a pending "Copied" reset on unmount.
  React.useEffect(() => () => clearTimeout(copiedTimer.current), []);
  /** Copies the whole text of the current view, folded blocks included. */
  const copyAll = async () => {
    try {
      await navigator.clipboard.writeText(source);
      setCopied(true);
      clearTimeout(copiedTimer.current);
      copiedTimer.current = setTimeout(() => setCopied(false), COPIED_RESET_MS);
    } catch {
      /* clipboard unavailable */
    }
  };

  // ── Buttons ───────────────────────────────────────────────────────────
  const showActions = !hideActions && !disabled;
  const canFold = folds.length > 0 || targets.size > 0;
  const iconProps = { size: '1.25em', strokeWidth: 2.2, 'aria-hidden': true } as const;
  // Format and Minify rewrite the text: only for an editable field whose
  // text is checked to be valid JSON.
  const transformButtons =
    validate && !readOnly ? (
      <>
        <ActionButton
          label="Format"
          icon={<Braces {...iconProps} />}
          disabled={!canTransform}
          onClick={() => setValue(formatJson(value, indent))}
        />
        <ActionButton
          label="Minify"
          icon={<ChevronsRightLeft {...iconProps} />}
          disabled={!canTransform}
          onClick={() => setValue(minifyJson(value))}
        />
      </>
    ) : null;
  const foldAllButton = (
    <ActionButton
      label={folds.length > 0 ? 'Expand all' : 'Collapse all'}
      icon={
        folds.length > 0 ? <ChevronsUpDown {...iconProps} /> : <ChevronsDownUp {...iconProps} />
      }
      disabled={!canFold}
      onClick={toggleAll}
    />
  );
  const copyButton = (
    <ActionButton
      label={copied ? 'Copied' : 'Copy'}
      icon={copied ? <CheckIcon size="1.25em" /> : <CopyIcon size="1.25em" />}
      disabled={value === ''}
      onClick={copyAll}
    />
  );
  const rawToggle = readOnly ? (
    <Tooltip title="Raw">
      <Toggle
        aria-label="Raw"
        size="sm"
        className="zest-json-input__raw"
        pressed={isRaw}
        onPressedChange={(pressed) => setView(pressed ? 'raw' : 'formatted')}
      >
        <Text size={16} strokeWidth={2.2} aria-hidden />
      </Toggle>
    </Tooltip>
  ) : null;
  // The same buttons either float over the corner or sit in a bar.
  const actions = showActions ? (
    <div
      className={
        actionsPlacement === 'floating' ? 'zest-json-input__actions' : 'zest-json-input__toolbar'
      }
    >
      {transformButtons}
      {foldAllButton}
      {copyButton}
      {rawToggle}
    </div>
  ) : null;
  const describedIds = [describedBy, showStatus ? statusId : undefined].filter(Boolean).join(' ');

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
      data-appearance={appearance === 'dark' ? 'dark' : undefined}
    >
      <div ref={editorRef} className="zest-json-input__editor">
        {actionsPlacement === 'top' ? actions : null}
        <div className="zest-json-input__body">
          {lineNumbers ? (
            <div ref={gutterRef} className="zest-json-input__gutter" aria-hidden>
              {lines.map((_, index) => (
                <GutterLine
                  key={index}
                  number={numbers[index] ?? index + 1}
                  error={errorAt?.line === index}
                />
              ))}
            </div>
          ) : null}
          <div className="zest-json-input__code">
            <div ref={highlightRef} className="zest-json-input__highlight" aria-hidden>
              {plain ? (
                <div className="zest-json-input__line">{display}</div>
              ) : (
                lines.map((line, index) => (
                  <CodeLine
                    key={index}
                    text={line}
                    foldIds={foldIds}
                    depth={guides.depths[index] ?? 0}
                    step={guides.step}
                    error={errorAt?.line === index}
                  />
                ))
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
            {/* After the textarea, so the arrows are on top of it and clickable. */}
            {plain ? null : (
              <div
                ref={foldsRef}
                className="zest-json-input__folds"
                // Keeps focus (and the caret) in the textarea when an arrow is clicked.
                onMouseDown={(event) => event.preventDefault()}
                onClick={(event) => {
                  const toggle = (event.target as Element).closest<HTMLElement>(
                    'button[data-line]'
                  );
                  if (toggle) toggleLine(Number(toggle.dataset.line));
                }}
              >
                {lines.map((_, index) => (
                  <FoldRow
                    key={index}
                    index={index}
                    number={numbers[index] ?? index + 1}
                    fold={folded.has(index) ? 'folded' : targets.has(index) ? 'open' : undefined}
                    indent={guides.indents[index] ?? 0}
                  />
                ))}
              </div>
            )}
          </div>
        </div>
        {actionsPlacement === 'top' ? null : actions}
      </div>

      {showStatus ? (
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
