// Entry for the Confluence macro "Ok to Change status". Its one setting is a ticket key or a project key.
import React from 'react';
import ForgeReconciler, { Box, Textfield, useConfig, useProductContext } from '@forge/react';
import { Text } from './shared/Text.jsx';
import { addStrings, t } from './shared/text.js';
import strings from '../../locales/parts/en/confluence.json';
import { StatusList } from './confluence/StatusList.jsx';

addStrings(strings);

// Confluence checks macro config components when it draws them, and refused HelperMessage. The only one the installed
// @forge/react proves for config is a Textfield with a name (its reconciler test), so the hint is its placeholder.
// The saved key stays "target".
function Config() {
  return <Textfield name="target" placeholder={t('confluence.macro.help')} />;
}

function App() {
  const context = useProductContext();
  const config = useConfig();
  if (!context) return null;
  const target = String((config ?? context.extension?.config)?.target ?? '').trim().toUpperCase();
  return (
    <Box paddingBlock="space.100">
      {target
        ? <StatusList name="macroStatus" payload={{ target }} intro={t('confluence.macro.intro', { target })} none={t('confluence.macro.none', { target })} notFound={t('confluence.macro.notFound', { target })} />
        : <Text color="color.text.subtle">{t('confluence.macro.empty')}</Text>}
    </Box>
  );
}

ForgeReconciler.render(<React.StrictMode><App /></React.StrictMode>);
ForgeReconciler.addConfig(<Config />);
