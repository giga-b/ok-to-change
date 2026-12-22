import test from 'node:test';
import assert from 'node:assert/strict';
import {
  ago, buttonKey, mailNoteKey, changedFields, declineProblem, draftProblem, fieldHint, groupNeeds, layout, leftOf, linkGroups, linkNote, linkSummary,
  needsRefresh, nextValues, previewModel, reasonLine, rowStatus, removeStep, sampleBar, tagOf, tipSteps, tryIdea, waitingModel, whoRow,
} from './model.js';

const fields = [{ id: 'guests', name: 'Guests' }, { id: 'room', name: 'Room' }, { id: 'start', name: 'Start time' }];
const teams = [
  { id: 'cat', name: 'Catering', icon: 'food', color: 'orange', sampleName: 'Sam Ortiz' },
  { id: 'set', name: 'Room setup', icon: 'chair', color: 'teal' },
  { id: 'mus', name: 'Entertainment', icon: 'music', color: 'purple' },
];
const rules = [
  { id: 'r1', field: 'guests', op: 'above', value: '30', needs: ['cat', 'blockers'] },
  { id: 'r2', field: 'room', op: 'changes', value: '', needs: ['set'] },
  { id: 'r3', field: 'start', op: 'is', value: '23:00', needs: ['mus'] },
  { id: 'r4', field: 'guests', op: 'other', value: '', needs: [] },
];
const base = (extra = {}) => ({
  issue: { key: 'EVT-12' }, sample: false, people: [], asker: { name: 'Dana' }, me: { teams: [], canAnswer: [], isAsker: true },
  config: { fields, teams, rules, buttons: { yes: 'Confirm', no: 'Decline' } },
  values: { guests: '25', room: 'Garden', start: '18:00' },
  blockers: [{ key: 'EVT-13', summary: 'Floor plan', done: false }],
  waiting: null, declined: null, outside: null, saved: null, ...extra,
});

test('mailNoteKey: one wording per reason, and one or many teams without a group', () => {
  assert.equal(mailNoteKey('no-group', 1), 'ticket.waiting.mail.noGroupOne');
  assert.equal(mailNoteKey('no-group', 2), 'ticket.waiting.mail.noGroupMany');
  assert.equal(mailNoteKey('mail-off', 2), 'ticket.waiting.mail.mailOff');
  assert.equal(mailNoteKey('other', 1), 'ticket.waiting.mail.other');
  assert.equal(mailNoteKey('failed', 1), 'ticket.waiting.mail.other');
});

test('nextValues sends only what differs', () => {
  assert.deepEqual(nextValues(base(), { guests: '36', room: 'Garden', start: '18:00' }), { guests: '36' });
});

test('draftProblem: same, empty, number, fine', () => {
  const v = base();
  assert.deepEqual(draftProblem(v, v.values), { code: 'same' });
  assert.deepEqual(draftProblem(v, { ...v.values, guests: '' }), { code: 'empty', params: { field: 'Guests' } });
  assert.deepEqual(draftProblem(v, { ...v.values, guests: 'lots' }), { code: 'number', params: { field: 'Guests' } });
  assert.equal(draftProblem(v, { ...v.values, guests: '29' }), null);
});

test('button text follows the values', () => {
  const v = base();
  assert.equal(buttonKey(v, { ...v.values, guests: '29' }), 'save');
  assert.equal(buttonKey(v, { ...v.values, guests: '36' }), 'ask');
  assert.equal(buttonKey(v, { ...v.values, room: 'Hall' }), 'ask');
  assert.equal(buttonKey({ ...v, config: { ...v.config, rules: [] } }, { ...v.values, guests: '29' }), 'hold');
  assert.equal(buttonKey(v, v.values), 'save');
  assert.equal(buttonKey(v, { ...v.values, guests: 'x' }), 'save');
});

test('button says save when unblocked if only blockers are needed', () => {
  const v = base({ config: { fields, teams, rules: [{ id: 'r', field: 'guests', op: 'above', value: '30', needs: ['blockers'] }], buttons: {} } });
  assert.equal(buttonKey(v, { ...v.values, guests: '36' }), 'saveWhenUnblocked');
  const done = { ...v, blockers: [{ key: 'EVT-13', summary: 'x', done: true }] };
  assert.equal(buttonKey(done, { ...v.values, guests: '36' }), 'save');
});

