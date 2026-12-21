// The change form: one row per watched detail, an optional reason, and the two buttons.
import React from 'react';
import { Box, Icon, Inline, Label, Stack, Textfield, xcss } from '@forge/react';
import { Text } from '../shared/Text.jsx';
import { ActionButton, ErrorNote, PanelBody, Rule } from '../shared/ui.jsx';
import { glyph } from '../shared/icons.js';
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

function FieldRow({ field, now, value, rules, onChange, isDisabled }) {
  const changed = value !== now;
  return (
    <Box backgroundColor={changed ? 'color.background.information' : 'elevation.surface'} paddingBlock="space.100" paddingInline="space.200">
      <Inline space="space.200" alignBlock="center" shouldWrap>
        <Box xcss={WIDE}>
          <Inline space="space.100" alignBlock="center">
            <Icon glyph={glyph(field.icon)} label="" size="small" color="color.icon.subtle" />
            {/* Label has 4px of space under it, so the same goes on top to keep it level with the icon. */}
            <Box paddingBlockStart="space.050"><Label labelFor={`field-${field.id}`}>{field.name}</Label></Box>
          </Inline>
        </Box>
        <Box xcss={MID}>{now ? <Text>{now}</Text> : <Text color="color.text.subtle">{t('shared.empty')}</Text>}</Box>
        <Box xcss={LAST}>
          <Stack space="space.050">
            <Textfield isCompact id={`field-${field.id}`} value={value} isDisabled={isDisabled} onChange={(event) => onChange(field.id, event.target.value)} />
            <Text size="small" color="color.text.subtle">{say(fieldHint(rules, field.id))}</Text>
          </Stack>
        </Box>
      </Inline>
    </Box>
  );
}

export function Form({ view, draft, reason, busy, note, onDraft, onReason, onPreview, onSubmit }) {
  const { fields, rules } = view.config;
  const idle = !busy;
  return (
    <Stack>
      <Header />
      {fields.map((field) => (
        <Stack key={field.id}>
          <Rule />
          <FieldRow field={field} now={view.values[field.id] ?? ''} value={draft[field.id] ?? ''} rules={rules} onChange={onDraft} isDisabled={!idle} />
        </Stack>
      ))}
      <Rule />
      <PanelBody>
        <Stack space="space.200">
          <Stack space="space.050">
            <Label labelFor="ticket-reason">{t('ticket.form.reasonLabel')}</Label>
            <Textfield isCompact id="ticket-reason" value={reason} placeholder={t('ticket.form.reasonPlaceholder')} isDisabled={!idle} onChange={(event) => onReason(event.target.value)} />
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
