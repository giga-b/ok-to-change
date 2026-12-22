// The small pieces of the Get started page: the header, the progress strip, the three ways to start, the checklist,
// and the All done view. Colors are design tokens only, so dark mode works.
import React from 'react';
import { Box, Heading, Icon, Image, Inline, Lozenge, ProgressBar, Pressable, Spinner, Stack, xcss } from '@forge/react';
import { Text } from '../shared/Text.jsx';
import { ActionButton } from '../shared/ui.jsx';
import { t } from '../shared/text.js';
import { DONE_PROMPTS, WALK, checklistRows, doneCount } from './model.js';

// The app's mark, the same as its icon. The name sits beside it as text, so it reads in light and dark mode.
const MARK = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100"><rect width="100" height="100" rx="24" fill="#0B4F5C"/><g fill="none" stroke-linecap="round" stroke-linejoin="round"><path d="M50 16A34 34 0 1 1 50 84A34 34 0 1 1 50 16" stroke="#F5B83D" stroke-width="8"/><path d="M34.5 50L45 60.5L65.5 40" stroke="#FFFFFF" stroke-width="12"/></g></svg>`;
const MARK_SRC = `data:image/svg+xml;utf8,${encodeURIComponent(MARK)}`;

const BOX = xcss({ borderRadius: 'radius.large', borderWidth: 'border.width', borderStyle: 'solid', borderColor: 'color.border' });
const OPEN = xcss({ borderRadius: 'radius.large', borderWidth: '2px', borderStyle: 'solid', borderColor: 'color.border.selected' });
const DOT = xcss({ width: '16px', height: '16px', minWidth: '16px', borderRadius: 'radius.full', borderWidth: '2px', borderStyle: 'solid', borderColor: 'color.border.bold' });
const DOT_NOW = xcss({ width: '16px', height: '16px', minWidth: '16px', borderRadius: 'radius.full', borderWidth: '2px', borderStyle: 'solid', borderColor: 'color.border.selected' });
const TILE = xcss({ borderRadius: 'radius.large', width: '40px', height: '40px' });
const SMALL_TILE = xcss({ borderRadius: 'radius.medium' });
export const GROW = xcss({ flexGrow: 1, minWidth: '0px' });
const CARD = {
  off: xcss({ borderRadius: 'radius.large', borderWidth: 'border.width', borderStyle: 'solid', borderColor: 'color.border', backgroundColor: 'elevation.surface.raised', width: '200px', minHeight: '112px', ':hover': { backgroundColor: 'elevation.surface.raised.hovered' } }),
  on: xcss({ borderRadius: 'radius.large', borderWidth: '2px', borderStyle: 'solid', borderColor: 'color.border.selected', backgroundColor: 'color.background.selected', width: '200px', minHeight: '112px' }),
};
const CARDS = {
  ai: { glyph: 'premium', tile: 'color.background.discovery', icon: 'color.icon.discovery' },
  walk: { glyph: 'editor-number-list', tile: 'color.background.selected', icon: 'color.icon.selected' },
  demo: { glyph: 'flask', tile: 'color.background.success', icon: 'color.icon.success' },
};

/** A bordered box. tone: plain, or open for the step being worked on. */
export const Panel = ({ tone = 'plain', padding = 'space.200', children }) => (
  <Box xcss={tone === 'open' ? OPEN : BOX} backgroundColor="elevation.surface.raised" padding={padding}>{children}</Box>
);

/** A step's mark: a green check when done, a spinner while Rovo works on it, else a gray circle (blue for the open one). */
export function StepMark({ state }) {
  if (state === 'done') return <Icon glyph="check-circle" label={t('start.done.title')} size="small" color="color.icon.success" />;
  if (state === 'working') return <Spinner size="small" label={t('start.ai.updates')} />;
  return <Box xcss={state === 'open' ? DOT_NOW : DOT} />;
}

/** The mark, the name and the tagline. */
export function Header() {
  return (
    <Stack space="space.150">
      <Inline space="space.150" alignBlock="center">
        <Image src={MARK_SRC} alt="" width={36} height={36} />
        <Heading as="h1" size="large">{t('start.name')}</Heading>
      </Inline>
      <Text color="color.text.subtle">{t('start.tagline')}</Text>
    </Stack>
  );
}

/** "EVT: 2 of 5 done" and a bar. */
export function Strip({ project, done }) {
  const count = doneCount(done ?? {});
  const words = project ? t('start.progress', { project, done: count }) : t('start.progressNone', { done: count });
  return (
    <Panel padding="space.150">
      <Inline space="space.200" alignBlock="center">
        <Text weight="medium">{words}</Text>
        <Box xcss={GROW}><ProgressBar value={count / WALK.length} appearance="success" ariaLabel={words} /></Box>
      </Inline>
    </Panel>
  );
}

