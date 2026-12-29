"use client"

import { CheckCircle2, CircleAlert, CircleDashed, FileText, ExternalLink } from "lucide-react"
import { Badge } from "@/components/ui/badge"
import type { DueDiligenceRecord } from "@/lib/due-diligence-db"

export const RISK_STYLE: Record<string, string> = {
  low: "border-emerald-500/40 bg-emerald-500/10 text-emerald-600 dark:text-emerald-400",
  medium: "border-amber-500/40 bg-amber-500/10 text-amber-600 dark:text-amber-400",
  high: "border-orange-500/40 bg-orange-500/10 text-orange-600 dark:text-orange-400",
  critical: "border-destructive/40 bg-destructive/10 text-destructive",
}

export const RECOMMENDATION_LABEL: Record<string, string> = {
  proceed: "Proceed",
  review: "Review further",
  reject: "Reject",
}

export const DECISION_LABEL: Record<string, string> = {
  proceed: "Proceeding",
  request_info: "More information requested",
  reject: "Rejected",
}

const SEVERITY_DOT: Record<string, string> = {
  info: "bg-muted-foreground",
  low: "bg-emerald-500",
  medium: "bg-amber-500",
  high: "bg-destructive",
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="flex flex-col gap-2">
      <h3 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">{title}</h3>
      {children}
    </section>
  )
}

