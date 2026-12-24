"use client"
// /acord-130: workers compensation questionnaire (left) + the real ACORD 130 pages with a live overlay (right).
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import Link from 'next/link'
import { PolicyUpload } from '@/components/PolicyUpload'
import { AcordPane } from '@/components/AcordPane'
import { Page3YesNo } from '@/components/Page3YesNo'
import { PdfDrop, type DropOutcome } from '@/components/PdfDrop'
import { prefill130, isAcord130 } from '@/lib/prefill130'
import { markPrefilled, unmarkOnEdit } from '@/lib/prefillMarks'
import type { PdfRead } from '@/lib/pdfRead'
import { AgencyFields } from '@/components/AgencyFields'
import { ClearAnswers } from '@/components/ClearAnswers'
import { DraftBar } from '@/components/DraftBar'
import { AGENCY_KEYS, clearShared, firstPerson, hydrateShared, loadShared, saveShared, type Shared } from '@/lib/shared'
import { computeItems130, widgets130 } from '@/lib/overlay130'
import { LEADS_WEBHOOK_URL, NETLIFY_FALLBACK, ROUTES, SITE, type RouteKey } from '@/lib/config'
import {
  FORM_NAME_130, DRAFT_130, STATES, ENTITY_130, TITLES, EL_LIMITS, YN_130, COVER_130, OTHER_DESC_130, INFO_NOTICE_130, INFO_NOTICE_TICK_130, MAX_TRAVEL_STATES, MAXLEN, MAX_OWNERS, MAX_CLASSES, MAX_PRIOR, STORAGE_130,
  ownerKeys, classKeys, priorKeys, clampStates, parseStates, validate130, buildPayload130, hasAnyAnswer, isSole, money, fmtFein, oneYearAfter, labelFor130, type Counts, type Flat,
} from '@/lib/acord130Spec'
import { PARTIAL_MESSAGE, statusFields, type SubmissionStatus } from '@/lib/partial'
import {
  DRAFT_NAMES, activeDraftCustomerKey, clearActiveDraft, clearSharedForCustomer, listDraftMetas, loadActiveDraft,
  resolveTabIdentity, saveActiveDraft, startNewDraft, switchToDraft, type DraftMeta, type SharedSnapshot,
} from '@/lib/draftStore'

const CONNECTED = LEADS_WEBHOOK_URL !== ''
const png = (n: number) => `/acord/acord-130-p${String(n).padStart(2, '0')}.png`
// FIX B helpers: exact comparison against the state a restore put in the form (nothing user-typed yet).
const sameFlat = (a: Flat, b: Flat): boolean => {
  const ka = Object.keys(a), kb = Object.keys(b)
  if (ka.length !== kb.length) return false
  for (const k of ka) if ((a[k] ?? '') !== (b[k] ?? '')) return false
  return true
}
const sameCounts = (a: Counts, b: Counts): boolean => a.owners === b.owners && a.classes === b.classes && a.prior === b.prior
// Site visit contact -> Billing / audit contact and Claims contact (field names are the posted ones; the two flags are UI-only and never posted).
const SAME_AS: Record<string, Record<string, string>> = {
  billingSameAsSiteVisit: { inspectionContactName: 'accountingContactName', inspectionContactPhone: 'accountingContactPhone' },
  claimsSameAsSiteVisit: { inspectionContactName: 'claimsContactName', inspectionContactPhone: 'claimsContactPhone' },
}

