// "Set it up with AI": pick the project, then Rovo asks one thing at a time, or takes it all in one message.
// After Rovo is asked, a calm note says the checklist beside this box ticks itself off (Rovo saves once, at the end).
import React, { useState } from 'react';
import { Box, Button, Heading, Icon, Inline, Label, List, ListItem, Lozenge, Pressable, Select, Stack, TextArea } from '@forge/react';
import { Text } from '../shared/Text.jsx';
import { t } from '../shared/text.js';
import { NEEDS } from './model.js';
import { Panel, GROW } from './parts.jsx';

/** project: the picked { label, value }. ask(prompt): opens Rovo with it. asked: Rovo was asked and the list is not done. */
export function WithAi({ project, options, onPick, hasRovo, ask, openRovo, asked }) {
  const [all, setAll] = useState(false);
  const [text, setText] = useState(null);
  const key = project?.value ?? '';
  const example = text ?? t('start.ai.example', { project: key || 'EVT' });

  return (
    <Panel>
      <Stack space="space.200">
        {asked ? (
          <Box backgroundColor="color.background.information" padding="space.150">
            <Inline space="space.100" alignBlock="center">
              <Icon glyph="info" label="" size="small" color="color.icon.information" />
              <Box xcss={GROW}><Text>{t('start.ai.asked')}</Text></Box>
              <Button appearance="subtle" spacing="compact" onClick={openRovo}>{t('start.ai.openRovo')}</Button>
            </Inline>
          </Box>
        ) : null}
        <Stack space="space.050">
          <Label labelFor="start-ai-project">{t('start.pick')}</Label>
          <Box><Select inputId="start-ai-project" spacing="compact" options={options} value={project} onChange={(o) => o && onPick(o)} /></Box>
        </Stack>
        {hasRovo ? null : <Text size="small" color="color.text.warning">{t('start.ai.noRovo')}</Text>}
        <Stack space="space.075">
          <Button appearance="primary" shouldFitContainer iconBefore="premium" isDisabled={!hasRovo || !key} onClick={() => ask(t('start.ai.prompt', { project: key }))}>{t('start.ai.setUp')}</Button>
          <Text size="small" color="color.text.subtlest">{t('start.ai.hint')}</Text>
        </Stack>
        {/* No padding, so it lines up with the button's left edge. A Button keeps its own padding. */}
        <Box>
          <Pressable padding="space.0" backgroundColor="color.background.neutral.subtle" onClick={() => setAll(!all)}>
            <Inline space="space.075" alignBlock="center">
              <Icon glyph={all ? 'chevron-down' : 'chevron-right'} label="" size="small" color="color.icon.subtle" />
              <Text weight="medium" color="color.text.subtle">{t('start.ai.sayAll')}</Text>
            </Inline>
          </Pressable>
        </Box>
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
              <TextArea key={`ai-${key}`} id="start-ai-text" defaultValue={example} minimumRows={3} onChange={(e) => setText(e.target.value)} />
            </Stack>
            <Box><Button iconBefore="send" isDisabled={!hasRovo || !example.trim()} onClick={() => ask(example)}>{t('start.ai.send')}</Button></Box>
          </Stack>
        ) : null}
      </Stack>
    </Panel>
  );
}
