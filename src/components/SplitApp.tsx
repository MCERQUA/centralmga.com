"use client"
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import Link from 'next/link'
import { PolicyUpload } from '@/components/PolicyUpload'
import { QuoteForm } from '@/components/quote/QuoteForm'
import { AcordPane } from '@/components/AcordPane'
import { computeItems, widgetsFor } from '@/lib/overlay'
import { FORM_NAME, LEADS_WEBHOOK_URL, NETLIFY_FALLBACK, ROUTES, SITE, type RouteKey } from '@/lib/config'
import { TODO_140 } from '@/lib/todo140'
import { PropertySection, propertyFilter } from '@/components/PropertySection'
import { PdfDrop, type DropOutcome } from '@/components/PdfDrop'
import { prefill125, isAcord125Family } from '@/lib/prefill125'
import { markPrefilled, unmarkOnEdit } from '@/lib/prefillMarks'
import type { PdfRead } from '@/lib/pdfRead'
import { AgencyFields } from '@/components/AgencyFields'
import { ClearAnswers } from '@/components/ClearAnswers'
import { DraftBar } from '@/components/DraftBar'
import { AGENCY_KEYS, clearShared, firstPerson, hydrateShared, loadShared, saveShared, splitName, type Shared } from '@/lib/shared'
import {
  DRAFT_NAMES, activeDraftCustomerKey, activeDraftId, clearActiveDraft, clearSharedForCustomer, draftCustomerKey, listDraftMetas, loadActiveDraft,
  resolveTabIdentity, saveActiveDraft, startNewDraft, switchToDraft, type DraftMeta, type SharedSnapshot,
} from '@/lib/draftStore'

type Flat = Record<string, string>
const CONNECTED = LEADS_WEBHOOK_URL !== ''
const TRADES = ['General Contractor', 'Remodeling / Handyman', 'Roofing', 'Spray Foam / Insulation', 'Concrete / Masonry', 'Carpentry / Framing', 'Drywall / Painting', 'Electrical', 'Plumbing', 'HVAC', 'Flooring / Tile', 'Excavation / Grading', 'Landscaping', 'Specialty Trade', 'Other']

// Agency information posts as _info_agency* (the mapper skips _info_); the property filter must not drop it.
const AGENCY_INFO = (info: Record<string, string>) => Object.fromEntries(AGENCY_KEYS.filter(k => (info[k] ?? '').trim() !== '').map(k => [k, info[k]]))
const infoFilter = (info: Record<string, string>) => ({ ...propertyFilter(info), ...AGENCY_INFO(info) })

const FORM_CLASSES = {
  form: 'q-form', section: 'q-sec', heading: 'q-h', grid: 'q-grid', label: 'q-label', input: 'q-input', error: 'q-err',
  legend: 'q-legend', option: 'q-opt', button: 'q-btn', ok: 'q-ok', bad: 'q-bad', detail: 'q-detail',
}

