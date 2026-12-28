"use client"

import { useId, useMemo, useState } from "react"
import { cn } from "@/lib/utils"

export type ChartSnap = { label: string; price: number; chg1d: number; chg1m: number; group: string; spark: number[] }

const short = (label: string) => label.split(" (")[0]
const fmt = (p: number) => p.toLocaleString("en-US", { maximumFractionDigits: p < 50 ? 4 : 2, minimumFractionDigits: 2 })
const signed = (n: number) => `${n >= 0 ? "+" : ""}${n.toFixed(2)}%`

function Frame({ title, meta, children }: { title: string; meta?: string; children: React.ReactNode }) {
  return (
    <section className="flex flex-col gap-2 rounded-md border border-border bg-background p-3">
      <div className="flex items-baseline justify-between gap-2">
        <h3 className="font-mono text-[11px] uppercase tracking-widest text-primary">{title}</h3>
        {meta && <span className="font-mono text-[10px] uppercase text-muted-foreground">{meta}</span>}
      </div>
      {children}
    </section>
  )
}

const W = 320
const H = 150
const PAD_R = 46
const PAD_T = 8
const PAD_B = 16

export function FeaturedChart({ snapshot }: { snapshot: ChartSnap[] }) {
  const usable = snapshot.filter((s) => (s.spark?.length ?? 0) > 1)
  const [active, setActive] = useState(() => usable.find((s) => /gold/i.test(s.label))?.label ?? usable[0]?.label)
  const [hover, setHover] = useState<number | null>(null)
  const gid = useId().replace(/:/g, "")
  const s = usable.find((x) => x.label === active) ?? usable[0]

  const geo = useMemo(() => {
    if (!s) return null
    const d = s.spark
    const min = Math.min(...d)
    const max = Math.max(...d)
    const span = max - min || Math.abs(max) * 0.01 || 1
    const lo = min - span * 0.08
    const hi = max + span * 0.08
    const iw = W - PAD_R
    const ih = H - PAD_T - PAD_B
    const x = (i: number) => (i / (d.length - 1)) * iw
    const y = (v: number) => PAD_T + (1 - (v - lo) / (hi - lo)) * ih
    const line = d.map((v, i) => `${i ? "L" : "M"}${x(i).toFixed(1)},${y(v).toFixed(1)}`).join("")
    const area = `${line}L${iw},${H - PAD_B}L0,${H - PAD_B}Z`
    const ticks = [0, 1, 2, 3].map((k) => lo + ((hi - lo) * (k + 0.5)) / 4)
    return { d, x, y, line, area, ticks, iw, min, max }
  }, [s])

  if (!s || !geo) return null
  const up = s.chg1m >= 0
  const stroke = up ? "#10b981" : "#ef4444"
  const idx = hover ?? geo.d.length - 1
  const val = geo.d[idx]
  const first = geo.d[0]

  const onMove = (e: React.PointerEvent<SVGSVGElement>) => {
    const r = e.currentTarget.getBoundingClientRect()
    const px = ((e.clientX - r.left) / r.width) * W
    const i = Math.round((Math.max(0, Math.min(geo.iw, px)) / geo.iw) * (geo.d.length - 1))
    setHover(i)
  }

  return (
    <Frame title="Price chart" meta="1M · daily">
      <div className="-mx-1 flex gap-1 overflow-x-auto px-1 pb-0.5" role="tablist" aria-label="Choose asset">
        {usable.map((x) => (
          <button
            key={x.label}
            type="button"
            role="tab"
            aria-selected={x.label === s.label}
            onClick={() => {
              setActive(x.label)
              setHover(null)
            }}
            className={cn(
              "h-7 shrink-0 rounded border px-2 font-mono text-[10px] uppercase tracking-wide",
              x.label === s.label
                ? "border-primary bg-primary text-primary-foreground"
                : "border-border text-muted-foreground hover:bg-accent",
            )}
          >
            {short(x.label)}
          </button>
        ))}
      </div>

      <div className="flex items-end justify-between gap-2">
        <div className="flex flex-col">
          <span className="text-sm font-semibold">{s.label}</span>
          <span className="font-mono text-xl tabular-nums leading-tight">{fmt(val)}</span>
        </div>
        <div className="flex flex-col items-end font-mono text-[11px] tabular-nums">
          <span className={val - first >= 0 ? "text-emerald-500" : "text-red-500"}>
            {signed(((val - first) / first) * 100)} {hover != null ? "vs start" : "1M"}
          </span>
          <span className={s.chg1d >= 0 ? "text-emerald-500" : "text-red-500"}>{signed(s.chg1d)} 1D</span>
        </div>
      </div>

      <svg
        viewBox={`0 0 ${W} ${H}`}
        className="h-44 w-full touch-none select-none"
        onPointerMove={onMove}
        onPointerDown={onMove}
        onPointerLeave={() => setHover(null)}
        role="img"
        aria-label={`${s.label} one-month price chart, ${signed(s.chg1m)}`}
      >
        <defs>
          <linearGradient id={`g${gid}`} x1="0" x2="0" y1="0" y2="1">
            <stop offset="0%" stopColor={stroke} stopOpacity="0.28" />
            <stop offset="100%" stopColor={stroke} stopOpacity="0" />
          </linearGradient>
        </defs>
        {geo.ticks.map((t) => (
          <g key={t}>
            <line
              x1={0}
              x2={geo.iw}
              y1={geo.y(t)}
              y2={geo.y(t)}
              className="stroke-border"
              strokeDasharray="2 3"
              strokeWidth={0.6}
            />
            <text x={geo.iw + 4} y={geo.y(t) + 3} className="fill-muted-foreground font-mono" fontSize={8}>
              {fmt(t)}
            </text>
          </g>
        ))}
        <path d={geo.area} fill={`url(#g${gid})`} />
        <path d={geo.line} fill="none" stroke={stroke} strokeWidth={1.6} strokeLinejoin="round" />
        <line
          x1={0}
          x2={geo.iw}
          y1={geo.y(first)}
          y2={geo.y(first)}
          stroke="currentColor"
          className="text-muted-foreground"
          strokeOpacity={0.5}
          strokeWidth={0.6}
        />
        {hover != null && (
          <line
            x1={geo.x(idx)}
            x2={geo.x(idx)}
            y1={PAD_T}
            y2={H - PAD_B}
            className="stroke-muted-foreground"
            strokeWidth={0.6}
          />
        )}
        <circle cx={geo.x(idx)} cy={geo.y(val)} r={2.6} fill={stroke} className="stroke-background" strokeWidth={1} />
        <rect x={geo.iw + 1} y={geo.y(val) - 6} width={PAD_R - 1} height={12} rx={1.5} fill={stroke} />
        <text x={geo.iw + 4} y={geo.y(val) + 3} fill="#fff" fontSize={8} className="font-mono" fontWeight={600}>
          {fmt(val)}
        </text>
        <text x={0} y={H - 3} className="fill-muted-foreground font-mono" fontSize={8}>
          -1M
        </text>
        <text x={geo.iw} y={H - 3} textAnchor="end" className="fill-muted-foreground font-mono" fontSize={8}>
          {hover != null ? `D-${geo.d.length - 1 - idx}` : "NOW"}
        </text>
      </svg>
      <p className="text-[10px] text-muted-foreground">Touch and drag the chart to read past values.</p>
    </Frame>
  )
}

