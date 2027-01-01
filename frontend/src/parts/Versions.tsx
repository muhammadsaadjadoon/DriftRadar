import { fix, pct, short, sign, unitOf, type Result, type Version } from '../api'

const ABOUT: Record<Version['id'], string> = {
  all: 'The model as it was trained', plan: 'Drifted features removed, unless the model depends on them', strict: 'Every drifted feature removed, no matter what it was worth',
  weighted: 'All features. Old rows that look like new ones count more', recent: 'All features, trained on the newest 40% of the training period', fresh: 'What is possible once new results are known',
}
/** Every remedy on the same test rows. The dot is the score, the bar its 95% range. */
export default function Versions({ r }: { r: Result }) {
  const order: Version['id'][] = ['all', 'plan', 'strict', 'weighted', 'recent', 'fresh']
  const v = order.map((id) => r.versions.find((x) => x.id === id)).filter((x): x is Version => !!x)
  const all = v.flatMap((x) => [x.low, x.high, x.past ?? x.score]), low = Math.min(...all), high = Math.max(...all), room = (high - low) * 0.06 || 0.01
  const x = (k: number) => `${((k - low + room) / (high - low + 2 * room)) * 100}%`, base = v[0].score
  const word = (k: Version) => (k.id === 'all' ? '' : k.gain_low > 0 ? 'better' : k.gain_high < 0 ? 'worse' : 'same')
  return (
    <div className="versions">
      <div className="v-head" aria-hidden><span>Version</span><span>{unitOf(r.metric)} on the test period</span><span>Score</span><span>Against the original</span><span>{r.task === 'regression' ? 'Typical error' : 'In training'}</span></div>
      <ul>{v.map((k) => (
        <li key={k.id} className={`${k.id} ${word(k)}`}>
          <div><b>{k.name}</b><small>{ABOUT[k.id]}. {k.features} {k.features === 1 ? 'feature' : 'features'}.</small></div>
          <div className="v-lane" title={`${fix(k.score)}, from ${fix(k.low)} to ${fix(k.high)}`}><em style={{ left: x(base) }} /><i style={{ left: x(k.low), width: `calc(${x(k.high)} - ${x(k.low)})` }} /><u style={{ left: x(k.score) }} /></div>
          <strong>{fix(k.score)}</strong>
          <span className="v-gain">{k.id === 'all' ? <small>Starting point</small> : <>{sign(k.gain)}<small>{word(k) === 'same' ? 'could be chance' : `clearly ${word(k)}`}</small></>}</span>
          <span>{r.task === 'regression' ? (k.error === null ? '' : short(k.error)) : k.past === null ? <small>Not measured</small> : fix(k.past)}</span>
        </li>))}</ul>
      {r.future.level !== null && <p className="fine">{r.task === 'binary' ? `In the test period ${pct(r.future.level, 1)} of the results were “${r.classes[1]}”. The original model expected ${pct(v[0].said!, 1)}${v.find((k) => k.id === 'plan') ? ` and the stable plan ${pct(v.find((k) => k.id === 'plan')!.said!, 1)}` : ''}.` : `The real average in the test period was ${short(r.future.level)}. The original model expected ${short(v[0].said!)}.`}</p>}
    </div>
  )
}
