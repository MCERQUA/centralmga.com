// Answers that carry from app to app inside one browser: agency information and owners / officers.
// Since host mail 133 the snapshot belongs to ONE customer's draft (saved with it in draftStore, looked up by business name):
// loadShared / saveShared work on the live snapshot of the active draft, hydrated whenever a draft is loaded, continued or started new,
// so one customer's answers can never pre-fill another customer's application.
// Nothing is invented: Central MGA publishes no agency details on this site, so AGENCY_DEFAULTS below is empty on purpose (see config note).
// Owners / officers: only name + title are shared (never date of birth, pay, class codes or percentages).
export const SHARED_KEY = 'cmga-shared-v1' // old sessionStorage key; moved over once by draftStore.ensureMigrated()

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

let live: Shared | null = null

/** Replace the live cross-app snapshot (called when a draft is loaded / continued with its own snapshot, or null for a new blank draft). */
export function hydrateShared(s: Partial<Shared> | null | undefined): void {
  try {
    if (!s) { live = null; return }
    const base = EMPTY()
    base.agency = { ...AGENCY_DEFAULTS, ...(s.agency ?? {}) }
    base.owners = Array.isArray(s.owners) ? s.owners.map(p => ({ name: String(p?.name ?? ''), title: String(p?.title ?? '') })) : []
    base.contact = { ...base.contact, ...(s.contact ?? {}) }
    live = base
  } catch { live = null }
}

export function loadShared(): Shared {
  const base = EMPTY()
  base.agency = { ...AGENCY_DEFAULTS }
  try {
    if (!live) return base
    return { agency: { ...base.agency, ...live.agency }, owners: live.owners.map(p => ({ ...p })), contact: { ...base.contact, ...live.contact } }
  } catch { return base }
}
export function saveShared(patch: Partial<Shared>) {
  try {
    const cur = loadShared()
    live = { agency: patch.agency ? { ...cur.agency, ...patch.agency } : cur.agency, owners: patch.owners ?? cur.owners, contact: patch.contact ?? cur.contact }
  } catch { /* storage unavailable: still works, answers just do not carry */ }
}
/** Drop the live cross-app snapshot (after a confirmed complete send, or "Clear my answers"). */
export function clearShared() { live = null }
/** The live snapshot as a value (to store with the active draft). Null when nothing is shared yet. */
export function exportShared(): Shared | null {
  if (!live) return null
  const s = loadShared()
  return s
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
