import { useMemo, useState, type FormEvent } from 'react'
import { Link, useLocation } from 'react-router-dom'
import { api } from '../api'
import { Secret } from '../parts/bits'
import { MIX } from '../parts/mix'
import Sculpture from '../parts/Sculpture'
import { useSession } from '../session'
import { useGuest } from './Front'

export default function Door({ mode }: { mode: 'login' | 'register' }) {
  const { user, setUser, toast, theme } = useSession()
  const { state } = useLocation()
  const guest = useGuest()
  const [f, setF] = useState({ name: '', email: '', password: '' })
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const up = mode === 'register', sheets = useMemo(() => ({ rows: MIX.rows, drift: MIX.drift, smooth: false }), [])
  const send = async (e: FormEvent) => {
    e.preventDefault(); setBusy(true); setError('')
    try {
      const r = up ? await api.register(f.name, f.email, f.password) : await api.login(f.email, f.password)
      setUser(r.user)
      if (up) toast(user?.guest ? 'Account created. Your monitors are safe.' : 'Account created')
    } catch (x) { setError((x as Error).message); setBusy(false) }
  }
  return (
    <div className="door">
      <main><Link to="/" className="name"><img src="/logo.svg" alt="" width="36" height="36" />DriftRadar</Link>
        <form onSubmit={(e) => void send(e)}><div><h1>{up ? 'Create your account' : 'Sign in'}</h1><p>{up ? <>Already have one? <Link to="/login" state={state}>Sign in</Link></> : <>New here? <Link to="/register" state={state}>Create an account</Link></>}</p></div>
          {error && <p className="alert" role="alert">{error}</p>}
          {up && <label className="field">Name<input value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} autoComplete="name" maxLength={80} required /></label>}
          <label className="field">Email<input type="email" value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} autoComplete="email" required /></label>
          <Secret label="Password" value={f.password} onChange={(password) => setF({ ...f, password })} fresh={up} />
          <button className="btn big" disabled={busy}>{busy ? 'One moment…' : up ? 'Create account' : 'Sign in'}</button>
          {!user && <button type="button" className="plain" onClick={() => void guest.start()} disabled={guest.busy}>Continue without an account</button>}</form></main>
      <div className="door-art" aria-hidden><Sculpture data={sheets} dark={theme === 'dark'} turn={-0.7} tilt={0.62} zoom={1.25} lift={-0.05} label="" /></div>
    </div>
  )
}
