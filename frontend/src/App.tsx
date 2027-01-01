import { useCallback, useEffect, useMemo, useState } from 'react'
import { Navigate, Outlet, Route, Routes, useLocation } from 'react-router-dom'
import { api, type User } from './api'
import { SessionContext } from './session'
import Frame from './parts/Frame'
import Case from './screens/Case'
import Door from './screens/Door'
import Front from './screens/Front'
import Guide from './screens/Guide'
import Monitor from './screens/Monitor'
import Monitors from './screens/Monitors'
import NewMonitor from './screens/NewMonitor'
import Paper from './screens/Paper'
import Settings from './screens/Settings'

const TITLES: Record<string, string> = { '/login': 'Sign in', '/register': 'Create account', '/app': 'Monitors', '/app/new': 'New monitor', '/app/guide': 'Guide', '/app/case-study': 'Case study', '/app/settings': 'Settings' }

/** After signing in, go back to the page the person wanted. */
function Return() {
  const from = (useLocation().state as { from?: string } | null)?.from
  return <Navigate to={from ?? '/app'} replace />
}

export default function App() {
  const [user, setUser] = useState<User | null>(null)
  const [ready, setReady] = useState(false)
  const [offline, setOffline] = useState('')
  const [notes, setNotes] = useState<{ id: number; text: string; bad: boolean }[]>([])
  const [scans, setScans] = useState(0)
  const [theme, setThemeState] = useState<'dark' | 'light'>(() => (document.documentElement.dataset.theme === 'dark' ? 'dark' : 'light'))
  const { pathname, search } = useLocation()

  const toast = useCallback((text: string, bad = false) => {
    const id = Date.now() + Math.random()
    setNotes((n) => [...n.slice(-2), { id, text, bad }])
    setTimeout(() => setNotes((n) => n.filter((x) => x.id !== id)), bad ? 6000 : 3200)
  }, [])
  const setTheme = useCallback((t: 'dark' | 'light') => {
    document.documentElement.dataset.theme = t
    try { localStorage.setItem('driftradar-theme', t) } catch { /* storage can be blocked */ }
    setThemeState(t)
  }, [])
  const refresh = useCallback(() => { api.scans().then((a) => setScans(a.length), () => undefined) }, [])
  useEffect(() => {
    api.me().then((r) => { setUser(r.user); setReady(true) }, (e: Error) => { setOffline(e.message); setReady(true) })
    const out = () => setUser(null)
    window.addEventListener('driftradar-signed-out', out)
    return () => window.removeEventListener('driftradar-signed-out', out)
  }, [])
  const userId = user?.id
  useEffect(() => { if (userId) refresh() }, [userId, refresh])
  useEffect(() => {
    window.scrollTo(0, 0)
    document.title = TITLES[pathname] ? `${TITLES[pathname]} | DriftRadar` : 'DriftRadar'
  }, [pathname])

  const session = useMemo(() => ({ user, setUser, toast, theme, setTheme, scans, refresh }), [user, toast, theme, setTheme, scans, refresh])
  const gate = !ready ? <p className="wait" role="status">Opening DriftRadar…</p> : user ? <Outlet /> : <Navigate to="/login" replace state={{ from: pathname + search }} />
  const inside = ready && user && !user.guest
  return (
    <SessionContext.Provider value={session}>
      {offline && <p className="alert" role="alert">{offline}</p>}
      <Routes>
        <Route path="/" element={<Front />} />
        <Route path="/login" element={inside ? <Return /> : <Door key="in" mode="login" />} />
        <Route path="/register" element={inside ? <Return /> : <Door key="up" mode="register" />} />
        <Route element={gate}>
          <Route path="/app/monitors/:id/report" element={<Paper />} />
          <Route path="/app" element={<Frame />}>
            <Route index element={<Monitors />} />
            <Route path="new" element={<NewMonitor />} />
            <Route path="monitors/:id" element={<Monitor />} />
            <Route path="guide" element={<Guide />} />
            <Route path="case-study" element={<Case />} />
            <Route path="settings" element={<Settings />} />
          </Route>
        </Route>
        <Route path="*" element={<Navigate to={user ? '/app' : '/'} replace />} />
      </Routes>
      <div className="toasts" aria-live="polite">{notes.map((n) => <p key={n.id} className={n.bad ? 'bad' : ''}>{n.text}</p>)}</div>
    </SessionContext.Provider>
  )
}
