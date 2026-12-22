"use client"
// "Sign up to sell with Central" (retail agents). Same submit convention as the quote forms:
//   JSON post to LEADS_WEBHOOK_URL (counted as taken only when the answer is {ok:true} and stored !== false),
//   else urlencoded post to the Netlify Forms stub (/__forms.html) with form-name=agent-signup.
// Canonical keys: name, businessName (agency), email, phone. Everything else posts as `_info_<name>`.
// Empty webhook = form disabled, posts nowhere, answers are kept. No sensitive data is asked for.
// Drafts (host 131 + 132 + 133): saved on this device (localStorage, 30-day expiry, several drafts), partial sends allowed with a name plus phone or email.
import React, { useEffect, useRef, useState } from 'react'
import { LEADS_WEBHOOK_URL, NETLIFY_FALLBACK, SITE } from '@/lib/config'
import { ClearAnswers } from '@/components/ClearAnswers'
import { DraftBar } from '@/components/DraftBar'
import { PARTIAL_MESSAGE, statusFields, type SubmissionStatus } from '@/lib/partial'
import {
  DRAFT_NAMES, activeDraftCustomerKey, clearActiveDraft, clearSharedForCustomer, listDraftMetas, loadActiveDraft,
  resolveTabIdentity, saveActiveDraft, startNewDraft, switchToDraft, type DraftMeta,
} from '@/lib/draftStore'

export const AGENT_FORM_NAME = 'agent-signup'
const CONNECTED = LEADS_WEBHOOK_URL !== ''
// FIX B helper: exact comparison against the state a restore put in the form (nothing user-typed yet).
const sameFlat = (a: Record<string, string>, b: Record<string, string>): boolean => {
  const ka = Object.keys(a), kb = Object.keys(b)
  if (ka.length !== kb.length) return false
  for (const k of ka) if ((a[k] ?? '') !== (b[k] ?? '')) return false
  return true
}
const sameArr = (a: string[], b: string[]): boolean => a.length === b.length && a.every((x, i) => x === b[i])
const STATES = ['AL','AK','AZ','AR','CA','CO','CT','DE','DC','FL','GA','HI','ID','IL','IN','IA','KS','KY','LA','ME','MD','MA','MI','MN','MS','MO','MT','NE','NV','NH','NJ','NM','NY','NC','ND','OH','OK','OR','PA','RI','SC','SD','TN','TX','UT','VT','VA','WA','WV','WI','WY']
const LINES = ['Commercial general liability', 'Workers compensation', 'Commercial property', 'Commercial auto', 'Umbrella / excess liability', 'Professional liability', 'Excess and surplus lines', 'Surety bonds', 'Other']

type V = { name: string; agency: string; license: string; phone: string; email: string; heard: string; existingMga: string }
const EMPTY: V = { name: '', agency: '', license: '', phone: '', email: '', heard: '', existingMga: '' }
type DraftData = { v?: Partial<V>; states?: string[]; lines?: string[] }
const AGENT_LABELS: Record<keyof V, string> = {
  name: 'Your name', agency: 'Agency name', license: 'Agency NPN or license number', phone: 'Phone', email: 'Email',
  heard: 'How did you hear about us?', existingMga: 'Currently places business through an MGA',
}

