"use client"

import { useCallback, useEffect, useMemo, useState } from "react"
import { Inbox, Loader2, MailOpen, Paperclip, RefreshCw, Search, Trash2, UserPlus } from "lucide-react"
import { toast } from "sonner"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Badge } from "@/components/ui/badge"
import { Checkbox } from "@/components/ui/checkbox"
import { cn } from "@/lib/utils"
import { ONBOARDING_TIER_LABELS, type OnboardingRequest } from "@/lib/onboarding-types"

type Filter = "all" | "unread"

async function callOnboarding<T>(passcode: string, body: Record<string, unknown>): Promise<T> {
  const res = await fetch("/api/admin/onboarding", {
    method: "POST",
    headers: { "Content-Type": "application/json", "x-admin-passcode": passcode },
    body: JSON.stringify({ pin: passcode, ...body }),
    cache: "no-store",
  })
  const data = (await res.json().catch(() => ({ ok: false, error: "Request failed." }))) as {
    ok?: boolean
    error?: string
    reason?: string
  }
  if (data && data.ok === false && !data.error && data.reason === "unauthorized") {
    data.error = "Admin session not authorized — unlock the panel again."
  }
  return data as T
}

export function docCount(r: OnboardingRequest): number {
  return [r.passportPathname, r.kycPathname, r.utilityPathname].filter(Boolean).length
}

function fmtDate(iso: string | null): string {
  if (!iso) return ""
  const d = new Date(iso)
  const today = new Date()
  return d.toDateString() === today.toDateString()
    ? d.toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" })
    : d.toLocaleDateString(undefined, { day: "2-digit", month: "short" })
}

/**
 * Approved enrolment requests waiting for an account to be created.
 * Inbox-style: search, unread filter, multi-select, bulk read/delete.
 * Opening a row hands the full request to the parent to pre-fill the
 * "Create a client account" form with every field and document.
 */
