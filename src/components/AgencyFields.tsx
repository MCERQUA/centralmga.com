"use client"
// "Agency information" section shown on every application page (125/126/140, 130, 131). Same five optional fields everywhere, entered once per tab.
import React from 'react'
import { AGENCY_FIELDS } from '@/lib/shared'

export function AgencyFields({ get, set, nameOf = k => k, idOf = k => `f-${k}`, err, touch }: {
  get: (key: string) => string; set: (key: string, val: string) => void; nameOf?: (key: string) => string; idOf?: (key: string) => string
  err?: (key: string) => string | undefined; touch?: (key: string) => void
}) {
  return (
    <section className="q-sec" data-testid="agency-section" aria-labelledby="agency-h">
      <h3 className="q-h" id="agency-h">Agency information</h3>
      <p className="q-help">The agency sending this application. Optional. Answered once, it fills in on the other Central MGA applications in this tab. Nothing is pre-filled for you.</p>
      <div className="q-grid">
        {AGENCY_FIELDS.map(f => (
          <div key={f.key} className="q-fld">
            <label className="q-label" htmlFor={idOf(f.key)}>{f.label}</label>
            <input id={idOf(f.key)} name={nameOf(f.key)} type={f.type} className="q-input" maxLength={f.max} autoComplete="off"
              value={get(f.key)} onChange={e => set(f.key, e.target.value)} onBlur={() => touch?.(f.key)} aria-invalid={!!err?.(f.key)} />
            {err?.(f.key) ? <p className="q-err" role="alert">{err(f.key)}</p> : null}
          </div>
        ))}
      </div>
    </section>
  )
}
