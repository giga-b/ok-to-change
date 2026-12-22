// "Try it with sample data": one demo project with a template and sample tickets, so nobody plays on real work.
// The server makes the Jira project the first time, as the person, and uses it again after Remove.
import React, { useState } from 'react';
import { Box, Inline, Label, Select, Stack } from '@forge/react';
import { router } from '@forge/bridge';
import { Text } from '../shared/Text.jsx';
import { ActionButton, ErrorNote } from '../shared/ui.jsx';
import { t } from '../shared/text.js';
import { run } from '../page/api.js';
import { PAGE_MODULE, TEMPLATES } from './model.js';
import { Panel } from './parts.jsx';

/** demo: { key, name, ready } from getStarted, or null. onChanged(demo): made or removed. */
export function Demo({ demo, onChanged }) {
  const options = TEMPLATES.map((value) => ({ value, label: t(`start.templates.${value}`) }));
  const [template, setTemplate] = useState(options[0]);
  const [busy, setBusy] = useState('');
  const [error, setError] = useState(null);
  const [removed, setRemoved] = useState(false);

  async function act(name, payload) {
    setBusy(name);
    setError(null);
    const res = await run(name, payload);
    setBusy('');
    if (res.error) return setError(res.error);
    setRemoved(name === 'removeDemo');
    return onChanged(res.data.demo);
  }

  return (
    <Panel>
      <Stack space="space.200">
        {demo?.ready ? (
          <Stack space="space.150">
            <Text>{t('start.demo.ready', { project: `${demo.name} (${demo.key})` })}</Text>
            <Inline space="space.100" shouldWrap>
              <ActionButton kind="primary" onPress={() => router.navigate({ target: 'module', moduleKey: PAGE_MODULE, projectKey: demo.key })}>{t('start.demo.open')}</ActionButton>
              <ActionButton kind="quiet" isLoading={busy === 'removeDemo'} onPress={() => act('removeDemo')}>{t('start.demo.remove')}</ActionButton>
            </Inline>
          </Stack>
        ) : (
          <Stack space="space.150">
            {removed ? <Text color="color.text.success">{t('start.demo.removed')}</Text> : null}
            <Stack space="space.050">
              <Label labelFor="start-demo-template">{t('start.demo.template')}</Label>
              <Box><Select inputId="start-demo-template" spacing="compact" options={options} value={template} onChange={(o) => o && setTemplate(o)} /></Box>
            </Stack>
            <Text color="color.text.subtle">{demo ? t('start.demo.again', { project: demo.key }) : t('start.demo.make')}</Text>
            <Box><ActionButton kind="primary" isLoading={busy === 'makeDemo'} onPress={() => act('makeDemo', { template: template.value })}>{t(demo ? 'start.demo.setUpAgain' : 'start.demo.create')}</ActionButton></Box>
          </Stack>
        )}
        {error ? <ErrorNote code={error.code} params={error.params} /> : null}
      </Stack>
    </Panel>
  );
}