export function AgentSignup() {
  const [v, setV] = useState<V>(EMPTY)
  const [states, setStates] = useState<string[]>([])
  const [lines, setLines] = useState<string[]>([])
  const [touched, setTouched] = useState(false)
  const [busy, setBusy] = useState(false)
  const [status, setStatus] = useState<'idle' | 'ok' | 'bad'>('idle')
  const [message, setMessage] = useState('')
  const [partialOpen, setPartialOpen] = useState(false)
  const [drafts, setDrafts] = useState<DraftMeta[]>([])
  const [savedAt, setSavedAt] = useState<number | null>(null)
  const loaded = useRef(false)
  const restoredPending = useRef(false) // a saved draft was restored at load but its answers are not in the form state yet
  const restoredRef = useRef<{ v: V; states: string[]; lines: string[] } | null>(null) // exactly what the restore put in the form
  const editedSinceRestore = useRef(false) // one-way latch: once the form has EVER differed from the restored snapshot, every later change saves (including a change back to the restored value); a fresh restore resets it
  const set = (k: keyof V, x: string) => setV(p => ({ ...p, [k]: x }))
  const toggle = (arr: string[], x: string, put: (a: string[]) => void) => put(arr.includes(x) ? arr.filter(y => y !== x) : [...arr, x])

  // Restore the active draft (never overwrites something already typed).
  useEffect(() => {
    let alive = true
    void (async () => {
      // Decide this tab's identity FIRST (a duplicated tab must fork before anything loads; never blocks the form).
      try { await resolveTabIdentity(DRAFT_NAMES.agentSignup) } catch { /* never break a form */ }
      if (!alive) return
      try {
        const active = loadActiveDraft<DraftData>(DRAFT_NAMES.agentSignup)
        setDrafts(listDraftMetas(DRAFT_NAMES.agentSignup))
        if (active && active.data) {
          const dd = active.data
          const nextV: V = { ...EMPTY, ...(dd.v && typeof dd.v === 'object' ? dd.v : {}) }
          setV(prev => {
            const next: V = { ...nextV }
            for (const k of Object.keys(next) as (keyof V)[]) if ((prev[k] ?? '').trim() !== '') next[k] = prev[k]
            return next
          })
          const nextStates = Array.isArray(dd.states) ? dd.states : []
          const nextLines = Array.isArray(dd.lines) ? dd.lines : []
          if (nextStates.length) setStates(prev => prev.length ? prev : nextStates)
          if (nextLines.length) setLines(prev => prev.length ? prev : nextLines)
          restoredRef.current = { v: nextV, states: nextStates, lines: nextLines }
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
    // deleted the saved draft on every load and re-created it under a new id, killing the other tab's pin).
    if (restoredPending.current) { restoredPending.current = false; return }
    // Still exactly the restored draft and nothing on this tab has EVER differed from it: save nothing and clear
    // nothing. Once the form has differed, the latch is set: every later change saves, including a change BACK to
    // the restored value (round-2 FAIL 2).
    const r = restoredRef.current
    if (r && !editedSinceRestore.current) {
      if (sameFlat(v, r.v) && sameArr(states, r.states) && sameArr(lines, r.lines)) return
      editedSinceRestore.current = true
    }
    try {
      const any = Object.values(v).some(x => x.trim() !== '') || states.length > 0 || lines.length > 0
      if (any) {
        const res = saveActiveDraft(DRAFT_NAMES.agentSignup, { v, states, lines })
        setSavedAt(res ? res.ts : null); setDrafts(listDraftMetas(DRAFT_NAMES.agentSignup))
      } else {
        clearActiveDraft(DRAFT_NAMES.agentSignup); setSavedAt(null); setDrafts(listDraftMetas(DRAFT_NAMES.agentSignup))
      }
    } catch { /* ignore */ }
  }, [v, states, lines])

  const errors: Partial<Record<keyof V, string>> = {}
  if (!v.name.trim()) errors.name = 'Name is required'
  if (!v.agency.trim()) errors.agency = 'Agency name is required'
  if (v.phone.replace(/\D/g, '').replace(/^1(?=\d{10}$)/, '').length !== 10) errors.phone = 'Enter a 10-digit phone number'
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v.email.trim())) errors.email = 'Enter a valid email address'
  const err = (k: keyof V) => (touched && errors[k] ? <p className="q-err" role="alert">{errors[k]}</p> : null)
  // Partial submissions (host 132): split the validation errors into missing answers and typed values that failed a format check.
  const errKeys = Object.keys(errors) as (keyof V)[]
  const missingKeys = errKeys.filter(k => (v[k] ?? '').trim() === '')
  const invalidKeys = errKeys.filter(k => (v[k] ?? '').trim() !== '')

  const resetState = () => { restoredRef.current = null; editedSinceRestore.current = false; setV(EMPTY); setStates([]); setLines([]); setTouched(false); setPartialOpen(false); setStatus('idle'); setMessage('') }
  const continueDraft = (id: string) => {
    try {
      const d = switchToDraft<DraftData>(DRAFT_NAMES.agentSignup, id)
      if (!d) return
      const vv = d.data?.v && typeof d.data.v === 'object' ? d.data.v : {}
      resetState()
      const nv = { ...EMPTY, ...vv }
      const nst = Array.isArray(d.data?.states) ? d.data!.states! : []
      const nln = Array.isArray(d.data?.lines) ? d.data!.lines! : []
      setV(nv)
      setStates(nst)
      setLines(nln)
      restoredRef.current = { v: nv, states: nst, lines: nln }; editedSinceRestore.current = false // a fresh restore: the latch resets
      setSavedAt(d.updated); setDrafts(listDraftMetas(DRAFT_NAMES.agentSignup))
    } catch { /* ignore */ }
  }
  const startNew = () => {
    try { startNewDraft(DRAFT_NAMES.agentSignup); resetState(); setSavedAt(null); setDrafts(listDraftMetas(DRAFT_NAMES.agentSignup)) } catch { /* ignore */ }
  }
  const clearAll = () => {
    try {
      const key = activeDraftCustomerKey(DRAFT_NAMES.agentSignup)
      clearActiveDraft(DRAFT_NAMES.agentSignup, { clearShared: true }); if (key) clearSharedForCustomer(key)
      resetState(); setSavedAt(null); setDrafts(listDraftMetas(DRAFT_NAMES.agentSignup))
    } catch { /* ignore */ }
  }

  const doSend = async (mode: SubmissionStatus) => {
    setBusy(true); setStatus('idle')
    const payload: Record<string, string> = {
      name: v.name.trim(), businessName: v.agency.trim(), email: v.email.trim(), phone: v.phone.trim(),
      _info_agency_npn_or_license: v.license.trim(),
      _info_licensed_states: states.join(', '),
      _info_lines_written: lines.join(', '),
      _info_heard_about_us: v.heard.trim(),
      _info_currently_works_with_an_mga: v.existingMga,
      form_name: AGENT_FORM_NAME, source: SITE, landing_url: window.location.href,
    }
    Object.assign(payload, statusFields(mode, mode === 'partial' ? missingKeys.map(k => AGENT_LABELS[k]) : []))
    try {
      let captured = false
      try {
        const res = await fetch(LEADS_WEBHOOK_URL, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload) })
        if (res.ok) { const j = await res.json().catch(() => null); if (j && j.ok === true && j.stored !== false) captured = true }
      } catch { /* fall through to the fallback */ }
      if (!captured) {
        const r = await fetch(NETLIFY_FALLBACK, {
          method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
          body: new URLSearchParams({ 'form-name': AGENT_FORM_NAME, ...payload }).toString(),
        })
        if (!r.ok) throw new Error(String(r.status))
      }
      if (mode === 'partial') {
        // A partial send KEEPS the draft and the answers so the visitor can come back, finish and send again.
        setStatus('ok'); setMessage(PARTIAL_MESSAGE); setPartialOpen(false)
      } else {
        setStatus('ok'); setMessage('Thank you. We received your request to sell with Central MGA.')
        const key = activeDraftCustomerKey(DRAFT_NAMES.agentSignup)
        clearActiveDraft(DRAFT_NAMES.agentSignup, { clearShared: true }); if (key) clearSharedForCustomer(key)
        resetState(); setSavedAt(null); setDrafts(listDraftMetas(DRAFT_NAMES.agentSignup))
      }
    } catch {
      setStatus('bad'); setMessage('Something went wrong and nothing was saved. Your answers are still here. Please try again.')
    } finally { setBusy(false) }
  }

  const submit = async (e: React.FormEvent) => {
    e.preventDefault()
    setTouched(true)
    if (!v.name.trim()) { setPartialOpen(false); setStatus('bad'); setMessage('Please add your name, and a phone number or an email so we can reach you.'); return }
    if (!v.phone.trim() && !v.email.trim()) { setPartialOpen(false); setStatus('bad'); setMessage('Please add a phone number or an email so we can reach you.'); return }
    if (invalidKeys.length) { setPartialOpen(false); setStatus('bad'); setMessage('Please correct the highlighted answers.'); return }
    if (!CONNECTED) { setStatus('bad'); setMessage('Not connected: your answers are complete and valid, but this build has no leads endpoint, so nothing was sent. Your answers are still here.'); return }
    if (missingKeys.length) {
      // Do not block and do not send yet: say how many answers are missing and offer the two choices.
      setStatus('idle'); setMessage(''); setPartialOpen(true)
      return
    }
    await doSend('complete')
  }

  const txt = (k: keyof V, label: string, o: { type?: string; req?: boolean; ph?: string; ac?: string } = {}) => (
    <div>
      <label className="q-label" htmlFor={`ag-${k}`}>{label}{o.req ? ' *' : ''}</label>
      <input id={`ag-${k}`} name={k} type={o.type ?? 'text'} className="q-input" placeholder={o.ph} autoComplete={o.ac} aria-invalid={touched && !!errors[k]}
        value={v[k]} onChange={e => set(k, e.target.value)} />
      {err(k)}
    </div>
  )

  return (
    <>
      <DraftBar drafts={drafts} savedAt={savedAt} onContinue={continueDraft} onStartNew={startNew} busy={busy} />
      <form name={AGENT_FORM_NAME} method="POST" noValidate onSubmit={submit} className="q-form ag-form" data-testid="agent-signup">
        <div style={{ display: 'none' }}><input name="bot-field" tabIndex={-1} autoComplete="off" /></div>
        <section className="q-sec">
          <h3 className="q-h">About you</h3>
          <div className="q-grid">
            {txt('name', 'Your name', { req: true, ac: 'name' })}
            {txt('agency', 'Agency name', { req: true, ac: 'organization' })}
            {txt('phone', 'Phone', { req: true, type: 'tel', ac: 'tel' })}
            {txt('email', 'Email', { req: true, type: 'email', ac: 'email' })}
            {txt('license', 'Agency NPN or license number (optional)')}
          </div>
        </section>
        <section className="q-sec">
          <h3 className="q-h">Where you are licensed</h3>
          <fieldset>
            <legend className="q-legend">Licensed states (optional, pick all that apply)</legend>
            <div className="ag-states">
              {STATES.map(s => (
                <label key={s} className="q-opt"><input type="checkbox" name="licensed_states" value={s} checked={states.includes(s)} onChange={() => toggle(states, s, setStates)} />{s}</label>
              ))}
            </div>
          </fieldset>
        </section>
        <section className="q-sec">
          <h3 className="q-h">What you write</h3>
          <fieldset>
            <legend className="q-legend">Lines you write (optional)</legend>
            <div className="ag-lines">
              {LINES.map(l => (
                <label key={l} className="q-opt"><input type="checkbox" name="lines_written" value={l} checked={lines.includes(l)} onChange={() => toggle(lines, l, setLines)} />{l}</label>
              ))}
            </div>
          </fieldset>
          <fieldset>
            <legend className="q-legend">Do you currently place business through a managing general agent? (optional)</legend>
            <div className="flex flex-wrap gap-x-6 gap-y-1">
              {['Yes', 'No'].map(o => (
                <label key={o} className="q-opt"><input type="radio" name="existingMga" value={o} checked={v.existingMga === o} onChange={() => set('existingMga', o)} />{o}</label>
              ))}
            </div>
          </fieldset>
          {txt('heard', 'How did you hear about us? (optional)')}
        </section>
        {partialOpen && missingKeys.length > 0 && (
          <div className="q-partial" role="status" data-testid="partial-prompt">
            <p><b>{missingKeys.length} answer{missingKeys.length === 1 ? '' : 's'} still missing.</b> Keep filling in, or send what you have now.</p>
            <button type="button" className="q-btn" data-testid="send-partial" disabled={busy} onClick={() => void doSend('partial')}>Send what I have</button>{' '}
            <button type="button" className="q-linkbtn" data-testid="keep-filling" disabled={busy} onClick={() => setPartialOpen(false)}>Keep filling in</button>
          </div>
        )}
        <button type="submit" className="q-btn" disabled={busy}>{busy ? 'Sending...' : 'Sign up to sell with Central'}</button>
        {status !== 'idle' && <div className={status === 'ok' ? 'q-ok' : 'q-bad'} role="status">{message}</div>}
        <ClearAnswers onClear={clearAll} />
        <p className="fine">Do not enter Social Security numbers, tax IDs, bank details or dates of birth. Signing up is a request to talk, not an appointment or approval.</p>
      </form>
    </>
  )
}
