// Shared building blocks. Lane 3 imports these too. Colors are design tokens only, so dark mode works.
import React from 'react';
import { Box, Heading, Icon, Inline, LoadingButton, Pressable, Spinner, Stack, xcss, Lozenge } from '@forge/react';
import { Text } from './Text.jsx';
import { COLORS, color, glyph } from './icons.js';
import { has, t } from './text.js';
import { useTips } from './tips.js';

// ---- small pieces ----------------------------------------------------------------------------------------------

const TILE_SHAPE = xcss({ borderRadius: 'radius.small' });
const CHIP_SHAPE = xcss({ borderRadius: 'radius.full', width: '24px' });
const ROUND = { 24: 'space.050', 32: 'space.100' };

/** The colored square with a team icon. size is in pixels: 24 or 32 (default). */
/** label is only for a tile that is a button by itself. */
export function TeamTile({ team, size = 32, label = '' }) {
  const hue = color(team?.color);
  return (
    <Box backgroundColor={`color.background.accent.${hue}.subtler`} padding={ROUND[size] ?? ROUND[32]} xcss={TILE_SHAPE}>
      <Inline alignBlock="center" alignInline="center">
        <Icon glyph={glyph(team?.icon)} label={label} size="small" color={`color.icon.accent.${hue}`} />
      </Inline>
    </Box>
  );
}

/** A detail's icon. With a color it gets a colored square like a team; without one it keeps the plain look. plain = icon color then. */
export function FieldIcon({ field, plain }) {
  if (COLORS.includes(field?.color)) return <TeamTile team={field} size={24} />;
  return <Icon glyph={glyph(field?.icon)} label="" size="small" {...(plain ? { color: plain } : {})} />;
}

const AVATAR_COLORS = ['blue', 'teal', 'green', 'magenta', 'purple', 'orange'];
const initials = (name) => name.split(/\s+/).filter(Boolean).map((w) => w[0]).join('').slice(0, 2).toUpperCase();
const hash = (name) => [...name].reduce((sum, c) => sum + c.charCodeAt(0), 0);

/** A round badge with initials, then the name. Works for sample people with no account. */
export function PersonChip({ person }) {
  const name = person?.name || t('shared.someone');
  return (
    <Inline space="space.075" alignBlock="center">
      <Box backgroundColor={`color.background.accent.${AVATAR_COLORS[hash(name) % AVATAR_COLORS.length]}.bolder`} paddingBlock="space.050" xcss={CHIP_SHAPE}>
        <Inline alignInline="center">
          <Text size="small" weight="bold" color="color.text.inverse">{initials(name)}</Text>
        </Inline>
      </Box>
      <Text>{name}</Text>
    </Inline>
  );
}

const LOZENGE = { wait: 'warning', done: 'success', bad: 'danger', info: 'information', idle: 'neutral' };

/** kind: wait, done, bad, info, idle. */
export function StatusTag({ kind = 'idle', text }) {
  return <Inline><Lozenge appearance={LOZENGE[kind] ?? 'neutral'} isBold={kind !== 'idle' && kind !== 'info'}>{text}</Lozenge></Inline>;
}

// ---- buttons ---------------------------------------------------------------------------------------------------

const LOOKS = {
  yes: { bg: 'color.background.success.bold', hover: 'color.background.success.bold.hovered', text: 'color.text.inverse', border: 'color.border.success' },
  no: { bg: 'color.background.danger', hover: 'color.background.danger.hovered', text: 'color.text.danger', border: 'color.border.danger' },
  add: { bg: 'color.background.information', hover: 'color.background.information.hovered', text: 'color.text.information', border: 'color.border.information' },
  off: { bg: 'color.background.disabled', hover: 'color.background.disabled', text: 'color.text.disabled', border: 'color.border.disabled' },
};
const PRESS_STYLE = Object.fromEntries(Object.entries(LOOKS).map(([kind, look]) => [kind, xcss({
  borderRadius: 'radius.small', borderStyle: 'solid', borderWidth: 'border.width', borderColor: look.border,
  ':hover': { backgroundColor: look.hover },
})]));
const BUTTON = { primary: 'primary', plain: 'default', quiet: 'subtle' };

