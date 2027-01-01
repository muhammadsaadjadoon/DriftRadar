import { useEffect, useState } from 'react'
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom'
import { Download, MoreHorizontal, Printer, Trash2 } from 'lucide-react'
import { ago, api, day, fix, list, many, num, pct, sign, unitOf, type Check, type Result, type Scan, type Setup } from '../api'
import { ActionTag, Box, Dropzone, LevelTag, StatePill } from '../parts/bits'
import Apart from '../parts/Apart'
import Inspector from '../parts/Inspector'
import { MIX } from '../parts/mix'
import Sculpture from '../parts/Sculpture'
import Tracks, { firstPick, startAt } from '../parts/Tracks'
import Versions from '../parts/Versions'
import { useSession } from '../session'

const VIEWS = [['diagnosis', 'Diagnosis'], ['retrain', 'Retrain'], ['new-data', 'New data'], ['export', 'Export']] as const
const MIX_SHEETS = { rows: MIX.rows, drift: MIX.drift, smooth: false }

export default function Monitor() {
  const { id = '' } = useParams()
  return <Load key={id} id={id} />
}

function Load({ id }: { id: string }) {
  const { refresh, theme } = useSession()
  const [s, setS] = useState<Scan | null>(null)
  const [error, setError] = useState('')
  const [round, setRound] = useState(0)
  useEffect(() => {
    const stop = new AbortController()
    let timer = 0, misses = 0
    const load = async () => {
      try {
        const x = await api.scan(id, stop.signal)
        misses = 0; setS(x); setError('')
        if (x.status === 'running') timer = window.setTimeout(() => void load(), 700); else refresh()
      } catch (e) {
        if (stop.signal.aborted) return
        // A short break in the connection should not end the page.
        if (++misses < 4) timer = window.setTimeout(() => void load(), 1500); else setError((e as Error).message)
      }
    }
    void load()
    return () => { stop.abort(); clearTimeout(timer) }
  }, [id, round, refresh])
  useEffect(() => { if (s) document.title = `${s.name} | DriftRadar` }, [s])
  const again = async (setup?: Setup) => { try { await api.rerun(id, setup); setRound((n) => n + 1) } catch (e) { setError((e as Error).message) } }
  if (error) return <div className="stop"><p className="alert" role="alert">{error}</p><Link className="btn" to="/app">All monitors</Link></div>
  if (!s) return <p className="wait" role="status">Opening the monitor…</p>
  if (s.status === 'running') return (
    <div className="scanning"><div className="scanning-art" aria-hidden><Sculpture data={MIX_SHEETS} dark={theme === 'dark'} at={Math.min(35, Math.floor((s.progress / 100) * 36))} turn={-0.6} tilt={0.5} zoom={1.1} label="" /></div>
      <div role="status"><h1>{s.name}</h1><p>{s.step}</p><div className="meter"><i style={{ width: `${s.progress}%` }} /></div><small>{s.progress}%</small></div></div>
  )
  if (s.status === 'failed') return <div className="stop"><h1>The scan stopped</h1><p>{s.step}</p><div className="row"><Link className="btn" to="/app/new">Set it up again</Link><button className="btn ghost" onClick={() => void again()}>Try once more</button></div></div>
  return <Ready s={s} setS={setS} again={again} />
}

function Ready({ s, setS, again }: { s: Scan; setS: (s: Scan) => void; again: (setup?: Setup) => Promise<void> }) {
  const r = s.result!
  const { toast, refresh } = useSession()
  const navigate = useNavigate()
  const [q, setQ] = useSearchParams()
  const [at, setAt] = useState(() => startAt(r))
  const [box, setBox] = useState(false)
  const [name, setName] = useState(s.name)
  const view = VIEWS.find(([k]) => k === q.get('view'))?.[0] ?? 'diagnosis', f = r.features.find((x) => x.name === q.get('feature')) ?? firstPick(r)
  const go = (v: string, feature = f.name) => setQ({ view: v, feature }, { replace: v === view })
  const save = async () => { try { const x = await api.rename(s.id, name); setS({ ...s, name: x.name }); setBox(false) } catch (e) { toast((e as Error).message, true) } }
  const remove = async () => { try { await api.deleteScan(s.id); refresh(); navigate('/app'); toast('Monitor deleted') } catch (e) { toast((e as Error).message, true) } }
  return (
    <>
      <div className="monitor-head"><div className="crumb"><Link to="/app">Monitors</Link><span aria-hidden>/</span><h1>{s.name}</h1><StatePill state={r.health.state} /><button className="icon" onClick={() => setBox(true)} aria-label="Options"><MoreHorizontal size={18} /></button></div>
        <nav className="views" aria-label="Parts of this monitor">{VIEWS.map(([k, t]) => <button key={k} aria-current={k === view ? 'page' : undefined} onClick={() => go(k)}>{t}{k === 'new-data' && s.checks.length > 0 && <small>{s.checks.length}</small>}</button>)}</nav></div>
      {view === 'diagnosis' && <><Verdict r={r} onPlan={() => go('retrain')} />
        <div className="bench"><Tracks r={r} at={at} setAt={setAt} pick={f.name} setPick={(n) => go('diagnosis', n)}><Apart r={r} /></Tracks><Inspector f={f} r={r} at={at} /></div></>}
      {view === 'retrain' && <Retrain r={r} open={(n) => go('diagnosis', n)} />}
      {view === 'new-data' && <NewData s={s} setS={setS} />}
      {view === 'export' && <Export s={s} r={r} />}
      {box && <Box title="Monitor options" onClose={() => setBox(false)}>
        <form className="inline" onSubmit={(e) => { e.preventDefault(); void save() }}><label className="field">Name<input value={name} maxLength={120} onChange={(e) => setName(e.target.value)} /></label><button className="btn" disabled={!name.trim() || name === s.name}>Save</button></form>
        <p className="muted">{s.file}, scanned {ago(s.created)}. Training until {day(s.setup.train_end)}, test from {day(s.setup.test_start ?? s.setup.train_end)}.</p>
        <div className="row"><button className="btn ghost" onClick={() => void again()}>Scan again</button><button className="btn danger" onClick={() => void remove()}><Trash2 size={16} aria-hidden />Delete</button></div></Box>}
    </>
  )
}

