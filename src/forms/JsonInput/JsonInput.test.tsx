import * as React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { axe } from 'vitest-axe';
import { FormField, HelperText, Label } from '../FormField/FormField';
import { JsonInput } from './JsonInput';
import { formatJson } from './json';

const field = () => screen.getByRole<HTMLTextAreaElement>('textbox', { name: 'Payload' });
const format = () => screen.getByRole('button', { name: 'Format' });
const minify = () => screen.getByRole('button', { name: 'Minify' });
/** The line numbers shown with `lineNumbers`, top to bottom. */
const lineNumbers = () =>
  [...document.querySelectorAll('.zest-json-input__gutter-line')].map((el) => el.textContent);
/** The line tinted as holding the syntax error. */
const errorLine = () => document.querySelector('.zest-json-input__line[data-error]');

describe('JsonInput', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('renders a code-style textarea: no wrapping, spellcheck or autocorrect', () => {
    render(<JsonInput aria-label="Payload" />);
    const textarea = field();
    expect(textarea.tagName).toBe('TEXTAREA');
    expect(textarea).toHaveClass('zest-textarea', 'zest-json-input__control');
    expect(textarea).toHaveAttribute('rows', '8');
    expect(textarea).toHaveAttribute('wrap', 'off');
    expect(textarea).toHaveAttribute('spellcheck', 'false');
    expect(textarea).toHaveAttribute('autocapitalize', 'off');
  });

  it('treats an empty field as neither valid nor invalid', () => {
    render(<JsonInput aria-label="Payload" defaultValue={'  \n'} />);
    expect(field()).not.toHaveAttribute('aria-invalid');
    expect(screen.queryByText('Valid JSON')).not.toBeInTheDocument();
    expect(format()).toBeDisabled();
    expect(minify()).toBeDisabled();
  });

  it('confirms valid JSON and enables the actions', () => {
    render(<JsonInput aria-label="Payload" defaultValue='{"event":"ping"}' />);
    expect(screen.getByText('Valid JSON')).toBeInTheDocument();
    expect(field()).not.toHaveAttribute('aria-invalid');
    expect(field()).toHaveAccessibleDescription('Valid JSON');
    expect(format()).toBeEnabled();
    expect(minify()).toBeEnabled();
  });

  it('names the line and column of a syntax error and marks the field invalid', () => {
    render(<JsonInput aria-label="Payload" defaultValue={'{\n  "a": 1,\n  "b": [1, 2,]\n}'} />);
    const message = 'Line 3, column 13: Trailing commas are not allowed';
    expect(screen.getByRole('button', { name: message })).toBeInTheDocument();
    expect(field()).toHaveAttribute('aria-invalid', 'true');
    expect(field()).toHaveAccessibleDescription(message);
    expect(field().closest('.zest-json-input')).toHaveAttribute('data-invalid');
    expect(format()).toBeDisabled();
    expect(minify()).toBeDisabled();
  });

  it('validates live as the user types', async () => {
    const onValueChange = vi.fn();
    render(<JsonInput aria-label="Payload" onValueChange={onValueChange} />);
    // `{{` and `[[` are user-event's escapes for literal braces and brackets.
    await userEvent.type(field(), '{{"a":');
    expect(
      screen.getByText('Line 1, column 6: Unexpected end of JSON; expected a value')
    ).toBeInTheDocument();
    expect(onValueChange).toHaveBeenLastCalledWith(
      '{"a":',
      expect.objectContaining({ line: 1, column: 6, offset: 5 })
    );

    await userEvent.type(field(), '1}');
    expect(screen.getByText('Valid JSON')).toBeInTheDocument();
    expect(field()).not.toHaveAttribute('aria-invalid');
    expect(onValueChange).toHaveBeenLastCalledWith('{"a":1}', null);
  });

  it('Format pretty-prints with the configured indent', async () => {
    const onValueChange = vi.fn();
    const { rerender } = render(
      <JsonInput aria-label="Payload" defaultValue='{"a":[1,2]}' onValueChange={onValueChange} />
    );
    await userEvent.click(format());
    expect(field()).toHaveValue('{\n  "a": [\n    1,\n    2\n  ]\n}');
    expect(onValueChange).toHaveBeenLastCalledWith('{\n  "a": [\n    1,\n    2\n  ]\n}', null);

    rerender(<JsonInput aria-label="Payload" indent={'\t'} />);
    await userEvent.click(format());
    expect(field()).toHaveValue('{\n\t"a": [\n\t\t1,\n\t\t2\n\t]\n}');
  });

  it('Minify removes the whitespace', async () => {
    render(<JsonInput aria-label="Payload" defaultValue={'{\n  "a": [1, 2]\n}'} />);
    await userEvent.click(minify());
    expect(field()).toHaveValue('{"a":[1,2]}');
  });

  it('Format and Minify never rewrite values', async () => {
    const text = '{"id":12345678901234567890,"rate":1.0}';
    render(<JsonInput aria-label="Payload" defaultValue={text} />);
    await userEvent.click(format());
    expect(field()).toHaveValue('{\n  "id": 12345678901234567890,\n  "rate": 1.0\n}');
    await userEvent.click(minify());
    expect(field()).toHaveValue(text);
  });

  it('is controllable: the text only changes when the parent passes a new value', async () => {
    const onValueChange = vi.fn();
    const { rerender } = render(
      <JsonInput aria-label="Payload" value="[1]" onValueChange={onValueChange} />
    );
    await userEvent.type(field(), ',');
    expect(onValueChange).toHaveBeenLastCalledWith('[1],', expect.objectContaining({ line: 1 }));
    expect(field()).toHaveValue('[1]');

    rerender(<JsonInput aria-label="Payload" value="[1, 2" onValueChange={onValueChange} />);
    expect(field()).toHaveValue('[1, 2');
    expect(
      screen.getByText('Line 1, column 6: Array is missing its closing "]"')
    ).toBeInTheDocument();
  });

  it('moves the caret to the error when the message is clicked', async () => {
    const text = '{\n  "a": 1\n  "b": 2\n}';
    render(<JsonInput aria-label="Payload" defaultValue={text} />);
    await userEvent.click(screen.getByRole('button', { name: /^Line 3, column 3: Expected/ }));
    expect(field()).toHaveFocus();
    expect(field().selectionStart).toBe(text.indexOf('"b"'));
    expect(field().selectionEnd).toBe(text.indexOf('"b"') + 1);
  });

  it('announces the result only after typing pauses', () => {
    vi.useFakeTimers();
    render(<JsonInput aria-label="Payload" />);
    const live = screen.getByRole('status');
    fireEvent.change(field(), { target: { value: '[1,' } });
    fireEvent.change(field(), { target: { value: '[1,]' } });
    expect(live).toBeEmptyDOMElement();
    act(() => {
      vi.advanceTimersByTime(1000);
    });
    expect(live).toHaveTextContent('Line 1, column 3: Trailing commas are not allowed');
    fireEvent.change(field(), { target: { value: '[1]' } });
    act(() => {
      vi.advanceTimersByTime(1000);
    });
    expect(live).toHaveTextContent('Valid JSON');
  });

  it('hides the actions on request but keeps validating', () => {
    render(<JsonInput aria-label="Payload" defaultValue="[1" hideActions />);
    expect(screen.queryByRole('button', { name: 'Format' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Minify' })).not.toBeInTheDocument();
    expect(
      screen.getByText('Line 1, column 3: Array is missing its closing "]"')
    ).toBeInTheDocument();
  });

  it('has no Format or Minify when the field cannot be edited', () => {
    const { rerender } = render(<JsonInput aria-label="Payload" defaultValue="[1]" disabled />);
    expect(field()).toBeDisabled();
    expect(screen.queryByRole('button', { name: 'Format' })).not.toBeInTheDocument();
    expect(field().closest('.zest-json-input')).toHaveAttribute('data-disabled');

    rerender(<JsonInput aria-label="Payload" defaultValue="[1]" readOnly />);
    expect(field()).toHaveAttribute('readonly');
    expect(screen.queryByRole('button', { name: 'Format' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Minify' })).not.toBeInTheDocument();
  });

  describe('validate={false}', () => {
    const template = '{\n  "user": {{user.id}},\n  "tags": [\n    {{tags}}\n  ]\n}';

    it('shows no status, error styling or error marker for text that is not JSON', () => {
      render(<JsonInput aria-label="Payload" defaultValue={template} validate={false} />);
      expect(field()).not.toHaveAttribute('aria-invalid');
      expect(field()).not.toHaveAttribute('aria-describedby');
      expect(document.querySelector('.zest-json-input__status')).toBeNull();
      expect(errorLine()).toBeNull();
      const wrapper = field().closest('.zest-json-input');
      expect(wrapper).not.toHaveAttribute('data-invalid');
      expect(wrapper).not.toHaveAttribute('data-error');
    });

    it('does not confirm valid JSON either', () => {
      render(<JsonInput aria-label="Payload" defaultValue="{}" validate={false} />);
      expect(screen.queryByText('Valid JSON')).not.toBeInTheDocument();
    });

    it('reports no error to onValueChange', async () => {
      const onValueChange = vi.fn();
      render(<JsonInput aria-label="Payload" validate={false} onValueChange={onValueChange} />);
      await userEvent.type(field(), '[[1,');
      expect(onValueChange).toHaveBeenLastCalledWith('[1,', null);
    });

    it('announces nothing to screen readers', () => {
      vi.useFakeTimers();
      render(<JsonInput aria-label="Payload" defaultValue={template} validate={false} />);
      act(() => {
        vi.advanceTimersByTime(1000);
      });
      expect(screen.getByRole('status')).toBeEmptyDOMElement();
    });

    it('has no Format or Minify, which need valid JSON', () => {
      render(<JsonInput aria-label="Payload" defaultValue="{}" validate={false} />);
      expect(screen.queryByRole('button', { name: 'Format' })).not.toBeInTheDocument();
      expect(screen.queryByRole('button', { name: 'Minify' })).not.toBeInTheDocument();
    });

    it('keeps line numbers, colours and folding', async () => {
      render(
        <JsonInput aria-label="Payload" defaultValue={template} validate={false} lineNumbers />
      );
      expect(lineNumbers()).toEqual(['1', '2', '3', '4', '5', '6']);
      expect(
        document.querySelector('.zest-json-input__highlight [data-token="key"]')
      ).toHaveTextContent('"user"');
      await userEvent.click(screen.getByRole('button', { name: 'Collapse line 3' }));
      expect(lineNumbers()).toEqual(['1', '2', '3', '6']);
    });

    it('still shows an explicit error and keeps a consumer description', () => {
      render(
        <>
          <JsonInput aria-label="Payload" validate={false} error aria-describedby="hint" />
          <span id="hint">Rejected by the server</span>
        </>
      );
      expect(field()).toHaveAttribute('aria-invalid', 'true');
      expect(field()).toHaveAccessibleDescription('Rejected by the server');
      expect(field().closest('.zest-json-input')).toHaveAttribute('data-error');
    });

    it('starts validating when turned back on', () => {
      const { rerender } = render(
        <JsonInput aria-label="Payload" defaultValue="[1,]" validate={false} />
      );
      rerender(<JsonInput aria-label="Payload" defaultValue="[1,]" validate />);
      expect(
        screen.getByText('Line 1, column 3: Trailing commas are not allowed')
      ).toBeInTheDocument();
      expect(field()).toHaveAttribute('aria-invalid', 'true');
    });
  });

  it('shows the error state for an external error on valid JSON', () => {
    render(<JsonInput aria-label="Payload" defaultValue="{}" error />);
    expect(field()).toHaveAttribute('aria-invalid', 'true');
    expect(screen.getByText('Valid JSON')).toBeInTheDocument();
    expect(format()).toBeEnabled();
  });

  it('puts className, size and fullWidth on the wrapper and the ref on the textarea', () => {
    const ref = React.createRef<HTMLTextAreaElement>();
    render(
      <JsonInput ref={ref} aria-label="Payload" className="mine" size="sm" fullWidth rows={4} />
    );
    const wrapper = field().closest('.zest-json-input');
    expect(ref.current).toBe(field());
    expect(wrapper).toHaveClass('mine');
    expect(wrapper).toHaveAttribute('data-size', 'sm');
    expect(wrapper).toHaveAttribute('data-full-width');
    expect(field()).toHaveAttribute('data-size', 'sm');
    expect(field()).toHaveAttribute('rows', '4');
  });

  it('shows no line numbers unless asked', () => {
    render(<JsonInput aria-label="Payload" defaultValue={'{\n  "a": 1\n}'} />);
    expect(document.querySelector('.zest-json-input__gutter')).toBeNull();
    expect(lineNumbers()).toEqual([]);
  });

  it('lineNumbers: numbers every line and marks the number of the error line', async () => {
    render(
      <JsonInput
        aria-label="Payload"
        defaultValue={'{\n  "a": 1,\n  "b": [1, 2,]\n}'}
        lineNumbers
      />
    );
    expect(lineNumbers()).toEqual(['1', '2', '3', '4']);
    const marked = document.querySelectorAll('.zest-json-input__gutter-line[data-error]');
    expect(marked).toHaveLength(1);
    expect(marked[0]).toHaveTextContent('3');
    // The numbers repeat what the text already says: hidden from screen readers.
    expect(document.querySelector('.zest-json-input__gutter')).toHaveAttribute('aria-hidden');

    await userEvent.type(field(), '{Enter}');
    expect(lineNumbers()).toEqual(['1', '2', '3', '4', '5']);
  });

  it('tints the line with the error, with or without line numbers', async () => {
    render(<JsonInput aria-label="Payload" defaultValue={'{\n  "a": 1,\n  "b": [1, 2,]\n}'} />);
    expect(document.querySelectorAll('.zest-json-input__line[data-error]')).toHaveLength(1);
    expect(errorLine()).toHaveTextContent('"b": [1, 2,]');
    await userEvent.clear(field());
    expect(errorLine()).toBeNull();
  });

  it('draws the quotes of a key apart from its name, so they can be dimmed', () => {
    render(<JsonInput aria-label="Payload" defaultValue={'{\n  "name": "x",\n  "half'} />);
    const [key] = document.querySelectorAll('.zest-json-input__highlight [data-token="key"]');
    expect(key).toHaveTextContent('"name"');
    expect(key?.querySelectorAll('.zest-json-input__quote')).toHaveLength(2);
    // The layer still mirrors the textarea character for character.
    const layer = [...document.querySelectorAll('.zest-json-input__line')]
      .map((el) => el.textContent)
      .join('\n');
    expect(layer).toBe(field().value);
  });

  it('draws an indent guide per nesting level', () => {
    render(
      <JsonInput
        aria-label="Payload"
        defaultValue={'{\n  "a": {\n    "b": [\n      1\n    ]\n  }\n}'}
      />
    );
    const depths = [...document.querySelectorAll('.zest-json-input__line')].map((line) =>
      line
        .querySelector<HTMLElement>('.zest-json-input__guides')
        ?.style.getPropertyValue('--_depth')
    );
    expect(depths).toEqual([undefined, '1', '2', '3', '2', '1', undefined]);
  });

  it('puts each fold arrow at the indentation of its line', () => {
    render(
      <JsonInput
        aria-label="Payload"
        defaultValue={'{\n  "a": {\n    "b": [\n      1\n    ]\n  }\n}'}
      />
    );
    const indentOfArrow = (line: number) =>
      screen
        .getByRole('button', { name: `Collapse line ${line}` })
        .style.getPropertyValue('--_indent');
    expect([1, 2, 3].map(indentOfArrow)).toEqual(['0', '2', '4']);
    // One arrow row per line, so the arrows line up with the text.
    expect(document.querySelectorAll('.zest-json-input__fold-row')).toHaveLength(7);
  });

  it('colours keys, strings, numbers and literals in a copy of the text', async () => {
    const text = '{\n  "name": "zest",\n  "count": 3,\n  "ok": true\n}';
    render(<JsonInput aria-label="Payload" defaultValue={text} />);
    const layer = document.querySelector('.zest-json-input__highlight') as HTMLElement;
    const tokens = (kind: string) =>
      [...layer.querySelectorAll(`[data-token="${kind}"]`)].map((el) => el.textContent);
    expect(layer).toHaveAttribute('aria-hidden', 'true');
    expect(tokens('key')).toEqual(['"name"', '"count"', '"ok"']);
    expect(tokens('string')).toEqual(['"zest"']);
    expect(tokens('number')).toEqual(['3']);
    expect(tokens('literal')).toEqual(['true']);
    // The copy must match the textarea character for character.
    const copy = () =>
      [...layer.querySelectorAll('.zest-json-input__line')].map((el) => el.textContent).join('\n');
    expect(copy()).toBe(text);

    await userEvent.type(field(), ' "half');
    expect(copy()).toBe(field().value);
  });

  it('keeps the colour layer, fold arrows and line numbers scrolled with the textarea', () => {
    render(<JsonInput aria-label="Payload" defaultValue={'[\n1\n]'} lineNumbers />);
    const layer = document.querySelector('.zest-json-input__highlight') as HTMLElement;
    const gutter = document.querySelector('.zest-json-input__gutter') as HTMLElement;
    const arrows = document.querySelector('.zest-json-input__folds') as HTMLElement;
    const editor = document.querySelector('.zest-json-input__editor') as HTMLElement;
    field().scrollTop = 42;
    field().scrollLeft = 7;
    fireEvent.scroll(field());
    expect(layer.scrollTop).toBe(42);
    expect(layer.scrollLeft).toBe(7);
    expect(gutter.scrollTop).toBe(42);
    expect(arrows.scrollTop).toBe(42);
    // Across, the arrows are positioned from this rather than scrolled.
    expect(editor.style.getPropertyValue('--_scroll-x')).toBe('7px');
  });

  it('never soft-wraps: one text line is one visual line', () => {
    render(<JsonInput aria-label="Payload" />);
    expect(field()).toHaveAttribute('wrap', 'off');
  });

  describe('folding', () => {
    const text =
      '{\n  "id": 7,\n  "tags": [\n    "a",\n    "b"\n  ],\n  "meta": {\n    "ok": true\n  }\n}';
    const collapse = (line: number) =>
      screen.getByRole('button', { name: `Collapse line ${line}` });
    const expand = (line: number) => screen.getByRole('button', { name: `Expand line ${line}` });
    /** The textarea's text with each fold placeholder shown as ⋯. */
    const shown = () => field().value.replace(/[\u2500-\u257f\ue000-\ue0ff]/g, '⋯');
    const layerText = () =>
      [...document.querySelectorAll('.zest-json-input__highlight .zest-json-input__line')]
        .map((el) => el.textContent)
        .join('\n');

    it('offers a toggle on every line that opens a multi-line block', () => {
      render(<JsonInput aria-label="Payload" defaultValue={text} />);
      const toggles = screen.getAllByRole('button', { name: /^Collapse line/ });
      expect(toggles.map((el) => el.getAttribute('aria-label'))).toEqual([
        'Collapse line 1',
        'Collapse line 3',
        'Collapse line 7',
      ]);
      for (const toggle of toggles) {
        expect(toggle).toHaveAttribute('aria-expanded', 'true');
        // Not tab stops: they would sit between the user and the field.
        expect(toggle).toHaveAttribute('tabindex', '-1');
      }
    });

    it('collapses a block to a placeholder and skips its line numbers', async () => {
      const onValueChange = vi.fn();
      render(
        <JsonInput
          aria-label="Payload"
          defaultValue={text}
          onValueChange={onValueChange}
          lineNumbers
        />
      );
      await userEvent.click(collapse(3));

      expect(shown()).toBe('{\n  "id": 7,\n  "tags": [⋯],\n  "meta": {\n    "ok": true\n  }\n}');
      expect(lineNumbers()).toEqual(['1', '2', '3', '7', '8', '9', '10']);
      expect(expand(3)).toHaveAttribute('aria-expanded', 'false');
      // The colour layer mirrors the textarea, with the placeholder as a chip.
      expect(layerText()).toBe(field().value);
      expect(document.querySelectorAll('.zest-json-input__fold')).toHaveLength(1);
      // Folding is a view: the value did not change.
      expect(onValueChange).not.toHaveBeenCalled();
      expect(screen.getByText('Valid JSON')).toBeInTheDocument();
    });

    it('expands again', async () => {
      render(<JsonInput aria-label="Payload" defaultValue={text} lineNumbers />);
      await userEvent.click(collapse(3));
      await userEvent.click(expand(3));
      expect(field()).toHaveValue(text);
      expect(lineNumbers()).toHaveLength(10);
      expect(document.querySelector('.zest-json-input__fold')).toBeNull();
    });

    it('folds several blocks, and an outer block over inner ones', async () => {
      render(<JsonInput aria-label="Payload" defaultValue={text} lineNumbers />);
      await userEvent.click(collapse(3));
      await userEvent.click(collapse(7));
      expect(shown()).toBe('{\n  "id": 7,\n  "tags": [⋯],\n  "meta": {⋯}\n}');
      expect(lineNumbers()).toEqual(['1', '2', '3', '7', '10']);

      await userEvent.click(collapse(1));
      expect(shown()).toBe('{⋯}');
      expect(lineNumbers()).toEqual(['1']);
      await userEvent.click(expand(1));
      expect(field()).toHaveValue(text);
    });

    it('keeps focus and the caret in the field when a toggle is clicked', async () => {
      render(<JsonInput aria-label="Payload" defaultValue={text} />);
      const caret = text.indexOf('"meta"');
      field().focus();
      field().setSelectionRange(caret, caret);
      await userEvent.click(collapse(3));
      expect(field()).toHaveFocus();
      expect(field().selectionStart).toBe(field().value.indexOf('"meta"'));
    });

    it('reports the full text when the user edits around a fold', async () => {
      const onValueChange = vi.fn();
      render(<JsonInput aria-label="Payload" defaultValue={text} onValueChange={onValueChange} />);
      await userEvent.click(collapse(3));
      const at = field().value.indexOf('7');
      await userEvent.type(field(), '0', {
        initialSelectionStart: at + 1,
        initialSelectionEnd: at + 1,
      });

      expect(onValueChange).toHaveBeenLastCalledWith(text.replace('"id": 7', '"id": 70'), null);
      // The fold survived the edit.
      expect(shown()).toContain('"tags": [⋯]');
      expect(shown()).toContain('"id": 70');
    });

    it('deletes the block when its placeholder is deleted', async () => {
      const onValueChange = vi.fn();
      render(<JsonInput aria-label="Payload" defaultValue={text} onValueChange={onValueChange} />);
      await userEvent.click(collapse(3));
      const at = shown().indexOf('⋯');
      await userEvent.type(field(), '{Backspace}', {
        initialSelectionStart: at + 1,
        initialSelectionEnd: at + 1,
      });
      expect(onValueChange.mock.lastCall?.[0]).toBe(
        '{\n  "id": 7,\n  "tags": [],\n  "meta": {\n    "ok": true\n  }\n}'
      );
      expect(field().value).toBe(onValueChange.mock.lastCall?.[0]);
    });

    it('submits the full text even while a block is folded', async () => {
      render(
        <form data-testid="form">
          <JsonInput aria-label="Payload" name="payload" defaultValue={text} />
        </form>
      );
      const form = screen.getByTestId<HTMLFormElement>('form');
      // jsdom does not implement the `formdata` event browsers fire while a
      // form collects its data, so fire it the way a browser would.
      const collect = () => {
        const formData = new FormData(form);
        form.dispatchEvent(Object.assign(new Event('formdata'), { formData }));
        return formData.get('payload');
      };
      expect(collect()).toBe(text);
      await userEvent.click(collapse(1));
      expect(field().value).not.toBe(text);
      expect(collect()).toBe(text);
    });

    it('copies what a folded block hides', async () => {
      render(<JsonInput aria-label="Payload" defaultValue={text} />);
      await userEvent.click(collapse(3));
      const start = field().value.indexOf('"tags"');
      field().setSelectionRange(start, field().value.indexOf('"meta"'));
      const setData = vi.fn();
      fireEvent.copy(field(), { clipboardData: { setData } });
      expect(setData).toHaveBeenCalledWith(
        'text/plain',
        text.slice(text.indexOf('"tags"'), text.indexOf('"meta"'))
      );

      // A selection without a fold is left to the browser.
      setData.mockClear();
      field().setSelectionRange(0, 5);
      fireEvent.copy(field(), { clipboardData: { setData } });
      expect(setData).not.toHaveBeenCalled();
    });

    it('cuts a folded block with its content', async () => {
      const onValueChange = vi.fn();
      render(<JsonInput aria-label="Payload" defaultValue={text} onValueChange={onValueChange} />);
      await userEvent.click(collapse(7));
      const start = field().value.indexOf(',\n  "meta"');
      field().setSelectionRange(start, field().value.lastIndexOf('\n'));
      const setData = vi.fn();
      fireEvent.cut(field(), { clipboardData: { setData } });
      expect(setData).toHaveBeenCalledWith('text/plain', ',\n  "meta": {\n    "ok": true\n  }');
      expect(onValueChange.mock.lastCall?.[0]).toBe(
        '{\n  "id": 7,\n  "tags": [\n    "a",\n    "b"\n  ]\n}'
      );
    });

    it('folds and unfolds from the keyboard', () => {
      render(<JsonInput aria-label="Payload" defaultValue={text} />);
      const press = (code: string) =>
        fireEvent.keyDown(field(), { code, ctrlKey: true, shiftKey: true });

      // Caret inside the "tags" array: folds the block around it.
      const inside = text.indexOf('"a"');
      field().setSelectionRange(inside, inside);
      press('BracketLeft');
      expect(shown()).toContain('"tags": [⋯]');

      // Caret on the folded line: unfolds it.
      const onLine = field().value.indexOf('"tags"');
      field().setSelectionRange(onLine, onLine);
      press('BracketRight');
      expect(field()).toHaveValue(text);

      // Without both modifiers the keys are left alone.
      fireEvent.keyDown(field(), { code: 'BracketLeft', ctrlKey: true });
      expect(field()).toHaveValue(text);
    });

    it('unfolds the block that hides the error before jumping to it', async () => {
      const broken = '{\n  "tags": [\n    1,\n    2,\n  ]\n}';
      render(<JsonInput aria-label="Payload" defaultValue={broken} />);
      await userEvent.click(collapse(2));
      // The error is inside the fold, so the line holding the fold is tinted.
      expect(errorLine()).toHaveTextContent(/^\s*"tags": \[.\]$/);
      await userEvent.click(screen.getByRole('button', { name: /^Line 4, column 6:/ }));
      expect(field()).toHaveValue(broken);
      expect(field()).toHaveFocus();
      expect(field().selectionStart).toBe(broken.indexOf(',\n  ]'));
    });

    it('drops folds when the text is replaced', async () => {
      const { rerender } = render(<JsonInput aria-label="Payload" value={text} />);
      await userEvent.click(collapse(3));
      expect(document.querySelector('.zest-json-input__fold')).not.toBeNull();
      rerender(<JsonInput aria-label="Payload" value="[1, 2]" />);
      expect(field()).toHaveValue('[1, 2]');
      expect(document.querySelector('.zest-json-input__fold')).toBeNull();
    });

    it('Format works on the full text and resets folds', async () => {
      render(<JsonInput aria-label="Payload" defaultValue={text} indent={4} />);
      await userEvent.click(collapse(3));
      await userEvent.click(format());
      expect(field().value).toContain('"tags": [\n        "a",\n        "b"\n    ]');
      expect(document.querySelector('.zest-json-input__fold')).toBeNull();
    });

    it('still folds when read-only', async () => {
      render(<JsonInput aria-label="Payload" value={text} readOnly />);
      await userEvent.click(collapse(7));
      expect(shown()).toContain('"meta": {⋯}');
    });

    it('has no axe violations with a folded block', async () => {
      const { container } = render(<JsonInput aria-label="Payload" defaultValue={text} />);
      await userEvent.click(collapse(3));
      expect(await axe(container)).toHaveNoViolations();
    });
  });

  describe('Copy', () => {
    const mockClipboard = () => {
      const writeText = vi.fn().mockResolvedValue(undefined);
      Object.assign(navigator, { clipboard: { writeText } });
      return writeText;
    };
    const copy = () => screen.getByRole('button', { name: 'Copy' });

    it('copies the whole text and flips to Copied', async () => {
      const writeText = mockClipboard();
      render(<JsonInput aria-label="Payload" defaultValue={'{\n  "a": 1\n}'} />);
      await userEvent.click(copy());
      expect(writeText).toHaveBeenCalledWith('{\n  "a": 1\n}');
      expect(screen.getByRole('button', { name: 'Copied' })).toBeInTheDocument();
    });

    it('goes back to Copy after a moment', async () => {
      mockClipboard();
      vi.useFakeTimers();
      render(<JsonInput aria-label="Payload" defaultValue="[1]" />);
      fireEvent.click(copy());
      await act(async () => {
        await Promise.resolve();
      });
      expect(screen.getByRole('button', { name: 'Copied' })).toBeInTheDocument();
      act(() => {
        vi.advanceTimersByTime(2000);
      });
      expect(copy()).toBeInTheDocument();
    });

    it('copies what folded blocks hide', async () => {
      const writeText = mockClipboard();
      const text = '{\n  "tags": [\n    "a"\n  ]\n}';
      render(<JsonInput aria-label="Payload" defaultValue={text} />);
      await userEvent.click(screen.getByRole('button', { name: 'Collapse line 2' }));
      expect(field().value).not.toBe(text);
      await userEvent.click(copy());
      expect(writeText).toHaveBeenCalledWith(text);
    });

    it('is offered on read-only and unvalidated fields', () => {
      const { rerender } = render(<JsonInput aria-label="Payload" defaultValue="[1]" readOnly />);
      expect(copy()).toBeEnabled();
      rerender(<JsonInput aria-label="Payload" defaultValue="{{x}}" validate={false} />);
      expect(copy()).toBeEnabled();
    });

    it('is disabled while the field is empty and absent when the field is disabled', () => {
      const { rerender } = render(<JsonInput aria-label="Payload" />);
      expect(copy()).toBeDisabled();
      rerender(<JsonInput aria-label="Payload" defaultValue="[1]" disabled />);
      expect(screen.queryByRole('button', { name: 'Copy' })).not.toBeInTheDocument();
      rerender(<JsonInput aria-label="Payload" defaultValue="[1]" hideActions />);
      expect(screen.queryByRole('button', { name: 'Copy' })).not.toBeInTheDocument();
    });

    it('stays on Copy when the clipboard is unavailable', async () => {
      Object.assign(navigator, {
        clipboard: { writeText: vi.fn().mockRejectedValue(new Error('denied')) },
      });
      render(<JsonInput aria-label="Payload" defaultValue="[1]" />);
      await userEvent.click(copy());
      expect(copy()).toBeInTheDocument();
    });
  });

  describe('Collapse all / Expand all', () => {
    const text =
      '{\n  "id": 7,\n  "tags": [\n    "a"\n  ],\n  "meta": {\n    "deep": {\n      "x": 1\n    }\n  }\n}';
    const shown = () => field().value.replace(/[\u2500-\u257f\ue000-\ue0ff]/g, '⋯');
    const collapseAll = () => screen.getByRole('button', { name: 'Collapse all' });

    it('folds every block inside the root, then expands everything again', async () => {
      const onValueChange = vi.fn();
      render(
        <JsonInput
          aria-label="Payload"
          defaultValue={text}
          onValueChange={onValueChange}
          lineNumbers
        />
      );
      await userEvent.click(collapseAll());
      expect(shown()).toBe('{\n  "id": 7,\n  "tags": [⋯],\n  "meta": {⋯}\n}');
      expect(lineNumbers()).toEqual(['1', '2', '3', '6', '11']);

      await userEvent.click(screen.getByRole('button', { name: 'Expand all' }));
      expect(field().value).toBe(text);
      expect(collapseAll()).toBeInTheDocument();
      // Folding is a view: the text was never reported as changed.
      expect(onValueChange).not.toHaveBeenCalled();
    });

    it('becomes Expand all as soon as any block is folded', async () => {
      render(<JsonInput aria-label="Payload" defaultValue={text} />);
      await userEvent.click(screen.getByRole('button', { name: 'Collapse line 3' }));
      await userEvent.click(screen.getByRole('button', { name: 'Expand all' }));
      expect(field().value).toBe(text);
    });

    it('folds the root of a flat document', async () => {
      render(<JsonInput aria-label="Payload" defaultValue={'{\n  "ok": true\n}'} />);
      await userEvent.click(collapseAll());
      expect(shown()).toBe('{⋯}');
    });

    it('is disabled when there is nothing to fold', () => {
      render(<JsonInput aria-label="Payload" defaultValue='{"ok":true}' />);
      expect(collapseAll()).toBeDisabled();
    });

    it('works on unvalidated text', async () => {
      render(
        <JsonInput
          aria-label="Payload"
          defaultValue={'{\n  "tags": [\n    {{tags}}\n  ]\n}'}
          validate={false}
        />
      );
      await userEvent.click(collapseAll());
      expect(shown()).toBe('{\n  "tags": [⋯]\n}');
    });
  });

  describe('read-only viewer', () => {
    const body = '{"ok":true,"data":{"id":7,"tags":["a","b"]}}';
    const raw = () => screen.getByRole('button', { name: 'Raw' });
    const tokens = () => document.querySelectorAll('.zest-json-input__highlight [data-token]');

    it('pretty-prints valid JSON for reading', () => {
      render(<JsonInput aria-label="Payload" value={body} readOnly />);
      expect(field().value).toBe(formatJson(body));
      expect(field().value.split('\n').length).toBeGreaterThan(1);
      expect(tokens().length).toBeGreaterThan(0);
      expect(raw()).toHaveAttribute('aria-pressed', 'false');
    });

    it('uses the configured indent', () => {
      render(<JsonInput aria-label="Payload" value='{"a":1}' readOnly indent={4} />);
      expect(field().value).toBe('{\n    "a": 1\n}');
    });

    it('Raw shows the text exactly as given, without colours or fold toggles', async () => {
      const onViewChange = vi.fn();
      render(
        <JsonInput
          aria-label="Payload"
          value={body}
          readOnly
          onViewChange={onViewChange}
          lineNumbers
        />
      );
      expect(screen.getAllByRole('button', { name: /^Collapse line/ }).length).toBeGreaterThan(0);

      await userEvent.click(raw());
      expect(onViewChange).toHaveBeenLastCalledWith('raw');
      expect(raw()).toHaveAttribute('aria-pressed', 'true');
      expect(field().value).toBe(body);
      expect(tokens()).toHaveLength(0);
      expect(screen.queryByRole('button', { name: /^Collapse line/ })).not.toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Collapse all' })).toBeDisabled();
      expect(lineNumbers()).toEqual(['1']);

      await userEvent.click(raw());
      expect(onViewChange).toHaveBeenLastCalledWith('formatted');
      expect(field().value).toBe(formatJson(body));
    });

    it('starts in Raw with defaultView and can be controlled with view', async () => {
      const { unmount } = render(
        <JsonInput aria-label="Payload" value={body} readOnly defaultView="raw" />
      );
      expect(field().value).toBe(body);
      unmount();

      const onViewChange = vi.fn();
      render(
        <JsonInput
          aria-label="Payload"
          value={body}
          readOnly
          view="formatted"
          onViewChange={onViewChange}
        />
      );
      await userEvent.click(raw());
      expect(onViewChange).toHaveBeenCalledWith('raw');
      // Controlled: nothing changes until the parent passes the new view.
      expect(field().value).toBe(formatJson(body));
    });

    it('shows Raw unfolded and brings the folds back with the formatted view', async () => {
      render(<JsonInput aria-label="Payload" value={body} readOnly />);
      await userEvent.click(screen.getByRole('button', { name: 'Collapse all' }));
      const folded = field().value;
      expect(folded).not.toBe(formatJson(body));
      await userEvent.click(raw());
      expect(field().value).toBe(body);
      await userEvent.click(raw());
      expect(field().value).toBe(folded);
      expect(screen.getByRole('button', { name: 'Expand all' })).toBeEnabled();
    });

    it('copies the view that is showing', async () => {
      const writeText = vi.fn().mockResolvedValue(undefined);
      Object.assign(navigator, { clipboard: { writeText } });
      render(<JsonInput aria-label="Payload" value={body} readOnly />);
      await userEvent.click(screen.getByRole('button', { name: 'Collapse all' }));
      await userEvent.click(screen.getByRole('button', { name: 'Copy' }));
      expect(writeText).toHaveBeenLastCalledWith(formatJson(body));

      await userEvent.click(raw());
      await userEvent.click(screen.getByRole('button', { name: /^Cop/ }));
      expect(writeText).toHaveBeenLastCalledWith(body);
    });

    it('submits the text as given, not the pretty-printed view', () => {
      render(
        <form data-testid="form">
          <JsonInput aria-label="Payload" name="payload" value={body} readOnly />
        </form>
      );
      const form = screen.getByTestId<HTMLFormElement>('form');
      // jsdom does not fire `formdata`; dispatch it the way a browser would.
      const formData = new FormData(form);
      form.dispatchEvent(Object.assign(new Event('formdata'), { formData }));
      expect(field().value).not.toBe(body);
      expect(formData.get('payload')).toBe(body);
    });

    it('does not confirm valid JSON: no status line and nothing announced', () => {
      vi.useFakeTimers();
      render(<JsonInput aria-label="Payload" value={body} readOnly aria-describedby="extra" />);
      expect(screen.queryByText('Valid JSON')).not.toBeInTheDocument();
      expect(document.querySelector('.zest-json-input__status')).toBeNull();
      // No dangling reference to the status line that isn't there.
      expect(field()).toHaveAttribute('aria-describedby', 'extra');
      act(() => {
        vi.advanceTimersByTime(1000);
      });
      expect(screen.getByRole('status')).toBeEmptyDOMElement();
    });

    it('still reports an error, and describes the field with it', () => {
      render(<JsonInput aria-label="Payload" value='{"a":1,}' readOnly />);
      const message = screen.getByText('Line 1, column 7: Trailing commas are not allowed');
      expect(message).toBeInTheDocument();
      expect(field()).toHaveAccessibleDescription(message.textContent ?? '');
      expect(field().closest('.zest-json-input')).toHaveAttribute('data-invalid');
    });

    it('shows text that is not valid JSON as it is, with its error', () => {
      render(<JsonInput aria-label="Payload" value="<html>Bad gateway</html>" readOnly />);
      expect(field().value).toBe('<html>Bad gateway</html>');
      expect(screen.getByText(/^Line 1, column 1:/)).toBeInTheDocument();
      expect(raw()).toBeInTheDocument();
    });

    it('does not reformat unvalidated text', () => {
      render(<JsonInput aria-label="Payload" value='{"a":{{x}}}' readOnly validate={false} />);
      expect(field().value).toBe('{"a":{{x}}}');
    });

    it('leaves already formatted text unchanged', () => {
      const pretty = formatJson(body);
      render(<JsonInput aria-label="Payload" value={pretty} readOnly />);
      expect(field().value).toBe(pretty);
    });

    it('has no Raw toggle, and ignores view, on an editable field', () => {
      render(<JsonInput aria-label="Payload" defaultValue={body} view="raw" />);
      expect(screen.queryByRole('button', { name: 'Raw' })).not.toBeInTheDocument();
      expect(field().value).toBe(body);
      expect(tokens().length).toBeGreaterThan(0);
    });

    it('has no axe violations in either view', async () => {
      const { container } = render(
        <>
          <JsonInput aria-label="Formatted" value={body} readOnly />
          <JsonInput aria-label="Raw" value={body} readOnly defaultView="raw" />
        </>
      );
      expect(await axe(container)).toHaveNoViolations();
    });
  });

  describe('actionsPlacement', () => {
    const bar = () => document.querySelector('.zest-json-input__toolbar');
    const floating = () => document.querySelector('.zest-json-input__actions');
    const text = '{\n  "a": 1\n}';

    it('floats the buttons over the corner by default', () => {
      render(<JsonInput aria-label="Payload" defaultValue={text} />);
      expect(bar()).toBeNull();
      expect(floating()).toContainElement(format());
    });

    it('top: puts the same icon buttons in a bar above the code', () => {
      render(<JsonInput aria-label="Payload" defaultValue={text} actionsPlacement="top" />);
      expect(floating()).toBeNull();
      for (const name of ['Format', 'Minify', 'Collapse all', 'Copy']) {
        const button = screen.getByRole('button', { name });
        expect(bar()).toContainElement(button);
        // Icons only: the name is the accessible label and the tooltip.
        expect(button).toHaveTextContent('');
      }
      expect(bar()?.compareDocumentPosition(field())).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
    });

    it('bottom: puts the bar below the code', () => {
      render(<JsonInput aria-label="Payload" defaultValue={text} actionsPlacement="bottom" />);
      expect(floating()).toBeNull();
      expect(bar()).toContainElement(format());
      expect(bar()?.compareDocumentPosition(field())).toBe(Node.DOCUMENT_POSITION_PRECEDING);
    });

    it('runs the same actions from the bar', async () => {
      render(
        <JsonInput aria-label="Payload" defaultValue='{"a":{"b":1}}' actionsPlacement="bottom" />
      );
      await userEvent.click(format());
      expect(field().value).toBe('{\n  "a": {\n    "b": 1\n  }\n}');
      await userEvent.click(screen.getByRole('button', { name: 'Collapse all' }));
      expect(screen.getByRole('button', { name: 'Expand all' })).toBeInTheDocument();
      await userEvent.click(minify());
      expect(field().value).toBe('{"a":{"b":1}}');
    });

    it('holds the Raw toggle on a read-only field, without Format and Minify', async () => {
      render(<JsonInput aria-label="Payload" value='{"a":1}' readOnly actionsPlacement="top" />);
      const raw = screen.getByRole('button', { name: 'Raw' });
      expect(bar()).toContainElement(raw);
      expect(screen.queryByRole('button', { name: 'Format' })).not.toBeInTheDocument();
      await userEvent.click(raw);
      expect(raw).toHaveAttribute('aria-pressed', 'true');
      expect(field().value).toBe('{"a":1}');
    });

    it('has no bar when the actions are hidden or the field is disabled', () => {
      const { rerender } = render(
        <JsonInput aria-label="Payload" defaultValue="[1]" actionsPlacement="top" hideActions />
      );
      expect(bar()).toBeNull();
      rerender(
        <JsonInput aria-label="Payload" defaultValue="[1]" actionsPlacement="bottom" disabled />
      );
      expect(bar()).toBeNull();
    });
  });

  describe('appearance', () => {
    const root = () => field().closest('.zest-json-input');

    it('follows the theme by default', () => {
      render(<JsonInput aria-label="Payload" defaultValue="[1]" />);
      expect(root()).not.toHaveAttribute('data-appearance');
    });

    it('marks the field for the fixed dark panel', () => {
      render(<JsonInput aria-label="Payload" defaultValue="[1]" appearance="dark" />);
      expect(root()).toHaveAttribute('data-appearance', 'dark');
    });

    it('has no axe violations as a dark viewer with a button bar', async () => {
      const { container } = render(
        <JsonInput
          aria-label="Payload"
          value='{"ok":true}'
          readOnly
          actionsPlacement="top"
          appearance="dark"
        />
      );
      expect(await axe(container)).toHaveNoViolations();
    });
  });

  it('is labelled and described by a surrounding FormField', () => {
    render(
      <FormField name="payload">
        <Label>Payload</Label>
        <JsonInput defaultValue="[1,]" aria-describedby="extra" />
        <HelperText>Sent as the request body</HelperText>
        <span id="extra">Max 64 KB</span>
      </FormField>
    );
    const textarea = screen.getByLabelText('Payload');
    expect(textarea).toHaveAttribute('name', 'payload');
    expect(textarea).toHaveAccessibleDescription(
      'Max 64 KB Line 1, column 3: Trailing commas are not allowed Sent as the request body'
    );
  });

  it('has no axe violations in its valid, invalid and empty states', async () => {
    const { container } = render(
      <>
        <JsonInput aria-label="Valid" defaultValue="{}" />
        <JsonInput aria-label="Invalid" defaultValue="{" />
        <JsonInput aria-label="Empty" />
      </>
    );
    expect(await axe(container)).toHaveNoViolations();
  });
});
