"use client"
// Right pane: ONE real ACORD page at a time (page switcher), host poppler PNG, with the typed answers overlaid at each PDF widget /Rect (pt, 612x792).
import React, { useEffect, useMemo, useRef, useState } from 'react'
import { PNG_PATTERN } from '@/lib/config'
import { widgetsFor, type Item } from '@/lib/overlay'
import { savePdf } from '@/lib/savePdf'
import { checkPt, drawRect, isMulti, isPolicyDate, textPt } from '@/lib/pdfStyle'

const PW = 612, PH = 792

export function AcordPane(props: {
  pages: [number, number]
  page: number
  onPage: (n: number) => void
  items: Item[]
  focusField: string
  title: string
  png?: (n: number) => string          // page picture url (default: 125/126/140 set)
  widgetsOf?: (field: string) => Item[]   // focus highlight source (default: 125/126/140 rules)
  totalPages?: number                      // pages in the source PDF (default 11)
  extra?: (page: number) => React.ReactNode  // optional controls shown above the page picture (ACORD 130 page 3 Yes/No taps)
}) {
  const { pages, page, onPage, focusField } = props
  // Live editing: tap a filled-in box on the preview, type in the edit bar. An edit is kept with the text it was made against; if the answer on the
  // left changes afterwards, the left wins (edit dropped). Edited text is what the preview shows and what Save writes into the PDF.
  const [edits, setEdits] = useState<Record<string, { base: string; text: string }>>({})
  const [sel, setSel] = useState('')
  const editRef = useRef<HTMLInputElement & HTMLTextAreaElement>(null)
  const ekey = (i: Item) => `${i.pdf}|${i.page}|${i.rect.join(',')}`
  const items = useMemo<Item[]>(() => props.items.map(i => {
    const e = i.check ? undefined : edits[ekey(i)]
    return e && e.base === (i.text ?? '') ? { ...i, text: e.text, pending: false, edited: true } : i
  }), [props.items, edits])
  const baseOf = (k: string) => props.items.find(i => ekey(i) === k)
  const selItem = sel ? items.find(i => ekey(i) === sel) : undefined
  useEffect(() => { if (sel && !selItem) setSel('') }, [sel, selItem])
  useEffect(() => { if (sel) editRef.current?.focus() }, [sel])
  const setText = (k: string, text: string) => { const b = baseOf(k); if (b) setEdits(d => ({ ...d, [k]: { base: b.text ?? '', text } })) }
  const undo = (k: string) => setEdits(d => { const n = { ...d }; delete n[k]; return n })
  const png = props.png ?? PNG_PATTERN, widgetsOf = props.widgetsOf ?? widgetsFor, totalPages = props.totalPages ?? 11
  const wrap = useRef<HTMLDivElement>(null)
  const [w, setW] = useState(560)
  const [err, setErr] = useState('')
  const [saving, setSaving] = useState<'' | 'busy' | 'ok' | 'bad'>('')
  useEffect(() => { setErr(''); setSel('') }, [page])

  useEffect(() => {
    const el = wrap.current; if (!el) return
    const ro = new ResizeObserver(() => setW(Math.max(320, Math.floor(el.clientWidth))))
    ro.observe(el); setW(Math.max(320, Math.floor(el.clientWidth)))
    return () => ro.disconnect()
  }, [])

  const k = w / PW
  const here = useMemo(() => items.filter(i => i.page === page), [items, page])
  const focusW = useMemo(() => (focusField ? widgetsOf(focusField).filter(i => i.page === page) : []), [focusField, page])
  const pill = (n: number) => {
    const c = items.filter(i => i.page === n).length
    return (
      <button key={n} type="button" className={`pg${n === page ? ' on' : ''}`} onClick={() => onPage(n)} aria-current={n === page ? 'page' : undefined}>
        <span>p{n}</span>{c > 0 && <em>{c}</em>}
      </button>
    )
  }
  const nums: number[] = []; for (let n = pages[0]; n <= pages[1]; n++) nums.push(n)
  const onSave = async () => {
    setSaving('busy')
    try { await savePdf(`${props.title.replace(/\s+/g, '-').toLowerCase()}-completed.pdf`, nums, png, items); setSaving('ok') } catch { setSaving('bad') }
  }

  return (
    <div className="pane" data-testid="acord-pane">
      <div className="pane-bar">
        <div className="pane-title">{props.title}<small> , page {page - pages[0] + 1} of {nums.length} (PDF page {page} of {totalPages})</small></div>
        <div className="pgs" role="group" aria-label="ACORD page switcher">
          <button type="button" className="nav" disabled={page <= pages[0]} onClick={() => onPage(page - 1)} aria-label="Previous page">Prev</button>
          {nums.map(pill)}
          <button type="button" className="nav" disabled={page >= pages[1]} onClick={() => onPage(page + 1)} aria-label="Next page">Next</button>
        </div>
      </div>
      <div className="savebar">
        <button type="button" className="q-btn save-pdf" data-testid="save-pdf" onClick={onSave} disabled={saving === 'busy'}>
          {saving === 'busy' ? 'Preparing your PDF...' : `Save completed ${props.title} as PDF`}
        </button>
        <span className="fine" role="status" data-testid="save-status">
          {saving === 'ok' ? 'Saved to your downloads.' : saving === 'bad' ? 'Could not build the PDF in this browser.' : 'Built in your browser. Nothing is uploaded or sent.'}
        </span>
      </div>
      <div className="editbar" data-testid="edit-bar">
        {selItem ? (() => { const k0 = ekey(selItem); const multi = isMulti(selItem); const common = { ref: editRef as never, value: selItem.text ?? '', 'aria-label': 'Edit the selected box on the form', className: 'q-input', 'data-testid': 'edit-input', onChange: (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => setText(k0, e.target.value) }
          return <>
            {multi ? <textarea {...common} rows={3} /> : <input {...common} type="text" onKeyDown={e => { if (e.key === 'Enter') setSel('') }} />}
            <button type="button" className="q-btn" onClick={() => setSel('')}>Done</button>
            {selItem.edited && <button type="button" className="q-btn alt" onClick={() => { undo(k0) }}>Undo my edit</button>}
          </> })() : <span className="fine">Tap any filled-in box on the form below to edit it. Your edits are used in the saved PDF.</span>}
      </div>
      {props.extra?.(page)}
      <div className="sheet" ref={wrap}>
        <div className="paper" style={{ width: w, height: Math.round(w * PH / PW) }}>
          <img src={png(page)} alt={`ACORD form page ${page}`} width={w} height={Math.round(w * PH / PW)} data-testid="page-img" onError={() => setErr(`page image ${page} missing`)} />
          {err && <div className="loading bad">Could not load the page: {err}</div>}
          <div className="ov">
            {focusW.map((i, n) => <div key={`f${n}`} className="hl" style={box(i.rect, k)} />)}
            {here.map((i, n) => {
              const b = box(i.check ? i.rect : drawRect(i), k)
              if (i.check) return <div key={`${i.pdf}${n}`} className={`ink chk${i.pending ? ' pending' : ''}`} style={{ ...b, fontSize: Math.max(8, checkPt(i) * k) }} data-pdf={i.pdf}>X</div>
              const multi = isMulti(i), key = ekey(i)
              return <div key={`${i.pdf}${n}`} role="button" tabIndex={0} aria-label={`Edit this box on the form: ${i.text || 'empty'}`}
                className={`ink editable${multi ? ' multi' : ''}${isPolicyDate(i.pdf) ? ' date' : ''}${i.pending ? ' pending' : ''}${i.edited ? ' edited' : ''}${key === sel ? ' sel' : ''}`}
                style={{ ...b, fontSize: textPt(i) * k }} data-pdf={i.pdf} data-testid="ink-edit"
                onClick={() => setSel(key)} onKeyDown={e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); setSel(key) } }}>{i.text}</div>
            })}
          </div>
        </div>
      </div>
    </div>
  )
}

// PDF rect (origin bottom-left, pt) -> CSS box in the pane
function box(r: number[], k: number): React.CSSProperties {
  return { left: r[0] * k, top: (PH - r[3]) * k, width: (r[2] - r[0]) * k, height: (r[3] - r[1]) * k }
}
