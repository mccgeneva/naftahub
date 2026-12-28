"use client"

import { useEffect, useMemo, useState } from "react"
import { Loader2, RefreshCw, ChevronDown } from "lucide-react"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Badge } from "@/components/ui/badge"
import { ADMIN_PASSCODE } from "@/lib/admin-config"
import {
  DdReportView,
  DECISION_LABEL,
  RECOMMENDATION_LABEL,
  RISK_STYLE,
} from "@/components/due-diligence/dd-report-view"
import type { DueDiligenceRecord } from "@/lib/due-diligence-db"

type Row = DueDiligenceRecord & { requester: { name: string; email: string } }

export function DueDiligenceMonitor() {
  const [rows, setRows] = useState<Row[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [q, setQ] = useState("")
  const [openId, setOpenId] = useState<string | null>(null)

  async function load() {
    setLoading(true)
    setError(null)
    try {
      const res = await fetch("/api/admin/due-diligence", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ passcode: ADMIN_PASSCODE, op: "list" }),
      })
      const json = await res.json()
      if (!res.ok) throw new Error(json.error ?? "Could not load reports.")
      setRows(json.records)
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not load reports.")
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    void load()
  }, [])

  const filtered = useMemo(() => {
    const needle = q.trim().toLowerCase()
    if (!needle) return rows
    return rows.filter((r) =>
      [r.subject.name, r.requester.name, r.requester.email, r.id].some((v) => v?.toLowerCase().includes(needle)),
    )
  }, [rows, q])

  const highRisk = rows.filter((r) => r.report && (r.report.riskLevel === "high" || r.report.riskLevel === "critical")).length

  return (
    <Card className="min-w-0">
      <CardHeader className="gap-1">
        <div className="flex items-start justify-between gap-2">
          <div className="flex flex-col gap-1">
            <CardTitle className="text-base">Due Diligence monitoring</CardTitle>
            <CardDescription>
              Every counterparty investigation run by customers, with the requester, risk outcome and their decision.
            </CardDescription>
          </div>
          <Button variant="outline" size="icon" className="size-11 shrink-0" onClick={load} aria-label="Refresh">
            <RefreshCw className="size-4" aria-hidden />
          </Button>
        </div>
        <div className="flex flex-wrap gap-2 pt-2 text-xs">
          <Badge variant="outline">{rows.length} reports</Badge>
          <Badge variant="outline" className={RISK_STYLE.high}>
            {highRisk} high / critical
          </Badge>
        </div>
      </CardHeader>
      <CardContent className="flex flex-col gap-3">
        <Input
          value={q}
          onChange={(e) => setQ(e.target.value)}
          placeholder="Search counterparty, customer or report ID"
          className="h-11 text-base"
        />
        {loading ? (
          <p className="flex items-center gap-2 text-sm text-muted-foreground">
            <Loader2 className="size-4 animate-spin" aria-hidden /> Loading…
          </p>
        ) : error ? (
          <p className="text-sm text-destructive">{error}</p>
        ) : filtered.length === 0 ? (
          <p className="text-sm text-muted-foreground">No reports.</p>
        ) : (
          <ul className="flex flex-col gap-2">
            {filtered.map((r) => {
              const isOpen = openId === r.id
              return (
                <li key={r.id} className="rounded-lg border border-border">
                  <button
                    type="button"
                    aria-expanded={isOpen}
                    onClick={() => setOpenId(isOpen ? null : r.id)}
                    className="flex w-full min-w-0 flex-col gap-1 p-3 text-left"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <span className="min-w-0 truncate font-medium">{r.subject.name}</span>
                      <span className="flex shrink-0 items-center gap-1">
                        <Badge variant="outline" className={r.report ? RISK_STYLE[r.report.riskLevel] : ""}>
                          {r.report ? r.report.riskLevel.toUpperCase() : "FAILED"}
                        </Badge>
                        <ChevronDown className={`size-4 transition-transform ${isOpen ? "rotate-180" : ""}`} aria-hidden />
                      </span>
                    </div>
                    <span className="text-xs text-muted-foreground">
                      Requested by <span className="font-medium text-foreground">{r.requester.name}</span>
                      {r.requester.email ? ` (${r.requester.email})` : ""}
                    </span>
                    <span className="text-xs text-muted-foreground">
                      {new Date(r.createdAt).toLocaleString()}
                      {r.report ? ` · NQAi: ${RECOMMENDATION_LABEL[r.report.recommendation]}` : ""}
                      {` · Decision: ${r.decision ? DECISION_LABEL[r.decision] : "pending"}`}
                    </span>
                  </button>
                  {isOpen && (
                    <div className="border-t border-border p-3">
                      {r.decisionNote && <p className="pb-3 text-sm text-muted-foreground">Customer note: {r.decisionNote}</p>}
                      <DdReportView record={r} />
                    </div>
                  )}
                </li>
              )
            })}
          </ul>
        )}
      </CardContent>
    </Card>
  )
}