export function Acord130App() {
  const [v, setV] = useState<Flat>({})
  const [counts, setCounts] = useState({ owners: 1, classes: 1, prior: 1 })
  const [touched, setTouched] = useState<Record<string, boolean>>({})
  const [page, setPage] = useState(1)
  const [focus, setFocus] = useState('')
  const [hint, setHint] = useState('')
  const [status, setStatus] = useState<'idle' | 'ok' | 'bad'>('idle')
  const [message, setMessage] = useState('')
  const [busy, setBusy] = useState(false)
  const [partialOpen, setPartialOpen] = useState(false)
  const [drafts, setDrafts] = useState<DraftMeta[]>([])
  const [savedAt, setSavedAt] = useState<number | null>(null)
  const loaded = useRef(false)
  const dirty = useRef(false)   // true once the visitor has typed here: only then are answers written to the cross-app store
  const restoredPending = useRef(false) // a saved draft was restored at load but its answers are not in the form state yet
  const restoredRef = useRef<{ v: Flat; counts: Counts } | null>(null) // exactly what the restore put in the form
  const editedSinceRestore = useRef(false) // one-way latch: once the form has EVER differed from the restored snapshot, every later change saves (including a change back to the restored value); a fresh restore resets it
  const clearedRef = useRef<Set<string>>(new Set()) // keys THIS draft's user emptied (host 021 B5): the shared store never refills them on this form
  const isSeedable130 = (k: string) => AGENCY_KEYS.includes(k) || k === 'ownerName1' || k === 'ownerTitleRelationship1'
  const leftRef = useRef<HTMLElement>(null)
  const [marks, setMarks] = useState<string[]>([])

  const fixCnt = (c: unknown): Counts => {
    const o = (c && typeof c === 'object' ? c : {}) as Record<string, unknown>
    return { owners: Number(o.owners) || 1, classes: Number(o.classes) || 1, prior: Number(o.prior) || 1 }
  }
  const sharedPatchOf = (vv: Flat, cnt: Counts): Partial<SharedSnapshot> => ({
    agency: Object.fromEntries(AGENCY_KEYS.map(k => [k, vv[k] ?? ''])),
    owners: Array.from({ length: cnt.owners }, (_, i) => { const k = ownerKeys(i + 1); return { name: (vv[k.name] ?? '').trim(), title: (vv[k.title] ?? '').trim() } }),
  })
  // Carry-over from the other apps (editable, never overwrites an answer already here): agency information, and the person typed on 125 / 131 as owner / officer 1.
  // A key the user emptied on THIS draft is never seeded again (B5), even if another draft re-shares the value.
  const seededFor = (baseV: Flat): Flat => {
    const sh = loadShared(), seed: Flat = {}
    for (const k of AGENCY_KEYS) if (!clearedRef.current.has(k) && !(baseV[k] ?? '').trim() && (sh.agency[k] ?? '').trim()) seed[k] = sh.agency[k]
    const p = firstPerson({ ...sh, owners: [] })
    if (p && !clearedRef.current.has('ownerName1') && !(baseV.ownerName1 ?? '').trim()) { seed.ownerName1 = p.name; if (!clearedRef.current.has('ownerTitleRelationship1') && !(baseV.ownerTitleRelationship1 ?? '').trim() && TITLES.includes(p.title)) seed.ownerTitleRelationship1 = p.title }
    return { ...baseV, ...seed }
  }
  useEffect(() => {
    let alive = true
    void (async () => {
      // Decide this tab's identity FIRST (a duplicated tab must fork before anything loads; never blocks the form).
      try { await resolveTabIdentity(DRAFT_130) } catch { /* never break a form */ }
      if (!alive) return
      try {
        const active = loadActiveDraft<{ v: Flat; counts: Counts }>(DRAFT_130)
        setDrafts(listDraftMetas(DRAFT_130))
        hydrateShared(active?.shared ?? null)
        clearedRef.current = new Set(active?.cleared ?? [])
        if (active && active.data && active.data.v && typeof active.data.v === 'object') {
          const base = seededFor({ ...active.data.v })
          const cnt = fixCnt(active.data.counts)
          // Restoring must never overwrite something the visitor has already typed.
          const merged: Flat = { ...base }
          setV(prev => { const m = { ...merged }; for (const [k, x] of Object.entries(prev)) if ((x ?? '').trim() !== '') m[k] = x; return m })
          setCounts(prev => ({ owners: Math.max(prev.owners, cnt.owners), classes: Math.max(prev.classes, cnt.classes), prior: Math.max(prev.prior, cnt.prior) }))
          restoredRef.current = { v: merged, counts: cnt }
          restoredPending.current = true
          editedSinceRestore.current = false // a fresh restore resets the latch
          setSavedAt(active.updated)
        } else setSavedAt(null)
      } catch { /* storage unavailable: still works, answers just do not carry */ }
      loaded.current = true
    })()
    return () => { alive = false }
  }, [])
  useEffect(() => {
    if (!loaded.current) return
    // FIX B: no save and no clear until the restored answers are in the form. This effect fires once right after the
    // load effect while the form is still empty; clearing here deleted the saved draft on EVERY load (two-tab defect B:
    // each load removed the draft and re-created it under a new id, killing the other tab's pin).
    if (restoredPending.current) { restoredPending.current = false; return }
    // Still exactly the restored draft and nothing on this tab has EVER differed from it: save nothing and clear nothing.
    // Once the form has differed (the user typed, dropped a PDF, added a row), the latch is set: every later change
    // saves, including a change BACK to the restored value (round-2 FAIL 2).
    const r = restoredRef.current
    if (r && !editedSinceRestore.current) {
      if (sameFlat(v, r.v) && sameCounts(counts, r.counts)) return
      editedSinceRestore.current = true
    }
    try {
      const keep = Object.fromEntries(Object.entries(v).filter(([k, x]) => x !== '' && x !== undefined))
      if (Object.keys(keep).length || counts.owners > 1 || counts.classes > 1 || counts.prior > 1) {
        const res = saveActiveDraft(DRAFT_130, { v: keep, counts }, { sharedPatch: sharedPatchOf(v, counts), cleared: Array.from(clearedRef.current) })
        setSavedAt(res ? res.ts : null); setDrafts(listDraftMetas(DRAFT_130))
      } else {
        clearActiveDraft(DRAFT_130, { clearShared: true }); hydrateShared(null)
        setSavedAt(null); setDrafts(listDraftMetas(DRAFT_130))
      }
    } catch { /* ignore */ }
  }, [v, counts])

  useEffect(() => {
    if (!dirty.current) return
    const owners = Array.from({ length: counts.owners }, (_, i) => { const k = ownerKeys(i + 1); return { name: (v[k.name] ?? '').trim(), title: (v[k.title] ?? '').trim() } })
    saveShared({ agency: Object.fromEntries(AGENCY_KEYS.map(k => [k, v[k] ?? ''])), owners })
  }, [v, counts])

  const ownerNames = Array.from({ length: counts.owners }, (_, i) => (v[ownerKeys(i + 1).name] ?? '').trim()).filter((x, i, a) => x && a.indexOf(x) === i)
  const errors = useMemo(() => validate130(v, counts), [v, counts])
  const payload = useMemo(() => buildPayload130(v, counts, SITE), [v, counts])
  const items = useMemo(() => computeItems130(payload), [payload])
  // Partial submissions (host 131 + 132): only a name plus a phone OR an email is needed to reach the visitor.
  const errKeys = useMemo(() => Object.keys(errors), [errors])
  const missingKeys = useMemo(() => errKeys.filter(k => (v[k] ?? '').trim() === ''), [errKeys, v])
  const invalidKeys = useMemo(() => errKeys.filter(k => (v[k] ?? '').trim() !== ''), [errKeys, v])
  const nameGiven = (v.businessName ?? '').trim() !== '' || (v.inspectionContactName ?? '').trim() !== ''
  const anyContactTyped = (v.phone ?? '').trim() !== '' || (v.inspectionContactPhone ?? '').trim() !== '' || (v.email ?? '').trim() !== '' || (v.inspectionContactEmail ?? '').trim() !== ''

  useEffect(() => unmarkOnEdit(leftRef.current), [])
  useEffect(() => { if (marks.length) markPrefilled(leftRef.current, marks) }, [marks])
  const runDrop = (r: PdfRead): DropOutcome => {
    const p = prefill130(r)
    if (!p.count) return { count: 0, unmatched: p.unmatched, ambiguous: p.ambiguous }
    // Answers filled from a dropped PDF are saved under the same rules as typed answers.
    dirty.current = true
    setStatus('idle'); setV(prev => ({ ...prev, ...p.values }))
    setCounts(c => ({ owners: Math.max(c.owners, p.counts.owners), classes: Math.max(c.classes, p.counts.classes), prior: Math.max(c.prior, p.counts.prior) }))
    setMarks(Object.keys(p.values))
    return { count: p.count, unmatched: p.unmatched, ambiguous: p.ambiguous }
  }

  const set = useCallback((name: string, val: string) => {
    setStatus('idle'); dirty.current = true
    setV(prev => {
      let nv = val
      if (name === 'travelStates') {
        // 11th state: keep the first 10. Typing past a full list is refused; a paste is cut to its first 10 (the notice under the field says so).
        nv = parseStates(val).length > MAX_TRAVEL_STATES && parseStates(prev.travelStates ?? '').length >= MAX_TRAVEL_STATES ? (prev.travelStates ?? '') : clampStates(val).text
      }
      const n = { ...prev, [name]: nv }
      // "Same as site visit contact" boxes: ticking copies the site visit name and phone across and keeps them in step while ticked.
      // The copies stay editable; typing in a copy unticks its box (the typed value is kept). The tick boxes themselves are not posted.
      for (const [flag, map] of Object.entries(SAME_AS)) {
        if (name === flag) { if (val === 'yes') for (const [src, dst] of Object.entries(map)) if ((n[src] ?? '').trim()) n[dst] = n[src] }
        else if (prev[flag] === 'yes') {
          if (name in map) n[map[name]] = nv
          else if (Object.values(map).includes(name)) n[flag] = ''
        }
      }
      if (name === 'physicalState' && (!prev.workStates || prev.workStates === prev.physicalState)) n.workStates = val
      if (name === 'desiredEffectiveDate' && (!prev.desiredExpirationDate || prev.desiredExpirationDate === oneYearAfter(prev.desiredEffectiveDate ?? ''))) n.desiredExpirationDate = oneYearAfter(val)
      // B5: remember that the user emptied a carry-over key, so no reload reseeds it; re-typing clears the memory.
      if (isSeedable130(name)) {
        if ((prev[name] ?? '').trim() !== '' && (n[name] ?? '').trim() === '') clearedRef.current.add(name)
        else if ((n[name] ?? '').trim() !== '') clearedRef.current.delete(name)
      }
      return n
    })
  }, [])
  const touch = (n: string) => setTouched(t => (t[n] ? t : { ...t, [n]: true }))
  const err = (n: string) => (touched[n] ? errors[n] : undefined)

  const onFocus = (e: React.FocusEvent<HTMLDivElement>) => {
    const t = e.target as HTMLInputElement
    const name = t.name || t.id?.replace(/^f-/, ''); if (!name) return
    setFocus(name)
    const ws = widgets130(name)
    if (!ws.length) { setHint('This answer is kept with your request but has no printed box on the form pages.'); return }
    setPage(ws[0].page); setHint('')
  }

  // ---- field renderers
  const lbl = (name: string, label: string, req?: boolean) => <label className="q-label" htmlFor={`f-${name}`}>{label}{req ? <span aria-hidden className="req"> *</span> : null}</label>
  const help = (h?: string) => (h ? <p className="q-help">{h}</p> : null)
  const E = (name: string) => { const m = err(name); return m ? <p className="q-err" role="alert">{m}</p> : null }
  const txt = (name: string, label: string, o: { req?: boolean; help?: string; type?: string; fmt?: 'money' | 'fein' | 'digits'; ph?: string; max?: number } = {}) => (
    <div key={name} className="q-fld">
      {lbl(name, label, o.req)}
      <input id={`f-${name}`} name={name} type={o.type ?? 'text'} className="q-input" value={v[name] ?? ''} maxLength={o.max ?? MAXLEN[name]} placeholder={o.ph}
        inputMode={o.fmt === 'money' || o.fmt === 'digits' ? 'decimal' : undefined} autoComplete="off" aria-invalid={!!err(name)}
        onChange={e => set(name, e.target.value)}
        onBlur={e => { touch(name); const x = e.target.value; if (o.fmt === 'money' && x.trim()) set(name, money(x)); if (o.fmt === 'fein' && x.trim()) set(name, fmtFein(x)) }} />
      {help(o.help)}{E(name)}
    </div>
  )
  const sel = (name: string, label: string, opts: [string, string][], o: { req?: boolean; help?: string; blank?: string } = {}) => (
    <div key={name} className="q-fld">
      {lbl(name, label, o.req)}
      <select id={`f-${name}`} name={name} className="q-input" value={v[name] ?? ''} onChange={e => set(name, e.target.value)} onBlur={() => touch(name)} aria-invalid={!!err(name)}>
        <option value="">{o.blank ?? 'Choose...'}</option>{opts.map(([a, b]) => <option key={a} value={a}>{b}</option>)}
      </select>
      {help(o.help)}{E(name)}
    </div>
  )
  const stSel = (name: string, label: string, req = true, h?: string) => sel(name, label, STATES.map(s => [s, s]), { req, help: h })
  const chk = (name: string, label: string) => (
    <label key={name} className="q-opt"><input type="checkbox" id={`f-${name}`} name={name} checked={(v[name] ?? '') === 'yes'} onChange={e => set(name, e.target.checked ? 'yes' : '')} /> {label}</label>
  )
  const yn = (key: string, q: string, hintTxt?: string, more?: React.ReactNode) => {
    const n = `yn_${key}`, x = `ynExplain_${key}`
    return (
      <fieldset key={n} className="q-yn" onBlur={() => touch(n)}>
        <legend className="q-legend">{q}<span aria-hidden className="req"> *</span></legend>
        <div className="q-yn-row">
          {['Yes', 'No'].map(a => <label key={a} className="q-opt"><input type="radio" name={n} id={a === 'Yes' ? `f-${n}` : undefined} value={a} checked={v[n] === a} onChange={() => { set(n, a); touch(n) }} /> {a}</label>)}
        </div>
        {E(n)}
        {v[n] === 'Yes' && (
          <div className="q-detail" style={{ display: 'block' }}>
            {lbl(x, hintTxt ?? 'Tell us a little more', true)}
            <input id={`f-${x}`} name={x} className="q-input" maxLength={MAXLEN.explain} value={v[x] ?? ''} onChange={e => set(x, e.target.value)} onBlur={() => touch(x)} placeholder="One line, up to 136 characters" />
            {E(x)}
          </div>
        )}
        {v[n] === 'Yes' && more}
      </fieldset>
    )
  }

  const send130 = async (mode: SubmissionStatus) => {
    setBusy(true); setStatus('idle')
    try {
      const body = { ...buildPayload130(v, counts, SITE), ...statusFields(mode, mode === 'partial' ? missingKeys.map(labelFor130) : []) }
      const urlenc = (to: string) => fetch(to, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ 'form-name': FORM_NAME_130, ...body }).toString() })
      let captured = false
      try {
        const res = await fetch(LEADS_WEBHOOK_URL, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
        if (res.ok) { const j = await res.json().catch(() => null); if (j && j.ok === true && j.stored !== false) captured = true } // a bare 2xx is not acceptance
      } catch { /* fall through to the Netlify fallback */ }
      if (!captured) { const r = await urlenc(NETLIFY_FALLBACK); if (!r.ok) throw new Error(String(r.status)) }
      if (mode === 'partial') {
        // A partial send KEEPS the draft and the answers so the visitor can come back, finish and send again.
        setStatus('ok'); setMessage(PARTIAL_MESSAGE); setPartialOpen(false)
      } else {
        setStatus('ok'); setMessage('Thank you. We received your workers compensation quote request and will be in touch within 24 hours.')
        dirty.current = false
        const key = activeDraftCustomerKey(DRAFT_130)
        clearActiveDraft(DRAFT_130, { clearShared: true }); if (key) clearSharedForCustomer(key)
        hydrateShared(null); clearShared()
        setV({}); setCounts({ owners: 1, classes: 1, prior: 1 }); setTouched({}); setMarks([]); setPartialOpen(false)
        setSavedAt(null); setDrafts(listDraftMetas(DRAFT_130))
      }
    } catch { setStatus('bad'); setMessage('Something went wrong. Please call us or try again.') } finally { setBusy(false) }
  }

  // A refused Send brings the first refused answer into view below the sticky top bar and focuses it.
  const revealAnswer = (name: string) => {
    const el = document.getElementById(`f-${name}`)
    if (!el) return
    el.focus({ preventScroll: true })
    const bar = document.querySelector('.topbar')
    const barH = bar instanceof HTMLElement ? bar.offsetHeight : 0
    const r = el.getBoundingClientRect()
    window.scrollTo({ top: Math.max(0, window.scrollY + r.top - barH - 12), behavior: 'smooth' })
  }

  const submit = async (e: React.FormEvent) => {
    e.preventDefault()
    const all = Object.fromEntries(errKeys.map(k => [k, true]))
    if (!nameGiven) { setTouched(t => ({ ...t, ...all, businessName: true, inspectionContactName: true })); setPartialOpen(false); setStatus('bad'); setMessage('Please add a business name or a contact name, and a phone number or an email so we can reach you.'); return }
    if (!anyContactTyped) { setTouched(t => ({ ...t, ...all, phone: true, email: true, inspectionContactPhone: true, inspectionContactEmail: true })); setPartialOpen(false); setStatus('bad'); setMessage('Please add a phone number or an email so we can reach you.'); return }
    if (invalidKeys.length) {
      setTouched(t => ({ ...t, ...all })); setPartialOpen(false); setStatus('bad'); setMessage(`Please correct the ${invalidKeys.length} highlighted answer${invalidKeys.length === 1 ? '' : 's'}.`)
      const first = invalidKeys[0]; revealAnswer(first)
      return
    }
    if (!CONNECTED) { setStatus('bad'); setMessage('Not connected: your answers are complete and valid, but this build has no leads endpoint, so nothing was sent.'); return }
    if (missingKeys.length) {
      // Do not block and do not send yet: say how many answers are missing and offer the two choices.
      setTouched(t => ({ ...t, ...all })); setStatus('idle'); setMessage(''); setPartialOpen(true)
      revealAnswer(missingKeys[0])
      return
    }
    await send130('complete')
  }

  // "Clear my answers" (shared computers): clears the current saved draft, the answers on screen and its cross-app carry-over.
  const clearAll = () => {
    clearedRef.current = new Set()
    const key = activeDraftCustomerKey(DRAFT_130)
    clearActiveDraft(DRAFT_130, { clearShared: true }); if (key) clearSharedForCustomer(key)
    hydrateShared(null); clearShared()
    dirty.current = false
    restoredRef.current = null; editedSinceRestore.current = false // nothing is restored any more
    setV({}); setCounts({ owners: 1, classes: 1, prior: 1 }); setTouched({}); setStatus('idle'); setMessage(''); setMarks([]); setPartialOpen(false)
    setSavedAt(null); setDrafts(listDraftMetas(DRAFT_130))
  }
  // Staff: pick another saved draft, or start a new blank one (never overwrites an old draft, never borrows another customer's answers).
  const continueDraft = (id: string) => {
    try {
      const d = switchToDraft<{ v: Flat; counts: Counts }>(DRAFT_130, id)
      if (!d) return
      hydrateShared(d.shared)
      clearedRef.current = new Set(d.cleared ?? [])
      const base = seededFor({ ...(d.data?.v ?? {}) })
      const cnt = fixCnt(d.data?.counts)
      dirty.current = false
      restoredRef.current = { v: base, counts: cnt }; editedSinceRestore.current = false // a fresh restore: the latch resets
      setV(base); setCounts(cnt); setTouched({}); setMarks([]); setPartialOpen(false); setStatus('idle'); setMessage('')
      setSavedAt(d.updated); setDrafts(listDraftMetas(DRAFT_130))
    } catch { /* ignore */ }
  }
  const startNew = () => {
    try {
      startNewDraft(DRAFT_130)
      hydrateShared(null); clearShared()
      dirty.current = false
      clearedRef.current = new Set() // a new draft: nothing emptied in it yet
      restoredRef.current = null; editedSinceRestore.current = false // nothing is restored any more
      setV({}); setCounts({ owners: 1, classes: 1, prior: 1 }); setTouched({}); setMarks([]); setPartialOpen(false); setStatus('idle'); setMessage('')
      setSavedAt(null); setDrafts(listDraftMetas(DRAFT_130))
    } catch { /* ignore */ }
  }

  const ownerRow = (n: number) => {
    const k = ownerKeys(n), inc = v[k.inc] === 'Included', r = n === 1
    return (
      <div key={n} className="q-row">
        <h4 className="q-h4">Owner or officer {n}</h4>
        <div className="q-grid">
          {txt(k.name, 'Full name', { req: r || undefined })}
          {sel(k.title, 'Role', TITLES.map(t => [t, t]), { req: r || undefined })}
          {txt(k.pct, 'Percent of the company they own', { req: r || undefined, ph: 'e.g. 60' })}
          {txt(k.duties, 'What they do (short)', { req: r || undefined, ph: 'e.g. Field crew lead' })}
          {sel(k.inc, 'Covered by this policy?', [['Included', 'Included (covered)'], ['Excluded', 'Excluded (not covered)']], { req: r || undefined, help: 'Owners can choose to be left off the policy where the state allows it.' })}
          {txt(k.dob, 'Date of birth (optional)', { type: 'date' })}
        </div>
        {inc && <div className="q-detail">
          {txt(k.cls, 'Class code for this owner', { req: true, help: 'The 4-digit code for the work they do (for example 5645). Your current policy or audit shows it.' })}
          {txt(k.pay, 'Yearly pay counted for this owner', { req: true, fmt: 'money', ph: '$60,000' })}
        </div>}
      </div>
    )
  }
  const classRow = (n: number) => {
    const k = classKeys(n), r = n === 1
    return (
      <div key={n} className="q-row">
        <h4 className="q-h4">Type of work {n}</h4>
        <div className="q-grid">
          {txt(k.code, 'Class code', { req: r || undefined, help: 'The 4-digit workers comp code for this work (on your current policy or audit).' })}
          {txt(k.duties, 'What these employees do', { req: r || undefined })}
          {txt(k.ft, 'Full-time employees', { req: r || undefined, fmt: 'digits' })}
          {txt(k.pt, 'Part-time employees', { req: r || undefined, fmt: 'digits' })}
          {txt(k.pay, 'Total yearly payroll for this work', { req: r || undefined, fmt: 'money', ph: '$250,000' })}
        </div>
      </div>
    )
  }
  const priorRow = (n: number) => {
    const k = priorKeys(n), r = n === 1
    return (
      <div key={n} className="q-row">
        <h4 className="q-h4">{n === 1 ? 'Most recent policy year' : `Policy year ${n} back`}</h4>
        <div className="q-grid">
          {txt(k.year, 'Year the policy started', { req: r || undefined, ph: '2026' })}
          {txt(k.carrier, 'Insurance company', { req: r || undefined })}
          {txt(k.prem, 'Premium paid for the year', { req: r || undefined, fmt: 'money' })}
          {txt(k.mod, 'Experience mod used (optional)', { ph: '0.95' })}
          {txt(k.claims, 'Number of claims', { req: r || undefined, fmt: 'digits', help: 'Type 0 if there were none.' })}
          {txt(k.paid, 'Total paid on claims', { req: r || undefined, fmt: 'money', help: 'Type 0 if none.' })}
          {txt(k.res, 'Still reserved on open claims', { req: r || undefined, fmt: 'money', help: 'Type 0 if none.' })}
        </div>
        <button type="button" className="underline" onClick={() => { set(k.claims, '0'); set(k.paid, '$0'); set(k.res, '$0') }}>No claims that year: fill in zeros</button>
      </div>
    )
  }
  const rows = (n: number, count: number, key: 'owners' | 'classes' | 'prior', max: number, render: (i: number) => React.ReactNode, add: string) => (
    <>
      {Array.from({ length: count }, (_, i) => render(i + 1))}
      {count < max && <button type="button" className="q-add" onClick={() => setCounts(c => ({ ...c, [key]: c[key] + 1 }))}>{add}</button>}
      {n > 1 && null}
    </>
  )

  return (
    <div className="split">
      <header className="topbar">
        <Link href="/" className="brand"><b>Central MGA</b><span>ACORD applications, in plain language</span></Link>
        <nav aria-label="Applications">
          {(Object.keys(ROUTES) as RouteKey[]).map(k => <Link key={k} href={`/${ROUTES[k].slug}`}>{ROUTES[k].title}</Link>)}
          <Link href="/acord-130" className="on" aria-current="page">ACORD 130</Link>
          <Link href="/acord-131">ACORD 131</Link>
        </nav>
      </header>
      <div className="cols">
        <section className="left" ref={leftRef} onFocusCapture={onFocus} aria-label="Questionnaire">
          <a className="jump" href="#preview">Jump to the form preview</a>
          <div className="lead">
            <h1>ACORD 130: Workers compensation application</h1>
            <p>Answer in plain language on this side. The matching page of the real ACORD 130 fills in on the right as you type. Fields marked * are needed to complete the application.
              We never ask for signatures, Social Security numbers or policy numbers.</p>
            <PdfDrop formName="ACORD 130" recognise={isAcord130} run={runDrop} />
            <PolicyUpload route="/acord-130" />
            {!CONNECTED && <aside className="notconn" role="status" data-testid="not-connected"><b>Not connected.</b> This build has no leads endpoint configured, so pressing the button validates your answers but sends nothing.</aside>}
          </div>
          <DraftBar drafts={drafts} savedAt={savedAt} onContinue={continueDraft} onStartNew={startNew} busy={busy} />
          <form name={FORM_NAME_130} method="POST" data-netlify="true" data-netlify-honeypot="bot-field" noValidate onSubmit={submit} className="q-form">
            <input type="hidden" name="form-name" value={FORM_NAME_130} />
            <div style={{ display: 'none' }}><input name="bot-field" tabIndex={-1} autoComplete="off" /></div>

            <section className="q-sec"><h3 className="q-h">Your business</h3>
              <div className="q-grid">
                {txt('businessName', 'Customer business name as it should appear on the policy', { req: true })}
                {sel('entityType', 'What kind of business is it?', ENTITY_130, { req: true })}
                {v.entityType === '__other' && txt('entityOther', 'Describe it (21 characters max)', { req: true })}
                {!isSole(v) && v.entityType && txt('fein', 'Business FEIN (federal tax ID)', { req: true, fmt: 'fein', ph: '12-3456789', help: 'The 9-digit number the IRS gave the business. Never a Social Security number.' })}
                {txt('yearsInBusiness', 'Years in business', { req: true, fmt: 'digits', help: 'Type 0 if under a year.' })}
                {txt('phone', 'Customer business phone', { req: true, type: 'tel' })}
                {txt('secondaryPhone', 'Second phone (optional)', { type: 'tel' })}
                {txt('email', 'Customer business email', { req: true, type: 'email' })}
                {txt('websiteUrl', 'Website (optional)')}
              </div>
              <div className="q-fld">
                {lbl('operationsDescription', 'In a sentence or two, what does your company do?', true)}
                <textarea id="f-operationsDescription" name="operationsDescription" className="q-input" rows={3} maxLength={MAXLEN.operationsDescription} value={v.operationsDescription ?? ''}
                  onChange={e => set('operationsDescription', e.target.value)} onBlur={() => touch('operationsDescription')} />
                <p className="q-help">{(v.operationsDescription ?? '').length} of {MAXLEN.operationsDescription} characters (the form box fits this much).</p>{E('operationsDescription')}
              </div>
              <details className="q-more"><summary>Codes you may know (optional)</summary>
                <div className="q-grid">
                  {txt('sicCode', 'SIC code (optional, leave blank, your agent assigns it)')}{txt('naicsCode', 'NAICS code (optional, leave blank, your agent assigns it)')}{txt('ncciRiskId', 'NCCI risk ID')}{txt('ratingBureauId', 'State rating bureau ID')}
                </div>
              </details>
            </section>

            <section className="q-sec"><h3 className="q-h">Where you work and where we mail</h3>
              <div className="q-grid">
                {txt('streetAddress', 'Business street address', { req: true })}
                {txt('city', 'City', { req: true })}
                {txt('physicalCounty', 'County', { req: true })}
                {stSel('physicalState', 'State')}
                {txt('zip', 'ZIP code', { req: true })}
              </div>
              {chk('mailingSameAsPhysical', 'Our mailing address is the same as the street address')}
              {v.mailingSameAsPhysical !== 'yes' && (
                <div className="q-grid">
                  {txt('mailingAddress', 'Mailing address', { req: true })}{txt('mailingCity', 'Mailing city', { req: true })}
                  {stSel('mailingState', 'Mailing state')}{txt('mailingZip', 'Mailing ZIP code', { req: true })}
                </div>
              )}
              <h4 className="q-h4">Site visit contact</h4>
              {ownerNames.length > 0 && (
                <div className="q-fld">
                  <label className="q-label" htmlFor="f-siteVisitFromOwner">Use an owner or officer you listed (optional)</label>
                  <select id="f-siteVisitFromOwner" className="q-input" value="" onChange={e => { if (e.target.value) set('inspectionContactName', e.target.value.slice(0, MAXLEN.inspectionContactName)) }}>
                    <option value="">Choose a name to fill in the site visit contact...</option>
                    {ownerNames.map(nm => <option key={nm} value={nm}>{nm}</option>)}
                  </select>
                  <p className="q-help">Fills in the name only. You can still type over it.</p>
                </div>
              )}
              <div className="q-grid">
                {txt('inspectionContactName', 'Customer contact name: who should we call to set up a site visit?', { req: true })}
                {txt('inspectionContactPhone', 'Customer contact phone', { req: true, type: 'tel' })}
                {txt('inspectionContactEmail', 'Customer contact email (optional)', { type: 'email' })}
              </div>
              <fieldset className="q-checks"><legend className="q-legend">Is the site visit contact also the billing / audit or claims contact? (tick any)</legend>
                {chk('billingSameAsSiteVisit', 'Billing / audit contact is the same as the site visit contact (copies name and phone)')}
                {chk('claimsSameAsSiteVisit', 'Claims contact is the same as the site visit contact (copies name and phone)')}
              </fieldset>
              <h4 className="q-h4">Billing / audit contact</h4>
              <div className="q-grid">
                {txt('accountingContactName', 'Billing / audit contact (optional)')}{txt('accountingContactPhone', 'Their phone (optional)', { type: 'tel' })}
              </div>
              <h4 className="q-h4">Claims contact</h4>
              <div className="q-grid">
                {txt('claimsContactName', 'Claims contact (optional)')}{txt('claimsContactPhone', 'Their phone (optional)', { type: 'tel' })}
              </div>
            </section>

            <section className="q-sec"><h3 className="q-h">The coverage you want</h3>
              <div className="q-grid">
                {txt('desiredEffectiveDate', 'Start date', { req: true, type: 'date' })}
                {txt('desiredExpirationDate', 'End date', { req: true, type: 'date', help: 'Filled in as one year after the start date. Change it if needed.' })}
                {stSel('workStates', 'State where your employees work', true, 'One state for now. Work in several states? Mention it to your agent; each state needs its own rating page.')}
              </div>
              <p className="q-legend">Employers liability limits (what the policy pays if an employee sues you)</p>
              <div className="q-grid">
                {sel('elEachAccident', 'Each accident', EL_LIMITS.map(x => [x, x]), { req: true })}
                {sel('elDiseasePolicy', 'Disease, whole policy', EL_LIMITS.map(x => [x, x]), { req: true })}
                {sel('elDiseaseEachEmployee', 'Disease, each employee', EL_LIMITS.map(x => [x, x]), { req: true })}
              </div>
              <fieldset className="q-checks"><legend className="q-legend">Optional extras (tick any that apply)</legend>
                {COVER_130.map(c => (
                  <React.Fragment key={c.name}>
                    {chk(c.name, c.label)}
                    {OTHER_DESC_130[c.name] && v[c.name] === 'yes' && <div className="q-detail" style={{ display: 'block' }}>{txt(OTHER_DESC_130[c.name], `What is it? (${MAXLEN[OTHER_DESC_130[c.name]]} characters max)`, { req: true })}</div>}
                  </React.Fragment>
                ))}
              </fieldset>
              <div className="q-grid">
                {txt('experienceMod', 'Experience modification factor ("mod")', { req: true, help: 'Your current mod from the rating bureau, like 0.95. Not experience rated? Enter 1.00.' })}
              </div>
            </section>

            <section className="q-sec"><h3 className="q-h">Owners and officers</h3>
              {rows(0, counts.owners, 'owners', MAX_OWNERS, ownerRow, 'Add another owner or officer')}
            </section>

            <section className="q-sec"><h3 className="q-h">Employees and payroll, by type of work</h3>
              {rows(0, counts.classes, 'classes', MAX_CLASSES, classRow, 'Add another type of work')}
            </section>

            <section className="q-sec"><h3 className="q-h">Past coverage and claims</h3>
              <p className="q-help">Workers comp policies you have had, newest first. Claim-free years need zeros typed in; blank is read as unanswered.</p>
              {rows(0, counts.prior, 'prior', MAX_PRIOR, priorRow, 'Add an earlier policy year')}
              <fieldset className="q-yn" onBlur={() => touch('lossRunsAttached')}>
                <legend className="q-legend">Will you attach loss runs (your insurance company's claim history reports) with this application?</legend>
                <div className="q-yn-row">
                  {['Yes', 'No'].map(a => <label key={a} className="q-opt"><input type="radio" name="lossRunsAttached" id={a === 'Yes' ? 'f-lossRunsAttached' : undefined} value={a} checked={v.lossRunsAttached === a} onChange={() => set('lossRunsAttached', a)} /> {a}</label>)}
                </div>
                <p className="q-help">Optional. Leave blank if you are not sure; blank is not read as No.</p>
              </fieldset>
            </section>

            <section className="q-sec"><h3 className="q-h">A few yes-or-no questions</h3>
              <p className="q-help">Every question needs an answer. If you pick Yes, add one line of detail.</p>
              {YN_130.map(q => yn(q.key, q.q, q.hint,
                q.key === 'travelOutOfState' ? <div className="q-detail" style={{ display: 'block' }}>{txt('travelStates', `Which states? (up to ${MAX_TRAVEL_STATES}, separated by commas)`, { req: true, ph: 'NV, UT', help: 'Two-letter codes or full names.' })}
                  {parseStates(v.travelStates ?? '').length >= MAX_TRAVEL_STATES && <p className="q-help" role="status" data-testid="travel-states-full">The form has room for {MAX_TRAVEL_STATES} states. List any others in the explanation box above.</p>}</div>
                : q.key === 'workFromHome' ? <div className="q-detail" style={{ display: 'block' }}>{txt('workFromHomeCount', 'How many employees work from home?', { req: true, fmt: 'digits', ph: '2' })}</div>
                : undefined))}
            </section>

            <AgencyFields get={k => v[k] ?? ''} set={set} err={err} touch={touch} />

            <section className="q-sec"><h3 className="q-h">Privacy notice</h3>
              <div className="q-notice" tabIndex={0} role="region" aria-label="Notice of Information Practices (Privacy), printed on page 4 of the form">{INFO_NOTICE_130}</div>
              <label className="q-opt q-notice-tick"><input type="checkbox" id="f-informationPracticesNotice" name="informationPracticesNotice" checked={v.informationPracticesNotice === 'yes'} onChange={e => set('informationPracticesNotice', e.target.checked ? 'yes' : '')} /> {INFO_NOTICE_TICK_130}</label>
              <p className="q-help">Optional. Tick it only if you have read the notice above. It is never ticked for you.</p>
            </section>

            {partialOpen && missingKeys.length > 0 && (
              <div className="q-partial" role="status" data-testid="partial-prompt">
                <p><b>{missingKeys.length} answer{missingKeys.length === 1 ? '' : 's'} still missing.</b> Keep filling in, or send what you have now.</p>
                <button type="button" className="q-btn" data-testid="send-partial" disabled={busy} onClick={() => void send130('partial')}>Send what I have</button>{' '}
                <button type="button" className="q-linkbtn" data-testid="keep-filling" disabled={busy} onClick={() => setPartialOpen(false)}>Keep filling in</button>
              </div>
            )}
            {status !== 'idle' && <p className={status === 'ok' ? 'q-ok' : 'q-bad'} role="status" data-testid="submit-status">{message}</p>}
            <button type="submit" className="q-btn" disabled={busy}>{busy ? 'Sending...' : 'Request my workers comp quote'}</button>
            <ClearAnswers onClear={clearAll} />
          </form>
        </section>
        <section className="right" id="preview" aria-label="ACORD 130 form pages">
          <AcordPane pages={[1, 4]} page={page} onPage={setPage} items={items} focusField={focus} title="ACORD 130" png={png} widgetsOf={widgets130} totalPages={4} extra={n => n === 3 ? <Page3YesNo v={v} set={set} touch={touch} /> : null} />
          {hint && <p className="hint" role="status">{hint}</p>}
          <p className="fine">Your typed answers are drawn over the blank form for preview. Signature, signed date, initials and policy numbers are never filled in here, and the agency, carrier and rating blocks stay blank.</p>
          {!hasAnyAnswer(payload) && null}
        </section>
      </div>
    </div>
  )
}
