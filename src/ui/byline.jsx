// Entry for the Confluence byline item: the popup under a page title.
import React from 'react';
import ForgeReconciler, { Box, useProductContext } from '@forge/react';
import { addStrings, t } from './shared/text.js';
import strings from '../../locales/parts/en/confluence.json';
import { StatusList } from './confluence/StatusList.jsx';

addStrings(strings);

function App() {
  const context = useProductContext();
  // The server takes the page from Confluence's own context when it has one, and reads it as the user either way.
  const pageId = context?.extension?.content?.id;
  return (
    <Box padding="space.200">
      {context
        ? <StatusList name="pageStatus" payload={{ pageId }} intro={t('confluence.page.intro')} none={t('confluence.page.none')} notFound={t('confluence.page.notFound')} />
        : null}
    </Box>
  );
}

ForgeReconciler.render(<React.StrictMode><App /></React.StrictMode>);
