// "N linked pages and tickets show X". Loads only when opened. Pages kept by hand are listed after the automatic ones.
import React, { useState } from 'react';
import { Box, Heading, Icon, Inline, Link, Lozenge, Spinner, Stack } from '@forge/react';
import { Text } from '../shared/Text.jsx';
import { ActionButton, ErrorNote } from '../shared/ui.jsx';
import { call } from '../shared/call.js';
import { names, t } from '../shared/text.js';
import { linkGroups, linkNote, linkSummary } from './model.js';
import { say } from './say.js';
import { Fold } from './Fold.jsx';

function Row({ item, auto }) {
  const note = linkNote(item);
  return (
    <Inline spread="space-between" alignBlock="center" space="space.150">
      <Inline space="space.100" alignBlock="start">
        <Icon glyph={item.kind === 'page' ? 'page' : 'task'} label="" size="small" color="color.icon.subtle" />
        <Stack>
          <Link href={item.url} openNewTab>{item.title}</Link>
          {note ? <Text size="small" color="color.text.subtle">{say(note)}</Text> : null}
        </Stack>
      </Inline>
      {auto
        ? <Icon glyph="status-success" color="color.icon.success" label={t('ticket.links.autoNowTitle')} />
        : <Icon glyph="status-warning" color="color.icon.warning" label={t('ticket.links.handTitle')} />}
    </Inline>
  );
}

function Section({ title, text, items, auto }) {
  if (!items.length) return null;
  return (
    <Stack space="space.100">
      <Heading as="h4" size="xsmall">{title}</Heading>
      <Text size="small" color="color.text.subtle">{text}</Text>
      <Box paddingInlineStart="space.200"><Stack space="space.100">{items.map((item) => <Row key={`${item.url}|${item.field}`} item={item} auto={auto} />)}</Stack></Box>
    </Stack>
  );
}

/** fields: Field ids to look up. fieldNames: the same fields as names, for the summary line. now: the change is already made. */
export function Links({ fields, fieldNames, now }) {
  const [phase, setPhase] = useState('idle');
  const [items, setItems] = useState([]);
  const [error, setError] = useState(null);

  const load = async () => {
    setPhase('loading');
    const reply = await call('getLinks', { fields });
    if (reply.ok) {
      setItems(reply.data?.items ?? []);
      setPhase('ready');
    } else {
      setError(reply.error);
      setPhase('error');
    }
  };

  const groups = phase === 'ready' ? linkGroups(items) : null;
  const summary = t(linkSummary(groups), { n: groups?.total, fields: names(fieldNames) });
  const counts = groups && groups.total ? (
    <Inline space="space.075">
      {groups.auto.length ? <Lozenge appearance="success" isBold>{t('ticket.links.automatic', { n: groups.auto.length })}</Lozenge> : null}
      {groups.hand.length ? <Lozenge appearance="warning" isBold>{t('ticket.links.byHand', { n: groups.hand.length })}</Lozenge> : null}
    </Inline>
  ) : null;

  return (
    <Fold title={summary} right={counts} onOpen={() => (phase === 'idle' || phase === 'error') && load()}>
      {phase === 'loading' || phase === 'idle' ? (
        <Inline space="space.100" alignBlock="center"><Spinner size="small" label={t('shared.loading')} /><Text color="color.text.subtle">{t('shared.loading')}</Text></Inline>
      ) : null}
      {phase === 'error' ? (
        <Stack space="space.100" alignInline="start">
          <ErrorNote code={error?.code} params={error?.params} />
          <ActionButton kind="plain" onPress={load}>{t('shared.retry')}</ActionButton>
        </Stack>
      ) : null}
      {groups && !groups.total ? <Text color="color.text.subtle">{t('ticket.links.empty')}</Text> : null}
      {groups && groups.total ? (
        <Stack space="space.200">
          <Section auto items={groups.auto} title={t(now ? 'ticket.links.autoNowTitle' : 'ticket.links.autoLaterTitle')} text={t('ticket.links.autoText')} />
          <Section items={groups.hand} title={t('ticket.links.handTitle')} text={t(now ? 'ticket.links.handNowText' : 'ticket.links.handLaterText')} />
          <Box backgroundColor="color.background.neutral.subtle" padding="space.100">
            <Inline space="space.100" alignBlock="start">
              <Icon glyph="information" label="" size="small" color="color.icon.information" />
              <Text size="small" color="color.text.subtle">{t('ticket.links.sentOrPrinted')}</Text>
            </Inline>
          </Box>
        </Stack>
      ) : null}
    </Fold>
  );
}
