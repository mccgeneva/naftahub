"use client"

import { useCallback, useEffect, useState } from "react"
import { toast } from "sonner"
import { Download, FileText, Loader2, Mail, Phone, RefreshCw, UserPlus } from "lucide-react"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Textarea } from "@/components/ui/textarea"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import {
  ONBOARDING_STATUSES,
  ONBOARDING_STATUS_LABELS,
  ONBOARDING_TIER_LABELS,
  type OnboardingRequest,
  type OnboardingStatus,
} from "@/lib/onboarding-types"
import { downloadFile, prepareFile, saveFile } from "@/lib/download-file"

function docUrl(pathname: string, passcode: string, ct?: string | null) {
  const q = new URLSearchParams({ pathname, p: passcode })
  if (ct) q.set("ct", ct)
  return `/api/passport-image?${q.toString()}`
}

const STATUS_STYLE: Record<OnboardingStatus, string> = {
  new: "bg-primary/15 text-primary border-primary/30",
  contacted: "bg-sky-500/15 text-sky-600 border-sky-500/30",
  in_progress: "bg-amber-500/15 text-amber-600 border-amber-500/30",
  onboarded: "bg-emerald-500/15 text-emerald-600 border-emerald-500/30",
  declined: "bg-destructive/15 text-destructive border-destructive/30",
}

function Field({ label, value }: { label: string; value?: string | null }) {
  if (!value) return null
  return (
    <div className="flex justify-between gap-3 text-sm">
      <span className="text-muted-foreground">{label}</span>
      <span className="min-w-0 break-words text-right font-medium text-foreground">{value}</span>
    </div>
  )
}

function DocPreview({ pathname, ct, passcode, label }: { pathname: string; ct: string | null; passcode: string; label: string }) {
  const url = docUrl(pathname, passcode, ct)
  const isPdf = (ct ?? "").includes("pdf") || /\.pdf$/i.test(pathname)
  const isWord = (ct ?? "").includes("word") || /\.docx?$/i.test(pathname)
  const isImage = (ct ?? "").startsWith("image/")
  return (
    <div className="flex flex-col gap-2">
      <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">{label}</p>
      {!isImage ? (
        <div className="flex h-28 items-center justify-center gap-2 rounded-md border border-border bg-muted/40 text-sm text-muted-foreground">
          <FileText className="h-5 w-5" aria-hidden="true" />{" "}
          {isWord ? "Word document" : isPdf ? "PDF document" : "Document"}
        </div>
      ) : (
        <img src={url} alt={label} className="max-h-56 w-full rounded-md border border-border object-contain bg-muted/40" />
      )}
      <DocDownloadButton url={url} filename={pathname.split("/").pop() ?? label} label={label} />
    </div>
  )
}

function DocDownloadButton({ url, filename, label }: { url: string; filename: string; label: string }) {
  const [file, setFile] = useState<File | null>(null)
  const [state, setState] = useState<"loading" | "ready" | "error">("loading")

  const load = useCallback(() => {
    setState("loading")
    prepareFile(url, filename).then((f) => {
      setFile(f)
      setState(f ? "ready" : "error")
    })
  }, [url, filename])

  useEffect(() => {
    load()
  }, [load])

  const onClick = () => {
    if (file) {
      void saveFile(file)
      return
    }
    if (state === "error") {
      load()
      return
    }
    void downloadFile(url, filename).then((ok) => {
      if (!ok) toast.error(`Could not download the ${label.toLowerCase()}. Please try again.`)
    })
  }

  return (
    <div className="flex flex-col gap-1">
      <Button type="button" variant="outline" className="h-11 gap-2" onClick={onClick} disabled={state === "loading"}>
        {state === "loading" ? (
          <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
        ) : state === "error" ? (
          <RefreshCw className="h-4 w-4" aria-hidden="true" />
        ) : (
          <Download className="h-4 w-4" aria-hidden="true" />
        )}
        {state === "loading"
          ? `Preparing ${label.toLowerCase()}…`
          : state === "error"
            ? `Retry ${label.toLowerCase()}`
            : `Download ${label.toLowerCase()}`}
      </Button>
      {state === "error" && (
        <p className="text-xs text-destructive">The file could not be loaded. Tap to retry.</p>
      )}
    </div>
  )
}

