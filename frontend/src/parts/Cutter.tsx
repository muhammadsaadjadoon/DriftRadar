import { useRef } from 'react'
import { day, num, type Calendar } from '../api'

/** Choose the training end and the test start by dragging on a picture of the data. */
export default function Cutter({ c, end, start, onChange }: { c: Calendar; end: string; start: string; onChange: (end: string, start: string) => void }) {
  const box = useRef<HTMLDivElement>(null)
  const n = c.starts.length, top = Math.max(...c.rows)
  const at = (d: string) => { const i = c.starts.findIndex((s) => s >= d); return i < 0 ? n : i }
  const a = at(end), b = at(start)
  const exact = (d: string) => c.starts.includes(d) || d > c.starts.at(-1)!
  const about = exact(end) && exact(start) ? '' : 'About '
  const count = (from: number, to: number) => c.rows.slice(from, to).reduce((s, v) => s + v, 0)
  const grab = (which: 'end' | 'start') => (e: React.PointerEvent<HTMLButtonElement>) => {
    const el = e.currentTarget, joined = a === b && which === 'end'
    el.setPointerCapture(e.pointerId)
    const move = (m: PointerEvent) => {
      const r = box.current!.getBoundingClientRect(), i = Math.max(1, Math.min(n - 1, Math.round(((m.clientX - r.left) / r.width) * n))), d = c.starts[i]
      if (which === 'end') onChange(d, joined || d > start ? d : start); else onChange(d < end ? d : end, d)
    }
    const up = () => { el.removeEventListener('pointermove', move); el.removeEventListener('pointerup', up) }
    el.addEventListener('pointermove', move); el.addEventListener('pointerup', up)
  }
  const nudge = (which: 'end' | 'start') => (e: React.KeyboardEvent) => {
    const k = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0
    if (!k) return
    e.preventDefault()
    const d = c.starts[Math.max(1, Math.min(n - 1, (which === 'end' ? a : b) + k))]
    if (which === 'end') onChange(d, d > start || a === b ? d : start); else onChange(d < end ? d : end, d)
  }
  return (
    <div className="cutter">
      <div className="cut-plot" ref={box}>
        <div className="cut-bars" aria-hidden>{c.rows.map((v, i) => <i key={i} className={i < a ? 'history' : i < b ? 'gap' : 'future'} style={{ height: `${Math.max(1, (v / top) * 100)}%` }} />)}</div>
        <button type="button" role="slider" className="cut end" style={{ left: `${(a / n) * 100}%` }} onPointerDown={grab('end')} onKeyDown={nudge('end')} aria-label="End of training" aria-valuetext={day(end)} aria-valuenow={a} aria-valuemin={1} aria-valuemax={n - 1}><span>Train until</span></button>
        <button type="button" role="slider" className="cut start" style={{ left: `${(b / n) * 100}%` }} onPointerDown={grab('start')} onKeyDown={nudge('start')} aria-label="Start of the test" aria-valuetext={day(start)} aria-valuenow={b} aria-valuemin={1} aria-valuemax={n - 1}><span>Test from</span></button>
      </div>
      <div className="cut-dates" aria-hidden><span>{day(c.first)}</span><span>{day(c.last)}</span></div>
      <dl className="cut-read"><div className="history"><dt>Training</dt><dd>{about}{num(count(0, a))} rows</dd></div>{b > a && <div className="gap"><dt>In between</dt><dd>{about}{num(count(a, b))} rows</dd></div>}<div className="future"><dt>Test</dt><dd>{about}{num(count(b, n))} rows</dd></div></dl>
    </div>
  )
}
