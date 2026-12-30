import * as React from 'react';
import { CheckCircleIcon, ErrorCircleIcon } from '../../icons';
import { Button } from '../../actions/Button/Button';
import { cx, useControllableState } from '../../utils';
import { Textarea, type TextareaProps } from '../Textarea/Textarea';
import { formatJson, minifyJson, validateJson, type JsonSyntaxError } from './json';
import '../../base.css';
import './JsonInput.css';

/** How long typing must pause before the validation result is announced. */
const ANNOUNCE_DELAY_MS = 1000;

/** `value`/`onChange` are replaced by the string-based `value`/`onValueChange`. */
export interface JsonInputProps extends Omit<TextareaProps, 'value' | 'defaultValue' | 'onChange'> {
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
}

/** Empty (or whitespace-only) text is "nothing entered", not a syntax error. */
function syntaxErrorOf(text: string): JsonSyntaxError | null {
  return text.trim() === '' ? null : validateJson(text);
}

function describeError(error: JsonSyntaxError): string {
  return `Line ${error.line}, column ${error.column}: ${error.message}`;
}

/**
 * JSON text field: a monospace `Textarea` with live validation that names the
 * line and column of the first error, plus Format and Minify buttons. No
 * editor library — for syntax highlighting or folding, embed a code editor.
 *
 * Format and Minify only change whitespace, so large numbers, number
 * spellings and duplicate keys are never rewritten. `className` styles the
 * wrapper; other props and the ref go to the `<textarea>`.
 *
 * ```tsx
 * <JsonInput aria-label="Payload" defaultValue='{"event":"ping"}' fullWidth />
 *
 * <FormField name="headers">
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
    size = 'md',
    error,
    fullWidth,
    disabled,
    readOnly,
    rows = 8,
    className,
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
  React.useImperativeHandle(ref, () => textareaRef.current as HTMLTextAreaElement);

  const syntaxError = React.useMemo(() => syntaxErrorOf(value), [value]);
  const isEmpty = value.trim() === '';
  const statusId = React.useId();

  // The visible status changes on every keystroke; announcing each change
  // would flood a screen reader, so a separate live region repeats the result
  // only once typing has paused.
  const statusText = syntaxError ? describeError(syntaxError) : isEmpty ? '' : 'Valid JSON';
  const [announcement, setAnnouncement] = React.useState('');
  React.useEffect(() => {
    const timer = setTimeout(() => setAnnouncement(statusText), ANNOUNCE_DELAY_MS);
    return () => clearTimeout(timer);
  }, [statusText]);

  /** Moves the caret to the error and brings its line into view. */
  const goToError = () => {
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
  };

  const canTransform = !disabled && !readOnly && !isEmpty && !syntaxError;

  return (
    <div
      className={cx('zest-json-input', className)}
      data-size={size}
      data-invalid={syntaxError ? '' : undefined}
      data-full-width={fullWidth ? '' : undefined}
      data-disabled={disabled ? '' : undefined}
    >
      <Textarea
        ref={textareaRef}
        className="zest-json-input__control"
        size={size}
        rows={rows}
        fullWidth
        // Code, not prose: no spelling or casing help, and no soft wrapping so
        // an on-screen line is the line the error message names.
        spellCheck={false}
        autoCapitalize="off"
        autoCorrect="off"
        autoComplete="off"
        wrap="off"
        {...props}
        disabled={disabled}
        readOnly={readOnly}
        error={Boolean(error) || syntaxError !== null}
        aria-describedby={describedBy ? `${describedBy} ${statusId}` : statusId}
        value={value}
        onChange={(event) => setValue(event.target.value)}
      />
      <div className="zest-json-input__footer">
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
        {hideActions ? null : (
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
      <span role="status" className="zest-visually-hidden">
        {announcement}
      </span>
    </div>
  );
});
