import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Box, Heading, Icon, Inline, Pressable, Select, Stack, TextArea, Textfield, Tooltip, xcss } from '@forge/react';
import { Text } from '../shared/Text.jsx';
import { ActionButton, CloseButton, ErrorNote, Panel, PanelBody, TeamTile, WarningNote } from '../shared/ui.jsx';
import { Menu } from '../shared/Menu.jsx';
import { t } from '../shared/text.js';
import { run } from './api.js';
import PageTip from './tip.jsx';
import Details from './details.jsx';
import { SampleTools } from './empty.jsx';
import { Cell, Chip, Fold, GAP, HeaderRow, Page, Row, Table } from './parts.jsx';
import { LookPicker } from './look.jsx';
import * as m from './model.js';

const SAVE_DELAY = 900;
// Fixed widths for the three pickers, so they stay snug at the left and "any other change" fits.
// "Must confirm first" takes the rest and its teams wrap. Add and Remove sit in their own column at the right.
const COLS = {
  detail: { w: '152px' },
  op: { w: '176px' },
  value: { w: '144px' },
  needs: {},
};
// A rule's conditions sit in one block of fixed width. Each and-group is a gray box with rounded corners, 16px of
// padding at the sides and 8px at top and bottom; groups are split by an "—— OR ——" line. A rule with one condition
// gets the same padding with no gray, so every picker lines up. Inside, a line is detail, check and value at the
// COLS widths, then a 24px slot for the x. Block: 16 + 152 + 16 + 176 + 16 + 144 + 16 + 24 + 16 = 576px.
// The header matches with a 0px column first (its 16px gap is the box's padding) and a 40px one after Value
// (the x slot, its gap and the box's right padding), so Detail, Check, Value and Must confirm first line up.
const X_SLOT = '24px';
const BLOCK = '576px';
const boxed = xcss({ borderRadius: 'radius.small' });
const xSlot = xcss({ width: X_SLOT, minWidth: X_SLOT });
const orLine = xcss({ flexGrow: 1, borderBottomWidth: 'border.width', borderBottomStyle: 'solid', borderBottomColor: 'color.border' });
// Row padding 16 + block 576 + gap 16 + at least 140 for the teams + padding 16: the table fits 764px, then scrolls.
// Add and Remove sit in their own column at the right: 156px plus its 16px gap.
const ACT_W = '156px';
const TABLE_MIN = '936px';
const header = (ro) => [
  { w: '0px', label: '' },
  ...['detail', 'op', 'value'].map((k) => ({ ...COLS[k], label: t(`page.rules.check.col.${k}`) })),
  { w: '40px', label: '' },
  { ...COLS.needs, label: t('page.rules.check.col.needs') },
  ...(ro ? [] : [{ w: ACT_W, label: '' }]),
];
const mailBox = xcss({ borderColor: 'color.border', borderStyle: 'solid', borderWidth: 'border.width', borderRadius: 'radius.small' });
// Button names are one or two words, so their boxes are short.
const shortInput = xcss({ width: '240px' });
const fakeButton = xcss({ borderRadius: 'radius.small' });
const textLink = xcss({ borderRadius: 'radius.small', ':hover': { backgroundColor: 'color.background.neutral.subtle.hovered' } });

const BLOCKERS_ICON = 'link'; // Kept apart because Forge's checker reads icon: 'link' as a web address.
const blockersTeam = () => ({ id: m.BLOCKERS, name: t('page.rules.blockers'), icon: BLOCKERS_ICON, color: 'gray' });
const ASKER_ICON = 'user'; // Kept apart for the same reason.
const askerTeam = () => ({ id: m.ASKER, name: t('page.rules.asker'), icon: ASKER_ICON, color: 'gray' });
const find = (config, id) => (id === m.BLOCKERS ? blockersTeam() : id === m.ASKER ? askerTeam() : m.teamOf(config.teams, id) || { id, name: id, icon: 'user', color: 'gray' });
const opt = (value, label) => ({ value, label });

