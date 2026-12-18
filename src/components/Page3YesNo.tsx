"use client"
// ACORD 130 page 3, "General information" Y / N column: 15 questions. The form's own Y/N cells are 12 pt high rows (about 14 px on a phone), too small to tap,
// so these big Yes / No buttons sit right above the page picture and write the SAME state the left-hand radios write (yn_<key>, ynExplain_<key>): one tap sets
// Yes or No, and the other is cleared because it is one value. The posted payload, the page preview X marks and the saved PDF all read that state.
import React from 'react'
import { MAXLEN } from '@/lib/acord130Spec'

/** Form question number -> posted key. Order is the printed order of ACORD 130 page 3 (verified against acord130-map.json page-3 rects, top to bottom). */
export const PAGE3_YN: { n: number; key: string; q: string }[] = [
  { n: 1, key: 'aircraftWatercraft', q: 'Own, operate or lease aircraft / watercraft?' },
  { n: 2, key: 'hazardousMaterial', q: 'Past or present work with hazardous material?' },
  { n: 3, key: 'undergroundOr15Ft', q: 'Work underground or above 15 feet?' },
  { n: 4, key: 'overWater', q: 'Work on barges, vessels, docks, bridges over water?' },
  { n: 5, key: 'otherBusiness', q: 'Engaged in any other type of business?' },
  { n: 6, key: 'usesSubcontractors', q: 'Subcontractors used?' },
  { n: 7, key: 'subletNoCerts', q: 'Work sublet without certificates of insurance?' },
  { n: 8, key: 'safetyProgram', q: 'Written safety program in operation?' },
  { n: 9, key: 'groupTransportation', q: 'Group transportation provided?' },
  { n: 10, key: 'under16Over60', q: 'Employees under 16 or over 60?' },
  { n: 11, key: 'seasonalEmployees', q: 'Any seasonal employees?' },
  { n: 12, key: 'volunteerLabor', q: 'Volunteer or donated labor?' },
  { n: 13, key: 'physicalHandicaps', q: 'Employees with physical handicaps?' },
  { n: 14, key: 'travelOutOfState', q: 'Employees travel out of state?' },
  { n: 15, key: 'athleticTeams', q: 'Athletic teams sponsored?' },
]

export function Page3YesNo(props: { v: Record<string, string>; set: (name: string, val: string) => void; touch: (n: string) => void }) {
  const { v, set, touch } = props
  return (
    <div className="p3yn" data-testid="p3-yn" role="group" aria-label="ACORD 130 page 3, General Information: tap Yes or No">
      <p className="fine p3yn-intro">Page 3, General Information: tap <b>Yes</b> or <b>No</b>. The Y / N box on the form below fills in as you tap.</p>
      {PAGE3_YN.map(r => {
        const name = `yn_${r.key}`, x = `ynExplain_${r.key}`, val = v[name] ?? ''
        const pick = (a: 'Yes' | 'No') => { set(name, a); touch(name) }
        return (
          <div className="p3yn-row" key={r.key} data-testid={`p3-row-${r.n}`}>
            <div className="p3yn-q"><span className="p3yn-n">{r.n}.</span> {r.q}</div>
            <div className="p3yn-btns" role="radiogroup" aria-label={`Question ${r.n}: ${r.q}`}>
              {(['Yes', 'No'] as const).map(a => (
                <button key={a} type="button" role="radio" aria-checked={val === a} data-testid={`p3-${r.n}-${a}`} className={`p3yn-b ${a === 'Yes' ? 'y' : 'n'}${val === a ? ' on' : ''}`} onClick={() => pick(a)}>{a}</button>
              ))}
            </div>
            {val === 'Yes' && (
              <input className="q-input p3yn-x" aria-label={`Question ${r.n}: explain your Yes answer`} maxLength={MAXLEN.explain} value={v[x] ?? ''}
                onChange={e => set(x, e.target.value)} onBlur={() => touch(x)} placeholder="Explain Yes: one line, up to 136 characters" />
            )}
          </div>
        )
      })}
    </div>
  )
}
