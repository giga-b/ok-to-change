import React, { useCallback, useEffect, useState } from 'react';
import { Box, Heading, Inline, LinkButton, Link, Stack, TextArea, xcss } from '@forge/react';
import { Text } from '../shared/Text.jsx';
import { ActionButton, ChangeCell, ErrorNote, Panel, PanelBody, PersonChip, StatusTag, TeamTile } from '../shared/ui.jsx';
import { t } from '../shared/text.js';
import { run } from './api.js';
import Empty, { Notes, StartLink, onceNotes } from './empty.jsx';
import PageTip from './tip.jsx';
import { Card, Cell, HeaderRow, Page, Row, Table } from './parts.jsx';
import { ASKER, BLOCKERS, answerTeams, fieldName, filterOverview, overviewCounts, showEmptyCard, teamOf, whenText } from './model.js';
import { actAsLabel } from '../shared/people.js';
import { useSetup } from './setup.js';

// Shares of the full width, with floors that fit a page about 720px wide (Jira at 1100px leaves about 780).
// Waiting for fits a team called Entertainment with its icon. Confirm and Decline stack when the column is narrow.
// Floors 96 + 112 + 136 + 96 + 78 + 96 = 614, five 12px gaps, 16px padding each side: 706px.
const COLS = {
  ticket: { grow: 3, min: '96px' },
  change: { grow: 3, min: '112px' },
  waitingFor: { grow: 3, min: '136px' },
  askedBy: { grow: 2, min: '96px' },
  status: { grow: 2, min: '78px' },
  act: { grow: 2, min: '96px', isEnd: true },
};
const GAP_O = 'space.150';
const TABLE_MIN = '720px';
// Words are read at render time, after the strings are added.
const header = () => Object.entries(COLS).map(([k, c]) => ({ ...c, label: k === 'act' ? '' : t(`page.overview.col.${k}`) }));

const BAR = xcss({ borderRadius: 'radius.small' });