/** The Jira group search, for adding a team and for giving a team its group. choices = groups no team has yet. */
function GroupMenu({ label, isOpen, onOpen, choices, query, onQuery, onPick }) {
  return (
    <Menu
      label={label} isOpen={isOpen} onOpen={onOpen} empty={t('page.rules.teams.groupNone')}
      items={choices.map((g) => ({ id: g.groupId, name: g.name }))}
      top={<Textfield isCompact placeholder={t('page.rules.teams.groupSearch')} defaultValue={query} onChange={(e) => onQuery(e.target.value)} />}
      onPick={onPick}
    />
  );
}

export default function Rules({ goTo }) {
  const [state, setState] = useState(null); // { config, canEdit, busyTeams }
  const [error, setError] = useState(null);
  const [save, setSave] = useState({ kind: 'idle' });
  const [open, setOpen] = useState({ check: true, teams: false, message: false, buttons: false, samples: false });
  const [pick, setPick] = useState(null); // team id being styled
  const [removing, setRemoving] = useState(null); // team id waiting for a decision
  const [groupsFor, setGroupsFor] = useState(null); // whose group search is open: 'add' or a team id
  const [query, setQuery] = useState('');
  const [groups, setGroups] = useState([]);
  const [groupNames, setGroupNames] = useState({}); // groupId -> name, for groups picked on this page
  const groupsOpen = groupsFor !== null;
  const [rev, setRev] = useState(0); // bumps when the config is replaced from the server
  const [words, setWords] = useState(0); // bumps when a word is added, so the box shows it

  const latest = useRef(null); // newest config on screen
  const version = useRef(0); // version the server last gave us
  const timer = useRef(null);
  const queue = useRef(Promise.resolve());
  const dirty = useRef(false);

  const load = useCallback(async () => {
    const res = await run('getRules');
    if (res.error) {
      setError(res.error);
      return false;
    }
    setError(null);
    latest.current = res.data.config;
    version.current = res.data.config.version;
    setState(res.data);
    setRev((r) => r + 1);
    return true;
  }, []);

  useEffect(() => { load(); }, [load]);

  const send = useCallback(() => {
    queue.current = queue.current.then(async () => {
      dirty.current = false;
      const config = latest.current;
      if (m.hasErrors(config)) {
        setSave({ kind: 'blocked' });
        return;
      }
      setSave({ kind: 'saving' });
      const defaults = { yes: t('page.rules.buttons.yesDefault'), no: t('page.rules.buttons.noDefault') };
      const res = await run('saveRules', { config: { ...m.cleanConfig(config, defaults), version: version.current } });
      if (res.error && res.error.code === 'conflict') {
        dirty.current = false;
        await load();
        setSave({ kind: 'conflict' });
      } else if (res.error) setSave({ kind: 'failed', error: res.error });
      else {
        version.current = res.data.config.version;
        setSave(dirty.current ? { kind: 'saving' } : { kind: 'saved' });
      }
    });
  }, [load]);

  // Changes still waiting for the pause are sent when the tab closes.
  useEffect(() => () => { if (timer.current) { clearTimeout(timer.current); if (dirty.current) send(); } }, [send]);

  const update = (fn) => {
    const next = fn(latest.current);
    latest.current = next;
    dirty.current = true;
    setState((s) => ({ ...s, config: next }));
    setSave({ kind: 'saving' });
    clearTimeout(timer.current);
    timer.current = setTimeout(() => { timer.current = null; send(); }, SAVE_DELAY);
  };

  useEffect(() => {
    if (!groupsOpen) return undefined;
    let live = true;
    const wait = setTimeout(async () => {
      const res = await run('findGroups', { query });
      if (live && res.data) setGroups(res.data);
    }, 300);
    return () => { live = false; clearTimeout(wait); };
  }, [groupsOpen, query]);

  if (!state) return error ? <ErrorNote code={error.code} params={error.params} /> : <Text>{t('shared.loading')}</Text>;

  const { config, canEdit, busyTeams } = state;
  const ro = !canEdit;
  const toggle = (key) => setOpen((o) => ({ ...o, [key]: !o[key] }));
  const problems = m.ruleProblems(config);
  const used = m.usedFields(config);
  const opText = (op) => t(m.opLabelKey(op));
  const fieldOptions = config.fields.map((f) => opt(f.id, f.name));
  const opOptions = m.OPS.map((op) => opt(op, opText(op)));
  const moreOpOptions = m.MORE_OPS.map((op) => opt(op, opText(op)));
  const joinText = (join) => t(`page.rules.join.${join}`);
  const textButton = (label, color, onClick) => (
    <Pressable backgroundColor="color.background.neutral.subtle" paddingBlock="space.025" paddingInline="space.0" xcss={textLink} onClick={onClick}>
      <Text size="small" weight={color === 'color.link' ? 'medium' : 'bold'} color={color}>{label}</Text>
    </Pressable>
  );
  /** The AND or OR above an extra condition, at the detail column's left edge. Clicking it flips it. */
  const joinWord = (join, i, j) => {
    const other = join === 'or' ? 'and' : 'or';
    const word = joinText(join).toUpperCase();
    if (ro) return <Text size="small" weight="bold" color="color.text.subtle">{word}</Text>;
    return (
      <Tooltip position="top" content={t('page.rules.check.flipJoin', { join: joinText(join), other: joinText(other) })}>
        {textButton(word, 'color.text.subtle', () => update((c) => m.setJoin(c, i, other, j)))}
      </Tooltip>
    );
  };

  /**
   * One condition line: detail, check, value and the x slot. k is its place in the rule: 0 is the first condition,
   * which the rule itself holds, k > 0 is extra line k - 1. The first one has no x: a rule keeps one condition.
   */
  const conditionLine = (rule, i, k, issue) => {
    const cond = m.conditionsOf(rule)[k];
    const first = k === 0;
    const set = (patch) => update((c) => (first ? m.setRule(c, i, patch) : m.setCondition(c, i, k - 1, patch)));
    const ops = first ? opOptions : moreOpOptions;
    const bad = Boolean(issue && issue.level === 'error' && (first ? issue.code !== 'duplicate' && !issue.at : issue.at === k));
    return (
      <Inline space={GAP} alignBlock="center">
        <Cell {...COLS.detail}>
          <Select spacing="compact" isDisabled={ro} options={fieldOptions} value={fieldOptions.find((o) => o.value === cond.field) || null} onChange={(o) => o && set({ field: o.value })} />
        </Cell>
        <Cell {...COLS.op}>
          <Select spacing="compact" isDisabled={ro} options={ops} value={ops.find((o) => o.value === cond.op)} onChange={(o) => o && set({ op: o.value })} />
        </Cell>
        <Cell {...COLS.value}>
          {cond.op === 'empty' ? null : cond.op === 'changes' || cond.op === 'other'
            ? <Textfield key={cond.op} isCompact isDisabled value={t(cond.op === 'other' ? 'page.rules.check.rest' : 'page.rules.check.any')} />
            : <Textfield key="v" isCompact isDisabled={ro} defaultValue={cond.value} isInvalid={bad} onChange={(e) => set({ value: e.target.value })} />}
        </Cell>
        <Box xcss={xSlot}>{ro || first ? null : <CloseButton label={t('page.rules.check.removeCondition')} onPress={() => update((c) => m.removeCondition(c, i, k - 1))} />}</Box>
      </Inline>
    );
  };

  /**
   * A rule's conditions: each and-group in a gray box, "AND" between its lines, and "—— OR ——" between groups.
   * A rule with one condition has no box, only the same padding. The AND and OR words flip when clicked.
   */
  const conditionBlock = (rule, i, issue) => {
    const joins = m.joinsOf(rule);
    const groups = [[]];
    m.conditionsOf(rule).forEach((_, k) => {
      if (k && joins[k - 1] === 'or') groups.push([]);
      groups.at(-1).push(k);
    });
    const plain = groups.length === 1 && groups[0].length === 1;
    return (
      <Stack space="space.0">
        {groups.map((group, g) => (
          <Stack key={`${g}-${group.join('.')}`} space="space.0">
            {g ? (
              <Box paddingBlock="space.150" paddingInline="space.200">
                <Inline space="space.100" alignBlock="center">
                  <Box xcss={orLine} />
                  {joinWord('or', i, group[0] - 1)}
                  <Box xcss={orLine} />
                </Inline>
              </Box>
            ) : null}
            <Box xcss={boxed} backgroundColor={plain ? undefined : 'color.background.neutral'} paddingInline="space.200" paddingBlock={plain ? 'space.0' : 'space.100'}>
              <Stack space="space.050">
                {group.map((k, n) => (
                  <Stack key={k} space="space.050">
                    {n ? <Inline>{joinWord('and', i, k - 1)}</Inline> : null}
                    {conditionLine(rule, i, k, issue)}
                  </Stack>
                ))}
              </Stack>
            </Box>
          </Stack>
        ))}
      </Stack>
    );
  };

  /**
   * The line under a rule, in line with the Detail column: "+ and" adds to the last group, "+ or" starts a new one.   */
  const ruleLinks = (rule, i, choices) => (ro ? undefined : (
    <Box paddingInlineStart="space.200">
      <Inline spread="space-between" alignBlock="center" space="space.200" shouldWrap>
        <Inline space="space.200" alignBlock="center">
          {m.canAddCondition(rule) ? textButton(t('page.rules.check.addAnd'), 'color.link', () => update((c) => m.addCondition(c, i, 'and'))) : null}
          {m.canAddCondition(rule) ? textButton(t('page.rules.check.addOr'), 'color.link', () => update((c) => m.addCondition(c, i, 'or'))) : null}
        </Inline>
      </Inline>
    </Box>
  ));
  // The rule's Add (a team) menu and Remove, in their own column at the right of the rule's first line.
  const ruleActions = (i, choices) => (ro ? null : (
    <Inline space="space.100" alignBlock="center">
      {choices.length ? (
        <Menu
          hasArrow={false} label={t('page.rules.check.add')} onPick={(id) => update((c) => m.addNeed(c, i, id))}
          items={choices.map((id) => ({ id, name: find(config, id).name, team: find(config, id) }))}
        />
      ) : null}
      <ActionButton kind="no" onPress={() => update((c) => m.removeRule(c, i))}>{t('page.rules.check.remove')}</ActionButton>
    </Inline>
  ));
  const names = (l) => l.join(', ');

  const teamBlock = removing ? m.removeBlock(config, busyTeams, removing) : null;
  const removingTeam = removing ? m.teamOf(config.teams, removing) : null;
  const picked = pick ? m.teamOf(config.teams, pick) : null;

  const groupMenu = (key, label, onPick) => (
    <GroupMenu
      label={label} isOpen={groupsFor === key} onOpen={(isOpen) => setGroupsFor(isOpen ? key : null)} choices={m.groupChoices(config, groups)}
      query={query} onQuery={setQuery}
      onPick={(groupId) => { setGroupNames((n) => ({ ...n, [groupId]: groups.find((g) => g.groupId === groupId)?.name })); onPick(groupId); }}
    />
  );
  // Jira only names a group when we search for it, so a group linked earlier may show without its name.
  const groupName = (groupId) => groupNames[groupId] ?? groups.find((g) => g.groupId === groupId)?.name;
  const groupRow = (team) => (
    <Stack space="space.100">
      <Text size="small" weight="bold">{t('page.rules.teams.group.title')}</Text>
      {team.groupId
        ? <Text>{groupName(team.groupId) ?? t('page.rules.teams.group.some')}</Text>
        : <WarningNote>{t('page.rules.teams.group.none')}</WarningNote>}
      <Inline space="space.100" alignBlock="center" shouldWrap>
        {groupMenu(team.id, t(team.groupId ? 'page.rules.teams.group.change' : 'page.rules.teams.group.pick'), (groupId) => update((c) => m.setTeamGroup(c, team.id, groupId)))}
        {team.groupId ? <ActionButton kind="plain" onPress={() => update((c) => m.setTeamGroup(c, team.id, null))}>{t('page.rules.teams.group.remove')}</ActionButton> : null}
      </Inline>
    </Stack>
  );

  const tryRemoveTeam = (id) => {
    setPick(null);
    if (m.removeBlock(config, busyTeams, id)) setRemoving(id);
    else update((c) => m.removeTeam(c, busyTeams, id));
  };

  const example = (() => {
    const first = config.rules[0] ? config.fields.find((f) => f.id === config.rules[0].field) : config.fields[0];
    const field = first ? first.name : '';
    return {
      subject: t('page.rules.message.subject', { fields: field }),
      body: m.fillMessage(config.message || m.DEFAULT_MESSAGE, { person: t('page.rules.message.person'), field, old: t('page.rules.message.oldValue'), new: t('page.rules.message.newValue'), ticket: t('page.rules.message.ticket') }),
    };
  })();
  const yesText = m.buttonText(config, 'yes', t('page.rules.buttons.yesDefault'));
  const noText = m.buttonText(config, 'no', t('page.rules.buttons.noDefault'));

  const statusLine = {
    saving: <Text color="color.text.subtle">{t('page.rules.save.saving')}</Text>,
    saved: <Text color="color.text.success">{t('page.rules.save.saved')}</Text>,
    blocked: <Text color="color.text.warning">{t('page.rules.save.blocked')}</Text>,
    conflict: <Text color="color.text.danger">{t('page.rules.save.conflict')}</Text>,
    failed: <Stack><Text color="color.text.danger">{t('page.rules.save.failed')}</Text>{save.error ? <ErrorNote code={save.error.code} params={save.error.params} /> : null}</Stack>,
  }[save.kind] || null;

  return (
    <Page><Stack space="space.200">
      <PageTip screen="rules" goTo={goTo} />
      <Stack space="space.050">
        <Heading as="h2" size="large">{t('page.rules.title')}</Heading>
        <Inline space="space.100" alignBlock="center" shouldWrap>
          <Text color="color.text.subtle">{t('page.rules.intro')}</Text>
          {ro ? <Text weight="bold">{t('page.rules.readOnly')}</Text> : statusLine}
        </Inline>
      </Stack>

      <Fold title={t('page.rules.check.title')} hint={open.check ? t('page.rules.check.hint') : config.rules.length === 1 ? t('page.rules.check.countOne') : t('page.rules.check.countMany', { count: config.rules.length })} open={open.check} onToggle={() => toggle('check')} isFlush>
        <Stack>
          <Table min={TABLE_MIN}>
              <HeaderRow cols={header(ro)} isPlain />
              {config.rules.map((rule, i) => {
                const issue = problems[i];
                const choices = m.needChoices(config, i);
                return (
                  <Row key={`${rule.id}-${rev}`} tone={issue ? (issue.level === 'error' ? 'bad' : 'warn') : undefined} below={ruleLinks(rule, i, choices)}>
                    <Cell w={BLOCK}>{conditionBlock(rule, i, issue)}</Cell>
                    <Cell {...COLS.needs}>
                      <Stack space="space.050">
                        <Inline space="space.100" rowSpace="space.050" shouldWrap>
                          {rule.needs.length ? rule.needs.map((id) => {
                            const team = find(config, id);
                            return (
                              <Chip
                                key={id} picture={<TeamTile team={team} size={24} />} name={team.name}
                                onRemove={ro ? undefined : () => update((c) => m.removeNeed(c, i, id))} removeLabel={t('page.rules.check.takeOut', { name: team.name })}
                              />
                            );
                          }) : <Text color="color.text.subtle">{t(rule.op === 'other' ? 'page.rules.check.free' : 'page.rules.check.nobody')}</Text>}
                        </Inline>
                        {issue ? <Text size="small" color={issue.level === 'error' ? 'color.text.danger' : 'color.text.warning'}>{issueText(config, issue, opText, joinText)}</Text> : null}
                      </Stack>
                    </Cell>
                    {ro ? null : <Cell w={ACT_W}>{ruleActions(i, choices)}</Cell>}
                  </Row>
                );
              })}
          </Table>
          <Box padding="space.200"><Stack space="space.150">
          <Details config={config} ro={ro} update={update} />
          {!ro ? (
            <Inline space="space.100" alignBlock="center">
              {config.fields.length ? <ActionButton kind="add" onPress={() => update((c) => m.addRule(c))}>{t('page.rules.check.addRule')}</ActionButton> : <Text color="color.text.subtle">{t('page.rules.check.noFields')}</Text>}
              <ActionButton kind="add" onPress={() => { setOpen((o) => ({ ...o, teams: true })); setGroupsFor('add'); }}>{t('page.rules.check.moreTeams')}</ActionButton>
            </Inline>
          ) : null}
          <Text size="small" color="color.text.subtle">{t('page.rules.check.default')}</Text>
          {used.ours.length ? <Text size="small" color="color.text.subtle">{t('page.rules.check.ours', { names: names(used.ours), it: used.ours.length > 1 ? t('page.rules.check.itMany') : t('page.rules.check.itOne') })}</Text> : null}
          {used.jira.length ? <Text size="small" color="color.text.subtle">{t('page.rules.check.jira', { names: names(used.jira) })}</Text> : null}
          </Stack></Box>
        </Stack>
      </Fold>

      <Fold title={t('page.rules.teams.title')} hint={open.teams ? t('page.rules.teams.hint') : names(config.teams.map((x) => x.name)) || t('page.rules.teams.none')} open={open.teams} onToggle={() => toggle('teams')}>
        <Stack space="space.150">
          <Inline space="space.100" shouldWrap alignBlock="center">
            {config.teams.map((team) => (
              <Chip
                key={team.id} picture={<TeamTile team={team} size={24} />} name={team.name} on={pick === team.id}
                onPress={ro ? undefined : () => setPick(pick === team.id ? null : team.id)}
                onRemove={ro ? undefined : () => tryRemoveTeam(team.id)} removeLabel={t('page.rules.teams.remove', { name: team.name })}
                flag={team.groupId ? undefined : t('page.rules.teams.group.flag', { name: team.name })}
              />
            ))}
            {ro ? null : groupMenu('add', t('page.rules.teams.addGroup'), (groupId) => {
              const id = `team-${Date.now().toString(36)}`;
              update((c) => m.addTeam(c, { id, groupId, name: groups.find((g) => g.groupId === groupId).name }));
              setPick(id);
            })}
          </Inline>
          {/* Emails go out when a change is asked, so a group picked later reaches only new changes. */}
          {ro ? null : <Text size="small" color="color.text.subtle">{t('page.rules.teams.groupLater')}</Text>}
          {removingTeam ? (
            <Panel tone={teamBlock === 'busy' ? 'wait' : 'bad'}><PanelBody>
              <Stack space="space.100">
                <Text>{teamBlock === 'busy'
                  ? t('page.rules.teams.busy', { ticket: busyTeams[removingTeam.id], name: removingTeam.name })
                  : m.teamUse(config, removingTeam.id) === 1
                    ? t('page.rules.teams.usedOne', { name: removingTeam.name })
                    : t('page.rules.teams.usedMany', { name: removingTeam.name, count: m.teamUse(config, removingTeam.id) })}</Text>
                <Inline space="space.100">
                  {teamBlock === 'busy' ? null : <ActionButton kind="no" onPress={() => { update((c) => m.removeTeam(c, busyTeams, removingTeam.id)); setRemoving(null); }}>{t('page.rules.teams.removeYes')}</ActionButton>}
                  <ActionButton kind="plain" onPress={() => setRemoving(null)}>{teamBlock === 'busy' ? t('page.rules.teams.close') : t('page.rules.teams.keep')}</ActionButton>
                </Inline>
              </Stack>
            </PanelBody></Panel>
          ) : null}
          {picked ? <LookPicker item={picked} kind="team" top={groupRow(picked)} onChange={(patch) => update((c) => m.setTeam(c, picked.id, patch))} onClose={() => setPick(null)} /> : null}
        </Stack>
      </Fold>

      <Fold title={t('page.rules.message.title')} hint={open.message ? t('page.rules.message.hint') : t('page.rules.message.closedHint')} open={open.message} onToggle={() => toggle('message')}>
        <Stack space="space.150">
          <Stack space="space.050">
            <Text weight="bold" size="small">{t('page.rules.message.label')}</Text>
            <TextArea key={`m-${rev}-${words}`} isDisabled={ro} minimumRows={2} isInvalid={m.unknownWords(config.message).length > 0} defaultValue={config.message} onChange={(e) => update((c) => m.setMessage(c, e.target.value))} />
            {m.unknownWords(config.message).length ? <Text size="small" color="color.text.danger">{t('page.rules.message.unknown', { words: m.unknownWords(config.message).map((w) => `{${w}}`).join(', ') })}</Text> : null}
            <Inline space="space.100" alignBlock="center" shouldWrap>
              {ro ? null : (
                <Menu
                  label={t('page.rules.message.insert')} onPick={(w) => { update((c) => m.addWord(c, w)); setWords((n) => n + 1); }}
                  items={m.MESSAGE_WORDS.map((w) => ({ id: w, name: `{${w}}  ${t(`page.rules.message.word.${w}`)}` }))}
                />
              )}
              <Text size="small" color="color.text.subtle">{t('page.rules.message.words')}</Text>
            </Inline>
          </Stack>
          <Stack space="space.050">
            <Text weight="bold" size="small">{t('page.rules.message.example')}</Text>
            <Box xcss={mailBox} padding="space.200" backgroundColor="color.background.neutral.subtle">
              <Stack space="space.100">
                <Inline space="space.100" alignBlock="center"><Icon glyph="email" label="" size="small" /><Text weight="bold">{example.subject}</Text></Inline>
                <Text>{example.body}</Text>
                <Text>{t('page.rules.message.reason', { reason: t('page.rules.message.sampleReason') })}</Text>
                <Inline><Box xcss={fakeButton} backgroundColor="color.background.brand.bold" paddingBlock="space.075" paddingInline="space.150"><Text color="color.text.inverse" weight="medium">{t('page.rules.message.open')}</Text></Box></Inline>
              </Stack>
            </Box>
            <Text size="small" color="color.text.subtle">{t('page.rules.message.added')}</Text>
          </Stack>
        </Stack>
      </Fold>

      <Fold title={t('page.rules.buttons.title')} hint={open.buttons ? t('page.rules.buttons.hint') : `${yesText} / ${noText}`} open={open.buttons} onToggle={() => toggle('buttons')}>
        <Stack space="space.150">
          <Inline space="space.300" shouldWrap alignBlock="end">
            <Stack space="space.050">
              <Text weight="bold" size="small">{t('page.rules.buttons.yesLabel')}</Text>
              <Inline space="space.100" alignBlock="center">
                <Box xcss={shortInput}><Textfield key={`y-${rev}`} isDisabled={ro} defaultValue={config.buttons.yes} onChange={(e) => update((c) => m.setButton(c, 'yes', e.target.value))} /></Box>
                <ActionButton kind="yes" onPress={() => {}}>{yesText}</ActionButton>
              </Inline>
            </Stack>
            <Stack space="space.050">
              <Text weight="bold" size="small">{t('page.rules.buttons.noLabel')}</Text>
              <Inline space="space.100" alignBlock="center">
                <Box xcss={shortInput}><Textfield key={`n-${rev}`} isDisabled={ro} defaultValue={config.buttons.no} onChange={(e) => update((c) => m.setButton(c, 'no', e.target.value))} /></Box>
                <ActionButton kind="no" onPress={() => {}}>{noText}</ActionButton>
              </Inline>
            </Stack>
          </Inline>
          <Text size="small" color="color.text.subtle">{t('page.rules.buttons.note')}</Text>
        </Stack>
      </Fold>

      {ro ? null : (
        <Fold title={t('page.samples.title')} hint={t('page.samples.hint')} open={open.samples} onToggle={() => toggle('samples')}>
          <SampleTools onChanged={load} />
        </Fold>
      )}
    </Stack></Page>
  );
}

/** The words for one engine problem. A problem on an extra line names its detail. */
function issueText(config, issue, opText, joinText) {
  if (issue.code === 'covered') {
    return t('page.rules.issue.covered', { rule: m.ruleSummary(config, config.rules[issue.other], opText, joinText) });
  }
  if (issue.code === 'never' || issue.code === 'neverPart') return t(`page.rules.issue.${issue.code}`, { field: m.fieldName(config, issue.field) });
  if (issue.at && issue.field) return t(`page.rules.issue.${issue.code}On`, { field: m.fieldName(config, issue.field) });
  return t(`page.rules.issue.${issue.code}`);
}
