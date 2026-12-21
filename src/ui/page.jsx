// Project page: Overview, Rules and History.
import React, { useState } from 'react';
import ForgeReconciler, { Box, Tab, TabList, TabPanel, Tabs, xcss } from '@forge/react';
import { addStrings, t } from './shared/text.js';
import pageStrings from '../../locales/parts/en/page.json';
import Overview from './page/overview.jsx';
import Rules from './page/rules.jsx';
import History from './page/history.jsx';

addStrings(pageStrings);

const SCREENS = ['overview', 'rules', 'history'];

// A tab panel shrinks to its content unless its child grows.
const GROW = xcss({ flexGrow: 1, width: '100%', minWidth: '0px' });
const Body = ({ children }) => <Box paddingBlockStart="space.200" xcss={GROW}>{children}</Box>;

function App() {
  const [index, setIndex] = useState(0);
  const goTo = (screen) => setIndex(Math.max(0, SCREENS.indexOf(screen)));
  return (
    <Box paddingBlock="space.200" paddingInlineEnd="space.300">
      <Tabs id="ok-to-change-page" selected={index} onChange={setIndex} shouldUnmountTabPanelOnChange>
        <TabList>
          {SCREENS.map((s) => <Tab key={s}>{t(`page.tabs.${s}`)}</Tab>)}
        </TabList>
        <TabPanel><Body><Overview goTo={goTo} /></Body></TabPanel>
        <TabPanel><Body><Rules goTo={goTo} /></Body></TabPanel>
        <TabPanel><Body><History goTo={goTo} /></Body></TabPanel>
      </Tabs>
    </Box>
  );
}

ForgeReconciler.render(<React.StrictMode><App /></React.StrictMode>);
