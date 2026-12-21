import test from 'node:test';
import assert from 'node:assert/strict';
import { ASKER, BLOCKERS, check, confirm, decline, propose, remaining, ruleIssue, settle } from './engine.js';

const rules = [
  { field: 'guests', op: 'above', value: '30', needs: ['catering', 'room', BLOCKERS] },
  { field: 'start', op: 'changes', value: '', needs: ['catering', 'music'] },
  { field: 'guests', op: 'other', value: '', needs: [] }, // the rest saves at once
];
const now = { guests: '25', start: '18:00' };
const ask = (next, more = {}) => propose({ rules, now, next: { ...now, ...next }, by: 'dana', hasBlockers: true, ...more });
const waiting = (next = { guests: '36' }) => ask(next).change;
const yes = (c, team, who = 'sam') => confirm(c, team, who, [who]).change;

test('25 to 29 saves at once', () => assert.deepEqual(ask({ guests: '29' }), { kind: 'save', from: { guests: '25' }, to: { guests: '29' } }));
test('exactly the limit saves at once', () => assert.equal(ask({ guests: '30' }).kind, 'save'));
test('25 to 36 waits for both teams and the blocker', () => {
  const r = ask({ guests: '36' });
  assert.equal(r.kind, 'wait');
  assert.deepEqual(Object.keys(r.change.needs), ['catering', 'room', BLOCKERS]);
  assert.deepEqual(r.change.from, { guests: '25' });
});
test('no blocking ticket skips that step', () => assert.deepEqual(Object.keys(ask({ guests: '36' }, { hasBlockers: false }).change.needs), ['catering', 'room']));
test('two fields in one request join their reasons', () => {
  const c = waiting({ guests: '36', start: '19:00' });
  assert.equal(c.needs.catering.length, 2);
  assert.ok(c.needs.music);
});
test('lower but still over the limit needs a check', () => assert.ok(check(rules, { guests: '60' }, { guests: '40' }, false).catering));
test('9 is below 30, compared as a number', () => assert.equal(ask({ guests: '9' }).kind, 'save'));
test('same value does nothing', () => assert.equal(ask({ guests: ' 25 ' }).kind, 'same'));
for (const [value, code] of [['abc', 'number'], ['36 people', 'number'], ['', 'empty'], [null, 'empty']]) {
  test(`refuses ${JSON.stringify(value)}`, () => assert.deepEqual(ask({ guests: value }), { kind: 'invalid', problems: [{ field: 'guests', code }] }));
}
test('a broken limit asks instead of letting it through', () => assert.ok(check([{ field: 'guests', op: 'above', value: '?', needs: ['a'] }], now, { guests: '26' }).a));

test('nobody confirms their own change', () => assert.equal(confirm(waiting(), 'catering', 'dana', ['dana']).error, 'own-change'));
test('only team members can answer', () => assert.equal(confirm(waiting(), 'catering', 'x', ['sam']).error, 'not-member'));
test('an empty team keeps the change waiting', () => assert.equal(confirm(waiting(), 'catering', 'sam', []).error, 'not-member'));
test('a team that is not needed cannot answer', () => assert.equal(confirm(waiting(), 'music', 'leo', ['leo']).error, 'not-needed'));
test('nobody can tick the blocking tickets by hand', () => assert.equal(confirm(waiting(), BLOCKERS, 'sam', ['sam']).error, 'not-needed'));
test('a team answers once', () => assert.equal(confirm(yes(waiting(), 'catering'), 'catering', 'sam', ['sam']).error, 'already'));
test('sample tickets let one person act for all', () => assert.ok(confirm(waiting(), 'catering', 'dana', [], { sample: true }).change));
test('confirming does not alter the first copy', () => { const c = waiting(); yes(c, 'catering'); assert.deepEqual(c.answers, {}); });
test('decline needs a reason', () => {
  assert.equal(decline(waiting(), 'catering', 'sam', ['sam'], '  ').error, 'reason');
  assert.equal(decline(waiting(), 'catering', 'sam', ['sam'], 'Too many').declined.reason, 'Too many');
});

