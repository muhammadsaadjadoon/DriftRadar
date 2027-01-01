import { useEffect, useRef } from 'react'

/**
 * A feature as a sculpture of cut paper. Each sheet is one period and its outline is how the values were spread then.
 * The newest sheet stands in front. Sheets that still look like the training period are blue, sheets that moved away turn orange.
 */
export interface Sheets { rows: number[][]; drift: (number | null)[]; smooth: boolean }
interface Props { data: Sheets; at?: number; dark?: boolean; turn?: number; tilt?: number; zoom?: number; lift?: number; side?: number; still?: boolean; label: string }

const VERT = `#version 300 es
in vec3 pos; in vec3 paint; in vec4 info; // info: 0 front or 1 top edge, own height, height of the sheet in front, sheet number
uniform mat4 view; uniform float grow, sheets, at;
out vec3 vPaint; out vec3 vPos; out vec4 vInfo; out float vFar;
float rise(float i) { float t = clamp(grow * 2.2 - (1. - i / sheets) * 1.2, 0., 1.); return 1. - pow(1. - t, 4.); }
void main() {
  float g = rise(info.w), lift = abs(info.w - at) < .5 ? .035 : 0.;
  vec3 p = vec3(pos.x, pos.y * g + (pos.y > .0001 ? lift : 0.), pos.z);
  gl_Position = view * vec4(p, 1.);
  vPaint = paint; vPos = p; vInfo = vec4(info.x, info.y * g + lift, info.z * rise(info.w + 1.), info.w); vFar = gl_Position.w;
}`
const FRAG = `#version 300 es
precision highp float;
in vec3 vPaint; in vec3 vPos; in vec4 vInfo; in float vFar;
uniform vec3 page; uniform float at, sheets, dark;
out vec4 color;
void main() {
  vec3 c = vPaint;
  bool mine = abs(vInfo.w - at) < .5;
  if (vInfo.x > .5) {
    float slope = clamp(dFdx(vPos.y) * 0. + normalize(cross(dFdx(vPos), dFdy(vPos))).y, 0., 1.);
    c = mix(c, vec3(1.), mix(.62, .34, dark)) * mix(.86, 1.05, slope);
  } else {
    float up = clamp(vPos.y / max(vInfo.y, .02), 0., 1.);
    c *= mix(.80, 1.04, smoothstep(0., 1., up));
    // The sheet in front throws a soft shadow on this one.
    float near = vInfo.z - vPos.y;
    c *= 1. - .42 * smoothstep(-.10, .035, near) * (1. - .3 * dark);
    c += .07 * smoothstep(.022, 0., vInfo.y - vPos.y);
    c *= 1. - .10 * smoothstep(-.5, 1.1, vPos.x);
  }
  float away = 1. - vInfo.w / max(sheets - 1., 1.);
  c = mix(c, page, .42 * away * away);
  if (at > -.5 && !mine) c = mix(c, mix(page, vec3(dot(c, vec3(.3, .6, .1))), .35), .42);
  color = vec4(c, 1.);
}`
const FLOOR_V = `#version 300 es
in vec2 pos; uniform mat4 view; uniform vec2 half_; out vec2 uv; void main() { uv = pos; gl_Position = view * vec4(pos.x * half_.x * 1.5, -.002, pos.y * half_.y * 1.4, 1.); }`
const FLOOR_F = `#version 300 es
precision highp float; in vec2 uv; uniform vec2 half_; uniform vec3 shade; uniform float grow; out vec4 color;
void main() { vec2 p = vec2(uv.x * 1.5 - .05, uv.y * 1.4 + .02); vec2 q = max(abs(p) - vec2(.90), 0.); float d = length(q * vec2(half_.x, half_.y)); color = vec4(shade, .34 * grow * exp(-d * d * 26.)); }`

