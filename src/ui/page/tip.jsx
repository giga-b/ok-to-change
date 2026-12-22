import React from 'react';
import { Inline } from '@forge/react';
import { ActionButton, Tip } from '../shared/ui.jsx';
import { useTips } from '../shared/tips.js';
import { has, t } from '../shared/text.js';
import { nextTip } from './model.js';

/** The tip card for one tab. Once hidden, a small "Show tips" button takes its place. */
export default function PageTip({ screen, goTo }) {
  const tips = useTips();
  if (!tips.loaded) return null;
  if (tips.isHidden(screen)) {
    return <Inline alignInline="end"><ActionButton kind="quiet" onPress={tips.showAll}>{t('shared.tip.show')}</ActionButton></Inline>;
  }
  return (
    <Tip
      screen={screen}
      steps={['step1', 'step2', 'step3'].filter((s) => has(`page.tips.${screen}.${s}`)).map((s) => t(`page.tips.${screen}.${s}`))}
      next={nextTip(screen, tips.hidden)}
      onNext={(next) => next && goTo(next)}
    />
  );
}
