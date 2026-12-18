'use client'
// Compliance360 Stage 2: a full policy review for exclusions. Browser only: nothing here is stored, uploaded or sent.
// The notes live in this tab's memory and are gone when the page is closed, unless the user copies them out.
import { useState } from 'react'
import s from './Compliance360.module.css'

type Mark = '' | 'clear' | 'concern'
const ITEMS: { key: string; label: string; note: string }[] = [
  { key: 'class', label: 'Classification and operations limits', note: 'Does the policy limit coverage to certain classes of work, and does the work on your job fall inside them?' },
  { key: 'designated', label: 'Designated work or designated operations exclusions', note: 'Look for endorsements that remove coverage for named jobs, projects, products or kinds of work.' },
  { key: 'subwork', label: 'Subcontracted work conditions', note: 'Some policies cover the insured only when its own subcontractors carry insurance and name the insured. Look for that condition or an exclusion for subcontracted work.' },
  { key: 'action', label: 'Injury to employees, action-over and cross-suits', note: 'Look for exclusions for injury to workers of the insured, of contractors, or of subcontractors, and for claims brought by one insured against another.' },
  { key: 'residential', label: 'Residential, habitational and height exclusions', note: 'Look for limits on tract homes, condominiums, apartments, or work above a stated height.' },
  { key: 'pollution', label: 'Pollution, silica, mold, asbestos, and similar', note: 'Check which of these are excluded and whether any limited coverage is given back.' },
  { key: 'contract', label: 'Contractual liability', note: 'Check that liability you take on in your contract is not removed, and read any limitation on "insured contract".' },
  { key: 'ai', label: 'Additional insured endorsement wording', note: 'Read the actual form. Check that it covers you, covers ongoing and completed work, and is not limited to work the subcontractor alone performs.' },
  { key: 'pnc', label: 'Primary and non-contributory endorsement', note: 'Confirm the endorsement is attached, not only typed on the certificate.' },
  { key: 'waiver', label: 'Waiver of subrogation endorsement', note: 'Confirm the endorsement names you, on each policy your contract requires it for.' },
  { key: 'trigger', label: 'Occurrence or claims-made, and retroactive date', note: 'A claims-made policy covers claims made during the policy period, so the retroactive date and any extended reporting period matter.' },
  { key: 'deduct', label: 'Deductibles and self-insured retentions', note: 'A large retention can be a problem if the subcontractor cannot pay it.' },
  { key: 'agg', label: 'Aggregate limits and per-project aggregate', note: 'Check whether the aggregate is shared with other jobs or applies per project, and how much of it may already be used.' },
  { key: 'notice', label: 'Cancellation and notice terms', note: 'Check what notice you would get if the policy were cancelled, and whether the policy allows any.' },
  { key: 'wc', label: 'Workers\u2019 compensation: class codes and excluded owners', note: 'Check that the class codes match the work and whether any officers or owners are excluded from coverage.' },
]

export function Compliance360Stage2() {
  const [marks, setMarks] = useState<Record<string, Mark>>({})
  const [notes, setNotes] = useState('')
  const [copied, setCopied] = useState(false)
  const set = (k: string, v: Mark) => setMarks(m => ({ ...m, [k]: v }))
  const concerns = ITEMS.filter(i => marks[i.key] === 'concern').length
  const clear = ITEMS.filter(i => marks[i.key] === 'clear').length
  const left = ITEMS.length - concerns - clear

  const summary = () => [
    'Compliance360 Stage 2 policy review (exclusions)',
    `${clear} clear, ${concerns} to follow up, ${left} not yet reviewed.`,
    ...ITEMS.map(i => `${marks[i.key] === 'clear' ? 'CLEAR' : marks[i.key] === 'concern' ? 'FOLLOW UP' : 'NOT REVIEWED'} - ${i.label}`),
    notes.trim() ? `Notes: ${notes.trim()}` : '',
  ].filter(Boolean).join('\n')
  const copy = async () => {
    try { await navigator.clipboard.writeText(summary()); setCopied(true); setTimeout(() => setCopied(false), 2000) } catch { setCopied(false) }
  }

  return (
    <section className={s.card} id="stage-2" aria-labelledby="sc-st2">
      <p className="kicker">Stage 2</p>
      <h2 id="sc-st2">Stage 2: full policy review for exclusions</h2>
      <p className={s.hint}>Use this stage after a certificate passes Stage 1, or any time the work is higher risk. A certificate does not show exclusions. For Stage 2, get the policy itself, with its declarations page and every endorsement, and read it against the list below. Mark each item as you go. Nothing here is saved, uploaded or sent, and the marks are gone when you close the page.</p>
      <ul className={s.list}>
        {ITEMS.map(i => (
          <li key={i.key} className={s.item}>
            <span className={s.check}><span><b>{i.label}</b><small>{i.note}</small></span></span>
            <label className={s.field}>
              <span>Result for this item</span>
              <select className={s.sel} value={marks[i.key] ?? ''} onChange={e => set(i.key, e.target.value as Mark)} aria-label={`Result: ${i.label}`}>
                <option value="">Not reviewed yet</option>
                <option value="clear">Reviewed, nothing that affects this job</option>
                <option value="concern">Needs follow up</option>
              </select>
            </label>
          </li>
        ))}
      </ul>
      <label className={s.field0}>
        <span>Notes (optional)</span>
        <textarea className={s.ta} rows={4} value={notes} onChange={e => setNotes(e.target.value)} aria-label="Stage 2 notes" />
      </label>
      <p className={s.banner + ' ' + (concerns > 0 ? s.bf : left === 0 ? s.bp : s.bn)} role="status" aria-live="polite">
        {concerns > 0 ? `${concerns} item${concerns === 1 ? '' : 's'} to follow up. ` : ''}{clear} clear, {left} not yet reviewed.
      </p>
      <button type="button" className={s.ghost} onClick={copy}>{copied ? 'Copied' : 'Copy the review as text'}</button>
      <p className={s.hint}>This is a checklist to organise a policy read. It is not legal advice and it is not a coverage opinion. The policy wording and the insurer decide what is covered, so take any follow-up item to the subcontractor&rsquo;s agent or to your own agent or attorney.</p>
    </section>
  )
}
