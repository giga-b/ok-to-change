// Entry for the Jira issue panel.
import React from 'react';
import ForgeReconciler from '@forge/react';
import { addStrings } from './shared/text.js';
import ticket from '../../locales/parts/en/ticket.json';
import { App } from './ticket/App.jsx';

addStrings(ticket);

ForgeReconciler.render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);