/**
 * kind: primary, yes (green), no (soft red), add (soft blue), plain, quiet.
 * The children are the label. isLoading shows a spinner and blocks a second press. isSelected marks a chosen option.
 * hasMenu adds a small arrow (colored kinds only). isCompact makes it short, for a row of buttons in a table.
 */
export function ActionButton({ kind = 'plain', onPress, isDisabled = false, isLoading = false, isSelected = false, hasMenu = false, isCompact = false, children }) {
  const blocked = isDisabled || isLoading;
  if (LOOKS[kind]) {
    const look = blocked ? LOOKS.off : LOOKS[kind];
    return (
      <Pressable backgroundColor={look.bg} paddingBlock={isCompact ? 'space.025' : 'space.075'} paddingInline={isCompact ? 'space.100' : 'space.150'} isDisabled={blocked} onClick={blocked ? undefined : onPress} xcss={PRESS_STYLE[blocked ? 'off' : kind]}>
        <Inline space="space.075" alignBlock="center">
          {isLoading ? <Spinner size="small" label={t('shared.loading')} /> : null}
          <Text weight="medium" size={isCompact ? 'small' : undefined} color={look.text}>{children}</Text>
          {hasMenu ? <Icon glyph="chevron-down" label="" size="small" color="color.icon.information" /> : null}
        </Inline>
      </Pressable>
    );
  }
  return (
    <LoadingButton appearance={BUTTON[kind] ?? 'default'} spacing={isCompact ? 'compact' : 'default'} isDisabled={isDisabled} isLoading={isLoading} isSelected={isSelected} onClick={onPress}>
      {children}
    </LoadingButton>
  );
}

/** A small warning with an icon, for something the person should act on. children is the text. */
export function WarningNote({ children }) {
  return (
    <Box backgroundColor="color.background.warning" padding="space.100">
      <Inline space="space.100" alignBlock="start">
        <Icon glyph="warning" label="" size="small" color="color.icon.warning" />
        <Text size="small">{children}</Text>
      </Inline>
    </Box>
  );
}

/** A small x with no background, for closing or taking something out. */
export function CloseButton({ label, onPress }) {
  return (
    <Pressable backgroundColor="color.background.neutral.subtle" padding="space.050" onClick={onPress} xcss={CLOSE}>
      <Icon glyph="cross" label={label} size="small" />
    </Pressable>
  );
}
const CLOSE = xcss({ borderRadius: 'radius.small', ':hover': { backgroundColor: 'color.background.neutral.subtle.hovered' } });

// ---- layout ----------------------------------------------------------------------------------------------------

const TONES = {
  plain: { bg: 'elevation.surface', border: 'color.border', width: '1px' },
  wait: { bg: 'color.background.warning', border: 'color.border.warning', width: '2px' },
  good: { bg: 'color.background.success', border: 'color.border.success', width: '2px' },
  bad: { bg: 'color.background.danger', border: 'color.border.danger', width: '2px' },
};
const TONE_STYLE = Object.fromEntries(Object.entries(TONES).map(([tone, look]) => [tone, xcss({
  borderRadius: 'radius.large', borderStyle: 'solid', borderWidth: look.width, borderColor: look.border, overflow: 'hidden',
})]));

/** tone: plain, wait (amber), good (green), bad (red). */
export function Panel({ tone = 'plain', children }) {
  const look = TONES[tone] ?? TONES.plain;
  return <Box backgroundColor={look.bg} xcss={TONE_STYLE[tone] ?? TONE_STYLE.plain}>{children}</Box>;
}

/** Padding for the content of a panel. */
export function PanelBody({ children }) {
  return <Box paddingBlock="space.150" paddingInline="space.200">{children}</Box>;
}

const LINE = xcss({ height: '1px' });
/** A thin dividing line. */
export function Rule() {
  return <Box backgroundColor="color.border" xcss={LINE} />;
}

/**
 * The gray first row of a panel. It looks the same everywhere.
 * onPress turns the whole row into a toggle (used by folds). isOpen then draws the arrow.
 */