test('fieldHint covers each kind of rule', () => {
  assert.deepEqual(fieldHint(rules, 'guests'), { key: 'ticket.hint.upTo', params: { high: 30 } });
  assert.deepEqual(fieldHint(rules, 'room'), { key: 'ticket.hint.any' });
  assert.deepEqual(fieldHint(rules, 'start'), { key: 'ticket.hint.isHeld', params: { value: '23:00' } });
  assert.deepEqual(fieldHint(rules, 'other'), { key: 'ticket.hint.held' });
  assert.deepEqual(fieldHint([{ field: 'n', op: 'other', value: '', needs: [] }], 'n'), { key: 'ticket.hint.none' });
  const both = [{ field: 'g', op: 'above', value: '30', needs: ['a'] }, { field: 'g', op: 'below', value: '10', needs: ['a'] }];
  assert.deepEqual(fieldHint(both, 'g'), { key: 'ticket.hint.betweenHeld', params: { low: 10, high: 30 } });
  assert.deepEqual(fieldHint([...both, { field: 'g', op: 'other', value: '', needs: [] }], 'g'), { key: 'ticket.hint.between', params: { low: 10, high: 30 } });
  assert.deepEqual(fieldHint([both[1]], 'g'), { key: 'ticket.hint.fromHeld', params: { low: 10 } });
});

test('fieldHint uses the tightest limit and ignores rules nobody answers', () => {
  const r = [{ field: 'g', op: 'above', value: '40', needs: ['a'] }, { field: 'g', op: 'above', value: '30', needs: ['a'] }, { field: 'g', op: 'changes', value: '', needs: [] }];
  assert.deepEqual(fieldHint(r, 'g'), { key: 'ticket.hint.upToHeld', params: { high: 30 } });
});

test('tryIdea and tip steps', () => {
  assert.deepEqual(tryIdea(base().config, base().values), { field: 'Guests', value: '31' });
  assert.equal(tryIdea({ fields, rules: [{ field: 'room', op: 'changes', value: '', needs: ['set'] }] }, {}), null);
  assert.equal(tipSteps(base())[0].key, 'ticket.tip.try');
  assert.equal(tipSteps(base({ config: { fields, teams, rules: [], buttons: {} } }))[0].key, 'ticket.tip.tryAny');
});

test('groupNeeds merges teams with the same reasons', () => {
  const same = [{ field: 'guests', op: 'above', value: '30' }];
  const needs = { cat: same, blockers: same, set: [{ field: 'room', op: 'changes', value: '' }] };
  const groups = groupNeeds(needs, fields);
  assert.equal(groups.length, 2);
  assert.deepEqual(groups[0].ids, ['cat', 'blockers']);
  assert.deepEqual(groups[0].reasons, [{ key: 'ticket.reason.above', params: { field: 'Guests', value: '30' } }]);
  assert.deepEqual(groupNeeds(needs, fields, ['cat'])[0].ids, ['blockers']);
  assert.equal(groupNeeds(needs, fields, ['cat', 'blockers', 'set']).length, 0);
});

test('reasonLine names the field', () => {
  assert.deepEqual(reasonLine({ field: 'room', op: 'changes', value: '' }, fields), { key: 'ticket.reason.changes', params: { field: 'Room', value: '' } });
});

test('whoRow: team, answered team, blockers', () => {
  const v = base();
  assert.equal(whoRow('cat', v).sub, null, 'a real ticket never shows the sample person');
  assert.equal(whoRow('cat', base({ sample: true })).sub.text, 'Sam Ortiz');
  assert.equal(whoRow('cat', v, { cat: { name: 'Ana' } }).sub.text, 'Ana');
  assert.equal(whoRow('set', v).sub, null);
  assert.deepEqual(whoRow('blockers', v).label, { text: 'EVT-13 Floor plan' });
  const two = base({ blockers: [{ key: 'A-1', summary: 'a', done: false }, { key: 'A-2', summary: 'b', done: false }] });
  assert.deepEqual(whoRow('blockers', two).label, { key: 'ticket.blockers.many', params: { n: 2 } });
  assert.equal(whoRow('gone', v).team.name, 'gone');
});

