// "What would happen?" Nothing is saved or sent.
import React from 'react';
import { Box, Heading, Icon, Inline, Stack, xcss } from '@forge/react';
import { Text } from '../shared/Text.jsx';
import { ChangeLine, Panel, PanelBody, Rule, StatusTag, TeamTile } from '../shared/ui.jsx';
import { t } from '../shared/text.js';
import { changedFields, fieldName, previewModel, whoRow } from './model.js';
import { say } from './say.js';
import { Fold } from './Fold.jsx';
import { Links } from './Links.jsx';
import { WhoGroups } from './Who.jsx';

const BUTTON_LOOK = xcss({ borderRadius: 'radius.small' });

function Mail({ mail, reason }) {
  const lines = String(mail?.body ?? '').split('\n').filter((line) => line.trim());
  return (
    <Box backgroundColor="color.background.neutral" padding="space.200" xcss={BUTTON_LOOK}>
      <Stack space="space.100">
        <Inline space="space.100" alignBlock="center">
          <Icon glyph="email" label="" size="small" />
          <Text weight="bold">{mail?.subject}</Text>
        </Inline>
        {lines.map((line) => <Text key={line}>{line}</Text>)}
        {reason.trim() ? <Text>{t('ticket.preview.mailReason', { reason: reason.trim() })}</Text> : null}
        <Inline>
          <Box backgroundColor="color.background.brand.bold" paddingBlock="space.075" paddingInline="space.150" xcss={BUTTON_LOOK}>
            <Text weight="medium" color="color.text.inverse">{t('ticket.preview.mailOpen')}</Text>
          </Box>
        </Inline>
      </Stack>
    </Box>
  );
}

export function Preview({ view, data, reason }) {
  const { fields, teams } = view.config;
  const m = previewModel(view, data);
  const ids = changedFields(data.changes);
  return (
    <Panel tone={m.tone}>
      <PanelBody>
        <Stack space="space.100">
          <Inline space="space.100" alignBlock="center">
            <Icon glyph={m.n ? 'status-warning' : 'status-success'} color={m.n ? 'color.icon.warning' : 'color.icon.success'} label="" />
            <Heading as="h3" size="small">{say(m.title)}</Heading>
          </Inline>
          {data.changes.map((c) => <ChangeLine key={c.field} field={fieldName(fields, c.field)} from={c.from} to={c.to} />)}
          {m.note ? <Text size="small" color="color.text.subtle">{say(m.note)}</Text> : null}
        </Stack>
      </PanelBody>
      <WhoGroups
        groups={m.groups}
        rowFor={(id) => whoRow(id, view)}
        rightFor={(id) => { const s = m.status(id); return <StatusTag kind={s.kind} text={t(s.key)} />; }}
      />
      {ids.length ? <Links fields={ids} fieldNames={ids.map((id) => fieldName(fields, id))} now={false} /> : null}
      {m.showMail ? <Fold title={t('ticket.preview.mailTitle')}><Mail mail={data.mail} reason={reason} /></Fold> : null}
      {m.unaffected.length ? (
        <Fold title={t(m.unaffected.length > 1 ? 'ticket.preview.otherMany' : 'ticket.preview.otherOne', { n: m.unaffected.length })}>
          <Inline space="space.200" shouldWrap>
            {m.unaffected.map((team) => (
              <Inline key={team.id} space="space.100" alignBlock="center"><TeamTile team={team} size={24} /><Text>{team.name}</Text></Inline>
            ))}
          </Inline>
        </Fold>
      ) : null}
      <Rule />
      <PanelBody><Text size="small" color="color.text.subtle">{t('ticket.preview.only')}</Text></PanelBody>
    </Panel>
  );
}
