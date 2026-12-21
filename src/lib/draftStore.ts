// Shared form draft store for centralmga.com (host mail 131 + 132 + 133).
// One helper, one version number (DRAFT_VERSION), a 30-day expiry, and SEVERAL drafts per form (staff work on more than one customer).
//  - Ordinary answers live in localStorage, so drafts survive refresh, tab close and browser restart.
//  - Sensitive answers (FEIN, dates of birth) live in sessionStorage ONLY, keyed by draft: they survive a refresh, never touch disk, are gone when the tab closes.
//  - Each draft carries its own cross-app "shared" snapshot (agency information, owners, contact) keyed by customer name, so one customer's
//    answers never pre-fill another customer's application.
//  - Old sessionStorage drafts AND the old shared store (cmga-shared-v1) are moved over once on the first load after the deploy (ensureMigrated).
//  - Every read and write is wrapped: storage blocked or full never breaks a form.
export const DRAFT_VERSION = 3
export const DRAFT_TTL_MS = 30 * 24 * 60 * 60 * 1000
export const DRAFT_NAMES = {
  acord125: 'acord-125-126-140', // one shared set of answers feeds 125, 126 and 140
  acord130: 'acord-130',
  acord131: 'acord-131',
  agentSignup: 'agent-signup',
  policyUpload: 'policy-upload',
} as const
export type DraftName = typeof DRAFT_NAMES[keyof typeof DRAFT_NAMES]

const PREFIX = 'cmga-draft-v3:'
const SENS_PREFIX = 'cmga-draft-v3-sens:'
const SHARED_LIB_KEY = 'cmga-draft-v3-shared'
const MIGRATED_FLAG = 'cmga-draft-v3:migrated'
// Old (v1) sessionStorage keys, moved over once by ensureMigrated().
const LEGACY_125 = 'cmga-acord-answers-v1'
const LEGACY_130 = 'cmga-acord130-answers-v1'
const LEGACY_131 = 'cmga-acord131-answers-v1'
const LEGACY_SHARED = 'cmga-shared-v1'

/** Keys that must never be written to localStorage: FEIN and dates of birth (ownerDateOfBirth, ownerDateOfBirth2..4). */
export const SENSITIVE_KEY_RE = /^(fein|ownerDateOfBirth\d*)$/
export function isSensitiveKey(k: string): boolean { return SENSITIVE_KEY_RE.test(k) }

export type SharedSnapshot = { agency: Record<string, string>; owners: { name: string; title: string }[]; contact: { name: string; title: string } }
export type DraftMeta = { id: string; title: string; updated: number; active: boolean }
export type LoadedDraft<T = unknown> = { id: string; updated: number; title: string; data: T; shared: SharedSnapshot | null }
type DraftRecord = { id: string; updated: number; title: string; data: unknown; shared?: SharedSnapshot; sharedKey?: string }
type GroupStore = { v: number; activeId: string; drafts: DraftRecord[] }
type Envelope = { v: number; ts: number; data: unknown }
type SharedEntry = { shared: SharedSnapshot; updated: number }
type SharedLib = { v: number; entries: Record<string, SharedEntry> }

