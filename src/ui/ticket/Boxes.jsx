// The boxes above the panel: changed without asking, declined, and saved.
import React from 'react';
import { Box, Heading, Icon, Inline, Stack } from '@forge/react';
import { Text } from '../shared/Text.jsx';
import { ActionButton, ChangeLine, Panel, PanelBody, PersonChip, Rule } from '../shared/ui.jsx';
import { t } from '../shared/text.js';
import { ASKER } from '../../engine/engine.js';
import { ago, changedFields, fieldName, teamOf } from './model.js';
import { say } from './say.js';
import { Links } from './Links.jsx';

const Changes = ({ view, changes }) => changes.map((c) => <ChangeLine key={c.field} field={fieldName(view.config.fields, c.field)} from={c.from} to={c.to} />);
/** What sits under a box title, lined up with the title text. */
const Under = ({ children }) => <Box paddingInlineStart="space.400"><Stack space="space.100">{children}</Stack></Box>;

export function OutsideBox({ view, busy, onPutBack }) {
  const o = view.outside;
  return (
    <Panel tone="bad">
      <PanelBody>
        <Stack space="space.100">
          <Inline space="space.100" alignBlock="center">
            <Icon glyph="warning" color="color.icon.danger" label="" />
            <Heading as="h3" size="small">{t('ticket.outside.title')}</Heading>
          </Inline>
          <Under>
            <Changes view={view} changes={o.changes} />
            <Inline space="space.100" alignBlock="center" shouldWrap>
              <PersonChip person={o.person} />
              <Text size="small" color="color.text.subtle">{t('ticket.outside.by', { when: say(ago(o.at)) })}</Text>
            </Inline>
          </Under>
        </Stack>
      </PanelBody>
      <Rule />
      <PanelBody>
        <Inline space="space.100" shouldWrap>
          <ActionButton kind="primary" onPress={() => onPutBack(true)} isLoading={busy === 'putBackAsk'} isDisabled={Boolean(busy)}>{t('ticket.outside.putBackAsk')}</ActionButton>
          <ActionButton kind="plain" onPress={() => onPutBack(false)} isLoading={busy === 'putBack'} isDisabled={Boolean(busy)}>{t('ticket.outside.putBack')}</ActionButton>
        </Inline>
      </PanelBody>
    </Panel>
  );
}

export function DeclinedBox({ view, busy, canAsk, onDismiss }) {
  const d = view.declined;
  // Older records can name the person asking, who is not a team.
  const team = d.team === ASKER ? t('ticket.asker.label') : teamOf(view.config.teams, d.team)?.name ?? d.team;
  return (
    <Panel tone="bad">
      <PanelBody>
        <Stack space="space.100">
          <Inline space="space.100" alignBlock="center">
            <Icon glyph="cross-circle" color="color.icon.danger" label="" />
            <Heading as="h3" size="small">{t('ticket.declined.title', { team })}</Heading>
          </Inline>
          <Under>
            <Changes view={view} changes={d.changes} />
            <Inline space="space.100" alignBlock="start" shouldWrap>
              <PersonChip person={d.person} />
              <Text>{t('ticket.waiting.said', { reason: d.reason })}</Text>
            </Inline>
          </Under>
        </Stack>
      </PanelBody>
      <Rule />
      <PanelBody>
        <Inline spread="space-between" alignBlock="center" space="space.100" shouldWrap>
          <Text size="small" color="color.text.subtle">{t(canAsk ? 'ticket.declined.note' : 'ticket.declined.noteOther')}</Text>
          <ActionButton kind="plain" onPress={onDismiss} isLoading={busy === 'dismiss'} isDisabled={Boolean(busy)}>{t('ticket.declined.dismiss')}</ActionButton>
        </Inline>
      </PanelBody>
    </Panel>
  );
}

export function SavedBox({ view }) {
  const s = view.saved;
  const ids = changedFields(s.changes);
  return (
    <Panel tone="good">
      <PanelBody>
        <Stack space="space.100">
          <Inline space="space.100" alignBlock="center">
            <Icon glyph="status-success" color="color.icon.success" label="" />
            <Heading as="h3" size="small">{t(s.kind === 'confirmed' ? 'ticket.saved.confirmed' : 'ticket.saved.now')}</Heading>
          </Inline>
          <Under><Changes view={view} changes={s.changes} /></Under>
        </Stack>
      </PanelBody>
      {ids.length ? <Links fields={ids} fieldNames={ids.map((id) => fieldName(view.config.fields, id))} now /> : null}
    </Panel>
  );
}