test('previewModel: needs and no needs', () => {
  const v = base();
  const p = previewModel(v, { needs: { cat: [{ field: 'guests', op: 'above', value: '30' }], blockers: [{ field: 'guests', op: 'above', value: '30' }] }, notNeeded: ['set', 'mus'], changes: [] });
  assert.equal(p.n, 2);
  assert.equal(p.tone, 'wait');
  assert.equal(p.title.key, 'ticket.preview.mustMany');
  assert.equal(p.note.key, 'ticket.preview.waitsMany');
  assert.deepEqual(p.unaffected.map((x) => x.id), ['set', 'mus']);
  assert.equal(p.showMail, true);
  assert.equal(p.status('blockers').key, 'ticket.preview.mustBeDone');
  const one = previewModel(v, { needs: { blockers: [{ field: 'guests', op: 'above', value: '30' }] }, notNeeded: ['cat'], changes: [] });
  assert.equal(one.title.key, 'ticket.preview.mustOne');
  assert.equal(one.showMail, false);
  const none = previewModel(v, { needs: {}, notNeeded: ['cat'], changes: [] });
  assert.equal(none.tone, 'good');
  assert.equal(none.title.key, 'ticket.preview.now');
  assert.equal(none.note, null);
  assert.deepEqual(none.unaffected, []);
});

test('ago', () => {
  const now = Date.parse('2026-12-21T12:00:00Z');
  assert.deepEqual(ago('2026-12-21T11:59:40Z', now), { key: 'ticket.ago.now' });
  assert.deepEqual(ago(now - 60000, now), { key: 'ticket.ago.minute', params: { n: 1 } });
  assert.deepEqual(ago(now - 5 * 60000, now), { key: 'ticket.ago.minutes', params: { n: 5 } });
  assert.deepEqual(ago(now - 3 * 3600000, now), { key: 'ticket.ago.hours', params: { n: 3 } });
  assert.deepEqual(ago(now - 48 * 3600000, now), { key: 'ticket.ago.days', params: { n: 2 } });
  assert.deepEqual(ago('nonsense', now), { key: 'ticket.ago.now' });
});

const waiting = (extra = {}) => ({
  id: 'w1', by: { name: 'Dana' }, at: '2026-12-21T11:00:00Z', reason: '', changes: [{ field: 'guests', from: '25', to: '36' }],
  needs: { cat: [{ field: 'guests', op: 'above', value: '30' }], blockers: [{ field: 'guests', op: 'above', value: '30' }] },
  answers: {}, left: ['cat', 'blockers'], ...extra,
});

test('waitingModel: my turn', () => {
  const v = base({ waiting: waiting(), me: { teams: ['cat'], canAnswer: ['cat'], isAsker: false } });
  const m = waitingModel(v, Date.parse('2026-12-21T13:00:00Z'));
  assert.deepEqual(m.mine, ['cat']);
  assert.equal(m.title.key, 'ticket.waiting.mine');
  assert.equal(m.total, 2);
  assert.equal(m.done, 0);
  assert.equal(m.progress, 0);
  assert.equal(m.canCancel, false);
  assert.equal(m.keep[0].key, 'ticket.waiting.keepMany');
  assert.deepEqual(m.keep[0].params, { field: 'Guests', from: '25', to: '36', n: 2 });
  assert.deepEqual(m.asked, { key: 'ticket.waiting.asked', params: { when: { key: 'ticket.ago.hours', params: { n: 2 } } } });
  assert.deepEqual(m.groups.flatMap((g) => g.ids), ['blockers']);
});

test('waitingModel: a blank old value reads as empty', () => {
  const m = waitingModel(base({ waiting: waiting({ changes: [{ field: 'guests', from: '', to: '36' }] }) }));
  assert.deepEqual(m.keep[0].params.from, { key: 'shared.empty' });
});

test('waitingModel: says so when the asker is on the team that must answer', () => {
  const own = base({ waiting: waiting(), me: { teams: ['cat'], canAnswer: [], isAsker: true } });
  assert.equal(waitingModel(own).ownChange, true);
  assert.equal(waitingModel({ ...own, me: { teams: [], canAnswer: [], isAsker: true } }).ownChange, false);
});

test('waitingModel: asker view, half done, reason shown', () => {
  const v = base({ waiting: waiting({ reason: 'Two more tables', left: ['blockers'], answers: { cat: { name: 'Sam' } } }), me: { teams: [], canAnswer: [], isAsker: true } });
  const m = waitingModel(v);
  assert.equal(m.progress, 0.5);
  assert.equal(m.done, 1);
  assert.equal(m.canCancel, true);
  assert.equal(m.title.key, 'ticket.waiting.title');
  assert.equal(m.asked.key, 'ticket.waiting.said');
  assert.equal(m.isDone('cat'), true);
  assert.equal(m.isDone('blockers'), false);
  assert.deepEqual(m.mine, []);
});

