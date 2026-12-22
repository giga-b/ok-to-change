// "Walk me through it": the five steps in one column. The open step shows its form; done ones fold to one line with a
// green check and Change; later ones wait. Each step saves through the same calls as the Rules page, by project key.
import React, { useEffect, useRef, useState } from 'react';
import { Box, Button, Heading, Inline, Label, SectionMessage, Select, Stack, Textfield, xcss } from '@forge/react';
import { router } from '@forge/bridge';
import { Text } from '../shared/Text.jsx';
import { ActionButton, ErrorNote } from '../shared/ui.jsx';
import { t } from '../shared/text.js';
import { run } from '../page/api.js';
import { ruleSummary } from '../page/model.js';
import { OPS, WALK, doneLine, firstOpen, ownRules, stepsDone, takesValue, walkRows, withDetails, withRule, withTeam } from './model.js';
import { Panel, GROW, StepMark } from './parts.jsx';

// Team names and project names are a few words, so their boxes are short, not the full page width.
const shortInput = xcss({ width: '240px' });
const shortPick = xcss({ width: '280px' });
const opText = (op) => t(`start.walk.ops.${op}`);
const teamNames = (config, rule) => rule.needs.map((id) => config.teams.find((x) => x.id === id)?.name ?? id).join(', ');
const option = (value, label) => ({ value, label });

/** A labelled picker, the label above it. */
function Picked({ id, label, ...props }) {
  return (
    <Stack space="space.050">
      <Label labelFor={id}>{label}</Label>
      <Select inputId={id} spacing="compact" {...props} />
    </Stack>
  );
}

/** Step 2: exactly the details to watch. Saved when Next is pressed. */
function useDetails(config, projectKey) {
  const [available, setAvailable] = useState([]);
  const [picks, setPicks] = useState(null);
  useEffect(() => {
    setPicks(null);
    run('listFields', { projectKey }).then((res) => setAvailable(res.data ?? []));
  }, [projectKey]);
  const now = picks ?? (config?.fields ?? []).map((f) => option(f.id, f.name));
  const all = [...(config?.fields ?? []), ...available.filter((f) => !(config?.fields ?? []).some((x) => x.id === f.id))];
  const chosen = () => now.map((o) => all.find((f) => f.id === o.value)).filter(Boolean);
  return { now, setPicks, options: all.map((f) => option(f.id, f.name)), chosen };
}

/** Jira groups by name, searched as the person types. */
function useGroups(projectKey) {
  const [query, setQuery] = useState('');
  const [groups, setGroups] = useState([]);
  useEffect(() => {
    let live = true;
    const wait = setTimeout(async () => {
      const res = await run('findGroups', { projectKey, query });
      if (live && res.data) setGroups(res.data);
    }, 300);
    return () => { live = false; clearTimeout(wait); };
  }, [projectKey, query]);
  return [groups.map((g) => option(g.groupId, g.name)), setQuery];
}

function TeamsStep({ config, projectKey, save, ro }) {
  const [name, setName] = useState('');
  const [nameRev, setNameRev] = useState(0); // the name box starts empty again after each add
  const [group, setGroup] = useState(null);
  const [taken, setTaken] = useState(false);
  const [groups, search] = useGroups(projectKey);
  const add = async () => {
    const next = withTeam(config, { name, groupId: group?.value }, `team-${Date.now().toString(36)}`);
    setTaken(!next);
    if (next && (await save(next))) { setName(''); setNameRev((r) => r + 1); setGroup(null); }
  };
  return (
    <Stack space="space.150">
      {config.teams.map((team) => (
        <Inline key={team.id} space="space.100" alignBlock="center">
          <StepMark state={team.groupId ? 'done' : 'todo'} />
          <Text>{team.name}</Text>
          {team.groupId ? null : <Text size="small" color="color.text.warning">{t('start.walk.noGroup')}</Text>}
        </Inline>
      ))}
      {ro ? null : (
        <Inline space="space.100" alignBlock="end" shouldWrap>
          <Stack space="space.050">
            <Label labelFor="start-team">{t('start.walk.team')}</Label>
            <Box xcss={shortInput}><Textfield key={`team-${nameRev}`} id="start-team" isCompact defaultValue={name} onChange={(e) => setName(e.target.value)} /></Box>
          </Stack>
          <Box xcss={shortInput}><Picked id="start-group" label={t('start.walk.group')} placeholder={t('start.walk.groupPick')} options={groups} value={group} onChange={setGroup} onInputChange={search} /></Box>
          <ActionButton kind="plain" onPress={add}>{t('start.walk.addTeam')}</ActionButton>
        </Inline>
      )}
      {taken ? <Text size="small" color="color.text.warning">{t('start.walk.teamTaken')}</Text> : null}
      <SectionMessage appearance="information"><Text>{t('start.walk.groupNote')}</Text></SectionMessage>
    </Stack>
  );
}

