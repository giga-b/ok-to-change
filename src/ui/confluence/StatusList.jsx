// The list the Confluence byline and macro show: one row per watched ticket, and a short status on top. It only reads.
import React, { useEffect, useState } from 'react';
import { Box, Icon, Inline, Link, Spinner, Stack } from '@forge/react';
import { Text } from '../shared/Text.jsx';
import { ErrorNote, Rule, StatusTag } from '../shared/ui.jsx';
import { call } from '../shared/call.js';
import { names, t } from '../shared/text.js';

const KIND = { waiting: 'wait', outside: 'bad', declined: 'bad', clear: 'done' };

/** "2 changes waiting" or "All clear". */
export const statusText = (waiting) => (waiting > 1 ? t('confluence.status.many', { count: waiting }) : waiting === 1 ? t('confluence.status.one') : t('confluence.status.clear'));

/** Field  old -> new, small enough for a popup. */
function Change({ field, from, to }) {
  return (
    <Inline space="space.075" alignBlock="center" shouldWrap>
      <Text weight="semibold">{field}</Text>
      <Text color="color.text.subtle">{from || t('shared.empty')}</Text>
      <Icon glyph="arrow-right" label={t('shared.changesTo')} size="small" color="color.icon.subtle" />
      <Text weight="bold">{to || t('shared.empty')}</Text>
    </Inline>
  );
}

function Row({ row }) {
  const who = row.left.map((l) => l.label || t('confluence.blockers'));
  const line = row.state === 'declined' ? 'confluence.declinedBy' : 'confluence.waitsOn';
  return (
    <Stack space="space.050">
      <Inline spread="space-between" alignBlock="center" space="space.100">
        <Inline space="space.100" alignBlock="center">
          <Link href={row.url} openNewTab>{row.key}</Link>
          <Text size="small" color="color.text.subtle">{row.summary}</Text>
        </Inline>
        <StatusTag kind={KIND[row.state] ?? 'idle'} text={t(`confluence.state.${row.state}`)} />
      </Inline>
      {row.changes.map((c) => <Change key={c.field} {...c} />)}
      {who.length ? <Text size="small">{t(line, { names: names(who) })}</Text> : null}
    </Stack>
  );
}

/** name and payload: the server call. intro: the line above the rows. none: words when no ticket is connected. notFound: words for that error. */
export function StatusList({ name, payload, intro, none, notFound }) {
  const [reply, setReply] = useState(null);
  const ask = JSON.stringify(payload);
  useEffect(() => {
    let live = true;
    setReply(null);
    call(name, payload).then((r) => { if (live) setReply(r); });
    return () => { live = false; };
  }, [name, ask]);

  if (!reply) {
    return (
      <Inline space="space.100" alignBlock="center">
        <Spinner size="small" label={t('confluence.loading')} />
        <Text color="color.text.subtle">{t('confluence.loading')}</Text>
      </Inline>
    );
  }
  if (!reply.ok) {
    if (reply.error.code === 'not-found') return <Text color="color.text.subtle">{notFound}</Text>;
    return <ErrorNote code={reply.error.code} params={reply.error.params} />;
  }
  const { rows, waiting } = reply.data;
  return (
    <Stack space="space.150">
      <Inline space="space.100" alignBlock="center" shouldWrap>
        <StatusTag kind={waiting ? 'wait' : 'done'} text={statusText(waiting)} />
        <Text size="small" color="color.text.subtle">{intro}</Text>
      </Inline>
      {rows.length ? null : <Text>{none}</Text>}
      {rows.map((row, i) => (
        <Stack key={row.id} space="space.150">
          {i ? <Rule /> : null}
          <Row row={row} />
        </Stack>
      ))}
      {rows.length >= 10 ? <Box><Text size="small" color="color.text.subtle">{t('confluence.cap')}</Text></Box> : null}
    </Stack>
  );
}