test('leftOf falls back to the engine when the server sends no list', () => {
  const w = waiting({ left: undefined, answers: { cat: { name: 'Sam' } } });
  assert.deepEqual(leftOf(base({ waiting: w })), ['blockers']);
  assert.deepEqual(leftOf(base({ waiting: w, blockers: [{ key: 'E', summary: 's', done: true }] })), []);
});

test('rowStatus', () => {
  assert.deepEqual(rowStatus('cat', true), { kind: 'done', key: 'ticket.status.confirmed' });
  assert.deepEqual(rowStatus('cat', false), { kind: 'wait', key: 'ticket.status.waiting' });
  assert.deepEqual(rowStatus('blockers', true), { kind: 'done', key: 'ticket.status.done' });
  assert.deepEqual(rowStatus('blockers', false), { kind: 'wait', key: 'ticket.status.notDone' });
});

test('declineProblem needs words', () => {
  assert.equal(declineProblem('  '), 'reason');
  assert.equal(declineProblem(undefined), 'reason');
  assert.equal(declineProblem('Not that week'), null);
});

test('tagOf: outside beats declined beats waiting', () => {
  assert.deepEqual(tagOf(base()), { kind: 'idle', key: 'ticket.tag.idle' });
  assert.deepEqual(tagOf(base({ waiting: waiting() })), { kind: 'wait', key: 'ticket.tag.waiting', params: { n: 2 } });
  assert.equal(tagOf(base({ declined: { team: 'cat' } })).key, 'ticket.tag.declined');
  assert.equal(tagOf(base({ declined: { team: 'cat' }, outside: { person: {} } })).key, 'ticket.tag.outside');
});

test('layout: which boxes and which body', () => {
  assert.deepEqual(layout(base()), { outside: false, declined: false, saved: null, body: 'form' });
  assert.equal(layout(base({ waiting: waiting() })).body, 'waiting');
  assert.equal(layout(base({ outside: { person: {} } })).body, 'choose');
  assert.equal(layout(base({ sample: true }), 'cat').body, 'nothing');
  assert.equal(layout(base({ sample: false }), 'cat').body, 'form');
  assert.equal(layout(base({ sample: true }), '').body, 'form');
  const saved = { kind: 'now', changes: [] };
  assert.equal(layout(base({ saved })).saved, saved);
  assert.equal(layout(base({ saved, waiting: waiting() })).saved, null);
  assert.equal(layout(base({ declined: { team: 'cat' }, waiting: waiting() })).declined, false);
});

test('sampleBar shows the blocker and the outside button when they make sense', () => {
  assert.deepEqual(sampleBar(base()), { finish: 'EVT-13', outside: true, canRemove: false });
  assert.equal(sampleBar(base({ canRemoveSamples: true })).canRemove, true);
  assert.deepEqual([removeStep(base({ canRemoveSamples: true })), removeStep(base()), removeStep(base({ canRemoveSamples: 'yes' }))], ['ask', 'denied', 'denied']);
  assert.deepEqual(sampleBar(base({ blockers: [{ key: 'E', summary: 's', done: true }], waiting: waiting() })), { finish: null, outside: false, canRemove: false });
  assert.equal(sampleBar(base({ outside: { person: {} } })).outside, false);
});

test('needsRefresh', () => {
  assert.equal(needsRefresh('stale'), true);
  assert.equal(needsRefresh('empty'), false);
});

test('links: fields, groups, notes, summary', () => {
  assert.deepEqual(changedFields([{ field: 'a' }, { field: 'b' }, { field: 'a' }]), ['a', 'b']);
  const items = [{ auto: true, title: 'A' }, { auto: false, title: 'B', quote: 'goes live Jan 12' }, { auto: false, title: 'C', heading: 'January' }, { auto: false, title: 'D' }];
  const g = linkGroups(items);
  assert.equal(g.auto.length, 1);
  assert.equal(g.hand.length, 3);
  assert.deepEqual(linkNote(items[0]), { key: 'ticket.links.autoNote' });
  assert.deepEqual(linkNote(items[1]), { text: '"goes live Jan 12"' });
  assert.deepEqual(linkNote(items[2]), { text: 'January' });
  assert.equal(linkNote(items[3]), null);
  assert.equal(linkSummary(null), 'ticket.links.summaryUnknown');
  assert.equal(linkSummary(linkGroups([])), 'ticket.links.summaryNone');
  assert.equal(linkSummary(linkGroups([items[0]])), 'ticket.links.summaryOne');
  assert.equal(linkSummary(g), 'ticket.links.summaryMany');
});

