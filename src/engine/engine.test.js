import test from 'node:test';
import assert from 'node:assert/strict';
import { ASKER, BLOCKERS, check, conditionWords, confirm, decline, groupsOf, joinsOf, propose, remaining, ruleIssue, settle } from './engine.js';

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

// ---- several conditions joined by and / or ----------------------------------------------------------------------

const both = (join, more = [{ field: 'room', op: 'is', value: 'Hall A' }]) => [
  { field: 'guests', op: 'above', value: '30', needs: ['catering'], more, join },
  { field: 'guests', op: 'other', value: '', needs: [] },
  { field: 'room', op: 'other', value: '', needs: [] },
];
const who = (rs, from, to) => Object.keys(check(rs, from, { ...from, ...to }, false));

test('and: both conditions must hold (truth table)', () => {
  const rs = both('and');
  assert.deepEqual(who(rs, { guests: '25', room: 'Hall A' }, { guests: '36' }), ['catering'], 'true and true');
  assert.deepEqual(who(rs, { guests: '25', room: 'Hall B' }, { guests: '36' }), [], 'true and false');
  assert.deepEqual(who(rs, { guests: '25', room: 'Hall A' }, { guests: '29' }), [], 'false and true');
  assert.deepEqual(who(rs, { guests: '25', room: 'Hall B' }, { guests: '29' }), [], 'false and false');
});

test('or: one condition is enough (truth table)', () => {
  const rs = both('or');
  assert.deepEqual(who(rs, { guests: '25', room: 'Hall A' }, { guests: '36' }), ['catering'], 'true or true');
  assert.deepEqual(who(rs, { guests: '25', room: 'Hall B' }, { guests: '36' }), ['catering'], 'true or false');
  assert.deepEqual(who(rs, { guests: '25', room: 'Hall A' }, { guests: '29' }), ['catering'], 'false or true');
  assert.deepEqual(who(rs, { guests: '25', room: 'Hall B' }, { guests: '29' }), [], 'false or false');
});

test('or on one detail: above 30 or below 10, as the owner asked', () => {
  const rs = [{ field: 'guests', op: 'above', value: '30', join: 'or', more: [{ field: 'guests', op: 'below', value: '10' }], needs: ['catering'] }, { field: 'guests', op: 'other', value: '', needs: [] }];
  assert.deepEqual(['36', '5', '20'].map((v) => who(rs, { guests: '25' }, { guests: v })), [['catering'], ['catering'], []]);
});

test('a touched detail reads its new value, an untouched one its value now', () => {
  const rs = both('and');
  // The room is changed to Hall A in the same request: its new value counts.
  assert.deepEqual(who(rs, { guests: '25', room: 'Hall B' }, { guests: '36', room: 'Hall A' }), ['catering']);
  // The room moves away from Hall A while guests go up: the new room counts, so the rule does not hold.
  assert.deepEqual(who(rs, { guests: '25', room: 'Hall A' }, { guests: '36', room: 'Hall B' }), []);
  // Changing only the room into Hall A, with guests already above 30: the rule looks at the room, so it counts.
  assert.deepEqual(who(rs, { guests: '40', room: 'Hall B' }, { room: 'Hall A' }), ['catering']);
});

test('a rule never counts because the ticket already matches: it must look at a touched detail', () => {
  const rs = [...both('and'), { field: 'start', op: 'other', value: '', needs: [] }];
  assert.deepEqual(who(rs, { guests: '40', room: 'Hall A', start: '18:00' }, { start: '19:00' }), []);
  const or = [...both('or'), { field: 'start', op: 'other', value: '', needs: [] }];
  assert.deepEqual(who(or, { guests: '40', room: 'Hall A', start: '18:00' }, { start: '19:00' }), []);
});

test('"changes" on an untouched detail is false; an empty number there does not count', () => {
  const rs = both('and', [{ field: 'room', op: 'changes', value: '' }]);
  assert.deepEqual(who(rs, { guests: '25', room: 'Hall A' }, { guests: '36' }), []);
  assert.deepEqual(who(rs, { guests: '25', room: 'Hall A' }, { guests: '36', room: 'Hall B' }), ['catering']);
  const budget = both('or', [{ field: 'budget', op: 'above', value: '5000' }]);
  assert.deepEqual(who(budget, { guests: '25', budget: '' }, { guests: '29' }), []);
  assert.deepEqual(who(budget, { guests: '25', budget: '9000' }, { guests: '29' }), ['catering']);
});

