import React, { useState } from 'react';
import { Box, Heading, Inline, Select, Stack } from '@forge/react';
import { Text } from '../shared/Text.jsx';
import { ActionButton, ErrorNote } from '../shared/ui.jsx';
import { t } from '../shared/text.js';
import { run } from './api.js';

// The sample sets the server offers. Read at render time, after the strings are added.
const templates = () => ['event', 'release', 'itsm'].map((value) => ({ label: t(`page.empty.${value}`), value }));

/** The notes setup returned, such as a service project's portal note. */
export function Notes({ notes, size }) {
  return notes.map((n) => <Text key={n} size={size} color="color.text.warning">{t(`page.note.${n}`)}</Text>);
}

/** "Nothing here yet": add sample tickets, or go and set up rules. */
export default function Empty({ onAdded, onOwn }) {
  const options = templates();
  const [template, setTemplate] = useState(options[0]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);

  async function add() {
    setBusy(true);
    setError(null);
    const res = await run('addSamples', { template: template.value });
    setBusy(false);
    if (res.error) setError(res.error);
    else onAdded(res.data?.notes ?? []);
  }

  return (
    <Box padding="space.400" backgroundColor="color.background.neutral.subtle">
      <Stack space="space.150" alignInline="center">
        <Heading as="h3" size="medium">{t('page.empty.title')}</Heading>
        <Text align="center" color="color.text.subtle">{t('page.empty.text')}</Text>
        <Box>
          <Select
            appearance="default"
            spacing="compact"
            options={options}
            value={template}
            placeholder={t('page.empty.pick')}
            onChange={(o) => o && setTemplate(o)}
            isDisabled={busy}
          />
        </Box>
        <Inline space="space.100" alignBlock="center">
          <ActionButton kind="primary" onPress={add} isLoading={busy}>{t('page.empty.add')}</ActionButton>
          <ActionButton kind="plain" onPress={onOwn} isDisabled={busy}>{t('page.empty.own')}</ActionButton>
        </Inline>
        {error ? <ErrorNote code={error.code} params={error.params} /> : null}
      </Stack>
    </Box>
  );
}

/** Rules page: add a sample set again, or remove the samples. Only for project admins. */
export function SampleTools({ onChanged }) {
  const options = templates();
  const [template, setTemplate] = useState(options[0]);
  const [busy, setBusy] = useState('');
  const [done, setDone] = useState('');
  const [notes, setNotes] = useState([]);
  const [error, setError] = useState(null);

  async function act(name, payload, word) {
    setBusy(name);
    setError(null);
    setDone('');
    setNotes([]);
    const res = await run(name, payload);
    setBusy('');
    if (res.error) return setError(res.error);
    setDone(word);
    setNotes(res.data?.notes ?? []);
    return onChanged();
  }

  return (
    <Stack space="space.150">
      <Text color="color.text.subtle">{t('page.samples.text')}</Text>
      <Inline space="space.100" alignBlock="center" shouldWrap>
        <Box>
          <Select appearance="default" spacing="compact" options={options} value={template} onChange={(o) => o && setTemplate(o)} isDisabled={Boolean(busy)} />
        </Box>
        <ActionButton kind="primary" onPress={() => act('addSamples', { template: template.value }, t('page.samples.added'))} isLoading={busy === 'addSamples'}>{t('page.empty.add')}</ActionButton>
        <ActionButton kind="quiet" onPress={() => act('removeSamples', undefined, t('page.sample.removed'))} isLoading={busy === 'removeSamples'}>{t('page.sample.remove')}</ActionButton>
      </Inline>
      {done ? <Text color="color.text.success">{done}</Text> : null}
      <Notes notes={notes} />
      {error ? <ErrorNote code={error.code} params={error.params} /> : null}
    </Stack>
  );
}
