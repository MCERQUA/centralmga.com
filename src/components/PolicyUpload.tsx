"use client"
// Policy upload box, shared by /acord-apps, /acord-125, /acord-126, /acord-130, /acord-131, /acord-140.
// A SEPARATE small form (name="policy-upload"): never nested in an ACORD form, never part of the lead payload.
// Native multipart POST to the Netlify form, then /policy-upload/thanks. The file is not read or parsed here.
// public/__forms.html must carry the same field names (Netlify form registration).
// Drafts (host 131 + 133): the text fields are kept on this device (localStorage, 30-day expiry, several drafts); the chosen file is never kept,
// so after a restore the box plainly asks for the file again. policy-upload keeps its required file (no partial send).
import React, { useEffect, useRef, useState } from 'react'
import { ClearAnswers } from '@/components/ClearAnswers'
import { DraftBar } from '@/components/DraftBar'
import {
  DRAFT_NAMES, activeDraftCustomerKey, clearActiveDraft, clearSharedForCustomer, listDraftMetas, loadActiveDraft,
  resolveTabIdentity, saveActiveDraft, startNewDraft, switchToDraft, type DraftMeta,
} from '@/lib/draftStore'

export const POLICY_FORM_NAME = 'policy-upload'
type PV = { name: string; email: string; business_name: string }
const EMPTY: PV = { name: '', email: '', business_name: '' }
const anyFilled = (v: PV) => v.name.trim() !== '' || v.email.trim() !== '' || v.business_name.trim() !== ''
// FIX B helper: exact comparison against the state a restore put in the form (nothing user-typed yet).
const samePV = (a: PV, b: PV): boolean => a.name === b.name && a.email === b.email && a.business_name === b.business_name

