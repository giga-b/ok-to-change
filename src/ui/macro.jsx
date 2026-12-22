// Entry for the Confluence macro "Ok to Change status". Its one setting is a ticket key or a project key.
import React from 'react';
import ForgeReconciler, { Box, HelperMessage, Label, Textfield, useConfig, useProductContext } from '@forge/react';
import { Text } from './shared/Text.jsx';
import { addStrings, t } from './shared/text.js';
import strings from '../../locales/parts/en/confluence.json';
import { StatusList } from './confluence/StatusList.jsx';

addStrings(strings);

function Config() {
  return (
    <>
      <Label labelFor="target">{t('confluence.macro.label')}</Label>
      <Textfield id="target" name="target" placeholder="EVT-12" />
      <HelperMessage>{t('confluence.macro.help')}</HelperMessage>
    </>
  );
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
