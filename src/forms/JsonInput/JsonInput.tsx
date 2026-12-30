import * as React from 'react';
import { CheckCircleIcon, ErrorCircleIcon } from '../../icons';
import { Button } from '../../actions/Button/Button';
import { Segmented } from '../../actions/Segmented/Segmented';
import { cx, useControllableState } from '../../utils';
import { Textarea, type TextareaProps } from '../Textarea/Textarea';
import {
  formatJson,
  minifyJson,
  parseJsonTree,
  tokenizeJsonLine,
  validateJson,
  type JsonSyntaxError,
} from './json';
import { containerPaths, JsonTree } from './JsonTree';
import '../../base.css';
import './JsonInput.css';

/** How long typing must pause before the validation result is announced. */
const ANNOUNCE_DELAY_MS = 1000;

/** Above this many characters the text is shown uncoloured to keep typing fast. */
const HIGHLIGHT_LIMIT = 200_000;

export type JsonInputView = 'code' | 'tree';

/**
 * `value`/`onChange` are replaced by the string-based `value`/`onValueChange`.
 * `wrap` is fixed to off: line numbers and colours rely on one text line per
 * visual line.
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
   * syntax error — `null` when the text is valid JSON or empty.
   */
  onValueChange?: (value: string, error: JsonSyntaxError | null) => void;
  /** Indentation used by Format: spaces per level, or a string such as `'\t'`. @default 2 */
  indent?: number | string;
  /** Hides the Format and Minify buttons (validation stays). */
  hideActions?: boolean;
  /** Removes the Code | Tree switch and the tree view. */
  hideTree?: boolean;
  /** View shown first. `'tree'` suits read-only payloads. @default 'code' */
  defaultView?: JsonInputView;
}

/** Empty (or whitespace-only) text is "nothing entered", not a syntax error. */
function syntaxErrorOf(text: string): JsonSyntaxError | null {
  return text.trim() === '' ? null : validateJson(text);
}

function describeError(error: JsonSyntaxError): string {
  return `Line ${error.line}, column ${error.column}: ${error.message}`;
}

/** One coloured line. Memoised so an edit re-colours only the lines it changed. */
const CodeLine = React.memo(function CodeLine({ text }: { text: string }) {
  return (
    <div className="zest-json-input__line">
      {tokenizeJsonLine(text).map((token, index) =>
        token.kind === 'text' ? (
          token.text
        ) : (
          <span key={index} data-token={token.kind}>
            {token.text}
          </span>
        )
      )}
    </div>
  );
});

/**
 * JSON text field with line numbers, coloured keys and values, live
 * validation that names the line and column of the first error, Format and
 * Minify, and a read-only tree view where objects and arrays collapse. No
 * editor library: it is a `<textarea>` under a coloured copy of its text.
 *
 * Format and Minify only change whitespace, so large numbers, number
 * spellings and duplicate keys are never rewritten; the tree shows them as
 * written too. `className` styles the wrapper; other props and the ref go to
 * the `<textarea>`.
 *
 * ```tsx
 * <JsonInput aria-label="Payload" defaultValue='{"event":"ping"}' fullWidth />
 *
 * <FormField name="headers">
 *   <Label>Custom headers</Label>
 *   <JsonInput value={text} onValueChange={(next, error) => { setText(next); setError(error); }} />
 * </FormField>
 *
 * // Read-only payload viewer
 * <JsonInput aria-label="Delivery payload" value={payload} readOnly defaultView="tree" />
 * ```
 */
