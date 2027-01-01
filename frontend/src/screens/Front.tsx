import { useEffect, useMemo, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { api, fix, type CaseStudy } from '../api'
import Apart from '../parts/Apart'
import Inspector from '../parts/Inspector'
import Sculpture, { type Sheets } from '../parts/Sculpture'
import Tracks, { firstPick, startAt } from '../parts/Tracks'
import { MIX } from '../parts/mix'
import { useSession } from '../session'

export function useGuest() {
  const { user, setUser, toast } = useSession()
  const navigate = useNavigate()
  const [busy, setBusy] = useState(false)
  const start = async () => {
    if (user) { navigate('/app'); return }
    setBusy(true)
    try { const r = await api.guest(); navigate('/app'); setUser(r.user) } catch (e) { toast((e as Error).message, true); setBusy(false) }
  }
  return { busy, start }
}

/** The real workspace with the real study, right on the page. */
function Live({ d }: { d: CaseStudy }) {
  const r = d.result
  const [at, setAt] = useState(() => startAt(r))
  const [pick, setPick] = useState(() => firstPick(r).name)
  return <div className="bench"><Tracks r={r} at={at} setAt={setAt} pick={pick} setPick={setPick}><Apart r={r} /></Tracks><Inspector f={r.features.find((f) => f.name === pick)!} r={r} at={at} /></div>
}

export default function Front() {
  const { user, theme, setTheme } = useSession()
  const guest = useGuest()
  const [d, setD] = useState<CaseStudy | null>(null)
  useEffect(() => { api.caseStudy().then(setD, () => undefined) }, [])
  const sheets = useMemo<Sheets>(() => ({ rows: MIX.rows, drift: MIX.drift, smooth: false }), [])
  const inside = user && !user.guest, s = d?.result.score, v = (id: string) => d?.result.versions.find((x) => x.id === id)?.score ?? 0
  return (
    <div className="front">
      <header className="front-bar"><Link to="/" className="name"><img src="/logo.svg" alt="" width="36" height="36" />DriftRadar</Link>
        <nav aria-label="Account"><button className="plain" onClick={() => setTheme(theme === 'dark' ? 'light' : 'dark')}>{theme === 'dark' ? 'Light' : 'Dark'}</button>{inside ? <Link className="btn" to="/app">Open DriftRadar</Link> : <><Link to="/login">Sign in</Link><Link className="btn" to="/register">Create account</Link></>}</nav></header>
      <section className="opening">
        <div className="opening-text"><h1>Your model didn’t change.<br />The world did.</h1><p>DriftRadar shows which features have moved since training, what that costs you, and how to retrain on the ones that held still.</p>
          <div className="row"><Link className="btn big" to={user ? '/app/new' : '/register'}>{user ? 'Scan a model' : 'Create free account'}</Link><button className="btn ghost big" onClick={() => void guest.start()} disabled={guest.busy}>{guest.busy ? 'Opening…' : user ? 'My monitors' : 'Try it first'}</button></div></div>
        <div className="opening-art"><Sculpture data={sheets} dark={theme === 'dark'} turn={-0.62} tilt={0.47} zoom={0.9} lift={-0.2} side={0.74} label="150,000 bank complaints by product, one sheet of paper for each quarter from 2018 to 2026. Early 2025 stands out." /></div>
        <p className="opening-note">150,000 complaints to US banks, by product. Each sheet is one quarter, the newest in front. The orange one is early 2025, when half of all complaints were suddenly about money transfers. No model trained before had seen anything like it.</p>
      </section>
      <main>
        <section className="front-live" aria-labelledby="f-l"><h2 id="f-l">See the moment it happened</h2><p>This is the real workspace with the complaints loaded. Pick a feature, then drag through the years.</p>{d ? <Live d={d} /> : <div className="bench empty" role="status">Loading the study…</div>}</section>
        {s && <section className="front-story" aria-labelledby="f-s"><h2 id="f-s">Dropping what drifted is not enough. Dropping the right part is.</h2>
          <ol>{([['Trained until July 2023', s.past.score, 'What the bank would have expected'], ['Used in 2026', s.future.score, 'What it really gets'], ['Every drifted feature dropped', v('strict'), 'The obvious fix makes it much worse'], ['Stable plan', v('plan'), 'Five features out, the essential ones stay']] as const).map(([a, b, c], i) => <li key={a} className={['past', 'now', 'bad', 'good'][i]}><span className="bar" style={{ width: `${((b - 0.68) / 0.13) * 100}%` }} /><strong>{fix(b)}</strong><div><b>{a}</b><small>{c}</small></div></li>)}</ol>
          <p className="fine">AUC for the question “will the customer get money back?”. The bars start at 0.68.</p></section>}
        <section className="front-end"><h2>Bring the model you worry about</h2><p>Upload the table it was trained on, together with newer rows. CSV, Excel or Parquet. Your data stays on your computer.</p><Link className="btn big" to={user ? '/app/new' : '/register'}>{user ? 'Scan a model' : 'Create free account'}</Link></section>
      </main>
      <footer className="front-foot"><span>© 2027 Muhammad Saad Jadoon</span><nav aria-label="Author"><a href="https://github.com/muhammadsaadjadoon">GitHub</a><a href="https://www.linkedin.com/in/muhammad-saad-jadoon/">LinkedIn</a><a href="https://muhammadsaadjadoon.netlify.app">Portfolio</a></nav></footer>
    </div>
  )
}