function RequestCard({ r, passcode, onUpdated }: { r: OnboardingRequest; passcode: string; onUpdated: (r: OnboardingRequest) => void }) {
  const [status, setStatus] = useState<OnboardingStatus>(r.status)
  const [note, setNote] = useState(r.adminNote)
  const [saving, setSaving] = useState(false)
  const pc = r.passportCheck
  const kyc = r.kycAnalysis as Record<string, unknown> | null
  const redFlags = Array.isArray(kyc?.redFlags) ? (kyc?.redFlags as string[]) : []
  const nameMismatch =
    pc?.fullName && r.fullName && !pc.fullName.toLowerCase().includes(r.fullName.split(" ").pop()!.toLowerCase())

  const save = async () => {
    setSaving(true)
    try {
      const res = await fetch("/api/admin/onboarding", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ pin: passcode, op: "status", id: r.id, status, note }),
      })
      const data = await res.json()
      if (!data.ok) throw new Error(data.error || "Could not update.")
      onUpdated(data.request)
      toast.success("Request updated")
    } catch (err) {
      toast.error((err as Error).message)
    } finally {
      setSaving(false)
    }
  }

  return (
    <Card className="min-w-0">
      <CardHeader className="gap-2">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div className="min-w-0">
            <CardTitle className="text-base break-words">{r.fullName}</CardTitle>
            <CardDescription className="break-words">
              {r.company ? `${r.company} · ` : ""}
              {r.country || "Country not given"} · {new Date(r.createdAt).toLocaleString()}
            </CardDescription>
            <div className="mt-1.5 flex flex-wrap gap-1.5">
              <Badge variant="secondary">
                {r.tier ? `Applying for ${ONBOARDING_TIER_LABELS[r.tier]}` : "Tier not chosen"}
              </Badge>
              {r.termsAcceptedAt && (
                <Badge variant="outline" className="font-normal">
                  Terms accepted {new Date(r.termsAcceptedAt).toLocaleDateString()}
                  {r.termsVersion ? ` · ${r.termsVersion}` : ""}
                </Badge>
              )}
            </div>
          </div>
          <Badge variant="outline" className={STATUS_STYLE[r.status]}>
            {ONBOARDING_STATUS_LABELS[r.status]}
          </Badge>
        </div>
        <div className="flex flex-col gap-2 sm:flex-row">
          <Button asChild variant="outline" className="h-11 flex-1 gap-2">
            <a href={`mailto:${r.email}`}>
              <Mail className="h-4 w-4" aria-hidden="true" />
              <span className="truncate">{r.email}</span>
            </a>
          </Button>
          <Button asChild variant="outline" className="h-11 flex-1 gap-2">
            <a href={`tel:${r.phone.replace(/[^\d+]/g, "")}`}>
              <Phone className="h-4 w-4" aria-hidden="true" />
              {r.phone}
            </a>
          </Button>
        </div>
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        {r.message && <p className="rounded-md bg-muted/40 p-3 text-sm leading-relaxed text-foreground">{r.message}</p>}

        <div className="rounded-md border border-border p-3">
          <p className="mb-2 text-sm font-semibold text-foreground">Passport analysis</p>
          {r.analysisStatus === "pending" ? (
            <p className="flex items-center gap-2 text-sm text-muted-foreground">
              <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> Analysing… refresh in a moment.
            </p>
          ) : pc ? (
            <div className="flex flex-col gap-1.5">
              <Field label="Looks like a passport" value={pc.isPassport ? "Yes" : `No — ${pc.reason || "not recognised"}`} />
              <Field label="Name on passport" value={pc.fullName} />
              <Field label="Passport number" value={pc.passportNo} />
              <Field label="Country" value={pc.country} />
              <Field label="Valid until" value={pc.validUntil} />
              <Field label="Face photo / MRZ" value={`${pc.hasFacePhoto ? "Photo" : "No photo"} · ${pc.hasMrz ? "MRZ" : "No MRZ"}`} />
              {nameMismatch && (
                <p className="mt-1 text-sm text-amber-600">The name on the passport differs from the name entered.</p>
              )}
            </div>
          ) : (
            <p className="text-sm text-muted-foreground">No analysis available.</p>
          )}
          {r.analysisError && <p className="mt-2 text-xs text-destructive">{r.analysisError}</p>}
        </div>

        {kyc && (
          <div className="rounded-md border border-border p-3">
            <p className="mb-2 text-sm font-semibold text-foreground">KYC document analysis</p>
            <div className="flex flex-col gap-1.5">
              <Field label="Document type" value={String(kyc.detectedType ?? "")} />
              <Field label="Issued by" value={String(kyc.issuingAuthority ?? "")} />
              <Field label="Reference" value={String(kyc.documentNumber ?? "")} />
              <Field label="Issue date" value={String(kyc.issueDate ?? "")} />
              {typeof kyc.consistencyNotes === "string" && kyc.consistencyNotes && (
                <p className="text-sm leading-relaxed text-muted-foreground">{kyc.consistencyNotes}</p>
              )}
              {redFlags.length > 0 && (
                <ul className="mt-1 flex flex-col gap-1 text-sm text-amber-600">
                  {redFlags.map((f) => (
                    <li key={f}>• {f}</li>
                  ))}
                </ul>
              )}
            </div>
          </div>
        )}

        <div className="grid gap-4 sm:grid-cols-2">
          <DocPreview pathname={r.passportPathname} ct={r.passportContentType} passcode={passcode} label="Passport" />
          {r.kycPathname && (
            <DocPreview pathname={r.kycPathname} ct={r.kycContentType} passcode={passcode} label="KYC document" />
          )}
          {r.utilityPathname ? (
            <DocPreview
              pathname={r.utilityPathname}
              ct={r.utilityContentType}
              passcode={passcode}
              label="Proof of address"
            />
          ) : (
            <p className="rounded-md border border-dashed border-border p-3 text-sm text-muted-foreground">
              No proof of address (submitted before it became required).
            </p>
          )}
        </div>

        <div className="flex flex-col gap-2 border-t border-border pt-4">
          <Select value={status} onValueChange={(v) => setStatus(v as OnboardingStatus)}>
            <SelectTrigger className="h-11" aria-label="Status">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {ONBOARDING_STATUSES.map((s) => (
                <SelectItem key={s} value={s}>
                  {ONBOARDING_STATUS_LABELS[s]}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <Textarea
            value={note}
            onChange={(e) => setNote(e.target.value)}
            rows={2}
            placeholder="Internal note (e.g. called on 2 Jan, sending account forms)"
            className="text-base"
          />
          <Button onClick={save} disabled={saving} className="h-11">
            {saving ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> : "Save"}
          </Button>
        </div>
      </CardContent>
    </Card>
  )
}

export function OnboardingRequests({ passcode }: { passcode: string }) {
  const [requests, setRequests] = useState<OnboardingRequest[]>([])
  const [loading, setLoading] = useState(true)
  const [filter, setFilter] = useState<"open" | "all">("open")

  const load = useCallback(async () => {
    setLoading(true)
    try {
      const res = await fetch("/api/admin/onboarding", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ pin: passcode, op: "list" }),
      })
      const data = await res.json()
      if (!data.ok) throw new Error(data.error || "Could not load requests.")
      setRequests(data.requests ?? [])
    } catch (err) {
      toast.error((err as Error).message)
    } finally {
      setLoading(false)
    }
  }, [passcode])

  useEffect(() => {
    void load()
  }, [load])

  const shown = requests.filter((r) => filter === "all" || (r.status !== "onboarded" && r.status !== "declined"))

  return (
    <div className="flex flex-col gap-4">
      <Card>
        <CardHeader className="gap-3">
          <div className="flex items-center gap-2">
            <UserPlus className="h-5 w-5 text-primary" aria-hidden="true" />
            <CardTitle>Enrolment requests</CardTitle>
          </div>
          <CardDescription>
            Prospective clients who asked to join from the sign-in page. Review the analysed documents, contact them and
            track progress.
          </CardDescription>
          <div className="flex gap-2">
            <Select value={filter} onValueChange={(v) => setFilter(v as "open" | "all")}>
              <SelectTrigger className="h-11 flex-1" aria-label="Filter">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="open">Open requests</SelectItem>
                <SelectItem value="all">All requests</SelectItem>
              </SelectContent>
            </Select>
            <Button variant="outline" className="h-11 w-11 p-0" onClick={load} aria-label="Refresh">
              <RefreshCw className={`h-4 w-4 ${loading ? "animate-spin" : ""}`} />
            </Button>
          </div>
        </CardHeader>
      </Card>

      {loading && requests.length === 0 ? (
        <p className="flex items-center justify-center gap-2 py-8 text-sm text-muted-foreground">
          <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> Loading…
        </p>
      ) : shown.length === 0 ? (
        <p className="py-8 text-center text-sm text-muted-foreground">No enrolment requests.</p>
      ) : (
        shown.map((r) => (
          <RequestCard
            key={r.id}
            r={r}
            passcode={passcode}
            onUpdated={(u) => setRequests((prev) => prev.map((x) => (x.id === u.id ? u : x)))}
          />
        ))
      )}
    </div>
  )
}