export function SplitApp({ route }: { route: RouteKey }) {
  const R = ROUTES[route]
  const [vals, setVals] = useState<Flat>({})
  const [restore, setRestore] = useState<{ key: number; defaults: Flat }>({ key: 0, defaults: {} })
  const [page, setPage] = useState<number>(R.pages[0])
  const [focus, setFocus] = useState('')
  const [hint, setHint] = useState('')
  const [drafts, setDrafts] = useState<DraftMeta[]>([])
  const [savedAt, setSavedAt] = useState<number | null>(null)
  const loaded = useRef(false)
  const lastName = useRef('')   // last business name seen in this page's form
  const extName = useRef('')    // last name that arrived from another page (not typed here)
  const nameEdited = useRef(false) // 126/140 only: the user typed their own name here, so never overwrite it
  const chan = useRef<BroadcastChannel | null>(null)
  const latest = useRef<Flat>({})
  const clearedRef = useRef<Set<string>>(new Set()) // keys THIS draft's user emptied (host 021 B5): the shared store never refills them on this form
  const SEEDABLE_125 = ['firstName', 'lastName', ...AGENCY_KEYS.map(k => `_info_${k}`)]
  const leftRef = useRef<HTMLElement>(null)
  const marks = useRef<string[]>([])

  // Restore the active draft across refresh, tab close and browser restart (localStorage, 30-day expiry, several drafts per form; old sessionStorage draft moved over once).
  // Carry-over from the other apps (never overwrites an answer already here): agency information and the contact, only for the SAME customer name.
  // A key the user emptied on THIS draft is never seeded again (B5), even if another draft re-shares the value.
  const mergedForDraft = (d: Flat, sharedSnap: SharedSnapshot | null): Flat => {
    hydrateShared(sharedSnap)
    const sh = loadShared(), seed: Flat = {}
    for (const k of AGENCY_KEYS) if (!clearedRef.current.has(`_info_${k}`) && !(d[`_info_${k}`] ?? '').trim() && (sh.agency[k] ?? '').trim()) seed[`_info_${k}`] = sh.agency[k]
    const p = firstPerson(sh)
    if (p && !clearedRef.current.has('firstName') && !clearedRef.current.has('lastName') && !(d.firstName ?? '').trim() && !(d.lastName ?? '').trim()) {
      const nm = splitName(p.name); seed.firstName = nm.first; seed.lastName = nm.last
    }
    return { ...d, ...seed }
  }
  useEffect(() => {
    let alive = true
    void (async () => {
      // Decide this tab's identity FIRST (a duplicated tab must fork before anything loads; never blocks the form).
      try { await resolveTabIdentity(DRAFT_NAMES.acord125) } catch { /* never break a form */ }
      if (!alive) return
      try {
        const active = loadActiveDraft<Flat>(DRAFT_NAMES.acord125)
        setDrafts(listDraftMetas(DRAFT_NAMES.acord125))
        clearedRef.current = new Set(active?.cleared ?? [])
        if (active && active.data && typeof active.data === 'object') {
          const dd = mergedForDraft({ ...active.data }, active.shared)
          // Restoring must never overwrite something the visitor has already typed.
          for (const [k, x] of Object.entries(latest.current)) if ((x ?? '').trim() !== '') dd[k] = x
          extName.current = lastName.current = dd.businessName ?? ''
          latest.current = dd // B5: the child emits its restored values before this component's latest-effect runs; keep the comparison state current so the restore is never read as the user emptying fields
          setRestore(r => ({ key: r.key + 1, defaults: dd })); setVals(dd); setSavedAt(active.updated)
        } else { hydrateShared(null); setSavedAt(null) }
      } catch { /* storage unavailable: still works, answers just do not carry */ }
      loaded.current = true
    })()
    return () => { alive = false }
  }, [])
  const onValues = useCallback((v: Flat) => {
    setVals(v)
    // live applicant name: the 125 announces its business name; the 126 and 140 (below) adopt it unless the user typed their own here
    if (loaded.current) {
      const nm = v.businessName ?? ''
      if (nm !== lastName.current) {
        if (nm !== extName.current) { if (route !== '125') nameEdited.current = true; try { chan.current?.postMessage({ businessName: nm, draftId: activeDraftId(DRAFT_NAMES.acord125) }) } catch { /* ignore */ } }
        lastName.current = nm
      }
    }
    if (!loaded.current) return
    // B5: remember that the user emptied a carry-over key (latest.current still holds the previous values here),
    // so no reload reseeds it; re-typing clears the memory.
    for (const k of SEEDABLE_125) {
      const was = (latest.current[k] ?? '').trim(), now = (v[k] ?? '').trim()
      if (was !== '' && now === '') clearedRef.current.add(k)
      else if (now !== '') clearedRef.current.delete(k)
    }
    try {
      const ag = Object.fromEntries(AGENCY_KEYS.map(k => [k, v[`_info_${k}`] ?? ''])), nm = `${v.firstName ?? ''} ${v.lastName ?? ''}`.trim()
      saveShared({ agency: ag, ...(nm ? { contact: { name: nm, title: '' } } : {}) })
    } catch { /* ignore */ }
    try {
      const keep = Object.fromEntries(Object.entries(v).filter(([, x]) => x !== '' && x !== undefined))
      // coverageTypes is preset ('General Liability') on every render, so it is not a user answer: it stays out of the count.
      const answered = Object.keys(keep).filter(k => k !== 'coverageTypes').length
      if (answered > 0) {
        const nm = `${v.firstName ?? ''} ${v.lastName ?? ''}`.trim()
        const patch: Partial<SharedSnapshot> = { agency: Object.fromEntries(AGENCY_KEYS.map(k => [k, v[`_info_${k}`] ?? ''])), ...(nm ? { contact: { name: nm, title: '' } } : {}) }
        const res = saveActiveDraft(DRAFT_NAMES.acord125, keep, { sharedPatch: patch, cleared: Array.from(clearedRef.current) })
        if (res) { setSavedAt(res.ts) } else { setSavedAt(null) }
        setDrafts(listDraftMetas(DRAFT_NAMES.acord125))
      } else {
        clearActiveDraft(DRAFT_NAMES.acord125, { clearShared: true }); hydrateShared(null); setSavedAt(null); setDrafts(listDraftMetas(DRAFT_NAMES.acord125))
      }
    } catch { /* ignore */ }
  }, [route])
  useEffect(() => { latest.current = vals }, [vals])
  useEffect(() => {
    if (typeof BroadcastChannel === 'undefined') return
    const ch = new BroadcastChannel('cmga-acord-name'); chan.current = ch
    let pending: { name: string; draftId: string } | null = null
    const apply = () => {
      if (pending === null || route === '125' || nameEdited.current) { pending = null; return }
      // Take the broadcast only when it is about THIS tab's draft: a rename in one tab must not rename another tab's customer.
      const myId = activeDraftId(DRAFT_NAMES.acord125)
      if (pending.draftId && myId && pending.draftId !== myId) { pending = null; return }
      const a = document.activeElement as HTMLElement | null
      if (a && a.closest('.left') && /^(INPUT|TEXTAREA|SELECT)$/.test(a.tagName)) return // never remount under the user's cursor; retried on blur/focus
      const nm = pending.name; pending = null
      if (nm === (latest.current.businessName ?? '')) return
      extName.current = nm; lastName.current = nm
      const d = { ...latest.current, businessName: nm }
      setRestore(r => ({ key: r.key + 1, defaults: d })); setVals(d)
    }
    ch.onmessage = e => { if (typeof e.data?.businessName === 'string') { pending = { name: e.data.businessName, draftId: typeof e.data.draftId === 'string' ? e.data.draftId : '' }; apply() } }
    const again = () => apply()
    const later = () => { setTimeout(apply, 60) }
    window.addEventListener('focus', again); document.addEventListener('visibilitychange', again); window.addEventListener('pageshow', again); document.addEventListener('focusout', later)
    return () => { ch.close(); chan.current = null; window.removeEventListener('focus', again); document.removeEventListener('visibilitychange', again); window.removeEventListener('pageshow', again); document.removeEventListener('focusout', later) }
  }, [route])
  useEffect(() => unmarkOnEdit(leftRef.current), [])
  useEffect(() => { if (marks.current.length) markPrefilled(leftRef.current, marks.current) }, [restore.key])
  useEffect(() => { setPage(R.pages[0]) }, [route]) // eslint-disable-line react-hooks/exhaustive-deps

  const items = useMemo(() => computeItems(vals), [vals])

  const runDrop = (r: PdfRead): DropOutcome => {
    const p = prefill125(r)
    if (!p.count) return { count: 0, unmatched: p.unmatched, ambiguous: p.ambiguous }
    // Answers filled from a dropped PDF are saved under the same rules as typed answers (draft + cross-app store).
    const d = { ...latest.current, ...p.values }
    extName.current = lastName.current = d.businessName ?? ''
    marks.current = Object.keys(p.values)
    latest.current = d // same as the restore path: the child emits these values before the latest-effect runs
    setRestore(x => ({ key: x.key + 1, defaults: d })); setVals(d)
    return { count: p.count, unmatched: p.unmatched, ambiguous: p.ambiguous }
  }

  // "Clear my answers" (shared computers): clears this form's saved draft, the answers on screen and the cross-app carry-over.
  const clearAll = () => {
    clearedRef.current = new Set()
    const key = activeDraftCustomerKey(DRAFT_NAMES.acord125)
    clearActiveDraft(DRAFT_NAMES.acord125, { clearShared: true }); if (key) clearSharedForCustomer(key)
    hydrateShared(null); clearShared()
    marks.current = []; extName.current = ''; lastName.current = ''; nameEdited.current = false
    latest.current = {}
    setVals({}); setRestore(r => ({ key: r.key + 1, defaults: {} }))
    setSavedAt(null); setDrafts(listDraftMetas(DRAFT_NAMES.acord125))
  }
  // After a CONFIRMED complete send: clear the draft and the cross-app shared store; a partial send keeps the draft.
  // No remount here: QuoteForm has already cleared its own answers and is showing the thank-you message.
  const onSent = (mode?: 'complete' | 'partial') => {
    if (mode !== 'complete') return
    clearedRef.current = new Set()
    const key = activeDraftCustomerKey(DRAFT_NAMES.acord125)
    clearActiveDraft(DRAFT_NAMES.acord125, { clearShared: true }); if (key) clearSharedForCustomer(key)
    hydrateShared(null); clearShared()
    marks.current = []; extName.current = ''; lastName.current = ''
    latest.current = {}
    setVals({}); setRestore(r => ({ ...r, defaults: {} }))
    setSavedAt(null); setDrafts(listDraftMetas(DRAFT_NAMES.acord125))
  }
  // Staff: pick another saved draft, or start a new blank one (never overwrites an old draft, never borrows another customer's answers).
  const continueDraft = (id: string) => {
    try {
      const d = switchToDraft<Flat>(DRAFT_NAMES.acord125, id)
      if (!d) return
      clearedRef.current = new Set(d.cleared ?? [])
      const dd = mergedForDraft({ ...(d.data && typeof d.data === 'object' ? d.data : {}) }, d.shared)
      marks.current = []; nameEdited.current = false
      extName.current = lastName.current = dd.businessName ?? ''
      latest.current = dd // the child emits these before the latest-effect runs; keep the comparison state current
      setVals(dd); setRestore(r => ({ key: r.key + 1, defaults: dd }))
      setSavedAt(d.updated); setDrafts(listDraftMetas(DRAFT_NAMES.acord125))
    } catch { /* ignore */ }
  }
  const startNew = () => {
    try {
      startNewDraft(DRAFT_NAMES.acord125)
      hydrateShared(null); clearShared()
      clearedRef.current = new Set() // a new draft: nothing emptied in it yet
      marks.current = []; extName.current = ''; lastName.current = ''; nameEdited.current = false
      latest.current = {}
      setVals({}); setRestore(r => ({ key: r.key + 1, defaults: {} }))
      setSavedAt(null); setDrafts(listDraftMetas(DRAFT_NAMES.acord125))
    } catch { /* ignore */ }
  }

  // focusing a left field jumps the right pane to the page that field prints on (when that page belongs to this route)
  const onFocus = (e: React.FocusEvent<HTMLDivElement>) => {
    const t = e.target as HTMLInputElement
    const name = t.name || t.id?.replace(/^f-/, '')
    if (!name) return
    setFocus(name)
    const ws = widgetsFor(name)
    if (!ws.length) { setHint('This answer is kept with your request but has no printed box on the form pages.'); return }
    const inRoute = ws.find(w => w.page >= R.pages[0] && w.page <= R.pages[1])
    if (inRoute) { setPage(inRoute.page); setHint('') }
    else {
      const p = ws[0].page; const where = (Object.entries(ROUTES) as [RouteKey, typeof ROUTES[RouteKey]][]).find(([, r]) => p >= r.pages[0] && p <= r.pages[1])
      setHint(`This answer prints on ${where ? where[1].title : 'another form'}, page ${p}.`)
    }
  }

  return (
    <div className="split">
      <header className="topbar">
        <Link href="/" className="brand"><b>Central MGA</b><span>ACORD applications, in plain language</span></Link>
        <nav aria-label="Applications">
          {(Object.keys(ROUTES) as RouteKey[]).map(k => (
            <Link key={k} href={`/${ROUTES[k].slug}`} className={k === route ? 'on' : ''} aria-current={k === route ? 'page' : undefined}>{ROUTES[k].title}</Link>
          ))}
          <Link href="/acord-130">ACORD 130</Link>
          <Link href="/acord-131">ACORD 131</Link>
        </nav>
      </header>
      <div className="cols">
        <section className="left" ref={leftRef} onFocusCapture={onFocus} aria-label="Questionnaire">
          <a className="jump" href="#preview">Jump to the form preview</a>
          <div className="lead">
            <h1>{R.title}: {R.sub}</h1>
            <p>Answer in your own words on this side. The matching page of the real ACORD form fills in on the right as you type.
              One set of answers feeds ACORD 125, 126 and 140, so you only answer once.</p>
            {route === '140' && (
              <aside className="todo" role="note">
                <b>ACORD 140 is not built out yet.</b> The pages on the right are the real blank form. The core premises block (building, construction, protection, values) is marked TODO:
                <ul>{TODO_140.map(t => <li key={t}>{t}</li>)}</ul>
              </aside>
            )}
            <PdfDrop formName="ACORD 125/126/140" recognise={isAcord125Family} run={runDrop} />
            <PolicyUpload route={`/acord-${route}`} />
            {!CONNECTED && (
              <aside className="notconn" role="status" data-testid="not-connected">
                <b>Not connected.</b> This build has no leads endpoint configured, so pressing the button validates your answers but sends nothing.
              </aside>
            )}
          </div>
          <DraftBar drafts={drafts} savedAt={savedAt} onContinue={continueDraft} onStartNew={startNew} />
          <QuoteForm
            key={restore.key}
            formName={FORM_NAME}
            tradeName="Commercial"
            endpoint={LEADS_WEBHOOK_URL}
            format="json"
            netlifyFallback={NETLIFY_FALLBACK}
            extraFields={{ form_name: FORM_NAME, source: SITE }}
            options={{ yn: true, ynRequired: true }}
            tradeTypeOptions={TRADES}
            defaults={restore.defaults}
            onValues={onValues}
            extra={api => <><AgencyFields get={k => api.info[k] ?? ''} set={api.setInfo} nameOf={k => `_info_${k}`} idOf={k => `f-_info_${k}`} /><PropertySection {...api} /></>}
            infoFilter={infoFilter}
            disabled={!CONNECTED}
            disabledMessage="Not connected: your answers are complete and valid, but this build has no leads endpoint, so nothing was sent."
            classes={FORM_CLASSES}
            onSuccess={onSent}
          />
          <ClearAnswers onClear={clearAll} />
        </section>
        <section className="right" id="preview" aria-label="ACORD form pages">
          <AcordPane pages={R.pages} page={page} onPage={setPage} items={items} focusField={focus} title={R.title} />
          {hint && <p className="hint" role="status">{hint}</p>}
          <p className="fine">Your typed answers are drawn over the blank form for preview. Signature, signed date and policy number are never filled in here.</p>
        </section>
      </div>
    </div>
  )
}
