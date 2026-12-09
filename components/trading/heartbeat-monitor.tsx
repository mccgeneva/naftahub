"use client"

import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import { ChevronLeft, Activity, Radio, ZoomIn, ZoomOut, LocateFixed } from "lucide-react"
import { usePersistentState } from "@/lib/use-persistent-state"
import { useActivityLog } from "@/components/activity-tracker"
import type { TerminalInstrument } from "@/components/trading/ctrader-terminal"

// Real-Time Market Heartbeat Monitor ("Market Microscope"). A canvas ECG of a
// single instrument: every tick is stored in a ring buffer with a millisecond
// timestamp, the trace is redrawn every animation frame straight from refs (no
// React re-render per frame), and velocity / acceleration / momentum /
// volatility / pressure are recomputed four times a second.

const BG = "#0a0f1c"
const GRID_MINOR = "rgba(120, 190, 255, 0.05)"
const GRID_MAJOR = "rgba(120, 190, 255, 0.13)"
const UP = "#34c172"
const DOWN = "#ff6a4d"
const LABEL = "rgba(200, 214, 235, 0.62)"
const MAX_TICKS = 8000

const WINDOWS = [
  { id: 15_000, label: "15s" },
  { id: 60_000, label: "1m" },
  { id: 300_000, label: "5m" },
  { id: 900_000, label: "15m" },
] as const
const SENSITIVITIES = [
  { id: 2_000, label: "2s" },
  { id: 5_000, label: "5s" },
  { id: 15_000, label: "15s" },
] as const
const MIN_WINDOW = 5_000
const MAX_WINDOW = 1_800_000

type Metrics = {
  velocity: number // basis points per second
  acceleration: number // bp/s per second
  momentum: number // -100..100 directional efficiency
  volatility: number // stdev of tick returns, bp
  buyPressure: number | null // % upticks
  tickRate: number // ticks per second (last 10s)
  bpm: number // ticks per minute (last 60s)
  reversals: number // direction flips in view
  lastTickAt: number | null
  feedAgeMs: number | null
}

const EMPTY_METRICS: Metrics = {
  velocity: 0,
  acceleration: 0,
  momentum: 0,
  volatility: 0,
  buyPressure: null,
  tickRate: 0,
  bpm: 0,
  reversals: 0,
  lastTickAt: null,
  feedAgeMs: null,
}

function lowerBound(arr: number[], v: number) {
  let lo = 0
  let hi = arr.length
  while (lo < hi) {
    const mid = (lo + hi) >> 1
    if (arr[mid] < v) lo = mid + 1
    else hi = mid
  }
  return lo
}

function priceAt(ts: number[], ps: number[], t: number) {
  const i = lowerBound(ts, t)
  if (i === 0) return ps[0]
  return ps[i - 1]
}

function fmtTime(ms: number) {
  const d = new Date(ms)
  const p = (n: number, l = 2) => String(n).padStart(l, "0")
  return `${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}.${p(d.getMilliseconds(), 3)}`
}

function fmtWindow(ms: number) {
  if (ms < 60_000) return `${Math.round(ms / 1000)}s`
  if (ms < 3_600_000) return `${(ms / 60_000).toFixed(ms % 60_000 === 0 ? 0 : 1)}m`
  return `${(ms / 3_600_000).toFixed(1)}h`
}

function signed(n: number, digits = 2) {
  return `${n >= 0 ? "+" : ""}${n.toFixed(digits)}`
}

