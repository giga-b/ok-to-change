// Get started: Jira's Get started page for the app, also listed under Apps in the Jira settings sidebar (okay-admin).
// What the app does, then two ways to start:
// step by step, or with Rovo. It has no project on screen, so it lists the projects the person can see.
import React, { useEffect, useState } from 'react';
import ForgeReconciler, { Box, CodeBlock, Heading, Inline, Label, Select, Stack, xcss } from '@forge/react';
import { rovo, router } from '@forge/bridge';
import { Text } from './shared/Text.jsx';
import { ActionButton, ErrorNote } from './shared/ui.jsx';
import { addStrings, t } from './shared/text.js';
import { call } from './shared/call.js';
import { Progress, Steps, useProgress } from './shared/Steps.jsx';
import { firstPick, nextStep, pickable } from './shared/steps.js';
import { Card, Page } from './page/parts.jsx';
import startStrings from '../../locales/parts/en/start.json';

addStrings(startStrings);

const PAGE_MODULE = 'okay-page'; // the project page, as in the manifest
const AGENT = { type: 'forge', agentKey: 'okay-agent', agentName: 'Ok to Change' }; // the Rovo agent, as in the manifest
// The prompts for "Set it up with AI", the most useful first.
export const PROMPTS = ['setup', 'rule', 'team', 'waiting', 'change'];
const open = (projectKey) => router.navigate({ target: 'module', moduleKey: PAGE_MODULE, projectKey });
const askRovo = (prompt) => rovo.open({ ...AGENT, prompt });
const PICKER = 'start-project'; // ties the Project label to its picker
/** "1 detail", "3 details". */
const count = (what, n) => (n === 1 ? t(`start.setUp.${what}One`) : t(`start.setUp.${what}s`, { count: n }));
/** A prompt with the picked project in it, so Rovo never has to ask which one. */
export const promptFor = (key, project) => t(`start.ai.prompts.${key}.text`, { project: project || 'EVT' });
const CHOICE = xcss({ borderRadius: 'radius.large', borderWidth: 'border.width', borderStyle: 'solid', borderColor: 'color.border', flexGrow: 1, minWidth: '260px' });

/** One project that already uses the app: its name, what it has, and Open. */
function SetUpRow({ project }) {
  const counts = t('start.setUp.counts', { details: count('detail', project.details), rules: count('rule', project.rules), teams: count('team', project.teams) });
  const warn = project.noGroup === 1 ? t('start.setUp.noGroupOne') : project.noGroup > 1 ? t('start.setUp.noGroupMany', { count: project.noGroup }) : '';
  return (
    <Box padding="space.150">
      <Inline space="space.200" alignBlock="center" spread="space-between">
        <Stack space="space.025">
          <Text weight="medium">{`${project.name} (${project.key})`}</Text>
          <Text size="small" color="color.text.subtle">{counts}</Text>
          {warn ? <Text size="small" color="color.text.warning">{warn}</Text> : null}
        </Stack>
        <ActionButton kind="plain" onPress={() => open(project.key)}>{t('start.open')}</ActionButton>
      </Inline>
    </Box>
  );
}

/** One of the two ways to start. The chosen one is highlighted; the other stays, to switch back. */
function Choice({ path, chosen, onChoose }) {
  const isOn = chosen === path;
  return (
    <Box xcss={CHOICE} padding="space.200" backgroundColor={isOn ? 'color.background.selected' : 'elevation.surface'}>
      <Stack space="space.100">
        <Heading as="h3" size="small">{t(`start.paths.${path}.title`)}</Heading>
        <Text size="small" color="color.text.subtle">{t(`start.paths.${path}.text`)}</Text>
        <Box><ActionButton kind={isOn ? 'primary' : 'plain'} isSelected={isOn} onPress={() => onChoose(path)}>{t(`start.paths.${path}.title`)}</ActionButton></Box>
      </Stack>
    </Box>
  );
}

/** "Set it up with AI": what Rovo can do, then the prompts to paste, each with Ask Rovo when Rovo is on. onAsk: one was sent. */
function WithAi({ project, hasRovo, onAsk }) {
  return (
    <Card>
      <Box padding="space.200">
        <Stack space="space.200">
          <Stack space="space.100">
            <Text>{t('start.ai.intro')}</Text>
            <Text size="small" color="color.text.subtle">{t('start.ai.how')}</Text>
            <Text size="small" color="color.text.subtle">{t('start.ai.yours')}</Text>
            {hasRovo ? null : <Text size="small" color="color.text.warning">{t('start.ai.noRovo')}</Text>}
          </Stack>
          {PROMPTS.map((key, i) => {
            const prompt = promptFor(key, project);
            return (
              <Stack key={key} space="space.075">
                <Text weight="medium">{`${i + 1}. ${t(`start.ai.prompts.${key}.label`)}`}</Text>
                <CodeBlock text={prompt} language="text" shouldWrapLongLines />
                {hasRovo ? <Box><ActionButton kind={i === 0 ? 'primary' : 'plain'} onPress={() => { askRovo(prompt); onAsk(); }}>{t('start.askRovo')}</ActionButton></Box> : null}
              </Stack>
            );
          })}
        </Stack>
      </Box>
    </Card>
  );
}

