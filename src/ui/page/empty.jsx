import React, { useEffect, useRef, useState } from 'react';
import { Box, Heading, Inline, Select, Stack } from '@forge/react';
import { router } from '@forge/bridge';
import { Text } from '../shared/Text.jsx';
import { ActionButton, ErrorNote } from '../shared/ui.jsx';
import { Steps, useProgress } from '../shared/Steps.jsx';
import { newlyDone } from '../shared/steps.js';
import { t } from '../shared/text.js';
import { run } from './api.js';
import { firstTemplate, useSetup } from './setup.js';

// The sample sets the server offers. Read at render time, after the strings are added.
const templates = () => ['event', 'release', 'itsm'].map((value) => ({ label: t(`page.empty.${value}`), value }));

/** The notes worth showing once. The portal note is left out: the Rules tab keeps it on show in a service project. */
export const onceNotes = (notes) => notes.filter((n) => n !== 'service-portal');

/** The notes setup returned. */
export function Notes({ notes, size }) {
  return onceNotes(notes).map((n) => <Text key={n} size={size} color="color.text.warning">{t(`page.note.${n}`)}</Text>);
}

/** The picked sample set, or until someone picks one, the right first one for this kind of project. */
function useTemplate() {
  const { type } = useSetup();
  const options = templates();
  const [picked, setPicked] = useState(null);
  return [picked ?? options.find((o) => o.value === firstTemplate(type)), (o) => o && setPicked(o), options];
}

/**
 * For Jira admins only: a link to the Get started page, which Manage apps no longer shows. The server builds the
 * address from the app's own ids, and sends none to anyone else, so nothing shows for them.
 */
export function StartLink() {
  const [url, setUrl] = useState(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    run('startLink').then((res) => setUrl(res.data?.url ?? null));
  }, []);
  if (!url) return null;
  // Noted first, so Get started opens on this project. It opens anyway if the note fails.
  const open = async () => {
    setBusy(true);
    await run('startFrom');
    router.navigate(url);
  };
  return (
    <Inline space="space.100" alignBlock="center" shouldWrap>
      <Text size="small" color="color.text.subtle">{t('page.start.text')}</Text>
      <ActionButton kind="plain" isLoading={busy} onPress={open}>{t('page.start.open')}</ActionButton>
    </Inline>
  );
}

/**
 * A first visit: the getting-started steps, ticked off from what is really saved (getProgress), and again every few
 * seconds while Rovo may be setting the project up. The template step holds the picker: add sample tickets, or go
 * and set up rules. onSetUp: something was set up elsewhere, such as by Rovo, so the page should load again.
 */
export default function Empty({ onAdded, onOwn, onSetUp = () => {} }) {
  const [template, setTemplate, options] = useTemplate();
  const { changed } = useSetup();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const [done] = useProgress(() => run('getProgress'), 'page');
  const before = useRef(null);

  // A setup or sample tickets that came from somewhere else, such as Rovo: every tab loads again.
  useEffect(() => {
    const was = before.current;
    before.current = done;
    if (was && newlyDone(was, done).some((k) => k === 'open' || k === 'template')) {
      changed('overview');
      onSetUp();
    }
  }, [done]);

  async function add() {
    setBusy(true);
    setError(null);
    const res = await run('addSamples', { template: template.value });
    setBusy(false);
    if (res.error) setError(res.error);
    else {
      onAdded(res.data?.notes ?? []);
      changed('overview');
    }
  }

  const pick = (
    <Stack space="space.100">
      <Inline space="space.100" alignBlock="center" shouldWrap>
        <Box>
          <Select
            appearance="default"
            spacing="compact"
            options={options}
            value={template}
            placeholder={t('page.empty.pick')}
            onChange={setTemplate}
            isDisabled={busy}
          />
        </Box>
        <ActionButton kind="primary" onPress={add} isLoading={busy}>{t('page.empty.add')}</ActionButton>
        <ActionButton kind="plain" onPress={onOwn} isDisabled={busy}>{t('page.empty.own')}</ActionButton>
      </Inline>
      {error ? <ErrorNote code={error.code} params={error.params} /> : null}
    </Stack>
  );

  return (
    <Box padding="space.300">
      <Stack space="space.150">
        <Heading as="h3" size="medium">{t('page.empty.title')}</Heading>
        <Text color="color.text.subtle">{t('page.empty.text')}</Text>
        <Steps done={done} actions={{ template: pick }} />
        <StartLink />
      </Stack>
    </Box>
  );
}

/** Rules page: add a sample set again, or remove the samples. Only for project admins. */
export function SampleTools({ onChanged }) {
  const [template, setTemplate, options] = useTemplate();
  const { changed } = useSetup();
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
    changed('rules');
    return onChanged();
  }

  return (
    <Stack space="space.150">
      <Text color="color.text.subtle">{t('page.samples.text')}</Text>
      <Inline space="space.100" alignBlock="center" shouldWrap>
        <Box>
          <Select appearance="default" spacing="compact" options={options} value={template} onChange={setTemplate} isDisabled={Boolean(busy)} />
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