const mix3 = (a: number[], b: number[], t: number) => a.map((v, i) => v + (b[i] - v) * t)
const rgb = (hex: string) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255)
const SCALE = { light: ['#0f5fc0', '#5f9fdc', '#d8c9a8', '#f2914a', '#ea4f12'].map(rgb), dark: ['#2f83e6', '#6aa9e8', '#c9b78e', '#f5954c', '#ff5e1f'].map(rgb) }
/** Blue below 0.1, sand around 0.15, orange above 0.25. The same scale as everywhere else in the app. */
export function paintOf(psi: number | null, dark: boolean): number[] {
  const s = SCALE[dark ? 'dark' : 'light'], stops = [0, 0.07, 0.15, 0.25, 0.6], v = Math.min(0.6, psi ?? 0)
  for (let i = 1; i < stops.length; i++) if (v <= stops[i]) return mix3(s[i - 1], s[i], (v - stops[i - 1]) / (stops[i] - stops[i - 1]))
  return s[4]
}

function outline(row: number[], smooth: boolean, top: number): { x: number; h: number }[] {
  const n = row.length, out: { x: number; h: number }[] = []
  const v = (i: number) => row[Math.max(0, Math.min(n - 1, i))]
  if (smooth) {
    const k = 4
    for (let i = 0; i <= (n - 1) * k; i++) {
      const f = i / k, j = Math.floor(f), t = f - j, [a, b, c, d] = [v(j - 1), v(j), v(j + 1), v(j + 2)]
      const h = b + 0.5 * t * (c - a + t * (2 * a - 5 * b + 4 * c - d + t * (3 * (b - c) + d - a)))
      out.push({ x: f / (n - 1), h: Math.max(0, h) / top })
    }
    return [{ x: -0.012, h: 0 }, ...out, { x: 1.012, h: 0 }]
  }
  const gap = 0.16 / n
  row.forEach((h, i) => {
    const a = i / n + gap, b = (i + 1) / n - gap, r = Math.min(0.012, (b - a) / 3)
    out.push({ x: a, h: 0 }, { x: a + 0.0005, h: (h / top) * 0.94 }, { x: a + r, h: h / top }, { x: b - r, h: h / top }, { x: b - 0.0005, h: (h / top) * 0.94 }, { x: b, h: 0 })
  })
  return out
}

const multiply = (a: Float32Array, b: Float32Array) => { const o = new Float32Array(16); for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) for (let k = 0; k < 4; k++) o[c * 4 + r] += a[k * 4 + r] * b[c * 4 + k]; return o }
function camera(aspect: number, turn: number, tilt: number, distance: number, lift: number, side: number): Float32Array {
  const f = 1 / Math.tan(0.28), near = 0.1, far = 30
  const proj = new Float32Array([f / aspect, 0, 0, 0, 0, f, 0, 0, 0, 0, (far + near) / (near - far), -1, 0, 0, (2 * far * near) / (near - far), 0])
  const [ct, st, cp, sp] = [Math.cos(turn), Math.sin(turn), Math.cos(tilt), Math.sin(tilt)]
  const view = new Float32Array([ct, st * sp, -st * cp, 0, 0, cp, sp, 0, st, -ct * sp, ct * cp, 0, side, lift, -distance, 1])
  return multiply(proj, view)
}

