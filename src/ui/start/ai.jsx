// "Set it up with AI": pick the project, then Rovo asks one thing at a time, or takes it all in one message.
// While Rovo works, the checklist beside this box ticks itself off (Rovo saves once, at the end).
import React, { useState } from 'react';
import { Box, Heading, Inline, Label, List, ListItem, Lozenge, Select, Spinner, Stack, TextArea } from '@forge/react';
import { Text } from '../shared/Text.jsx';
import { ActionButton } from '../shared/ui.jsx';
import { t } from '../shared/text.js';
import { NEEDS } from './model.js';
import { Panel, GROW } from './parts.jsx';

/** project: the picked { label, value }. ask(prompt): opens Rovo with it. working: Rovo was asked and is not done. */
export function WithAi({ project, options, onPick, hasRovo, ask, openRovo, working }) {
  const [all, setAll] = useState(false);
  const [text, setText] = useState(null);
  const key = project?.value ?? '';
  const example = text ?? t('start.ai.example', { project: key || 'EVT' });

  if (working) {
    return (
      <Panel padding="space.150">
        <Inline space="space.150" alignBlock="center">
          <Spinner size="medium" label={t('start.ai.updates')} />
          <Box xcss={GROW}>
            <Stack space="space.025">
              <Text weight="bold">{t('start.ai.working', { project: key })}</Text>
              <Text size="small" color="color.text.subtlest">{t('start.ai.workingHint')}</Text>
            </Stack>
          </Box>
          <ActionButton kind="quiet" onPress={openRovo}>{t('start.ai.openRovo')}</ActionButton>
        </Inline>
      </Panel>
    );
  }
  return (
    <Panel>
      <Stack space="space.200">
        <Stack space="space.050">
          <Label labelFor="start-ai-project">{t('start.pick')}</Label>
          <Box><Select inputId="start-ai-project" spacing="compact" options={options} value={project} onChange={(o) => o && onPick(o)} /></Box>
        </Stack>
        {hasRovo ? null : <Text size="small" color="color.text.warning">{t('start.ai.noRovo')}</Text>}
        <Stack space="space.075">
          <ActionButton kind="primary" isDisabled={!hasRovo || !key} onPress={() => ask(t('start.ai.prompt', { project: key }))}>{t('start.ai.setUp')}</ActionButton>
          <Text size="small" color="color.text.subtlest">{t('start.ai.hint')}</Text>
        </Stack>
        <Box><ActionButton kind="quiet" onPress={() => setAll(!all)}>{`${all ? '▾' : '▸'} ${t('start.ai.sayAll')}`}</ActionButton></Box>
        {all ? (
          <Stack space="space.150">
            <Heading as="h4" size="xsmall">{t('start.ai.needs')}</Heading>
            <List type="ordered">
              {NEEDS.map(([need, level]) => (
                <ListItem key={need}>
                  <Inline space="space.075" alignBlock="center" shouldWrap>
                    <Text>{t(`start.ai.need.${need}`)}</Text>
                    <Lozenge appearance={level === 'optional' ? 'default' : 'inprogress'}>{t(`start.ai.level.${level}`)}</Lozenge>
                  </Inline>
                </ListItem>
              ))}
            </List>
            <Stack space="space.050">
              <Label labelFor="start-ai-text">{t('start.ai.fill')}</Label>
              <TextArea id="start-ai-text" value={example} minimumRows={3} onChange={(e) => setText(e.target.value)} />
            </Stack>
            <Box><ActionButton kind="plain" isDisabled={!hasRovo || !example.trim()} onPress={() => ask(example)}>{t('start.ai.send')}</ActionButton></Box>
          </Stack>
        ) : null}
      </Stack>
    </Panel>
  );
}
