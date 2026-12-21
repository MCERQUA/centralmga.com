"use client"
// /policy-upload/thanks is only reached after a policy-upload POST succeeded (Netlify sends a passing submit here).
// Clear the saved text answers of the policy-upload form (the active draft) on this confirmed success.
import { useEffect } from 'react'
import { clearActiveDraft, DRAFT_NAMES } from '@/lib/draftStore'

export function PolicyUploadThanks() {
  useEffect(() => { clearActiveDraft(DRAFT_NAMES.policyUpload) }, [])
  return null
}
