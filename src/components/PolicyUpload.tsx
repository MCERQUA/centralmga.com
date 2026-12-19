// Policy upload box, shared by /acord-apps, /acord-125, /acord-126, /acord-130, /acord-131, /acord-140.
// A SEPARATE small form (name="policy-upload"): never nested in an ACORD form, never part of the lead payload.
// Native multipart POST to the Netlify form, then /policy-upload/thanks. The file is not read or parsed here.
// public/__forms.html must carry the same field names (Netlify form registration).
export const POLICY_FORM_NAME = 'policy-upload'

export function PolicyUpload({ route }: { route: string }) {
  const id = (k: string) => `pu-${route.replace(/\W/g, '')}-${k}`
  return (
    <aside className="pu" aria-label="Policy upload" data-testid="policy-upload">
      <p className="pu-t">Have a current policy? Upload it and we will pull the details for you.</p>
      <form name={POLICY_FORM_NAME} method="POST" action="/policy-upload/thanks" encType="multipart/form-data" data-netlify="true" data-netlify-honeypot="bot-field" className="q-form pu-form">
        <input type="hidden" name="form-name" value={POLICY_FORM_NAME} />
        <input type="hidden" name="source_page" value={route} />
        <p style={{ display: 'none' }}><label>Do not fill this out: <input name="bot-field" tabIndex={-1} autoComplete="off" /></label></p>
        <div className="q-grid">
          <div><label className="q-label" htmlFor={id('name')}>Name *</label><input id={id('name')} name="name" type="text" className="q-input" required autoComplete="name" /></div>
          <div><label className="q-label" htmlFor={id('email')}>Email *</label><input id={id('email')} name="email" type="email" className="q-input" required autoComplete="email" /></div>
          <div><label className="q-label" htmlFor={id('biz')}>Business name</label><input id={id('biz')} name="business_name" type="text" className="q-input" autoComplete="organization" /></div>
        </div>
        <div>
          <label className="q-label" htmlFor={id('file')}>Policy file *</label>
          <input id={id('file')} name="policy_file" type="file" className="q-input" required accept=".pdf,.jpg,.jpeg,.png,application/pdf,image/jpeg,image/png" />
          <p className="fine">PDF, JPG or PNG, up to 8 MB.</p>
        </div>
        <button type="submit" className="q-btn">Upload policy</button>
      </form>
    </aside>
  )
}