export function PerformanceBars({ snapshot }: { snapshot: ChartSnap[] }) {
  const [period, setPeriod] = useState<"1D" | "1M">("1M")
  const rows = [...snapshot]
    .map((s) => ({ label: short(s.label), v: period === "1D" ? s.chg1d : s.chg1m }))
    .sort((a, b) => b.v - a.v)
  const maxAbs = Math.max(...rows.map((r) => Math.abs(r.v)), 0.01)

  return (
    <Frame title="Relative performance" meta={`${rows.length} markets`}>
      <div className="flex gap-1 self-start rounded-md border border-border p-0.5" role="tablist" aria-label="Period">
        {(["1D", "1M"] as const).map((p) => (
          <button
            key={p}
            type="button"
            role="tab"
            aria-selected={period === p}
            onClick={() => setPeriod(p)}
            className={cn(
              "h-7 rounded px-3 font-mono text-[10px] uppercase",
              period === p ? "bg-primary text-primary-foreground" : "text-muted-foreground",
            )}
          >
            {p}
          </button>
        ))}
      </div>
      <ul className="flex flex-col gap-1">
        {rows.map((r) => {
          const w = (Math.abs(r.v) / maxAbs) * 50
          const pos = r.v >= 0
          return (
            <li key={r.label} className="grid grid-cols-[5.5rem_1fr_3.5rem] items-center gap-2">
              <span className="truncate font-mono text-[10px] uppercase text-muted-foreground">{r.label}</span>
              <div className="relative h-3.5">
                <span className="absolute inset-y-0 left-1/2 w-px bg-border" aria-hidden />
                <span
                  className={cn("absolute inset-y-0.5 rounded-sm", pos ? "bg-emerald-500" : "bg-red-500")}
                  style={pos ? { left: "50%", width: `${w}%` } : { right: "50%", width: `${w}%` }}
                />
              </div>
              <span
                className={cn(
                  "text-right font-mono text-[11px] tabular-nums",
                  pos ? "text-emerald-500" : "text-red-500",
                )}
              >
                {signed(r.v)}
              </span>
            </li>
          )
        })}
      </ul>
    </Frame>
  )
}

