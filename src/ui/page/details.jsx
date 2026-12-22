// The details people can change on the ticket panel. Add one Jira already has, or make a new protected one.
import React, { useState } from 'react';
import { Box, Icon, Inline, Spinner, Stack, Textfield, xcss } from '@forge/react';
import { Text } from '../shared/Text.jsx';
import { ActionButton, ErrorNote, FieldIcon, Panel, PanelBody } from '../shared/ui.jsx';
import { t } from '../shared/text.js';
import { run } from './api.js';
import { Menu } from '../shared/Menu.jsx';
import { Chip } from './parts.jsx';
import { LookPicker } from './look.jsx';
import { Notes } from './empty.jsx';
import * as m from './model.js';

// A detail name is 1 to 3 words, so its box is short and the Make it button sits right next to it.
const shortInput = xcss({ width: '240px' });
const box = xcss({ borderColor: 'color.border', borderStyle: 'solid', borderWidth: 'border.width', borderRadius: 'radius.small' });

export default function Details({ config, ro, update }) {
  const [open, setOpen] = useState(false);
  const [available, setAvailable] = useState(null);
  const [name, setName] = useState('');
  const [formKey, setFormKey] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const [notes, setNotes] = useState([]);
  const [query, setQuery] = useState('');
  const [pick, setPick] = useState(null); // detail whose look is being chosen
  const [removing, setRemoving] = useState(null); // detail waiting for "remove its rules too?"

  const toggle = async () => {
    setOpen(!open);
    setError(null);
    if (open || available) return;
    const res = await run('listFields');
    if (res.error) setError(res.error);
    setAvailable(res.data ?? []);
  };
  const make = async () => {
    if (!name.trim()) return setError({ code: 'empty', params: { field: t('page.rules.details.newName') } });
    setBusy(true);
    setError(null);
    const res = await run('addField', { name: name.trim() });
    setBusy(false);
    if (res.error) return setError(res.error);
    update((c) => m.addField(c, res.data.field));
    setNotes(res.data.notes ?? []);
    setName('');
    setFormKey((k) => k + 1);
    return setOpen(false);
  };
  const tryRemove = (id) => {
    setPick(null);
    if (m.fieldUse(config, id)) setRemoving(id);
    else update((c) => m.removeField(c, id));
  };
  const picked = pick ? config.fields.find((f) => f.id === pick) : null;
  const gone = removing ? config.fields.find((f) => f.id === removing) : null;
  const choices = available ? m.fieldChoices(config, available).filter((f) => f.name.toLowerCase().includes(query.trim().toLowerCase())) : [];

  return (
    <Stack space="space.100">
      <Inline space="space.100" alignBlock="center" shouldWrap>
        <Text size="small" weight="bold">{t('page.rules.details.title')}</Text>
        {config.fields.map((f) => (
          <Chip
            key={f.id} picture={<FieldIcon field={f} />} name={f.name} on={pick === f.id}
            onPress={ro ? undefined : () => { setRemoving(null); setPick(pick === f.id ? null : f.id); }}
            onRemove={ro ? undefined : () => tryRemove(f.id)} removeLabel={t('page.rules.details.remove', { name: f.name })}
          />
        ))}
        {ro ? null : <ActionButton kind="add" onPress={toggle}>{t('page.rules.details.add')}</ActionButton>}
      </Inline>
      {gone && !ro ? (
        <Panel tone="bad"><PanelBody>
          <Stack space="space.100">
            <Text>{m.fieldUse(config, gone.id) === 1 ? t('page.rules.details.usedOne', { name: gone.name }) : t('page.rules.details.usedMany', { name: gone.name, count: m.fieldUse(config, gone.id) })}</Text>
            <Inline space="space.100">
              <ActionButton kind="no" onPress={() => { update((c) => m.removeField(c, gone.id)); setRemoving(null); }}>{t('page.rules.details.removeYes')}</ActionButton>
              <ActionButton kind="plain" onPress={() => setRemoving(null)}>{t('page.rules.details.keep')}</ActionButton>
            </Inline>
          </Stack>
        </PanelBody></Panel>
      ) : null}
      {picked && !ro ? <LookPicker item={picked} kind="detail" onChange={(patch) => update((c) => m.setField(c, picked.id, patch))} onClose={() => setPick(null)} /> : null}
      {open && !ro ? (
        <Box xcss={box} padding="space.200">
          <Stack space="space.150">
            <Stack space="space.050">
              <Inline space="space.100" alignBlock="center">
                <Icon glyph="shield" label="" size="small" color="color.icon.subtle" />
                <Text weight="bold">{t('page.rules.details.newTitle')}</Text>
              </Inline>
              <Text size="small" color="color.text.subtle">{t('page.rules.details.newHint')}</Text>
              <Inline space="space.100" alignBlock="center">
                <Box xcss={shortInput}><Textfield isCompact key={formKey} placeholder={t('page.rules.details.placeholder')} defaultValue="" isDisabled={busy} onChange={(e) => setName(e.target.value)} /></Box>
                <ActionButton kind="primary" onPress={make} isLoading={busy}>{t('page.rules.details.make')}</ActionButton>
              </Inline>
            </Stack>
            <Stack space="space.050">
              <Inline space="space.100" alignBlock="center">
                <Icon glyph="eye-open" label="" size="small" color="color.icon.subtle" />
                <Text weight="bold">{t('page.rules.details.jiraTitle')}</Text>
              </Inline>
              <Text size="small" color="color.text.subtle">{t('page.rules.details.jiraHint')}</Text>
              {available ? (
                <Inline>
                  <Menu
                    label={t('page.rules.details.pick')} items={choices} empty={t('page.rules.details.none')}
                    top={<Textfield isCompact placeholder={t('page.rules.details.search')} defaultValue={query} onChange={(e) => setQuery(e.target.value)} />}
                    onPick={(id) => { update((c) => m.addField(c, available.find((f) => f.id === id))); setQuery(''); setOpen(false); }}
                  />
                </Inline>
              ) : <Spinner size="small" label={t('shared.loading')} />}
            </Stack>
          </Stack>
        </Box>
      ) : null}
      <Notes notes={notes} size="small" />
      {error ? <ErrorNote code={error.code} params={error.params} /> : null}
    </Stack>
  );
}
