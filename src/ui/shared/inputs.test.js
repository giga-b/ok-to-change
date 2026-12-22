// Text boxes must keep focus while someone types. In UI Kit a box that gets its value pushed back on every key
// (a controlled value) lost focus after each character on the ticket panel, so every editable box is uncontrolled:
// defaultValue, and a key that never holds what was typed.
import assert from 'node:assert/strict';
import test from 'node:test';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const files = (dir) => readdirSync(dir).flatMap((name) => {
  const path = join(dir, name);
  return statSync(path).isDirectory() ? files(path) : path.endsWith('.jsx') ? [path] : [];
});
const boxes = files(root).flatMap((path) => {
  const src = readFileSync(path, 'utf8');
  return [...src.matchAll(/<(Textfield|TextArea)\b[\s\S]*?\/>/g)].map((m) => ({ path, tag: m[0] }));
});

test('every editable text box is uncontrolled', () => {
  assert.ok(boxes.length >= 10, `found ${boxes.length} boxes`);
  for (const { path, tag } of boxes) {
    const readOnly = /\bisDisabled(?!=\{)/.test(tag); // a box that is always disabled only shows a value
    if (!readOnly) assert.doesNotMatch(tag, /\svalue=\{/, `${path}: ${tag}`);
  }
});

test('the ticket panel boxes are keyed by the detail and the view, never by what was typed', () => {
  const form = readFileSync(join(root, 'ticket', 'Form.jsx'), 'utf8');
  assert.match(form, /export const boxKey = \(id, rev\) => `\$\{id\}-\$\{rev\}`;/);
  assert.match(form, /<Textfield key=\{boxKey\(field\.id, rev\)\} isCompact id=\{`field-\$\{field\.id\}`\} defaultValue=\{value\}/);
  assert.match(form, /<Textfield key=\{boxKey\('reason', rev\)\} isCompact id="ticket-reason" defaultValue=\{reason\}/);
  const app = readFileSync(join(root, 'ticket', 'App.jsx'), 'utf8');
  // rev moves only when a new view arrives, not on a keystroke.
  const onDraft = app.slice(app.indexOf('const onDraft'), app.indexOf('const onPreview'));
  assert.doesNotMatch(onDraft, /setRev/);
  assert.match(app.slice(app.indexOf('const accept'), app.indexOf('const load')), /setRev\(\(r\) => r \+ 1\)/);
});
