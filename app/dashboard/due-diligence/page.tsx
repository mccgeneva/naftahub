"use client"

import { useRef, useState } from "react"
import useSWR from "swr"
import { toast } from "sonner"
import { ScanSearch, Loader2, Upload, X, ChevronLeft, Building2, User, ShieldCheck, CheckCircle2, AlertTriangle, XCircle, Info } from "lucide-react"

import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Textarea } from "@/components/ui/textarea"
import { Badge } from "@/components/ui/badge"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { CountryCombobox } from "@/components/country-combobox"
import {
  DdReportView,
  DECISION_LABEL,
  RECOMMENDATION_LABEL,
  RISK_STYLE,
} from "@/components/due-diligence/dd-report-view"
import type { DdDecision, DueDiligenceRecord } from "@/lib/due-diligence-db"

const fetcher = (url: string) =>
  fetch(url, { cache: "no-store" }).then(async (r) => {
    const j = await r.json()
    if (!r.ok) throw new Error(j.error ?? "Could not load reports.")
    return j as { records: DueDiligenceRecord[] }
  })

const LANGUAGES = ["English", "Italiano", "Français", "Deutsch", "Español", "中文", "العربية"]
const MAX_FILES = 4

export default function DueDiligencePage() {
  const { data, isLoading, mutate } = useSWR("/api/due-diligence", fetcher)
  const records = data?.records ?? []

  const [type, setType] = useState<"corporate" | "individual">("corporate")
  const [name, setName] = useState("")
  const [country, setCountry] = useState("")
  const [regNo, setRegNo] = useState("")
  const [email, setEmail] = useState("")
  const [website, setWebsite] = useState("")
  const [notes, setNotes] = useState("")
  const [language, setLanguage] = useState("English")
  const [files, setFiles] = useState<File[]>([])
  const [running, setRunning] = useState(false)
  const [scanning, setScanning] = useState(false)
  const [inspections, setInspections] = useState<Inspection[]>([])
  const [autoFilled, setAutoFilled] = useState<string[]>([])
  const fileRef = useRef<HTMLInputElement>(null)

  const [openId, setOpenId] = useState<string | null>(null)
  const [decisionNote, setDecisionNote] = useState("")
  const [deciding, setDeciding] = useState<DdDecision | null>(null)
  const open = records.find((r) => r.id === openId) ?? null

  async function scanDocuments(next: File[]) {
    if (!next.length) {
      setInspections([])
      setAutoFilled([])
      return
    }
    setScanning(true)
    try {
      const fd = new FormData()
      for (const f of next) fd.append("files", f)
      const res = await fetch("/api/due-diligence/extract", { method: "POST", body: fd, signal: AbortSignal.timeout(120000) })
      const json = await res.json().catch(() => ({}))
      if (!res.ok) {
        toast.error(json.error ?? "The documents could not be read.")
        return
      }
      const f = json.fields as ExtractedFields
      const filled: string[] = []
      const fill = (label: string, value: string, current: string, set: (v: string) => void) => {
        if (value && !current.trim()) {
          set(value)
          filled.push(label)
        }
      }
      if (f.type && !name.trim()) setType(f.type)
      fill("Name", f.name, name, setName)
      fill("Country", f.country, country, setCountry)
      fill(f.type === "corporate" ? "Registration number" : "ID number", f.registrationNumber, regNo, setRegNo)
      fill("Email", f.email, email, setEmail)
      fill("Website", f.website, website, setWebsite)
      setAutoFilled(filled)
      setInspections(json.inspections ?? [])
      const failed = (json.inspections ?? []).filter((i: Inspection) => i.status === "fail").length
      if (failed) toast.warning(`Documents read — ${failed} inspection(s) failed`)
      else toast.success(filled.length ? `Filled ${filled.length} field(s) from your documents` : "Documents read")
    } catch {
      toast.error("Reading the documents took too long. Fill the fields manually.")
    } finally {
      setScanning(false)
    }
  }

  function addFiles(list: FileList | null) {
    if (!list) return
    const next = [...files, ...Array.from(list)].slice(0, MAX_FILES)
    setFiles(next)
    if (fileRef.current) fileRef.current.value = ""
    void scanDocuments(next)
  }

  function removeFile(index: number) {
    const next = files.filter((_, j) => j !== index)
    setFiles(next)
    void scanDocuments(next)
  }

  async function submit() {
    if (name.trim().length < 2) {
      toast.error("Enter the customer or counterparty name.")
      return
    }
    setRunning(true)
    try {
      const fd = new FormData()
      fd.set("type", type)
      fd.set("name", name)
      fd.set("country", country)
      fd.set("registrationNumber", regNo)
      fd.set("email", email)
      fd.set("website", website)
      fd.set("notes", notes)
      fd.set("language", language)
      fd.set("inspections", JSON.stringify(inspections))
      for (const f of files) fd.append("files", f)
      const res = await fetch("/api/due-diligence", { method: "POST", body: fd, signal: AbortSignal.timeout(200000) })
      const json = await res.json().catch(() => ({}))
      if (json.record) {
        await mutate()
        setOpenId(json.record.id)
        setDecisionNote("")
      }
      if (!res.ok) {
        toast.error(json.error ?? "The investigation could not be completed.")
        return
      }
      toast.success("Audit report ready")
      setName("")
      setRegNo("")
      setEmail("")
      setWebsite("")
      setNotes("")
      setFiles([])
      setInspections([])
      setAutoFilled([])
    } catch {
      toast.error("The investigation took too long. Please try again.")
    } finally {
      setRunning(false)
    }
  }

  async function decide(decision: DdDecision) {
    if (!open) return
    setDeciding(decision)
    try {
      const res = await fetch("/api/due-diligence", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id: open.id, decision, note: decisionNote }),
      })
      const json = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(json.error ?? "Could not save the decision.")
      await mutate()
      toast.success(`Decision recorded: ${DECISION_LABEL[decision]}`)
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not save the decision.")
    } finally {
      setDeciding(null)
    }
  }

  if (open) {
    return (
      <div className="mx-auto flex w-full max-w-3xl flex-col gap-4 p-4 md:p-6">
        <Button variant="ghost" className="h-11 self-start" onClick={() => setOpenId(null)}>
          <ChevronLeft className="size-4" aria-hidden />
          All reports
        </Button>
        <Card className="min-w-0">
          <CardHeader className="gap-1">
            <CardDescription className="font-mono text-xs">{open.id}</CardDescription>
            <CardTitle className="text-balance text-lg">{open.subject.name}</CardTitle>
            <CardDescription>
              {open.subject.type === "corporate" ? "Company" : "Individual"}
              {open.subject.country ? ` · ${open.subject.country}` : ""} · {new Date(open.createdAt).toLocaleString()}
            </CardDescription>
          </CardHeader>
          <CardContent>
            <DdReportView record={open} />
          </CardContent>
        </Card>

        <Card className="min-w-0">
          <CardHeader className="gap-1">
            <CardTitle className="text-base">Your decision</CardTitle>
            <CardDescription>
              {open.decision
                ? `Recorded: ${DECISION_LABEL[open.decision]}${open.decidedAt ? ` · ${new Date(open.decidedAt).toLocaleString()}` : ""}. You can update it.`
                : "Record how you will proceed with this counterparty. This is kept in the audit trail."}
            </CardDescription>
          </CardHeader>
          <CardContent className="flex flex-col gap-3">
            {open.decision === "reject" ? (
              <p className="rounded-md border border-destructive/40 bg-destructive/10 p-3 text-sm leading-relaxed text-destructive">
                {`Blocked: payments, transfers and any service with "${open.subject.name}" are refused. Select Proceed to allow them again.`}
              </p>
            ) : (
              <p className="text-sm leading-relaxed text-muted-foreground">
                Choosing Reject blocks all payments, transfers and services with this entity across the platform. You can lift it any time by selecting Proceed here.
              </p>
            )}
            {open.decisionNote && <p className="text-sm text-muted-foreground">Note: {open.decisionNote}</p>}
            <Label htmlFor="dd-note">Note (optional)</Label>
            <Textarea
              id="dd-note"
              value={decisionNote}
              onChange={(e) => setDecisionNote(e.target.value)}
              placeholder="e.g. Asked for certified passport copy and proof of address"
              className="min-h-20 text-base"
            />
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
              <Button className="h-11" onClick={() => decide("proceed")} disabled={deciding !== null}>
                {deciding === "proceed" && <Loader2 className="size-4 animate-spin" aria-hidden />}
                Proceed
              </Button>
              <Button variant="outline" className="h-11" onClick={() => decide("request_info")} disabled={deciding !== null}>
                {deciding === "request_info" && <Loader2 className="size-4 animate-spin" aria-hidden />}
                Request more info
              </Button>
              <Button variant="destructive" className="h-11" onClick={() => decide("reject")} disabled={deciding !== null}>
                {deciding === "reject" && <Loader2 className="size-4 animate-spin" aria-hidden />}
                Reject
              </Button>
            </div>
          </CardContent>
        </Card>
      </div>
    )
  }

  return (
    <div className="mx-auto flex w-full max-w-3xl flex-col gap-4 p-4 md:p-6">
      <header className="flex flex-col gap-1">
        <h1 className="flex items-center gap-2 text-xl font-semibold">
          <ScanSearch className="size-5 text-primary" aria-hidden />
          Due Diligence
        </h1>
        <p className="text-pretty text-sm leading-relaxed text-muted-foreground">
          Check a customer or counterparty before doing business. NQAi reviews their KYC documents, public records and your
          own history with them, then returns an audit report. Reports are private to you.
        </p>
      </header>

      <Card className="min-w-0">
        <CardHeader className="gap-1">
          <CardTitle className="text-base">New investigation</CardTitle>
          <CardDescription>The more details and documents you add, the higher the confidence of the report.</CardDescription>
        </CardHeader>
        <CardContent className="flex flex-col gap-4">
          <div className="grid grid-cols-2 gap-2" role="radiogroup" aria-label="Counterparty type">
            {(["corporate", "individual"] as const).map((t) => (
              <Button
                key={t}
                type="button"
                role="radio"
                aria-checked={type === t}
                variant={type === t ? "default" : "outline"}
                className="h-11"
                onClick={() => setType(t)}
              >
                {t === "corporate" ? <Building2 className="size-4" aria-hidden /> : <User className="size-4" aria-hidden />}
                {t === "corporate" ? "Company" : "Individual"}
              </Button>
            ))}
          </div>

          <div className="flex flex-col gap-2">
            <Label>KYC documents ({files.length}/{MAX_FILES})</Label>
            <input
              ref={fileRef}
              type="file"
              multiple
              accept="application/pdf,image/jpeg,image/png,image/webp,.doc,.docx,application/msword,application/vnd.openxmlformats-officedocument.wordprocessingml.document"
              className="sr-only"
              id="dd-files"
              onChange={(e) => addFiles(e.target.files)}
            />
            {files.length > 0 && (
              <ul className="flex flex-col gap-2">
                {files.map((f, i) => (
                  <li key={`${f.name}-${i}`} className="flex items-center gap-2 rounded-md border border-border px-3 py-2 text-sm">
                    <span className="min-w-0 flex-1 truncate">{f.name}</span>
                    <span className="shrink-0 text-xs text-muted-foreground">{(f.size / 1024 / 1024).toFixed(1)} MB</span>
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon"
                      className="size-11 shrink-0"
                      aria-label={`Remove ${f.name}`}
                      onClick={() => removeFile(i)}
                      disabled={scanning}
                    >
                      <X className="size-4" aria-hidden />
                    </Button>
                  </li>
                ))}
              </ul>
            )}
            {files.length < MAX_FILES && (
              <Button type="button" variant="outline" className="h-11" onClick={() => fileRef.current?.click()} disabled={scanning}>
                <Upload className="size-4" aria-hidden />
                Add passport, ID, company extract…
              </Button>
            )}
            <p className="text-xs text-muted-foreground">
              PDF, Word (DOC/DOCX), JPG, PNG or WEBP, up to 10 MB each. Fields are filled automatically from the documents.
            </p>
            {scanning && (
              <p className="flex items-center gap-2 text-sm text-muted-foreground" role="status">
                <Loader2 className="size-4 animate-spin" aria-hidden />
                Reading documents and running inspections…
              </p>
            )}
            {!scanning && autoFilled.length > 0 && (
              <p className="text-sm text-muted-foreground">Filled from documents: {autoFilled.join(", ")}. Please check them.</p>
            )}
            {!scanning && inspections.length > 0 && <InspectionList items={inspections} />}
          </div>

          <div className="flex flex-col gap-2">
            <Label htmlFor="dd-name">{type === "corporate" ? "Company name" : "Full name"}</Label>
            <Input id="dd-name" value={name} onChange={(e) => setName(e.target.value)} className="h-11 text-base" />
          </div>

          <div className="flex flex-col gap-2">
            <Label>Country</Label>
            <CountryCombobox valueMode="name" value={country} onChange={setCountry} />
          </div>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div className="flex flex-col gap-2">
              <Label htmlFor="dd-reg">{type === "corporate" ? "Registration number" : "ID / passport number"}</Label>
              <Input id="dd-reg" value={regNo} onChange={(e) => setRegNo(e.target.value)} className="h-11 text-base" />
            </div>
            <div className="flex flex-col gap-2">
              <Label htmlFor="dd-email">Email</Label>
              <Input
                id="dd-email"
                type="email"
                inputMode="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                className="h-11 text-base"
              />
            </div>
          </div>

          <div className="flex flex-col gap-2">
            <Label htmlFor="dd-web">Website</Label>
            <Input
              id="dd-web"
              inputMode="url"
              value={website}
              onChange={(e) => setWebsite(e.target.value)}
              placeholder="https://"
              className="h-11 text-base"
            />
          </div>

          <div className="flex flex-col gap-2">
            <Label htmlFor="dd-notes">Context (optional)</Label>
            <Textarea
              id="dd-notes"
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="What deal is this for? Anything that worries you?"
              className="min-h-20 text-base"
            />
          </div>

          <div className="flex flex-col gap-2">
            <Label>Report language</Label>
            <Select value={language} onValueChange={setLanguage}>
              <SelectTrigger className="h-11 text-base">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {LANGUAGES.map((l) => (
                  <SelectItem key={l} value={l}>
                    {l}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          <Button className="h-12" onClick={submit} disabled={running || scanning}>
            {running ? <Loader2 className="size-4 animate-spin" aria-hidden /> : <ShieldCheck className="size-4" aria-hidden />}
            {running ? "Investigating… this can take a minute" : "Run due diligence"}
          </Button>
        </CardContent>
      </Card>

      <section className="flex flex-col gap-3">
        <h2 className="text-sm font-semibold">Your reports</h2>
        {isLoading ? (
          <p className="text-sm text-muted-foreground">Loading…</p>
        ) : records.length === 0 ? (
          <p className="rounded-md border border-dashed border-border p-4 text-sm text-muted-foreground">
            No investigations yet.
          </p>
        ) : (
          <ul className="flex flex-col gap-2">
            {records.map((r) => (
              <li key={r.id}>
                <button
                  type="button"
                  onClick={() => {
                    setOpenId(r.id)
                    setDecisionNote("")
                  }}
                  className="flex w-full min-w-0 flex-col gap-2 rounded-lg border border-border bg-card p-4 text-left transition-colors hover:bg-muted/50"
                >
                  <div className="flex items-start justify-between gap-2">
                    <span className="min-w-0 truncate font-medium">{r.subject.name}</span>
                    {r.report ? (
                      <Badge variant="outline" className={`shrink-0 ${RISK_STYLE[r.report.riskLevel]}`}>
                        {r.report.riskLevel.toUpperCase()}
                      </Badge>
                    ) : (
                      <Badge variant="outline" className="shrink-0">
                        Incomplete
                      </Badge>
                    )}
                  </div>
                  <span className="text-xs text-muted-foreground">
                    {new Date(r.createdAt).toLocaleDateString()}
                    {r.report ? ` · Recommends: ${RECOMMENDATION_LABEL[r.report.recommendation]}` : ""}
                    {r.decision ? ` · You: ${DECISION_LABEL[r.decision]}` : " · No decision yet"}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  )
}

type InspectionStatus = "pass" | "warn" | "fail" | "info"
interface Inspection {
  check: string
  status: InspectionStatus
  detail: string
}
interface ExtractedFields {
  type: "corporate" | "individual"
  name: string
  country: string
  registrationNumber: string
  email: string
  website: string
}

const INSPECTION_STYLE: Record<InspectionStatus, { icon: typeof Info; className: string; label: string }> = {
  pass: { icon: CheckCircle2, className: "text-emerald-600", label: "Passed" },
  warn: { icon: AlertTriangle, className: "text-amber-600", label: "Warning" },
  fail: { icon: XCircle, className: "text-destructive", label: "Failed" },
  info: { icon: Info, className: "text-muted-foreground", label: "Info" },
}

function InspectionList({ items }: { items: Inspection[] }) {
  const failed = items.filter((i) => i.status === "fail").length
  const warned = items.filter((i) => i.status === "warn").length
  return (
    <div className="flex flex-col gap-2 rounded-md border border-border p-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-sm font-medium">Machine inspection</p>
        <p className="text-xs text-muted-foreground">
          {items.length} checks · {failed} failed · {warned} warnings
        </p>
      </div>
      <ul className="flex flex-col gap-2">
        {items.map((i, idx) => {
          const st = INSPECTION_STYLE[i.status] ?? INSPECTION_STYLE.info
          const Icon = st.icon
          return (
            <li key={`${i.check}-${idx}`} className="flex gap-2 text-sm">
              <Icon className={`mt-0.5 size-4 shrink-0 ${st.className}`} aria-label={st.label} />
              <div className="min-w-0">
                <p className="font-medium leading-snug">{i.check}</p>
                <p className="text-pretty leading-relaxed text-muted-foreground">{i.detail}</p>
              </div>
            </li>
          )
        })}
      </ul>
    </div>
  )
}