test('waits until every blocking ticket is done', () => {
  const c = yes(yes(waiting(), 'catering'), 'room', 'priya');
  assert.deepEqual(remaining(c, ['EVT-13', 'EVT-20']), [BLOCKERS]);
  assert.equal(settle({ change: c, rules, now, openBlockers: ['EVT-20'] }).kind, 'wait');
  assert.equal(settle({ change: c, rules, now, openBlockers: [] }).kind, 'save');
});
test('stops if the value changed meanwhile', () => {
  const c = yes(yes(waiting(), 'catering'), 'room');
  assert.equal(settle({ change: c, rules, now: { ...now, guests: '28' }, openBlockers: [] }).kind, 'stale');
});
test('a change to another field does not stop it', () => {
  const c = yes(yes(waiting(), 'catering'), 'room');
  assert.equal(settle({ change: c, rules, now: { ...now, start: '20:00' }, openBlockers: [] }).kind, 'save');
});
test('a rule added while waiting is respected', () => {
  const c = yes(yes(waiting(), 'catering'), 'room');
  const r = settle({ change: c, rules: [...rules, { field: 'guests', op: 'above', value: '35', needs: ['security'] }], now, openBlockers: [] });
  assert.deepEqual(r.left, ['security']);
});
test('a rule removed while waiting does not drop a team, and the person asking must then confirm too', () => assert.deepEqual(settle({ change: waiting(), rules: [], now, openBlockers: [] }).left, ['catering', 'room', ASKER]));

test('rule checks', () => {
  const R = (op, value, needs = ['a']) => ({ field: 'guests', op, value, needs });
  assert.equal(ruleIssue([R('above', '30'), R('above', '30.0', ['b'])], 1).code, 'duplicate');
  assert.equal(ruleIssue([R('above', '')], 0).code, 'value');
  assert.equal(ruleIssue([R('above', 'x')], 0).code, 'number');
  assert.equal(ruleIssue([R('above', '30', [])], 0).code, 'nobody');
  assert.equal(ruleIssue([R('above', '30'), R('above', '50')], 1).code, 'covered');
  assert.equal(ruleIssue([R('above', '30'), R('above', '50', ['b'])], 1), null);
  assert.equal(ruleIssue([R('changes', ''), R('is', '5')], 1).code, 'covered');
});

test('with no matching rule a change waits for the person asking', () => {
  const held = rules.filter((r) => r.op !== 'other');
  const r = propose({ rules: held, now, next: { ...now, guests: '29' }, by: 'dana' });
  assert.equal(r.kind, 'wait');
  assert.deepEqual(r.change.needs, { [ASKER]: [{ field: 'guests', op: 'other', value: '' }] });
  assert.equal(confirm(r.change, ASKER, 'sam', ['sam']).error, 'not-asker');
  assert.equal(confirm(r.change, ASKER, 'dana', []).change.answers[ASKER], 'dana');
  assert.equal(decline(r.change, ASKER, 'dana', [], 'Changed my mind').error, 'not-needed', 'the person asking cancels, never declines');
});
test('an "any other change" rule asks its teams only when no other rule matched', () => {
  const two = [{ field: 'guests', op: 'above', value: '30', needs: ['catering'] }, { field: 'guests', op: 'other', value: '', needs: ['room'] }];
  assert.deepEqual(Object.keys(check(two, now, { guests: '36' }, false)), ['catering']);
  assert.deepEqual(Object.keys(check(two, now, { guests: '28' }, false)), ['room']);
  assert.equal(ruleIssue([{ field: 'guests', op: 'other', value: '', needs: [] }], 0), null);
  assert.equal(ruleIssue([two[1], two[1]], 1).code, 'duplicate');
});
test('a rule with nobody in it does nothing, so the change still waits for the person asking', () => {
  const r = [{ field: 'guests', op: 'changes', value: '', needs: [] }];
  assert.deepEqual(Object.keys(check(r, now, { guests: '26' }, false)), [ASKER]);
});