function RulesStep({ config, save, ro }) {
  const [draft, setDraft] = useState({ op: 'above', value: '' });
  const [valueRev, setValueRev] = useState(0); // the value box starts empty again after each add
  const [missing, setMissing] = useState(false);
  const fields = config.fields.map((f) => option(f.id, f.name));
  const teams = config.teams.map((x) => option(x.id, x.name));
  const set = (patch) => setDraft((d) => ({ ...d, ...patch }));
  const add = async () => {
    const next = withRule(config, draft);
    setMissing(!next);
    if (next && (await save(next))) { setDraft({ op: draft.op, value: '' }); setValueRev((r) => r + 1); }
  };
  return (
    <Stack space="space.150">
      {ownRules(config).map((rule) => <Text key={rule.id}>{`${t('start.walk.when')} ${ruleSummary(config, rule, opText)}, ${t('start.walk.ask')} ${teamNames(config, rule)}`}</Text>)}
      {!fields.length || !teams.length ? <Text color="color.text.subtle">{t('start.walk.needDetails')}</Text> : null}
      {ro || !fields.length || !teams.length ? null : (
        <Inline space="space.100" alignBlock="center" shouldWrap>
          <Text>{t('start.walk.when')}</Text>
          <Select spacing="compact" options={fields} value={fields.find((o) => o.value === draft.field) ?? null} onChange={(o) => set({ field: o?.value })} />
          <Select spacing="compact" options={OPS.map((op) => option(op, opText(op)))} value={option(draft.op, opText(draft.op))} onChange={(o) => o && set({ op: o.value })} />
          {takesValue(draft.op) ? <Textfield key={`value-${valueRev}`} isCompact width={80} placeholder={t('start.walk.value')} defaultValue={draft.value} onChange={(e) => set({ value: e.target.value })} /> : null}
          <Text>{t('start.walk.ask')}</Text>
          <Select spacing="compact" options={teams} value={teams.find((o) => o.value === draft.team) ?? null} onChange={(o) => set({ team: o?.value })} />
          <ActionButton kind="plain" onPress={add}>{t('start.walk.addRule')}</ActionButton>
        </Inline>
      )}
      {missing ? <Text size="small" color="color.text.warning">{t('start.walk.ruleMissing')}</Text> : null}
    </Stack>
  );
}

/**
 * The walk. setup: { config, canEdit } for the picked project, or null while it loads. server: getProgress's walk.
 * onSaved(setup): a step saved. onDemo: go to the demo instead. onFinish: the last step is done.
 */
