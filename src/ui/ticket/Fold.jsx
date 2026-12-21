// A row that opens and closes. UI Kit has no accordion, so this is a pressable row with an arrow.
import React, { useState } from 'react';
import { Box, Icon, Inline, Pressable, Stack, xcss } from '@forge/react';
import { Text } from '../shared/Text.jsx';
import { Rule } from '../shared/ui.jsx';

const ROW = xcss({ width: '100%', ':hover': { backgroundColor: 'color.background.neutral.subtle.hovered' } });

export function Fold({ title, right, onOpen, children }) {
  const [open, setOpen] = useState(false);
  const toggle = () => {
    setOpen(!open);
    if (!open && onOpen) onOpen();
  };
  return (
    <Stack>
      <Rule />
      <Pressable backgroundColor="color.background.neutral.subtle" paddingBlock="space.150" paddingInline="space.200" onClick={toggle} xcss={ROW}>
        <Inline spread="space-between" alignBlock="center" space="space.100" shouldWrap>
          <Inline space="space.100" alignBlock="center">
            <Icon glyph={open ? 'chevron-down' : 'chevron-right'} label="" size="small" color="color.icon.information" />
            <Text weight="medium" color="color.link">{title}</Text>
          </Inline>
          {right ?? null}
        </Inline>
      </Pressable>
      {/* Lined up with the title text, after the arrow. */}
      {open ? <Box paddingInlineStart="space.500" paddingInlineEnd="space.200" paddingBlockStart="space.100" paddingBlockEnd="space.200">{children}</Box> : null}
    </Stack>
  );
}
