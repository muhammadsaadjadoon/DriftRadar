import { useMemo, type ReactNode } from 'react'
import { num, pct, short, type Feature, type Result } from '../api'
import { useSession } from '../session'
import { ActionTag, LevelTag, useWidth } from './bits'
import { paintOf } from './Sculpture'

const css = (c: number[]) => `rgb(${c.map((v) => Math.round(v * 255)).join(' ')})`
const H = 168

/** Score of the model in every period. The range is what chance alone would allow. */
function ScoreTrack({ r, at, width }: { r: Result; at: number; width: number }) {
  const n = r.periods.length, x = (i: number) => ((i + 0.5) / n) * width
  const v = r.periods.flatMap((p) => [p.score, p.low, p.high, p.plan]).filter((k): k is number => k !== null)
  const [before, after] = r.typical ?? [r.score.past.score, r.score.future.score]
  let low = Math.min(...v, before, after), high = Math.max(...v, before, after)
  const room = Math.max(0.02, high - low) * 0.1; low -= room; high += room
  const y = (k: number) => 14 + (1 - (Math.max(low, Math.min(high, k)) - low) / (high - low)) * (H - 24)
  const runs = (get: (i: number) => number | null) => { const out: number[][] = [[]]; r.periods.forEach((_, i) => { if (get(i) === null) { if (out.at(-1)!.length) out.push([]) } else out.at(-1)!.push(i) }); return out.filter((g) => g.length) }
  const path = (get: (i: number) => number | null) => runs(get).map((g) => g.map((i, k) => `${k ? 'L' : 'M'}${x(i).toFixed(1)} ${y(get(i)!).toFixed(1)}`).join('')).join('')
  const band = runs((i) => r.periods[i].low).map((g) => `M${g.map((i) => `${x(i).toFixed(1)} ${y(r.periods[i].high!).toFixed(1)}`).join('L')}L${[...g].reverse().map((i) => `${x(i).toFixed(1)} ${y(r.periods[i].low!).toFixed(1)}`).join('L')}Z`).join('')
  const ends = (z: string) => r.periods.filter((p) => p.zone === z).map((p) => p.i)
  const test = ends('future'), past = ends('history')
  const ticks = [0, 1, 2].map((i) => low + room + ((high - low - 2 * room) * i) / 2)
  const p = r.periods[at]
  return (
    <svg width={width} height={H} role="img" aria-label={`${r.typical ? 'Typical error' : 'Score'} in each period. In all, the score was ${r.score.past.score.toFixed(3)} in the training period, ${r.score.future.score.toFixed(3)} in the test period.`}>
      {ticks.map((t) => <g key={t}><line x1="0" x2={width} y1={y(t)} y2={y(t)} className="grid" /><text x="-10" y={y(t) + 4} textAnchor="end">{r.typical ? short(t) : t.toFixed(2)}</text></g>)}
      <path d={band} className="band" />
      <line x1={(past[0] / n) * width} x2={((past.at(-1)! + 1) / n) * width} y1={y(before)} y2={y(before)} className="mean past" />
      <line x1={(test[0] / n) * width} x2={((test.at(-1)! + 1) / n) * width} y1={y(after)} y2={y(after)} className="mean now" />
      <path d={path((i) => r.periods[i].plan)} className="line plan" /><path d={path((i) => r.periods[i].score)} className="line" />
      {r.periods.map((q) => q.score !== null && <circle key={q.i} cx={x(q.i)} cy={y(q.score)} r={q.i === at ? 5 : n > 30 ? 2.2 : 3} className={`${q.zone} ${q.i === at ? 'at' : ''}`} />)}
      {p?.plan !== null && p?.plan !== undefined && <circle cx={x(at)} cy={y(p.plan)} r="4" className="plan-dot" />}
    </svg>
  )
}

