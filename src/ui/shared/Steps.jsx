// Numbered steps: done ones get a tick, the current one is highlighted, later ones wait.
import React from 'react';
import { Box, Inline, Stack, xcss } from '@forge/react';
import { Text } from './Text.jsx';
import { t } from './text.js';
import { stepStates } from './steps.js';

const BADGE = xcss({ width: '24px', height: '24px', minWidth: '24px', borderRadius: 'radius.full' });
const ROW = xcss({ borderRadius: 'radius.medium', width: '100%' });
const LOOK = {
  done: { bg: 'color.background.success.bold', text: 'color.text.inverse' },
  now: { bg: 'color.background.brand.bold', text: 'color.text.inverse' },
  next: { bg: 'color.background.neutral', text: 'color.text.subtle' },
};

/** current: the key of the step to highlight. actions: { [key]: node } shown under that step. */
export function Steps({ current, actions = {} }) {
  return (
    <Stack space="space.050">
      {stepStates(current).map((s) => (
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
  );
}
