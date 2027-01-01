/** The small world behind the guide: one feature, one result, and a model that learned from the past. */
const GRID = Array.from({ length: 121 }, (_, i) => -4 + (i * 8) / 120)
const bell = (x: number, m: number, s: number) => Math.exp(-(((x - m) / s) ** 2) / 2) / (s * 2.5066)
export const truth = (x: number, rule: number) => 0.5 + 0.34 * Math.sin(1.15 * x) * (1 - 1.6 * rule) + 0.05 * x
/** Trees cannot go beyond what they saw: outside the training range the answer stays flat. */
export const learned = (x: number) => truth(Math.max(-1.9, Math.min(1.9, x)), 0)
export function world(move: number, rule: number) {
  const then = GRID.map((x) => bell(x, -0.3, 0.8)), now = GRID.map((x) => bell(x, -0.3 + move, 0.8)), sum = (v: number[]) => v.reduce((a, b) => a + b, 0)
  const miss = (w: number[], k: number) => sum(w.map((p, i) => p * Math.abs(truth(GRID[i], k) - learned(GRID[i])))) / sum(w)
  const edge = (w: number[]) => { const out = Array<number>(10).fill(0); let c = 0; const total = sum(then); GRID.forEach((_, i) => { out[Math.min(9, Math.floor((c / total) * 10))] += w[i]; c += then[i] }); const s = sum(out); return out.map((v) => v / s + 1e-4) }
  const a = edge(then), b = edge(now)
  return { then, now, grid: GRID, before: miss(then, 0), after: miss(now, rule), psi: sum(a.map((p, i) => (b[i] - p) * Math.log(b[i] / p))) }
}
