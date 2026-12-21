import Link from 'next/link'
import { HomeHeader } from '@/components/home/HomeHeader'
import { HomeFooter } from '@/components/home/HomeFooter'
import { PolicyUploadThanks } from '@/components/PolicyUploadThanks'

export const metadata = { title: 'Thank you | Central MGA', robots: { index: false, follow: false } }

export default function Page() {
  return (
    <div className="mg">
      <PolicyUploadThanks />
      <HomeHeader />
      <main>
        <section className="mg-sec" aria-labelledby="pu-thanks-h">
          <h1 id="pu-thanks-h" className="mg-h1s">We received your policy.</h1>
          <p className="mg-sub">Thank you.</p>
          <p><Link href="/acord-apps">Back to Acord Apps</Link></p>
        </section>
      </main>
      <HomeFooter />
    </div>
  )
}
