// The look of a team or a detail: icons first, then colors. Teams and details both use this, so they always look the same.
import React from 'react';
import { Box, Icon, Inline, Pressable, Stack, xcss } from '@forge/react';
import { Text } from '../shared/Text.jsx';
import { ActionButton, TeamTile } from '../shared/ui.jsx';
import { glyph } from '../shared/icons.js';
import { t } from '../shared/text.js';
import { Pick } from './parts.jsx';
import * as m from './model.js';

// Capped, so the icons wrap into rows instead of one long line across the page.
const box = xcss({ borderColor: 'color.border', borderStyle: 'solid', borderWidth: 'border.width', borderRadius: 'radius.small', width: '100%', maxWidth: '560px' });

/** One choice: the colored tile, or the plain icon at the same size when there is no color. */
function Preview({ look, label }) {
  if (m.COLORS.includes(look.color)) return <TeamTile team={look} label={label} />;
  return (
    <Box padding="space.100">
      <Inline alignBlock="center" alignInline="center"><Icon glyph={glyph(look.icon)} label={label} size="small" /></Inline>
    </Box>
  );
}

const Choice = ({ on, look, label, onPress }) => (
  <Pick on={on}>
    <Pressable onClick={onPress} padding="space.050" backgroundColor="color.background.neutral.subtle"><Preview look={look} label={label} /></Pressable>
  </Pick>
);

/**
 * item = { name, icon, color? }. kind 'team' or 'detail' decides the icons offered and whether "No color" is one of the colors.
 * onChange(patch) gets { icon } or { color } (color null means no color). top is shown under the title, above the icons.
 */
export function LookPicker({ item, kind, onChange, onClose, top }) {
  const icons = m.lookIcons(kind);
  const hasColor = m.COLORS.includes(item.color);
  return (
    <Box xcss={box} padding="space.200">
      <Stack space="space.150">
        <Text weight="bold">{t('page.rules.look.title', { name: item.name })}</Text>
        {top ?? null}
        <Text size="small" weight="bold">{t('page.rules.look.icon')}</Text>
        <Inline space="space.050" shouldWrap>
          {icons.map((icon) => (
            <Choice key={icon} on={item.icon === icon} look={{ ...item, icon }} label={t(`page.rules.teams.icons.${icon}`)} onPress={() => onChange({ icon })} />
          ))}
        </Inline>
        <Text size="small" weight="bold">{t('page.rules.look.color')}</Text>
        <Inline space="space.050" shouldWrap>
          {m.lookNone(kind) ? <Choice on={!hasColor} look={{ ...item, color: null }} label={t('page.rules.look.none')} onPress={() => onChange({ color: null })} /> : null}
          {m.COLORS.map((color) => (
            <Choice key={color} on={item.color === color} look={{ ...item, color }} label={t(`page.rules.teams.colors.${color}`)} onPress={() => onChange({ color })} />
          ))}
        </Inline>
        <Inline><ActionButton kind="plain" onPress={onClose}>{t('page.rules.teams.closeEdit')}</ActionButton></Inline>
      </Stack>
    </Box>
  );
}
