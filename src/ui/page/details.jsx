// The details people can change on the ticket panel. Add one Jira already has, or make a new protected one.
import React, { useState } from 'react';
import { Box, Icon, Inline, Pressable, Spinner, Stack, Textfield, xcss } from '@forge/react';
import { Text } from '../shared/Text.jsx';
import { ActionButton, ErrorNote, FieldIcon, Panel, PanelBody, TeamTile } from '../shared/ui.jsx';
import { glyph } from '../shared/icons.js';
import { t } from '../shared/text.js';
import { run } from './api.js';
import { Menu } from '../shared/Menu.jsx';
import { Chip, Pick } from './parts.jsx';
import * as m from './model.js';

const box = xcss({ borderColor: 'color.border', borderStyle: 'solid', borderWidth: 'border.width', borderRadius: 'radius.small' });

export default function Details({ config, ro, update }) {
  const [open, setOpen] = useState(false);
  const [available, setAvailable] = useState(null);
  const [name, setName] = useState('');
  const [formKey, setFormKey] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const [note, setNote] = useState('');
  const [query, setQuery] = useState('');
  const [pick, setPick] = useState(null); // detail whose icon is being chosen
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
    setNote(res.data.notes?.[0] ?? '');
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
      {picked && !ro ? (
        <Box xcss={box} padding="space.200">
          <Stack space="space.150">
            <Text weight="bold">{t('page.rules.details.look', { name: picked.name })}</Text>
            <Text size="small" weight="bold">{t('page.rules.teams.color')}</Text>
            <Inline space="space.050" shouldWrap>
              <Pick on={!m.COLORS.includes(picked.color)}>
                <Pressable onClick={() => update((c) => m.setField(c, picked.id, { color: null }))} padding="space.075" backgroundColor="color.background.neutral.subtle">
                  <Icon glyph={glyph(picked.icon)} label={t('page.rules.details.noColor')} />
                </Pressable>
              </Pick>
              {m.COLORS.map((color) => (
                <Pick key={color} on={picked.color === color}>
                  <Pressable onClick={() => update((c) => m.setField(c, picked.id, { color }))} padding="space.050" backgroundColor="color.background.neutral.subtle">
                    <TeamTile team={{ ...picked, color }} label={t(`page.rules.teams.colors.${color}`)} />
                  </Pressable>
                </Pick>
              ))}
            </Inline>
            <Text size="small" weight="bold">{t('page.rules.details.iconLabel')}</Text>
            <Inline space="space.050" shouldWrap>
              {m.ICONS.filter((icon) => icon !== 'link').map((icon) => (
                <Pick key={icon} on={picked.icon === icon}>
                  <Pressable onClick={() => update((c) => m.setField(c, picked.id, { icon }))} padding="space.075" backgroundColor="color.background.neutral.subtle">
                    <Icon glyph={glyph(icon)} label={t(`page.rules.teams.icons.${icon}`)} />
                  </Pressable>
                </Pick>
              ))}
            </Inline>
            <Inline><ActionButton kind="plain" onPress={() => setPick(null)}>{t('page.rules.teams.closeEdit')}</ActionButton></Inline>
          </Stack>
        </Box>
      ) : null}
      {open && !ro ? (
        <Box xcss={box} padding="space.200">
          <Stack space="space.150">
            <Stack space="space.050">
              <Text weight="bold">{t('page.rules.details.newTitle')}</Text>
              <Text size="small" color="color.text.subtle">{t('page.rules.details.newHint')}</Text>
              <Inline space="space.100" alignBlock="center">
                <Textfield isCompact key={formKey} placeholder={t('page.rules.details.placeholder')} defaultValue="" isDisabled={busy} onChange={(e) => setName(e.target.value)} />
                <ActionButton kind="primary" onPress={make} isLoading={busy}>{t('page.rules.details.make')}</ActionButton>
              </Inline>
            </Stack>
            <Stack space="space.050">
              <Text weight="bold">{t('page.rules.details.jiraTitle')}</Text>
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
      {note ? <Text size="small" color="color.text.warning">{t(`page.note.${note}`)}</Text> : null}
      {error ? <ErrorNote code={error.code} params={error.params} /> : null}
    </Stack>
  );
}