export default function Overview({ goTo }) {
  const [data, setData] = useState(null);
  const [config, setConfig] = useState(null);
  const [error, setError] = useState(null);
  const [as, setAs] = useState('');
  const [filter, setFilter] = useState('all');
  const [flash, setFlash] = useState('');
  const [notes, setNotes] = useState([]);
  const [declining, setDeclining] = useState(null); // { issueId, teamId }
  const [reason, setReason] = useState('');
  const [reasonError, setReasonError] = useState(false);
  const [busy, setBusy] = useState(false);
  const [askRemove, setAskRemove] = useState(false);
  const { changed } = useSetup();

  const load = useCallback(async (who) => {
    const res = await run('getOverview', { as: who });
    if (res.error) setError(res.error);
    else {
      setError(null);
      setData(res.data);
    }
  }, []);

  const loadRules = () => run('getRules').then((res) => res.data && setConfig(res.data.config));
  useEffect(() => {
    load('');
    loadRules();
  }, [load]);

  if (!data) return error ? <ErrorNote code={error.code} params={error.params} /> : <Text>{t('shared.loading')}</Text>;

  const { rows, hasSamples, canRemoveSamples, people } = data;
  if (showEmptyCard(data)) return (
    <Page><Stack space="space.200">
      <Card><Empty onAdded={(added) => { setNotes(onceNotes(added)); loadRules(); load(''); }} onOwn={() => goTo('rules')} onSetUp={() => { loadRules(); load(''); }} /></Card>
    </Stack></Page>
  );

  const counts = overviewCounts(rows);
  const shown = filterOverview(rows, filter);
  const labels = { yes: config?.buttons?.yes || t('page.rules.buttons.yesDefault'), no: config?.buttons?.no || t('page.rules.buttons.noDefault') };
  const actAs = hasSamples ? as : undefined;
  const name = (id) => (config ? fieldName(config, id) : id);

  async function pickPerson(who) {
    setAs(who);
    setFlash('');
    setDeclining(null);
    await load(who);
  }

  async function answer(row, teamId, yes) {
    if (!yes && !reason.trim()) {
      setReasonError(true);
      return;
    }
    setBusy(true);
    const res = await run('answer', { issueId: row.issue.id, changeId: row.changeId, teamId, yes, reason: yes ? undefined : reason.trim(), as: actAs });
    setBusy(false);
    if (res.error) {
      await load(as); // the list may be old
      setError(res.error);
      return;
    }
    setError(null);
    const view = res.data;
    const left = view && view.waiting ? view.waiting.left.length : 0;
    setFlash(!yes ? t('page.overview.declinedDone', { ticket: row.issue.key }) : left ? t('page.overview.confirmed', { ticket: row.issue.key, count: left }) : t('page.overview.confirmedAll', { ticket: row.issue.key }));
    setDeclining(null);
    setReason('');
    setReasonError(false);
    await load(as);
  }

  async function removeSamples() {
    setBusy(true);
    const res = await run('removeSamples');
    setBusy(false);
    setAskRemove(false);
    if (res.error) setError(res.error);
    else {
      setError(null);
      setAs('');
      setFlash(t('page.sample.removed'));
      // The samples' rows leave History too, so every other tab loads again, as after an add.
      changed('overview');
      await load('');
    }
  }

  return (
    <Page><Stack space="space.200">
      {hasSamples ? (
        <Box backgroundColor="color.background.information" padding="space.150" xcss={BAR}>
          <Stack space="space.100">
            <Inline space="space.100" alignBlock="center" shouldWrap>
              <StatusTag kind="info" text={t('shared.sample')} />
              <Text color="color.text.subtle">{t('shared.actAs')}</Text>
              {people.map((p) => (
                <ActionButton key={p.as || 'asker'} kind="plain" isSelected={p.as === as} onPress={() => pickPerson(p.as)}>{actAsLabel(p)}</ActionButton>
              ))}
            </Inline>
            {/* Apart from the people, bottom right, so it is not taken for one of them. Only for people who may remove the samples. */}
            <Inline alignInline="end" alignBlock="center" space="space.100" shouldWrap>
              <Text size="small" color="color.text.subtle">{t('page.sample.barNote')}</Text>
              {canRemoveSamples ? <ActionButton kind="quiet" onPress={() => setAskRemove(true)}>{t('page.sample.remove')}</ActionButton> : null}
            </Inline>
          </Stack>
        </Box>
      ) : null}
      {askRemove && canRemoveSamples ? (
        <Panel tone="bad"><PanelBody>
          <Stack space="space.100">
            <Text weight="bold">{t('page.sample.removeAsk')}</Text>
            <Text>{t('page.sample.removeWhat')}</Text>
            <Inline space="space.100">
              <ActionButton kind="no" onPress={removeSamples} isLoading={busy}>{t('page.sample.removeYes')}</ActionButton>
              <ActionButton kind="plain" onPress={() => setAskRemove(false)}>{t('page.sample.removeNo')}</ActionButton>
            </Inline>
          </Stack>
        </PanelBody></Panel>
      ) : null}
      <PageTip screen="overview" goTo={goTo} />
      {notes.length ? <Panel tone="wait"><PanelBody><Stack space="space.100"><Notes notes={notes} /></Stack></PanelBody></Panel> : null}
      {flash ? <Panel tone="good"><PanelBody><Text>{flash}</Text></PanelBody></Panel> : null}
      {error ? <ErrorNote code={error.code} params={error.params} /> : null}
      <Heading as="h2" size="large">{t('page.overview.title')}</Heading>
      <Inline space="space.100">
        <ActionButton kind="plain" isSelected={filter === 'all'} onPress={() => setFilter('all')}>{t('page.overview.all', { count: counts.all })}</ActionButton>
        <ActionButton kind="plain" isSelected={filter === 'mine'} onPress={() => setFilter('mine')}>{t('page.overview.mine', { count: counts.mine })}</ActionButton>
      </Inline>
      {shown.length ? (
        <Card>
          <Table min={TABLE_MIN}>
            <HeaderRow cols={header()} gap={GAP_O} />
            {shown.map((row, n) => {
              const mine = answerTeams(row);
              const open = declining && declining.issueId === row.issue.id;
              return (
                <Stack key={row.issue.id}>
                  <Row gap={GAP_O} isLast={!open && n === shown.length - 1}>
                    <Cell {...COLS.ticket}>
                      <Stack>
                        <Link href={row.issue.url}>{row.issue.key}</Link>
                        <Text size="small" color="color.text.subtle">{row.issue.summary}</Text>
                      </Stack>
                    </Cell>
                    <Cell {...COLS.change}>
                      <Stack space="space.050">
                        {row.changes.map((c) => <ChangeCell key={c.field} from={c.from} to={c.to} field={name(c.field)} />)}
                      </Stack>
                    </Cell>
                    <Cell {...COLS.waitingFor}>
                      <Stack space="space.050">
                        {row.left.map((l) => (
                          <Inline key={l.id} space="space.100" alignBlock="center">
                            <TeamTile team={l.id === BLOCKERS ? { id: BLOCKERS, name: l.label, icon: 'link', color: 'gray' } : teamOf(row.teams, l.id) || { id: l.id, name: l.label, icon: 'user', color: 'gray' }} size={24} />
                            <Text>{l.label}</Text>
                          </Inline>
                        ))}
                      </Stack>
                    </Cell>
                    <Cell {...COLS.askedBy}><PersonChip person={row.by} /></Cell>
                    <Cell {...COLS.status}>
                      <Stack space="space.050">
                        <StatusTag kind={row.state === 'declined' ? 'bad' : 'wait'} text={row.state === 'declined' ? t('page.overview.declined') : t('page.overview.waiting')} />
                        <Text size="small" color="color.text.subtle">{whenText(row.at, t('page.when.today'))}</Text>
                      </Stack>
                    </Cell>
                    <Cell {...COLS.act}>
                      {mine.length ? (
                        <Stack space="space.100" alignInline="end">
                          {mine.map((id) => (
                            <Inline key={id} space="space.100" rowSpace="space.050" alignBlock="center" alignInline="end" shouldWrap>
                              {mine.length > 1 ? <Text size="small">{id === ASKER ? t('page.rules.asker') : (teamOf(row.teams, id) || {}).name}</Text> : null}
                              <ActionButton kind="yes" onPress={() => answer(row, id, true)} isDisabled={busy}>{labels.yes}</ActionButton>
                              {/* The person asking cannot decline their own change. They cancel it on the ticket. */}
                              {id === ASKER ? null : <ActionButton kind="no" onPress={() => { setDeclining({ issueId: row.issue.id, teamId: id }); setReason(''); setReasonError(false); }} isDisabled={busy}>{labels.no}</ActionButton>}
                            </Inline>
                          ))}
                        </Stack>
                      ) : (
                        <LinkButton href={row.issue.url}>{t('page.overview.open')}</LinkButton>
                      )}
                    </Cell>
                  </Row>
                  {open ? (
                    <Row tone="sub" isLast={n === shown.length - 1}>
                      <Cell>
                        <Stack space="space.100">
                          <Text weight="bold">{t('page.overview.reasonLabel', { ticket: row.issue.key })}</Text>
                          <TextArea key={`why-${row.issue.id}-${declining.teamId}`} defaultValue={reason} placeholder={t('page.overview.reasonPlaceholder')} isInvalid={reasonError} onChange={(e) => { setReason(e.target.value); setReasonError(false); }} />
                          {reasonError ? <ErrorNote code="reason" params={{}} /> : null}
                          <Inline space="space.100">
                            <ActionButton kind="no" onPress={() => answer(row, declining.teamId, false)} isLoading={busy}>{labels.no}</ActionButton>
                            <ActionButton kind="plain" onPress={() => setDeclining(null)}>{t('page.overview.cancel')}</ActionButton>
                          </Inline>
                        </Stack>
                      </Cell>
                    </Row>
                  ) : null}
                </Stack>
              );
            })}
          </Table>
        </Card>
      ) : (
        <Text color="color.text.subtle">{filter === 'all' ? t('page.overview.none') : as || !hasSamples ? t('page.overview.noneMine') : t('page.overview.noneMinePick')}</Text>
      )}
      <StartLink />
    </Stack></Page>
  );
}
