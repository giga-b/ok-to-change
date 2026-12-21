import test from 'node:test';
import assert from 'node:assert/strict';
import { lockBody, moduleId } from './screen.js';

test('module id follows the format in the Forge docs', () => {
  assert.equal(moduleId({ appId: 'a', environmentId: 'e' }, 'okay-panel'), 'ari:cloud:ecosystem::extension/a/e/static/okay-panel');
});

test('lock entry covers every ticket type in one project', () => {
  const b = lockBody(10001, ['duedate']);
  assert.deepEqual(b.contexts, [{ projectId: '10001', issueTypeId: null, viewType: 'IssueView' }]);
  assert.deepEqual(JSON.parse(b.data), { fields: ['duedate'] });
});
