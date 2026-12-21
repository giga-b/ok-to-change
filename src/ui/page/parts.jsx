// Small layout pieces for the page: aligned columns, gray header row, fold-out card.
import React from 'react';
import { Box, Icon, Inline, Pressable, Stack, xcss } from '@forge/react';
import { CloseButton, TitleRow } from '../shared/ui.jsx';
import { Text } from '../shared/Text.jsx';

const widths = {};
const widthStyle = (w) => (widths[w] ??= xcss({ width: w, minWidth: w }));
const mins = {};
const minStyle = (w) => (mins[w] ??= xcss({ minWidth: w }));

const card = xcss({ borderColor: 'color.border', borderStyle: 'solid', borderWidth: 'border.width', borderRadius: 'radius.large', overflow: 'hidden', width: '100%' });
const scroll = xcss({ overflowX: 'auto', width: '100%' });
const line = xcss({ borderBottomColor: 'color.border', borderBottomStyle: 'solid', borderBottomWidth: 'border.width' });
const plain = xcss({ width: '100%' });
const fill = xcss({ flexGrow: 1, flexBasis: '0px', minWidth: '0px' });
const page = xcss({ width: '100%', minWidth: '0px' });

/** Every tab sits in one of these, so a wide table scrolls inside its card and the page keeps its width. */
export const Page = ({ children }) => <Box xcss={page}>{children}</Box>;
export const Card = ({ children }) => <Box xcss={card}>{children}</Box>;
/** A table that scrolls sideways when the window is narrower than min. */
export const Table = ({ min, children }) => <Box xcss={scroll}><Box xcss={minStyle(min)}>{children}</Box></Box>;
/** One cell. w is a CSS width such as '140px'. With no w it takes the room that is left. */
export const Cell = ({ w, children }) => <Box xcss={w ? widthStyle(w) : fill}>{children}</Box>;

/** Column titles on gray, or on white under a gray title row (isPlain). cols = [{ w, label }]. */
export function HeaderRow({ cols, isPlain }) {
  return (
    <Box xcss={line} backgroundColor={isPlain ? 'elevation.surface' : 'color.background.accent.gray.subtlest'} paddingBlock={isPlain ? 'space.100' : 'space.150'} paddingInline="space.200">
      <Inline space="space.150" alignBlock="center">
        {cols.map((c, i) => (
          <Cell key={c.label || i} w={c.w}>
            <Text weight="bold" size="small" color="color.text.subtle">{c.label}</Text>
          </Cell>
        ))}
      </Inline>
    </Box>
  );
}

const TONES = { bad: 'color.background.danger', warn: 'color.background.warning', sub: 'elevation.surface.sunken' };
/**
 * A table row, centered. tone: undefined | 'bad' | 'warn' | 'sub' (belongs to the row above, so it is indented). isLast leaves out the line under it.
 * below: a full width line under the cells, for long text that would not fit in a column.
 */
export function Row({ children, tone, isLast, below }) {
  const cells = <Inline space="space.150" alignBlock="center">{children}</Inline>;
  return (
    <Box xcss={isLast ? plain : line} backgroundColor={TONES[tone]} paddingBlock={tone === 'sub' ? 'space.150' : 'space.100'} paddingInlineStart={tone === 'sub' ? 'space.600' : 'space.200'} paddingInlineEnd="space.200">
      {below ? <Stack space="space.100">{cells}{below}</Stack> : cells}
    </Box>
  );
}

/** Gray title row that toggles. The arrow shows if it is open. The body shows only while open. isFlush: no padding. */
export function Fold({ title, hint, open, onToggle, isFlush, children }) {
  return (
    <Card>
      <TitleRow title={title} sub={hint} onPress={onToggle} isOpen={open} />
      {open ? <Box padding={isFlush ? 'space.0' : 'space.200'}>{children}</Box> : null}
    </Card>
  );
}

const chip = xcss({ borderColor: 'color.border', borderStyle: 'solid', borderWidth: 'border.width', borderRadius: 'radius.small' });
const chipOn = xcss({ borderColor: 'color.border.selected', borderStyle: 'solid', borderWidth: 'border.width', borderRadius: 'radius.small' });
const chipPress = xcss({ borderRadius: 'radius.small' });

/** A picture and a name in a thin box. onPress opens it, onRemove adds the x. flag adds a small warning icon; it is the icon's label. */
export function Chip({ picture, name, on, onPress, onRemove, removeLabel, flag }) {
  const body = (
    <Inline space="space.100" alignBlock="center">
      {picture}<Text>{name}</Text>
      {flag ? <Icon glyph="warning" label={flag} size="small" color="color.icon.warning" /> : null}
    </Inline>
  );
  return (
    <Box xcss={on ? chipOn : chip} paddingBlock="space.050" paddingInline="space.075" backgroundColor={on ? 'color.background.selected' : 'elevation.surface'}>
      <Inline space="space.050" alignBlock="center">
        {onPress ? <Pressable backgroundColor="color.background.neutral.subtle" padding="space.0" onClick={onPress} xcss={chipPress}>{body}</Pressable> : body}
        {onRemove ? <CloseButton label={removeLabel} onPress={onRemove} /> : null}
      </Inline>
    </Box>
  );
}

/** Wraps a clickable swatch so the chosen one gets a blue border. */
const chosen = xcss({ borderColor: 'color.border.selected', borderStyle: 'solid', borderWidth: 'border.width.selected', borderRadius: 'radius.small' });
const idle = xcss({ borderColor: 'color.border.inverse', borderStyle: 'solid', borderWidth: 'border.width.selected', borderRadius: 'radius.small' });
export const Pick = ({ on, children }) => <Box xcss={on ? chosen : idle}>{children}</Box>;
