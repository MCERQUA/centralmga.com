"use client"
// Small "Clear my answers" control for shared computers: asks the visitor to confirm before anything is cleared.
import React, { useState } from 'react'

export function ClearAnswers({ onClear, label = 'Clear my answers' }: { onClear: () => void; label?: string }) {
  const [confirm, setConfirm] = useState(false)
  if (!confirm) {
    return (
      <p className="q-clear" data-testid="clear-answers">
        <button type="button" className="q-linkbtn" data-testid="clear-answers-btn" onClick={() => setConfirm(true)}>{label}</button>
      </p>
    )
  }
  return (
    <div className="q-clear-confirm" role="group" aria-label="Confirm clearing answers" data-testid="clear-confirm">
      <span>Clear every answer on this form? This cannot be undone.</span>{' '}
      <button type="button" className="q-linkbtn danger" data-testid="clear-confirm-yes" onClick={() => { setConfirm(false); onClear() }}>Yes, clear my answers</button>{' '}
      <button type="button" className="q-linkbtn" data-testid="clear-confirm-no" onClick={() => setConfirm(false)}>Keep my answers</button>
    </div>
  )
}
