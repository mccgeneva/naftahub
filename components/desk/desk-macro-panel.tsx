"use client"

import { useState } from "react"
import { Check, Copy, Download, Loader2, Radar, RefreshCw } from "lucide-react"
import { cn } from "@/lib/utils"
import { downloadFile } from "@/lib/download-file"
import type { DeskLog } from "@/components/desk/desk-panels"
import type { MacroReport } from "@/app/api/desk/macro/route"

const LANGUAGES = [
  "English",
  "Italiano",
  "Français",
  "Deutsch",
  "Español",
  "Português",
  "Nederlands",
  "Русский",
  "العربية",
  "中文",
  "日本語",
  "Türkçe",
]

type Snap = { label: string; price: number; chg1d: number; chg1m: number; group: string; spark: number[] }
type Payload = { report: MacroReport; language: string; generatedAt: string; snapshot: Snap[] }
type Tag = MacroReport["topStory"]["tag"]
type Item = MacroReport["monetary"][number]

const short = (label: string) => label.split(" (")[0]
const fmtPrice = (p: number) => p.toLocaleString("en-US", { maximumFractionDigits: p < 50 ? 4 : 2, minimumFractionDigits: 2 })
const signed = (n: number) => `${n >= 0 ? "+" : ""}${n.toFixed(2)}%`

const TAG_STYLE: Record<Tag, string> = {
  critical: "border-red-500/40 bg-red-500/10 text-red-500",
  high: "border-amber-500/40 bg-amber-500/10 text-amber-500",
  med: "border-cyan-500/40 bg-cyan-500/10 text-cyan-500",
  low: "border-emerald-500/40 bg-emerald-500/10 text-emerald-500",
}
const TAG_LABEL: Record<Tag, string> = { critical: "Critical", high: "High", med: "Medium", low: "Watch" }
const DIR_STYLE = { bullish: "text-emerald-500", bearish: "text-red-500", mixed: "text-amber-500" } as const
const BIAS_POS: Record<MacroReport["bias"][number]["bias"], number> = {
  StrongBear: 0,
  Bear: 25,
  Neutral: 50,
  Bull: 75,
  StrongBull: 100,
}

function Sparkline({ data, up }: { data: number[]; up: boolean }) {
  if (data.length < 2) return null
  const min = Math.min(...data)
  const max = Math.max(...data)
  const range = max - min || 1
  const pts = data.map((v, i) => `${(i / (data.length - 1)) * 100},${28 - ((v - min) / range) * 26}`).join(" ")
  return (
    <svg viewBox="0 0 100 30" preserveAspectRatio="none" className="h-7 w-full" aria-hidden>
      <polyline
        points={pts}
        fill="none"
        strokeWidth="1.6"
        vectorEffect="non-scaling-stroke"
        className={up ? "stroke-emerald-500" : "stroke-red-500"}
      />
    </svg>
  )
}

function TagPill({ tag }: { tag: Tag }) {
  return (
    <span className={cn("rounded border px-1.5 py-px font-mono text-[10px] uppercase tracking-wider", TAG_STYLE[tag])}>
      {TAG_LABEL[tag]}
    </span>
  )
}

function Section({ title, items }: { title: string; items: Item[] }) {
  return (
    <section className="flex flex-col gap-2 rounded-md border border-border bg-background p-3">
      <h3 className="font-mono text-[11px] uppercase tracking-widest text-primary">{title}</h3>
      {items.map((it, i) => (
        <article key={i} className="flex flex-col gap-1 border-t border-border pt-2 first-of-type:border-0 first-of-type:pt-0">
          <div className="flex items-start justify-between gap-2">
            <h4 className="text-sm font-semibold leading-snug text-pretty">{it.headline}</h4>
            <TagPill tag={it.tag} />
          </div>
          <p className="text-xs leading-relaxed text-muted-foreground">{it.body}</p>
        </article>
      ))}
    </section>
  )
}

function Meter({ label, value }: { label: string; value: number }) {
  const v = Math.max(0, Math.min(100, Math.round(value)))
  return (
    <div className="flex flex-col gap-1">
      <div className="flex justify-between font-mono text-[11px]">
        <span className="text-muted-foreground">{label}</span>
        <span className="tabular-nums">{v}%</span>
      </div>
      <div className="h-1.5 overflow-hidden rounded-full bg-muted">
        <div
          className={cn("h-full rounded-full", v >= 60 ? "bg-red-500" : v >= 35 ? "bg-amber-500" : "bg-emerald-500")}
          style={{ width: `${v}%` }}
        />
      </div>
    </div>
  )
}