export default function Tracks({ r, at, setAt, pick, setPick, most = 60, children }: { r: Result; at: number; setAt: (i: number) => void; pick: string; setPick: (n: string) => void; most?: number; children?: ReactNode }) {
  const { theme } = useSession()
  const [ref, width] = useWidth<HTMLDivElement>(600)
  const n = r.periods.length, p = r.periods[at], zone = (z: string) => r.periods.filter((q) => q.zone === z).length
  const top = Math.max(...r.features.map((f) => f.importance), 0.01)
  const rows = r.features.slice(0, most)
  const paint = useMemo(() => Object.fromEntries(rows.map((f) => [f.name, f.by_period.map((v) => (v === null ? null : css(paintOf(v, theme === 'dark'))))])), [rows, theme])
  const step = (e: React.KeyboardEvent, i: number) => { const k = e.key === 'ArrowDown' ? 1 : e.key === 'ArrowUp' ? -1 : 0; if (k && rows[i + k]) { e.preventDefault(); setPick(rows[i + k].name); document.getElementById(`track-${i + k}`)?.focus() } }
  const every = Math.ceil(n / Math.max(2, Math.floor(width / 74)))
  const show = (v: number) => (r.typical ? short(v) : v.toFixed(3))
  const plan = r.versions.some((v) => v.id === 'plan')
  return (
    <div className="tracks">
      <div className="track-row zones" aria-hidden><span /><div className="lane">{(['history', 'gap', 'future'] as const).map((z) => zone(z) > 0 && <span key={z} className={z} style={{ flexGrow: zone(z) }}>{z === 'history' ? 'Training' : z === 'gap' ? 'In between' : 'Test'}</span>)}</div><span /></div>
      <div className="track-row score"><div className="side"><b>{r.typical ? 'Typical error' : 'Score, AUC'}</b><small>{p && p.score !== null ? <>{p.label}: <strong>{show(p.score)}</strong></> : `${p?.label}: too few rows`}</small>{plan && p?.plan != null && <small className="plan-key">Stable plan: <strong>{show(p.plan)}</strong></small>}{r.typical && <small>Lower is better</small>}</div>
        <div className="lane" ref={ref}><ScoreTrack r={r} at={at} width={width} /></div>
        <div className="tail"><small>{p ? `${num(p.rows)} rows` : ''}</small>{p?.real !== null && p?.real !== undefined && <small>{r.task === 'binary' ? <>Real {pct(p.real, 1)}<br />Expected {pct(p.said!, 1)}</> : <>Real {num(Math.round(p.real))}<br />Expected {num(Math.round(p.said!))}</>}</small>}</div></div>
      <div className="track-row scrub"><span>Period</span><div className="lane"><input type="range" min={0} max={n - 1} value={at} onChange={(e) => setAt(+e.target.value)} aria-label="Period" aria-valuetext={p?.label} style={{ margin: `0 calc(${50 / n}% - 9px)`, width: `calc(${100 - 100 / n}% + 18px)` }} />
        <div className="dates" aria-hidden>{r.periods.map((q, i) => i % every === 0 && <span key={q.i} style={{ left: `${((i + 0.5) / n) * 100}%` }}>{q.label}</span>)}</div></div><span /></div>
      <div className="track-row heads"><span>Feature</span><span>How far it moved from the training period</span><div className="tail"><span>PSI</span><span>Weight</span><span>Plan</span></div></div>
      <ul className="track-list">{rows.map((f, i) => (
        <li key={f.name}><button id={`track-${i}`} className="track-row" aria-pressed={f.name === pick} onClick={() => setPick(f.name)} onKeyDown={(e) => step(e, i)}>
          <span className="name"><LevelTag level={f.level} /><b title={f.name}>{f.name}</b></span>
          <span className="lane heat" aria-hidden onPointerDown={(e) => { const b = e.currentTarget.getBoundingClientRect(); setAt(Math.max(0, Math.min(n - 1, Math.floor(((e.clientX - b.left) / b.width) * n)))) }}>{paint[f.name].map((c, k) => <i key={k} className={`${r.periods[k].zone} ${c ? '' : 'none'} ${k === at ? 'at' : ''}`} style={c ? { background: c } : undefined} />)}</span>
          <span className="tail"><span className="psi">{f.psi >= 9.9 ? '10+' : f.psi.toFixed(2)}</span><span className="weight" title={`${pct(f.importance)} of the model's skill`}><i style={{ width: `${(f.importance / top) * 100}%` }} /></span><ActionTag action={f.action} /></span>
        </button></li>))}</ul>
      {r.features.length > most && <p className="more">{r.features.length - most} more features in the table under Export.</p>}
      <div className="scale" aria-hidden><span>Same</span><i style={{ background: `linear-gradient(90deg, ${[0, 0.07, 0.15, 0.25, 0.6].map((v, i) => `${css(paintOf(v, theme === 'dark'))} ${[0, 22, 46, 68, 100][i]}%`).join(', ')})` }} /><span>Far away</span></div>
      {children}
    </div>
  )
}

export const startAt = (r: Result) => r.periods.length - 1
export const firstPick = (r: Result): Feature => r.features.find((f) => f.level === 'drifted' && f.shape.rows.length > 0 && f.by_period.some((v) => v !== null && v < 0.25) && f.importance > 0.005) ?? r.features[0]