test('"any other change" is per touched detail: a detail a hit rule looks at is covered', () => {
  const rs = [
    { field: 'guests', op: 'above', value: '30', needs: ['catering'], more: [{ field: 'room', op: 'is', value: 'Hall A' }] },
    { field: 'room', op: 'other', value: '', needs: ['rooms'] },
  ];
  // Guests has no 'other' rule and the rule does not hold: the person asking confirms it.
  assert.deepEqual(who(rs, { guests: '25', room: 'Hall B' }, { guests: '36' }), [ASKER]);
  // Both change and the rule holds: it looks at both, so neither falls to 'other'.
  assert.deepEqual(who(rs, { guests: '25', room: 'Hall B' }, { guests: '36', room: 'Hall A' }), ['catering']);
  // Only the room changes and the rule does not hold: the room's own 'other' rule asks Rooms.
  assert.deepEqual(who(rs, { guests: '25', room: 'Hall B' }, { room: 'Hall C' }), ['rooms']);
});

test('the reason names every condition and the join', () => {
  const needs = check(both('or'), { guests: '25', room: 'Hall A' }, { guests: '29', room: 'Hall A' }, false);
  assert.deepEqual(needs.catering, [{ field: 'guests', op: 'above', value: '30', more: [{ field: 'room', op: 'is', value: 'Hall A', join: 'or' }] }]);
});

test('old rules with no more read the same, and an extra-condition number is checked when typed', () => {
  assert.deepEqual(check(rules, now, { ...now, guests: '36' }, true), {
    catering: [{ field: 'guests', op: 'above', value: '30' }], room: [{ field: 'guests', op: 'above', value: '30' }], [BLOCKERS]: [{ field: 'guests', op: 'above', value: '30' }],
  });
  const rs = both('and', [{ field: 'budget', op: 'above', value: '5000' }]);
  assert.equal(propose({ rules: rs, now: { guests: '25', budget: '1' }, next: { guests: '25', budget: 'lots' } }).kind, 'invalid');
});

test('ruleIssue checks every condition', () => {
  const base = { field: 'guests', op: 'above', value: '30', needs: ['catering'] };
  const issue = (more, extra = {}) => ruleIssue([{ ...base, more, ...extra }], 0);
  assert.equal(issue([{ field: 'room', op: 'is', value: 'Hall A' }]), null);
  assert.deepEqual(issue([{ field: 'room', op: 'is', value: '' }]), { level: 'error', code: 'value', at: 1, field: 'room' });
  assert.deepEqual(issue([{ field: 'budget', op: 'above', value: 'lots' }]), { level: 'error', code: 'number', at: 1, field: 'budget' });
  assert.equal(issue([{ field: 'room', op: 'other', value: '' }]).code, 'otherMore');
  assert.equal(issue([{ field: 'guests', op: 'above', value: '30' }]).code, 'repeat');
  assert.equal(issue([1, 2, 3, 4].map((n) => ({ field: 'x', op: 'is', value: String(n) }))).code, 'tooMany');
  assert.equal(issue([{ field: 'room', op: 'is', value: 'A' }], { join: 'xor' }).code, 'join');
  assert.equal(ruleIssue([{ field: 'guests', op: 'other', value: '', needs: [], more: [{ field: 'room', op: 'is', value: 'A' }] }], 0).code, 'otherMore');
  // The same conditions in another order are the same rule; another join is not.
  const a = { ...base, more: [{ field: 'room', op: 'is', value: 'Hall A' }] };
  const b = { field: 'room', op: 'is', value: 'hall a', needs: ['rooms'], more: [{ field: 'guests', op: 'above', value: '30' }] };
  assert.equal(ruleIssue([a, b], 1).code, 'duplicate');
  assert.equal(ruleIssue([a, { ...b, join: 'or' }], 1), null);
  // A rule with more is never "covered" by a one-condition rule, because it can count when another detail changes.
  assert.equal(ruleIssue([{ field: 'guests', op: 'changes', value: '', needs: ['catering'] }, a], 1), null);
});

