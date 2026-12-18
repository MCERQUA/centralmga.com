// One place for how an overlay item is sized, shared by the on-page preview (AcordPane) and the saved PDF (savePdf), so they always agree.
export type Sized = { pdf: string; rect: number[]; text?: string }

/** Check marks (X). Was 0.95 of the box's smaller side; 0.8 is "slightly smaller". */
export const CHECK_SCALE = 0.8
export const OLD_CHECK_SCALE = 0.95

/** The policy Effective / Expiration date boxes (ACORD 125/126/140 page 1, ACORD 130 page 1, ACORD 131 umbrella start / end). */
const DATE_BOX = /^(ACORD_Policy_(Effective|Expiration)Date|Policy_(Effective|Expiration)Date_A\[0\]|Text5|Text6)$/
export const isPolicyDate = (pdf: string) => DATE_BOX.test(pdf)

/** Size in PDF points of a check mark. */
export const checkPt = (i: Sized) => Math.min(i.rect[3] - i.rect[1], i.rect[2] - i.rect[0]) * CHECK_SCALE

/** Tall boxes are wrapped, small multi-line text. Policy dates are single-line however tall their box is. */
export const isMulti = (i: Sized) => i.rect[3] - i.rect[1] > 20 && !isPolicyDate(i.pdf)

/** Size in PDF points of typed text. Policy dates were the general single-line size (<= 10 pt); they now grow to fill their box (up to 14 pt). */
export function textPt(i: Sized) {
  const hpt = i.rect[3] - i.rect[1], wpt = i.rect[2] - i.rect[0]
  if (isMulti(i)) return 7.2
  // ACORD 131 start/end rects (Text5/Text6) overlap by 82 pt on the template, so each gets only the 62 pt before the other one starts.
  if (isPolicyDate(i.pdf)) return Math.max(5, Math.min(14, hpt * 0.92, ((/^Text/.test(i.pdf) ? Math.min(wpt, 62) : wpt) - 4) / 5.1))   // 10 chars MM/DD/YYYY ~ 5.1 em in Helvetica
  return Math.max(5, Math.min(hpt * 0.72, (wpt / Math.max(1, (i.text ?? '').length)) * 1.9, 10))
}
/** The size policy dates had before this change (for the before/after report). */
export function oldTextPt(i: Sized) {
  const hpt = i.rect[3] - i.rect[1], wpt = i.rect[2] - i.rect[0]
  return hpt > 20 ? 7.2 : Math.max(5, Math.min(hpt * 0.72, (wpt / Math.max(1, (i.text ?? '').length)) * 1.9, 10))
}

/** Drawn / tappable box of an item. ACORD 131 start/end date rects overlap on the template, so each is clamped to 62 pt wide (the text never needed more). */
export const drawRect = (i: Sized) => (/^Text[56]$/.test(i.pdf) ? [i.rect[0], i.rect[1], Math.min(i.rect[2], i.rect[0] + 62), i.rect[3]] : i.rect)
