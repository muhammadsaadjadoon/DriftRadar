export type Level = 'stable' | 'moving' | 'drifted'
export type Action = 'keep' | 'watch' | 'drop'
export type State = 'steady' | 'shifting' | 'slipping' | 'failing'
export type Metric = 'auc' | 'r2'
export type Zone = 'history' | 'gap' | 'future'

export interface User { id: number; name: string; email: string | null; role: string; avatar: string | null; guest: boolean; since: string }
export interface Range { score: number; low: number; high: number }
export interface Period { i: number; label: string; zone: Zone; rows: number; score: number | null; low: number | null; high: number | null; real: number | null; said: number | null; plan: number | null }
export interface Bin { label: string; then: number; now: number; result_then: number | null; result_now: number | null }
export interface Feature {
  name: string; kind: 'number' | 'text'; psi: number; usual: number; level: Level; test: string; size: number; p: number; importance: number; cost: number; by_period: (number | null)[]; bins: Bin[]
  shape: { kind: 'number' | 'text'; log: boolean; ticks: string[]; rows: number[][] }; drop_one: { gain: number; low: number; high: number } | null
  empty: [number, number]; signal: { then: number; now: number; could: number } | null; middle: [number, number] | null; beyond: number; new_values?: string[]; essential: boolean; action: Action; reason: string
}
export type VersionId = 'all' | 'plan' | 'strict' | 'weighted' | 'recent' | 'fresh'
export interface Version extends Range { id: VersionId; name: string; features: number; past: number | null; gain: number; gain_low: number; gain_high: number; error: number | null; said: number | null }
export interface Slice { rows: number; used: number; from: string; to: string; level: number | null }
export interface Result {
  target: string; time: string; task: 'binary' | 'multiclass' | 'regression'; classes: string[]; metric: Metric; notes: string[]; skipped: { name: string; why: string }[]; rows: number
  history: Slice; future: Slice; score: { past: Range; future: Range; change: number; low: number; high: number }; typical: [number, number] | null; unit: string; periods: Period[]; features: Feature[]
  apart: { auc: number; low: number; high: number; by: string[] }; plan: { drop: string[]; keep: string[]; strict: string[] }; versions: Version[]
  health: { state: State; drifted: number; moving: number; plan: 'better' | 'same' | 'worse' | null }; advice: { do: 'plan' | 'labels' | 'either' | 'watch' | 'nothing'; title: string; text: string }
}
export interface Summary {
  state: State; drifted: number; moving: number; features: number; rows: number; metric: Metric; target: string; past: number; future: number; plan: number | null; advice: string; line: [number | null, Zone][]; from: string; to: string
}
export interface ScanCard { id: string; name: string; file: string; status: 'running' | 'done' | 'failed'; progress: number; step: string; summary: Summary | null; created: string }
export interface Setup { target: string; time: string; train_end: string; test_start: string | null; test_end: string | null }
export interface Check {
  id: string; name: string; created: string; rows: number; old: number; from: string | null; to: string | null; features: { name: string; psi: number; level: Level; before: number; lost: boolean; importance: number }[]
  lost: string[]; extra: string[]; drifted: number; moving: number; score: (Range & { rows: number }) | null; said: number | null
}
export interface Scan extends ScanCard { setup: Setup; result: Result | null; checks: Check[] }
export interface Calendar { unit: string; starts: string[]; rows: number[]; first: string; last: string; cut: string }
export interface Dataset {
  id: string; name: string; title?: string; rows: number; columns: { name: string; kind: 'date' | 'number' | 'text'; unique: number; missing_pct: number; can_be_target: boolean; can_be_time: boolean }[]
  preview: (string | null)[][]; times: Record<string, Calendar>; suggested: { target: string | null; time: string | null; train_end?: string; test_start?: string | null }
}
export interface Sample { id: string; title: string; about: string; source: string }
type Trial = { score: number; gain: number; gain_low: number; gain_high: number }
export interface CaseStudy {
  result: Result; mix: { labels: string[]; series: Record<string, number[]> }
  others: { train_end: string; from: string; to: string; past: number; drop: string[]; all: Trial; plan?: Trial; strict?: Trial; fresh: Trial }[]
  alarms: { rows: number; tests: number; moving: number; drifted: number }[]; planted: { shift: number; psi: number; moving: number; drifted: number }[]
}

export class ApiError extends Error {
  status: number
  constructor(message: string, status: number) { super(message); this.status = status }
}

async function send(path: string, init: RequestInit = {}): Promise<Response> {
  let res: Response
  try {
    res = await fetch(`/api${path}`, { ...init, headers: { 'X-DriftRadar': '1', ...init.headers } })
  } catch (e) {
    if (e instanceof DOMException && e.name === 'AbortError') throw e
    throw new ApiError('The DriftRadar server is not answering. Start it with "python run.py" and try again.', 0)
  }
  if (!res.ok) {
    const body = await res.json().catch(() => null)
    let text = `The server could not finish this request (code ${res.status}).`
    if (typeof body?.detail === 'string') text = body.detail
    else if (Array.isArray(body?.detail)) text = explain(body.detail[0])
    if (res.status === 401 && path !== '/auth/login') window.dispatchEvent(new Event('driftradar-signed-out'))
    throw new ApiError(text, res.status)
  }
  return res
}

