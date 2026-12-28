"use client"

import { useState } from "react"
import { Check, Copy, Loader2, Radar, RefreshCw } from "lucide-react"
import { cn } from "@/lib/utils"
import type { DeskLog } from "@/components/desk/desk-panels"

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

type Snap = { label: string; price: number; chg1d: number; chg1m: number; group: string }
type Report = { report: string; language: string; generatedAt: string; snapshot: Snap[] }

const short = (label: string) => label.split(" (")[0]

export function MacroReportPanel({ log }: { log: DeskLog }) {
  const [language, setLanguage] = useState("English")
  const [data, setData] = useState<Report | null>(null)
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
      setData(json as Report)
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
      await navigator.clipboard.writeText(data.report)
      setCopied(true)
      setTimeout(() => setCopied(false), 1800)
    } catch {
      setError("Copy failed — select the text and copy it manually.")
    }
  }

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex flex-col gap-2 border-b border-border px-3 py-2.5">
        <p className="text-xs leading-relaxed text-muted-foreground text-pretty">
          Regime, bias, 30-day scenarios and probabilities for Gold, DXY, WTI, Brent and 7 global indices — built from
          live prices and macro headlines.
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
            <p className="text-sm font-medium">NQAi Macro Intelligence</p>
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

        {data && (
          <div className={cn("flex flex-col gap-3 px-3 py-3", loading && "opacity-60")}>
            <div className="grid grid-cols-2 gap-1.5 sm:grid-cols-4">
              {data.snapshot
                .filter((s) => s.group === "core")
                .map((s) => (
                  <div key={s.label} className="rounded-md border border-border bg-background px-2 py-1.5">
                    <div className="truncate text-[11px] uppercase text-muted-foreground">{short(s.label)}</div>
                    <div className="font-mono text-sm tabular-nums">{s.price.toFixed(s.price < 50 ? 3 : 2)}</div>
                    <div
                      className={cn(
                        "font-mono text-[11px] tabular-nums",
                        s.chg1m >= 0 ? "text-emerald-500" : "text-destructive",
                      )}
                    >
                      1M {s.chg1m >= 0 ? "+" : ""}
                      {s.chg1m.toFixed(2)}%
                    </div>
                  </div>
                ))}
            </div>

            <pre className="whitespace-pre-wrap break-words font-sans text-sm leading-relaxed text-foreground">
              {data.report}
            </pre>

            <div className="flex items-center justify-between gap-2 border-t border-border pt-2">
              <span className="text-[11px] text-muted-foreground">
                NAFTAhub® NQAi · {new Date(data.generatedAt).toLocaleString()} · {data.language}
              </span>
              <button
                type="button"
                onClick={copy}
                className="inline-flex h-8 shrink-0 items-center gap-1 rounded-md border border-border px-2.5 text-[11px] font-medium uppercase tracking-wide hover:bg-accent"
              >
                {copied ? <Check className="size-3.5" aria-hidden /> : <Copy className="size-3.5" aria-hidden />}
                {copied ? "Copied" : "Copy"}
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  )
}