export const JsonInput = React.forwardRef<HTMLTextAreaElement, JsonInputProps>(function JsonInput(
  {
    value: valueProp,
    defaultValue = '',
    onValueChange,
    indent = 2,
    hideActions = false,
    hideTree = false,
    defaultView = 'code',
    size = 'md',
    error,
    fullWidth,
    disabled,
    readOnly,
    rows = 8,
    className,
    style,
    onScroll,
    'aria-describedby': describedBy,
    ...props
  },
  ref
) {
  const [value, setValue] = useControllableState<string>({
    value: valueProp,
    defaultValue,
    onChange: (next) => onValueChange?.(next, syntaxErrorOf(next)),
  });

  const textareaRef = React.useRef<HTMLTextAreaElement | null>(null);
  const highlightRef = React.useRef<HTMLDivElement | null>(null);
  const gutterRef = React.useRef<HTMLDivElement | null>(null);
  React.useImperativeHandle(ref, () => textareaRef.current as HTMLTextAreaElement);

  const syntaxError = React.useMemo(() => syntaxErrorOf(value), [value]);
  const isEmpty = value.trim() === '';
  const statusId = React.useId();

  const [viewState, setViewState] = React.useState<JsonInputView>(defaultView);
  const view: JsonInputView = hideTree ? 'code' : viewState;
  const [collapsed, setCollapsed] = React.useState<ReadonlySet<string>>(() => new Set());
  // Only built while the tree is on screen, so typing never pays for it.
  const tree = React.useMemo(
    () => (view === 'tree' && !syntaxError ? parseJsonTree(value) : null),
    [view, syntaxError, value]
  );

  const lines = React.useMemo(() => value.split('\n'), [value]);

  // The visible status changes on every keystroke; announcing each change
  // would flood a screen reader, so a separate live region repeats the result
  // only once typing has paused.
  const statusText = syntaxError ? describeError(syntaxError) : isEmpty ? '' : 'Valid JSON';
  const [announcement, setAnnouncement] = React.useState('');
  React.useEffect(() => {
    const timer = setTimeout(() => setAnnouncement(statusText), ANNOUNCE_DELAY_MS);
    return () => clearTimeout(timer);
  }, [statusText]);

  /** The textarea is the scroller; the colour layer and gutter follow it. */
  const syncScroll = React.useCallback(() => {
    const textarea = textareaRef.current;
    if (!textarea) return;
    if (highlightRef.current) {
      highlightRef.current.scrollTop = textarea.scrollTop;
      highlightRef.current.scrollLeft = textarea.scrollLeft;
    }
    if (gutterRef.current) gutterRef.current.scrollTop = textarea.scrollTop;
  }, []);
  // Safety net for changes that move the scroll position without the user
  // scrolling (Format, a new controlled value, returning from the tree).
  React.useEffect(syncScroll, [syncScroll, value, view]);

  /** Moves the caret to the error and brings its line into view. */
  const jumpToError = React.useCallback(() => {
    const textarea = textareaRef.current;
    // Re-validate the DOM value: the browser normalises line breaks, so its
    // offsets can differ from a controlled value that contains \r\n.
    const found = textarea ? syntaxErrorOf(textarea.value) : null;
    if (!textarea || !found) return;
    textarea.focus();
    textarea.setSelectionRange(found.offset, Math.min(found.offset + 1, textarea.value.length));
    // Setting a selection doesn't scroll a focused textarea; centre the line.
    const lineHeight = parseFloat(getComputedStyle(textarea).lineHeight);
    if (Number.isFinite(lineHeight)) {
      textarea.scrollTop = Math.max(0, (found.line - 1) * lineHeight - textarea.clientHeight / 2);
    }
  }, []);

  // From the tree the editor is hidden: switch back first, then jump once it
  // is on screen again.
  const jumpPending = React.useRef(false);
  React.useEffect(() => {
    if (view === 'code' && jumpPending.current) {
      jumpPending.current = false;
      jumpToError();
    }
  }, [view, jumpToError]);
  const goToError = () => {
    if (view === 'code') jumpToError();
    else {
      jumpPending.current = true;
      setViewState('code');
    }
  };

  const toggleNode = (path: string) =>
    setCollapsed((current) => {
      const next = new Set(current);
      if (!next.delete(path)) next.add(path);
      return next;
    });

  const canTransform = !disabled && !readOnly && !isEmpty && !syntaxError;
  const hasTree = !isEmpty && !syntaxError;
  const showToolbar = !hideTree || !hideActions;
  const errorLine = syntaxError?.line;

  return (
    <div
      className={cx('zest-json-input', className)}
      style={
        {
          '--_rows': rows,
          '--_digits': String(lines.length).length,
          ...style,
        } as React.CSSProperties
      }
      data-size={size}
      data-view={view}
      data-invalid={syntaxError ? '' : undefined}
      data-error={error || syntaxError ? '' : undefined}
      data-full-width={fullWidth ? '' : undefined}
      data-disabled={disabled ? '' : undefined}
    >
      {showToolbar ? (
        <div className="zest-json-input__toolbar">
          {hideTree ? null : (
            <Segmented
              aria-label="View"
              size="sm"
              variant="soft"
              value={view}
              onValueChange={(next) => setViewState(next as JsonInputView)}
              options={[
                { value: 'code', label: 'Code' },
                // Nothing to outline until the text is valid JSON.
                { value: 'tree', label: 'Tree', disabled: !hasTree && view !== 'tree' },
              ]}
            />
          )}
          {view === 'tree' ? (
            <div className="zest-json-input__actions">
              <Button
                size="sm"
                variant="ghost"
                color="neutral"
                disabled={!tree}
                onClick={() => setCollapsed(new Set())}
              >
                Expand all
              </Button>
              <Button
                size="sm"
                variant="ghost"
                color="neutral"
                disabled={!tree}
                onClick={() => tree && setCollapsed(new Set(containerPaths(tree)))}
              >
                Collapse all
              </Button>
            </div>
          ) : hideActions ? null : (
            <div className="zest-json-input__actions">
              <Button
                size="sm"
                variant="ghost"
                color="neutral"
                disabled={!canTransform}
                onClick={() => setValue(formatJson(value, indent))}
              >
                Format
              </Button>
              <Button
                size="sm"
                variant="ghost"
                color="neutral"
                disabled={!canTransform}
                onClick={() => setValue(minifyJson(value))}
              >
                Minify
              </Button>
            </div>
          )}
        </div>
      ) : null}

      {/* Stays mounted (hidden) in the tree view so the field still submits
          with its form and keeps its label. */}
      <div className="zest-json-input__editor" hidden={view !== 'code'}>
        <div ref={gutterRef} className="zest-json-input__gutter" aria-hidden>
          {lines.map((_, index) =>
            index + 1 === errorLine ? (
              <span key={index} className="zest-json-input__gutter-error">
                {`${index + 1}\n`}
              </span>
            ) : (
              `${index + 1}\n`
            )
          )}
        </div>
        <div className="zest-json-input__code">
          <div ref={highlightRef} className="zest-json-input__highlight" aria-hidden>
            {value.length > HIGHLIGHT_LIMIT ? (
              <div className="zest-json-input__line">{value}</div>
            ) : (
              lines.map((line, index) => <CodeLine key={index} text={line} />)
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
            aria-describedby={describedBy ? `${describedBy} ${statusId}` : statusId}
            value={value}
            onChange={(event) => setValue(event.target.value)}
            onScroll={(event) => {
              syncScroll();
              onScroll?.(event);
            }}
          />
        </div>
      </div>

      {view === 'tree' ? (
        // Focusable so the scrollable region can be scrolled from the keyboard.
        <div className="zest-json-input__tree" role="group" aria-label="JSON tree" tabIndex={0}>
          {tree ? (
            <JsonTree root={tree} collapsed={collapsed} onToggle={toggleNode} />
          ) : (
            <p className="zest-json-input__tree-empty">
              {isEmpty
                ? 'Nothing to show yet. Enter JSON in the Code view.'
                : 'Fix the syntax error in the Code view to see the tree.'}
            </p>
          )}
        </div>
      ) : null}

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
      <span role="status" className="zest-visually-hidden">
        {announcement}
      </span>
    </div>
  );
});