export default function Sculpture({ data, at = -1, dark = false, turn = -0.5, tilt = 0.5, zoom = 1, lift = -0.18, side = 0, still = false, label }: Props) {
  const ref = useRef<HTMLCanvasElement>(null)
  const live = useRef({ at, turn, tilt, zoom, lift, side })
  const poke = useRef<() => void>(() => undefined)
  useEffect(() => { live.current = { at, turn, tilt, zoom, lift, side }; poke.current() }, [at, turn, tilt, zoom, lift, side])
  useEffect(() => {
    const canvas = ref.current
    const gl = canvas?.getContext('webgl2', { antialias: true, alpha: true, premultipliedAlpha: false })
    if (!canvas || !gl) return
    const build = (v: string, f: string) => {
      const p = gl.createProgram()
      for (const [t, s] of [[gl.VERTEX_SHADER, v], [gl.FRAGMENT_SHADER, f]] as const) { const sh = gl.createShader(t)!; gl.shaderSource(sh, s); gl.compileShader(sh); gl.attachShader(p, sh) }
      gl.linkProgram(p)
      return gl.getProgramParameter(p, gl.LINK_STATUS) ? p : null
    }
    const paper = build(VERT, FRAG), floor = build(FLOOR_V, FLOOR_F)
    if (!paper || !floor) return

    const count = data.rows.length, width = 2.1, depth = Math.min(2.5, 0.5 + count * 0.062), step = depth / count, thick = step * 0.36
    const top = Math.max(...data.rows.flat(), 1e-6) / 0.92
    const lines = data.rows.map((r) => outline(r, data.smooth, top)), base = 0.016
    const verts: number[] = []
    const put = (x: number, y: number, z: number, paint: number[], kind: number, h: number, front: number, i: number) => verts.push((x - 0.5) * width, y, z, ...paint, kind, h, front, i)
    lines.forEach((line, i) => {
      const z = -depth / 2 + (i + 0.5) * step, paint = paintOf(data.drift[i], dark), ahead = lines[i + 1]
      for (let k = 0; k + 1 < line.length; k++) {
        const [a, b] = [line[k], line[k + 1]], ya = base + a.h, yb = base + b.h
        const fa = ahead ? base + ahead[k].h : 0, fb = ahead ? base + ahead[k + 1].h : 0
        const tri = (p: [number, number, number, number, number][], kind: number) => p.forEach(([x, y, zz, h, f]) => put(x, y, zz, paint, kind, h, f, i))
        tri([[a.x, 0, z, ya, fa], [b.x, 0, z, yb, fb], [b.x, yb, z, yb, fb], [a.x, 0, z, ya, fa], [b.x, yb, z, yb, fb], [a.x, ya, z, ya, fa]], 0)
        tri([[a.x, ya, z, ya, fa], [b.x, yb, z, yb, fb], [b.x, yb, z - thick, yb, fb], [a.x, ya, z, ya, fa], [b.x, yb, z - thick, yb, fb], [a.x, ya, z - thick, ya, fa]], 1)
      }
    })
    const mesh = gl.createVertexArray(), ground = gl.createVertexArray()
    gl.bindVertexArray(mesh)
    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer()); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(verts), gl.STATIC_DRAW)
    const wire = (p: WebGLProgram, name: string, size: number, stride: number, offset: number) => { const l = gl.getAttribLocation(p, name); if (l >= 0) { gl.enableVertexAttribArray(l); gl.vertexAttribPointer(l, size, gl.FLOAT, false, stride * 4, offset * 4) } }
    wire(paper, 'pos', 3, 10, 0); wire(paper, 'paint', 3, 10, 3); wire(paper, 'info', 4, 10, 6)
    gl.bindVertexArray(ground)
    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer()); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW)
    wire(floor, 'pos', 2, 2, 0)
    const at_ = (p: WebGLProgram, n: string) => gl.getUniformLocation(p, n)
    const calm = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
    const page = rgb(dark ? '#0c1622' : '#eef1f4')
    let frame = 0, last = 0, grow = calm || still ? 1 : 0, px = 0, py = 0, sx = 0, sy = 0, drag: [number, number, number, number] | null = null, yaw = 0, pitch = 0, seen = true, shownAt = live.current.at
    const draw = (now: number) => {
      frame = 0
      const dt = Math.min(0.05, last ? (now - last) / 1000 : 0.016); last = now
      const k = Math.min(window.devicePixelRatio || 1, 2), w = Math.round(canvas.clientWidth * k), h = Math.round(canvas.clientHeight * k)
      if (!w || !h) return
      if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h }
      grow = Math.min(1, grow + dt / 1.9)
      const ease = calm ? 1 : 1 - Math.exp(-dt * 5)
      sx += (px - sx) * ease; sy += (py - sy) * ease; shownAt = live.current.at
      const c = live.current, aspect = w / h
      const view = camera(aspect, c.turn + yaw + sx * 0.16, Math.max(0.12, Math.min(1.2, c.tilt + pitch + sy * 0.07)), (aspect < 1 ? 4.9 / Math.max(aspect, 0.55) * 0.86 : 4.9) / c.zoom, c.lift, c.side * Math.max(0, Math.min(1, (aspect - 0.7) / 0.6)))
      gl.viewport(0, 0, w, h); gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT)
      gl.enable(gl.BLEND); gl.blendFuncSeparate(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA, gl.ONE, gl.ONE_MINUS_SRC_ALPHA); gl.disable(gl.DEPTH_TEST)
      gl.useProgram(floor); gl.bindVertexArray(ground)
      gl.uniformMatrix4fv(at_(floor, 'view'), false, view); gl.uniform2f(at_(floor, 'half_'), width / 2, depth / 2); gl.uniform3fv(at_(floor, 'shade'), dark ? [0, 0.01, 0.03] : [0.13, 0.2, 0.28]); gl.uniform1f(at_(floor, 'grow'), grow)
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4)
      gl.enable(gl.DEPTH_TEST); gl.disable(gl.BLEND); gl.useProgram(paper); gl.bindVertexArray(mesh)
      gl.uniformMatrix4fv(at_(paper, 'view'), false, view); gl.uniform1f(at_(paper, 'grow'), grow); gl.uniform1f(at_(paper, 'sheets'), count); gl.uniform1f(at_(paper, 'at'), shownAt); gl.uniform3fv(at_(paper, 'page'), page); gl.uniform1f(at_(paper, 'dark'), dark ? 1 : 0)
      gl.drawArrays(gl.TRIANGLES, 0, verts.length / 10)
      if (grow < 1 || Math.abs(px - sx) + Math.abs(py - sy) > 0.002) wake()
    }
    const wake = () => { if (!frame && seen) frame = requestAnimationFrame(draw) }
    poke.current = wake
    const move = (e: PointerEvent) => {
      if (drag) { yaw = Math.max(-0.9, Math.min(0.9, drag[2] + (e.clientX - drag[0]) * 0.006)); pitch = Math.max(-0.35, Math.min(0.6, drag[3] + (e.clientY - drag[1]) * 0.004)) } else if (!calm) {
        const b = canvas.getBoundingClientRect()
        px = Math.max(-1, Math.min(1, ((e.clientX - b.left) / b.width) * 2 - 1)); py = Math.max(-1, Math.min(1, ((e.clientY - b.top) / b.height) * 2 - 1))
      }
      wake()
    }
    const down = (e: PointerEvent) => { if (e.pointerType === 'mouse') { drag = [e.clientX, e.clientY, yaw, pitch]; canvas.setPointerCapture(e.pointerId) } }
    const up = () => { drag = null }
    const box = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(wake)
    const eye = typeof IntersectionObserver === 'undefined' ? null : new IntersectionObserver(([e]) => { seen = e.isIntersecting; last = 0; wake() })
    box?.observe(canvas); eye?.observe(canvas)
    window.addEventListener('pointermove', move, { passive: true }); canvas.addEventListener('pointerdown', down); window.addEventListener('pointerup', up)
    wake()
    return () => { cancelAnimationFrame(frame); box?.disconnect(); eye?.disconnect(); window.removeEventListener('pointermove', move); canvas.removeEventListener('pointerdown', down); window.removeEventListener('pointerup', up); gl.deleteProgram(paper); gl.deleteProgram(floor) }
  }, [data, dark, still])
  return <canvas ref={ref} className="sculpture" role="img" aria-label={label} />
}
