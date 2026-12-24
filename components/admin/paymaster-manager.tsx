"use client"

import { useCallback, useEffect, useState } from "react"
import { toast } from "sonner"
import { Loader2, Landmark, FileSignature, Percent, Download } from "lucide-react"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Button } from "@/components/ui/button"
import { Badge } from "@/components/ui/badge"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { ADMIN_PASSCODE } from "@/lib/admin-config"
import { downloadFile } from "@/lib/download-file"
import {
  adminDecidePaymasterAccount,
  adminListPaymaster,
  adminSetPaymasterShare,
  adminSetPaymasterTransferReference,
} from "@/app/actions/paymaster"
import type { PaymasterAccount, PaymasterAgreement } from "@/lib/paymaster"

export function PaymasterManager() {
  const [loading, setLoading] = useState(true)
  const [accounts, setAccounts] = useState<PaymasterAccount[]>([])
  const [agreements, setAgreements] = useState<PaymasterAgreement[]>([])
  const [share, setShare] = useState("25")
  const [savingShare, setSavingShare] = useState(false)
  const [busyId, setBusyId] = useState<string | null>(null)
  const [coords, setCoords] = useState<Record<string, { iban: string; bic: string; bankName: string; note: string }>>({})

  const load = useCallback(async () => {
    setLoading(true)
    const res = await adminListPaymaster(ADMIN_PASSCODE)
    if (res.ok) {
      setAccounts(res.accounts)
      setAgreements(res.agreements)
      setShare(String(Math.round(res.shareRate * 10000) / 100))
    } else toast.error(res.error)
    setLoading(false)
  }, [])

  useEffect(() => {
    void load()
  }, [load])

  async function saveShare() {
    const pct = Number(share)
    if (!Number.isFinite(pct)) return toast.error("Enter a number.")
    setSavingShare(true)
    const res = await adminSetPaymasterShare(ADMIN_PASSCODE, pct / 100)
    setSavingShare(false)
    if (res.ok) toast.success(`Revenue share set to ${pct}%`)
    else toast.error(res.error)
  }

  const [refs, setRefs] = useState<Record<string, string>>({})

  async function saveReference(a: PaymasterAccount) {
    setBusyId(a.id)
    const res = await adminSetPaymasterTransferReference(ADMIN_PASSCODE, a.id, refs[a.id] ?? a.transferReference ?? "")
    setBusyId(null)
    if (!res.ok) return toast.error(res.error)
    toast.success("Transfer reference saved")
    void load()
  }

  async function decide(a: PaymasterAccount, mode: "approve" | "reject" | "close") {
    setBusyId(a.id)
    const c = coords[a.id] ?? { iban: "", bic: "", bankName: "", note: "" }
    const res = await adminDecidePaymasterAccount(ADMIN_PASSCODE, a.id, {
      approve: mode === "approve",
      close: mode === "close",
      ...c,
      transferReference: refs[a.id],
    })
    setBusyId(null)
    if (!res.ok) return toast.error(res.error)
    toast.success(mode === "approve" ? "Account opened" : mode === "reject" ? "Request declined" : "Account closed")
    void load()
  }

  const setC = (id: string, key: "iban" | "bic" | "bankName" | "note", v: string) =>
    setCoords((prev) => ({ ...prev, [id]: { ...(prev[id] ?? { iban: "", bic: "", bankName: "", note: "" }), [key]: v } }))

  if (loading) {
    return (
      <div className="flex justify-center py-12">
        <Loader2 className="size-6 animate-spin text-muted-foreground" aria-label="Loading" />
      </div>
    )
  }

  const pending = accounts.filter((a) => a.status === "pending")
  const others = accounts.filter((a) => a.status !== "pending")

  return (
    <div className="flex min-w-0 flex-col gap-6">
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-base">
            <Percent className="size-4 text-primary" aria-hidden /> Paymaster revenue share
          </CardTitle>
          <CardDescription>
            Share of platform fees paid by a paymaster&apos;s linked customer accounts that is credited to the paymaster.
          </CardDescription>
        </CardHeader>
        <CardContent className="flex items-end gap-3">
          <div className="flex flex-1 flex-col gap-2">
            <Label htmlFor="pm-share">Share (%)</Label>
            <Input id="pm-share" inputMode="decimal" className="h-11 text-base" value={share} onChange={(e) => setShare(e.target.value)} />
          </div>
          <Button className="h-11" onClick={saveShare} disabled={savingShare}>
            {savingShare && <Loader2 className="size-4 animate-spin" aria-hidden />}Save
          </Button>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-base">
            <Landmark className="size-4 text-primary" aria-hidden /> Account requests ({pending.length})
          </CardTitle>
          <CardDescription>Leave the coordinates empty to issue an IBAN automatically from a partner bank.</CardDescription>
        </CardHeader>
        <CardContent className="flex flex-col gap-4">
          {pending.length === 0 && <p className="text-sm text-muted-foreground">No pending requests.</p>}
          {pending.map((a) => (
            <div key={a.id} className="flex flex-col gap-3 rounded-lg border border-border p-4">
              <div className="flex flex-col gap-1">
                <p className="font-medium text-foreground">{a.holderLabel || a.userId}</p>
                <p className="text-xs text-muted-foreground">
                  {a.id} · {a.currency} · {new Date(a.createdAt).toLocaleString()}
                </p>
                <p className="text-sm leading-relaxed text-foreground">{a.purpose}</p>
              </div>
              <div className="grid gap-2 sm:grid-cols-3">
                <Input placeholder="IBAN (optional)" className="h-11 text-base" value={coords[a.id]?.iban ?? ""} onChange={(e) => setC(a.id, "iban", e.target.value)} />
                <Input placeholder="BIC (optional)" className="h-11 text-base" value={coords[a.id]?.bic ?? ""} onChange={(e) => setC(a.id, "bic", e.target.value)} />
                <Input placeholder="Bank name (optional)" className="h-11 text-base" value={coords[a.id]?.bankName ?? ""} onChange={(e) => setC(a.id, "bankName", e.target.value)} />
              </div>
              <div className="flex flex-col gap-1.5">
                <Label htmlFor={`pm-ref-${a.id}`}>Transfer reference — SWIFT :70: (if the bank requires one)</Label>
                <Input
                  id={`pm-ref-${a.id}`}
                  placeholder="e.g. 84534-CN-939E2F76"
                  className="h-11 font-mono text-base"
                  autoCapitalize="characters"
                  autoCorrect="off"
                  spellCheck={false}
                  value={refs[a.id] ?? ""}
                  onChange={(e) => setRefs((p) => ({ ...p, [a.id]: e.target.value }))}
                />
              </div>
              <Input placeholder="Note to the client (optional)" className="h-11 text-base" value={coords[a.id]?.note ?? ""} onChange={(e) => setC(a.id, "note", e.target.value)} />
              <div className="flex gap-2">
                <Button className="h-11 flex-1" onClick={() => decide(a, "approve")} disabled={busyId === a.id}>
                  {busyId === a.id && <Loader2 className="size-4 animate-spin" aria-hidden />}Approve & open
                </Button>
                <Button variant="outline" className="h-11 flex-1 text-destructive" onClick={() => decide(a, "reject")} disabled={busyId === a.id}>
                  Decline
                </Button>
              </div>
            </div>
          ))}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">Paymaster accounts</CardTitle>
        </CardHeader>
        <CardContent>
          {others.length === 0 ? (
            <p className="text-sm text-muted-foreground">No accounts yet.</p>
          ) : (
            <ul className="flex flex-col divide-y divide-border">
              {others.map((a) => (
                <li key={a.id} className="flex flex-col gap-3 py-3">
                  <div className="flex items-center justify-between gap-3">
                    <div className="min-w-0">
                      <p className="truncate text-sm font-medium text-foreground">{a.holderLabel || a.userId}</p>
                      <p className="truncate font-mono text-xs text-muted-foreground">{a.iban ?? a.id}</p>
                    </div>
                    <div className="flex shrink-0 items-center gap-2">
                      <Badge variant={a.status === "active" ? "default" : "secondary"} className="capitalize">
                        {a.status}
                      </Badge>
                      {a.status === "active" && (
                        <Button variant="ghost" className="h-11 text-destructive" onClick={() => decide(a, "close")} disabled={busyId === a.id}>
                          Close
                        </Button>
                      )}
                    </div>
                  </div>
                  {a.status === "active" && (
                    <div className="flex flex-col gap-1.5">
                      <Label htmlFor={`pm-ref-edit-${a.id}`} className="text-xs text-muted-foreground">
                        Transfer reference — SWIFT :70:
                      </Label>
                      <div className="flex gap-2">
                        <Input
                          id={`pm-ref-edit-${a.id}`}
                          placeholder="None required"
                          className="h-11 min-w-0 flex-1 font-mono text-base"
                          autoCapitalize="characters"
                          autoCorrect="off"
                          spellCheck={false}
                          value={refs[a.id] ?? a.transferReference ?? ""}
                          onChange={(e) => setRefs((p) => ({ ...p, [a.id]: e.target.value }))}
                        />
                        <Button
                          variant="outline"
                          className="h-11 shrink-0"
                          onClick={() => saveReference(a)}
                          disabled={busyId === a.id || (refs[a.id] ?? a.transferReference ?? "") === (a.transferReference ?? "")}
                        >
                          Save
                        </Button>
                      </div>
                    </div>
                  )}
                </li>
              ))}
            </ul>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-base">
            <FileSignature className="size-4 text-primary" aria-hidden /> Generated agreements ({agreements.length})
          </CardTitle>
        </CardHeader>
        <CardContent>
          {agreements.length === 0 ? (
            <p className="text-sm text-muted-foreground">No agreements generated yet.</p>
          ) : (
            <ul className="flex flex-col divide-y divide-border">
              {agreements.map((g) => (
                <li key={g.id} className="flex items-center justify-between gap-3 py-3">
                  <div className="min-w-0">
                    <p className="truncate text-sm font-medium text-foreground">
                      {g.holderLabel || g.userId} → {g.counterpartyName}
                    </p>
                    <p className="truncate text-xs text-muted-foreground">
                      {g.reference} · {new Date(g.createdAt).toLocaleString()}
                    </p>
                  </div>
                  {g.pdfUrl && (
                    <Button variant="outline" size="icon" className="size-11 shrink-0" aria-label={`Download ${g.reference}`} onClick={() => downloadFile(g.pdfUrl as string, `Paymaster-Agreement-${g.reference}.pdf`)}>
                      <Download className="size-4" aria-hidden />
                    </Button>
                  )}
                </li>
              ))}
            </ul>
          )}
        </CardContent>
      </Card>
    </div>
  )
}
