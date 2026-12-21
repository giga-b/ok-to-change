// Runs unseen on the ticket. Grays out Jira's own fields that change through Ok to Change.
import { uiModificationsApi } from '@forge/jira-bridge';

const fieldsIn = (list) => [...new Set(list.flatMap((m) => {
  try {
    return JSON.parse(m.data).fields ?? [];
  } catch {
    return [];
  }
}))];

uiModificationsApi.onInit(
  ({ api, uiModifications }) => {
    for (const id of fieldsIn(uiModifications)) api.getFieldById(id)?.setReadOnly(true);
  },
  ({ uiModifications }) => fieldsIn(uiModifications),
);
