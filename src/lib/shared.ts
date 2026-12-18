// Answers that carry from app to app inside one browser tab (sessionStorage, cleared when the tab closes): agency information and owners / officers.
// Nothing is invented: Central MGA publishes no agency details on this site, so AGENCY_DEFAULTS below is empty on purpose (see config note).
// Owners / officers: only name + title are shared (never date of birth, pay, class codes or percentages).
export const SHARED_KEY = 'cmga-shared-v1'

export const AGENCY_FIELDS = [
  { key: 'agencyName', label: 'Agency name', max: 60, type: 'text' },
  { key: 'agencyContactName', label: 'Agency contact (producer or agent)', max: 60, type: 'text' },
  { key: 'agencyPhone', label: 'Agency phone', max: 24, type: 'tel' },
  { key: 'agencyEmail', label: 'Agency email', max: 72, type: 'email' },
  { key: 'agencyProducerCode', label: 'Producer / agent code, NPN or license number', max: 30, type: 'text' },
] as const
export type AgencyKey = typeof AGENCY_FIELDS[number]['key']
export const AGENCY_KEYS: string[] = AGENCY_FIELDS.map(f => f.key)

/** Known Central MGA agency details. Empty: none are published on the site or in its settings. Fill a value here only with a real one. */
export const AGENCY_DEFAULTS: Record<AgencyKey, string> = { agencyName: '', agencyContactName: '', agencyPhone: '', agencyEmail: '', agencyProducerCode: '' }

export type Person = { name: string; title: string }
export type Shared = { agency: Record<string, string>; owners: Person[]; contact: Person }
const EMPTY = (): Shared => ({ agency: {}, owners: [], contact: { name: '', title: '' } })

export function loadShared(): Shared {
  const base = EMPTY()
  base.agency = { ...AGENCY_DEFAULTS }
  try {
    if (typeof sessionStorage === 'undefined') return base
    const s = sessionStorage.getItem(SHARED_KEY); if (!s) return base
    const d = JSON.parse(s) as Partial<Shared>
    return { agency: { ...base.agency, ...(d.agency ?? {}) }, owners: Array.isArray(d.owners) ? d.owners : [], contact: { ...base.contact, ...(d.contact ?? {}) } }
  } catch { return base }
}
export function saveShared(patch: Partial<Shared>) {
  try {
    if (typeof sessionStorage === 'undefined') return
    const cur = loadShared()
    const next: Shared = { agency: patch.agency ? { ...cur.agency, ...patch.agency } : cur.agency, owners: patch.owners ?? cur.owners, contact: patch.contact ?? cur.contact }
    sessionStorage.setItem(SHARED_KEY, JSON.stringify(next))
  } catch { /* storage unavailable: still works, answers just do not carry */ }
}
/** The first person we know by name: owner / officer 1 if given, else the contact typed on 125 / 131. Pre-fill source only. */
export function firstPerson(s: Shared): Person | null {
  const o = s.owners.find(p => p.name.trim()); if (o) return o
  return s.contact.name.trim() ? s.contact : null
}
export function splitName(full: string): { first: string; last: string } {
  const t = full.trim().replace(/\s+/g, ' '); const i = t.lastIndexOf(' ')
  return i < 0 ? { first: t, last: '' } : { first: t.slice(0, i), last: t.slice(i + 1) }
}