export function PolicyUpload({ route }: { route: string }) {
  const id = (k: string) => `pu-${route.replace(/\W/g, '')}-${k}`
  const [vals, setVals] = useState<PV>(EMPTY)
  const [restored, setRestored] = useState(false)
  const [hasFile, setHasFile] = useState(false)
  const [drafts, setDrafts] = useState<DraftMeta[]>([])
  const [savedAt, setSavedAt] = useState<number | null>(null)
  const loaded = useRef(false)
  const restoredPending = useRef(false) // a saved draft was restored at load but its answers are not in the form state yet
  const restoredRef = useRef<PV | null>(null) // exactly what the restore put in the form
  const editedSinceRestore = useRef(false) // one-way latch: once the box has EVER differed from the restored snapshot, every later change saves (including a change back to the restored value); a fresh restore resets it
  const fileRef = useRef<HTMLInputElement>(null)
  const set = (k: keyof PV, x: string) => setVals(p => ({ ...p, [k]: x }))

  // Restore the active draft: fill only fields that are empty (never overwrite something already typed).
  useEffect(() => {
    let alive = true
    void (async () => {
      // Decide this tab's identity FIRST (a duplicated tab must fork before anything loads; never blocks the box).
      try { await resolveTabIdentity(DRAFT_NAMES.policyUpload) } catch { /* never break a form */ }
      if (!alive) return
      try {
        const active = loadActiveDraft<Partial<PV>>(DRAFT_NAMES.policyUpload)
        setDrafts(listDraftMetas(DRAFT_NAMES.policyUpload))
        if (active && active.data && typeof active.data === 'object') {
          const dd = active.data
          const nextVals: PV = { ...EMPTY }
          for (const k of ['name', 'email', 'business_name'] as const) if (nextVals[k].trim() === '' && typeof dd[k] === 'string') nextVals[k] = dd[k] as string
          setVals(prev => {
            const next = { ...prev }
            for (const k of ['name', 'email', 'business_name'] as const) if (next[k].trim() === '' && typeof dd[k] === 'string') next[k] = dd[k] as string
            return next
          })
          if ((['name', 'email', 'business_name'] as const).some(k => ((dd[k] as string | undefined) ?? '').trim() !== '')) setRestored(true)
          restoredRef.current = nextVals
          restoredPending.current = true
          editedSinceRestore.current = false // a fresh restore resets the latch
          setSavedAt(active.updated)
        } else setSavedAt(null)
      } catch { /* storage unavailable: still works */ }
      loaded.current = true
    })()
    return () => { alive = false }
  }, [])
  useEffect(() => {
    if (!loaded.current) return
    // FIX B: no save and no clear until the restored answers are in the form (the mount pass with an empty form
    // deleted the saved policy draft on every load and re-created it under a new id, killing the other tab's pin).
    if (restoredPending.current) { restoredPending.current = false; return }
    // Still exactly the restored draft and nothing on this box has EVER differed from it: save nothing and clear
    // nothing. Once the box has differed, the latch is set: every later change saves, including a change BACK to
    // the restored value (round-2 FAIL 2).
    const r = restoredRef.current
    if (r && !editedSinceRestore.current) {
      if (samePV(vals, r)) return
      editedSinceRestore.current = true
    }
    try {
      if (anyFilled(vals)) {
        const res = saveActiveDraft(DRAFT_NAMES.policyUpload, { name: vals.name, email: vals.email, business_name: vals.business_name })
        setSavedAt(res ? res.ts : null); setDrafts(listDraftMetas(DRAFT_NAMES.policyUpload))
      } else {
        clearActiveDraft(DRAFT_NAMES.policyUpload); setSavedAt(null); setDrafts(listDraftMetas(DRAFT_NAMES.policyUpload))
      }
    } catch { /* ignore */ }
  }, [vals])

  const clearFileBox = () => { setHasFile(false); if (fileRef.current) fileRef.current.value = '' }
  const continueDraft = (draftId: string) => {
    try {
      const d = switchToDraft<Partial<PV>>(DRAFT_NAMES.policyUpload, draftId)
      if (!d) return
      const dd = d.data && typeof d.data === 'object' ? d.data : {}
      const next: PV = { name: typeof dd.name === 'string' ? dd.name : '', email: typeof dd.email === 'string' ? dd.email : '', business_name: typeof dd.business_name === 'string' ? dd.business_name : '' }
      // A browser cannot keep a chosen file: ask for it again whenever restored answers are loaded.
      clearFileBox()
      restoredRef.current = next; editedSinceRestore.current = false // a fresh restore: the latch resets
      setVals(next)
      setRestored(anyFilled(next))
      setSavedAt(d.updated); setDrafts(listDraftMetas(DRAFT_NAMES.policyUpload))
    } catch { /* ignore */ }
  }
  const startNew = () => {
    try {
      startNewDraft(DRAFT_NAMES.policyUpload)
      clearFileBox(); restoredRef.current = null; editedSinceRestore.current = false; setVals(EMPTY); setRestored(false); setSavedAt(null); setDrafts(listDraftMetas(DRAFT_NAMES.policyUpload))
    } catch { /* ignore */ }
  }
  const clearAll = () => {
    try {
      const key = activeDraftCustomerKey(DRAFT_NAMES.policyUpload)
      clearActiveDraft(DRAFT_NAMES.policyUpload, { clearShared: true }); if (key) clearSharedForCustomer(key)
      clearFileBox(); restoredRef.current = null; editedSinceRestore.current = false; setVals(EMPTY); setRestored(false); setSavedAt(null); setDrafts(listDraftMetas(DRAFT_NAMES.policyUpload))
    } catch { /* ignore */ }
  }

  return (
    <aside className="pu" aria-label="Policy upload" data-testid="policy-upload">
      <p className="pu-t">Have a current policy? Upload it and we will pull the details for you.</p>
      <DraftBar drafts={drafts} savedAt={savedAt} onContinue={continueDraft} onStartNew={startNew} />
      {restored && !hasFile && (
        <p className="pu-restore" role="status" data-testid="policy-restore">
          <b>Please choose your policy file again.</b> Your saved answers were restored; a browser cannot keep a chosen file, so the file box below is empty again.
        </p>
      )}
      <form name={POLICY_FORM_NAME} method="POST" action="/policy-upload/thanks" encType="multipart/form-data" data-netlify="true" data-netlify-honeypot="bot-field" className="q-form pu-form">
        <input type="hidden" name="form-name" value={POLICY_FORM_NAME} />
        <input type="hidden" name="source_page" value={route} />
        <p style={{ display: 'none' }}><label>Do not fill this out: <input name="bot-field" tabIndex={-1} autoComplete="off" /></label></p>
        <div className="q-grid">
          <div><label className="q-label" htmlFor={id('name')}>Customer name *</label><input id={id('name')} name="name" type="text" className="q-input" required autoComplete="name" value={vals.name} onChange={e => set('name', e.target.value)} /></div>
          <div><label className="q-label" htmlFor={id('email')}>Customer email *</label><input id={id('email')} name="email" type="email" className="q-input" required autoComplete="email" value={vals.email} onChange={e => set('email', e.target.value)} /></div>
          <div><label className="q-label" htmlFor={id('biz')}>Business name</label><input id={id('biz')} name="business_name" type="text" className="q-input" autoComplete="organization" value={vals.business_name} onChange={e => set('business_name', e.target.value)} /></div>
        </div>
        <div>
          <label className="q-label" htmlFor={id('file')}>Policy file *</label>
          <input ref={fileRef} id={id('file')} name="policy_file" type="file" className="q-input" required accept=".pdf,.jpg,.jpeg,.png,application/pdf,image/jpeg,image/png"
            onChange={e => setHasFile(!!(e.target.files && e.target.files.length))} />
          <p className="fine">PDF, JPG or PNG, up to 8 MB.</p>
        </div>
        <button type="submit" className="q-btn">Upload policy</button>
      </form>
      <ClearAnswers onClear={clearAll} />
    </aside>
  )
}
