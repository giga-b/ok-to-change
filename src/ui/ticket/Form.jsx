// The change form: one row per watched detail, an optional reason, and the two buttons.
import React from 'react';
import { Box, Inline, Label, Select, Stack, Textfield, xcss } from '@forge/react';
import { Text } from '../shared/Text.jsx';
import { ActionButton, ErrorNote, FieldIcon, PanelBody, Rule } from '../shared/ui.jsx';
import { t } from '../shared/text.js';
import { buttonKey, fieldHint } from './model.js';
import { say } from './say.js';

const WIDE = xcss({ width: '30%', minWidth: '110px' });
const MID = xcss({ width: '20%', minWidth: '80px' });
const LAST = xcss({ width: '44%', minWidth: '150px' });

function Header() {
  return (
    <Box paddingBlock="space.100" paddingInline="space.200">
      <Inline space="space.200" shouldWrap>
        <Box xcss={WIDE}><Text size="small" weight="semibold" color="color.text.subtle">{t('ticket.form.detail')}</Text></Box>
        <Box xcss={MID}><Text size="small" weight="semibold" color="color.text.subtle">{t('ticket.form.now')}</Text></Box>
        <Box xcss={LAST}><Text size="small" weight="semibold" color="color.text.subtle">{t('ticket.form.changeTo')}</Text></Box>
      </Inline>
    </Box>
  );
}

/** A list to pick from, such as the project's priorities. The value on the ticket stays offered even when the list lacks it. */
function Pick({ field, value, choices, onChange, isDisabled }) {
  const names = value && !choices.includes(value) ? [value, ...choices] : choices;
  const options = names.map((name) => ({ label: name, value: name }));
  return (
    <Select
      inputId={`field-${field.id}`}
      spacing="compact"
      options={options}
      value={options.find((o) => o.value === value) ?? null}
      isDisabled={isDisabled}
      onChange={(o) => o && onChange(field.id, o.value)}
    />
  );
}

/** The key of a text box: the detail and the view it started from. Never the value, so typing keeps the box and its focus. */
export const boxKey = (id, rev) => `${id}-${rev}`;

function FieldRow({ field, rev, now, value, rules, choices, onChange, isDisabled }) {
  // The row's look must not change while someone types: UI Kit rebuilds a Box whose background changes,
  // and the text box inside loses focus after the first key. So the row keeps one background.
  return (
    <Box backgroundColor="elevation.surface" paddingBlock="space.100" paddingInline="space.200">
      <Inline space="space.200" alignBlock="center" shouldWrap>
        <Box xcss={WIDE}>
          <Inline space="space.100" alignBlock="center">
            <FieldIcon field={field} plain="color.icon.subtle" />
            {/* Label has 4px of space under it, so the same goes on top to keep it level with the icon. */}
            <Box paddingBlockStart="space.050"><Label labelFor={`field-${field.id}`}>{field.name}</Label></Box>
          </Inline>
        </Box>
        <Box xcss={MID}>{now ? <Text>{now}</Text> : <Text color="color.text.subtle">{t('shared.empty')}</Text>}</Box>
        <Box xcss={LAST}>
          <Stack space="space.050">
            {choices?.length
              ? <Pick field={field} value={value} choices={choices} onChange={onChange} isDisabled={isDisabled} />
              : <Textfield key={boxKey(field.id, rev)} isCompact id={`field-${field.id}`} defaultValue={value} isDisabled={isDisabled} onChange={(event) => onChange(field.id, event.target.value)} />}
            <Text size="small" color="color.text.subtle">{say(fieldHint(rules, field.id))}</Text>
          </Stack>
        </Box>
      </Inline>
    </Box>
  );
}

export function Form({ view, rev, draft, reason, busy, note, onDraft, onReason, onPreview, onSubmit }) {
  const { fields, rules } = view.config;
  const idle = !busy;
  return (
    <Stack>
      <Header />
      {fields.map((field) => (
        <Stack key={field.id}>
          <Rule />
          <FieldRow field={field} rev={rev} now={view.values[field.id] ?? ''} value={draft[field.id] ?? ''} rules={rules} choices={view.choices?.[field.id]} onChange={onDraft} isDisabled={!idle} />
        </Stack>
      ))}
      <Rule />
      <PanelBody>
        <Stack space="space.200">
          <Stack space="space.050">
            <Label labelFor="ticket-reason">{t('ticket.form.reasonLabel')}</Label>
            <Textfield key={boxKey('reason', rev)} isCompact id="ticket-reason" defaultValue={reason} placeholder={t('ticket.form.reasonPlaceholder')} isDisabled={!idle} onChange={(event) => onReason(event.target.value)} />
          </Stack>
          <Inline space="space.100" alignBlock="center" shouldWrap>
            <ActionButton kind="plain" onPress={onPreview} isLoading={busy === 'preview'} isDisabled={!idle}>{t('ticket.button.preview')}</ActionButton>
            <ActionButton kind="primary" onPress={onSubmit} isLoading={busy === 'submit'} isDisabled={!idle}>{t(`ticket.button.${buttonKey(view, draft)}`)}</ActionButton>
            {note ? <ErrorNote code={note.code} params={note.params} /> : null}
          </Inline>
        </Stack>
      </PanelBody>
    </Stack>
  );
}