export function Walk({ projectKey, project, options, onPick, setup, server, onSaved, onDemo, onFinish }) {
  const config = setup?.config ?? null;
  const done = stepsDone(config, server);
  const [open, setOpen] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const details = useDetails(config, projectKey);
  const opened = useRef(null);
  const ro = Boolean(setup && !setup.canEdit);

  // A new project opens on its first step not done, once its setup is read.
  useEffect(() => {
    if (!config || opened.current === projectKey) return;
    opened.current = projectKey;
    setOpen(firstOpen(done, true));
  }, [projectKey, config]);

  async function save(next) {
    setBusy(true);
    setError(null);
    const res = await run('saveRules', { projectKey, config: next });
    setBusy(false);
    if (res.error) { setError(res.error); return false; }
    onSaved({ config: res.data.config, canEdit: true });
    return true;
  }

  async function forward() {
    const i = open;
    if (WALK[i] === 'details' && !ro) {
      const next = withDetails(config, details.chosen());
      if (JSON.stringify(next) !== JSON.stringify(config) && !(await save(next))) return;
    }
    if (i === WALK.length - 1) onFinish();
    else setOpen(i + 1);
  }

  const counts = (n) => (n === 1 ? t('start.count.ruleOne') : t('start.count.rules', { count: n }));
  const body = (key) => {
    if (key === 'project') return <Box xcss={shortPick}><Picked id="start-project" label={t('start.pick')} options={options} value={project} onChange={(o) => o && onPick(o)} /></Box>;
    if (!config) return <Text>{t('shared.loading')}</Text>;
    if (key === 'details') {
      return (
        <Stack space="space.075">
          <Picked id="start-details" label={t('start.walk.details')} isMulti isDisabled={ro} options={details.options} value={details.now} onChange={(v) => details.setPicks(v ?? [])} />
          <Text size="small" color="color.text.subtlest">{t('start.walk.detailsHint')}</Text>
        </Stack>
      );
    }
    if (key === 'teams') return <TeamsStep config={config} projectKey={projectKey} save={save} ro={ro} />;
    if (key === 'rules') return <RulesStep config={config} save={save} ro={ro} />;
    return (
      <Stack space="space.150">
        <Text>{t('start.walk.try', { project: projectKey })}</Text>
        <Box><ActionButton kind="plain" onPress={() => router.navigate(`/browse/${projectKey}`)}>{t('start.open', { project: projectKey })}</ActionButton></Box>
        <Inline space="space.050" alignBlock="center" shouldWrap>
          <Text size="small" color="color.text.subtlest">{t('start.walk.tryDemoAsk')}</Text>
          <Button appearance="subtle" spacing="compact" iconAfter="arrow-right" onClick={onDemo}>{t('start.paths.demo.title')}</Button>
        </Inline>
      </Stack>
    );
  };

  return (
    <Stack space="space.100">
      {walkRows(done, open, Boolean(project)).map(({ key, i, state }) => {
        if (state === 'open') {
          return (
            <Panel key={key} tone="open">
              <Stack space="space.200">
                <Inline space="space.100" alignBlock="center">
                  <StepMark state={done[key] || (key === 'project' && project) ? 'done' : 'open'} />
                  <Heading as="h3" size="small">{t(`start.steps.${key}.title`)}</Heading>
                </Inline>
                {ro && i > 0 && i < WALK.length - 1 ? <SectionMessage appearance="warning"><Text>{t('start.walk.readOnly', { project: projectKey })}</Text></SectionMessage> : null}
                {body(key)}
                {error ? <ErrorNote code={error.code} params={error.params} /> : null}
                <Inline space="space.100" alignInline="end">
                  {i > 0 ? <ActionButton kind="quiet" onPress={() => setOpen(i - 1)}>{t('start.back')}</ActionButton> : null}
                  <ActionButton kind="primary" isLoading={busy} isDisabled={!project} onPress={forward}>{t(i === WALK.length - 1 ? 'start.finish' : 'start.next')}</ActionButton>
                </Inline>
              </Stack>
            </Panel>
          );
        }
        const line = state === 'done' ? doneLine(key, config, project, counts) : '';
        return (
          <Panel key={key} padding="space.150">
            <Inline space="space.100" alignBlock="center">
              <StepMark state={state} />
              <Box xcss={GROW}>
                <Inline space="space.100" alignBlock="baseline" shouldWrap>
                  <Text color={state === 'todo' ? 'color.text.subtlest' : undefined}>{t(`start.steps.${key}.label`)}</Text>
                  {line ? <Text size="small" color="color.text.subtlest">{line}</Text> : null}
                </Inline>
              </Box>
              {state === 'done' ? <ActionButton kind="quiet" onPress={() => setOpen(i)}>{t('start.change')}</ActionButton> : null}
            </Inline>
          </Panel>
        );
      })}
    </Stack>
  );
}