/** The answer in one line: what happened to the score, and what to do. */
function Verdict({ r, onPlan }: { r: Result; onPlan: () => void }) {
  const s = r.score, fell = s.high < 0, rose = s.low > 0
  return (
    <section className="verdict" aria-label="Result">
      <div className="verdict-score"><div><small>In training</small><strong>{fix(s.past.score)}</strong></div><svg viewBox="0 0 60 24" aria-hidden><path d="M2 12H54M46 5l9 7-9 7" /></svg><div className={fell ? 'down' : ''}><small>On newer data</small><strong>{fix(s.future.score)}</strong></div>
        <p>{fell ? `${unitOf(r.metric)} fell by ${Math.abs(s.change).toFixed(3)}. Chance alone would not do that.` : rose ? `${unitOf(r.metric)} went up by ${s.change.toFixed(3)}.` : `A change of ${sign(s.change)} ${unitOf(r.metric)} is within what chance would give.`}</p></div>
      <div className="verdict-do"><h2>{r.advice.title}</h2><p>{r.advice.text}</p>{r.versions.length > 1 && <button className="btn" onClick={onPlan}>Compare the options</button>}</div>
    </section>
  )
}

function Retrain({ r, open }: { r: Result; open: (n: string) => void }) {
  const g = (a: string) => r.features.filter((f) => f.action === a)
  const p = r.versions.find((v) => v.id === 'plan'), price = p?.past != null ? p.past - r.score.past.score : null
  return (
    <div className="retrain">
      <section aria-labelledby="r-v"><h2 id="r-v">{r.advice.title}</h2><p className="lead">{r.advice.text}</p><Versions r={r} /></section>
      <section aria-labelledby="r-p"><h2 id="r-p">Which features stay, and why</h2>
        <p className="lead">The plan was made without looking at any result from the test period. It only uses how far a feature moved and what it was worth in the past.{price !== null && ` Judged on the training period alone, the smaller model ${Math.abs(price) < 0.002 ? 'is just as good' : price < 0 ? `loses ${Math.abs(price).toFixed(3)} ${unitOf(r.metric)}` : `gains ${price.toFixed(3)} ${unitOf(r.metric)}`}.`}</p>
        <div className="plan">{(['drop', 'watch', 'keep'] as const).map((a) => g(a).length > 0 && <div key={a} className={a}><h3><ActionTag action={a} /><span>{{ drop: 'Drifted, and the model hardly needs them', watch: 'Moving, or too important to lose', keep: 'Same as in the training period' }[a]}</span></h3>
          <ul>{g(a).map((f) => <li key={f.name}><button onClick={() => open(f.name)}>{f.name}</button><p>{f.reason}</p><span>PSI {f.psi >= 9.9 ? '10+' : f.psi.toFixed(2)}</span><span>{pct(f.importance)} of the skill</span>{f.drop_one ? <span className={f.drop_one.low > 0 ? 'up' : f.drop_one.high < 0 ? 'down' : ''} title="Change of the test score when only this feature is removed">{sign(f.drop_one.gain)} without it</span> : <span />}</li>)}</ul></div>)}</div>
        <p className="fine">A feature counts as essential when it carries at least 5% of the model’s skill. “Without it” is measured on the test period afterwards, as a check on the plan.</p></section>
    </div>
  )
}

