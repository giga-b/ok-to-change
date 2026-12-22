// Get started: Jira's Get started page for the app, also listed under Apps in the Jira settings sidebar (okay-admin).
// The mark and tagline, how far the picked project is, and three ways to start: with Rovo, step by step, or on a
// demo project with sample tickets. It has no project on screen, so it lists the projects the person can see.
import React, { useCallback, useEffect, useState } from 'react';
import ForgeReconciler, { Box, Inline, Stack, xcss } from '@forge/react';
import { rovo, router } from '@forge/bridge';
import { Text } from './shared/Text.jsx';
import { ErrorNote } from './shared/ui.jsx';
import { addStrings, t } from './shared/text.js';
import { call } from './shared/call.js';
import { useProgress } from './shared/Steps.jsx';
import { POLL_AFTER_ASK_MS, firstPick, pickable } from './shared/steps.js';
import { run } from './page/api.js';
import { AGENT, PAGE_MODULE, WALK, doneCount, doneLine, stepsDone } from './start/model.js';
import { Checklist, DoneView, Foot, Header, Strip, Ways } from './start/parts.jsx';
import { WithAi } from './start/ai.jsx';
import { Walk } from './start/walk.jsx';
import { Demo } from './start/demo.jsx';
import startStrings from '../../locales/parts/en/start.json';

addStrings(startStrings);

// One width for the strip, the cards and the boxes below, so their right edges match. The right padding keeps
// Jira's floating Rovo button off the boxes on a narrow page.
const PAGE = xcss({ maxWidth: '808px', width: '100%' });
// With the AI way the checklist comes first. Beside the box when there is room; on top of it when the page is
// narrow, as when Rovo's side panel is open. UI Kit cannot reorder, so first in the row is also first when it wraps.
const SIDE = xcss({ flexGrow: 1, minWidth: '240px' });
const MAIN = xcss({ flexGrow: 3, minWidth: '340px' });

const openProject = (projectKey) => router.navigate({ target: 'module', moduleKey: PAGE_MODULE, projectKey });

/** The picked project's setup, { config, canEdit }, or null while it loads. load() reads it again. */
function useSetupOf(key) {
  const [setup, setSetup] = useState(null);
  const load = useCallback(async () => {
    if (!key) return;
    const res = await run('getRules', { projectKey: key });
    setSetup(res.error ? null : { config: res.data.config, canEdit: res.data.canEdit });
  }, [key]);
  useEffect(() => {
    setSetup(null);
    load();
  }, [key]);
  return [setup, load, setSetup];
}

function App() {
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  const [picked, setPicked] = useState(null);
  const [hasRovo, setHasRovo] = useState(false);
  const [path, setPath] = useState(null);
  const [asked, setAsked] = useState(0);
  const [finished, setFinished] = useState(false);
  const [again, setAgain] = useState(false);

  useEffect(() => {
    call('getStarted').then((res) => (res.ok ? setData(res.data) : setError(res.error)));
    rovo.isEnabled().then(setHasRovo, () => setHasRovo(false));
  }, []);

  const options = data ? pickable(data) : [];
  const chosen = picked ?? firstPick(data ?? {}, options);
  const key = chosen?.value ?? null;

  // The five steps for the picked project, read again every few seconds while Rovo may be working on it.
  const load = () => call('getProgress', { projectKey: key }).then((res) => (res.ok ? { ok: true, data: { steps: res.data.walk } } : res));
  const [server, keepReading] = useProgress(load, key, WALK);
  const [setup, reloadSetup, setSetup] = useSetupOf(key);
  // Rovo saved something: read the setup again, so the checklist shows what it made.
  useEffect(() => { if (server) reloadSetup(); }, [JSON.stringify(server)]);
  // The "Rovo is open" note goes when the list stops reading again, as Rovo may have stopped long before.
  useEffect(() => {
    if (!asked) return undefined;
    const timer = setTimeout(() => setAsked(0), POLL_AFTER_ASK_MS);
    return () => clearTimeout(timer);
  }, [asked]);

  const done = stepsDone(setup?.config, server);
  const allDone = doneCount(done) === WALK.length;
  const ask = (prompt) => {
    rovo.open({ ...AGENT, prompt });
    keepReading();
    setAsked(Date.now());
  };
  const pick = (o) => { setPicked(o); setAsked(0); setFinished(false); };
  const choose = (p) => { setPath(p); setFinished(false); setAsked(0); };
  const counts = (n) => (n === 1 ? t('start.count.ruleOne') : t('start.count.rules', { count: n }));
  const lines = Object.fromEntries(WALK.map((k) => [k, doneLine(k, setup?.config, chosen, counts)]));

  if (error) return <ErrorNote code={error.code} params={error.params} />;
  if (!data) return <Text>{t('shared.loading')}</Text>;

  if (key && (finished || (allDone && !again && path !== 'demo'))) {
    return (
      <Box xcss={PAGE} paddingInlineEnd="space.600">
        <Stack space="space.400">
          <Header />
          <DoneView
            project={key} detail={setup?.config?.fields?.[0]?.name ?? t('start.done.detail')} hasRovo={hasRovo} onAsk={ask}
            onOpen={() => openProject(key)} onAnother={() => { setAgain(true); setFinished(false); setPath(null); }}
          />
        </Stack>
      </Box>
    );
  }

  return (
    <Box xcss={PAGE} paddingInlineEnd="space.600">
      <Stack space="space.300">
        <Header />
        {key ? <Strip project={key} done={done} /> : null}
        {options.length ? null : <Text color="color.text.warning">{t('start.noProjects')}</Text>}
        <Ways chosen={path} onChoose={choose} />
        {path === 'ai' ? (
          <Inline space="space.300" alignBlock="start" shouldWrap>
            <Box xcss={SIDE}><Checklist done={done} lines={lines} /></Box>
            <Box xcss={MAIN}>
              <WithAi project={chosen} options={options} onPick={pick} hasRovo={hasRovo} ask={ask} openRovo={() => rovo.open(AGENT)} asked={Boolean(asked) && !allDone} />
            </Box>
          </Inline>
        ) : null}
        {path === 'walk' && key ? (
          <Walk
            projectKey={key} project={chosen} options={options} onPick={pick} setup={setup} server={server}
            onSaved={setSetup} onDemo={() => choose('demo')} onFinish={() => setFinished(true)}
          />
        ) : null}
        {path === 'demo' ? <Demo demo={data.demo} onChanged={(demo) => setData((d) => ({ ...d, demo }))} /> : null}
        {path ? <Foot /> : null}
      </Stack>
    </Box>
  );
}

ForgeReconciler.render(<React.StrictMode><App /></React.StrictMode>);
