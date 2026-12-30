import * as React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { axe } from 'vitest-axe';
import { FormField, HelperText, Label } from '../FormField/FormField';
import { JsonInput } from './JsonInput';

const field = () => screen.getByRole<HTMLTextAreaElement>('textbox', { name: 'Payload' });
const format = () => screen.getByRole('button', { name: 'Format' });
const minify = () => screen.getByRole('button', { name: 'Minify' });
/** The line numbers shown in the gutter, top to bottom. */
const lineNumbers = () =>
  [...document.querySelectorAll('.zest-json-input__gutter-line > span[aria-hidden]')].map(
    (el) => el.textContent
  );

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
      expect(document.querySelector('.zest-json-input__gutter-line[data-error]')).toBeNull();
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
      render(<JsonInput aria-label="Payload" defaultValue={template} validate={false} />);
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

  it('numbers every line and marks the line with the error', async () => {
    render(<JsonInput aria-label="Payload" defaultValue={'{\n  "a": 1,\n  "b": [1, 2,]\n}'} />);
    expect(lineNumbers()).toEqual(['1', '2', '3', '4']);
    const marked = document.querySelectorAll('.zest-json-input__gutter-line[data-error]');
    expect(marked).toHaveLength(1);
    expect(marked[0]).toHaveTextContent('3');

    await userEvent.type(field(), '{Enter}');
    expect(lineNumbers()).toEqual(['1', '2', '3', '4', '5']);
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

  it('keeps the colour layer and the line numbers scrolled with the textarea', () => {
    render(<JsonInput aria-label="Payload" defaultValue={'[\n1\n]'} />);
    const layer = document.querySelector('.zest-json-input__highlight') as HTMLElement;
    const gutter = document.querySelector('.zest-json-input__gutter') as HTMLElement;
    field().scrollTop = 42;
    field().scrollLeft = 7;
    fireEvent.scroll(field());
    expect(layer.scrollTop).toBe(42);
    expect(layer.scrollLeft).toBe(7);
    expect(gutter.scrollTop).toBe(42);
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
      render(<JsonInput aria-label="Payload" defaultValue={text} onValueChange={onValueChange} />);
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
      render(<JsonInput aria-label="Payload" defaultValue={text} />);
      await userEvent.click(collapse(3));
      await userEvent.click(expand(3));
      expect(field()).toHaveValue(text);
      expect(lineNumbers()).toHaveLength(10);
      expect(document.querySelector('.zest-json-input__fold')).toBeNull();
    });

    it('folds several blocks, and an outer block over inner ones', async () => {
      render(<JsonInput aria-label="Payload" defaultValue={text} />);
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
      // The error is inside the fold, so its (only visible) line is marked.
      expect(document.querySelector('.zest-json-input__gutter-line[data-error]')).toHaveTextContent(
        '2'
      );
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
