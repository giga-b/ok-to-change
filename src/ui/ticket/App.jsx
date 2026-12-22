// The ticket panel. State lives here. What to show comes from model.js.
import React, { useEffect, useRef, useState } from 'react';
import { Box, Inline, Spinner, Stack } from '@forge/react';
import { Text } from '../shared/Text.jsx';
import { ActionButton, ErrorNote, Panel, PanelBody, StatusTag, Tip, TitleRow } from '../shared/ui.jsx';
import { call } from '../shared/call.js';
import { t } from '../shared/text.js';
import { useTips } from '../shared/tips.js';
import { DeclinedBox, OutsideBox, SavedBox } from './Boxes.jsx';
import { Form } from './Form.jsx';
import { Preview } from './Preview.jsx';
import { PageLink, RemoveSamples, SampleBar } from './SampleBar.jsx';
import { Waiting } from './Waiting.jsx';
import { declineProblem, draftProblem, layout, needsRefresh, nextValues, removeStep, tagOf, tipSteps } from './model.js';
import { say } from './say.js';

function Shell({ right, children }) {
  return (
    <Panel>
      <TitleRow icon="lock-locked" title={t('ticket.title')} right={right} />
      {children}
    </Panel>
  );
}

export function App() {
  const [as, setAs] = useState('');
  const [view, setView] = useState(null);
  const [failure, setFailure] = useState(null);
  const [draft, setDraft] = useState({});
  const [reason, setReason] = useState('');
  const [preview, setPreview] = useState(null);
  const [busy, setBusy] = useState('load');
  const [note, setNote] = useState(null);
  const [declining, setDeclining] = useState(null);
  const [why, setWhy] = useState('');
  const [removing, setRemoving] = useState(null); // null, 'ask' or 'denied'
  const [removeError, setRemoveError] = useState(null);
  const [removed, setRemoved] = useState(false);
  // Text boxes are uncontrolled (defaultValue), so typing never pushes a value back into them. They start again from
  // the ticket only when a new view arrives: rev goes up and becomes part of their key.
  const [rev, setRev] = useState(0);
  const tips = useTips();
  // Goes up with every new view, edit and action, so a late catch-up never replaces something newer.
  const touched = useRef(0);
  const caughtUp = useRef(false);
  const touch = () => { touched.current += 1; };

  const accept = (next) => {
    touch();
    setRev((r) => r + 1);
    setView(next);
    setFailure(null);
    setDraft({ ...next.values });
    setPreview(null);
    setNote(null);
    setDeclining(null);
    setWhy('');
  };

  /** The ticket as stored shows first. Then, once per panel, a look at Jira's latest edits; when it found any, the panel shows them. */
  const load = async (who) => {
    setBusy('load');
    const reply = await call('getTicket', { as: who, quick: true });
    setBusy('');
    if (!reply.ok) return setFailure(reply.error);
    accept(reply.data);
    if (caughtUp.current) return undefined;
    caughtUp.current = true;
    const seen = touched.current;
    const fresh = await call('catchUp', { as: who });
    // Something newer is on screen, or being typed: leave it. The next action reads the ticket again anyway.
    if (fresh.ok && fresh.data?.changed && touched.current === seen) accept(fresh.data.view);
    return undefined;
  };

  useEffect(() => { load(as); }, [as]);

  /** Shows why something was refused. When that means the screen is old, it reads the ticket again first. */
  const refuse = async (error) => {
    if (needsRefresh(error?.code)) {
      const fresh = await call('getTicket', { as });
      if (fresh.ok) accept(fresh.data);
    }
    setNote(error);
  };

  // Runs one server call that returns the new ticket.
  const act = async (name, payload, tag) => {
    touch();
    setBusy(tag);
    setNote(null);
    const reply = await call(name, payload);
    if (reply.ok) {
      setBusy('');
      accept(reply.data);
      if (name === 'propose') setReason('');
      return;
    }
    await refuse(reply.error);
    setBusy('');
  };

  // The samples are gone, and this ticket with them. Nothing more is asked of the server.
  if (removed) {
    return (
      <Shell>
        <PanelBody>
          <Stack space="space.100">
            <Text>{t('ticket.sample.removed')}</Text>
            <PageLink projectKey={view?.issue.projectKey} />
          </Stack>
        </PanelBody>
      </Shell>
    );
  }

  if (!view) {
    return (
      <Shell>
        <PanelBody>
          {failure ? (
            <Stack space="space.100" alignInline="start">
              <ErrorNote code={failure.code} params={failure.params} />
              <ActionButton kind="primary" onPress={() => load(as)} isLoading={busy === 'load'}>{t('shared.retry')}</ActionButton>
            </Stack>
          ) : (
            <Inline space="space.100" alignBlock="center"><Spinner size="small" label={t('shared.loading')} /><Text color="color.text.subtle">{t('ticket.loadingTitle')}</Text></Inline>
          )}
        </PanelBody>
      </Shell>
    );
  }

  const lay = layout(view, as);
  const tag = tagOf(view);
  const sample = view.sample;

  const onDraft = (id, value) => {
    touch();
    setDraft((d) => ({ ...d, [id]: value }));
    setPreview(null);
    setNote(null);
  };
  const onPreview = async () => {
    const problem = draftProblem(view, draft);
    setPreview(null);
    if (problem) return setNote(problem);
    touch();
    setBusy('preview');
    setNote(null);
    const reply = await call('preview', { next: nextValues(view, draft), seen: view.values });
    if (reply.ok) setPreview(reply.data);
    else await refuse(reply.error);
    setBusy('');
  };
  const onSubmit = () => {
    const problem = draftProblem(view, draft);
    if (problem) return setNote(problem);
    return act('propose', { next: nextValues(view, draft), seen: view.values, reason: reason.trim(), as }, 'submit');
  };
  const onAnswer = (teamId, yes) => {
    if (!yes) {
      const code = declineProblem(why);
      if (code) return setNote({ code });
    }
    return act('answer', { changeId: view.waiting.id, teamId, yes, reason: yes ? '' : why.trim(), as }, `answer:${teamId}:${yes ? 'yes' : 'no'}`);
  };

  const onRemove = () => { setRemoveError(null); setRemoving(removing ? null : removeStep(view)); };
  const onRemoveYes = async () => {
    touch();
    setBusy('removeSamples');
    setRemoveError(null);
    const reply = await call('removeSamples');
    setBusy('');
    if (reply.ok) return setRemoved(true);
    return setRemoveError(reply.error);
  };

  return (
    <Stack space="space.200">
      {sample ? <SampleBar view={view} as={as} busy={busy} onAs={(next) => setAs(next)} onFinish={() => act('sampleFinishBlocker', {}, 'finish')} onOutside={() => act('sampleChangeOutside', {}, 'outside')} onRemove={onRemove} /> : null}
      {sample && removing ? <RemoveSamples view={view} step={removing} busy={busy} error={removeError} onYes={onRemoveYes} onNo={() => setRemoving(null)} /> : null}
      {sample ? <Tip screen="ticket" steps={tipSteps(view).map(say)} /> : null}
      {sample && tips.loaded && tips.isHidden('ticket') ? <Inline><ActionButton kind="quiet" onPress={() => tips.showAll()}>{t('shared.tip.show')}</ActionButton></Inline> : null}
      {lay.outside ? <OutsideBox view={view} busy={busy} onPutBack={(ask) => act('putBack', { ask }, ask ? 'putBackAsk' : 'putBack')} /> : null}
      {lay.declined ? <DeclinedBox view={view} busy={busy} canAsk={lay.body === 'form'} onDismiss={() => act('dismiss', {}, 'dismiss')} /> : null}
      {lay.saved ? <SavedBox view={view} /> : null}
      <Panel tone={lay.body === 'waiting' ? 'wait' : 'plain'}>
        <TitleRow
          icon="lock-locked"
          title={t('ticket.title')}
          right={busy === 'load' ? <Spinner size="small" label={t('shared.loading')} /> : <StatusTag kind={tag.kind} text={t(tag.key, tag.params)} />}
        />
        {lay.body === 'form' ? (
          <Form view={view} rev={rev} draft={draft} reason={reason} busy={busy} note={note} onDraft={onDraft} onReason={(value) => { touch(); setReason(value); setNote(null); }} onPreview={onPreview} onSubmit={onSubmit} />
        ) : null}
        {lay.body === 'waiting' ? (
          <Waiting
            view={view} declining={declining} why={why} busy={busy} note={note}
            onWhy={(value) => { touch(); setWhy(value); setNote(null); }}
            onDecline={(id) => { touch(); setDeclining(id); setNote(null); }}
            onBack={() => { setDeclining(null); setNote(null); }}
            onAnswer={onAnswer}
            onCancel={() => act('cancel', { as }, 'cancel')}
          />
        ) : null}
        {lay.body === 'choose' ? <PanelBody><Text color="color.text.subtle">{t('ticket.outside.first')}</Text></PanelBody> : null}
        {lay.body === 'nothing' ? <PanelBody><Text color="color.text.subtle">{t('ticket.nothing')}</Text></PanelBody> : null}
      </Panel>
      {preview && lay.body === 'form' ? <Preview view={view} data={preview} reason={reason} /> : null}
    </Stack>
  );
}
