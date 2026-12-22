// Shared form draft store for centralmga.com (host mail 131 + 132 + 133).
// One helper, one version number (DRAFT_VERSION), a 30-day expiry, and SEVERAL drafts per form (staff work on more than one customer).
//  - Ordinary answers live in localStorage, so drafts survive refresh, tab close and browser restart.
//  - Sensitive answers (FEIN, dates of birth) live in sessionStorage ONLY, keyed by draft: they survive a refresh, never touch disk, are gone when the tab closes.
//  - Each draft carries its own cross-app "shared" snapshot (agency information, owners, contact) keyed by customer name, so one customer's
//    answers never pre-fill another customer's application.
//  - The active draft id is PER TAB (sessionStorage, pin-on-first-read): two tabs can work two customers at once without saving over each other.
//  - Old sessionStorage drafts AND the old shared store (cmga-shared-v1) are moved over once on the first load after the deploy (ensureMigrated),
//    and a separate one-time pass (sanitizeStoredSensitive) strips sensitive keys that earlier builds had already written to localStorage.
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
// Per-tab active draft id (sessionStorage): two tabs on one form keep their own active draft.
const TAB_PREFIX = 'cmga-draft-v3-tab:'
// Per-tab FRESH pin (sessionStorage): the pin was decided at load (or by "Start a new one") and its record does not
// exist YET — its first save CREATES the record under the pinned id. A pin without the marker whose record is gone
// is DEAD (another tab completed or removed that draft): its save gets a NEW id, never store.activeId.
const TABFRESH_PREFIX = 'cmga-draft-v3-tabnew:'
// One-time flag for sanitizeStoredSensitive (separate from MIGRATED_FLAG: browsers that already migrated still need the strip).
const SANITIZED_FLAG = 'cmga-draft-v3:sanitized'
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
export type LoadedDraft<T = unknown> = { id: string; updated: number; title: string; data: T; shared: SharedSnapshot | null; cleared: string[] }
type DraftRecord = { id: string; updated: number; title: string; data: unknown; shared?: SharedSnapshot; sharedKey?: string; cleared?: string[] }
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
/** Merge `add` under `existing` where the EXISTING envelope wins for keys it already has and `add` only fills the rest (same nesting). */
function mergeKeepExisting(existing: unknown, add: unknown): unknown {
  const eIsObj = !!existing && typeof existing === 'object' && !Array.isArray(existing)
  const aIsObj = !!add && typeof add === 'object' && !Array.isArray(add)
  if (!eIsObj || !aIsObj) return existing !== undefined && existing !== null ? existing : add
  const out: Record<string, unknown> = { ...(add as Record<string, unknown>) }
  for (const [k, val] of Object.entries(existing as Record<string, unknown>)) {
    if (val && typeof val === 'object' && !Array.isArray(val) && out[k] && typeof out[k] === 'object' && !Array.isArray(out[k])) out[k] = mergeKeepExisting(val, out[k])
    else out[k] = val
  }
  return out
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

// ----------------------------------------------------------------- per-tab active draft id (sessionStorage)
// The GroupStore's single activeId made two tabs save over each other. Each tab now pins its own active draft id in
// sessionStorage; store.activeId stays as the last-saved fallback for a brand-new tab. sessionStorage blocked = old single-id behavior.
function readTabId(group: string): string {
  const ss = storageOf('session')
  if (!ss) return ''
  const v = safe(() => ss.getItem(TAB_PREFIX + group))
  return typeof v === 'string' ? v : ''
}
function writeTabId(group: string, id: string): void {
  const ss = storageOf('session')
  if (!ss || !id) return
  safe(() => ss.setItem(TAB_PREFIX + group, id))
}
function clearTabId(group: string): void {
  const ss = storageOf('session')
  if (!ss) return
  safe(() => ss.removeItem(TAB_PREFIX + group))
}
function markTabFresh(group: string): void {
  const ss = storageOf('session')
  if (!ss) return
  safe(() => ss.setItem(TABFRESH_PREFIX + group, '1'))
}
function isTabFresh(group: string): boolean {
  const ss = storageOf('session')
  if (!ss) return false
  return safe(() => ss.getItem(TABFRESH_PREFIX + group)) === '1'
}
function clearTabFresh(group: string): void {
  const ss = storageOf('session')
  if (!ss) return
  safe(() => ss.removeItem(TABFRESH_PREFIX + group))
}
/** This tab's active draft id: the tab's pin when it has one, otherwise the store-wide last-saved id. */
function resolveActiveId(group: string, store: GroupStore): string {
  return readTabId(group) || store.activeId
}

// ----------------------------------------------------------------- duplicate-tab liveness (host mail 008, round 2; fresh-tab reload host 019, round 3)
// The per-tab id lives in sessionStorage, which is COPY-ON-DUPLICATE: a duplicated tab is indistinguishable from a
// reload by storage alone, so the copy pinned the SOURCE's id and both tabs wrote one record. A live document now
// holds a Web Lock per (group, tab id): a tab that loads and finds its id HELD concludes DUPLICATE — it KEEPS the
// inherited id (so a reload before typing still finds the copied record) and its FIRST SAVE forks to a new id
// (forkOnSave, copy-on-write; host 019 round 3); a plain reload releases the lock when the old document dies, so
// the reloaded tab sees FREE and keeps its id (a copy of a DEAD tab also sees FREE and adopts, as it should).
// Where Web Locks are unavailable, the same question is decided by a localStorage heartbeat hint (tab id +
// timestamp, refreshed every LIVE_BEAT_MS, stamped closed on pagehide).
const LIVE_PREFIX = 'cmga-draft-v3-tablive:'
const LIVE_BEAT_MS = 3000
const LIVE_STALE_MS = 9000 // no beat for this long = no live writer document
const LIVE_CLOSE_TTL_MS = 30000 // a close stamp this fresh means the previous holder just left (reload / closed tab)
type LockManagerLike = { request: (name: string, opts: { ifAvailable: boolean }, cb: (lock: unknown) => Promise<void> | void) => Promise<void> }
type LiveHint = { id: string; ts: number; closedTs?: number }
const heldTabLocks = new Set<string>() // lock names THIS document holds: its own ids are never "another live document"
const liveBeats = new Map<string, ReturnType<typeof setInterval>>() // one heartbeat per group per document
let liveListenersBound = false
function lockManager(): LockManagerLike | null {
  try {
    const n = typeof navigator !== 'undefined' ? (navigator as unknown as { locks?: LockManagerLike | null }).locks : undefined
    return n && typeof n.request === 'function' ? n : null
  } catch { return null }
}
function lockNameOf(group: string, id: string): string { return `cmga-draft-v3-tablock:${group}:${id}` }
function readLiveHint(group: string): LiveHint | null {
  const ls = storageOf('local')
  if (!ls) return null
  try {
    const h = JSON.parse(ls.getItem(LIVE_PREFIX + group) || 'null') as LiveHint | null
    return h && typeof h.id === 'string' && typeof h.ts === 'number' ? h : null
  } catch { return null }
}
function writeLiveHint(group: string, id: string): void {
  const ls = storageOf('local')
  if (!ls || !id) return
  try { ls.setItem(LIVE_PREFIX + group, JSON.stringify({ id, ts: Date.now() } satisfies LiveHint)) } catch { /* storage full: the hint is best-effort */ }
}
function bindLiveListeners(): void {
  if (liveListenersBound || typeof window === 'undefined') return
  liveListenersBound = true
  window.addEventListener('pagehide', () => {
    for (const group of Array.from(liveBeats.keys())) {
      const id = readTabId(group)
      const h = readLiveHint(group)
      const ls = storageOf('local')
      if (id && h && h.id === id && ls) {
        try { ls.setItem(LIVE_PREFIX + group, JSON.stringify({ id, ts: h.ts, closedTs: Date.now() } satisfies LiveHint)) } catch { /* ignore */ }
      }
    }
  })
  window.addEventListener('pageshow', (e) => {
    // bfcache restore: the document was frozen and its locks were released - re-arm heartbeat and locks.
    if (!(e as PageTransitionEvent).persisted) return
    for (const group of Array.from(liveBeats.keys())) { const id = readTabId(group); if (id) ensureLive(group, id) }
  })
}
/** Hold THIS document's claim on (group, id): the Web Lock when available, and always the heartbeat hint. Fire-and-forget. */
function ensureLive(group: string, id: string): void {
  if (typeof window === 'undefined' || !id) return
  bindLiveListeners()
  const name = lockNameOf(group, id)
  const locks = lockManager()
  if (locks && !heldTabLocks.has(name)) {
    try {
      void locks.request(name, { ifAvailable: true }, (lock) => {
        if (!lock) return // held elsewhere; the verdict path already handled that case
        heldTabLocks.add(name)
        return new Promise<void>(() => { /* hold until this document dies */ })
      }).catch(() => { /* lock API misbehaving: the hint still covers future loads */ })
    } catch { /* ignore */ }
  }
  writeLiveHint(group, id)
  if (!liveBeats.has(group)) liveBeats.set(group, setInterval(() => { const cur = readTabId(group); if (cur) writeLiveHint(group, cur) }, LIVE_BEAT_MS))
}
/** TRUE when ANOTHER live document is still running this tab id (the source of a duplicated tab); FALSE on a
 *  plain reload (this tab's own previous document released it) or when the previous holder is gone. Never throws. */
async function idClaimedByOtherDocument(group: string, id: string): Promise<boolean> {
  const name = lockNameOf(group, id)
  if (heldTabLocks.has(name)) return false // our own id from an earlier load in THIS document
  const locks = lockManager()
  if (locks) {
    return new Promise<boolean>((resolve) => {
      let done = false
      const finish = (v: boolean) => { if (!done) { done = true; resolve(v) } }
      try {
        locks.request(name, { ifAvailable: true }, (lock) => {
          if (!lock) { finish(true); return } // HELD elsewhere: another live document still runs this id
          heldTabLocks.add(name) // FREE: a reload or a copy of a dead tab - we hold it from here on
          finish(false)
          return new Promise<void>(() => { /* hold until this document dies */ })
        }).catch(() => finish(false)) // fail open (adopt): never break a load on a lock error
      } catch { finish(false) }
    })
  }
  // Fallback: localStorage heartbeat hint (Web Locks unavailable: older Safari and friends).
  const h = readLiveHint(group)
  if (!h || h.id !== id) return false
  const now = Date.now()
  if (typeof h.closedTs === 'number' && now - h.closedTs >= -60000 && now - h.closedTs <= LIVE_CLOSE_TTL_MS) return false // the previous holder left: reload or a closed tab
  if (now - h.ts > LIVE_STALE_MS || now - h.ts < -60000) return false // no fresh heartbeat: no live writer
  return true // a fresh heartbeat with no close stamp: a live document still runs this id
}
// Groups this document opened as a DUPLICATED tab and has not saved into yet: value = the inherited draft id
// (still this tab's pin). Consumed by this tab's FIRST saveActiveDraft (the copy-on-write fork), and by
// startNewDraft / switchToDraft / clearActiveDraft, where the tab stops using the inherited id on purpose.
// Per-DOCUMENT memory on purpose: every load re-decides it from liveness, so a copy that reloads after the
// source died adopts the record instead of forking, exactly like a plain reload would.
const forkOnSave = new Map<string, string>()
/**
 * Decide THIS tab's identity for a form group BEFORE loadActiveDraft runs (the draft components call it at load).
 * A brand-new tab (no sessionStorage pin) returns immediately: loadActiveDraft's adopt/mint decides as before.
 * A copied pin whose id is still claimed by a live document (a DUPLICATED tab) KEEPS the inherited id and arms
 * the copy-on-write fork (forkOnSave): the tab opens with the draft it copied, keeps those answers across a
 * reload before its first save, and its FIRST SAVE creates its own record. A copied pin nobody claims (a plain
 * reload, or a copy of a dead tab) keeps the id with no fork armed. Never throws; on any error it behaves as
 * before the fix (worst case: the pre-round-2 behavior).
 */
export async function resolveTabIdentity(group: string): Promise<void> {
  if (typeof window === 'undefined' || typeof navigator === 'undefined') return
  try { ensureMigrated() } catch { /* never break a form */ }
  bindLiveListeners()
  const copied = readTabId(group)
  if (!copied) return
  let live = false
  try { live = await idClaimedByOtherDocument(group, copied) } catch { live = false }
  if (!live) { ensureLive(group, copied); return } // plain reload (or a copy of a dead tab): keep the id
  // DUPLICATED TAB (host 019 A3/A4): KEEP the inherited id — minting here re-pinned the copy to a brand-new id
  // with NO record under it, so a copy that reloaded before typing came back EMPTY on the pages that save
  // nothing until a real edit (130/131/agents/policy-upload). The fork to this tab's own record happens
  // copy-on-write at ITS FIRST SAVE (forkOnSave in saveActiveDraft), never at load: a reload before typing
  // still finds the copied record, and the first edit still lands in the copy's own record (A5).
  clearTabFresh(group) // the copied marker described the SOURCE's pin, not ours
  forkOnSave.set(group, copied)
  ensureLive(group, copied)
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

// ----------------------------------------------------------------- one-time strip of sensitive keys already in localStorage
let sanitizedInMemory = false
/**
 * Earlier builds (and the pre-fix legacy move) wrote FEIN / dates of birth straight into localStorage records. This pass runs once,
 * BEFORE any of the store API does anything, and moves those keys into the draft's sessionStorage envelope: the record keeps its plain
 * part, sensitive values merge into the EXISTING envelope (a key the envelope already has wins; the stripped values only fill the rest).
 * It has its OWN once-flag: browsers that already migrated have MIGRATED_FLAG set, so ensureMigrated alone would skip them.
 * Records with no sensitive keys are not rewritten, and expired records are not dropped here (this is a strip, not a cleanup).
 * sessionStorage unavailable: the pass waits for a load where it works, so the values are moved rather than destroyed.
 */
function sanitizeStoredSensitive(): void {
  const ls = storageOf('local')
  const ss = storageOf('session')
  if (!ls || !ss) return
  if (safe(() => ls.getItem(SANITIZED_FLAG))) return
  try {
    for (const group of Object.values(DRAFT_NAMES)) {
      const raw = safe(() => ls.getItem(PREFIX + group))
      if (!raw) continue
      let s: GroupStore | null = null
      try { s = JSON.parse(raw) as GroupStore } catch { continue }
      if (!s || s.v !== DRAFT_VERSION || !Array.isArray(s.drafts)) continue
      let changed = false
      for (const rec of s.drafts) {
        if (!rec || typeof rec.id !== 'string') continue
        const sens: Record<string, unknown> = {}
        const plain = splitSensitive(rec.data, sens)
        if (!Object.keys(sens).length) continue
        rec.data = plain
        changed = true
        mergeIntoSensEnvelope(group, rec.id, sens, typeof rec.updated === 'number' ? rec.updated : Date.now())
      }
      if (changed) { try { ls.setItem(PREFIX + group, JSON.stringify(s)) } catch { /* storage full: retried on the next load */ } }
    }
    try { ls.setItem(SANITIZED_FLAG, String(Date.now())) } catch { /* ignore: retried on the next load */ }
  } catch { /* never break a form */ }
}
/** Merge stripped keys into a draft's existing sessionStorage envelope (existing keys win), creating the envelope when there is none. */
function mergeIntoSensEnvelope(group: string, id: string, add: Record<string, unknown>, fallbackTs: number): void {
  try {
    const ss = storageOf('session')
    if (!ss) return
    const key = sensKey(group, id)
    let data: unknown = null
    let ts = fallbackTs
    const raw = safe(() => ss.getItem(key))
    if (raw) {
      try {
        const e = JSON.parse(raw) as Envelope
        if (e && e.v === DRAFT_VERSION && typeof e.ts === 'number') { data = e.data; ts = e.ts }
      } catch { data = null }
    }
    const merged = data ? mergeKeepExisting(data, add) : add
    ss.setItem(key, JSON.stringify({ v: DRAFT_VERSION, ts, data: merged } satisfies Envelope))
  } catch { /* sessionStorage blocked: the strip pass skips this load entirely */ }
}

// ----------------------------------------------------------------- one-time migration from the old sessionStorage store
let migratedInMemory = false
/**
 * First load after the deploy: move the old sessionStorage drafts (125/126/140, 130, 131) AND the old shared store (cmga-shared-v1)
 * over to the new storage, then remove the old keys. Runs once.
 */
export function ensureMigrated(): void {
  if (!sanitizedInMemory) { sanitizedInMemory = true; sanitizeStoredSensitive() }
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
        // The legacy record may hold FEIN / dates of birth: sensitive keys go to sessionStorage for this draft, the record keeps the plain part only.
        saveSensitive(m.group, `legacy-${m.group}`, m.data, now)
        const rec: DraftRecord = { id: `legacy-${m.group}`, updated: now, title: draftTitle(m.group, m.data), data: splitSensitive(m.data, {}), shared: legacyShared ?? undefined, sharedKey: m.key || undefined }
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
  return { id: rec.id, updated: rec.updated, title: rec.title, data: data as T, shared: resolveShared(rec), cleared: rec.cleared ?? [] }
}

/** List saved drafts of a form group, newest first (title = business name, updated = last saved, active flag by THIS tab's active draft). */
export function listDraftMetas(group: string): DraftMeta[] {
  ensureMigrated()
  const store = readGroup(group)
  const activeId = resolveActiveId(group, store)
  return store.drafts.slice().sort((a, b) => b.updated - a.updated).map(d => ({ id: d.id, title: d.title, updated: d.updated, active: d.id === activeId }))
}

/** Load the active draft of a form group for THIS tab (localStorage answers + this tab's sessionStorage sensitive answers merged back).
 *  The tab's draft id is decided ONCE, at load: a draft that already exists is ADOPTED and pinned (a customer who closed
 *  the browser gets the way back to the draft); with nothing to adopt the tab mints its OWN new id and pins it, so its
 *  first save can never land in another tab's draft. A save never adopts store.activeId. A DUPLICATED tab (resolveTabIdentity
 *  said "duplicate") keeps the INHERITED id, so it opens with — and reloads back to — the copied record; its saves fork to
 *  the tab's own record at the first save (saveActiveDraft). */
export function loadActiveDraft<T = unknown>(group: string): LoadedDraft<T> | null {
  ensureMigrated()
  const store = readGroup(group)
  let id = readTabId(group)
  if (!id) {
    const cand = store.activeId
    if (cand && store.drafts.some(d => d.id === cand)) {
      id = cand
      writeTabId(group, id)
      ensureLive(group, id)
      clearTabFresh(group)
    } else {
      id = newId()
      writeTabId(group, id)
      ensureLive(group, id)
      markTabFresh(group)
      return null
    }
  } else if (store.drafts.some(d => d.id === id)) {
    ensureLive(group, id) // reload: re-acquire the lock + hint the previous document released
    clearTabFresh(group) // the pinned record exists: this pin is no longer "fresh"
  } else {
    ensureLive(group, id) // a fresh pin reloaded before its first save: hold the claim anyway
  }
  const rec = store.drafts.find(d => d.id === id)
  if (!rec) return null
  return hydrateRecord<T>(group, rec)
}

/** Load one saved draft and make it the active one (pinned to THIS tab). */
export function switchToDraft<T = unknown>(group: string, id: string): LoadedDraft<T> | null {
  ensureMigrated()
  const store = readGroup(group)
  const rec = store.drafts.find(d => d.id === id)
  if (!rec) return null
  forkOnSave.delete(group) // an explicit "Continue" click is the user's own choice of draft (sharing by explicit action stays)
  store.activeId = id
  writeGroup(group, store)
  writeTabId(group, id)
  ensureLive(group, id) // hold this document's claim on the newly pinned id
  clearTabFresh(group)
  return hydrateRecord<T>(group, rec)
}

/** Start a new, blank draft as the active one (pinned to THIS tab); every old draft stays untouched. Returns the new draft's id. */
export function startNewDraft(group: string): string {
  ensureMigrated()
  forkOnSave.delete(group) // an explicit "Start a new one" ends the copy-on-write state: this tab owns its new draft
  const store = readGroup(group)
  const id = newId()
  store.activeId = id
  writeGroup(group, store)
  writeTabId(group, id)
  ensureLive(group, id) // hold this document's claim on the newly pinned id
  markTabFresh(group) // no record yet: this tab's first save creates its own draft under this id
  return id
}

/**
 * Save the active draft (creating it if the active id is new). Sensitive keys are diverted to sessionStorage for this draft only.
 * sharedPatch (agency / owners / contact) is merged into this draft's snapshot and into the per-customer shared entry.
 * `cleared` replaces THIS draft's list of keys the user emptied (host 021 B5): emptied answers are dropped from the saved
 * data, so the per-customer shared snapshot would refill them on the next load. The list lives on the draft record, so
 * THIS form remembers the emptying while a NEW draft for the same customer still prefills from the shared snapshot.
 */
export function saveActiveDraft(group: string, data: unknown, opts?: { sharedPatch?: Partial<SharedSnapshot>; cleared?: string[] }): { id: string; ts: number; title: string } | null {
  ensureMigrated()
  const store = readGroup(group)
  // Copy-on-write fork (host 019 A3/A4): a tab that opened as a DUPLICATE of another live tab's draft shares the
  // inherited pin until ITS FIRST SAVE. That save forks to a new id here, so the copy's answers land in its own
  // record and neither tab can overwrite the other (A5); the inherited record keeps the source's answers.
  if (forkOnSave.has(group)) {
    forkOnSave.delete(group)
    writeTabId(group, newId())
    markTabFresh(group) // the forked id has no record yet: this save creates it
  }
  // This tab's pin wins. A pin whose record was already removed (another tab sharing the pin completed it) is DEAD:
  // it gets a NEW id here, never store.activeId. A FRESH pin (decided at load / by "Start a new one", no record yet)
  // creates its own record under the pinned id. With no pin at all this tab starts its own new draft — a save never
  // adopts store.activeId. (sessionStorage unavailable: no pin can exist, so the old single-id behavior is kept.)
  let id = readTabId(group)
  if (id && !store.drafts.some(d => d.id === id) && !isTabFresh(group)) id = ''
  if (!id) id = storageOf('session') ? newId() : (store.activeId || newId())
  writeTabId(group, id)
  ensureLive(group, id) // hold this document's claim on the id it saves into (a future duplicate must fork)
  store.activeId = id
  let rec = store.drafts.find(d => d.id === id)
  if (!rec) { rec = { id, updated: 0, title: '', data: null }; store.drafts.push(rec) }
  clearTabFresh(group) // the record now exists under this tab's pin
  const now = Date.now()
  const title = draftTitle(group, data)
  const key = draftCustomerKey(group, data)
  const oldKey = rec.sharedKey
  const plain = splitSensitive(data, {})
  rec.data = plain
  rec.updated = now
  rec.title = title
  if (opts?.sharedPatch) rec.shared = mergeShared(rec.shared, opts.sharedPatch)
  if (opts && Array.isArray(opts.cleared)) {
    const cleared = [...new Set(opts.cleared.filter(k => typeof k === 'string' && k !== ''))]
    if (cleared.length) rec.cleared = cleared
    else delete rec.cleared
  }
  if (key) rec.sharedKey = key
  const ok = writeGroup(group, store)
  saveSensitive(group, id, data, now)
  if (key) {
    const lib = readSharedLib()
    // The customer key changed (a rename, or a business name grown one keystroke at a time): carry the old per-customer snapshot
    // over to the new key first, then drop the old entry once no OTHER draft record still points at it, so prefix spam cleans itself.
    if (oldKey && oldKey !== key && lib.entries[oldKey]) {
      lib.entries[key] = { shared: mergeShared(lib.entries[key]?.shared, lib.entries[oldKey].shared), updated: now }
    }
    const cur = lib.entries[key]?.shared
    const next = mergeShared(cur ?? rec.shared, opts?.sharedPatch ?? null)
    if (hasShared(next)) { lib.entries[key] = { shared: next, updated: now } }
    if (oldKey && oldKey !== key && lib.entries[oldKey]) {
      let referenced = false
      for (const g of Object.values(DRAFT_NAMES)) {
        if (readGroup(g).drafts.some(d => d.id !== id && d.sharedKey === oldKey)) { referenced = true; break }
      }
      if (!referenced) delete lib.entries[oldKey]
    }
    if (Object.keys(lib.entries).length) writeSharedLib(lib)
  }
  return ok ? { id, ts: now, title } : null
}

/** Remove THIS tab's active draft (its saved record, its sensitive part, and optionally the per-customer shared snapshot).
 *  The store-wide active id is blanked only when it pointed at the same draft, so completing a send in one tab cannot clear another tab's draft. */
export function clearActiveDraft(group: string, opts?: { clearShared?: boolean }): void {
  ensureMigrated()
  // Copy-on-write guard (host 019 round 3): a duplicated tab that has NOT saved yet still pins the INHERITED
  // id. Clearing now must not delete the SOURCE's record (round 2 could never: the copy had its own fresh pin
  // with no record, so the !rec && isTabFresh guard below returned early). Detach this tab instead: drop the
  // fork state and the tab's pin; the inherited record, its sensitive part and its shared entry stay untouched.
  if (forkOnSave.has(group)) {
    forkOnSave.delete(group)
    clearTabId(group)
    clearTabFresh(group)
    return
  }
  const store = readGroup(group)
  const id = resolveActiveId(group, store)
  if (!id) return
  const rec = store.drafts.find(d => d.id === id)
  if (!rec && isTabFresh(group)) return // this tab's own not-yet-saved id: nothing to clear, keep the tab's decided id
  store.drafts = store.drafts.filter(d => d.id !== id)
  if (store.activeId === id) store.activeId = ''
  writeGroup(group, store)
  clearTabId(group)
  clearTabFresh(group)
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

/** This tab's active draft id (the id a save here would write into): tags cross-tab broadcasts so a rename in one
 *  tab can be told from a rename in another tab's customer (SplitApp's name channel takes it only for the same draft). */
export function activeDraftId(group: string): string {
  ensureMigrated()
  const store = readGroup(group)
  return resolveActiveId(group, store)
}

/** The customer key stored on THIS tab's active draft (so a complete send can clear that customer's shared snapshot). */
export function activeDraftCustomerKey(group: string): string {
  if (forkOnSave.has(group)) return '' // a duplicated tab that has not forked yet owns no customer: never clear the inherited one
  const store = readGroup(group)
  const rec = store.drafts.find(d => d.id === resolveActiveId(group, store))
  return rec?.sharedKey ?? ''
}