function NewData({ s, setS }: { s: Scan; setS: (s: Scan) => void }) {
  const r = s.result!
  const { toast } = useSession()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const send = async (f: File) => { setBusy(true); setError(''); try { const c = await api.check(s.id, f); setS({ ...s, checks: [c, ...s.checks] }) } catch (e) { setError((e as Error).message) } setBusy(false) }
  const drop = async (c: Check) => { try { await api.deleteCheck(s.id, c.id); setS({ ...s, checks: s.checks.filter((x) => x.id !== c.id) }) } catch (e) { toast((e as Error).message, true) } }
  return (
    <div className="newdata">
      <Dropzone title="Check this month’s file" text={`Same columns as before. ${r.target} is optional, without it only the features are checked.`} button="Choose a file" onFile={(f) => void send(f)} busy={busy} />
      {error && <p className="alert" role="alert">{error}</p>}
      {!s.checks.length && !error && <p className="muted">Every file you check is listed here, so you can see how the data develops after this scan.</p>}
      <ul className="checks">{s.checks.map((c) => <li key={c.id}>
        <header><div><h2>{c.name}</h2><p>{num(c.rows)} {c.old > 0 ? 'new rows' : 'rows'}{c.from && `, ${day(c.from)} to ${day(c.to!)}`}, checked {ago(c.created)}</p></div><button className="icon" onClick={() => void drop(c)} aria-label={`Delete the check of ${c.name}`}><Trash2 size={16} /></button></header>
        <dl><div><dt>Drifted features</dt><dd>{c.drifted}<small> of {c.features.length}</small></dd></div>{c.score ? <div><dt>{unitOf(r.metric)} of the {r.plan.drop.length ? 'stable plan' : 'model'}</dt><dd>{fix(c.score.score)}<small> {fix(c.score.low)} to {fix(c.score.high)}</small></dd></div> : <div><dt>Score</dt><dd className="quiet">No results in this file</dd></div>}{c.said !== null && <div><dt>Average prediction</dt><dd>{r.task === 'binary' ? pct(c.said, 1) : num(Math.round(c.said))}</dd></div>}</dl>
        {c.old > 0 && <p className="muted">{num(c.old)} rows are from the training period. They were left out, because the model already knows them.</p>}
        {c.lost.length > 0 && <p className="alert">{many(c.lost.length, 'column')} missing: {list(c.lost)}</p>}
        <ul className="check-list">{c.features.filter((x) => x.level !== 'stable').slice(0, 8).map((x) => <li key={x.name}><LevelTag level={x.level} /><b>{x.name}</b><span>{x.lost ? 'Missing' : `PSI ${x.psi >= 9.9 ? '10+' : x.psi.toFixed(2)}`}</span><small>{`${x.before >= 9.9 ? '10+' : x.before.toFixed(2)} in the scan`}</small></li>)}</ul>
        {c.drifted + c.moving === 0 && <p>Every feature looks like the training period.</p>}</li>)}</ul>
    </div>
  )
}

function Export({ s, r }: { s: Scan; r: Result }) {
  const at = `/api/scans/${s.id}`
  return (
    <div className="exports">
      <ul><li><a href={`${at}/retrain.py`} download><Download size={19} aria-hidden /><b>Retraining script</b><span>Python. Measures the drift, trains on the {many(r.plan.keep.length, 'feature')} of the plan and saves the model.</span></a></li>
        <li><a href={`${at}/features.csv`} download><Download size={19} aria-hidden /><b>Feature table</b><span>CSV. Drift, test, weight and decision for all {r.features.length} features.</span></a></li>
        <li><Link to={`/app/monitors/${s.id}/report`}><Printer size={19} aria-hidden /><b>Report</b><span>The whole scan on a few pages, to print or to save as PDF.</span></Link></li></ul>
      <section aria-labelledby="e-t"><h2 id="e-t">All features</h2><div className="table-box"><table className="plain-table"><thead><tr><th scope="col">Feature</th><th scope="col">State</th><th scope="col">PSI</th><th scope="col">Inside training</th><th scope="col">Test</th><th scope="col">p-value</th><th scope="col">Weight</th><th scope="col">Plan</th></tr></thead>
        <tbody>{r.features.map((f) => <tr key={f.name}><th scope="row">{f.name}</th><td><LevelTag level={f.level} /></td><td>{f.psi >= 9.9 ? '10+' : f.psi.toFixed(3)}</td><td>{f.usual.toFixed(3)}</td><td>{f.test}, {f.size.toFixed(2)}</td><td>{f.p < 0.001 ? '<0.001' : f.p.toFixed(3)}</td><td>{pct(f.importance)}</td><td><ActionTag action={f.action} /></td></tr>)}</tbody></table></div>
        <p className="fine">p-values are corrected for the number of features (Holm). In a large table almost every difference is significant, so the decisions use PSI, which measures how big the difference is.</p></section>
    </div>
  )
}
