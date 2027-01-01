import { useEffect, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { MoreHorizontal } from 'lucide-react'
import { ago, api, fix, many, num, unitOf, type Sample, type ScanCard, type State, type Zone } from '../api'
import { Box, Choice, StatePill } from '../parts/bits'
import { useSession } from '../session'

export function Samples() {
  const { toast } = useSession()
  const navigate = useNavigate()
  const [all, setAll] = useState<Sample[]>([])
  const [busy, setBusy] = useState('')
  useEffect(() => { api.samples().then(setAll, () => undefined) }, [])
  const open = async (s: Sample) => { setBusy(s.id); try { navigate('/app/new', { state: { dataset: await api.useSample(s.id) } }) } catch (e) { toast((e as Error).message, true); setBusy('') } }
  return <ul className="samples">{all.map((s) => <li key={s.id}><button disabled={!!busy} onClick={() => void open(s)}><b>{s.title}</b><span>{s.about}</span><small>{busy === s.id ? 'Opening…' : s.source}</small></button></li>)}</ul>
}

function Spark({ line }: { line: [number | null, Zone][] }) {
  const v = line.map(([s]) => s).filter((s): s is number => s !== null), low = Math.min(...v), high = Math.max(...v), W = 150, H = 34
  const x = (i: number) => 3 + (i / Math.max(1, line.length - 1)) * (W - 6), y = (s: number) => H - 4 - ((s - low) / (high - low || 1)) * (H - 8)
  const part = (z: (q: Zone) => boolean) => { let d = ''; line.forEach(([s, q], i) => { if (s !== null && (z(q) || (i > 0 && z(line[i - 1][1]) && d))) d += `${d ? 'L' : 'M'}${x(i).toFixed(1)} ${y(s).toFixed(1)}` }); return d }
  return <svg viewBox={`0 0 ${W} ${H}`} width={W} height={H} className="spark" aria-hidden><path d={part((q) => q !== 'future')} className="past" /><path d={part((q) => q === 'future')} className="now" /></svg>
}

export default function Monitors() {
  const { user, refresh, toast } = useSession()
  const [all, setAll] = useState<ScanCard[] | null>(null)
  const [error, setError] = useState('')
  const [show, setShow] = useState<'all' | 'bad' | 'good'>('all')
  const [gone, setGone] = useState<ScanCard | null>(null)
  const running = all?.some((s) => s.status === 'running')
  useEffect(() => {
    const load = () => api.scans().then(setAll, (e: Error) => setError(e.message))
    void load()
    if (!running) return
    const t = setInterval(() => void load(), 2000)
    return () => clearInterval(t)
  }, [running])
  const remove = async () => { const s = gone!; setGone(null); try { await api.deleteScan(s.id); setAll((l) => l!.filter((x) => x.id !== s.id)); refresh(); toast('Monitor deleted') } catch (e) { toast((e as Error).message, true) } }
  if (error) return <p className="alert" role="alert">{error}</p>
  if (!all) return <p className="wait" role="status">Loading your monitors…</p>
  if (!all.length) return (
    <div className="welcome"><h1>{user?.guest ? 'Start with a model you know' : `Hello ${user?.name.split(' ')[0]}. Which model worries you?`}</h1><p>A monitor needs one table with a date, the features and the result you predict.</p><Link className="btn big" to="/app/new">Upload a table</Link><h2>Or look around with one of these</h2><Samples /></div>
  )
  const bad = (s: ScanCard) => !!s.summary && (['slipping', 'failing'] as State[]).includes(s.summary.state)
  const rows = all.filter((s) => show === 'all' || (show === 'bad' ? bad(s) : !!s.summary && !bad(s)))
  return (
    <>
      <div className="title"><div><h1>Monitors</h1><p>{all.filter(bad).length ? `${all.filter(bad).length} of ${all.length} lost accuracy on newer data` : 'No model has clearly lost accuracy'}</p></div>
        <Choice label="Show" value={show} onChange={setShow} options={[{ value: 'all', label: 'All' }, { value: 'bad', label: 'Losing accuracy' }, { value: 'good', label: 'Holding up' }]} /></div>
      <div className="table-box"><table className="monitors"><thead><tr><th scope="col">Monitor</th><th scope="col">State</th><th scope="col">Training to test</th><th scope="col">Over time</th><th scope="col">Features</th><th scope="col">What to do</th><th scope="col"><span className="hide">Options</span></th></tr></thead>
        <tbody>{rows.map((s) => <tr key={s.id}>
          <th scope="row"><Link to={`/app/monitors/${s.id}`}>{s.name}</Link><small>{s.file}, {ago(s.created)}</small></th>
          {s.summary ? <><td><StatePill state={s.summary.state} /></td><td className="figures"><span>{fix(s.summary.past)}</span><b>{fix(s.summary.future)}</b><small>{unitOf(s.summary.metric)}</small></td><td><Spark line={s.summary.line} /></td>
            <td><span className="feature-bar" title={`${s.summary.drifted} drifted, ${s.summary.moving} moving, ${s.summary.features - s.summary.drifted - s.summary.moving} stable`}>{([['drifted', s.summary.drifted], ['moving', s.summary.moving], ['stable', s.summary.features - s.summary.drifted - s.summary.moving]] as const).map(([k, n]) => n > 0 && <i key={k} className={k} style={{ flexGrow: n }} />)}</span><small>{s.summary.drifted} of {s.summary.features} drifted</small></td><td>{s.summary.advice}</td></>
            : <td colSpan={5}>{s.status === 'running' ? <span className="going"><i style={{ width: `${s.progress}%` }} /><em>{s.step}, {s.progress}%</em></span> : <span className="muted">Stopped. {s.step}</span>}</td>}
          <td><button className="icon" onClick={() => setGone(s)} aria-label={`Options for ${s.name}`}><MoreHorizontal size={18} /></button></td></tr>)}</tbody></table></div>
      {!rows.length && <p className="muted">No monitor in this group.</p>}
      <section className="more-samples"><h2>Samples</h2><Samples /></section>
      {gone && <Box title={gone.name} onClose={() => setGone(null)}><p>{gone.summary ? `${num(gone.summary.rows)} rows, ${many(gone.summary.features, 'feature')}, predicting ${gone.summary.target}.` : gone.step}</p><div className="row"><Link className="btn" to={`/app/monitors/${gone.id}`}>Open</Link><button className="btn danger" onClick={() => void remove()}>Delete monitor and file</button></div></Box>}
    </>
  )
}
