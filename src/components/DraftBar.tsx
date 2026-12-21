"use client"
// Small saved-drafts bar for every form (host mail 133): says "Saved on this device" with the time, lists the saved drafts
// (business name + last-saved time) with Continue, and offers "Start a new one".
import React, { useEffect, useState } from 'react'
import type { DraftMeta } from '@/lib/draftStore'

export function formatSavedTime(ts: number): string {
  try { return new Date(ts).toLocaleString(undefined, { year: 'numeric', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }) } catch { return new Date(ts).toISOString() }
}

export function DraftBar({ drafts, savedAt, onContinue, onStartNew, busy }: {
  drafts: DraftMeta[]
  savedAt: number | null
  onContinue: (id: string) => void
  onStartNew: () => void
  busy?: boolean
}) {
  const [mounted, setMounted] = useState(false)
  useEffect(() => { setMounted(true) }, [])
  return (
    <div className="q-drafts" data-testid="draft-bar">
      {savedAt != null && (
        <p className="q-draft-status" role="status" data-testid="draft-status">
          {mounted ? <>Saved on this device at <b>{formatSavedTime(savedAt)}</b> (only here, not sent yet).</> : 'Saved on this device.'}
        </p>
      )}
      {drafts.length > 0 && (
        <div className="q-draft-list" data-testid="draft-list">
          <p className="q-draft-h">Saved drafts on this device ({drafts.length})</p>
          <ul>
            {drafts.map(d => (
              <li key={d.id} data-testid="draft-item">
                <span className="q-draft-title">{d.title}</span>
                {mounted && <span className="q-draft-time"> - last saved {formatSavedTime(d.updated)}</span>}
                {d.active ? <span className="q-draft-now" data-testid="draft-current"> (open now)</span>
                  : <> <button type="button" className="q-linkbtn" data-testid="draft-continue" disabled={busy} onClick={() => onContinue(d.id)}>Continue</button></>}
              </li>
            ))}
          </ul>
          <button type="button" className="q-linkbtn" data-testid="draft-start-new" disabled={busy} onClick={onStartNew}>Start a new one</button>
        </div>
      )}
    </div>
  )
}
