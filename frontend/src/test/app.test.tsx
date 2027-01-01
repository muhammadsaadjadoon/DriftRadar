import { readFileSync } from 'node:fs'
import { fireEvent, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router-dom'
import { beforeEach, expect, test, vi } from 'vitest'
import App from '../App'
import type { CaseStudy, Scan } from '../api'
import { MIX } from '../parts/mix'
import { paintOf } from '../parts/Sculpture'
import { world } from '../parts/world'

const bank = JSON.parse(readFileSync('../backend/driftradar/case_study/results.json', 'utf8')) as CaseStudy
const r = bank.result
const scan: Scan = {
  id: 'x1', name: 'My model', file: 'a.csv', status: 'done', progress: 100, step: 'Finished', created: '2027-01-01T00:00:00Z', result: r, checks: [],
  setup: { target: r.target, time: r.time, train_end: '2023-08-01', test_start: '2026-01-01', test_end: null },
  summary: { state: 'slipping', drifted: 7, moving: 3, features: 14, rows: 150000, metric: 'auc', target: r.target, past: 0.797, future: 0.78, plan: 0.795, advice: 'Retrain with the stable plan', line: [[0.8, 'history'], [null, 'gap'], [0.78, 'future']], from: '2018-01-01', to: '2026-10-31' },
}
const user = { id: 1, name: 'Saad Jadoon', email: 's@example.com', role: 'AI Engineer', avatar: null, guest: false, since: '2027-01-01T00:00:00Z' }
const starts = ['2024-01-01', '2024-02-01', '2024-03-01', '2024-04-01', '2024-05-01', '2024-06-01']
const dataset = {
  id: 'd1', name: 'my_file.csv', rows: 600, preview: [['2024-01-01', null, 'Yes']], suggested: { target: 'y', time: 'day' }, times: { day: { unit: 'M', starts, rows: [100, 100, 100, 100, 100, 100], first: '2024-01-01', last: '2024-06-30', cut: '2024-05-01' } },
  columns: ['day', 'x', 'y'].map((name) => ({ name, kind: name === 'day' ? 'date' : 'number', unique: 2, missing_pct: 0, can_be_target: name !== 'day', can_be_time: name === 'day' })),
}
const check = { id: 'c1', name: 'june.csv', created: '2027-01-01T00:00:00Z', rows: 90, old: 10, from: '2026-06-01', to: '2026-06-30', features: [{ name: 'issue', psi: 0.4, level: 'drifted', before: 0.3, lost: false, importance: 0.4 }], lost: ['state'], extra: [], drifted: 1, moving: 0, score: null, said: 0.12 }
let me: typeof user | null
const calls: { url: string; method: string; body: string }[] = []
const reply = (body: unknown, status = 200) => Promise.resolve(new Response(status === 204 ? null : JSON.stringify(body), { status }))

beforeEach(() => {
  me = user; calls.length = 0
  vi.stubGlobal('fetch', vi.fn((url: string, init: RequestInit = {}) => {
    const method = init.method ?? 'GET'
    calls.push({ url, method, body: typeof init.body === 'string' ? init.body : '' })
    if (url === '/api/me') return reply({ user: me })
    if (url === '/api/auth/login') return reply({ detail: 'Email or password is not correct.' }, 401)
    if (url === '/api/samples') return reply([{ id: 'bikes', title: 'Bike rentals', about: 'How many?', source: 'Real' }])
    if (url === '/api/datasets') return reply(dataset, 201)
    if (url === '/api/scans' && method === 'POST') return reply({ ...scan, result: null }, 201)
    if (url === '/api/scans') return reply([scan])
    if (url.endsWith('/checks')) return reply(check, 201)
    if (url.startsWith('/api/scans/x1')) return reply(scan)
    if (url === '/api/case-study') return reply(bank)
    return reply({ detail: 'Not found' }, 404)
  }))
})
const open = (path: string) => render(<MemoryRouter initialEntries={[path]}><App /></MemoryRouter>)

test('landing page shows the real study', async () => {
  me = null
  open('/')
  expect(await screen.findByRole('button', { name: 'Try it first' })).toBeTruthy()
  expect(await screen.findByText('Every drifted feature dropped')).toBeTruthy()
  const mix = r.features.find((f) => f.name === 'product_group')!
  expect(MIX.rows).toEqual(mix.shape.rows)
  expect(MIX.drift).toEqual(mix.by_period)
})

test('private pages ask for a sign-in and show the error', async () => {
  me = null
  open('/app/guide')
  await userEvent.type(await screen.findByLabelText('Email'), 'a@b.co')
  await userEvent.type(screen.getByLabelText('Password'), 'not-the-password')
  await userEvent.click(screen.getByRole('button', { name: 'Sign in' }))
  expect((await screen.findByRole('alert')).textContent).toBe('Email or password is not correct.')
})

test('the two markers set the dates and never cross', async () => {
  open('/app/new')
  await userEvent.upload(await screen.findByTestId('file'), new File(['x'], 'my_file.csv'))
  const end = await screen.findByRole('slider', { name: 'End of training' }), start = screen.getByRole('slider', { name: 'Start of the test' })
  expect(screen.getByText('400 rows')).toBeTruthy()
  fireEvent.keyDown(start, { key: 'ArrowRight' })
  fireEvent.keyDown(end, { key: 'ArrowLeft' })
  expect(screen.getByText('300 rows')).toBeTruthy()
  fireEvent.keyDown(start, { key: 'ArrowLeft' }); fireEvent.keyDown(start, { key: 'ArrowLeft' }); fireEvent.keyDown(start, { key: 'ArrowLeft' })
  await userEvent.click(screen.getByRole('button', { name: 'Scan the model' }))
  expect(JSON.parse(calls.find((c) => c.url === '/api/scans' && c.method === 'POST')!.body)).toMatchObject({ name: 'My file', target: 'y', time: 'day', train_end: '2024-03-01', test_start: null })
})

test('diagnosis: pick a feature and move through time', async () => {
  open('/app/monitors/x1')
  expect(await screen.findByRole('heading', { name: 'Retrain with the stable plan' })).toBeTruthy()
  await userEvent.click(screen.getByRole('button', { name: /^Drifted\s*issue/ }))
  const about = screen.getByRole('complementary', { name: 'About issue' })
  expect(within(about).getByText(/40% of the model’s skill/)).toBeTruthy()
  fireEvent.change(screen.getByRole('slider', { name: 'Period' }), { target: { value: '28' } })
  expect(within(about).getByText('2025Q1 against training')).toBeTruthy()
})

test('retrain, new data and export', async () => {
  open('/app/monitors/x1?view=retrain')
  expect((await screen.findAllByText('clearly better')).length).toBe(2)
  await userEvent.click(screen.getByRole('button', { name: 'New data' }))
  await userEvent.upload(screen.getByTestId('file'), new File(['x'], 'june.csv'))
  expect(await screen.findByText('1 column missing: state')).toBeTruthy()
  expect(screen.getByText(/10 rows are from the training period/)).toBeTruthy()
  await userEvent.click(screen.getByRole('button', { name: /^Export/ }))
  expect(screen.getByRole('link', { name: /Retraining script/ }).getAttribute('href')).toBe('/api/scans/x1/retrain.py')
})

test('search opens with the keyboard and jumps', async () => {
  open('/app')
  await screen.findByRole('heading', { level: 1, name: 'Monitors' })
  fireEvent.keyDown(window, { key: 'k', ctrlKey: true })
  await userEvent.type(await screen.findByLabelText('Find a monitor or a page'), 'guide{Enter}')
  expect(await screen.findByRole('heading', { level: 1, name: 'Two ways a model goes wrong' })).toBeTruthy()
})

test('the guide tells the truth', () => {
  expect(world(0, 0).psi).toBeLessThan(0.01)
  expect(world(0, 1)).toMatchObject({ psi: world(0, 0).psi })
  expect(world(0, 1).after).toBeGreaterThan(0.2)
  expect(world(2.6, 0).after).toBeGreaterThan(world(1, 0).after)
})

test('colours follow the limits', () => {
  const [r1, , b1] = paintOf(0.02, false), [r2, , b2] = paintOf(0.3, false)
  expect(b1).toBeGreaterThan(r1)
  expect(r2).toBeGreaterThan(b2)
})

test.each([['/app', 'Monitors'], ['/app/case-study', 'A bank model meets 2026'], ['/app/settings', 'Settings'], ['/app/monitors/x1/report', 'My model']])('%s opens', async (path, title) => {
  open(path)
  expect(await screen.findByRole('heading', { level: 1, name: title })).toBeTruthy()
})