function toText(d: Payload): string {
  const r = d.report
  const sec = (t: string, items: Item[]) =>
    `${t.toUpperCase()}\n${items.map((i) => `- [${TAG_LABEL[i.tag]}] ${i.headline}\n  ${i.body}`).join("\n")}`
  return [
    `NQAi · NAFTAhub® Daily Intelligence Report — ${new Date(d.generatedAt).toUTCString()}`,
    `MARKETS\n${d.snapshot.map((s) => `${short(s.label)} ${fmtPrice(s.price)} (1D ${signed(s.chg1d)})`).join(" · ")}`,
    `REGIME: ${r.regime.name} — ${r.regime.justification}`,
    `TOP STORY: ${r.topStory.title}\n${r.topStory.summary}`,
    sec("Monetary Policy & Fed", r.monetary),
    sec("Europe & Global Central Banks", r.europe),
    sec("Gold Market Analysis", r.gold),
    sec("Equities & Geopolitics", r.equities),
    `GOLD IMPACT MATRIX\n${r.goldMatrix.map((g) => `- ${g.driver}: ${g.status} → ${g.impact} (${g.direction})`).join("\n")}`,
    `BIAS\n${r.bias.map((b) => `- ${b.asset}: ${b.bias} (${Math.round(b.confidence * 100)}%)`).join("\n")}`,
    `PROBABILITIES (30D): Crisis ${r.probabilities.crisis}% · Stagflation ${r.probabilities.stagflation}% · Policy compression ${r.probabilities.policyCompression}%`,
    `DESK CALL: ${r.deskCall}`,
    "Analytical decision support, not investment advice.",
  ].join("\n\n")
}

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!)

