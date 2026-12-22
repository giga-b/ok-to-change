// A change that is waiting: progress, my turn to confirm or decline, and who else is still needed.
import React from 'react';
import { Box, Heading, Icon, Inline, Label, ProgressBar, Stack, TextArea, xcss } from '@forge/react';
import { Text } from '../shared/Text.jsx';
import { ActionButton, ChangeLine, ErrorNote, PanelBody, PersonChip, Rule, StatusTag, TeamTile, WarningNote } from '../shared/ui.jsx';
import { names, t } from '../shared/text.js';
import { ASKER } from '../../engine/engine.js';
import { changedFields, fieldName, mailNoteKey, rowStatus, teamOf, waitingModel, whoRow } from './model.js';
import { say } from './say.js';
import { Links } from './Links.jsx';
import { WhoGroups } from './Who.jsx';

const BAR = xcss({ width: '240px' });

function MyTurn({ id, view, declining, why, busy, onWhy, onDecline, onBack, onAnswer }) {
  const row = whoRow(id, view);
  const buttons = view.config.buttons ?? {};
  const open = declining === id;
  const idle = !busy;
  return (
    <Box backgroundColor="color.background.information" paddingBlock="space.150" paddingInline="space.200">
      <Stack space="space.150">
        <Inline spread="space-between" alignBlock="center" space="space.150" shouldWrap>
          <Inline space="space.150" alignBlock="center">
            <TeamTile team={row.team} />
            <Stack>
              <Text weight="semibold">{say(row.label)}</Text>
              <Text size="small" color="color.text.subtle">{t(id === ASKER ? 'ticket.waiting.askerOnly' : 'ticket.waiting.teamOnly')}</Text>
            </Stack>
          </Inline>
          {open ? null : (
            <Inline space="space.100">
              <ActionButton kind="yes" onPress={() => onAnswer(id, true)} isLoading={busy === `answer:${id}:yes`} isDisabled={!idle}>{buttons.yes || t('ticket.answer.yes')}</ActionButton>
              {/* The person asking stops their own change with Cancel, so no Decline here. */}
              {id === ASKER ? null : <ActionButton kind="no" onPress={() => onDecline(id)} isDisabled={!idle}>{buttons.no || t('ticket.answer.no')}</ActionButton>}
            </Inline>
          )}
        </Inline>
        {open ? (
          <Stack space="space.100">
            <Label labelFor={`decline-${id}`}>{t('ticket.waiting.why', { name: view.waiting.by?.name || t('shared.someone') })}</Label>
            <TextArea key={`decline-${id}`} id={`decline-${id}`} defaultValue={why} minimumRows={2} isDisabled={!idle} onChange={(event) => onWhy(event.target.value)} />
            <Inline space="space.100">
              <ActionButton kind="no" onPress={() => onAnswer(id, false)} isLoading={busy === `answer:${id}:no`} isDisabled={!idle}>{t('ticket.waiting.send')}</ActionButton>
              <ActionButton kind="plain" onPress={onBack} isDisabled={!idle}>{t('ticket.waiting.back')}</ActionButton>
            </Inline>
          </Stack>
        ) : null}
      </Stack>
    </Box>
  );
}

export function Waiting({ view, declining, why, busy, note, onWhy, onDecline, onBack, onAnswer, onCancel }) {
  const w = view.waiting;
  const m = waitingModel(view);
  const fields = view.config.fields;
  const ids = changedFields(w.changes);
  // One note per reason. Samples never send email, so the server sends none for them.
  const missed = view.sample ? [] : (w.mailFailed ?? []).map((g) => ({ reason: g.reason, teams: g.teams.map((id) => teamOf(view.config.teams, id)?.name ?? id) }));
  return (
    <Stack>
      <PanelBody>
        <Stack space="space.100">
          <Inline space="space.100" alignBlock="center">
            <Icon glyph="clock" color="color.icon.warning" label="" />
            <Heading as="h3" size="small">{say(m.title)}</Heading>
          </Inline>
          {/* Under the title, lined up with its text: the change in the same form as the form above it. */}
          <Box paddingInlineStart="space.400"><Stack space="space.100">
          <Stack space="space.050">{w.changes.map((c) => <ChangeLine key={c.field} field={fieldName(fields, c.field)} from={c.from} to={c.to} />)}</Stack>
          <Inline space="space.100" alignBlock="center">
            <PersonChip person={w.by} />
            <Text size="small" color="color.text.subtle">{say(m.asked)}</Text>
          </Inline>
          <Inline space="space.100" alignBlock="center" shouldWrap>
            <Box xcss={BAR}><ProgressBar value={m.progress} appearance="success" ariaLabel={t('ticket.waiting.progress', { done: m.done, total: m.total })} /></Box>
            <Text size="small" color="color.text.subtle">{t('ticket.waiting.progress', { done: m.done, total: m.total })}</Text>
          </Inline>
          {missed.map((g) => <WarningNote key={g.reason}>{t(mailNoteKey(g.reason, g.teams.length), { teams: names(g.teams) })}</WarningNote>)}
          {m.ownChange ? <Text size="small" color="color.text.subtle">{t('ticket.waiting.ownChange')}</Text> : null}
          {w.problem ? <ErrorNote code={w.problem} /> : null}
          </Stack></Box>
        </Stack>
      </PanelBody>
      {m.mine.map((id) => (
        <Stack key={id}>
          <Rule />
          <MyTurn id={id} view={view} declining={declining} why={why} busy={busy} onWhy={onWhy} onDecline={onDecline} onBack={onBack} onAnswer={onAnswer} />
        </Stack>
      ))}
      <WhoGroups
        groups={m.groups}
        rowFor={(id) => whoRow(id, view, w.answers)}
        rightFor={(id) => { const s = rowStatus(id, m.isDone(id)); return <StatusTag kind={s.kind} text={t(s.key)} />; }}
      />
      {ids.length ? <Links fields={ids} fieldNames={ids.map((id) => fieldName(fields, id))} now={false} /> : null}
      {note || m.canCancel ? (
        <Stack>
          <Rule />
          <PanelBody>
            <Inline spread="space-between" alignBlock="center" space="space.100" shouldWrap>
              {m.canCancel ? <Text size="small" color="color.text.subtle">{t('ticket.waiting.one')}</Text> : <Box />}
              <Inline space="space.100" alignBlock="center">
                {note ? <ErrorNote code={note.code} params={note.params} /> : null}
                {m.canCancel ? <ActionButton kind="plain" onPress={onCancel} isLoading={busy === 'cancel'} isDisabled={Boolean(busy)}>{t('ticket.waiting.cancel')}</ActionButton> : null}
              </Inline>
            </Inline>
          </PanelBody>
        </Stack>
      ) : null}
    </Stack>
  );
}