export function TitleRow({ icon, title, sub, right, onPress, isOpen }) {
  const row = (
    <Box backgroundColor={TITLE_BG} paddingBlock="space.150" paddingInline="space.200">
      <Inline spread="space-between" alignBlock="center" space="space.100" shouldWrap>
        <Inline alignBlock="center" space="space.100">
          {onPress ? <Icon glyph={isOpen ? 'chevron-down' : 'chevron-right'} label="" size="small" /> : null}
          {icon ? <Icon glyph={glyph(icon)} label="" size="small" /> : null}
          <Heading as="h3" size="small">{title}</Heading>
          {sub ? <Text size="small" color="color.text.subtle">{sub}</Text> : null}
        </Inline>
        {right ?? null}
      </Inline>
    </Box>
  );
  return onPress ? <Pressable backgroundColor={TITLE_BG} padding="space.0" onClick={onPress} xcss={FULL}>{row}</Pressable> : row;
}
const TITLE_BG = 'color.background.accent.gray.subtlest'; // solid, so it stays gray on a yellow or red panel
const FULL = xcss({ width: '100%' });

/** The same change for a table cell: the field name on top, then "old -> new". */
export function ChangeCell({ from, to, field }) {
  return (
    <Stack>
      <Text size="small" color="color.text.subtle">{field}</Text>
      <Inline space="space.050" alignBlock="center" shouldWrap>
        <Text>{from || t('shared.empty')}</Text>
        <Icon glyph="arrow-right" label={t('shared.changesTo')} size="small" color="color.icon.subtle" />
        <Text weight="bold">{to || t('shared.empty')}</Text>
      </Inline>
    </Stack>
  );
}

/** One changed detail: Field  old -> new. Pass the field NAME, not its id. */
export function ChangeLine({ from, to, field }) {
  return (
    <Inline space="space.100" alignBlock="center" shouldWrap>
      <Text weight="semibold">{field}</Text>
      <Text as={from ? 'strike' : 'span'} color="color.text.subtle">{from || t('shared.empty')}</Text>
      <Icon glyph="arrow-right" label={t('shared.changesTo')} size="small" />
      <Text weight="bold" size="large">{to || t('shared.empty')}</Text>
    </Inline>
  );
}

/** A short red message for a server error code. Unknown codes get a general sentence. */
export function ErrorNote({ code, params }) {
  const key = `shared.error.${code}`;
  return (
    <Box role="alert">
      <Inline space="space.050" alignBlock="center">
        <Icon glyph="error" color="color.icon.danger" label="" size="small" />
        <Text size="small" color="color.text.danger">{has(key) ? t(key, params) : t('shared.error.failed')}</Text>
      </Inline>
    </Box>
  );
}

// ---- first-time tip --------------------------------------------------------------------------------------------

const TIP_BOX = xcss({ borderRadius: 'radius.large', borderStyle: 'solid', borderWidth: 'border.width', borderColor: 'color.border.discovery' });

/**
 * A tip card for one screen ('ticket', 'overview', 'rules', 'history'). steps is a list of sentences.
 * next is the screen after this one, or empty for the last. onNext(next) runs after "Next" or "Finish".
 * It shows nothing once the person has hidden it.
 */
export function Tip({ screen, steps, next, onNext }) {
  const tips = useTips();
  if (!tips.loaded || tips.isHidden(screen)) return null;
  const go = () => {
    tips.hide(screen);
    if (onNext) onNext(next || null);
  };
  return (
    <Box backgroundColor="color.background.discovery" padding="space.200" xcss={TIP_BOX} role="note">
      <Stack space="space.100">
        <Inline spread="space-between" alignBlock="center">
          <Inline space="space.100" alignBlock="center">
            <Icon glyph="lightbulb" color="color.icon.discovery" label="" size="small" />
            <Heading as="h4" size="small">{t(`shared.tip.title.${screen}`)}</Heading>
          </Inline>
          <CloseButton label={t('shared.tip.close')} onPress={() => tips.hide(screen)} />
        </Inline>
        <Stack space="space.050">
          {steps.map((step, i) => <Text key={step}>{`${i + 1}. ${step}`}</Text>)}
        </Stack>
        <Inline space="space.100" alignBlock="center">
          <ActionButton kind="primary" onPress={go}>{next ? t('shared.tip.next', { name: t(`shared.tip.screen.${next}`) }) : t('shared.tip.finish')}</ActionButton>
          {next ? <ActionButton kind="quiet" onPress={() => tips.hideAll()}>{t('shared.tip.hideAll')}</ActionButton> : null}
        </Inline>
      </Stack>
    </Box>
  );
}
