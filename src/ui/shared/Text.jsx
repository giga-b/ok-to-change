// Jira adds space above any paragraph that is not first in its row, which pushes names and values out of line.
// Our text is a span by default, so it always sits where the layout puts it.
import React from 'react';
import { Text as KitText } from '@forge/react';

export const Text = (props) => <KitText as="span" {...props} />;
