// A small lasting note on the Rules tab of a service project: the hold works for agents, not on the customer portal.
// Hidden for good with the x, the same way a tip is hidden.
import React from 'react';
import { Box, Icon, Inline, xcss } from '@forge/react';
import { Text } from '../shared/Text.jsx';
import { CloseButton } from '../shared/ui.jsx';
import { t } from '../shared/text.js';
import { useTips } from '../shared/tips.js';
import { useSetup } from './setup.js';

const SHAPE = xcss({ borderRadius: 'radius.small' });
const GROW = xcss({ flexGrow: 1, minWidth: '0px' });

export function PortalNote() {
  const { type } = useSetup();
  const tips = useTips();
  if (type !== 'service_desk' || !tips.loaded || tips.isHidden('portal')) return null;
  return (
    <Box backgroundColor="color.background.information" paddingBlock="space.075" paddingInline="space.150" xcss={SHAPE}>
      <Inline space="space.100" alignBlock="center">
        <Icon glyph="information" label="" size="small" color="color.icon.information" />
        <Box xcss={GROW}><Text size="small">{t('page.note.service-portal')}</Text></Box>
        <CloseButton label={t('page.portal.hide')} onPress={() => tips.hide('portal')} />
      </Inline>
    </Box>
  );
}
