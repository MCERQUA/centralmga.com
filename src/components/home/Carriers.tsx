const CARRIERS = ['Progressive', 'GEICO', 'biBERK', 'Guard', 'Corgi', 'Nationwide', 'CNA Surety']

export function Carriers() {
  return (
    <section className="mg-sec" id="carriers" aria-labelledby="mg-carriers">
      <p className="kicker">Carriers</p>
      <h2 id="mg-carriers">Carriers we use.</h2>
      <p className="mg-sub">These are some of the insurance carriers we place business with. Which carrier is available depends on the risk, the line of coverage and the state, and the carrier makes the underwriting decision.</p>
      <ul className="mg-do mg-carriers">
        {CARRIERS.map(c => <li key={c}><h3>{c}</h3></li>)}
      </ul>
      <p className="mg-sub mg-after">Carrier names belong to their respective owners. Listing a carrier here does not mean it endorses this site.</p>
    </section>
  )
}
