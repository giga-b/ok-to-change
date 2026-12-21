import React, { useEffect, useState } from 'react';
import { Heading, Inline, Link, Select, Stack, Textfield } from '@forge/react';
import { Text } from '../shared/Text.jsx';
import { ActionButton, ChangeCell, ErrorNote, PersonChip, StatusTag } from '../shared/ui.jsx';
import { t } from '../shared/text.js';
import { run } from './api.js';
import PageTip from './tip.jsx';
import { Card, Cell, HeaderRow, Page, Row, Table } from './parts.jsx';
import { EMPTY_FILTERS, filterHistory, hasFilters, hasSteps, historyChoices, nobodyKey, statusKind, whenText } from './model.js';

const COLS = [
  { w: '125px', key: 'when' },
  { w: '70px', key: 'ticket' },
  { w: '180px', key: 'change' },
  { w: '130px', key: 'status' },
  { w: '130px', key: 'by' },
  { w: '130px', key: 'answered' },
  { key: 'note' },
];
const header = () => COLS.map((c) => ({ w: c.w, label: t(`page.history.col.${c.key}`) }));
const stepLabel = (code) => {
  const label = t(`page.history.step.${code}`);
  return label && !label.includes('page.history.step.') ? label : code;
};

export default function History({ goTo }) {
  const [rows, setRows] = useState(null);
  const [error, setError] = useState(null);
  const [filters, setFilters] = useState(EMPTY_FILTERS);
  const [openId, setOpenId] = useState(null);

  useEffect(() => {
    run('getHistory').then((res) => (res.error ? setError(res.error) : setRows(res.data.rows)));
  }, []);

  if (!rows) return error ? <ErrorNote code={error.code} params={error.params} /> : <Text>{t('shared.loading')}</Text>;

  const choices = historyChoices(rows);
  const shown = filterHistory(rows, filters);
  const set = (patch) => setFilters((f) => ({ ...f, ...patch }));
  const statusOptions = [{ value: '', label: t('page.history.allStatuses') }, ...choices.statuses.map((s) => ({ value: s, label: t(`page.history.status.${s}`) }))];
  const byOptions = [{ value: '', label: t('page.history.byAny') }, ...choices.by.map((p) => ({ value: p.value, label: t('page.history.by', { name: p.label }) }))];
  const answeredOptions = [{ value: '', label: t('page.history.answeredAny') }, ...choices.answered.map((p) => ({ value: p.value, label: t('page.history.answered', { name: p.label }) }))];
  const pick = (options, value) => options.find((o) => o.value === value) || options[0];

  return (
    <Page><Stack space="space.200">
      <PageTip screen="history" goTo={goTo} />
      <Heading as="h2" size="large">{t('page.history.title')}</Heading>
      <Inline space="space.100" alignBlock="center" shouldWrap>
        <Textfield isCompact placeholder={t('page.history.search')} width="medium" value={filters.q} onChange={(e) => set({ q: e.target.value })} />
        <Select spacing="compact" options={statusOptions} value={pick(statusOptions, filters.status)} onChange={(o) => set({ status: o.value })} />
        <Select spacing="compact" options={byOptions} value={pick(byOptions, filters.by)} onChange={(o) => set({ by: o.value })} />
        <Select spacing="compact" options={answeredOptions} value={pick(answeredOptions, filters.answered)} onChange={(o) => set({ answered: o.value })} />
        {hasFilters(filters) ? (
          <>
            <ActionButton kind="quiet" onPress={() => setFilters(EMPTY_FILTERS)}>{t('page.history.clear')}</ActionButton>
            <Text color="color.text.subtle">{t('page.history.count', { shown: shown.length, total: rows.length })}</Text>
          </>
        ) : null}
      </Inline>
      <Card>
        <Table min="960px">
          <HeaderRow cols={header()} />
          {shown.length ? shown.map((row, n) => {
            const open = openId === row.id;
            return (
              <Stack key={row.id}>
                <Row isLast={!open && n === shown.length - 1}>
                  <Cell w={COLS[0].w}><Text>{whenText(row.at, t('page.when.today'))}</Text></Cell>
                  <Cell w={COLS[1].w}><Link href={row.issue.url}>{row.issue.key}</Link></Cell>
                  <Cell w={COLS[2].w}>
                    <ChangeCell from={row.change.from} to={row.change.to} field={row.change.field} />
                  </Cell>
                  <Cell w={COLS[3].w}><StatusTag kind={statusKind(row.status)} text={t(`page.history.status.${row.status}`)} /></Cell>
                  <Cell w={COLS[4].w}><PersonChip person={row.by} /></Cell>
                  <Cell w={COLS[5].w}>
                    {row.answered.length
                      ? <Stack space="space.050">{row.answered.map((p, i) => <PersonChip key={`${p.accountId || p.name}-${i}`} person={p} />)}</Stack>
                      : <Text size="small" color="color.text.subtle">{t(`page.history.nobody.${nobodyKey(row.status)}`)}</Text>}
                  </Cell>
                  <Cell>
                    <Stack space="space.050">
                      {hasSteps(row) ? <Inline><ActionButton kind="plain" onPress={() => setOpenId(open ? null : row.id)}>{t(open ? 'page.history.hideSteps' : 'page.history.showSteps', { count: row.steps.length })}</ActionButton></Inline> : null}
                      {row.note ? <Text size="small" color="color.text.subtle">{row.note}</Text> : null}
                    </Stack>
                  </Cell>
                </Row>
                {open ? (
                  <Row tone="sub" isLast={n === shown.length - 1}>
                    <Stack space="space.100">
                      {row.steps.map((s, i) => (
                        <Inline key={i} space="space.150" alignBlock="center" shouldWrap>
                          <Cell w="130px"><Text size="small" color="color.text.subtle">{whenText(s.at, t('page.when.today'))}</Text></Cell>
                          <PersonChip person={s.person} />
                          <Text weight="bold">{stepLabel(s.code)}</Text>
                          {s.note ? <Text size="small" color="color.text.subtle">{s.note}</Text> : null}
                        </Inline>
                      ))}
                    </Stack>
                  </Row>
                ) : null}
              </Stack>
            );
          }) : <Row><Text color="color.text.subtle">{rows.length ? t('page.history.noMatch') : t('page.history.none')}</Text></Row>}
        </Table>
      </Card>
    </Stack></Page>
  );
}