test('ruleIssue warns about an and-rule no value can match, and still lets it save', () => {
  const rule = (more, extra = {}) => ruleIssue([{ field: 'guests', op: 'above', value: '30', needs: ['catering'], more, ...extra }], 0);
  const never = { level: 'warning', code: 'never', field: 'guests' };
  // The live EVT rule: Guests above 30 and Guests is empty.
  assert.deepEqual(rule([{ field: 'guests', op: 'empty', value: '' }]), never);
  assert.deepEqual(rule([{ field: 'guests', op: 'below', value: '30' }]), never, 'above X and below Y with X = Y');
  assert.deepEqual(rule([{ field: 'guests', op: 'below', value: '20' }]), never, 'above X and below Y with X > Y');
  assert.equal(rule([{ field: 'guests', op: 'below', value: '50' }]), null, 'between 30 and 50 can match');
  assert.deepEqual(ruleIssue([{ field: 'guests', op: 'below', value: '10', needs: ['a'], more: [{ field: 'guests', op: 'above', value: '20' }] }], 0), never, 'in either order');
  const room = (more) => ruleIssue([{ field: 'room', op: 'is', value: 'Hall A', needs: ['a'], more }], 0);
  assert.deepEqual(room([{ field: 'room', op: 'is', value: 'Hall B' }]), { ...never, field: 'room' });
  assert.equal(room([{ field: 'room', op: 'is', value: 'hall a' }]).code, 'repeat', 'the same value is a repeat, not a clash');
  assert.equal(room([{ field: 'room', op: 'is', value: 'Hall A' }, { field: 'guests', op: 'above', value: '9' }]).code, 'repeat');
  assert.equal(room([{ field: 'guests', op: 'is', value: '5' }]), null, 'another detail never clashes');
  assert.equal(rule([{ field: 'guests', op: 'empty', value: '' }], { join: 'or' }), null, 'an or-rule can always match');
  assert.equal(rule([{ field: 'guests', op: 'changes', value: '' }]), null);
  // A warning, not an error: the page still saves it.
  assert.equal(rule([{ field: 'guests', op: 'empty', value: '' }]).level, 'warning');
});

// ---- "is not" and "is empty" ------------------------------------------------------------------------------------

const room = (op, value = '', needs = ['rooms']) => ({ field: 'room', op, value, needs });
const asks = (rs, from, to) => Object.keys(check(rs, from, { ...from, ...to }, false));

test('"is not" matches as "is" does: any other value counts, case and spaces do not', () => {
  const rs = [room('isnot', 'Hall A')];
  assert.deepEqual(asks(rs, { room: 'Hall A' }, { room: 'Garden' }), ['rooms']);
  assert.deepEqual(asks(rs, { room: 'Garden' }, { room: ' hall a ' }), [ASKER], 'becoming Hall A is not covered, so the person asking confirms it');
  assert.deepEqual(asks([{ field: 'guests', op: 'isnot', value: '30', needs: ['c'] }], { guests: '25' }, { guests: '30.0' }), [ASKER], 'numbers compare as numbers');
});

test('"is empty" counts when a detail is cleared, and clearing is allowed only when a rule says what it needs', () => {
  const rs = [room('empty')];
  assert.deepEqual(asks(rs, { room: 'Hall A' }, { room: '  ' }), ['rooms']);
  assert.deepEqual(asks(rs, { room: 'Hall A' }, { room: 'Garden' }), [ASKER]);
  assert.equal(propose({ rules: rs, now: { room: 'Hall A' }, next: { room: '' }, by: 'dana' }).kind, 'wait');
  // Without an "is empty" rule on that detail, clearing is refused as before.
  assert.deepEqual(propose({ rules: [room('changes')], now: { room: 'Hall A' }, next: { room: '' }, by: 'dana' }).problems, [{ field: 'room', code: 'empty' }]);
  // An "is empty" rule on another detail does not make this one clearable.
  assert.equal(propose({ rules: [{ field: 'budget', op: 'empty', value: '', needs: ['x'] }], now: { room: 'A' }, next: { room: '' }, by: 'd' }).kind, 'invalid');
});

test('as an extra condition, an untouched detail reads its value now, and alone it never makes a rule count', () => {
  const rule = { field: 'guests', op: 'above', value: '30', needs: ['catering'], join: 'and', more: [{ field: 'budget', op: 'empty', value: '' }] };
  assert.deepEqual(asks([rule], { guests: '25', budget: '' }, { guests: '40' }), ['catering']);
  assert.deepEqual(asks([rule], { guests: '25', budget: '500' }, { guests: '40' }), [ASKER]);
  const not = { ...rule, more: [{ field: 'room', op: 'isnot', value: 'Hall A' }] };
  assert.deepEqual(asks([not], { guests: '25', room: 'Garden' }, { guests: '40' }), ['catering']);
  assert.deepEqual(asks([not], { guests: '25', room: 'Hall A' }, { guests: '40' }), [ASKER]);
  // "Room is empty" on its own detail, untouched: changing Guests alone never fires it.
  assert.deepEqual(asks([room('empty')], { guests: '25', room: '' }, { guests: '40' }), [ASKER]);
  assert.deepEqual(asks([room('isnot', 'Hall A')], { guests: '25', room: 'Garden' }, { guests: '40' }), [ASKER]);
});