function storageOf(kind: 'local' | 'session'): Storage | null {
  try {
    if (typeof window === 'undefined') return null
    return kind === 'local' ? window.localStorage : window.sessionStorage
  } catch { return null }
}
function safe<T>(fn: () => T): T | null { try { return fn() } catch { return null } }
function fresh(ts: unknown): boolean { return typeof ts === 'number' && Date.now() - ts <= DRAFT_TTL_MS && Date.now() - ts >= -60000 }
function newId(): string { return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}` }

function emptyShared(): SharedSnapshot { return { agency: {}, owners: [], contact: { name: '', title: '' } } }
function normShared(s: unknown): SharedSnapshot | null {
  if (!s || typeof s !== 'object') return null
  const o = s as Record<string, unknown>
  const out = emptyShared()
  if (o.agency && typeof o.agency === 'object') for (const [k, x] of Object.entries(o.agency as Record<string, unknown>)) if (typeof x === 'string') out.agency[k] = x
  if (Array.isArray(o.owners)) out.owners = o.owners.filter(p => p && typeof p === 'object').map((p) => { const q = p as Record<string, unknown>; return { name: typeof q.name === 'string' ? q.name : '', title: typeof q.title === 'string' ? q.title : '' } })
  if (o.contact && typeof o.contact === 'object') { const c = o.contact as Record<string, unknown>; out.contact = { name: typeof c.name === 'string' ? c.name : '', title: typeof c.title === 'string' ? c.title : '' } }
  return out
}
function mergeShared(base: SharedSnapshot | undefined | null, patch?: Partial<SharedSnapshot> | null): SharedSnapshot {
  const out = base ? { agency: { ...base.agency }, owners: base.owners.map(p => ({ ...p })), contact: { ...base.contact } } : emptyShared()
  if (patch?.agency) out.agency = { ...out.agency, ...patch.agency }
  if (patch?.owners) out.owners = patch.owners.map(p => ({ ...p }))
  if (patch?.contact) out.contact = { ...out.contact, ...patch.contact }
  return out
}
function hasShared(s: SharedSnapshot | null | undefined): boolean {
  if (!s) return false
  return Object.values(s.agency).some(x => (x ?? '').trim() !== '') || s.owners.some(o => (o.name ?? '').trim() !== '') || (s.contact.name ?? '').trim() !== ''
}

/** Copy `value`, moving any sensitive-keyed string into `sens` (same nesting), so what is returned can go to localStorage. */
function splitSensitive(value: unknown, sens: Record<string, unknown>): unknown {
  if (Array.isArray(value)) return value.map(x => splitSensitive(x, {}))
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {}
    for (const [k, val] of Object.entries(value as Record<string, unknown>)) {
      if (isSensitiveKey(k)) { if (typeof val === 'string' ? val !== '' : val != null) sens[k] = val; continue }
      if (val && typeof val === 'object' && !Array.isArray(val)) {
        const childSens: Record<string, unknown> = {}
        const kept = splitSensitive(val, childSens)
        out[k] = kept
        if (Object.keys(childSens).length) sens[k] = childSens
      } else out[k] = val
    }
    return out
  }
  return value
}
function mergeSensitive(plain: unknown, sens: unknown): unknown {
  if (!sens || typeof sens !== 'object' || Array.isArray(sens)) return plain
  const base: Record<string, unknown> = plain && typeof plain === 'object' && !Array.isArray(plain) ? { ...(plain as Record<string, unknown>) } : {}
  for (const [k, val] of Object.entries(sens as Record<string, unknown>)) {
    if (val && typeof val === 'object' && !Array.isArray(val)) base[k] = mergeSensitive(base[k], val)
    else base[k] = val
  }
  return base
}

// ----------------------------------------------------------------- title / customer key helpers (per form group)
function txt(x: unknown): string { return typeof x === 'string' ? x.trim() : '' }
export function draftCustomerKey(group: string, data: unknown): string {
  const d = (data && typeof data === 'object' ? data : {}) as Record<string, unknown>
  let name = ''
  if (group === DRAFT_NAMES.acord125) name = txt(d.businessName)
  else if (group === DRAFT_NAMES.acord130) { const v = (d.v ?? {}) as Record<string, unknown>; name = txt(v.businessName) }
  else if (group === DRAFT_NAMES.acord131) { const v = (d.v ?? {}) as Record<string, unknown>; name = txt(v['legal entity name']) }
  else if (group === DRAFT_NAMES.agentSignup) { const v = (d.v ?? {}) as Record<string, unknown>; name = txt(v.agency) || txt(v.name) }
  else if (group === DRAFT_NAMES.policyUpload) name = txt(d.business_name) || txt(d.name)
  return name.toLowerCase().replace(/\s+/g, ' ')
}
export function draftTitle(group: string, data: unknown): string {
  const d = (data && typeof data === 'object' ? data : {}) as Record<string, unknown>
  let name = ''
  if (group === DRAFT_NAMES.acord125) name = txt(d.businessName) || `${txt(d.firstName)} ${txt(d.lastName)}`.trim()
  else if (group === DRAFT_NAMES.acord130) { const v = (d.v ?? {}) as Record<string, unknown>; name = txt(v.businessName) || txt(v.inspectionContactName) }
  else if (group === DRAFT_NAMES.acord131) { const v = (d.v ?? {}) as Record<string, unknown>; name = txt(v['legal entity name']) || txt(v.name) }
  else if (group === DRAFT_NAMES.agentSignup) { const v = (d.v ?? {}) as Record<string, unknown>; name = txt(v.agency) || txt(v.name) }
  else if (group === DRAFT_NAMES.policyUpload) name = txt(d.business_name) || txt(d.name)
  return name || 'Untitled draft'
}

// ----------------------------------------------------------------- group store
function readGroup(group: string): GroupStore {
  const ls = storageOf('local')
  if (!ls) return { v: DRAFT_VERSION, activeId: '', drafts: [] }
  const raw = safe(() => ls.getItem(PREFIX + group))
  if (!raw) return { v: DRAFT_VERSION, activeId: '', drafts: [] }
  try {
    const s = JSON.parse(raw) as GroupStore
    if (!s || s.v !== DRAFT_VERSION || !Array.isArray(s.drafts)) { safe(() => ls.removeItem(PREFIX + group)); return { v: DRAFT_VERSION, activeId: '', drafts: [] } }
    const drafts = s.drafts.filter(d => d && typeof d.id === 'string' && fresh(d.updated))
    return { v: DRAFT_VERSION, activeId: typeof s.activeId === 'string' ? s.activeId : '', drafts }
  } catch { return { v: DRAFT_VERSION, activeId: '', drafts: [] } }
}
function writeGroup(group: string, store: GroupStore): boolean {
  const ls = storageOf('local')
  if (!ls) return false
  try { ls.setItem(PREFIX + group, JSON.stringify(store)); return true } catch { return false }
}
function readSharedLib(): SharedLib {
  const ls = storageOf('local')
  if (!ls) return { v: DRAFT_VERSION, entries: {} }
  const raw = safe(() => ls.getItem(SHARED_LIB_KEY))
  if (!raw) return { v: DRAFT_VERSION, entries: {} }
  try {
    const lib = JSON.parse(raw) as SharedLib
    if (!lib || lib.v !== DRAFT_VERSION || !lib.entries || typeof lib.entries !== 'object') return { v: DRAFT_VERSION, entries: {} }
    const entries: Record<string, SharedEntry> = {}
    for (const [k, e] of Object.entries(lib.entries)) if (e && fresh(e.updated) && normShared(e.shared)) entries[k] = { shared: normShared(e.shared)!, updated: e.updated }
    return { v: DRAFT_VERSION, entries }
  } catch { return { v: DRAFT_VERSION, entries: {} } }
}
function writeSharedLib(lib: SharedLib): void {
  const ls = storageOf('local')
  if (!ls) return
  try { ls.setItem(SHARED_LIB_KEY, JSON.stringify(lib)) } catch { /* storage full: shared carry-over just is not kept */ }
}

// ----------------------------------------------------------------- sensitive part (sessionStorage, per draft)
function sensKey(group: string, id: string): string { return `${SENS_PREFIX}${group}:${id}` }
function saveSensitive(group: string, id: string, data: unknown, ts: number): void {
  try {
    const ss = storageOf('session')
    if (!ss) return
    const sens: Record<string, unknown> = {}
    splitSensitive(data, sens)
    if (Object.keys(sens).length) ss.setItem(sensKey(group, id), JSON.stringify({ v: DRAFT_VERSION, ts, data: sens } satisfies Envelope))
    else ss.removeItem(sensKey(group, id))
  } catch { /* sessionStorage blocked: sensitive answers just are not kept */ }
}
function loadSensitive(group: string, id: string): unknown {
  try {
    const ss = storageOf('session')
    if (!ss) return null
    const raw = ss.getItem(sensKey(group, id))
    if (!raw) return null
    const env = JSON.parse(raw) as Envelope
    if (env && env.v === DRAFT_VERSION && fresh(env.ts)) return env.data
    safe(() => ss.removeItem(sensKey(group, id)))
    return null
  } catch { return null }
}

// ----------------------------------------------------------------- one-time migration from the old sessionStorage store
let migratedInMemory = false
/**
 * First load after the deploy: move the old sessionStorage drafts (125/126/140, 130, 131) AND the old shared store (cmga-shared-v1)
 * over to the new storage, then remove the old keys. Runs once.
 */
export function ensureMigrated(): void {
  if (migratedInMemory) return
  migratedInMemory = true
  try {
    if (typeof window === 'undefined') return
    const ls = storageOf('local')
    const ss = storageOf('session')
    if (ls && safe(() => ls.getItem(MIGRATED_FLAG))) return
    const now = Date.now()
    const legacySharedRaw = ss ? safe(() => ss.getItem(LEGACY_SHARED)) : null
    let legacyShared: SharedSnapshot | null = null
    if (legacySharedRaw) { try { legacyShared = normShared(JSON.parse(legacySharedRaw)) } catch { legacyShared = null } }
    const moved: { group: string; data: unknown; key: string }[] = []

    const raw125 = ss ? safe(() => ss.getItem(LEGACY_125)) : null
    if (raw125) {
      try {
        const r = JSON.parse(raw125) as Record<string, unknown>
        if (r && typeof r === 'object' && !Array.isArray(r)) {
          const out: Record<string, string> = {}
          for (const [k, x] of Object.entries(r)) if (typeof x === 'string') out[k] = x
          if (Object.keys(out).length) moved.push({ group: DRAFT_NAMES.acord125, data: out, key: draftCustomerKey(DRAFT_NAMES.acord125, out) })
        }
      } catch { /* malformed legacy draft: left alone */ }
    }
    const raw130 = ss ? safe(() => ss.getItem(LEGACY_130)) : null
    if (raw130) {
      try {
        const r = JSON.parse(raw130) as { v?: Record<string, unknown>; counts?: Record<string, unknown> }
        if (r && r.v && typeof r.v === 'object') {
          const v: Record<string, string> = {}
          for (const [k, x] of Object.entries(r.v)) if (typeof x === 'string' && x !== '') v[k] = x
          const c = r.counts ?? {}
          const counts = { owners: Number(c.owners) || 1, classes: Number(c.classes) || 1, prior: Number(c.prior) || 1 }
          if (Object.keys(v).length || counts.owners > 1 || counts.classes > 1 || counts.prior > 1) {
            const data = { v, counts }
            moved.push({ group: DRAFT_NAMES.acord130, data, key: draftCustomerKey(DRAFT_NAMES.acord130, data) })
          }
        }
      } catch { /* malformed */ }
    }
    const raw131 = ss ? safe(() => ss.getItem(LEGACY_131)) : null
    if (raw131) {
      try {
        const r = JSON.parse(raw131) as { v?: Record<string, unknown> }
        if (r && r.v && typeof r.v === 'object') {
          const v: Record<string, string> = {}
          for (const [k, x] of Object.entries(r.v)) if (typeof x === 'string' && x !== '') v[k] = x
          if (Object.keys(v).length) { const data = { v }; moved.push({ group: DRAFT_NAMES.acord131, data, key: draftCustomerKey(DRAFT_NAMES.acord131, data) }) }
        }
      } catch { /* malformed */ }
    }

    const lib = readSharedLib()
    for (const m of moved) {
      const store = readGroup(m.group)
      if (!store.drafts.length) {
        const rec: DraftRecord = { id: `legacy-${m.group}`, updated: now, title: draftTitle(m.group, m.data), data: m.data, shared: legacyShared ?? undefined, sharedKey: m.key || undefined }
        store.drafts.push(rec)
        store.activeId = rec.id
        writeGroup(m.group, store)
      }
      if (legacyShared && m.key) lib.entries[m.key] = { shared: { ...legacyShared }, updated: now }
    }
    if (legacyShared && Object.keys(lib.entries).length) writeSharedLib(lib)

    // Switch to the new storage: remove the old session keys once moved (only when their data was understood).
    if (ss) {
      if (raw125 && moved.some(m => m.group === DRAFT_NAMES.acord125)) safe(() => ss.removeItem(LEGACY_125))
      if (raw130 && moved.some(m => m.group === DRAFT_NAMES.acord130)) safe(() => ss.removeItem(LEGACY_130))
      if (raw131 && moved.some(m => m.group === DRAFT_NAMES.acord131)) safe(() => ss.removeItem(LEGACY_131))
      if (legacySharedRaw && legacyShared) safe(() => ss.removeItem(LEGACY_SHARED))
    }
    if (ls) { try { ls.setItem(MIGRATED_FLAG, String(now)) } catch { /* ignore */ } }
  } catch { /* never break a form */ }
}

// ----------------------------------------------------------------- public API
function resolveShared(rec: DraftRecord): SharedSnapshot | null {
  let merged = rec.shared ?? null
  if (rec.sharedKey) {
    const lib = readSharedLib()
    const e = lib.entries[rec.sharedKey]
    if (e) merged = mergeShared(merged, e.shared)
  }
  return hasShared(merged) ? merged : null
}
function hydrateRecord<T>(group: string, rec: DraftRecord): LoadedDraft<T> {
  const sens = loadSensitive(group, rec.id)
  const data = sens ? mergeSensitive(rec.data, sens) : rec.data
  return { id: rec.id, updated: rec.updated, title: rec.title, data: data as T, shared: resolveShared(rec) }
}

/** List saved drafts of a form group, newest first (title = business name, updated = last saved, active flag). */
export function listDraftMetas(group: string): DraftMeta[] {
  ensureMigrated()
  const store = readGroup(group)
  return store.drafts.slice().sort((a, b) => b.updated - a.updated).map(d => ({ id: d.id, title: d.title, updated: d.updated, active: d.id === store.activeId }))
}

/** Load the active draft of a form group (localStorage answers + this tab's sessionStorage sensitive answers merged back). */
export function loadActiveDraft<T = unknown>(group: string): LoadedDraft<T> | null {
  ensureMigrated()
  const store = readGroup(group)
  if (!store.activeId) return null
  const rec = store.drafts.find(d => d.id === store.activeId)
  if (!rec) return null
  return hydrateRecord<T>(group, rec)
}

/** Load one saved draft and make it the active one. */
export function switchToDraft<T = unknown>(group: string, id: string): LoadedDraft<T> | null {
  ensureMigrated()
  const store = readGroup(group)
  const rec = store.drafts.find(d => d.id === id)
  if (!rec) return null
  store.activeId = id
  writeGroup(group, store)
  return hydrateRecord<T>(group, rec)
}

/** Start a new, blank draft as the active one; every old draft stays untouched. Returns the new draft's id. */
export function startNewDraft(group: string): string {
  ensureMigrated()
  const store = readGroup(group)
  const id = newId()
  store.activeId = id
  writeGroup(group, store)
  return id
}

/**
 * Save the active draft (creating it if the active id is new). Sensitive keys are diverted to sessionStorage for this draft only.
 * sharedPatch (agency / owners / contact) is merged into this draft's snapshot and into the per-customer shared entry.
 */
export function saveActiveDraft(group: string, data: unknown, opts?: { sharedPatch?: Partial<SharedSnapshot> }): { id: string; ts: number; title: string } | null {
  ensureMigrated()
  const store = readGroup(group)
  const id = store.activeId || newId()
  store.activeId = id
  let rec = store.drafts.find(d => d.id === id)
  if (!rec) { rec = { id, updated: 0, title: '', data: null }; store.drafts.push(rec) }
  const now = Date.now()
  const title = draftTitle(group, data)
  const key = draftCustomerKey(group, data)
  const plain = splitSensitive(data, {})
  rec.data = plain
  rec.updated = now
  rec.title = title
  if (opts?.sharedPatch) rec.shared = mergeShared(rec.shared, opts.sharedPatch)
  if (key) rec.sharedKey = key
  const ok = writeGroup(group, store)
  saveSensitive(group, id, data, now)
  if (key) {
    const lib = readSharedLib()
    const cur = lib.entries[key]?.shared
    const next = mergeShared(cur ?? rec.shared, opts?.sharedPatch ?? null)
    if (hasShared(next)) { lib.entries[key] = { shared: next, updated: now }; writeSharedLib(lib) }
  }
  return ok ? { id, ts: now, title } : null
}

/** Remove the active draft (its saved record, its sensitive part, and optionally the per-customer shared snapshot). Old drafts of other customers stay. */
export function clearActiveDraft(group: string, opts?: { clearShared?: boolean }): void {
  ensureMigrated()
  const store = readGroup(group)
  const id = store.activeId
  if (!id) return
  const rec = store.drafts.find(d => d.id === id)
  store.drafts = store.drafts.filter(d => d.id !== id)
  store.activeId = ''
  writeGroup(group, store)
  try { const ss = storageOf('session'); if (ss) ss.removeItem(sensKey(group, id)) } catch { /* ignore */ }
  if (opts?.clearShared && rec?.sharedKey) {
    const lib = readSharedLib()
    if (lib.entries[rec.sharedKey]) { delete lib.entries[rec.sharedKey]; writeSharedLib(lib) }
  }
}

/** Forget the per-customer shared snapshot for one customer key (called after a confirmed complete send / clear). */
export function clearSharedForCustomer(key: string): void {
  if (!key) return
  ensureMigrated()
  const lib = readSharedLib()
  if (lib.entries[key]) { delete lib.entries[key]; writeSharedLib(lib) }
}

/** Look up the cross-app shared snapshot saved for a customer name key (same name only: never another customer's answers). */
export function sharedForCustomer(key: string): SharedSnapshot | null {
  if (!key) return null
  ensureMigrated()
  const e = readSharedLib().entries[key]
  return e ? { ...e.shared } : null
}

/** The customer key stored on the active draft (so a complete send can clear that customer's shared snapshot). */
export function activeDraftCustomerKey(group: string): string {
  const store = readGroup(group)
  const rec = store.drafts.find(d => d.id === store.activeId)
  return rec?.sharedKey ?? ''
}
