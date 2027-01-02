"use client"

import { useCallback, useEffect, useMemo, useState } from "react"
import { toast } from "sonner"
import {
  ArrowLeft,
  Check,
  CheckCircle2,
  Download,
  FileText,
  Inbox,
  Loader2,
  Mail,
  MailOpen,
  PauseCircle,
  Phone,
  RefreshCw,
  Search,
  Trash2,
  UserPlus,
  XCircle,
} from "lucide-react"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Textarea } from "@/components/ui/textarea"
import { Checkbox } from "@/components/ui/checkbox"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog"
import {
  ONBOARDING_OPEN_STATUSES,
  ONBOARDING_STATUS_LABELS,
  ONBOARDING_TIER_LABELS,
  type OnboardingRequest,
  type OnboardingStatus,
} from "@/lib/onboarding-types"
import { downloadFile, prepareFile, saveFile } from "@/lib/download-file"

type Folder = "inbox" | "unread" | "hold" | "rejected" | "completed" | "all"

const FOLDERS: { id: Folder; label: string }[] = [
  { id: "inbox", label: "Inbox" },
  { id: "unread", label: "Unread" },
  { id: "hold", label: "On hold" },
  { id: "rejected", label: "Rejected" },
  { id: "completed", label: "Completed" },
  { id: "all", label: "All" },
]

const isOpen = (r: OnboardingRequest) => ONBOARDING_OPEN_STATUSES.includes(r.status)

function inFolder(r: OnboardingRequest, f: Folder): boolean {
  switch (f) {
    case "inbox":
      return isOpen(r)
    case "unread":
      return isOpen(r) && !r.readAt
    case "hold":
      return r.status === "approved"
    case "rejected":
      return r.status === "declined"
    case "completed":
      return r.status === "onboarded"
    default:
      return true
  }
}

const REJECTION_PRESETS = [
  "The identity document provided could not be verified or has expired.",
  "The proof of address is missing, unreadable, or older than three months.",
  "The information provided does not meet our compliance and due-diligence requirements.",
  "Your jurisdiction of residence is currently not supported by the platform.",
]

const STATUS_STYLE: Record<OnboardingStatus, string> = {
  new: "bg-primary/15 text-primary border-primary/30",
  contacted: "bg-sky-500/15 text-sky-600 border-sky-500/30",
  in_progress: "bg-amber-500/15 text-amber-600 border-amber-500/30",
  approved: "bg-amber-500/15 text-amber-600 border-amber-500/30",
  onboarded: "bg-emerald-500/15 text-emerald-600 border-emerald-500/30",
  declined: "bg-destructive/15 text-destructive border-destructive/30",
}

async function api<T = Record<string, unknown>>(passcode: string, payload: Record<string, unknown>): Promise<T> {
  const res = await fetch("/api/admin/onboarding", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ pin: passcode, ...payload }),
  })
  const data = await res.json()
  if (!data.ok) throw new Error(data.error || (data.reason === "unauthorized" ? "Not authorised." : "Request failed."))
  return data as T
}

function shortDate(iso: string) {
  const d = new Date(iso)
  const today = new Date()
  return d.toDateString() === today.toDateString()
    ? d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })
    : d.toLocaleDateString([], { day: "2-digit", month: "short" })
}

