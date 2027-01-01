import { useEffect, useMemo, useState } from 'react'
import { Link, NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom'
import { BookOpen, Landmark, Layers, LogOut, Moon, Plus, Search, Settings, Sun } from 'lucide-react'
import { api, type ScanCard } from '../api'
import { useSession } from '../session'
import { Box, Face } from './bits'

const PLACES = [['/app', 'Monitors', Layers], ['/app/guide', 'Guide', BookOpen], ['/app/case-study', 'Case study', Landmark], ['/app/settings', 'Settings', Settings]] as const

/** Jump anywhere by typing. Opens with Ctrl K, or Command K on a Mac. */
function Jump({ onClose }: { onClose: () => void }) {
  const navigate = useNavigate()
  const { theme, setTheme } = useSession()
  const [scans, setScans] = useState<ScanCard[]>([])
  const [q, setQ] = useState('')
  const [at, setAt] = useState(0)
  useEffect(() => { api.scans().then(setScans, () => undefined) }, [])
  const all = useMemo(() => [
    ...scans.map((s) => ({ key: s.id, text: s.name, note: s.file, go: () => navigate(`/app/monitors/${s.id}`) })),
    { key: 'new', text: 'New monitor', note: 'Upload a table', go: () => navigate('/app/new') },
    ...PLACES.map(([to, text]) => ({ key: to, text, note: 'Page', go: () => navigate(to) })),
    { key: 'theme', text: theme === 'dark' ? 'Use the light theme' : 'Use the dark theme', note: 'Appearance', go: () => setTheme(theme === 'dark' ? 'light' : 'dark') },
  ], [scans, navigate, theme, setTheme])
  const found = all.filter((x) => `${x.text} ${x.note}`.toLowerCase().includes(q.trim().toLowerCase())).slice(0, 9)
  const pick = (i: number) => { const x = found[i]; if (x) { onClose(); x.go() } }
  return (
    <Box title="Search" onClose={onClose} bare>
      <div className="jump"><div className="jump-in"><Search size={18} aria-hidden /><input autoFocus placeholder="Find a monitor or a page" aria-label="Find a monitor or a page" value={q} onChange={(e) => { setQ(e.target.value); setAt(0) }}
        onKeyDown={(e) => { if (e.key === 'ArrowDown') { e.preventDefault(); setAt((i) => Math.min(found.length - 1, i + 1)) } else if (e.key === 'ArrowUp') { e.preventDefault(); setAt((i) => Math.max(0, i - 1)) } else if (e.key === 'Enter') pick(at) }} /><kbd>Esc</kbd></div>
        <ul>{found.map((x, i) => <li key={x.key}><button className={i === at ? 'on' : ''} onPointerEnter={() => setAt(i)} onClick={() => pick(i)}>{x.text}<small>{x.note}</small></button></li>)}{!found.length && <li className="none">Nothing matches “{q}”.</li>}</ul></div>
    </Box>
  )
}

export default function Frame() {
  const { user, setUser, theme, setTheme, scans, toast } = useSession()
  const { pathname } = useLocation()
  const navigate = useNavigate()
  const [jump, setJump] = useState(false)
  useEffect(() => {
    const key = (e: KeyboardEvent) => { if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); setJump((j) => !j) } }
    window.addEventListener('keydown', key)
    return () => window.removeEventListener('keydown', key)
  }, [])
  if (!user) return null
  const leave = async () => {
    if (user.guest && scans > 0 && !window.confirm('You are a guest. If you leave now, your monitors are lost. Create an account to keep them. Leave anyway?')) return
    try { await api.logout() } catch (e) { toast((e as Error).message, true); return }
    navigate('/'); setUser(null)
  }
  return (
    <div className="frame">
      <a className="skip" href="#main">Skip to content</a>
      <nav className="rail" aria-label="Main">
        <Link to="/app" className="mark" aria-label="DriftRadar"><img src="/logo.svg" alt="" width="34" height="34" /></Link>
        {PLACES.map(([to, text, Icon]) => <NavLink key={to} to={to} end className={to === '/app' && pathname.startsWith('/app/monitors') ? 'active' : undefined}><Icon size={20} strokeWidth={1.8} aria-hidden /><span>{text}</span></NavLink>)}
      </nav>
      <div className="stage">
        <header className="strip">
          <button className="find" onClick={() => setJump(true)}><Search size={16} aria-hidden /><span>Search</span><kbd>Ctrl K</kbd></button>
          <div className="strip-end"><Link to="/app/new" className="btn"><Plus size={16} aria-hidden />New monitor</Link>
            <button className="icon" onClick={() => setTheme(theme === 'dark' ? 'light' : 'dark')} aria-label={theme === 'dark' ? 'Use the light theme' : 'Use the dark theme'}>{theme === 'dark' ? <Sun size={18} /> : <Moon size={18} />}</button>
            <Link to="/app/settings" className="who"><Face user={user} /><span>{user.name}</span></Link>
            <button className="icon" onClick={() => void leave()} aria-label="Sign out"><LogOut size={17} /></button></div>
        </header>
        {user.guest && <p className="guest">You are working as a guest. Monitors are deleted after three days. <Link to="/register">Create an account to keep them</Link></p>}
        <main id="main" tabIndex={-1}><Outlet /></main>
      </div>
      {jump && <Jump onClose={() => setJump(false)} />}
    </div>
  )
}
