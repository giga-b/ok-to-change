import React, { useEffect, useState } from 'react';
import { Box, Heading, Icon, Inline, Link, Select, Stack, Textfield, Tooltip, xcss } from '@forge/react';
import { Text } from '../shared/Text.jsx';
import { ActionButton, ChangeCell, CloseButton, ErrorNote, PersonChip, StatusTag, WarningNote } from '../shared/ui.jsx';
import { t } from '../shared/text.js';
import { run } from './api.js';
import PageTip from './tip.jsx';
import { Card, Cell, HeaderRow, Page, Row, Table } from './parts.jsx';
import { chainTag, checkLines } from './check.js';
import { EMPTY_FILTERS, filterHistory, hasFilters, hasSteps, historyChoices, nobodyKey, statusKind, whenText } from './model.js';

// When, Ticket and Show steps have fixed widths; the rest share the room, with floors that fit a page about 930px wide.
// Rows stay short: a note shows at most two lines (all of it on hover and in the steps), an email problem is a short line,
// and the record tag sits small under the time. Show steps has its own column at the far right.
// Eight columns, so a slightly tighter gap than the other tables.
const COLS = {
  when: { w: '112px' },
  ticket: { w: '100px' }, // a 10-character key such as OKDEMO2-12 on one line
  change: { grow: 3, min: '108px' },
  status: { grow: 2, min: '112px' },
  by: { grow: 2, min: '100px' },
  answered: { grow: 2, min: '100px' },
  note: { grow: 4, min: '72px' },
  steps: { w: '112px', isEnd: true },
};
const HGAP = 'space.150';
const TABLE_MIN = '932px';
const header = () => Object.entries(COLS).map(([k, c]) => ({ ...c, label: k === 'steps' ? '' : t(`page.history.col.${k}`) }));
const NOTE = { good: ['color.background.success', 'status-success', 'color.icon.success'], bad: ['color.background.danger', 'error', 'color.icon.danger'], info: ['color.background.neutral.subtle', 'information', 'color.icon.information'] };
const grow = xcss({ flexGrow: 1, minWidth: '0px' });
/** One line of the check's answer: a colored note with an icon and a close x, or a quiet line. */
function CheckLine({ tone, text, onClose }) {
  if (!NOTE[tone]) return <Text size="small" color="color.text.subtle">{text}</Text>;
  const [bg, glyph, color] = NOTE[tone];
  return (
    <Box backgroundColor={bg} padding="space.100">
      <Inline space="space.100" alignBlock="start">
        <Icon glyph={glyph} label="" size="small" color={color} />
        <Box xcss={grow}><Text size="small">{text}</Text></Box>
        {onClose ? <CloseButton label={t('page.history.check.close')} onPress={onClose} /> : null}
      </Inline>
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
  const [cleared, setCleared] = useState(0); // Clear empties the search box by starting it again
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
      <Stack space="space.050">
        <Inline spread="space-between" alignBlock="center" space="space.100" shouldWrap>
          <Heading as="h2" size="large">{t('page.history.title')}</Heading>
          <ActionButton kind="plain" onPress={runCheck} isLoading={Boolean(check?.busy)}>{t('page.history.check.button')}</ActionButton>
        </Inline>
        <Text size="small" color="color.text.subtle">{t('page.history.check.hint')}</Text>
      </Stack>
      {/* The answer stays until it is closed or the record is checked again. Its own lines sit a normal gap apart. */}
      {check?.result ? (
        <Stack space="space.100">
          {checkLines(check.result, (at) => whenText(at, t('page.when.today'))).map((l, i) => (
            <CheckLine key={l.key} tone={l.tone} text={t(l.key, l.params)} onClose={i === 0 ? () => setCheck(null) : undefined} />
          ))}
        </Stack>
      ) : null}
      {check?.error ? (
        <Inline space="space.100" alignBlock="center">
          <Box xcss={grow}><ErrorNote code={check.error.code} params={check.error.params} /></Box>
          <CloseButton label={t('page.history.check.close')} onPress={() => setCheck(null)} />
        </Inline>
      ) : null}
      <Inline space="space.100" alignBlock="center" shouldWrap>
        <Textfield key={`q-${cleared}`} isCompact placeholder={t('page.history.search')} width="medium" defaultValue={filters.q} onChange={(e) => set({ q: e.target.value })} />
        <Select spacing="compact" options={statusOptions} value={pick(statusOptions, filters.status)} onChange={(o) => set({ status: o.value })} />
        <Select spacing="compact" options={byOptions} value={pick(byOptions, filters.by)} onChange={(o) => set({ by: o.value })} />
        <Select spacing="compact" options={answeredOptions} value={pick(answeredOptions, filters.answered)} onChange={(o) => set({ answered: o.value })} />
        {hasFilters(filters) ? (
          <>
            <ActionButton kind="quiet" onPress={() => { setFilters(EMPTY_FILTERS); setCleared((c) => c + 1); }}>{t('page.history.clear')}</ActionButton>
            <Text color="color.text.subtle">{t('page.history.count', { shown: shown.length, total: rows.length })}</Text>
          </>
        ) : null}
      </Inline>
      <Card>
        <Table min={TABLE_MIN}>
          <HeaderRow cols={header()} gap={HGAP} />
          {shown.length ? shown.map((row, n) => {
            const open = openId === row.id;
            const steps = hasSteps(row) ? <ActionButton kind="plain" onPress={() => setOpenId(open ? null : row.id)}>{t(open ? 'page.history.hideSteps' : 'page.history.showSteps', { count: row.steps.length })}</ActionButton> : null;
            const link = chainTag(row);
            const unmailed = (row.steps ?? []).filter((s) => s.code === 'mailFailed' && s.note);
            return (
              <Stack key={row.id}>
                <Row gap={HGAP} isLast={!open && n === shown.length - 1}>
                  <Cell {...COLS.when}>
                    <Stack>
                      <Text>{whenText(row.at, t('page.when.today'))}</Text>
                      {/* A waiting change is not in the record yet: it is sealed when it finishes. */}
                      {link ? <Text size="small" color="color.text.subtlest">{t('page.history.check.tag', link)}</Text> : null}
                      {!link && row.status === 'waiting' ? <Text size="small" color="color.text.subtlest">{t('page.history.check.notYet')}</Text> : null}
                    </Stack>
                  </Cell>
                  <Cell {...COLS.ticket}><Link href={row.issue.url}>{row.issue.key}</Link></Cell>
                  <Cell {...COLS.change}>
                    <ChangeCell from={row.change.from} to={row.change.to} field={row.change.field} />
                  </Cell>
                  <Cell {...COLS.status}><StatusTag kind={statusKind(row.status)} text={t(`page.history.status.${row.status}`)} /></Cell>
                  <Cell {...COLS.by}><PersonChip person={row.by} /></Cell>
                  <Cell {...COLS.answered}>
                    {row.answered.length
                      ? <Stack space="space.050">{row.answered.map((p, i) => <PersonChip key={`${p.accountId || p.name}-${i}`} person={p} />)}</Stack>
                      : <Text size="small" color="color.text.subtle">{t(`page.history.nobody.${nobodyKey(row.status)}`)}</Text>}
                  </Cell>
                  <Cell {...COLS.note}>
                    <Stack space="space.050">
                      {row.note ? (
                        <Tooltip content={row.note}>
                          <Text size="small" color="color.text.subtle" maxLines={unmailed.length ? 1 : 2}>{row.note}</Text>
                        </Tooltip>
                      ) : null}
                      {unmailed.length ? (
                        <Tooltip content={unmailed.map((s) => s.note).join(' ')}>
                          <Inline space="space.050" alignBlock="center">
                            <Icon glyph="warning" label="" size="small" color="color.icon.warning" />
                            <Text size="small" color="color.text.warning">{stepLabel('mailFailed')}</Text>
                          </Inline>
                        </Tooltip>
                      ) : null}
                    </Stack>
                  </Cell>
                  <Cell {...COLS.steps}>{steps}</Cell>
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
