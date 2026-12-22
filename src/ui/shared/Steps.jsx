// Numbered steps: done ones get a tick, the next one to do is highlighted, later ones wait. Above them, "3 of 5 done".
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Box, Inline, ProgressBar, Stack, xcss } from '@forge/react';
import { Text } from './Text.jsx';
import { t } from './text.js';
import { POLL_MS, STEPS, doneCount, shouldPoll, stepStates } from './steps.js';

const visible = () => typeof document === 'undefined' || document.visibilityState !== 'hidden';

/**
 * The steps for one project: [done, asked]. load() is one getProgress call. key: the project, or null for none yet.
 * Read again every few seconds while shouldPoll says so and the page is in view, so the list ticks itself off while
 * Rovo works in the side panel. Call asked() when Ask Rovo is pressed, to keep reading for longer.
 * keys: the steps load() answers in data.steps, so reading stops once each one is done.
 */
export function useProgress(load, key, keys = STEPS) {
  const [done, setDone] = useState(null);
  const [wake, setWake] = useState(0);
  const times = useRef({ loadedAt: Date.now(), askedAt: 0 });
  const latest = useRef(null);
  const busy = useRef(false);

  // The first read, and again when another project is picked. Nothing ticked if it cannot be read.
  useEffect(() => {
    if (key === null) return undefined;
    let live = true;
    latest.current = null;
    setDone(null);
    times.current.loadedAt = Date.now();
    load().then((res) => {
      if (!live) return;
      latest.current = res?.data?.steps ?? {};
      setDone(latest.current);
    });
    return () => { live = false; };
  }, [key]);

  // Then every few seconds, while it is worth it. One read at a time; a failed read keeps the last answer.
  useEffect(() => {
    if (key === null) return undefined;
    let live = true;
    const timer = setInterval(async () => {
      const state = { now: Date.now(), ...times.current, done: latest.current, keys };
      if (latest.current && !shouldPoll(state)) return clearInterval(timer);
      if (!latest.current || busy.current || !visible()) return undefined;
      busy.current = true;
      const res = await load();
      busy.current = false;
      if (live && res?.data?.steps) {
        latest.current = res.data.steps;
        setDone(res.data.steps);
      }
      return undefined;
    }, POLL_MS);
    return () => { live = false; clearInterval(timer); };
  }, [key, wake]);

  const asked = useCallback(() => {
    times.current.askedAt = Date.now();
    setWake((n) => n + 1);
  }, []);
  return [done, asked];
}

const BADGE = xcss({ width: '24px', height: '24px', minWidth: '24px', borderRadius: 'radius.full' });
const ROW = xcss({ borderRadius: 'radius.medium', width: '100%' });
const LOOK = {
  done: { bg: 'color.background.success.bold', text: 'color.text.inverse' },
  now: { bg: 'color.background.brand.bold', text: 'color.text.inverse' },
  next: { bg: 'color.background.neutral', text: 'color.text.subtle' },
};

/** "3 of 5 done" and a bar. done: { [step]: true } from getProgress, or null while it loads. */
export function Progress({ done }) {
  if (!done) return <Text size="small" color="color.text.subtle">{t('shared.loading')}</Text>;
  const count = doneCount(done);
  const words = t('shared.steps.progress', { done: count, total: STEPS.length });
  return (
    <Stack space="space.075">
      <Text size="small" weight="medium" color={count === STEPS.length ? 'color.text.success' : undefined}>{count === STEPS.length ? t('shared.steps.allDone') : words}</Text>
      <ProgressBar value={count / STEPS.length} appearance={count === STEPS.length ? 'success' : 'default'} ariaLabel={words} />
    </Stack>
  );
}

/** done: { [step]: true }, or null while it loads. actions: { [key]: node } shown under that step. progress: show the bar above. */
export function Steps({ done, actions = {}, progress = true }) {
  return (
    <Stack space="space.100">
      {progress ? <Progress done={done} /> : null}
      <Stack space="space.050">
        {stepStates(done ?? {}).map((s) => (
          <Box key={s.key} xcss={ROW} padding="space.100" backgroundColor={s.state === 'now' ? 'color.background.selected' : undefined}>
            <Inline space="space.150" alignBlock="start">
              <Box xcss={BADGE} backgroundColor={LOOK[s.state].bg} paddingBlock="space.025">
                <Inline alignInline="center">
                  <Text size="small" weight="bold" color={LOOK[s.state].text}>{s.state === 'done' ? '✓' : String(s.n)}</Text>
                </Inline>
              </Box>
              <Stack space="space.050">
                <Text weight={s.state === 'now' ? 'bold' : 'medium'} color={s.state === 'next' ? 'color.text.subtle' : undefined}>
                  {t(`shared.steps.${s.key}.title`)}{s.optional ? ` ${t('shared.steps.optional')}` : ''}
                </Text>
                <Text size="small" color="color.text.subtle">{t(`shared.steps.${s.key}.text`)}</Text>
                {actions[s.key] ?? null}
              </Stack>
            </Inline>
          </Box>
        ))}
      </Stack>
    </Stack>
  );
}