test('a rule with several conditions: the reason names each one, and the hint says a joined rule may apply', () => {
  const reason = { field: 'guests', op: 'above', value: '30', join: 'and', more: [{ field: 'room', op: 'is', value: 'Hall A' }, { field: 'start', op: 'changes', value: '' }] };
  assert.deepEqual(reasonLine(reason, fields), {
    key: 'ticket.cond.and',
    params: {
      left: { key: 'ticket.cond.and', params: { left: { key: 'ticket.cond.above', params: { field: 'Guests', value: '30' } }, right: { key: 'ticket.cond.is', params: { field: 'Room', value: 'Hall A' } } } },
      right: { key: 'ticket.cond.changes', params: { field: 'Start time', value: '' } },
    },
  });
  assert.equal(reasonLine({ ...reason, join: 'or', more: reason.more.slice(0, 1) }, fields).key, 'ticket.cond.or');
  // Mixed: Guests above 30, or (Room is Hall A and Start time changes). The or between groups gets a comma.
  const mixed = { field: 'guests', op: 'above', value: '30', more: [{ ...reason.more[0], join: 'or' }, { ...reason.more[1], join: 'and' }] };
  assert.deepEqual(reasonLine(mixed, fields), {
    key: 'ticket.cond.orGroups',
    params: {
      left: { key: 'ticket.cond.above', params: { field: 'Guests', value: '30' } },
      right: { key: 'ticket.cond.and', params: { left: { key: 'ticket.cond.is', params: { field: 'Room', value: 'Hall A' } }, right: { key: 'ticket.cond.changes', params: { field: 'Start time', value: '' } } } },
    },
  });
  assert.deepEqual(reasonLine({ field: 'guests', op: 'above', value: '30' }, fields), { key: 'ticket.reason.above', params: { field: 'Guests', value: '30' } }, 'old reasons read the same');
  const joined = [
    { field: 'guests', op: 'above', value: '30', needs: ['cat'] },
    { field: 'guests', op: 'other', value: '', needs: [] },
    { field: 'room', op: 'is', value: 'Hall A', needs: ['set'], more: [{ field: 'guests', op: 'above', value: '10' }] },
  ];
  assert.deepEqual(fieldHint(joined, 'guests'), { key: 'ticket.hint.withMore', params: { hint: { key: 'ticket.hint.upTo', params: { high: 30 } } } });
  assert.deepEqual(fieldHint(joined.slice(0, 2), 'guests'), { key: 'ticket.hint.upTo', params: { high: 30 } });
  // Two teams with the same joined reason share one "Because" line.
  const needs = { cat: [reason], set: [reason] };
  assert.equal(groupNeeds(needs, fields).length, 1);
});

test('"is not" and "is empty": hints and reasons in plain words', () => {
  const not = [{ field: 'room', op: 'isnot', value: 'Hall A', needs: ['set'] }];
  assert.deepEqual(fieldHint(not, 'room'), { key: 'ticket.hint.isnotHeld', params: { value: 'Hall A' } });
  assert.deepEqual(fieldHint([...not, { field: 'room', op: 'other', value: '', needs: [] }], 'room'), { key: 'ticket.hint.isnot', params: { value: 'Hall A' } });
  const empty = [{ field: 'room', op: 'empty', value: '', needs: ['set'] }];
  assert.deepEqual(fieldHint(empty, 'room'), { key: 'ticket.hint.emptyHeld' });
  assert.deepEqual(fieldHint([...empty, { field: 'room', op: 'other', value: '', needs: [] }], 'room'), { key: 'ticket.hint.empty' });
  assert.deepEqual(reasonLine({ field: 'room', op: 'isnot', value: 'Hall A' }, fields), { key: 'ticket.reason.isnot', params: { field: 'Room', value: 'Hall A' } });
  assert.deepEqual(reasonLine({ field: 'room', op: 'empty', value: '' }, fields), { key: 'ticket.reason.empty', params: { field: 'Room', value: '' } });
  const joined = reasonLine({ field: 'guests', op: 'above', value: '30', join: 'and', more: [{ field: 'room', op: 'empty', value: '' }] }, fields);
  assert.deepEqual(joined.params.right, { key: 'ticket.cond.empty', params: { field: 'Room', value: '' } });
  // Clearing is a problem only when no rule says what an empty value needs.
  assert.equal(draftProblem({ ...base(), config: { ...base().config, rules: empty } }, { room: '' }), null);
});
