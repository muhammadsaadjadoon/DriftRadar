import { useEffect, useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import { api, day, fix, num, pct, sign, unitOf, type Scan } from '../api'
import { useSession } from '../session'

export default function Paper() {
  const { id = '' } = useParams()
  const { user } = useSession()
  const [s, setS] = useState<Scan | null>(null)
  const [error, setError] = useState('')
  useEffect(() => { api.scan(id).then(setS, (e: Error) => setError(e.message)) }, [id])
  if (error) return <p className="alert" role="alert">{error}</p>
  if (!s) return <p className="wait" role="status">Writing the report…</p>
  const r = s.result
  if (!r) return <p className="alert">This scan is not finished.</p>
  const u = unitOf(r.metric)
  return (
    <div className="desk"><div className="desk-bar"><Link to={`/app/monitors/${id}?view=export`} className="btn ghost">Back</Link><button className="btn" onClick={() => window.print()}>Print or save as PDF</button></div>
      <article className="sheet"><header><img src="/logo.svg" alt="" width="40" height="40" /><div><h1>{s.name}</h1><p>{s.file}, {new Date(s.created).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' })}{user && !user.guest && `, ${user.name}`}</p></div></header>
        <h2>{r.advice.title}</h2><p>{r.advice.text}</p>
        <table><tbody><tr><th>Predicts</th><td>{r.target}</td></tr><tr><th>Training</th><td>{day(r.history.from)} to {day(r.history.to)}, {num(r.history.rows)} rows</td></tr><tr><th>Test</th><td>{day(r.future.from)} to {day(r.future.to)}, {num(r.future.rows)} rows</td></tr>
          <tr><th>{u} in training</th><td>{fix(r.score.past.score)} ({fix(r.score.past.low)} to {fix(r.score.past.high)})</td></tr><tr><th>{u} in the test period</th><td>{fix(r.score.future.score)} ({fix(r.score.future.low)} to {fix(r.score.future.high)})</td></tr><tr><th>Difference</th><td>{sign(r.score.change)} ({sign(r.score.low)} to {sign(r.score.high)})</td></tr><tr><th>Old against new rows</th><td>AUC {r.apart.auc.toFixed(2)}, where 0.5 means no difference</td></tr></tbody></table>
        <h2>Features</h2><table><thead><tr><th>Feature</th><th>PSI</th><th>Weight</th><th>Plan</th><th>Reason</th></tr></thead><tbody>{r.features.map((f) => <tr key={f.name}><th>{f.name}</th><td>{f.psi >= 9.9 ? '10+' : f.psi.toFixed(2)}</td><td>{pct(f.importance)}</td><td>{f.action}</td><td>{f.reason}</td></tr>)}</tbody></table>
        <h2>Remedies on the test period</h2><table><thead><tr><th>Version</th><th>Features</th><th>{u}</th><th>Against the original</th></tr></thead><tbody>{r.versions.map((v) => <tr key={v.id}><th>{v.name}</th><td>{v.features}</td><td>{fix(v.score)} ({fix(v.low)} to {fix(v.high)})</td><td>{v.id === 'all' ? '' : `${sign(v.gain)} (${sign(v.gain_low)} to ${sign(v.gain_high)})`}</td></tr>)}</tbody></table>
        <h2>How it was done</h2><p>Gradient boosted trees with the same settings in every version, at most 40,000 rows to train and 30,000 to test. Drift is measured with the population stability index: below 0.1 is stable, above 0.25 has drifted. The plan drops drifted features that carry less than 5% of the model’s skill and does not use any result from the test period. Ranges come from 200 bootstrap rounds and do not include the luck of training a model once.</p></article></div>
  )
}
