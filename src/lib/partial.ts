// Partial submissions (host mail 131 + 132): a visitor can press send with a half-filled form and we still receive it.
// Only a name plus a phone number OR an email is needed to reach them; every other field is optional to send.
// Missing answers are reported in _info_missing_fields; nothing is guessed or defaulted (blank stays blank).
export const STATUS_FIELD = '_info_submission_status'
export const MISSING_FIELD = '_info_missing_fields'
export type SubmissionStatus = 'partial' | 'complete'

export const PARTIAL_MESSAGE = 'Sent what you have. Your answers are still here: you can keep filling them in and send again when the form is complete.'

export function isBlankValue(x: string | undefined | null): boolean {
  return (x ?? '').trim() === ''
}

/** Split a validator error map into missing (the field holds no answer) and invalid (a typed value failed its format check). */
export function splitErrors(errors: Record<string, string>, valueOf: (key: string) => string | undefined): { missing: string[]; invalid: string[] } {
  const missing: string[] = []
  const invalid: string[] = []
  for (const k of Object.keys(errors)) {
    if (isBlankValue(valueOf(k))) missing.push(k)
    else invalid.push(k)
  }
  return { missing, invalid }
}

/** The two payload fields added to every submission. Missing field labels are joined with "; " (labels can contain commas). */
export function statusFields(mode: SubmissionStatus, missingLabels: string[]): Record<string, string> {
  return { [STATUS_FIELD]: mode, [MISSING_FIELD]: mode === 'partial' ? missingLabels.join('; ') : '' }
}