function App() {
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  const [picked, setPicked] = useState(null);
  const [hasRovo, setHasRovo] = useState(false);
  const [path, setPath] = useState(null);

  useEffect(() => {
    call('getStarted').then((res) => (res.error ? setError(res.error) : setData(res.data)));
    rovo.isEnabled().then(setHasRovo, () => setHasRovo(false));
  }, []);

  const options = data ? pickable(data) : [];
  const chosen = picked ?? firstPick(data ?? {}, options);
  const key = chosen?.value ?? null;

  // The steps for the chosen project: read again when another one is picked, and every few seconds while Rovo works.
  const [done, asked] = useProgress(() => call('getProgress', { projectKey: key }), key);
  const ask = (prompt) => { askRovo(prompt); asked(); };

  const openButton = <Box><ActionButton kind="primary" isDisabled={!key} onPress={() => key && open(key)}>{t('start.open')}</ActionButton></Box>;
  const now = nextStep(done ?? {});
  const actions = {
    ...(now && now !== 'rovo' ? { [now]: openButton } : {}),
    rovo: hasRovo ? <Box><ActionButton kind="plain" onPress={() => ask(promptFor('waiting', key))}>{t('start.askRovo')}</ActionButton></Box> : null,
  };

  return (
    <Page>
      <Stack space="space.300">
        <Stack space="space.100">
          <Heading as="h2" size="medium">{t('start.tagline')}</Heading>
          <Text>{t('start.what.watch')}</Text>
          <Text>{t('start.what.hold')}</Text>
          <Text>{t('start.what.see')}</Text>
          <Text color="color.text.subtle">{t('start.vsAutomation')}</Text>
        </Stack>

        <Card>
          <Box padding="space.200">
            <Stack space="space.150">
              {error ? <ErrorNote code={error.code} params={error.params} /> : null}
              {!data && !error ? <Text>{t('shared.loading')}</Text> : null}
              {data && !options.length ? <Text color="color.text.warning">{t('start.noProjects')}</Text> : null}
              {options.length ? (
                // The label above its picker, as on a form: a Label keeps a margin on top, so beside the box it sits high.
                <Stack space="space.050">
                  <Label labelFor={PICKER}>{t('start.pick')}</Label>
                  <Inline space="space.100" alignBlock="center" shouldWrap>
                    <Box><Select inputId={PICKER} appearance="default" spacing="compact" options={options} value={chosen} onChange={(o) => o && setPicked(o)} /></Box>
                    <ActionButton kind="plain" isDisabled={!key} onPress={() => key && open(key)}>{t('start.open')}</ActionButton>
                  </Inline>
                </Stack>
              ) : null}
              {key ? <Progress done={done} /> : null}
            </Stack>
          </Box>
        </Card>

        <Stack space="space.150">
          <Heading as="h3" size="small">{t('start.paths.title')}</Heading>
          <Inline space="space.200" alignBlock="stretch" shouldWrap>
            <Choice path="ai" chosen={path} onChoose={setPath} />
            <Choice path="walk" chosen={path} onChoose={setPath} />
          </Inline>
        </Stack>

        {path === 'ai' ? <WithAi project={key} hasRovo={hasRovo} onAsk={asked} /> : null}
        {path === 'walk' ? (
          <Card>
            <Box padding="space.200">
              <Stack space="space.150">
                <Heading as="h3" size="small">{t('shared.steps.title')}</Heading>
                <Steps done={done} actions={actions} progress={false} />
              </Stack>
            </Box>
          </Card>
        ) : null}

        {data?.setUp?.length ? (
          <Card>
            <Box padding="space.200" paddingBlockEnd="space.0">
              <Heading as="h3" size="small">{t('start.setUp.title')}</Heading>
            </Box>
            {data.setUp.map((p) => <SetUpRow key={p.id} project={p} />)}
          </Card>
        ) : null}

        <Text size="small" color="color.text.subtle">{t('start.whoSees')}</Text>
      </Stack>
    </Page>
  );
}

ForgeReconciler.render(<React.StrictMode><App /></React.StrictMode>);
