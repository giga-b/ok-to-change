// The blue bar on sample tickets: pick who you act as, finish the blocker, or change the value from outside.
// It can also remove all sample tickets, so nobody has to find the Rules page first.
import React from 'react';
import { Box, Heading, Inline, Lozenge, Pressable, Stack, xcss } from '@forge/react';
import { router } from '@forge/bridge';
import { Text } from '../shared/Text.jsx';
import { ActionButton, ErrorNote, Panel, PanelBody } from '../shared/ui.jsx';
import { t } from '../shared/text.js';
import { actAsLabel } from '../shared/people.js';
import { sampleBar } from './model.js';

const BAR = xcss({ borderRadius: 'radius.small' });
const BADGE = xcss({ borderRadius: 'radius.small' });
const PAGE_MODULE = 'okay-page'; // the jira:projectPage key in manifest.yml

/** Opens the app's project page. Its Rules tab has the sample tools. */
export function PageLink({ projectKey }) {
  return (
    <Inline>
      <ActionButton kind="quiet" onPress={() => router.navigate({ target: 'module', moduleKey: PAGE_MODULE, projectKey })}>{t('ticket.sample.openPage', { app: t('shared.app') })}</ActionButton>
    </Inline>
  );
}

export function SampleBar({ view, as, busy, onAs, onFinish, onOutside, onRemove }) {
  const bar = sampleBar(view);
  return (
    <Box backgroundColor="color.background.information" paddingBlock="space.100" paddingInline="space.150" xcss={BAR}>
      <Stack space="space.050">
        <Inline space="space.100" alignBlock="center" shouldWrap>
          <Pressable onClick={onRemove} padding="space.0" backgroundColor="color.background.neutral.subtle" xcss={BADGE}>
            <Lozenge appearance="information" isBold>{t('shared.sample')}</Lozenge>
          </Pressable>
          <Text size="small" color="color.text.subtle">{t('shared.actAs')}</Text>
          {view.people.map((person) => (
            <ActionButton key={person.as || 'asker'} kind="plain" isSelected={person.as === as} isDisabled={Boolean(busy)} onPress={() => onAs(person.as)}>
              {actAsLabel(person)}
            </ActionButton>
          ))}
          {bar.finish ? <ActionButton kind="plain" isLoading={busy === 'finish'} isDisabled={Boolean(busy)} onPress={onFinish}>{t('ticket.sample.finish', { key: bar.finish })}</ActionButton> : null}
          {bar.outside ? <ActionButton kind="plain" isLoading={busy === 'outside'} isDisabled={Boolean(busy)} onPress={onOutside}>{t('ticket.sample.outside')}</ActionButton> : null}
        </Inline>
        {/* Bottom right, as on the Overview sample bar. Only for people who may remove the samples. */}
        {bar.canRemove ? (
          <Inline alignInline="end">
            <ActionButton kind="quiet" isDisabled={Boolean(busy)} onPress={onRemove}>{t('ticket.sample.remove')}</ActionButton>
          </Inline>
        ) : null}
      </Stack>
    </Box>
  );
}

/** step 'ask': are you sure? step 'denied': only an admin can. */
export function RemoveSamples({ view, step, busy, error, onYes, onNo }) {
  if (step === 'denied') {
    return (
      <Panel><PanelBody>
        <Stack space="space.100">
          <Text>{t('ticket.sample.notAdmin')}</Text>
          <Inline space="space.100" shouldWrap>
            <PageLink projectKey={view.issue.projectKey} />
            <ActionButton kind="plain" onPress={onNo}>{t('ticket.sample.keep')}</ActionButton>
          </Inline>
        </Stack>
      </PanelBody></Panel>
    );
  }
  return (
    <Panel tone="bad"><PanelBody>
      <Stack space="space.100">
        <Heading as="h3" size="small">{t('ticket.sample.removeTitle')}</Heading>
        <Text>{t('ticket.sample.removeWhat')}</Text>
        <Text>{t('ticket.sample.addBack')}</Text>
        {error ? <ErrorNote code={error.code} params={error.params} /> : null}
        <Inline space="space.100" alignBlock="center" shouldWrap>
          <ActionButton kind="no" isLoading={busy === 'removeSamples'} onPress={onYes}>{t('ticket.sample.removeYes')}</ActionButton>
          <ActionButton kind="plain" isDisabled={busy === 'removeSamples'} onPress={onNo}>{t('ticket.sample.keep')}</ActionButton>
          <PageLink projectKey={view.issue.projectKey} />
        </Inline>
      </Stack>
    </PanelBody></Panel>
  );
}
