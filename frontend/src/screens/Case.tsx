import { useEffect, useMemo, useState } from 'react'
import { api, day, fix, num, sign, type CaseStudy } from '../api'
import Apart from '../parts/Apart'
import Inspector from '../parts/Inspector'
import Sculpture, { type Sheets } from '../parts/Sculpture'
import Tracks, { startAt } from '../parts/Tracks'
import Versions from '../parts/Versions'
import { useSession } from '../session'

export default function Case() {
  const { theme } = useSession()
  const [d, setD] = useState<CaseStudy | null>(null)
  const [error, setError] = useState('')
  const [at, setAt] = useState(35)
  const [pick, setPick] = useState('company_complaints_30d')
  useEffect(() => { api.caseStudy().then((x) => { setD(x); setAt(startAt(x.result)) }, (e: Error) => setError(e.message)) }, [])
  const mix = d?.result.features.find((f) => f.name === 'product_group')
  const sheets = useMemo<Sheets | null>(() => (mix ? { rows: mix.shape.rows, drift: mix.by_period, smooth: false } : null), [mix])
  if (error) return <p className="alert" role="alert">{error}</p>
  if (!d || !sheets || !mix) return <p className="wait" role="status">Opening the case study…</p>
  const r = d.result, v = (id: string) => r.versions.find((x) => x.id === id)!
  const peak = mix.shape.rows.reduce((b, row, i) => (row[3] > mix.shape.rows[b][3] ? i : b), 0)
  return (
    <article className="case">
      <header><h1>A bank model meets 2026</h1><p>150,000 complaints to US banks. A model learns until July 2023 who gets money back, then has to work in 2026.</p></header>
      <figure className="case-art"><Sculpture data={sheets} dark={theme === 'dark'} turn={-0.62} tilt={0.45} zoom={1.06} lift={-0.05} label="Complaints by product in every quarter" /><figcaption>Complaints by product, one sheet per quarter. In {r.periods[peak].label} the share about money transfers and crypto jumped to {Math.round(mix.shape.rows[peak][3] * 100)}%. A year earlier it was {Math.round(mix.shape.rows[peak - 4][3] * 100)}%.</figcaption></figure>
      <div className="prose"><h2>What happened to the model</h2><p>In training it scored {fix(r.score.past.score)}. In 2026 it scores {fix(r.score.future.score)}. Much of the blame goes to columns that count complaints: banks now get several times as many, so the numbers are far outside what the model learned.</p><p>The obvious repair is to drop all {r.plan.strict.length} drifted features. That takes the score down to {fix(v('strict').score)}, because two of them carry most of the model’s skill. The stable plan drops only the {r.plan.drop.length} it hardly needs and gets back to {fix(v('plan').score)}.</p></div>
      <div className="bench"><Tracks r={r} at={at} setAt={setAt} pick={pick} setPick={setPick}><Apart r={r} /></Tracks><Inspector f={r.features.find((f) => f.name === pick)!} r={r} at={at} /></div>
      <section aria-labelledby="c-v"><h2 id="c-v">All remedies side by side</h2><Versions r={r} /></section>
      <section aria-labelledby="c-o"><h2 id="c-o">Does it also work with other dates?</h2><p className="lead">One good result could be luck, so the same plan was tested on six other choices of dates. It helps when the model lost accuracy. When it did not, the plan changes little and can cost a little.</p>
        <div className="table-box"><table className="plain-table"><thead><tr><th scope="col">Trained until</th><th scope="col">Tested on</th><th scope="col">In training</th><th scope="col">Original</th><th scope="col">Stable plan</th><th scope="col">Difference</th><th scope="col">All drifted dropped</th></tr></thead><tbody>{d.others.map((o) => <tr key={o.train_end + o.from}><th scope="row">{day(o.train_end)}</th><td>{day(o.from)} to {day(o.to)}</td><td>{fix(o.past)}</td><td>{fix(o.all.score)}</td><td>{o.plan ? fix(o.plan.score) : 'No change'}</td><td className={o.plan && o.plan.gain_low > 0 ? 'up' : o.plan && o.plan.gain_high < 0 ? 'down' : ''}>{o.plan ? sign(o.plan.gain) : ''}</td><td>{o.strict ? fix(o.strict.score) : 'No change'}</td></tr>)}</tbody></table></div><p className="fine">AUC. Coloured differences are clear, grey ones could be chance.</p></section>
      <section className="case-two"><div><h2>Does it raise false alarms?</h2><p>We mixed up all dates, so nothing could have drifted. Then we measured every feature again.</p><div className="table-box"><table className="plain-table"><thead><tr><th scope="col">Rows then and now</th><th scope="col">Checks</th><th scope="col">Called moving</th><th scope="col">Called drifted</th></tr></thead><tbody>{d.alarms.map((a) => <tr key={a.rows}><th scope="row">{num(a.rows)}</th><td>{a.tests}</td><td>{a.moving}</td><td>{a.drifted}</td></tr>)}</tbody></table></div></div>
        <div><h2>Does it miss real drift?</h2><p>A normal feature was moved by a known amount, 200 times each with 2,000 rows.</p><div className="table-box"><table className="plain-table"><thead><tr><th scope="col">Moved by</th><th scope="col">PSI</th><th scope="col">Moving or drifted</th><th scope="col">Drifted</th></tr></thead><tbody>{d.planted.map((p) => <tr key={p.shift}><th scope="row">{p.shift} SD</th><td>{p.psi.toFixed(2)}</td><td>{Math.round(p.moving * 100)}%</td><td>{Math.round(p.drifted * 100)}%</td></tr>)}</tbody></table></div></div></section>
      <p className="fine">Data: US Consumer Financial Protection Bureau. Only columns that are known when a complaint reaches the bank are used.</p>
    </article>
  )
}