export function ProbabilityColumns({ items }: { items: { label: string; value: number }[] }) {
  return (
    <div className="flex h-32 items-end gap-3 border-b border-border pb-1">
      {items.map((it) => {
        const v = Math.max(0, Math.min(100, Math.round(it.value)))
        const color = v >= 60 ? "bg-red-500" : v >= 35 ? "bg-amber-500" : "bg-emerald-500"
        return (
          <div key={it.label} className="flex h-full flex-1 flex-col items-center justify-end gap-1">
            <span className="font-mono text-xs font-semibold tabular-nums">{v}%</span>
            <div className="flex w-full flex-1 items-end rounded-t-sm bg-muted/60">
              <div className={cn("w-full rounded-t-sm", color)} style={{ height: `${v}%` }} />
            </div>
            <span className="text-center text-[10px] leading-tight text-muted-foreground">{it.label}</span>
          </div>
        )
      })}
    </div>
  )
}

export function DriverBalance({ drivers }: { drivers: { direction: "bullish" | "bearish" | "mixed" }[] }) {
  const n = drivers.length || 1
  const bull = drivers.filter((d) => d.direction === "bullish").length
  const bear = drivers.filter((d) => d.direction === "bearish").length
  const mixed = drivers.length - bull - bear
  const seg = [
    { k: "Bullish", c: "bg-emerald-500", v: bull },
    { k: "Mixed", c: "bg-amber-500", v: mixed },
    { k: "Bearish", c: "bg-red-500", v: bear },
  ]
  return (
    <div className="flex flex-col gap-1.5">
      <div className="flex h-2.5 overflow-hidden rounded-full bg-muted" aria-hidden>
        {seg.map((s) => (
          <span key={s.k} className={s.c} style={{ width: `${(s.v / n) * 100}%` }} />
        ))}
      </div>
      <div className="flex justify-between font-mono text-[10px] uppercase">
        {seg.map((s) => (
          <span key={s.k} className="flex items-center gap-1 text-muted-foreground">
            <span className={cn("size-2 rounded-sm", s.c)} aria-hidden />
            {s.k} {s.v}
          </span>
        ))}
      </div>
    </div>
  )
}
