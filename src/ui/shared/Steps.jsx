// Numbered steps: done ones get a tick, the next one to do is highlighted, later ones wait. Above them, "3 of 5 done".
import React from 'react';
import { Box, Inline, ProgressBar, Stack, xcss } from '@forge/react';
import { Text } from './Text.jsx';
import { t } from './text.js';
import { STEPS, doneCount, stepStates } from './steps.js';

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
