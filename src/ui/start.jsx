// Get started: the page Jira links from Manage apps after install. What the app does, then the steps to try it.
// It has no project on screen, so it lists the projects the person can see and opens the chosen one's page.
import React, { useEffect, useState } from 'react';
import ForgeReconciler, { Box, Heading, Inline, Select, Stack } from '@forge/react';
import { rovo, router } from '@forge/bridge';
import { Text } from './shared/Text.jsx';
import { ActionButton, ErrorNote } from './shared/ui.jsx';
import { addStrings, t } from './shared/text.js';
import { call } from './shared/call.js';
import { Steps } from './shared/Steps.jsx';
import { pickable, startStep } from './shared/steps.js';
import { Card, Page } from './page/parts.jsx';
import startStrings from '../../locales/parts/en/start.json';

addStrings(startStrings);

const PAGE_MODULE = 'okay-page'; // the project page, as in the manifest
const AGENT = { type: 'forge', agentKey: 'okay-agent', agentName: 'Ok to Change' }; // the Rovo agent, as in the manifest
const open = (projectKey) => router.navigate({ target: 'module', moduleKey: PAGE_MODULE, projectKey });

/** One project that already uses the app: its name, what it has, and Open. */
function SetUpRow({ project }) {
  const counts = t('start.setUp.counts', { details: project.details, rules: project.rules, teams: project.teams });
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

function App() {
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  const [picked, setPicked] = useState(null);
  const [hasRovo, setHasRovo] = useState(false);

  useEffect(() => {
    call('getStarted').then((res) => (res.error ? setError(res.error) : setData(res.data)));
    rovo.isEnabled().then(setHasRovo, () => setHasRovo(false));
  }, []);

  const options = data ? pickable(data) : [];
  const chosen = picked ?? options[0] ?? null;

  const actions = {
    open: options.length ? (
      <Inline space="space.100" alignBlock="center" shouldWrap>
        <Box><Select appearance="default" spacing="compact" options={options} value={chosen} onChange={(o) => o && setPicked(o)} /></Box>
        <ActionButton kind="primary" isDisabled={!chosen} onPress={() => chosen && open(chosen.value)}>{t('start.open')}</ActionButton>
      </Inline>
    ) : data ? <Text size="small" color="color.text.warning">{t('start.noProjects')}</Text> : null,
    rovo: hasRovo ? (
      <Box><ActionButton kind="quiet" onPress={() => rovo.open({ ...AGENT, prompt: t('shared.steps.rovo.prompt') })}>{t('start.askRovo')}</ActionButton></Box>
    ) : null,
  };

  return (
    <Page>
      <Stack space="space.300">
        <Stack space="space.100">
          <Heading as="h2" size="medium">{t('start.tagline')}</Heading>
          <Text>{t('start.what.watch')}</Text>
          <Text>{t('start.what.hold')}</Text>
          <Text>{t('start.what.see')}</Text>
        </Stack>

        <Card>
          <Box padding="space.200">
            <Stack space="space.150">
              <Heading as="h3" size="small">{t('shared.steps.title')}</Heading>
              {error ? <ErrorNote code={error.code} params={error.params} /> : null}
              {!data && !error ? <Text>{t('shared.loading')}</Text> : null}
              {data ? <Steps current={startStep(data)} actions={actions} /> : null}
            </Stack>
          </Box>
        </Card>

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
