import { useState } from 'react'
import { useLocation, useNavigate } from 'react-router-dom'
import { api, num, type Dataset } from '../api'
import { Dropzone } from '../parts/bits'
import Cutter from '../parts/Cutter'
import { useSession } from '../session'
import { Samples } from './Monitors'

const pretty = (file: string) => file.replace(/\.[^.]+$/, '').replaceAll(/[_-]+/g, ' ').trim().replace(/^./, (c) => c.toUpperCase()).slice(0, 100) || 'My model'

export default function NewMonitor() {
  const given = (useLocation().state as { dataset?: Dataset } | null)?.dataset
  const [data, setData] = useState<Dataset | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const d = data ?? given ?? null
  const upload = async (f: File) => { setBusy(true); setError(''); try { setData(await api.upload(f)) } catch (e) { setError((e as Error).message) } setBusy(false) }
  return (
    <>
      <div className="title"><div><h1>New monitor</h1><p>{d ? `${d.name}, ${num(d.rows)} rows and ${d.columns.length} columns` : 'One table with old and new rows. It needs a date and the result you predict.'}</p></div></div>
      {error && <p className="alert" role="alert">{error}</p>}
      {d ? <Form key={d.id} d={d} /> : <><Dropzone title="Drop your table here" text="CSV, Excel or Parquet. Up to 100 MB, at least 400 rows." button="Choose a file" onFile={(f) => void upload(f)} busy={busy} /><section className="more-samples"><h2>No file at hand? Take one of these</h2><Samples /></section></>}
    </>
  )
}

function Form({ d }: { d: Dataset }) {
  const { refresh } = useSession()
  const navigate = useNavigate()
  const s = d.suggested, first = (t: string) => d.times[t]?.cut ?? ''
  const [name, setName] = useState(d.title ?? pretty(d.name))
  const [target, setTarget] = useState(s.target ?? '')
  const [time, setTime] = useState(s.time ?? '')
  const [end, setEnd] = useState(s.train_end ?? first(s.time ?? ''))
  const [start, setStart] = useState(s.test_start ?? s.train_end ?? first(s.time ?? ''))
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const c = d.times[time], t = d.columns.find((x) => x.name === target)
  const go = async () => {
    setBusy(true); setError('')
    try { const r = await api.newScan({ dataset_id: d.id, name, target, time, train_end: end, test_start: start === end ? null : start, test_end: null }); refresh(); navigate(`/app/monitors/${r.id}`) } catch (e) { setError((e as Error).message); setBusy(false) }
  }
  if (!Object.keys(d.times).length) return <p className="alert" role="alert">This table has no date column. DriftRadar compares old rows with new ones, so every row needs a date.</p>
  return (
    <div className="setup">
      <section className="setup-form"><label className="field">Name<input value={name} maxLength={120} onChange={(e) => setName(e.target.value)} /></label>
        <label className="field">What does the model predict?<select value={target} onChange={(e) => setTarget(e.target.value)}><option value="">Choose a column</option>{d.columns.filter((x) => x.can_be_target && x.name !== time).map((x) => <option key={x.name}>{x.name}</option>)}</select>{t && <small>{t.unique === 2 ? 'Two outcomes, scored with AUC' : t.kind === 'number' && t.unique > 20 ? 'A number, scored with R²' : `${t.unique} classes, scored with AUC`}</small>}</label>
        <label className="field">Date of each row<select value={time} onChange={(e) => { setTime(e.target.value); setEnd(first(e.target.value)); setStart(first(e.target.value)) }}>{Object.keys(d.times).map((x) => <option key={x}>{x}</option>)}</select></label></section>
      <section className="setup-cut" aria-labelledby="n-c"><h2 id="n-c">Where does the past end?</h2><p>The model learns from the blue rows and is tested on the orange ones. Drag the two markers apart to leave a gap.</p>
        {c && <><Cutter c={c} end={end} start={start} onChange={(a, b) => { setEnd(a); setStart(b) }} /><div className="two-dates"><label className="field">Train until, not included<input type="date" value={end} min={c.first} max={c.last} onChange={(e) => { if (e.target.value) { setEnd(e.target.value); if (e.target.value > start) setStart(e.target.value) } }} /></label><label className="field">Test from<input type="date" value={start} min={end} max={c.last} onChange={(e) => { if (e.target.value >= end) setStart(e.target.value) }} /></label></div></>}</section>
      {error && <p className="alert" role="alert">{error}</p>}
      <div className="setup-go"><button className="btn big" onClick={() => void go()} disabled={busy || !target || !time || !name.trim()}>{busy ? 'Starting…' : 'Scan the model'}</button><span className="muted">Takes from a few seconds to a minute</span></div>
      <section className="setup-peek" aria-labelledby="n-p"><h2 id="n-p">First rows</h2><div className="table-box"><table className="peek"><thead><tr>{d.columns.map((x) => <th key={x.name} scope="col" className={x.name === target ? 'is-target' : x.name === time ? 'is-time' : ''}>{x.name}</th>)}</tr></thead><tbody>{d.preview.map((r, i) => <tr key={i}>{r.map((v, j) => <td key={j}>{v ?? <span className="muted">empty</span>}</td>)}</tr>)}</tbody></table></div></section>
    </div>
  )
}
