// Project page: Overview, Rules and History.
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import ForgeReconciler, { Box, Stack, Tab, TabList, TabPanel, Tabs, xcss } from '@forge/react';
import { addStrings, t } from './shared/text.js';
import pageStrings from '../../locales/parts/en/page.json';
import Overview from './page/overview.jsx';
import Rules from './page/rules.jsx';
import History from './page/history.jsx';
import { PortalNote } from './page/portal.jsx';
import { SetupContext } from './page/setup.js';
import { run } from './page/api.js';

addStrings(pageStrings);

const SCREENS = ['overview', 'rules', 'history'];

// A tab panel shrinks to its content unless its child grows.
const GROW = xcss({ flexGrow: 1, width: '100%', minWidth: '0px' });
const Body = ({ children }) => <Box paddingBlockStart="space.200" xcss={GROW}>{children}</Box>;

function App() {
  const [index, setIndex] = useState(0);
  const goTo = (screen) => setIndex(Math.max(0, SCREENS.indexOf(screen)));
  const [type, setType] = useState('');
  useEffect(() => { run('projectInfo').then((res) => res.data && setType(res.data.type)); }, []);
  // A new key makes a tab start again and load the new setup. The tab that made the change keeps its own words on screen.
  const [keys, setKeys] = useState({ overview: 0, rules: 0, history: 0 });
  const changed = useCallback((from) => setKeys((k) => Object.fromEntries(Object.entries(k).map(([s, n]) => [s, s === from ? n : n + 1]))), []);
  const setup = useMemo(() => ({ type, changed }), [type, changed]);
  return (
    <SetupContext.Provider value={setup}>
    <Box paddingBlock="space.200" paddingInlineEnd="space.300">
      <Tabs id="ok-to-change-page" selected={index} onChange={setIndex} shouldUnmountTabPanelOnChange>
        <TabList>
          {SCREENS.map((s) => <Tab key={s}>{t(`page.tabs.${s}`)}</Tab>)}
        </TabList>
        <TabPanel><Body><Overview key={keys.overview} goTo={goTo} /></Body></TabPanel>
        <TabPanel><Body><Stack space="space.150"><PortalNote /><Rules key={keys.rules} goTo={goTo} /></Stack></Body></TabPanel>
        <TabPanel><Body><History key={keys.history} goTo={goTo} /></Body></TabPanel>
      </Tabs>
    </Box>
    </SetupContext.Provider>
  );
}

ForgeReconciler.render(<React.StrictMode><App /></React.StrictMode>);