/** One mini card: an icon on top, its title, and for the demo one line. */
function Way({ path, chosen, onChoose }) {
  const on = chosen === path;
  const look = CARDS[path];
  return (
    <Pressable xcss={CARD[on ? 'on' : 'off']} padding="space.200" onClick={() => onChoose(path)}>
      <Stack space="space.100" alignInline="center">
        <Box xcss={TILE} backgroundColor={look.tile} padding="space.100">
          <Inline alignInline="center"><Icon glyph={look.glyph} label="" color={look.icon} /></Inline>
        </Box>
        <Text weight="bold" color={on ? 'color.text.selected' : undefined} align="center">{t(`start.paths.${path}.title`)}</Text>
        {path === 'demo' ? <Text size="small" color="color.text.subtlest" align="center">{t('start.paths.demo.text')}</Text> : null}
      </Stack>
    </Pressable>
  );
}

/** The three ways to start. The chosen one is highlighted; the others stay, to switch. */
export function Ways({ chosen, onChoose }) {
  return (
    <Inline space="space.200" shouldWrap>
      {['ai', 'walk', 'demo'].map((path) => <Way key={path} path={path} chosen={chosen} onChoose={onChoose} />)}
    </Inline>
  );
}

/** The AI way's checklist: the five steps, ticked as Rovo saves. lines: { [step]: short text } for the done ones. */
export function Checklist({ done, working, lines }) {
  const count = doneCount(done ?? {});
  const words = t('start.progressNone', { done: count });
  return (
    <Panel>
      <Stack space="space.150">
        <Inline spread="space-between" alignBlock="center" shouldWrap>
          <Text weight="bold">{words}</Text>
          {working ? <Text size="small" color="color.text.subtlest">{t('start.ai.updates')}</Text> : null}
        </Inline>
        <ProgressBar value={count / WALK.length} appearance="success" ariaLabel={words} />
        <Stack space="space.100">
          {checklistRows(done ?? {}, working).map(({ key, state }) => (
            <Inline key={key} space="space.100" alignBlock="start">
              <StepMark state={state} />
              <Stack space="space.0">
                <Text color={state === 'todo' ? 'color.text.subtlest' : undefined}>{t(`start.steps.${key}.label`)}</Text>
                {state === 'done' && lines[key] ? <Text size="small" color="color.text.subtlest">{lines[key]}</Text> : null}
              </Stack>
            </Inline>
          ))}
        </Stack>
      </Stack>
    </Panel>
  );
}

/** The note under every way: what this does that Jira Automation does not. */
export function Foot() {
  return (
    <Inline space="space.075" alignBlock="start">
      <Icon glyph="info" label="" size="small" color="color.icon.subtle" />
      <Text size="small" color="color.text.subtlest">{t('start.automation')}</Text>
    </Inline>
  );
}

const PROMPT_ICONS = { whatIf: 'question-circle', waiting: 'recent', rule: 'lock', team: 'people-group', rules: 'bullet-list' };

/** All done: a check, Open and Set up another, then prompts to try in Rovo, one row each. */
export function DoneView({ project, detail, hasRovo, onOpen, onAnother, onAsk }) {
  return (
    <Stack space="space.400">
      <Inline space="space.200" alignBlock="start">
        <Icon glyph="check-circle" label="" size="large" color="color.icon.success" />
        <Stack space="space.100">
          <Heading as="h2" size="medium">{t('start.done.title')}</Heading>
          <Text color="color.text.subtle">{t('start.done.text', { project })}</Text>
          <Inline space="space.100">
            <ActionButton kind="primary" onPress={onOpen}>{t('start.open', { project })}</ActionButton>
            <ActionButton kind="quiet" onPress={onAnother}>{t('start.done.another')}</ActionButton>
          </Inline>
        </Stack>
      </Inline>
      {hasRovo ? (
        <Stack space="space.150">
          <Heading as="h3" size="small">{t('start.done.try')}</Heading>
          {DONE_PROMPTS.map(([key, tag]) => {
            const prompt = t(`start.done.prompts.${key}`, { project, detail });
            return (
              <Panel key={key} padding="space.150">
                <Inline space="space.150" alignBlock="center">
                  <Box xcss={SMALL_TILE} backgroundColor="color.background.discovery" padding="space.075">
                    <Icon glyph={PROMPT_ICONS[key]} label="" size="small" color="color.icon.discovery" />
                  </Box>
                  <Box xcss={GROW}>
                    <Stack space="space.050">
                      <Text>{prompt}</Text>
                      {tag ? <Inline><Lozenge appearance="new">{t(`start.done.${tag}`)}</Lozenge></Inline> : null}
                    </Stack>
                  </Box>
                  <ActionButton kind="plain" onPress={() => onAsk(prompt)}>{t('start.askRovo')}</ActionButton>
                </Inline>
              </Panel>
            );
          })}
        </Stack>
      ) : null}
    </Stack>
  );
}
