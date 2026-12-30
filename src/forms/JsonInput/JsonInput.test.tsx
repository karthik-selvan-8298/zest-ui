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

  it('disables the actions when the field is disabled or read-only', () => {
    const { rerender } = render(<JsonInput aria-label="Payload" defaultValue="[1]" disabled />);
    expect(field()).toBeDisabled();
    expect(format()).toBeDisabled();
    expect(minify()).toBeDisabled();
    expect(field().closest('.zest-json-input')).toHaveAttribute('data-disabled');

    rerender(<JsonInput aria-label="Payload" defaultValue="[1]" readOnly />);
    expect(field()).toHaveAttribute('readonly');
    expect(format()).toBeDisabled();
    expect(minify()).toBeDisabled();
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
    const gutter = document.querySelector('.zest-json-input__gutter');
    expect(gutter).toHaveTextContent('1 2 3 4', { normalizeWhitespace: true });
    expect(gutter).toHaveAttribute('aria-hidden', 'true');
    expect(gutter?.querySelector('.zest-json-input__gutter-error')).toHaveTextContent('3');

    await userEvent.type(field(), '{Enter}');
    expect(gutter).toHaveTextContent('1 2 3 4 5', { normalizeWhitespace: true });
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

  describe('tree view', () => {
    const text = '{"id": 12345678901234567890, "tags": ["a", "b"], "meta": {"ok": true}}';
    const viewSwitch = (name: string) => screen.getByRole('button', { name });
    const openTree = async () => userEvent.click(viewSwitch('Tree'));
    const tree = () => screen.getByRole('group', { name: 'JSON tree' });
    const toggle = (name: RegExp) => screen.getByRole('button', { name });

    it('shows the document as an outline, with values exactly as written', async () => {
      render(<JsonInput aria-label="Payload" defaultValue={text} />);
      expect(screen.queryByRole('group', { name: 'JSON tree' })).not.toBeInTheDocument();
      await openTree();
      expect(viewSwitch('Tree')).toHaveAttribute('aria-pressed', 'true');
      expect(toggle(/^\{ 3 keys \}$/)).toHaveAttribute('aria-expanded', 'true');
      expect(tree()).toHaveTextContent('"id": 12345678901234567890');
      expect(toggle(/^"tags"\s*:\s*\[ 2 items \]$/)).toBeInTheDocument();
      expect(tree()).toHaveTextContent('0: "a"');
      expect(tree()).toHaveTextContent('1: "b"');
      expect(toggle(/^"meta"\s*:\s*\{ 1 key \}$/)).toBeInTheDocument();
      expect(tree()).toHaveTextContent('"ok": true');
    });

    it('collapses and expands a node', async () => {
      render(<JsonInput aria-label="Payload" defaultValue={text} />);
      await openTree();
      const tags = toggle(/^"tags"/);
      await userEvent.click(tags);
      expect(tags).toHaveAttribute('aria-expanded', 'false');
      expect(tree()).not.toHaveTextContent('0: "a"');
      expect(tree()).toHaveTextContent('"ok": true');
      await userEvent.click(tags);
      expect(tags).toHaveAttribute('aria-expanded', 'true');
      expect(tree()).toHaveTextContent('0: "a"');
    });

    it('collapses and expands everything below the root', async () => {
      render(<JsonInput aria-label="Payload" defaultValue={text} />);
      await openTree();
      await userEvent.click(screen.getByRole('button', { name: 'Collapse all' }));
      expect(toggle(/^\{ 3 keys \}$/)).toHaveAttribute('aria-expanded', 'true');
      expect(toggle(/^"tags"/)).toHaveAttribute('aria-expanded', 'false');
      expect(toggle(/^"meta"/)).toHaveAttribute('aria-expanded', 'false');
      expect(tree()).toHaveTextContent('"id": 12345678901234567890');
      expect(tree()).not.toHaveTextContent('"ok": true');
      await userEvent.click(screen.getByRole('button', { name: 'Expand all' }));
      expect(toggle(/^"meta"/)).toHaveAttribute('aria-expanded', 'true');
      expect(tree()).toHaveTextContent('"ok": true');
    });

    it('swaps Format and Minify for the tree actions', async () => {
      render(<JsonInput aria-label="Payload" defaultValue={text} hideActions />);
      expect(screen.queryByRole('button', { name: 'Expand all' })).not.toBeInTheDocument();
      await openTree();
      expect(screen.getByRole('button', { name: 'Expand all' })).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: 'Format' })).not.toBeInTheDocument();
    });

    it('keeps the textarea in the document so the field still submits', async () => {
      render(
        <form data-testid="form">
          <JsonInput aria-label="Payload" name="payload" defaultValue={text} />
        </form>
      );
      await openTree();
      expect(document.querySelector('.zest-json-input__editor')).not.toBeVisible();
      const data = new FormData(screen.getByTestId<HTMLFormElement>('form'));
      expect(data.get('payload')).toBe(text);

      await userEvent.click(viewSwitch('Code'));
      expect(field()).toBeVisible();
      expect(screen.queryByRole('group', { name: 'JSON tree' })).not.toBeInTheDocument();
    });

    it('is unavailable until the text is valid JSON', async () => {
      render(<JsonInput aria-label="Payload" />);
      expect(viewSwitch('Tree')).toBeDisabled();
      await userEvent.type(field(), '[[1');
      expect(viewSwitch('Tree')).toBeDisabled();
      await userEvent.type(field(), ']');
      expect(viewSwitch('Tree')).toBeEnabled();
    });

    it('can open on the tree, for read-only payloads', () => {
      render(<JsonInput aria-label="Payload" value={text} readOnly defaultView="tree" />);
      expect(tree()).toHaveTextContent('"ok": true');
      expect(viewSwitch('Code')).toHaveAttribute('aria-pressed', 'false');
    });

    it('explains itself when a controlled value stops being valid, and jumps back to the error', async () => {
      const { rerender } = render(
        <JsonInput aria-label="Payload" value="[1, 2]" defaultView="tree" />
      );
      rerender(<JsonInput aria-label="Payload" value={'[1,\n 2,]'} defaultView="tree" />);
      expect(tree()).toHaveTextContent('Fix the syntax error in the Code view to see the tree.');
      expect(screen.getByRole('button', { name: 'Expand all' })).toBeDisabled();

      await userEvent.click(screen.getByRole('button', { name: /^Line 2, column 3:/ }));
      expect(field()).toBeVisible();
      expect(field()).toHaveFocus();
      expect(field().selectionStart).toBe('[1,\n 2,]'.indexOf(',]'));
    });

    it('can be removed', () => {
      render(<JsonInput aria-label="Payload" defaultValue={text} hideTree defaultView="tree" />);
      expect(screen.queryByRole('button', { name: 'Tree' })).not.toBeInTheDocument();
      expect(field()).toBeVisible();
      expect(format()).toBeEnabled();
    });

    it('has no axe violations', async () => {
      const { container } = render(
        <JsonInput aria-label="Payload" defaultValue={text} defaultView="tree" />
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
