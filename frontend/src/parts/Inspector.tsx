import { useMemo } from 'react'
import { fix, pct, short, sign, type Feature, type Result } from '../api'
import { useSession } from '../session'
import { ActionTag, LevelTag } from './bits'
import Sculpture, { type Sheets } from './Sculpture'

/** The spread of one feature in the training period and in the chosen period. */
function Spread({ f, r, at }: { f: Feature; r: Result; at: number }) {
  const { rows, ticks, kind } = f.shape, n = rows[0].length
  const base = useMemo(() => {
    const past = r.periods.filter((p) => p.zone === 'history'), total = past.reduce((s, p) => s + p.rows, 0) || 1
    return rows[0].map((_, k) => past.reduce((s, p) => s + rows[p.i][k] * p.rows, 0) / total)
  }, [rows, r.periods])
  const now = rows[at] ?? base, top = Math.max(...base, ...now, 1e-6), W = 380, H = 128
  if (kind === 'text') return (
    <ul className="mix">{ticks.map((t, k) => <li key={t} title={`${t}: ${pct(base[k], 1)} then, ${pct(now[k], 1)} in ${r.periods[at].label}`}><span>{t}</span><div><i className="then" style={{ width: `${(base[k] / top) * 100}%` }} /><i className="now" style={{ width: `${(now[k] / top) * 100}%` }} /></div><em>{pct(now[k])}</em></li>)}</ul>
  )
  const line = (v: number[]) => v.map((h, k) => `${k ? 'L' : 'M'}${((k / (n - 1)) * W).toFixed(1)} ${(H - (h / top) * (H - 8)).toFixed(1)}`).join('')
  return (
    <svg viewBox={`0 0 ${W} ${H + 20}`} className="spread" role="img" aria-label={`Spread of ${f.name} in training and in ${r.periods[at].label}`}>
      <path d={`${line(base)}L${W} ${H}L0 ${H}Z`} className="then" /><path d={line(now)} className="now" /><line x1="0" x2={W} y1={H} y2={H} className="floor" />
      {ticks.map((t, k) => <text key={k} x={(k / 4) * W} y={H + 16} textAnchor={k === 0 ? 'start' : k === 4 ? 'end' : 'middle'}>{t.replace('-', '−')}</text>)}
    </svg>
  )
}

/** Average result in each group of the feature, then and now. If the lines part, the link to the result changed. */
function Link({ f, task }: { f: Feature; task: Result['task'] }) {
  const b = f.bins.filter((x) => x.result_then !== null || x.result_now !== null).slice(0, 11)
  const v = b.flatMap((x) => [x.result_then, x.result_now]).filter((x): x is number => x !== null)
  if (b.length < 2 || !v.length) return null
  const low = task === 'binary' ? 0 : Math.min(...v) * 0.95, high = Math.max(...v) * 1.06, W = 380, H = 104
  const x = (i: number) => 14 + (i / (b.length - 1)) * (W - 28), y = (k: number) => H - 4 - ((k - low) / (high - low || 1)) * (H - 14)
  const show = (k: number | null) => (k === null ? 'too few rows' : task === 'binary' ? pct(k, 1) : short(k))
  return (
    <div className="link"><h3>Average result in each group</h3>
      <svg viewBox={`0 0 ${W} ${H + 18}`} role="img" aria-label={`Average result by group of ${f.name}, then and now`}>
        <line x1="0" x2={W} y1={H - 4} y2={H - 4} className="floor" />
        {b.map((g, i) => <g key={g.label}><title>{`${g.label}: ${show(g.result_then)} then, ${show(g.result_now)} now`}</title><rect x={x(i) - 14} y="0" width="28" height={H} fill="transparent" />
          {g.result_then !== null && g.result_now !== null && <line x1={x(i)} x2={x(i)} y1={y(g.result_then)} y2={y(g.result_now)} className="tie" />}{g.result_then !== null && <circle cx={x(i)} cy={y(g.result_then)} r="5" className="then" />}{g.result_now !== null && <circle cx={x(i)} cy={y(g.result_now)} r="5" className="now" />}</g>)}
        <text x="0" y={H + 14}>{b[0].label.slice(0, 24)}</text><text x={W} y={H + 14} textAnchor="end">{b.at(-1)!.label.slice(0, 24)}</text>
      </svg></div>
  )
}

export default function Inspector({ f, r, at }: { f: Feature; r: Result; at: number }) {
  const { theme } = useSession()
  const sheets = useMemo<Sheets>(() => ({ rows: f.shape.rows, drift: f.by_period, smooth: f.shape.kind === 'number' }), [f])
  const p = r.periods[at], unit = r.metric === 'auc' ? 'AUC' : 'R²'
  const facts: [string, string, string?][] = [
    ['Moved by', f.psi >= 9.9 ? 'PSI over 9.9' : `PSI ${f.psi.toFixed(2)}`, `${f.usual.toFixed(2)} between the two halves of training`],
    [f.test, f.p < 0.001 ? 'p < 0.001' : `p = ${f.p.toFixed(3)}`, `size ${f.size.toFixed(2)} of 1`],
    ['Weight in the model', pct(f.importance), 'share of its skill'],
    [f.kind === 'text' ? 'Never seen before' : 'Outside the known range', pct(f.beyond), f.new_values?.length ? f.new_values.slice(0, 2).join(', ') : 'of the test rows'],
  ]
  if (f.empty[0] + f.empty[1] > 0.001) facts.push(['Empty cells', pct(f.empty[1]), `${pct(f.empty[0])} in training`])
  if (f.signal) facts.push([`${unit} on its own`, fix(f.signal.now, 2), `${fix(f.signal.then, 2)} in training`])
  if (f.drop_one) facts.push(['Model without it', `${sign(f.drop_one.gain)} ${unit}`, f.drop_one.low > 0 ? 'clearly better' : f.drop_one.high < 0 ? 'clearly worse' : 'could be chance'])
  return (
    <aside className="inspector" aria-label={`About ${f.name}`}>
      <header><div><LevelTag level={f.level} /><ActionTag action={f.action} /></div><h2>{f.name}</h2><p>{f.reason}</p></header>
      <div className="stand"><Sculpture data={sheets} at={at} dark={theme === 'dark'} zoom={1.06} lift={-0.1} side={0.04} label={`${f.name} in every period, newest in front`} /><span>{r.periods[0].label} at the back, {r.periods.at(-1)!.label} in front</span></div>
      <section><h3>{p.label} against training</h3><ul className="key"><li className="then">Training</li><li className="now">{p.label}</li></ul><Spread f={f} r={r} at={at} /></section>
      <Link f={f} task={r.task} />
      <dl>{facts.map(([a, b, c]) => <div key={a}><dt>{a}</dt><dd>{b}{c && <small>{c}</small>}</dd></div>)}</dl>
    </aside>
  )
}