test('validation: "is empty" refuses a value, "is not" needs one, and both work as extra conditions', () => {
  assert.deepEqual(ruleIssue([room('empty', 'x')], 0), { level: 'error', code: 'noValue', at: 0, field: 'room' });
  assert.equal(ruleIssue([room('empty')], 0), null);
  assert.equal(ruleIssue([room('isnot')], 0).code, 'value');
  assert.equal(ruleIssue([room('isnot', 'Hall A')], 0), null);
  const extra = (c) => ruleIssue([{ field: 'guests', op: 'changes', value: '', needs: ['a'], more: [c] }], 0);
  assert.equal(extra({ field: 'room', op: 'empty', value: '' }), null);
  assert.equal(extra({ field: 'room', op: 'empty', value: 'x' }).code, 'noValue');
  assert.equal(extra({ field: 'room', op: 'isnot', value: '' }).code, 'value');
  assert.equal(ruleIssue([room('empty'), room('empty', '', ['other'])], 1).code, 'duplicate');
});

test('old rules read the same: the first condition and its answers are unchanged', () => {
  const old = [{ field: 'guests', op: 'above', value: '30', needs: ['c'] }, { field: 'room', op: 'is', value: 'Hall A', needs: ['r'] }];
  assert.deepEqual(check(old, { guests: '25', room: 'x' }, { guests: '36', room: 'hall a' }, false), {
    c: [{ field: 'guests', op: 'above', value: '30' }], r: [{ field: 'room', op: 'is', value: 'Hall A' }],
  });
  assert.deepEqual(propose({ rules: old, now: { room: 'x' }, next: { room: '' }, by: 'd' }).problems, [{ field: 'room', code: 'empty' }]);
});

// ---- mixed and/or: each extra condition has its own join, and binds tighter than or ----------------------------

// Guests above 30, or (Start below 12 and Room is Hall A).
const mixed = (extra = {}) => [
  { field: 'guests', op: 'above', value: '30', needs: ['catering'], more: [{ field: 'start', op: 'below', value: '12', join: 'or' }, { field: 'room', op: 'is', value: 'Hall A', join: 'and' }], ...extra },
  { field: 'guests', op: 'other', value: '', needs: [] },
  { field: 'start', op: 'other', value: '', needs: [] },
  { field: 'room', op: 'other', value: '', needs: [] },
];
const was = { guests: '20', start: '14', room: 'Hall B' };
const hits = (rs, to) => Boolean(check(rs, was, { ...was, ...to }, false).catering);

test('A or (B and C): each group hits on its own, and a half-met and-group does not', () => {
  assert.deepEqual(groupsOf(mixed()[0]).map((g) => g.map((c) => c.field)), [['guests'], ['start', 'room']]);
  assert.equal(hits(mixed(), { guests: '31' }), true, 'A alone');
  assert.equal(hits(mixed(), { start: '11', room: 'Hall A' }), true, 'B and C together');
  assert.equal(hits(mixed(), { start: '11' }), false, 'B without C');
  assert.equal(hits(mixed(), { room: 'Hall A' }), false, 'C without B');
  assert.equal(hits(mixed(), { guests: '29', start: '13' }), false, 'nothing');
  // An untouched detail reads its value now: Room is Hall A already, so changing Start below 12 completes the group.
  assert.equal(Boolean(check(mixed(), { ...was, room: 'Hall A' }, { ...was, room: 'Hall A', start: '9' }, false).catering), true);
  // The reason carries the join before each extra condition.
  const reason = check(mixed(), was, { ...was, guests: '40' }, false).catering[0];
  assert.deepEqual(reason.more.map((c) => c.join), ['or', 'and']);
});

test('(A and B) or C: and binds tighter wherever the or sits', () => {
  const rs = mixed();
  rs[0].more = [{ field: 'start', op: 'below', value: '12', join: 'and' }, { field: 'room', op: 'is', value: 'Hall A', join: 'or' }];
  assert.equal(hits(rs, { room: 'Hall A' }), true);
  assert.equal(hits(rs, { guests: '31' }), false, 'A without B');
  assert.equal(hits(rs, { guests: '31', start: '11' }), true);
});

