// The blue bar on sample tickets: pick who you act as, finish the blocker, or change the value from outside.
import React from 'react';
import { Box, Inline, Lozenge, xcss } from '@forge/react';
import { Text } from '../shared/Text.jsx';
import { ActionButton } from '../shared/ui.jsx';
import { t } from '../shared/text.js';
import { actAsLabel } from '../shared/people.js';
import { sampleBar } from './model.js';

const BAR = xcss({ borderRadius: 'radius.small' });

export function SampleBar({ view, as, busy, onAs, onFinish, onOutside }) {
  const bar = sampleBar(view);
  return (
    <Box backgroundColor="color.background.information" paddingBlock="space.100" paddingInline="space.150" xcss={BAR}>
      <Inline space="space.100" alignBlock="center" shouldWrap>
        <Lozenge appearance="information" isBold>{t('shared.sample')}</Lozenge>
        <Text size="small" color="color.text.subtle">{t('shared.actAs')}</Text>
        {view.people.map((person) => (
          <ActionButton key={person.as || 'asker'} kind="plain" isSelected={person.as === as} isDisabled={Boolean(busy)} onPress={() => onAs(person.as)}>
            {actAsLabel(person)}
          </ActionButton>
        ))}
        {bar.finish ? <ActionButton kind="plain" isLoading={busy === 'finish'} isDisabled={Boolean(busy)} onPress={onFinish}>{t('ticket.sample.finish', { key: bar.finish })}</ActionButton> : null}
        {bar.outside ? <ActionButton kind="plain" isLoading={busy === 'outside'} isDisabled={Boolean(busy)} onPress={onOutside}>{t('ticket.sample.outside')}</ActionButton> : null}
      </Inline>
    </Box>
  );
}
