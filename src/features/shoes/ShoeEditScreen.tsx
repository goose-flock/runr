// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

import { useEffect, useState } from 'react'
import { BackLink } from '../ready/parts'
import { View } from 'react-native'
import { router, useLocalSearchParams } from 'expo-router'
import { Body, Cells, Label, Pill, Screen, Slab, useTheme } from '@goose/ui-native'
import { useRepos } from '../../app/_db'
import type { Shoe } from '../../data/repo/shoe'
import type { Units } from '../../lib/format'
import { Field } from '../add/Field'
import { parseShoeForm, unitText, type ShoeForm } from './logic'

const EMPTY: ShoeForm = { name: '', nickname: '', retireAfter: '', alreadyOn: '', isDefault: false }

/** Add or edit a pair: name, nickname, retire after, already on them, default, retire or unretire, delete. All through `repos.shoes`. */
export function ShoeEditScreen() {
  const { id } = useLocalSearchParams<{ id: string }>()
  const isNew = id === 'new'
  const repos = useRepos()
  const { palette } = useTheme()
  const [units, setUnits] = useState<Units>('km')
  const [form, setForm] = useState<ShoeForm>(EMPTY)
  const [shoe, setShoe] = useState<Shoe | null>(null)
  const [errors, setErrors] = useState<Partial<Record<'name' | 'retireAfter' | 'alreadyOn', string>>>({})
  const [loaded, setLoaded] = useState(isNew)
  const [confirmDelete, setConfirmDelete] = useState(false)
  const [saving, setSaving] = useState(false)

  useEffect(() => {
    let live = true
    void (async () => {
      const s = await repos.settings.all()
      if (!live) return
      setUnits(s.units)
      if (isNew) return
      const cur = await repos.shoes.get(id)
      if (!live) return
      if (cur) {
        setShoe(cur)
        setForm({ name: cur.name, nickname: cur.nickname ?? '', retireAfter: unitText(cur.retireAfterM, s.units), alreadyOn: unitText(cur.startDistanceM, s.units, true), isDefault: cur.isDefault })
      }
      setLoaded(true)
    })()
    return () => {
      live = false
    }
  }, [repos, id, isNew])

  const set = <K extends keyof ShoeForm>(k: K, v: ShoeForm[K]) => {
    setForm((f) => ({ ...f, [k]: v }))
    setErrors((e) => ({ ...e, [k]: undefined }))
  }

  const save = async () => {
    if (saving) return
    const r = parseShoeForm(form, units)
    if (!r.ok) return setErrors(r.errors)
    setSaving(true)
    try {
      await repos.shoes.save({ ...(isNew ? {} : { id }), ...r.value })
      router.back()
    } catch {
      setErrors({ name: "The pair couldn't be saved." })
      setSaving(false)
    }
  }

  if (!loaded) return <Screen mode="theme" scroll={false}>{null}</Screen>
  if (!isNew && !shoe) {
    return (
      <Screen mode="theme" scroll={false}>
        <View style={{ paddingTop: 32, gap: 16, alignItems: 'flex-start' }}>
          <Body size="display">This pair was removed.</Body>
          <Pill label="Back" height={44} onPress={() => router.back()} />
        </View>
      </Screen>
    )
  }

  const retired = shoe?.retiredAt !== undefined
  return (
    <Screen mode="theme" scroll footer={<Slab label="Saves the pair" figure={{ value: isNew ? 'Add shoes' : 'Save shoes' }} onPress={() => void save()} />}>
      <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', minHeight: 52, paddingTop: 8 }}>
        <BackLink label="Shoes" to="Shoes" onPress={() => router.back()} />
        <Label tone="ink3">{isNew ? 'New pair' : retired ? 'Retired' : 'Edit'}</Label>
      </View>

      <View style={{ marginTop: 20, gap: 16 }}>
        <Field label="Name" value={form.name} onChange={(v) => set('name', v)} placeholder="Nimbus 26" error={errors.name} />
        <Field label="Nickname (optional)" value={form.nickname} onChange={(v) => set('nickname', v)} placeholder="The blue ones" />
        <View style={{ flexDirection: 'row', gap: 12 }}>
          <Field label={`Retire after · ${units.toUpperCase()}`} value={form.retireAfter} onChange={(v) => set('retireAfter', v)} placeholder="800" error={errors.retireAfter} keyboard="decimal-pad" />
          <Field label={`Already on them · ${units.toUpperCase()}`} value={form.alreadyOn} onChange={(v) => set('alreadyOn', v)} placeholder="0" error={errors.alreadyOn} keyboard="decimal-pad" />
        </View>
        <View style={{ gap: 8 }}>
          <Label tone="ink3">Default pair</Label>
          <Cells
            options={[
              { value: 'yes', label: 'Yes' },
              { value: 'no', label: 'No' },
            ]}
            value={form.isDefault ? 'yes' : 'no'}
            onChange={(v) => set('isDefault', v === 'yes')}
            columns={2}
            height={48}
            accessibilityLabel="Default pair"
          />
          <Body size="secondary" tone="ink2">
            New runs start on the default pair.
          </Body>
        </View>
      </View>

      {!isNew && shoe ? (
        <View style={{ marginTop: 32, borderTopWidth: 1, borderTopColor: palette.hair, paddingTop: 16, gap: 12, alignItems: 'flex-start' }}>
          <Pill
            label={retired ? 'Unretire this pair' : 'Retire this pair'}
            height={44}
            onPress={() => void (retired ? repos.shoes.unretire(shoe.id) : repos.shoes.retire(shoe.id)).then(() => router.back())}
          />
          {confirmDelete ? (
            <View style={{ gap: 12 }}>
              <Body size="secondary" tone="ink2">
                Delete this pair? The runs on it stay in your history.
              </Body>
              <View style={{ flexDirection: 'row', gap: 12 }}>
                <Pill label="Keep it" height={44} onPress={() => setConfirmDelete(false)} />
                <Pill label="Delete" height={44} inverted onPress={() => void repos.shoes.remove(shoe.id).then(() => router.back())} />
              </View>
            </View>
          ) : (
            <Pill label="Delete…" height={44} onPress={() => setConfirmDelete(true)} />
          )}
        </View>
      ) : null}
    </Screen>
  )
}