function docUrl(pathname: string, passcode: string, ct?: string | null) {
  const q = new URLSearchParams({ pathname, p: passcode })
  if (ct) q.set("ct", ct)
  return `/api/passport-image?${q.toString()}`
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
    <div className="flex min-w-0 flex-col gap-2">
      <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">{label}</p>
      {!isImage ? (
        <div className="flex h-28 items-center justify-center gap-2 rounded-md border border-border bg-muted/40 text-sm text-muted-foreground">
          <FileText className="h-5 w-5" aria-hidden="true" />
          {isWord ? "Word document" : isPdf ? "PDF document" : "Document"}
        </div>
      ) : (
        <img src={url} alt={label} className="max-h-56 w-full rounded-md border border-border bg-muted/40 object-contain" />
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
    <Button type="button" variant="outline" className="h-11 gap-2" onClick={onClick} disabled={state === "loading"}>
      {state === "loading" ? (
        <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
      ) : state === "error" ? (
        <RefreshCw className="h-4 w-4" aria-hidden="true" />
      ) : (
        <Download className="h-4 w-4" aria-hidden="true" />
      )}
      {state === "loading" ? "Preparing…" : state === "error" ? "Retry download" : `Download ${label.toLowerCase()}`}
    </Button>
  )
}

function RequestDetail({
  r,
  passcode,
  busy,
  onBack,
  onApprove,
  onReject,
  onDelete,
  onComplete,
  onResendRejection,
  onToggleRead,
  onUpdated,
}: {
  r: OnboardingRequest
  passcode: string
  busy: boolean
  onBack: () => void
  onApprove: () => void
  onReject: () => void
  onDelete: () => void
  onComplete: () => void
  onResendRejection: () => void
  onToggleRead: () => void
  onUpdated: (r: OnboardingRequest) => void
}) {
  const [note, setNote] = useState(r.adminNote)
  const [saving, setSaving] = useState(false)
  useEffect(() => setNote(r.adminNote), [r.id, r.adminNote])

  const pc = r.passportCheck
  const kyc = r.kycAnalysis as Record<string, unknown> | null
  const redFlags = Array.isArray(kyc?.redFlags) ? (kyc?.redFlags as string[]) : []
  const lastName = r.fullName.split(" ").pop()?.toLowerCase() ?? ""
  const nameMismatch = !!(pc?.fullName && lastName && !pc.fullName.toLowerCase().includes(lastName))

  const saveNote = async () => {
    setSaving(true)
    try {
      const data = await api<{ request: OnboardingRequest }>(passcode, { op: "status", id: r.id, status: r.status, note })
      onUpdated(data.request)
      toast.success("Note saved")
    } catch (err) {
      toast.error((err as Error).message)
    } finally {
      setSaving(false)
    }
  }

  return (
    <Card className="min-w-0">
      <CardHeader className="gap-3">
        <div className="flex items-center justify-between gap-2">
          <Button variant="ghost" className="h-11 gap-2 px-2 lg:hidden" onClick={onBack}>
            <ArrowLeft className="h-4 w-4" aria-hidden="true" /> Back
          </Button>
          <div className="ml-auto flex items-center gap-1">
            {isOpen(r) && (
              <Button
                variant="ghost"
                className="h-11 w-11 p-0"
                onClick={onToggleRead}
                aria-label={r.readAt ? "Mark as unread" : "Mark as read"}
                disabled={busy}
              >
                {r.readAt ? <Mail className="h-4 w-4" /> : <MailOpen className="h-4 w-4" />}
              </Button>
            )}
            <Button
              variant="ghost"
              className="h-11 w-11 p-0 text-destructive hover:text-destructive"
              onClick={onDelete}
              aria-label="Delete record"
              disabled={busy}
            >
              <Trash2 className="h-4 w-4" />
            </Button>
          </div>
        </div>

        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <CardTitle className="break-words text-lg">{r.fullName || "Unnamed applicant"}</CardTitle>
            <Badge variant="outline" className={STATUS_STYLE[r.status]}>
              {ONBOARDING_STATUS_LABELS[r.status]}
            </Badge>
          </div>
          <CardDescription className="mt-1 break-words">
            {r.company ? `${r.company} · ` : ""}
            {r.country || "Country not given"} · Received {new Date(r.createdAt).toLocaleString()}
          </CardDescription>
          <div className="mt-2 flex flex-wrap gap-1.5">
            <Badge variant="secondary">{r.tier ? `Applying for ${ONBOARDING_TIER_LABELS[r.tier]}` : "Tier not chosen"}</Badge>
            {r.termsAcceptedAt && (
              <Badge variant="outline" className="font-normal">
                Terms accepted {new Date(r.termsAcceptedAt).toLocaleDateString()}
              </Badge>
            )}
          </div>
        </div>

        <div className="flex flex-col gap-2 sm:flex-row">
          <Button asChild variant="outline" className="h-11 min-w-0 flex-1 gap-2">
            <a href={`mailto:${r.email}`}>
              <Mail className="h-4 w-4 shrink-0" aria-hidden="true" />
              <span className="truncate">{r.email}</span>
            </a>
          </Button>
          {r.phone && (
            <Button asChild variant="outline" className="h-11 flex-1 gap-2">
              <a href={`tel:${r.phone.replace(/[^\d+]/g, "")}`}>
                <Phone className="h-4 w-4" aria-hidden="true" />
                {r.phone}
              </a>
            </Button>
          )}
        </div>
      </CardHeader>

      <CardContent className="flex flex-col gap-4">
        {/* Decision panel */}
        {isOpen(r) && (
          <div className="flex flex-col gap-2 rounded-md border border-border bg-muted/30 p-3">
            <p className="text-sm font-semibold text-foreground">Decision</p>
            <p className="text-sm leading-relaxed text-muted-foreground">
              Approving opens an account request with all documents and parks it on hold for you to complete. Rejecting
              emails the applicant a courtesy message with your reason.
            </p>
            <div className="flex gap-2">
              <Button className="h-11 flex-1 gap-2" onClick={onApprove} disabled={busy}>
                <Check className="h-4 w-4" aria-hidden="true" /> Approve
              </Button>
              <Button variant="outline" className="h-11 flex-1 gap-2 text-destructive hover:text-destructive" onClick={onReject} disabled={busy}>
                <XCircle className="h-4 w-4" aria-hidden="true" /> Reject
              </Button>
            </div>
          </div>
        )}

        {r.status === "approved" && (
          <div className="flex flex-col gap-2 rounded-md border border-amber-500/30 bg-amber-500/10 p-3">
            <p className="flex items-center gap-2 text-sm font-semibold text-foreground">
              <PauseCircle className="h-4 w-4 text-amber-600" aria-hidden="true" /> Account request on hold
            </p>
            <p className="text-sm leading-relaxed text-muted-foreground">
              Reference <span className="font-mono font-medium text-foreground">{r.accountRequestRef}</span>
              {r.approvedAt ? ` · approved ${new Date(r.approvedAt).toLocaleString()}` : ""}. Open the account for this
              client, then mark it completed.
            </p>
            <Button className="h-11 gap-2" onClick={onComplete} disabled={busy}>
              <CheckCircle2 className="h-4 w-4" aria-hidden="true" /> Mark account completed
            </Button>
          </div>
        )}

        {r.status === "declined" && (
          <div className="flex flex-col gap-2 rounded-md border border-destructive/30 bg-destructive/10 p-3">
            <p className="text-sm font-semibold text-foreground">Rejected</p>
            {r.rejectionReason && <p className="text-sm leading-relaxed text-foreground">{r.rejectionReason}</p>}
            <p className="text-xs text-muted-foreground">
              {r.rejectionEmailedAt
                ? `Courtesy email sent ${new Date(r.rejectionEmailedAt).toLocaleString()}`
                : "The courtesy email has not been sent."}
            </p>
            {r.rejectionReason && (
              <Button variant="outline" className="h-11 gap-2" onClick={onResendRejection} disabled={busy}>
                <Mail className="h-4 w-4" aria-hidden="true" />
                {r.rejectionEmailedAt ? "Resend courtesy email" : "Send courtesy email"}
              </Button>
            )}
          </div>
        )}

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
              {nameMismatch && <p className="mt-1 text-sm text-amber-600">The name on the passport differs from the name entered.</p>}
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
          {r.kycPathname && <DocPreview pathname={r.kycPathname} ct={r.kycContentType} passcode={passcode} label="KYC document" />}
          {r.utilityPathname ? (
            <DocPreview pathname={r.utilityPathname} ct={r.utilityContentType} passcode={passcode} label="Proof of address" />
          ) : (
            <p className="rounded-md border border-dashed border-border p-3 text-sm text-muted-foreground">
              No proof of address (submitted before it became required).
            </p>
          )}
        </div>

        <div className="flex flex-col gap-2 border-t border-border pt-4">
          <label htmlFor={`note-${r.id}`} className="text-sm font-medium text-foreground">
            Internal note
          </label>
          <Textarea
            id={`note-${r.id}`}
            value={note}
            onChange={(e) => setNote(e.target.value)}
            rows={2}
            placeholder="e.g. called on 2 Jan, sending account forms"
            className="text-base"
          />
          <Button variant="outline" onClick={saveNote} disabled={saving || note === r.adminNote} className="h-11">
            {saving ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> : "Save note"}
          </Button>
        </div>
      </CardContent>
    </Card>
  )
}

export function OnboardingRequests({ passcode }: { passcode: string }) {
  const [requests, setRequests] = useState<OnboardingRequest[]>([])
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState(false)
  const [folder, setFolder] = useState<Folder>("inbox")
  const [search, setSearch] = useState("")
  const [selected, setSelected] = useState<Set<string>>(new Set())
  const [openId, setOpenId] = useState<string | null>(null)
  const [rejectIds, setRejectIds] = useState<string[] | null>(null)
  const [rejectReason, setRejectReason] = useState("")
  const [deleteIds, setDeleteIds] = useState<string[] | null>(null)

  const load = useCallback(async () => {
    setLoading(true)
    try {
      const data = await api<{ requests: OnboardingRequest[] }>(passcode, { op: "list" })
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

  const merge = useCallback((updated: OnboardingRequest[]) => {
    const byId = new Map(updated.map((u) => [u.id, u]))
    setRequests((prev) => prev.map((x) => byId.get(x.id) ?? x))
  }, [])

  const counts = useMemo(() => {
    const c = {} as Record<Folder, number>
    for (const f of FOLDERS) c[f.id] = requests.filter((r) => inFolder(r, f.id)).length
    return c
  }, [requests])

  const shown = useMemo(() => {
    const q = search.trim().toLowerCase()
    return requests.filter((r) => {
      if (!inFolder(r, folder)) return false
      if (!q) return true
      return [r.fullName, r.email, r.phone, r.company, r.country, r.accountRequestRef ?? "", r.passportCheck?.passportNo ?? ""]
        .join(" ")
        .toLowerCase()
        .includes(q)
    })
  }, [requests, folder, search])

  const openRequest = openId ? requests.find((r) => r.id === openId) ?? null : null
  const selectedIds = shown.filter((r) => selected.has(r.id)).map((r) => r.id)
  const selectedOpen = shown.filter((r) => selected.has(r.id) && isOpen(r)).map((r) => r.id)
  const allChecked = shown.length > 0 && selectedIds.length === shown.length

  const clearSelection = () => setSelected(new Set())
  const toggle = (id: string) =>
    setSelected((prev) => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })

  const run = async (fn: () => Promise<void>) => {
    setBusy(true)
    try {
      await fn()
    } catch (err) {
      toast.error((err as Error).message)
    } finally {
      setBusy(false)
    }
  }

  const open = (r: OnboardingRequest) => {
    setOpenId(r.id)
    if (!r.readAt) {
      merge([{ ...r, readAt: new Date().toISOString() }])
      api<{ requests: OnboardingRequest[] }>(passcode, { op: "read", ids: [r.id], read: true })
        .then((d) => merge(d.requests))
        .catch(() => undefined)
    }
  }

  const setRead = (ids: string[], read: boolean) =>
    run(async () => {
      const d = await api<{ requests: OnboardingRequest[] }>(passcode, { op: "read", ids, read })
      merge(d.requests)
      clearSelection()
    })

  const approve = (ids: string[]) =>
    run(async () => {
      const d = await api<{ requests: OnboardingRequest[]; skipped: number }>(passcode, { op: "approve", ids })
      merge(d.requests)
      clearSelection()
      toast.success(
        `${d.requests.length} approved — account request${d.requests.length === 1 ? "" : "s"} on hold`,
        d.skipped ? { description: `${d.skipped} skipped (already decided).` } : undefined,
      )
    })

  const confirmReject = () => {
    if (!rejectIds) return
    const reason = rejectReason.trim()
    if (reason.length < 10) {
      toast.error("Give the applicant a clear reason (at least 10 characters).")
      return
    }
    void run(async () => {
      const d = await api<{ requests: OnboardingRequest[]; emailed: number; skipped: number }>(passcode, {
        op: "reject",
        ids: rejectIds,
        reason,
      })
      merge(d.requests)
      clearSelection()
      setRejectIds(null)
      setRejectReason("")
      const failed = d.requests.length - d.emailed
      toast.success(`${d.requests.length} rejected · ${d.emailed} courtesy email${d.emailed === 1 ? "" : "s"} sent`, {
        description: failed > 0 ? `${failed} email(s) could not be sent — you can resend from the record.` : undefined,
      })
    })
  }

  const confirmDelete = () => {
    if (!deleteIds) return
    const ids = deleteIds
    void run(async () => {
      await api(passcode, { op: "delete", ids })
      setRequests((prev) => prev.filter((r) => !ids.includes(r.id)))
      if (openId && ids.includes(openId)) setOpenId(null)
      clearSelection()
      setDeleteIds(null)
      toast.success(`${ids.length} record${ids.length === 1 ? "" : "s"} deleted`)
    })
  }

  const complete = (id: string) =>
    run(async () => {
      const d = await api<{ request: OnboardingRequest }>(passcode, { op: "complete", id })
      merge([d.request])
      toast.success("Account marked completed")
    })

  const resendRejection = (id: string) =>
    run(async () => {
      const d = await api<{ request: OnboardingRequest }>(passcode, { op: "resend-rejection", id })
      merge([d.request])
      toast.success("Courtesy email sent")
    })

  return (
    <div className="flex min-w-0 flex-col gap-4">
      <div className={openRequest ? "hidden lg:block" : "block"}>
        <div className="flex items-center gap-2">
          <UserPlus className="h-5 w-5 text-primary" aria-hidden="true" />
          <h2 className="text-lg font-semibold text-foreground">Enrolment requests</h2>
          {counts.unread > 0 && <Badge className="ml-1">{counts.unread} unread</Badge>}
        </div>
        <p className="mt-1 text-sm leading-relaxed text-muted-foreground">
          Review applications, approve them into on-hold account requests, or reject with a courtesy email.
        </p>
      </div>

      <div className="grid min-w-0 gap-4 lg:grid-cols-[minmax(0,420px)_minmax(0,1fr)]">
        {/* Mailbox list */}
        <Card className={`min-w-0 overflow-hidden ${openRequest ? "hidden lg:block" : "block"}`}>
          <div className="flex flex-col gap-3 border-b border-border p-3">
            <div className="-mx-3 flex gap-1.5 overflow-x-auto px-3 pb-1" role="tablist" aria-label="Folders">
              {FOLDERS.map((f) => (
                <button
                  key={f.id}
                  type="button"
                  role="tab"
                  aria-selected={folder === f.id}
                  onClick={() => {
                    setFolder(f.id)
                    clearSelection()
                  }}
                  className={`flex h-9 shrink-0 items-center gap-1.5 rounded-full border px-3 text-sm font-medium transition-colors ${
                    folder === f.id
                      ? "border-primary bg-primary text-primary-foreground"
                      : "border-border bg-background text-muted-foreground hover:text-foreground"
                  }`}
                >
                  {f.label}
                  <span className={`tabular-nums ${folder === f.id ? "opacity-90" : "opacity-70"}`}>{counts[f.id]}</span>
                </button>
              ))}
            </div>
            <div className="flex gap-2">
              <div className="relative min-w-0 flex-1">
                <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
                <Input
                  type="search"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Search name, email, company…"
                  className="h-11 pl-9 text-base"
                  aria-label="Search requests"
                />
              </div>
              <Button variant="outline" className="h-11 w-11 shrink-0 p-0" onClick={load} aria-label="Refresh">
                <RefreshCw className={`h-4 w-4 ${loading ? "animate-spin" : ""}`} />
              </Button>
            </div>

            <div className="flex min-h-11 flex-wrap items-center gap-2">
              <label className="flex h-11 items-center gap-2 pr-1 text-sm text-muted-foreground">
                <Checkbox
                  checked={allChecked}
                  onCheckedChange={(v) => setSelected(v ? new Set(shown.map((r) => r.id)) : new Set())}
                  aria-label="Select all"
                  disabled={shown.length === 0}
                />
                {selectedIds.length > 0 ? `${selectedIds.length} selected` : "Select all"}
              </label>
              {selectedIds.length > 0 && (
                <div className="ml-auto flex items-center gap-1">
                  <Button
                    variant="ghost"
                    className="h-11 w-11 p-0"
                    onClick={() => setRead(selectedIds, true)}
                    disabled={busy}
                    aria-label="Mark as read"
                  >
                    <MailOpen className="h-4 w-4" />
                  </Button>
                  <Button
                    variant="ghost"
                    className="h-11 w-11 p-0"
                    onClick={() => setRead(selectedIds, false)}
                    disabled={busy}
                    aria-label="Mark as unread"
                  >
                    <Mail className="h-4 w-4" />
                  </Button>
                  <Button
                    variant="ghost"
                    className="h-11 w-11 p-0 text-emerald-600 hover:text-emerald-600"
                    onClick={() => approve(selectedOpen)}
                    disabled={busy || selectedOpen.length === 0}
                    aria-label="Approve selected"
                  >
                    <Check className="h-4 w-4" />
                  </Button>
                  <Button
                    variant="ghost"
                    className="h-11 w-11 p-0 text-destructive hover:text-destructive"
                    onClick={() => {
                      setRejectReason("")
                      setRejectIds(selectedOpen)
                    }}
                    disabled={busy || selectedOpen.length === 0}
                    aria-label="Reject selected"
                  >
                    <XCircle className="h-4 w-4" />
                  </Button>
                  <Button
                    variant="ghost"
                    className="h-11 w-11 p-0 text-destructive hover:text-destructive"
                    onClick={() => setDeleteIds(selectedIds)}
                    disabled={busy}
                    aria-label="Delete selected"
                  >
                    <Trash2 className="h-4 w-4" />
                  </Button>
                </div>
              )}
            </div>
          </div>

          {loading && requests.length === 0 ? (
            <p className="flex items-center justify-center gap-2 py-12 text-sm text-muted-foreground">
              <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> Loading…
            </p>
          ) : shown.length === 0 ? (
            <div className="flex flex-col items-center gap-2 py-12 text-center text-sm text-muted-foreground">
              <Inbox className="h-6 w-6" aria-hidden="true" />
              {search ? "No requests match your search." : "Nothing in this folder."}
            </div>
          ) : (
            <ul className="divide-y divide-border">
              {shown.map((r) => {
                const unread = isOpen(r) && !r.readAt
                const active = r.id === openId
                return (
                  <li key={r.id} className={`flex items-stretch ${active ? "bg-primary/5" : ""}`}>
                    <label className="flex w-12 shrink-0 items-center justify-center">
                      <Checkbox
                        checked={selected.has(r.id)}
                        onCheckedChange={() => toggle(r.id)}
                        aria-label={`Select ${r.fullName}`}
                      />
                    </label>
                    <button
                      type="button"
                      onClick={() => open(r)}
                      className="flex min-w-0 flex-1 flex-col gap-0.5 py-3 pr-3 text-left hover:bg-muted/40"
                    >
                      <div className="flex min-w-0 items-center gap-2">
                        {unread && <span className="h-2 w-2 shrink-0 rounded-full bg-primary" aria-label="Unread" />}
                        <span className={`min-w-0 flex-1 truncate text-sm ${unread ? "font-semibold text-foreground" : "text-foreground"}`}>
                          {r.fullName || "Unnamed applicant"}
                        </span>
                        <span className={`shrink-0 text-xs tabular-nums ${unread ? "font-semibold text-foreground" : "text-muted-foreground"}`}>
                          {shortDate(r.createdAt)}
                        </span>
                      </div>
                      <span className="truncate text-sm text-muted-foreground">
                        {r.tier ? ONBOARDING_TIER_LABELS[r.tier] : "No tier"} · {r.company || r.country || r.email}
                      </span>
                      {!isOpen(r) || folder === "all" ? (
                        <span className="mt-1">
                          <Badge variant="outline" className={`text-xs font-normal ${STATUS_STYLE[r.status]}`}>
                            {ONBOARDING_STATUS_LABELS[r.status]}
                          </Badge>
                        </span>
                      ) : null}
                    </button>
                  </li>
                )
              })}
            </ul>
          )}
        </Card>

        {/* Reading pane */}
        {openRequest ? (
          <RequestDetail
            r={openRequest}
            passcode={passcode}
            busy={busy}
            onBack={() => setOpenId(null)}
            onApprove={() => approve([openRequest.id])}
            onReject={() => {
              setRejectReason("")
              setRejectIds([openRequest.id])
            }}
            onDelete={() => setDeleteIds([openRequest.id])}
            onComplete={() => complete(openRequest.id)}
            onResendRejection={() => resendRejection(openRequest.id)}
            onToggleRead={() => setRead([openRequest.id], !openRequest.readAt)}
            onUpdated={(u) => merge([u])}
          />
        ) : (
          <Card className="hidden min-h-64 items-center justify-center lg:flex">
            <p className="text-sm text-muted-foreground">Select a request to review it.</p>
          </Card>
        )}
      </div>

      <Dialog open={!!rejectIds} onOpenChange={(o) => !o && !busy && setRejectIds(null)}>
        <DialogContent className="flex max-h-[88dvh] flex-col overflow-hidden">
          <DialogHeader className="shrink-0">
            <DialogTitle>
              Reject {rejectIds && rejectIds.length > 1 ? `${rejectIds.length} applications` : "application"}
            </DialogTitle>
            <DialogDescription>
              The applicant receives a courtesy email saying we regret their application was rejected, with the reason
              below. Write it clearly — they will read it.
            </DialogDescription>
          </DialogHeader>
          <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto">
            <div className="flex flex-col gap-2">
              <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">Quick reasons</p>
              {REJECTION_PRESETS.map((p) => (
                <button
                  key={p}
                  type="button"
                  onClick={() => setRejectReason(p)}
                  className={`rounded-md border px-3 py-2 text-left text-sm leading-relaxed transition-colors ${
                    rejectReason === p ? "border-primary bg-primary/10 text-foreground" : "border-border text-muted-foreground hover:text-foreground"
                  }`}
                >
                  {p}
                </button>
              ))}
            </div>
            <label htmlFor="reject-reason" className="text-sm font-medium text-foreground">
              Reason sent to the applicant
            </label>
            <Textarea
              id="reject-reason"
              value={rejectReason}
              onChange={(e) => setRejectReason(e.target.value)}
              rows={4}
              maxLength={2000}
              placeholder="Explain why the application cannot be approved."
              className="text-base"
            />
          </div>
          <DialogFooter className="shrink-0 gap-2 border-t border-border pt-4">
            <Button variant="outline" className="h-11" onClick={() => setRejectIds(null)} disabled={busy}>
              Cancel
            </Button>
            <Button
              variant="destructive"
              className="h-11 gap-2"
              onClick={confirmReject}
              disabled={busy || rejectReason.trim().length < 10}
            >
              {busy ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> : <Mail className="h-4 w-4" aria-hidden="true" />}
              Reject & send email
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <AlertDialog open={!!deleteIds} onOpenChange={(o) => !o && !busy && setDeleteIds(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              Delete {deleteIds && deleteIds.length > 1 ? `${deleteIds.length} records` : "this record"}?
            </AlertDialogTitle>
            <AlertDialogDescription>
              The application and its uploaded passport, KYC and proof-of-address files are permanently removed. This
              can&apos;t be undone.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel className="h-11" disabled={busy}>
              Cancel
            </AlertDialogCancel>
            <AlertDialogAction
              className="h-11 bg-destructive text-destructive-foreground hover:bg-destructive/90"
              onClick={(e) => {
                e.preventDefault()
                confirmDelete()
              }}
              disabled={busy}
            >
              {busy ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> : "Delete"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  )
}