function toHtml(d: Payload): string {
  const r = d.report
  const tagColor: Record<Tag, string> = { critical: "#FF3B3B", high: "#FFB300", med: "#00C4FF", low: "#00D26A" }
  const dirColor = { bullish: "#00D26A", bearish: "#FF3B3B", mixed: "#FFB300" }
  const tick = [
    ...d.snapshot.map(
      (s) =>
        `<span>${esc(short(s.label))} <b>${fmtPrice(s.price)}</b> <i style="color:${s.chg1d >= 0 ? "#00D26A" : "#FF3B3B"}">${signed(s.chg1d)}</i></span>`,
    ),
    ...r.context.map((c) => `<span>${esc(c.label)} <b style="color:#FFB300">${esc(c.value)}</b></span>`),
  ].join("")
  const cards = d.snapshot
    .map(
      (s) =>
        `<div class="card"><div class="lbl">${esc(short(s.label))}</div><div class="px">${fmtPrice(s.price)}</div><div style="color:${s.chg1d >= 0 ? "#00D26A" : "#FF3B3B"}">${signed(s.chg1d)} · 1M ${signed(s.chg1m)}</div></div>`,
    )
    .join("")
  const sec = (t: string, items: Item[]) =>
    `<div class="panel"><h3>${esc(t)}</h3>${items
      .map(
        (i) =>
          `<div class="item"><span class="tag" style="color:${tagColor[i.tag]};border-color:${tagColor[i.tag]}">${TAG_LABEL[i.tag]}</span><h4>${esc(i.headline)}</h4><p>${esc(i.body)}</p></div>`,
      )
      .join("")}</div>`
  const rows = r.goldMatrix
    .map(
      (g) =>
        `<tr><td>${esc(g.driver)}</td><td>${esc(g.status)}</td><td>${esc(g.impact)}</td><td style="color:${dirColor[g.direction]};font-weight:600;text-transform:uppercase">${g.direction}</td></tr>`,
    )
    .join("")
  const date = new Date(d.generatedAt).toUTCString()
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>NQAi NAFTAhub Daily Report</title>
<link href="https://fonts.googleapis.com/css2?family=IBM+Plex+Mono:wght@400;600&display=swap" rel="stylesheet">
<style>
html,body{background:#000508!important;color:#e6edf3;margin:0;font-family:'IBM Plex Mono',monospace;font-size:14px;line-height:1.5}
body::after{content:"";position:fixed;inset:0;pointer-events:none;background:repeating-linear-gradient(0deg,rgba(0,196,255,.03) 0 1px,transparent 1px 3px)}
.top{position:sticky;top:0;z-index:5;background:#1564D4;display:flex;justify-content:space-between;align-items:center;padding:10px 16px;font-weight:600}
.top b{font-size:18px;letter-spacing:2px}
.tape{overflow:hidden;background:#020d1a;border-bottom:1px solid #0c2a4a}
.tape div{display:flex;gap:32px;width:max-content;padding:8px 0;animation:t 50s linear infinite;white-space:nowrap}
@keyframes t{to{transform:translateX(-50%)}}
.tape i{font-style:normal}
main{max-width:1100px;margin:0 auto;padding:16px;display:flex;flex-direction:column;gap:16px}
.grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(150px,1fr));gap:8px}
.card,.panel,.top-story,table,.foot{background:#020d1a;border:1px solid #0c2a4a;border-radius:6px}
.card{padding:10px}.lbl{color:#7d8da1;font-size:11px;text-transform:uppercase}.px{font-size:17px;font-weight:600}
.top-story{padding:16px;border-left:3px solid #FF3B3B}.top-story h2{margin:6px 0;font-size:20px}
.cols{display:grid;grid-template-columns:1fr 1fr;gap:16px}@media(max-width:720px){.cols{grid-template-columns:1fr}}
.col{display:flex;flex-direction:column;gap:16px}.panel{padding:14px}.panel h3{color:#00C4FF;font-size:12px;letter-spacing:2px;text-transform:uppercase;margin:0 0 8px}
.item{border-top:1px solid #0c2a4a;padding-top:8px;margin-top:8px}.item:first-of-type{border:0;margin:0;padding:0}
.item h4{margin:4px 0;font-size:14px}.item p{margin:0;color:#9fb0c3;font-size:13px}
.tag{border:1px solid;border-radius:3px;padding:0 6px;font-size:10px;text-transform:uppercase;letter-spacing:1px}
table{width:100%;border-collapse:collapse;font-size:13px}th,td{padding:8px 10px;border-bottom:1px solid #0c2a4a;text-align:left;vertical-align:top}th{color:#7d8da1;font-size:11px;text-transform:uppercase}
.foot{padding:10px 14px;display:flex;flex-wrap:wrap;gap:16px;color:#7d8da1;font-size:11px}
</style></head><body>
<div class="top"><b>NQAi</b><span>NAFTAhub® · <span id="c"></span> UTC</span></div>
<div class="tape"><div>${tick}${tick}</div></div>
<main>
<div class="grid">${cards}</div>
<div class="top-story"><span class="tag" style="color:${tagColor[r.topStory.tag]};border-color:${tagColor[r.topStory.tag]}">${TAG_LABEL[r.topStory.tag]}</span><h2>${esc(r.topStory.title)}</h2><p>${esc(r.topStory.summary)}</p></div>
<div class="cols"><div class="col">${sec("Monetary Policy & Fed", r.monetary)}${sec("Europe & Global Central Banks", r.europe)}</div><div class="col">${sec("Gold Market Analysis", r.gold)}${sec("Equities & Broader Geopolitics", r.equities)}</div></div>
<div class="panel" style="padding:0;overflow-x:auto"><table><thead><tr><th>Driver</th><th>Status</th><th>Gold impact</th><th>Direction</th></tr></thead><tbody>${rows}</tbody></table></div>
<div class="panel"><h3>Regime · ${esc(r.regime.name)}</h3><p>${esc(r.regime.justification)}</p><p><b>Desk call:</b> ${esc(r.deskCall)}</p></div>
<div class="foot"><span>FEED: LIVE</span><span>REPORT DATE: ${esc(date)}</span><span>LANGUAGE: ${esc(d.language)}</span><span>NQAi · NAFTAhub®</span><span>Analytical decision support, not investment advice.</span></div>
</main>
<script>function u(){document.getElementById('c').textContent=new Date().toISOString().slice(11,19)}u();setInterval(u,1000)</script>
</body></html>`
}

export function MacroReportPanel({ log }: { log: DeskLog }) {
  const [language, setLanguage] = useState("English")
  const [data, setData] = useState<Payload | null>(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [copied, setCopied] = useState(false)

  const generate = async () => {
    setLoading(true)
    setError(null)
    try {
      const res = await fetch("/api/desk/macro", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ language }),
      })
      const json = await res.json()
      if (!res.ok) throw new Error(json.error || "The report could not be generated.")
      setData(json as Payload)
      log("NQAi macro report generated", { language })
    } catch (e) {
      setError(e instanceof Error ? e.message : "The report could not be generated.")
    } finally {
      setLoading(false)
    }
  }

  const copy = async () => {
    if (!data) return
    try {
      await navigator.clipboard.writeText(toText(data))
      setCopied(true)
      setTimeout(() => setCopied(false), 1800)
    } catch {
      setError("Copy failed — select the text and copy it manually.")
    }
  }

  const download = async () => {
    if (!data) return
    const url = URL.createObjectURL(new Blob([toHtml(data)], { type: "text/html" }))
    await downloadFile(url, "NQAi_NAFTAhub_Daily_Report.html")
    setTimeout(() => URL.revokeObjectURL(url), 10000)
    log("NQAi macro report downloaded", { language: data.language })
  }

  const r = data?.report

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex flex-col gap-2 border-b border-border px-3 py-2.5">
        <p className="text-xs leading-relaxed text-muted-foreground text-pretty">
          Daily geopolitical and market intelligence: live prices, top story, Fed, ECB, gold and equities, gold impact
          matrix and regime probabilities.
        </p>
        <div className="flex items-center gap-2">
          <label htmlFor="macro-lang" className="sr-only">
            Report language
          </label>
          <select
            id="macro-lang"
            value={language}
            onChange={(e) => setLanguage(e.target.value)}
            disabled={loading}
            className="h-9 min-w-0 flex-1 rounded-md border border-border bg-background px-2 text-base md:text-sm"
          >
            {LANGUAGES.map((l) => (
              <option key={l} value={l}>
                {l}
              </option>
            ))}
          </select>
          <button
            type="button"
            onClick={generate}
            disabled={loading}
            className="inline-flex h-9 shrink-0 items-center gap-1.5 rounded-md bg-primary px-3 text-xs font-semibold uppercase tracking-wide text-primary-foreground disabled:opacity-60"
          >
            {loading ? (
              <Loader2 className="size-3.5 animate-spin" aria-hidden />
            ) : data ? (
              <RefreshCw className="size-3.5" aria-hidden />
            ) : (
              <Radar className="size-3.5" aria-hidden />
            )}
            {loading ? "Analysing…" : data ? "Refresh" : "Generate"}
          </button>
        </div>
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto">
        {error && <p className="px-3 py-3 text-xs text-destructive">{error}</p>}

        {!data && !loading && !error && (
          <div className="flex flex-col items-center gap-2 px-6 py-10 text-center">
            <Radar className="size-6 text-primary" aria-hidden />
            <p className="text-sm font-medium">NQAi Daily Intelligence</p>
            <p className="text-xs leading-relaxed text-muted-foreground text-pretty">
              Pick a language and tap Generate. The report takes about 20–40 seconds.
            </p>
          </div>
        )}

        {loading && !data && (
          <div className="flex items-center justify-center gap-2 py-10 text-xs text-muted-foreground">
            <Loader2 className="size-4 animate-spin" aria-hidden /> Reading markets and building the report…
          </div>
        )}

        {data && r && (
          <div className={cn("flex flex-col gap-3 pb-3", loading && "opacity-60")}>
            <div className="overflow-hidden border-b border-border bg-muted/40" aria-label="Live market ticker">
              <div className="flex w-max animate-ticker items-center gap-6 whitespace-nowrap py-1.5 font-mono text-[11px]">
                {[0, 1].map((k) => (
                  <div key={k} className="flex items-center gap-6 pl-6" aria-hidden={k === 1}>
                    {data.snapshot.map((s) => (
                      <span key={s.label}>
                        <span className="text-muted-foreground">{short(s.label)}</span>{" "}
                        <span className="tabular-nums">{fmtPrice(s.price)}</span>{" "}
                        <span className={s.chg1d >= 0 ? "text-emerald-500" : "text-red-500"}>{signed(s.chg1d)}</span>
                      </span>
                    ))}
                    {r.context.map((c) => (
                      <span key={c.label}>
                        <span className="text-muted-foreground">{c.label}</span>{" "}
                        <span className="text-amber-500">{c.value}</span>
                      </span>
                    ))}
                  </div>
                ))}
              </div>
            </div>

            <div className="flex flex-col gap-3 px-3">
              <div className="grid grid-cols-2 gap-1.5 sm:grid-cols-3 lg:grid-cols-5">
                {data.snapshot.map((s) => (
                  <div key={s.label} className="flex flex-col rounded-md border border-border bg-background px-2 py-1.5">
                    <span className="truncate font-mono text-[10px] uppercase text-muted-foreground">{short(s.label)}</span>
                    <span className="font-mono text-sm tabular-nums">{fmtPrice(s.price)}</span>
                    <span
                      className={cn(
                        "font-mono text-[11px] tabular-nums",
                        s.chg1d >= 0 ? "text-emerald-500" : "text-red-500",
                      )}
                    >
                      {signed(s.chg1d)}
                    </span>
                    <Sparkline data={s.spark ?? []} up={s.chg1m >= 0} />
                  </div>
                ))}
              </div>

              <section className="flex flex-col gap-1.5 rounded-md border border-border border-l-4 border-l-red-500 bg-background p-3">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-mono text-[11px] uppercase tracking-widest text-muted-foreground">Top story</span>
                  <TagPill tag={r.topStory.tag} />
                </div>
                <h3 className="text-base font-semibold leading-snug text-balance">{r.topStory.title}</h3>
                <p className="text-sm leading-relaxed text-muted-foreground">{r.topStory.summary}</p>
              </section>

              <div className="grid gap-3 md:grid-cols-2">
                <div className="flex flex-col gap-3">
                  <Section title="Monetary Policy & Fed" items={r.monetary} />
                  <Section title="Europe & Global Central Banks" items={r.europe} />
                </div>
                <div className="flex flex-col gap-3">
                  <Section title="Gold Market Analysis" items={r.gold} />
                  <Section title="Equities & Geopolitics" items={r.equities} />
                </div>
              </div>

              <section className="flex flex-col gap-2 rounded-md border border-border bg-background p-3">
                <h3 className="font-mono text-[11px] uppercase tracking-widest text-primary">Gold impact matrix</h3>
                <ul className="flex flex-col">
                  {r.goldMatrix.map((g, i) => (
                    <li key={i} className="flex flex-col gap-0.5 border-t border-border py-2 first:border-0 first:pt-0">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-sm font-medium">{g.driver}</span>
                        <span className={cn("font-mono text-[11px] font-semibold uppercase", DIR_STYLE[g.direction])}>
                          {g.direction}
                        </span>
                      </div>
                      <span className="text-xs text-muted-foreground">
                        {g.status} · {g.impact}
                      </span>
                    </li>
                  ))}
                </ul>
              </section>

              <div className="grid gap-3 md:grid-cols-2">
                <section className="flex flex-col gap-2.5 rounded-md border border-border bg-background p-3">
                  <h3 className="font-mono text-[11px] uppercase tracking-widest text-primary">Asset bias</h3>
                  {r.bias.map((b) => (
                    <div key={b.asset} className="flex flex-col gap-1">
                      <div className="flex justify-between font-mono text-[11px]">
                        <span>{b.asset}</span>
                        <span className="text-muted-foreground">
                          {b.bias} · {Math.round(b.confidence * 100)}%
                        </span>
                      </div>
                      <div className="relative h-1.5 rounded-full bg-gradient-to-r from-red-500/50 via-muted to-emerald-500/50">
                        <span
                          className="absolute top-1/2 size-2.5 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-background bg-foreground"
                          style={{ left: `${BIAS_POS[b.bias]}%` }}
                        />
                      </div>
                    </div>
                  ))}
                </section>

                <section className="flex flex-col gap-2.5 rounded-md border border-border bg-background p-3">
                  <div className="flex flex-col gap-0.5">
                    <span className="font-mono text-[11px] uppercase tracking-widest text-primary">Regime</span>
                    <span className="text-sm font-semibold">{r.regime.name}</span>
                    <span className="text-xs leading-relaxed text-muted-foreground">{r.regime.justification}</span>
                  </div>
                  <Meter label="Crisis escalation" value={r.probabilities.crisis} />
                  <Meter label="Stagflation" value={r.probabilities.stagflation} />
                  <Meter label="Policy compression" value={r.probabilities.policyCompression} />
                </section>
              </div>

              <p className="rounded-md border border-primary/40 bg-primary/5 p-3 text-sm leading-relaxed">
                <span className="font-mono text-[11px] uppercase tracking-widest text-primary">Desk call </span>
                {r.deskCall}
              </p>

              <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border pt-2">
                <span className="text-[11px] text-muted-foreground">
                  NAFTAhub® NQAi · {new Date(data.generatedAt).toLocaleString()} · {data.language} · not investment
                  advice
                </span>
                <div className="flex gap-1.5">
                  <button
                    type="button"
                    onClick={copy}
                    className="inline-flex h-8 items-center gap-1 rounded-md border border-border px-2.5 text-[11px] font-medium uppercase tracking-wide hover:bg-accent"
                  >
                    {copied ? <Check className="size-3.5" aria-hidden /> : <Copy className="size-3.5" aria-hidden />}
                    {copied ? "Copied" : "Copy"}
                  </button>
                  <button
                    type="button"
                    onClick={download}
                    className="inline-flex h-8 items-center gap-1 rounded-md border border-border px-2.5 text-[11px] font-medium uppercase tracking-wide hover:bg-accent"
                  >
                    <Download className="size-3.5" aria-hidden />
                    HTML
                  </button>
                </div>
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  )
}
