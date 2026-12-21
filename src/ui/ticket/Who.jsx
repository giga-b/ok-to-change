// "Because ..." groups and the rows of teams and blockers under them. Used by the preview and the waiting box.
import React from 'react';
import { Box, Inline, Stack } from '@forge/react';
import { Text } from '../shared/Text.jsx';
import { Rule, TeamTile } from '../shared/ui.jsx';
import { names, t } from '../shared/text.js';
import { say } from './say.js';

const BLOCK_TILE = { icon: 'link', color: 'gray' };

export function WhoRow({ row, right }) {
  return (
    <Box paddingBlock="space.075" paddingInline="space.200">
      <Inline spread="space-between" alignBlock="center" space="space.150">
        <Inline space="space.150" alignBlock="center">
          <TeamTile team={row.blockers ? BLOCK_TILE : row.team} />
          <Stack>
            <Text weight="semibold">{say(row.label)}</Text>
            {row.sub ? <Text size="small" color="color.text.subtle">{say(row.sub)}</Text> : null}
          </Stack>
        </Inline>
        {right ?? null}
      </Inline>
    </Box>
  );
}

/** groups come from model.groupNeeds. rowFor(id) returns a model.whoRow. rightFor(id) is the status on the right. */
export function WhoGroups({ groups, rowFor, rightFor }) {
  return groups.map((group) => (
    <Stack key={group.ids.join('|')}>
      <Rule />
      <Box paddingBlockStart="space.150" paddingBlockEnd="space.050" paddingInline="space.200">
        <Text size="small" color="color.text.subtle">{t('ticket.because', { why: names(group.reasons.map(say)) })}</Text>
      </Box>
      <Box paddingBlockEnd="space.100">
        <Stack>{group.ids.map((id) => <WhoRow key={id} row={rowFor(id)} right={rightFor(id)} />)}</Stack>
      </Box>
    </Stack>
  ));
}