test('old rules with only a rule-level join behave exactly as before', () => {
  const old = (join) => [{ field: 'guests', op: 'above', value: '30', needs: ['catering'], join, more: [{ field: 'start', op: 'below', value: '12' }, { field: 'room', op: 'is', value: 'Hall A' }] }];
  assert.deepEqual(joinsOf(old('or')[0]), ['or', 'or']);
  assert.deepEqual(joinsOf(old(undefined)[0]), ['and', 'and']);
  assert.equal(hits(old('or'), { room: 'Hall A' }), true, 'or: any one');
  assert.equal(hits(old('and'), { room: 'Hall A' }), false, 'and: not all');
  assert.equal(hits(old('and'), { guests: '31', start: '11', room: 'Hall A' }), true, 'and: all');
  assert.equal(hits(old(undefined), { guests: '31', start: '11' }), false, 'no join is and');
  // An old reason, with the join on the reason, and a new one with it on each condition, count as the same reason.
  const r = check(old('or'), was, { ...was, guests: '31' }, false).catering[0];
  assert.deepEqual(r.more.map((c) => c.join), ['or', 'or']);
  // A per-condition join wins over the rule's.
  const both = old('or');
  both[0].more[1].join = 'and';
  assert.deepEqual(joinsOf(both[0]), ['or', 'and']);
});

test('conditions in words: commas only when the groups mix', () => {
  const one = (c) => c.field;
  assert.equal(conditionWords(mixed()[0], one), 'guests, or start and room');
  assert.equal(conditionWords({ ...mixed()[0], more: mixed()[0].more.map(({ join, ...c }) => c), join: 'or' }, one), 'guests or start or room');
  assert.equal(conditionWords({ ...mixed()[0], more: mixed()[0].more.map(({ join, ...c }) => c) }, one), 'guests and start and room');
});

test('never-match is worked out per and-group', () => {
  const base = { field: 'guests', op: 'above', value: '30', needs: ['catering'] };
  // Guests above 30, or (Guests below 10 and Guests is empty): one dead group, the rule still works.
  const part = { ...base, more: [{ field: 'guests', op: 'below', value: '10', join: 'or' }, { field: 'guests', op: 'empty', value: '', join: 'and' }] };
  assert.deepEqual(ruleIssue([part], 0), { level: 'warning', code: 'neverPart', field: 'guests' });
  // (Guests above 30 and Guests is empty) or (Guests is 5 and Guests is 6): every group dead.
  const all = { ...base, more: [{ field: 'guests', op: 'empty', value: '', join: 'and' }, { field: 'guests', op: 'below', value: '10', join: 'or' }, { field: 'guests', op: 'empty', value: '', join: 'and' }] };
  assert.equal(ruleIssue([all], 0).code, 'repeat', 'the same condition twice is still an error first');
  const all2 = { ...base, more: [{ field: 'guests', op: 'empty', value: '', join: 'and' }, { field: 'guests', op: 'is', value: '5', join: 'or' }, { field: 'guests', op: 'is', value: '6', join: 'and' }] };
  assert.deepEqual(ruleIssue([all2], 0), { level: 'warning', code: 'never', field: 'guests' });
  // All or: never warns, as before.
  const anyOne = { ...base, join: 'or', more: [{ field: 'guests', op: 'empty', value: '' }] };
  assert.equal(ruleIssue([anyOne], 0), null);
  // A join that is neither and nor or is an error on its line.
  assert.deepEqual(ruleIssue([{ ...base, more: [{ field: 'start', op: 'changes', value: '', join: 'xor' }] }], 0), { level: 'error', code: 'join', at: 1 });
});

test('duplicates compare and-groups, in any order, and the joins matter', () => {
  const a = mixed()[0];
  // The same groups the other way round: (Room is Hall A and Start below 12) or Guests above 30.
  const b = { field: 'room', op: 'is', value: 'Hall A', needs: ['catering'], more: [{ field: 'start', op: 'below', value: '12', join: 'and' }, { field: 'guests', op: 'above', value: '30', join: 'or' }] };
  assert.equal(ruleIssue([a, b], 1).code, 'duplicate');
  // Same conditions, other joins: (Guests above 30 and Start below 12) or Room is Hall A is another rule.
  const c = { ...a, more: [{ ...a.more[0], join: 'and' }, { ...a.more[1], join: 'or' }] };
  assert.notEqual(ruleIssue([a, c], 1)?.code, 'duplicate');
  // An old all-or rule and a new one with or on each line are the same rule.
  const oldOr = { ...a, join: 'or', more: a.more.map(({ join, ...x }) => x) };
  const newOr = { ...a, more: a.more.map((x) => ({ ...x, join: 'or' })) };
  assert.equal(ruleIssue([oldOr, newOr], 1).code, 'duplicate');
});
