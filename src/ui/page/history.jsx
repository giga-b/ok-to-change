import React, { useEffect, useState } from 'react';
import { Box, Heading, Icon, Inline, Link, Select, Stack, Textfield } from '@forge/react';
import { Text } from '../shared/Text.jsx';
import { ActionButton, ChangeCell, ErrorNote, PersonChip, StatusTag, WarningNote } from '../shared/ui.jsx';
import { t } from '../shared/text.js';
import { run } from './api.js';
import PageTip from './tip.jsx';
import { Card, Cell, HeaderRow, Page, Row, Table } from './parts.jsx';
import { chainTag, checkLines } from './check.js';
import { EMPTY_FILTERS, filterHistory, hasFilters, hasSteps, historyChoices, nobodyKey, statusKind, whenText } from './model.js';

// Sized to fit a page about 800px wide. "Answered by" takes the room that is left; the note goes on its own line under the row.
const COLS = [
  { w: '110px', key: 'when' },
  { w: '70px', key: 'ticket' },
  { w: '160px', key: 'change' },
  { w: '120px', key: 'status' },
  { w: '120px', key: 'by' },
  { key: 'answered' },
];
const header = () => COLS.map((c) => ({ w: c.w, label: t(`page.history.col.${c.key}`) }));
/** The line under a row, indented past When and Ticket so it starts under the Change text. Empty cells keep the same widths as the columns. */
const NoteLine = ({ children }) => (
  <Inline space="space.150" alignBlock="start">
    <Cell w={COLS[0].w} />
    <Cell w={COLS[1].w} />
    <Cell><Inline space="space.150" alignBlock="center" shouldWrap>{children}</Inline></Cell>
  </Inline>
);
const NOTE = { good: ['color.background.success', 'status-success', 'color.icon.success'], bad: ['color.background.danger', 'error', 'color.icon.danger'], info: ['color.background.neutral.subtle', 'information', 'color.icon.information'] };
/** One line of the check's answer: a colored note with an icon, or a quiet line. */
function CheckLine({ tone, text }) {
  if (!NOTE[tone]) return <Text size="small" color="color.text.subtle">{text}</Text>;
  const [bg, glyph, color] = NOTE[tone];
  return (
    <Box backgroundColor={bg} padding="space.100">
      <Inline space="space.100" alignBlock="start"><Icon glyph={glyph} label="" size="small" color={color} /><Text size="small">{text}</Text></Inline>
    </Box>
  );
}
const stepLabel = (code) => {
  const label = t(`page.history.step.${code}`);
  return label && !label.includes('page.history.step.') ? label : code;
};

export default function History({ goTo }) {
  const [rows, setRows] = useState(null);
  const [error, setError] = useState(null);
  const [filters, setFilters] = useState(EMPTY_FILTERS);
  const [openId, setOpenId] = useState(null);
  const [check, setCheck] = useState(null); // { busy } or { result } or { error }
  const runCheck = async () => {
    setCheck({ busy: true });
    const res = await run('verifyHistory');
    setCheck(res.error ? { error: res.error } : { result: res.data });
  };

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
      <Inline spread="space-between" alignBlock="center" space="space.100" shouldWrap>
        <Heading as="h2" size="large">{t('page.history.title')}</Heading>
        <ActionButton kind="plain" onPress={runCheck} isLoading={Boolean(check?.busy)}>{t('page.history.check.button')}</ActionButton>
      </Inline>
      {check?.result ? (
        <Stack space="space.050">
          {checkLines(check.result, (at) => whenText(at, t('page.when.today'))).map((l) => <CheckLine key={l.key} tone={l.tone} text={t(l.key, l.params)} />)}
        </Stack>
      ) : null}
      {check?.error ? <ErrorNote code={check.error.code} params={check.error.params} /> : null}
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
        <Table min="760px">
          <HeaderRow cols={header()} />
          {shown.length ? shown.map((row, n) => {
            const open = openId === row.id;
            const steps = hasSteps(row) ? <ActionButton kind="plain" onPress={() => setOpenId(open ? null : row.id)}>{t(open ? 'page.history.hideSteps' : 'page.history.showSteps', { count: row.steps.length })}</ActionButton> : null;
            const note = row.note ? <Text size="small" color="color.text.subtle">{row.note}</Text> : null;
            const link = chainTag(row);
            const tag = link ? <Text size="small" color="color.text.subtlest">{t('page.history.check.tag', link)}</Text> : null;
            return (
              <Stack key={row.id}>
                <Row isLast={!open && n === shown.length - 1} below={steps || note || tag ? <NoteLine>{steps}{note}{tag}</NoteLine> : null}>
                  <Cell w={COLS[0].w}><Text>{whenText(row.at, t('page.when.today'))}</Text></Cell>
                  <Cell w={COLS[1].w}><Link href={row.issue.url}>{row.issue.key}</Link></Cell>
                  <Cell w={COLS[2].w}>
                    <ChangeCell from={row.change.from} to={row.change.to} field={row.change.field} />
                  </Cell>
                  <Cell w={COLS[3].w}><StatusTag kind={statusKind(row.status)} text={t(`page.history.status.${row.status}`)} /></Cell>
                  <Cell w={COLS[4].w}><PersonChip person={row.by} /></Cell>
                  <Cell>
                    {row.answered.length
                      ? <Stack space="space.050">{row.answered.map((p, i) => <PersonChip key={`${p.accountId || p.name}-${i}`} person={p} />)}</Stack>
                      : <Text size="small" color="color.text.subtle">{t(`page.history.nobody.${nobodyKey(row.status)}`)}</Text>}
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
                          {s.note && s.code === 'mailFailed' ? <WarningNote>{s.note}</WarningNote> : null}
                          {s.note && s.code !== 'mailFailed' ? <Text size="small" color="color.text.subtle">{s.note}</Text> : null}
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