export function DdReportView({ record }: { record: DueDiligenceRecord }) {
  const r = record.report
  const newsStep = record.audit.find((a) => a.check === "Public records & adverse media")
  const articles =
    newsStep?.articles ??
    (newsStep?.sources ?? []).map((link) => ({
      title: link.replace(/^https?:\/\//, ""),
      link,
      date: "",
      adverse: false,
    }))
  return (
    <div className="flex flex-col gap-5">
      {r ? (
        <>
          <div className="flex flex-col gap-3 rounded-lg border border-border bg-muted/30 p-4">
            <div className="flex flex-wrap items-center gap-2">
              <Badge variant="outline" className={RISK_STYLE[r.riskLevel]}>
                {r.riskLevel.toUpperCase()} RISK
              </Badge>
              <Badge variant="outline">Recommendation: {RECOMMENDATION_LABEL[r.recommendation]}</Badge>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div className="flex flex-col gap-1">
                <span className="text-xs text-muted-foreground">Risk score</span>
                <div className="h-2 overflow-hidden rounded-full bg-muted">
                  <div
                    className={r.riskScore >= 70 ? "h-full bg-destructive" : r.riskScore >= 40 ? "h-full bg-amber-500" : "h-full bg-emerald-500"}
                    style={{ width: `${Math.min(100, Math.max(0, r.riskScore))}%` }}
                  />
                </div>
                <span className="font-mono text-sm tabular-nums">{Math.round(r.riskScore)}/100</span>
              </div>
              <div className="flex flex-col gap-1">
                <span className="text-xs text-muted-foreground">Confidence</span>
                <div className="h-2 overflow-hidden rounded-full bg-muted">
                  <div className="h-full bg-primary" style={{ width: `${Math.round(r.confidence * 100)}%` }} />
                </div>
                <span className="font-mono text-sm tabular-nums">{Math.round(r.confidence * 100)}%</span>
              </div>
            </div>
            <p className="text-pretty text-sm leading-relaxed">{r.summary}</p>
            {r.recommendationNotes && (
              <p className="text-pretty text-sm leading-relaxed text-muted-foreground">{r.recommendationNotes}</p>
            )}
          </div>

          {r.indicators.length > 0 && (
            <Section title="Risk indicators">
              <ul className="flex flex-col gap-2">
                {r.indicators.map((i, idx) => (
                  <li key={idx} className="flex gap-3 rounded-md border border-border p-3">
                    <span className={`mt-1.5 size-2 shrink-0 rounded-full ${SEVERITY_DOT[i.severity]}`} aria-hidden />
                    <div className="flex min-w-0 flex-col gap-0.5">
                      <span className="text-xs font-medium text-muted-foreground">
                        {i.category} · <span className="capitalize">{i.severity}</span>
                      </span>
                      <span className="text-pretty text-sm leading-relaxed">{i.finding}</span>
                      <span className="text-xs text-muted-foreground">
                        Source: {i.source}
                        {articles.length > 0 && /news/i.test(i.source) && (
                          <>
                            {" · "}
                            <a href="#dd-articles" className="text-primary underline underline-offset-2">
                              Open the articles
                            </a>
                          </>
                        )}
                      </span>
                    </div>
                  </li>
                ))}
              </ul>
            </Section>
          )}

          {articles.length > 0 && (
            <div id="dd-articles" className="scroll-mt-24">
              <Section title={`News articles found (${articles.length})`}>
                <p className="mb-2 text-xs leading-relaxed text-muted-foreground">
                  Tap an article to read it in full at its source. A matching name does not always mean the same person or
                  company.
                </p>
                <ul className="flex flex-col gap-2">
                  {articles.map((a, idx) => (
                    <li key={idx}>
                      <a
                        href={a.link}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="flex min-h-11 items-start gap-3 rounded-md border border-border p-3 active:bg-muted"
                      >
                        <ExternalLink className="mt-0.5 size-4 shrink-0 text-primary" aria-hidden />
                        <span className="flex min-w-0 flex-col gap-1">
                          <span className="text-pretty text-sm font-medium leading-snug text-primary">{a.title}</span>
                          <span className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                            {a.date && <span className="font-mono">{a.date}</span>}
                            {a.adverse && (
                              <Badge variant="outline" className="border-amber-500/40 text-amber-600 dark:text-amber-400">
                                Adverse keyword
                              </Badge>
                            )}
                          </span>
                        </span>
                        <span className="sr-only">(opens in a new tab)</span>
                      </a>
                    </li>
                  ))}
                </ul>
              </Section>
            </div>
          )}

          {r.documentFindings.length > 0 && (
            <Section title="Document review">
              <ul className="flex flex-col gap-2">
                {r.documentFindings.map((d, idx) => (
                  <li key={idx} className="flex flex-col gap-1 rounded-md border border-border p-3">
                    <span className="flex items-center gap-2 text-sm font-medium">
                      <FileText className="size-4 shrink-0 text-muted-foreground" aria-hidden />
                      <span className="truncate">{d.document}</span>
                    </span>
                    <span className="text-pretty text-sm leading-relaxed text-muted-foreground">{d.assessment}</span>
                    {d.issues.filter(Boolean).length > 0 && (
                      <ul className="ml-5 list-disc text-sm leading-relaxed">
                        {d.issues.filter(Boolean).map((x, j) => (
                          <li key={j}>{x}</li>
                        ))}
                      </ul>
                    )}
                  </li>
                ))}
              </ul>
            </Section>
          )}

          {r.missingItems.filter(Boolean).length > 0 && (
            <Section title="Missing information">
              <ul className="ml-5 list-disc text-sm leading-relaxed">
                {r.missingItems.filter(Boolean).map((x, i) => (
                  <li key={i}>{x}</li>
                ))}
              </ul>
            </Section>
          )}

          {r.nextSteps.filter(Boolean).length > 0 && (
            <Section title="Suggested next steps">
              <ol className="ml-5 list-decimal text-sm leading-relaxed">
                {r.nextSteps.filter(Boolean).map((x, i) => (
                  <li key={i}>{x}</li>
                ))}
              </ol>
            </Section>
          )}
        </>
      ) : (
        <p className="rounded-md border border-destructive/40 bg-destructive/10 p-3 text-sm text-destructive">
          The analysis could not be completed for this request. The checks that did run are listed below.
        </p>
      )}

      <Section title="Audit trail">
        <ol className="flex flex-col gap-2">
          {record.audit.map((a, idx) => (
            <li key={idx} className="flex gap-3 text-sm">
              {a.status === "done" ? (
                <CheckCircle2 className="mt-0.5 size-4 shrink-0 text-emerald-500" aria-hidden />
              ) : a.status === "partial" ? (
                <CircleAlert className="mt-0.5 size-4 shrink-0 text-amber-500" aria-hidden />
              ) : (
                <CircleDashed className="mt-0.5 size-4 shrink-0 text-muted-foreground" aria-hidden />
              )}
              <div className="flex min-w-0 flex-col gap-0.5">
                <span className="font-medium">
                  {a.check} <span className="font-normal text-muted-foreground">· {a.status === "done" ? "completed" : a.status}</span>
                </span>
                <span className="text-pretty leading-relaxed text-muted-foreground">{a.detail}</span>
                <span className="font-mono text-xs text-muted-foreground">{new Date(a.at).toLocaleString()}</span>
                {a.sources && a.sources.length > 0 && (
                  <ul className="flex flex-col gap-1 pt-1">
                    {a.sources.map((s, j) => (
                      <li key={j} className="min-w-0">
                        <a
                          href={s}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex max-w-full items-center gap-1 text-xs text-primary underline-offset-2 hover:underline"
                        >
                          <ExternalLink className="size-3 shrink-0" aria-hidden />
                          <span className="truncate">{s.replace(/^https?:\/\//, "")}</span>
                        </a>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            </li>
          ))}
        </ol>
      </Section>

      <p className="text-xs leading-relaxed text-muted-foreground">
        Decision-support tool only. This report is based on the evidence provided and public sources available at the time
        of the check. It is not a guarantee of legitimacy and does not replace your own compliance obligations.
      </p>
    </div>
  )
}
