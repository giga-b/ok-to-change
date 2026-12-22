// A button that opens a short list. The choices stay hidden until someone asks for them.
import React, { useState } from 'react';
import { Box, Inline, Popup, Pressable, Stack, xcss } from '@forge/react';
import { ActionButton, TeamTile } from './ui.jsx';
import { Text } from './Text.jsx';

const LIST = xcss({ minWidth: '200px', maxHeight: '320px', overflowY: 'auto' });
const ITEM = xcss({ width: '100%', borderRadius: 'radius.small', ':hover': { backgroundColor: 'color.background.neutral.subtle.hovered' } });

/**
 * items = [{ id, name, team? }]. onPick(id) runs and the list closes. top is shown above the list, for a search box.
 * Pass isOpen and onOpen to control it from outside. hasArrow={false} leaves out the small arrow, to match plain buttons beside it.
 */
export function Menu({ label, items, onPick, empty, top, isOpen, onOpen, hasArrow = true }) {
  const [own, setOwn] = useState(false);
  const open = isOpen ?? own;
  const setOpen = onOpen ?? setOwn;
  return (
    <Popup
      isOpen={open}
      onClose={() => setOpen(false)}
      placement="bottom-start"
      content={() => (
        <Box padding="space.100" xcss={LIST}>
          <Stack space="space.050">
            {top ?? null}
            {items.map((item) => (
              <Pressable
                key={item.id} backgroundColor="color.background.neutral.subtle" paddingBlock="space.075" paddingInline="space.100" xcss={ITEM}
                onClick={() => { setOpen(false); onPick(item.id); }}
              >
                <Inline space="space.100" alignBlock="center">
                  {item.team ? <TeamTile team={item.team} size={24} /> : null}
                  <Text>{item.name}</Text>
                </Inline>
              </Pressable>
            ))}
            {items.length ? null : <Box padding="space.100"><Text color="color.text.subtle">{empty}</Text></Box>}
          </Stack>
        </Box>
      )}
      trigger={() => <ActionButton kind="add" hasMenu={hasArrow} onPress={() => setOpen(!open)}>{label}</ActionButton>}
    />
  );
}
