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

/** Read-only: no Format / Minify, but blocks still fold. */
export const ReadOnly: Story = {
  args: { 'aria-label': 'Delivery payload', defaultValue: payload, readOnly: true, rows: 9 },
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
