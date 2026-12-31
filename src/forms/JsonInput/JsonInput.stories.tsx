import * as React from 'react';
import type { Meta, StoryObj } from '@storybook/react-vite';
import { Stack, Typography } from '../../primitives';
import { FormField, HelperText, Label } from '../FormField/FormField';
import { JsonInput } from './JsonInput';
import type { JsonSyntaxError } from './json';

const meta = {
  title: 'Forms/JsonInput',
  component: JsonInput,
} satisfies Meta<typeof JsonInput>;

export default meta;
type Story = StoryObj<typeof meta>;

const payload = `{
  "event": "invoice.paid",
  "id": 12345678901234567890,
  "data": {
    "amount": 49.0,
    "currency": "USD",
    "tags": ["billing", "webhook"]
  }
}`;

const broken = `{
  "event": "invoice.paid",
  "data": {
    "amount": 49.0,
    "tags": ["billing", "webhook",]
  }
}`;

export const Default: Story = {
  args: { 'aria-label': 'Payload', defaultValue: payload, rows: 9 },
};

export const States: Story = {
  render: () => (
    <Stack spacing={5} style={{ maxWidth: 520 }}>
      <JsonInput aria-label="Valid" defaultValue={payload} rows={9} fullWidth />
      <JsonInput aria-label="Syntax error" defaultValue={broken} fullWidth />
      <JsonInput aria-label="Empty" placeholder='{ "key": "value" }' rows={3} fullWidth />
      <JsonInput
        aria-label="Minified"
        defaultValue='{"event":"ping","retry":3}'
        rows={2}
        fullWidth
      />
      <JsonInput aria-label="Disabled" defaultValue='{"locked":true}' rows={2} disabled fullWidth />
      <JsonInput
        aria-label="Without actions"
        defaultValue='{"compact":true}'
        size="sm"
        rows={2}
        hideActions
        fullWidth
      />
    </Stack>
  ),
};

function FieldDemo() {
  const [text, setText] = React.useState('{\n  "X-Tenant": "acme",\n  "X-Retry": 3\n}');
  const [error, setError] = React.useState<JsonSyntaxError | null>(null);
  return (
    <Stack spacing={3} style={{ maxWidth: 520 }}>
      <FormField name="headers">
        <Label>Custom headers</Label>
        <JsonInput
          value={text}
          onValueChange={(next, nextError) => {
            setText(next);
            setError(nextError);
          }}
          rows={6}
          fullWidth
        />
        <HelperText>Sent with every delivery. Must be a JSON object.</HelperText>
      </FormField>
      <Typography variant="caption" color="secondary">
        {error ? `Save is blocked: ${error.message}.` : 'Ready to save.'}
      </Typography>
    </Stack>
  );
}

/** A block folded from the gutter: line numbers skip the hidden lines. */
export const Folded: Story = {
  args: { 'aria-label': 'Payload', defaultValue: payload, rows: 9 },
  play: async ({ canvas, userEvent }) => {
    await userEvent.click(canvas.getByRole('button', { name: 'Collapse line 4' }));
  },
};

/** Collapse all folds every block inside the root, leaving an outline. */
export const CollapsedAll: Story = {
  args: { 'aria-label': 'Payload', defaultValue: payload, rows: 9 },
  play: async ({ canvas, userEvent }) => {
    await userEvent.click(canvas.getByRole('button', { name: 'Collapse all' }));
  },
};

const responseBody =
  '{"ok":true,"delivery":{"id":"dlv_8231","attempt":2,"status":200},"tags":["billing","webhook"]}';

/**
 * Read-only is a viewer: the text is pretty-printed for reading (`value`
 * itself is not changed) and blocks still fold. No Format / Minify.
 */
export const ReadOnly: Story = {
  args: { 'aria-label': 'Response body', value: responseBody, readOnly: true, rows: 9 },
};

/** The Raw toggle shows a read-only field's text exactly as given. */
export const ReadOnlyRaw: Story = {
  args: {
    'aria-label': 'Response body',
    value: responseBody,
    readOnly: true,
    defaultView: 'raw',
    rows: 9,
  },
};

/** `actionsPlacement="top"`: the icon buttons in a bar above the code, never covering the text. */
export const ActionsOnTop: Story = {
  args: { 'aria-label': 'Payload', defaultValue: payload, actionsPlacement: 'top', rows: 9 },
};

/** `actionsPlacement="bottom"`: the same bar below the code. */
export const ActionsAtBottom: Story = {
  args: { 'aria-label': 'Payload', defaultValue: payload, actionsPlacement: 'bottom', rows: 9 },
};

/** `appearance="dark"`: a fixed dark panel in light and dark mode alike. */
export const Dark: Story = {
  args: { 'aria-label': 'Payload', defaultValue: payload, appearance: 'dark', rows: 9 },
};

/** `font="sans"`: the text in the interface font instead of the code font. */
export const SansFont: Story = {
  args: {
    'aria-label': 'Response body',
    value: responseBody,
    readOnly: true,
    appearance: 'dark',
    font: 'sans',
    rows: 12,
  },
};

/** A response viewer: read-only, buttons on top, fixed dark panel. */
export const DarkViewer: Story = {
  args: {
    'aria-label': 'Response body',
    value: responseBody,
    readOnly: true,
    actionsPlacement: 'top',
    appearance: 'dark',
    rows: 12,
    fullWidth: true,
  },
  decorators: [(Story) => <div style={{ maxWidth: 640 }}>{Story()}</div>],
};

/** `validate={false}`: for text that is not strict JSON, such as a template. */
export const WithoutValidation: Story = {
  args: {
    'aria-label': 'Payload template',
    defaultValue:
      '{\n  "user": {{user.id}},\n  "event": "{{event.name}}",\n  "tags": [\n    {{tags}}\n  ]\n}',
    validate: false,
    rows: 7,
  },
};

/** Controlled, inside a FormField: the label and helper text are wired to the textarea. */
export const InFormField: Story = {
  render: () => <FieldDemo />,
};