function explain(d: { loc?: string[]; msg?: string }): string {
  const field = d.loc?.at(-1) ?? ''
  if (field === 'email') return 'Enter a valid email address.'
  if (field === 'password' || field === 'new') return 'The password needs at least 8 characters.'
  if (field === 'name') return 'Enter a name with 1 to 80 characters.'
  return d.msg ?? 'Check the form and try again.'
}

const json = async <T,>(path: string, method = 'GET', body?: unknown, signal?: AbortSignal): Promise<T> => {
  const res = await send(path, { method, signal, ...(body === undefined ? {} : { body: JSON.stringify(body), headers: { 'Content-Type': 'application/json' } }) })
  return (res.status === 204 ? undefined : await res.json()) as T
}
const files = async <T,>(path: string, parts: Record<string, File>): Promise<T> => {
  const f = new FormData()
  for (const [k, v] of Object.entries(parts)) f.append(k, v)
  return (await send(path, { method: 'POST', body: f })).json() as Promise<T>
}

export const api = {
  me: () => json<{ user: User | null }>('/me'),
  register: (name: string, email: string, password: string) => json<{ user: User }>('/auth/register', 'POST', { name, email, password }),
  login: (email: string, password: string) => json<{ user: User }>('/auth/login', 'POST', { email, password }),
  guest: () => json<{ user: User }>('/auth/guest', 'POST'),
  logout: () => json<void>('/auth/logout', 'POST'),
  profile: (body: { name?: string; role?: string; avatar?: string }) => json<{ user: User }>('/me', 'PATCH', body),
  password: (current: string, next: string) => json<void>('/me/password', 'POST', { current, new: next }),
  deleteAccount: (password: string) => json<void>('/me/delete', 'POST', { password }),
  samples: () => json<Sample[]>('/samples'),
  useSample: (id: string) => json<Dataset>(`/datasets/sample/${id}`, 'POST'),
  upload: (file: File) => files<Dataset>('/datasets', { file }),
  scans: () => json<ScanCard[]>('/scans'),
  scan: (id: string, signal?: AbortSignal) => json<Scan>(`/scans/${id}`, 'GET', undefined, signal),
  newScan: (body: Setup & { dataset_id: string; name: string }) => json<ScanCard>('/scans', 'POST', body),
  rename: (id: string, name: string) => json<{ name: string }>(`/scans/${id}`, 'PATCH', { name }),
  rerun: (id: string, setup?: Setup) => json<ScanCard>(`/scans/${id}/rerun`, 'POST', setup),
  deleteScan: (id: string) => json<void>(`/scans/${id}`, 'DELETE'),
  check: (id: string, file: File) => files<Check>(`/scans/${id}/checks`, { file }),
  deleteCheck: (id: string, check: string) => json<void>(`/scans/${id}/checks/${check}`, 'DELETE'),
  caseStudy: () => json<CaseStudy>('/case-study'),
}

export const num = (n: number) => n.toLocaleString('en-US')
export const many = (n: number, one: string, more = `${one}s`) => `${num(n)} ${n === 1 ? one : more}`
export const pct = (v: number, digits = 0) => (v > 0 && v < 0.005 && !digits ? 'under 1%' : `${(v * 100).toFixed(digits)}%`)
export const unitOf = (m: Metric) => (m === 'auc' ? 'AUC' : 'R²')
export const sign = (v: number, digits = 3) => `${v > 0 ? '+' : v < 0 ? '−' : ''}${Math.abs(v).toFixed(digits)}`
export const fix = (v: number, digits = 3) => `${v < 0 ? '−' : ''}${Math.abs(v).toFixed(digits)}`
export const short = (v: number) => (Math.abs(v) >= 1000 ? num(Math.round(v)) : Number(v.toPrecision(3)).toString().replace('-', '−'))
export const day = (iso: string) => new Date(`${iso}T00:00:00`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })
export const list = (v: string[], most = 4) => (v.length > most ? `${v.slice(0, most).join(', ')} and ${v.length - most} more` : v.length < 2 ? v.join('') : `${v.slice(0, -1).join(', ')} and ${v.at(-1)}`)
export function ago(iso: string): string {
  const s = Math.max(0, (Date.now() - new Date(iso).getTime()) / 1000)
  if (s < 60) return 'just now'
  if (s < 3600) return `${Math.floor(s / 60)} min ago`
  if (s < 86400) return `${Math.floor(s / 3600)} h ago`
  return new Date(iso).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })
}
