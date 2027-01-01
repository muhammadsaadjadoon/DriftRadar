import { useMemo, useState } from 'react'
import { learned, truth, world } from '../parts/world'

const W = 760, TOP = 250, LOW = 340, X = (x: number) => ((x + 4) / 8) * W, Y = (y: number) => 20 + (1 - y) * (TOP - 30)
const line = (g: number[], f: (x: number, i: number) => number) => g.map((x, i) => `${i ? 'L' : 'M'}${X(x).toFixed(1)} ${f(x, i).toFixed(1)}`).join('')

function World() {
  const [move, setMove] = useState(1.6)
  const [rule, setRule] = useState(0)
  const w = useMemo(() => world(move, rule), [move, rule])
  const gap = `${line(w.grid, (x) => Y(truth(x, rule)))}${[...w.grid].reverse().map((x) => `L${X(x).toFixed(1)} ${Y(learned(x)).toFixed(1)}`).join('')}Z`
  const hit = w.after > w.before + 0.03, seen = w.psi >= 0.25
  return (
    <div className="world"><svg viewBox={`0 0 ${W} ${LOW + 8}`} role="img" aria-label="What the model learned, what is true now, and where the rows are">
      <defs><clipPath id="w-c"><rect x="0" y="0" width={W} height={TOP} /></clipPath></defs>
      <g clipPath="url(#w-c)"><path d={gap} className="w-gap" /><path d={line(w.grid, (x) => Y(truth(x, rule)))} className="w-true" /><path d={line(w.grid, (x) => Y(learned(x)))} className="w-model" /></g>
      <path d={`${line(w.grid, (_, i) => LOW - w.then[i] * 150)}L${W} ${LOW}L0 ${LOW}Z`} className="w-then" /><path d={`${line(w.grid, (_, i) => LOW - w.now[i] * 150)}L${W} ${LOW}L0 ${LOW}Z`} className="w-now" /><line x1="0" x2={W} y1={LOW} y2={LOW} className="floor" /></svg>
      <div className="world-side"><ul className="key"><li className="k-model">What the model learned</li><li className="k-true">What is true now</li><li className="then">Rows in training</li><li className="now">Rows now</li></ul>
        <label>The rows move<input type="range" min={0} max={3} step={0.05} value={move} onChange={(e) => setMove(+e.target.value)} /></label><label>The rules change<input type="range" min={0} max={1} step={0.02} value={rule} onChange={(e) => setRule(+e.target.value)} /></label>
        <dl aria-live="polite"><div><dt>Average miss</dt><dd className={hit ? 'hot' : ''}>{w.after.toFixed(2)}</dd><small>{w.before.toFixed(2)} in training</small></div><div><dt>PSI of the feature</dt><dd className={seen ? 'hot' : ''}>{w.psi > 9.9 ? '10+' : w.psi.toFixed(2)}</dd><small>{seen ? 'Drifted' : w.psi >= 0.1 ? 'Moving' : 'Stable'}</small></div></dl>
        <p>{rule > 0.25 && !seen ? 'The model is wrong, and the feature looks perfectly stable. Only new results can show this.' : rule > 0.25 ? 'The rows moved and the rules changed. Dropping features will not be enough here.' : seen && hit ? 'The rows moved to a place the model never learned. There it can only guess.' : seen ? 'The rows moved, but the model still knows this area. Drift alone is not a problem.' : 'The world still looks like the training period.'}</p></div></div>
  )
}

const TERMS = [
  ['PSI', 'Population stability index. It compares the share of rows in each group of a feature, then and now. Below 0.1 is stable and above 0.25 has drifted. DriftRadar takes off what pure chance would give, and expects a few new names in columns such as “company”.'],
  ['Inside training', 'The same number between the older and the newer half of the training period. Some features always move, like temperature over a year. If they moved as much before, the model has seen it.'],
  ['Weight', 'What the score loses when the feature is shuffled, measured on training rows the model did not see.'],
  ['Stable plan', 'Drop a feature if it drifted and carries less than 5% of the skill. Keep and watch it if it carries more. The plan never looks at results from the test period, so the test stays fair.'],
  ['In training', 'The training period is cut into five parts. Each part is scored by a model that was trained on the other four.'],
  ['95% range', 'The test rows are drawn again 200 times. A difference counts as clear when the range does not include zero.'],
]
export default function Guide() {
  return (
    <div className="guide"><div className="title"><div><h1>Two ways a model goes wrong</h1><p>Move the sliders. The first is visible in the features. The second is not.</p></div></div><World />
      <section aria-labelledby="g-t"><h2 id="g-t">What the numbers mean</h2><dl className="terms">{TERMS.map(([a, b]) => <div key={a}><dt>{a}</dt><dd>{b}</dd></div>)}</dl></section>
      <section aria-labelledby="g-r"><h2 id="g-r">The remedies</h2><dl className="terms">{[['Stable plan', 'When unneeded features moved far away. Costs nothing and needs no new results.'], ['Weighting', 'When old and new rows still overlap. Old rows that look like new ones count more.'], ['Recent history', 'When the newest part of the training period is closer to today.'], ['New labels', 'When the results themselves changed. No other remedy helps then.']].map(([a, b]) => <div key={a}><dt>{a}</dt><dd>{b}</dd></div>)}</dl></section></div>
  )
}