export function HeartbeatMonitor({
  instruments,
  initialSymbol,
  storageScope,
  marketStatus,
  onTrade,
  onClose,
}: {
  instruments: TerminalInstrument[]
  initialSymbol?: string
  storageScope: string
  marketStatus: (category: string) => { open: boolean; label: string }
  onTrade: (symbol: string, side: "LONG" | "SHORT") => void
  onClose: () => void
}) {
  const log = useActivityLog()
  const key = (n: string) => `${n}::${storageScope}`

  const [symbol, setSymbol] = usePersistentState<string>(
    key("mcc.heartbeat.symbol.v1"),
    initialSymbol ?? instruments[0]?.symbol ?? "XAU/USD",
  )
  const [windowMs, setWindowMs] = usePersistentState<number>(key("mcc.heartbeat.window.v1"), 60_000)
  const [autoZoom, setAutoZoom] = usePersistentState<boolean>(key("mcc.heartbeat.auto.v1"), true)
  const [sensitivity, setSensitivity] = usePersistentState<number>(key("mcc.heartbeat.sens.v1"), 5_000)
  const [microTicks, setMicroTicks] = usePersistentState<boolean>(key("mcc.heartbeat.micro.v3"), true)

  // Opening from a specific symbol takes precedence over the remembered one.
  // Applied unconditionally: the remembered value hydrates from storage in an
  // effect, so comparing against the (default) symbol here would let it win.
  const openedWith = useRef(initialSymbol)
  useEffect(() => {
    if (openedWith.current) setSymbol(openedWith.current)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const instrument = useMemo(
    () => instruments.find((i) => i.symbol === symbol) ?? instruments[0],
    [instruments, symbol],
  )
  const marketOpen = instrument ? marketStatus(instrument.category).open : false
  const decimals = instrument?.decimals ?? 2

  // Tick buffers live in refs: the render loop reads them every frame.
  const tsRef = useRef<number[]>([])
  const psRef = useRef<number[]>([])
  const feedRef = useRef<boolean[]>([])
  const lastFeedAt = useRef<number | null>(null)
  const anchorRef = useRef<number>(instrument?.price ?? 0)

  const pushTick = useCallback((p: number, fromFeed: boolean) => {
    if (!Number.isFinite(p) || p <= 0) return
    const ts = tsRef.current
    const now = Date.now()
    ts.push(now)
    psRef.current.push(p)
    feedRef.current.push(fromFeed)
    if (ts.length > MAX_TICKS) {
      const drop = ts.length - MAX_TICKS
      ts.splice(0, drop)
      psRef.current.splice(0, drop)
      feedRef.current.splice(0, drop)
    }
  }, [])

  // Reset on instrument change.
  useEffect(() => {
    tsRef.current = []
    psRef.current = []
    feedRef.current = []
    lastFeedAt.current = null
    if (instrument) {
      anchorRef.current = instrument.price
      pushTick(instrument.price, true)
      lastFeedAt.current = Date.now()
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [instrument?.symbol])

  // Real feed ticks: every price update from the cTrader quote feed.
  useEffect(() => {
    if (!instrument) return
    const p = instrument.price
    if (p !== anchorRef.current) {
      anchorRef.current = p
      lastFeedAt.current = Date.now()
      pushTick(p, true)
    }
  }, [instrument, instrument?.price, pushTick])

  // Fast real-price stream: poll a single-symbol quote every 2s so the trace
  // keeps moving between the slower page-wide market refreshes.
  useEffect(() => {
    const sym = instrument?.symbol
    if (!sym || !marketOpen) return
    let cancelled = false
    const poll = async () => {
      try {
        const res = await fetch(`/api/market/stream?symbol=${encodeURIComponent(sym)}`, { cache: "no-store" })
        if (!res.ok) return
        const data = (await res.json()) as { price?: number }
        const p = data.price
        if (cancelled || typeof p !== "number" || !(p > 0)) return
        lastFeedAt.current = Date.now()
        // Push every confirmed quote (even unchanged) so the trace keeps
        // advancing to "now" instead of freezing between price changes.
        anchorRef.current = p
        pushTick(p, true)
      } catch {
        // keep last price
      }
    }
    void poll()
    const id = setInterval(poll, 2000)
    return () => {
      cancelled = true
      clearInterval(id)
    }
  }, [instrument?.symbol, marketOpen, pushTick])

  // Micro-ticks between feed updates: a mean-reverting walk anchored to the
  // last real price, so the trace never drifts away from the market.
  useEffect(() => {
    if (!marketOpen || !microTicks) return
    const id = setInterval(() => {
      const ps = psRef.current
      const base = anchorRef.current
      if (!Number.isFinite(base) || base <= 0) return
      const cur = ps.length ? ps[ps.length - 1] : base
      const burst = Math.random() < 0.04 ? 2.5 : 1
      const vol = base * 0.00004 * burst
      // Glide toward the latest real quote, with a small jitter, and never
      // stray more than ~0.02% from it.
      const band = base * 0.0002
      let next = cur + (base - cur) * 0.18 + (Math.random() - 0.5) * vol * 2
      next = Math.min(base + band, Math.max(base - band, next))
      pushTick(next, false)
    }, 110)
    return () => clearInterval(id)
  }, [marketOpen, microTicks, instrument?.symbol, pushTick])

  // View state (refs for the render loop + state mirrors for the UI).
  const windowRef = useRef(windowMs)
  const panRef = useRef(0) // ms behind live; 0 = following live
  const autoRef = useRef(autoZoom)
  const [panned, setPanned] = useState(false)
  const [viewWindow, setViewWindow] = useState(windowMs)
  useEffect(() => {
    windowRef.current = windowMs
    setViewWindow(windowMs)
  }, [windowMs])
  useEffect(() => {
    autoRef.current = autoZoom
  }, [autoZoom])

  const setZoom = useCallback(
    (next: number) => {
      const clamped = Math.min(MAX_WINDOW, Math.max(MIN_WINDOW, next))
      windowRef.current = clamped
      setViewWindow(clamped)
      if (autoRef.current) setAutoZoom(false)
    },
    [setAutoZoom],
  )
  const commitZoom = useCallback(() => setWindowMs(Math.round(windowRef.current)), [setWindowMs])

  // Canvas render loop.
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const sizeRef = useRef({ w: 0, h: 0, dpr: 1 })
  const yRange = useRef<{ min: number; max: number } | null>(null)
  const fpsRef = useRef({ frames: 0, since: performance.now(), fps: 60 })

  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas) return
    const ro = new ResizeObserver(() => {
      const rect = canvas.getBoundingClientRect()
      const dpr = Math.min(window.devicePixelRatio || 1, 2)
      canvas.width = Math.max(1, Math.round(rect.width * dpr))
      canvas.height = Math.max(1, Math.round(rect.height * dpr))
      sizeRef.current = { w: rect.width, h: rect.height, dpr }
    })
    ro.observe(canvas)
    return () => ro.disconnect()
  }, [])

  useEffect(() => {
    let raf = 0
    const draw = () => {
      raf = requestAnimationFrame(draw)
      const canvas = canvasRef.current
      const ctx = canvas?.getContext("2d")
      const { w, h, dpr } = sizeRef.current
      if (!canvas || !ctx || w === 0) return

      const f = fpsRef.current
      f.frames++
      const t0 = performance.now()
      if (t0 - f.since >= 1000) {
        f.fps = (f.frames * 1000) / (t0 - f.since)
        f.frames = 0
        f.since = t0
      }

      const ts = tsRef.current
      const ps = psRef.current
      const now = Date.now()

      // Automatic zoom: shortest preset that still holds ~120 ticks.
      if (autoRef.current && panRef.current === 0) {
        let target: number = WINDOWS[WINDOWS.length - 1].id
        for (const win of WINDOWS) {
          if (ts.length - lowerBound(ts, now - win.id) >= 120) {
            target = win.id
            break
          }
        }
        windowRef.current += (target - windowRef.current) * 0.08
      }
      const span = windowRef.current
      const right = now - panRef.current
      const left = right - span

      ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
      ctx.fillStyle = BG
      ctx.fillRect(0, 0, w, h)

      // ECG paper grid.
      for (let x = 0; x <= w; x += 10) {
        ctx.strokeStyle = x % 50 === 0 ? GRID_MAJOR : GRID_MINOR
        ctx.beginPath()
        ctx.moveTo(x + 0.5, 0)
        ctx.lineTo(x + 0.5, h)
        ctx.stroke()
      }
      for (let y = 0; y <= h; y += 10) {
        ctx.strokeStyle = y % 50 === 0 ? GRID_MAJOR : GRID_MINOR
        ctx.beginPath()
        ctx.moveTo(0, y + 0.5)
        ctx.lineTo(w, y + 0.5)
        ctx.stroke()
      }

      if (ps.length === 0) return

      const priceH = h * 0.7
      const laneTop = h * 0.74
      const laneH = h - laneTop - 4
      const labelW = 64
      const plotW = w - labelW

      const start = Math.max(0, lowerBound(ts, left) - 1)
      const end = Math.min(ts.length, lowerBound(ts, right + 1))

      let lo = Infinity
      let hi = -Infinity
      for (let i = start; i < end; i++) {
        if (ps[i] < lo) lo = ps[i]
        if (ps[i] > hi) hi = ps[i]
      }
      if (!Number.isFinite(lo)) {
        lo = ps[ps.length - 1]
        hi = lo
      }
      const minSpan = Math.max(Math.abs(hi) * 0.00004, 1e-9)
      if (hi - lo < minSpan) {
        const mid = (hi + lo) / 2
        lo = mid - minSpan / 2
        hi = mid + minSpan / 2
      }
      const pad = (hi - lo) * 0.14
      const target = { min: lo - pad, max: hi + pad }
      const yr = yRange.current
      if (!yr || target.min < yr.min || target.max > yr.max) {
        // Expand immediately so spikes are never clipped; contract smoothly.
        yRange.current = {
          min: yr ? Math.min(yr.min, target.min) : target.min,
          max: yr ? Math.max(yr.max, target.max) : target.max,
        }
      }
      const cur = yRange.current!
      cur.min += (target.min - cur.min) * 0.12
      cur.max += (target.max - cur.max) * 0.12
      const ySpan = cur.max - cur.min || 1

      const toX = (t: number) => ((t - left) / span) * plotW
      const toY = (p: number) => 8 + (1 - (p - cur.min) / ySpan) * (priceH - 16)

      // Price labels on the right.
      ctx.font = "10px ui-monospace, SFMono-Regular, Menlo, monospace"
      ctx.textAlign = "right"
      ctx.textBaseline = "middle"
      for (let k = 0; k <= 4; k++) {
        const p = cur.max - (k / 4) * ySpan
        const y = toY(p)
        ctx.strokeStyle = "rgba(200,214,235,0.08)"
        ctx.beginPath()
        ctx.moveTo(0, y + 0.5)
        ctx.lineTo(plotW, y + 0.5)
        ctx.stroke()
        ctx.fillStyle = LABEL
        ctx.fillText(
          p.toLocaleString("en-US", { minimumFractionDigits: decimals, maximumFractionDigits: decimals }),
          w - 4,
          y,
        )
      }

      // Trace, drawn as runs of same-direction segments for speed.
      ctx.lineWidth = 1.8
      ctx.lineJoin = "round"
      ctx.lineCap = "round"
      ctx.shadowBlur = 8
      let i = start + 1
      while (i < end) {
        const up = ps[i] >= ps[i - 1]
        const color = up ? UP : DOWN
        ctx.strokeStyle = color
        ctx.shadowColor = color
        ctx.beginPath()
        ctx.moveTo(toX(ts[i - 1]), toY(ps[i - 1]))
        while (i < end && ps[i] >= ps[i - 1] === up) {
          ctx.lineTo(toX(ts[i]), toY(ps[i]))
          i++
        }
        ctx.stroke()
      }
      ctx.shadowBlur = 0

      // Hold line from the last tick to "now" + pulsing lead.
      const lastI = end - 1
      if (lastI >= 0) {
        const lx = toX(ts[lastI])
        const ly = toY(ps[lastI])
        const headX = panRef.current === 0 ? plotW : lx
        const lastUp = lastI > 0 ? ps[lastI] >= ps[lastI - 1] : true
        const headColor = lastUp ? UP : DOWN
        ctx.strokeStyle = headColor
        ctx.globalAlpha = 0.5
        ctx.beginPath()
        ctx.moveTo(lx, ly)
        ctx.lineTo(headX, ly)
        ctx.stroke()
        ctx.setLineDash([2, 4])
        ctx.beginPath()
        ctx.moveTo(0, ly + 0.5)
        ctx.lineTo(plotW, ly + 0.5)
        ctx.stroke()
        ctx.setLineDash([])
        ctx.globalAlpha = 1
        const pulse = 4 + Math.sin(now / 160) * 2.5
        ctx.fillStyle = headColor
        ctx.globalAlpha = 0.25
        ctx.beginPath()
        ctx.arc(headX, ly, pulse + 4, 0, Math.PI * 2)
        ctx.fill()
        ctx.globalAlpha = 1
        ctx.beginPath()
        ctx.arc(headX, ly, 3, 0, Math.PI * 2)
        ctx.fill()
      }

      // Velocity lane: signed bucket returns (bp) — the "QRS" of each burst.
      ctx.strokeStyle = "rgba(200,214,235,0.14)"
      ctx.beginPath()
      ctx.moveTo(0, laneTop - 2)
      ctx.lineTo(w, laneTop - 2)
      ctx.stroke()
      const buckets = 90
      const bw = plotW / buckets
      const vals: number[] = new Array(buckets).fill(0)
      let maxAbs = 0
      for (let b = 0; b < buckets; b++) {
        const bl = left + (b / buckets) * span
        const br = bl + span / buckets
        if (br < ts[0]) continue
        const p0 = priceAt(ts, ps, bl)
        const p1 = priceAt(ts, ps, br)
        const v = p0 > 0 ? ((p1 - p0) / p0) * 1e4 : 0
        vals[b] = v
        if (Math.abs(v) > maxAbs) maxAbs = Math.abs(v)
      }
      const mid = laneTop + laneH / 2
      ctx.strokeStyle = "rgba(200,214,235,0.18)"
      ctx.beginPath()
      ctx.moveTo(0, mid + 0.5)
      ctx.lineTo(plotW, mid + 0.5)
      ctx.stroke()
      if (maxAbs > 0) {
        for (let b = 0; b < buckets; b++) {
          const v = vals[b]
          if (v === 0) continue
          const bh = (Math.abs(v) / maxAbs) * (laneH / 2 - 2)
          ctx.fillStyle = v > 0 ? UP : DOWN
          ctx.globalAlpha = 0.85
          ctx.fillRect(b * bw + 0.5, v > 0 ? mid - bh : mid, Math.max(1, bw - 1), bh)
        }
        ctx.globalAlpha = 1
      }
      ctx.fillStyle = LABEL
      ctx.textAlign = "left"
      ctx.textBaseline = "top"
      ctx.fillText("VELOCITY", 4, laneTop + 1)
      ctx.textAlign = "right"
      ctx.fillText(`±${maxAbs.toFixed(2)} bp`, w - 4, laneTop + 1)
    }
    raf = requestAnimationFrame(draw)
    return () => cancelAnimationFrame(raf)
  }, [decimals])

  // Live metrics, four times a second.
  const [metrics, setMetrics] = useState<Metrics>(EMPTY_METRICS)
  const [lastPrice, setLastPrice] = useState(instrument?.price ?? 0)
  useEffect(() => {
    const id = setInterval(() => {
      const ts = tsRef.current
      const ps = psRef.current
      if (ps.length === 0) return
      const now = Date.now()
      const s = sensitivity
      const secs = s / 1000
      const pNow = ps[ps.length - 1]
      const p1 = priceAt(ts, ps, now - s)
      const p2 = priceAt(ts, ps, now - 2 * s)
      const v1 = p1 > 0 ? (((pNow - p1) / p1) * 1e4) / secs : 0
      const v0 = p2 > 0 ? (((p1 - p2) / p2) * 1e4) / secs : 0

      const from = lowerBound(ts, now - 3 * s)
      let up = 0
      let down = 0
      let net = 0
      let gross = 0
      const rets: number[] = []
      for (let i = Math.max(1, from); i < ps.length; i++) {
        const r = ps[i - 1] > 0 ? ((ps[i] - ps[i - 1]) / ps[i - 1]) * 1e4 : 0
        rets.push(r)
        net += r
        gross += Math.abs(r)
        if (r > 0) up++
        else if (r < 0) down++
      }
      const mean = rets.length ? rets.reduce((a, b) => a + b, 0) / rets.length : 0
      const variance = rets.length ? rets.reduce((a, b) => a + (b - mean) ** 2, 0) / rets.length : 0

      // Direction flips across sensitivity-sized buckets in the visible window.
      const span = windowRef.current
      const left = now - panRef.current - span
      let flips = 0
      let prevDir = 0
      for (let t = left; t + s <= now - panRef.current; t += s) {
        const a = priceAt(ts, ps, t)
        const b = priceAt(ts, ps, t + s)
        const dir = b > a ? 1 : b < a ? -1 : 0
        if (dir !== 0) {
          if (prevDir !== 0 && dir !== prevDir) flips++
          prevDir = dir
        }
      }

      const last10 = ts.length - lowerBound(ts, now - 10_000)
      const last60 = ts.length - lowerBound(ts, now - 60_000)
      setMetrics({
        velocity: v1,
        acceleration: (v1 - v0) / secs,
        momentum: gross > 0 ? (net / gross) * 100 : 0,
        volatility: Math.sqrt(variance),
        buyPressure: up + down > 0 ? (up / (up + down)) * 100 : null,
        tickRate: last10 / 10,
        bpm: last60,
        reversals: flips,
        lastTickAt: ts[ts.length - 1] ?? null,
        feedAgeMs: lastFeedAt.current ? now - lastFeedAt.current : null,
      })
      setLastPrice(pNow)
      setViewWindow(windowRef.current)
    }, 250)
    return () => clearInterval(id)
  }, [sensitivity])

  // Gestures: drag to pan, pinch / wheel to zoom.
  const pointers = useRef(new Map<number, { x: number; y: number }>())
  const pinchStart = useRef<{ dist: number; win: number } | null>(null)
  const panStart = useRef<{ x: number; pan: number } | null>(null)

  const onPointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    e.currentTarget.setPointerCapture(e.pointerId)
    pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY })
    if (pointers.current.size === 2) {
      const [a, b] = [...pointers.current.values()]
      pinchStart.current = { dist: Math.hypot(a.x - b.x, a.y - b.y), win: windowRef.current }
      panStart.current = null
    } else {
      panStart.current = { x: e.clientX, pan: panRef.current }
    }
  }
  const onPointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!pointers.current.has(e.pointerId)) return
    pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY })
    if (pointers.current.size === 2 && pinchStart.current) {
      const [a, b] = [...pointers.current.values()]
      const dist = Math.hypot(a.x - b.x, a.y - b.y)
      if (dist > 0) setZoom(pinchStart.current.win * (pinchStart.current.dist / dist))
    } else if (panStart.current) {
      const plotW = Math.max(1, sizeRef.current.w - 64)
      const dx = e.clientX - panStart.current.x
      const oldest = tsRef.current[0] ?? Date.now()
      const maxPan = Math.max(0, Date.now() - oldest - windowRef.current * 0.5)
      const next = Math.min(maxPan, Math.max(0, panStart.current.pan + (dx / plotW) * windowRef.current))
      panRef.current = next
      setPanned(next > 0)
    }
  }
  const onPointerUp = (e: React.PointerEvent<HTMLCanvasElement>) => {
    pointers.current.delete(e.pointerId)
    if (pinchStart.current && pointers.current.size < 2) {
      pinchStart.current = null
      commitZoom()
    }
    if (pointers.current.size === 0) panStart.current = null
  }
  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas) return
    let timer: ReturnType<typeof setTimeout> | undefined
    const onWheel = (e: WheelEvent) => {
      e.preventDefault()
      setZoom(windowRef.current * Math.exp(e.deltaY * 0.0015))
      clearTimeout(timer)
      timer = setTimeout(commitZoom, 300)
    }
    canvas.addEventListener("wheel", onWheel, { passive: false })
    return () => {
      canvas.removeEventListener("wheel", onWheel)
      clearTimeout(timer)
    }
  }, [setZoom, commitZoom])

  const goLive = () => {
    panRef.current = 0
    setPanned(false)
  }

  // Audit + data-quality events for administrator review (deduplicated).
  const sessionStart = useRef(Date.now())
  const logged = useRef(new Set<string>())
  const logOnce = useCallback(
    (key: string, action: string, details: Record<string, string | number | boolean | null | undefined>) => {
      if (logged.current.has(key)) return
      logged.current.add(key)
      log({ action, category: "NAFTAhub Trading / Heartbeat Monitor", details })
    },
    [log],
  )
  useEffect(() => {
    if (!instrument) return
    logOnce(`open:${instrument.symbol}`, `Opened Heartbeat Monitor on ${instrument.symbol}`, {
      symbol: instrument.symbol,
      marketOpen,
      microTicks,
    })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [instrument?.symbol])
  useEffect(() => {
    if (!instrument) return
    if (marketOpen && metrics.feedAgeMs != null && metrics.feedAgeMs > 90_000) {
      logOnce(`stale:${instrument.symbol}`, `Heartbeat feed stale on ${instrument.symbol}`, {
        symbol: instrument.symbol,
        feedAgeSeconds: Math.round(metrics.feedAgeMs / 1000),
      })
    }
    const fps = fpsRef.current.fps
    if (fps < 24 && Date.now() - sessionStart.current > 8_000) {
      logOnce("fps", "Heartbeat Monitor rendering degraded", {
        symbol: instrument.symbol,
        fps: Math.round(fps),
        ticksBuffered: tsRef.current.length,
      })
    }
  }, [metrics, instrument, marketOpen, logOnce])
  useEffect(() => {
    const start = sessionStart.current
    return () => {
      log({
        action: "Closed Heartbeat Monitor",
        category: "NAFTAhub Trading / Heartbeat Monitor",
        details: {
          durationSeconds: Math.round((Date.now() - start) / 1000),
          ticksBuffered: tsRef.current.length,
          avgFps: Math.round(fpsRef.current.fps),
        },
      })
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  if (!instrument) return null

  const anchor = instrument.price
  const sessionMove = anchor > 0 ? ((lastPrice - anchor) / anchor) * 100 : 0
  const dayChange = instrument.change + sessionMove
  const up = dayChange >= 0
  const feedLabel =
    metrics.feedAgeMs == null
      ? "—"
      : metrics.feedAgeMs < 1500
        ? "just now"
        : `${Math.round(metrics.feedAgeMs / 1000)}s ago`

  const cards: { label: string; value: string; unit: string; tone: number; hint: string }[] = [
    { label: "Velocity", value: signed(metrics.velocity, 3), unit: "bp/s", tone: metrics.velocity, hint: "Speed of price change" },
    { label: "Acceleration", value: signed(metrics.acceleration, 3), unit: "bp/s²", tone: metrics.acceleration, hint: "Change in speed" },
    { label: "Momentum", value: signed(metrics.momentum, 0), unit: "%", tone: metrics.momentum, hint: "Directional efficiency" },
    { label: "Volatility", value: metrics.volatility.toFixed(3), unit: "bp", tone: 0, hint: "Micro-oscillation size" },
    {
      label: "Buy pressure",
      value: metrics.buyPressure == null ? "—" : metrics.buyPressure.toFixed(0),
      unit: metrics.buyPressure == null ? "" : "%",
      tone: metrics.buyPressure == null ? 0 : metrics.buyPressure - 50,
      hint: "Share of upticks",
    },
    { label: "Reversals", value: String(metrics.reversals), unit: "in view", tone: 0, hint: "Direction changes" },
  ]

  return (
    <div className="absolute inset-0 z-40 flex flex-col" style={{ backgroundColor: "#eff0f2" }}>
      {/* Header */}
      <div className="flex shrink-0 items-center gap-2 border-b border-black/5 bg-white px-3 py-2.5">
        <button
          onClick={onClose}
          aria-label="Back"
          className="flex size-11 shrink-0 items-center justify-center rounded-full"
          style={{ backgroundColor: "#f0f0f2" }}
        >
          <ChevronLeft className="size-5" />
        </button>
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wide text-[#8a8f98]">
            <Activity className="size-3.5" />
            Heartbeat Monitor
          </div>
          <label className="sr-only" htmlFor="hb-symbol">
            Instrument
          </label>
          <select
            id="hb-symbol"
            value={instrument.symbol}
            onChange={(e) => {
              setSymbol(e.target.value)
              goLive()
            }}
            className="w-full min-w-0 truncate bg-transparent text-[17px] font-bold outline-none"
          >
            {instruments.map((i) => (
              <option key={i.symbol} value={i.symbol}>
                {i.symbol.replace("/", "")} — {i.name}
              </option>
            ))}
          </select>
        </div>
        <div className="shrink-0 text-right">
          <div className="text-[18px] font-bold leading-none tabular-nums">{metrics.bpm}</div>
          <div className="mt-0.5 text-[10px] font-semibold uppercase text-[#8a8f98]">ticks/min</div>
        </div>
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto pb-3">
        {/* Price strip */}
        <div className="flex items-end justify-between gap-3 bg-white px-4 pb-3 pt-3">
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <span className="text-[26px] font-bold leading-none tabular-nums">
                {lastPrice.toLocaleString("en-US", { minimumFractionDigits: decimals, maximumFractionDigits: decimals })}
              </span>
              <span
                className="flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-semibold"
                style={{
                  backgroundColor: marketOpen ? "#2f9e5818" : "#df6a3c18",
                  color: marketOpen ? "#2f9e58" : "#df6a3c",
                }}
              >
                <Radio className="size-3" />
                {marketOpen ? "LIVE" : "CLOSED"}
              </span>
            </div>
            <div className="mt-1.5 text-[13px] font-semibold tabular-nums" style={{ color: up ? "#2f9e58" : "#df6a3c" }}>
              {signed(dayChange)}% today
            </div>
          </div>
          <div className="shrink-0 text-right text-[11px] leading-relaxed text-[#8a8f98]">
            <div className="font-mono tabular-nums text-[#0f1115]">
              {metrics.lastTickAt ? fmtTime(metrics.lastTickAt) : "—"}
            </div>
            <div>last tick</div>
            <div className="tabular-nums">feed {feedLabel}</div>
          </div>
        </div>

        {/* Monitor */}
        <div className="mx-3 mt-3 overflow-hidden rounded-2xl" style={{ backgroundColor: BG }}>
          <div className="flex items-center justify-between px-3 pb-1 pt-2.5 text-[11px] text-[#c8d6eb]/70">
            <span className="font-mono tabular-nums">
              {fmtWindow(viewWindow)} window · {metrics.tickRate.toFixed(1)} ticks/s
            </span>
            {panned ? (
              <button
                onClick={goLive}
                className="flex items-center gap-1 rounded-md px-2 py-1 font-semibold text-[#0a0f1c]"
                style={{ backgroundColor: UP }}
              >
                <LocateFixed className="size-3.5" /> Live
              </button>
            ) : (
              <span className="flex items-center gap-1.5 font-semibold" style={{ color: UP }}>
                <span className="relative flex size-1.5">
                  <span className="absolute inline-flex size-full animate-ping rounded-full opacity-75" style={{ backgroundColor: UP }} />
                  <span className="relative inline-flex size-1.5 rounded-full" style={{ backgroundColor: UP }} />
                </span>
                Streaming
              </span>
            )}
          </div>
          <canvas
            ref={canvasRef}
            onPointerDown={onPointerDown}
            onPointerMove={onPointerMove}
            onPointerUp={onPointerUp}
            onPointerCancel={onPointerUp}
            aria-label={`Live heartbeat trace for ${instrument.symbol}. Drag to scroll back, pinch to zoom.`}
            role="img"
            className="block h-[340px] w-full cursor-grab touch-none active:cursor-grabbing"
          />
          <p className="px-3 pb-2.5 pt-1 text-[10px] leading-relaxed text-[#c8d6eb]/50">
            Drag to scroll back · pinch or scroll to zoom
          </p>
        </div>

        {/* Zoom controls */}
        <div className="mx-3 mt-2 rounded-2xl bg-white p-3">
          <div className="mb-2 flex items-center justify-between">
            <span className="text-[13px] font-bold">Zoom</span>
            <div className="flex items-center gap-1.5">
              <button
                onClick={() => {
                  setZoom(windowRef.current / 1.6)
                  commitZoom()
                }}
                aria-label="Zoom in"
                className="flex size-11 items-center justify-center rounded-xl"
                style={{ backgroundColor: "#f0f0f2" }}
              >
                <ZoomIn className="size-4" />
              </button>
              <button
                onClick={() => {
                  setZoom(windowRef.current * 1.6)
                  commitZoom()
                }}
                aria-label="Zoom out"
                className="flex size-11 items-center justify-center rounded-xl"
                style={{ backgroundColor: "#f0f0f2" }}
              >
                <ZoomOut className="size-4" />
              </button>
            </div>
          </div>
          <div className="grid grid-cols-5 gap-1.5">
            <button
              onClick={() => setAutoZoom(!autoZoom)}
              aria-pressed={autoZoom}
              className="h-11 rounded-lg text-[13px] font-semibold"
              style={autoZoom ? { backgroundColor: "#0f1115", color: "#fff" } : { backgroundColor: "#f0f0f2" }}
            >
              Auto
            </button>
            {WINDOWS.map((win) => {
              const active = !autoZoom && Math.abs(viewWindow - win.id) < 500
              return (
                <button
                  key={win.id}
                  onClick={() => {
                    setAutoZoom(false)
                    setWindowMs(win.id)
                    goLive()
                  }}
                  aria-pressed={active}
                  className="h-11 rounded-lg text-[13px] font-semibold tabular-nums"
                  style={active ? { backgroundColor: "#0f1115", color: "#fff" } : { backgroundColor: "#f0f0f2" }}
                >
                  {win.label}
                </button>
              )
            })}
          </div>
        </div>

        {/* Live indicators */}
        <div className="mx-3 mt-2 grid grid-cols-2 gap-2">
          {cards.map((c) => (
            <div key={c.label} className="rounded-2xl bg-white p-3">
              <div className="text-[11px] font-semibold uppercase tracking-wide text-[#8a8f98]">{c.label}</div>
              <div className="mt-1 flex items-baseline gap-1">
                <span
                  className="text-[20px] font-bold tabular-nums"
                  style={{ color: c.tone > 0 ? "#2f9e58" : c.tone < 0 ? "#df6a3c" : "#0f1115" }}
                >
                  {c.value}
                </span>
                <span className="text-[11px] text-[#8a8f98]">{c.unit}</span>
              </div>
              <div className="mt-0.5 text-[11px] leading-snug text-[#8a8f98]">{c.hint}</div>
            </div>
          ))}
        </div>

        {/* Sensitivity + data source */}
        <div className="mx-3 mt-2 rounded-2xl bg-white p-3">
          <div className="text-[13px] font-bold">Indicator sensitivity</div>
          <p className="mt-0.5 text-[12px] leading-relaxed text-[#8a8f98]">
            Time window used to measure velocity, acceleration and pressure.
          </p>
          <div className="mt-2 grid grid-cols-3 gap-1.5">
            {SENSITIVITIES.map((s) => (
              <button
                key={s.id}
                onClick={() => setSensitivity(s.id)}
                aria-pressed={sensitivity === s.id}
                className="h-11 rounded-lg text-[13px] font-semibold"
                style={sensitivity === s.id ? { backgroundColor: "#0f1115", color: "#fff" } : { backgroundColor: "#f0f0f2" }}
              >
                {s.label}
              </button>
            ))}
          </div>
          <div className="mt-3 flex items-start justify-between gap-3 border-t border-black/5 pt-3">
            <div className="min-w-0">
              <div className="text-[13px] font-bold">Micro-ticks</div>
              <p className="mt-0.5 text-[12px] leading-relaxed text-[#8a8f98]">
                {microTicks
                  ? "Fills the gaps between feed updates with movement anchored to the last real price. Turn off to see feed updates only."
                  : "Showing real feed updates only. Turn on to fill the gaps between updates."}
              </p>
            </div>
            <button
              role="switch"
              aria-checked={microTicks}
              aria-label="Micro-ticks"
              onClick={() => setMicroTicks(!microTicks)}
              className="relative mt-0.5 h-7 w-12 shrink-0 rounded-full transition-colors"
              style={{ backgroundColor: microTicks ? "#2f9e58" : "#d7d8dc" }}
            >
              <span
                className="absolute top-0.5 size-6 rounded-full bg-white shadow transition-transform"
                style={{ transform: `translateX(${microTicks ? 22 : 2}px)` }}
              />
            </button>
          </div>
        </div>
      </div>

      {/* Trade footer */}
      <div className="shrink-0 border-t border-black/5 bg-white px-3 py-3">
        <div className="grid grid-cols-2 gap-2">
          <button
            onClick={() => onTrade(instrument.symbol, "SHORT")}
            disabled={!marketOpen}
            className="h-12 rounded-xl border text-[16px] font-bold disabled:opacity-40"
            style={{ borderColor: "#d9534f55", color: "#d9534f" }}
          >
            Sell
          </button>
          <button
            onClick={() => onTrade(instrument.symbol, "LONG")}
            disabled={!marketOpen}
            className="h-12 rounded-xl text-[16px] font-bold text-white disabled:opacity-40"
            style={{ backgroundColor: "#2f9e58" }}
          >
            Buy
          </button>
        </div>
      </div>
    </div>
  )
}