export function ApprovedApplicationsInbox({
  passcode,
  refreshKey,
  onOpen,
}: {
  passcode: string
  refreshKey: number
  onOpen: (request: OnboardingRequest) => void
}) {
  const [items, setItems] = useState<OnboardingRequest[]>([])
  const [loading, setLoading] = useState(true)
  const [query, setQuery] = useState("")
  const [filter, setFilter] = useState<Filter>("all")
  const [selected, setSelected] = useState<Set<string>>(new Set())
  const [busy, setBusy] = useState(false)

  const load = useCallback(async () => {
    setLoading(true)
    const res = await callOnboarding<{ ok: boolean; requests?: OnboardingRequest[]; error?: string }>(passcode, {
      op: "list",
    })
    setLoading(false)
    if (!res.ok || !res.requests) {
      toast.error(res.error || "Couldn't load approved applications.")
      return
    }
    setItems(res.requests.filter((r) => r.status === "approved"))
    setSelected(new Set())
  }, [passcode])

  useEffect(() => {
    void load()
  }, [load, refreshKey])

  const unreadCount = items.filter((r) => !r.readAt).length

  const visible = useMemo(() => {
    const q = query.trim().toLowerCase()
    return items
      .filter((r) => (filter === "unread" ? !r.readAt : true))
      .filter(
        (r) =>
          !q ||
          [r.fullName, r.company, r.email, r.country, r.accountRequestRef ?? ""].some((v) =>
            v.toLowerCase().includes(q),
          ),
      )
      .sort((a, b) => (b.approvedAt ?? b.updatedAt).localeCompare(a.approvedAt ?? a.updatedAt))
  }, [items, query, filter])

  const allSelected = visible.length > 0 && visible.every((r) => selected.has(r.id))

  const toggle = (id: string) =>
    setSelected((prev) => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })

  const toggleAll = () => setSelected(allSelected ? new Set() : new Set(visible.map((r) => r.id)))

  const markRead = async (read: boolean) => {
    const ids = [...selected]
    if (!ids.length) return
    setBusy(true)
    const res = await callOnboarding<{ ok: boolean; error?: string }>(passcode, { op: "read", ids, read })
    setBusy(false)
    if (!res.ok) return toast.error(res.error || "Update failed.")
    const stamp = read ? new Date().toISOString() : null
    setItems((prev) => prev.map((r) => (selected.has(r.id) ? { ...r, readAt: stamp } : r)))
    setSelected(new Set())
  }

  const remove = async () => {
    const ids = [...selected]
    if (!ids.length) return
    if (!window.confirm(`Delete ${ids.length} approved application${ids.length === 1 ? "" : "s"} and their documents?`)) return
    setBusy(true)
    const res = await callOnboarding<{ ok: boolean; error?: string }>(passcode, { op: "delete", ids })
    setBusy(false)
    if (!res.ok) return toast.error(res.error || "Delete failed.")
    setItems((prev) => prev.filter((r) => !selected.has(r.id)))
    setSelected(new Set())
    toast.success("Deleted")
  }

  const open = (r: OnboardingRequest) => {
    if (!r.readAt) {
      setItems((prev) => prev.map((x) => (x.id === r.id ? { ...x, readAt: new Date().toISOString() } : x)))
      void callOnboarding(passcode, { op: "read", ids: [r.id], read: true })
    }
    onOpen(r)
  }

  if (!loading && items.length === 0) return null

  return (
    <section className="overflow-hidden rounded-lg border border-primary/30 bg-primary/5" aria-label="Approved applications">
      <div className="flex items-center justify-between gap-2 border-b border-border px-3 py-2.5">
        <div className="flex min-w-0 items-center gap-2">
          <Inbox className="h-4 w-4 shrink-0 text-primary" />
          <p className="truncate text-sm font-medium text-foreground">Approved applications · on hold</p>
          {unreadCount > 0 && (
            <Badge className="h-5 shrink-0 px-1.5 text-[10px]">{unreadCount} new</Badge>
          )}
        </div>
        <Button variant="ghost" size="icon" className="h-9 w-9 shrink-0" onClick={() => void load()} aria-label="Refresh">
          <RefreshCw className={cn("h-4 w-4", loading && "animate-spin")} />
        </Button>
      </div>

      <div className="flex flex-col gap-2 border-b border-border px-3 py-2.5">
        <div className="relative">
          <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
          <Input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search applicants…"
            className="h-10 pl-9 text-base"
            aria-label="Search approved applications"
          />
        </div>
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-3">
            <Checkbox checked={allSelected} onCheckedChange={toggleAll} aria-label="Select all" className="h-5 w-5" />
            <div className="flex rounded-md border border-border bg-background p-0.5 text-xs">
              {(["all", "unread"] as const).map((f) => (
                <button
                  key={f}
                  type="button"
                  onClick={() => setFilter(f)}
                  className={cn(
                    "rounded px-3 py-1.5 font-medium capitalize transition-colors",
                    filter === f ? "bg-primary text-primary-foreground" : "text-muted-foreground",
                  )}
                >
                  {f}
                </button>
              ))}
            </div>
          </div>
          {selected.size > 0 && (
            <div className="flex items-center gap-1">
              <Button variant="outline" size="icon" className="h-9 w-9" disabled={busy} onClick={() => void markRead(true)} aria-label="Mark as read">
                <MailOpen className="h-4 w-4" />
              </Button>
              <Button variant="outline" size="icon" className="h-9 w-9 text-destructive" disabled={busy} onClick={() => void remove()} aria-label="Delete selected">
                <Trash2 className="h-4 w-4" />
              </Button>
            </div>
          )}
        </div>
      </div>

      {loading ? (
        <p className="flex items-center gap-2 px-3 py-6 text-sm text-muted-foreground">
          <Loader2 className="h-4 w-4 animate-spin" /> Loading…
        </p>
      ) : visible.length === 0 ? (
        <p className="px-3 py-6 text-center text-sm text-muted-foreground">No applications match.</p>
      ) : (
        <ul className="max-h-96 divide-y divide-border overflow-y-auto bg-card">
          {visible.map((r) => {
            const unread = !r.readAt
            return (
              <li key={r.id} className="flex items-start gap-3 px-3 py-3">
                <Checkbox
                  checked={selected.has(r.id)}
                  onCheckedChange={() => toggle(r.id)}
                  aria-label={`Select ${r.fullName}`}
                  className="mt-1 h-5 w-5"
                />
                <button type="button" onClick={() => open(r)} className="flex min-w-0 flex-1 flex-col gap-0.5 text-left">
                  <span className="flex items-center gap-2">
                    {unread && <span className="h-2 w-2 shrink-0 rounded-full bg-primary" aria-label="Unread" />}
                    <span className={cn("truncate text-sm text-foreground", unread ? "font-semibold" : "font-medium")}>
                      {r.fullName}
                    </span>
                    <span className="ml-auto shrink-0 text-xs text-muted-foreground">{fmtDate(r.approvedAt)}</span>
                  </span>
                  <span className="truncate text-xs text-muted-foreground">
                    {[r.company, r.email].filter(Boolean).join(" · ")}
                  </span>
                  <span className="mt-1 flex flex-wrap items-center gap-1.5">
                    {r.tier && (
                      <Badge variant="outline" className="text-[10px]">
                        {ONBOARDING_TIER_LABELS[r.tier]}
                      </Badge>
                    )}
                    <Badge variant="outline" className="gap-1 text-[10px]">
                      <Paperclip className="h-3 w-3" />
                      {docCount(r)} docs
                    </Badge>
                    {r.accountRequestRef && (
                      <span className="font-mono text-[10px] text-muted-foreground">{r.accountRequestRef}</span>
                    )}
                    <span className="ml-auto inline-flex items-center gap-1 text-xs font-medium text-primary">
                      <UserPlus className="h-3.5 w-3.5" /> Create
                    </span>
                  </span>
                </button>
              </li>
            )
          })}
        </ul>
      )}
    </section>
  )
}
