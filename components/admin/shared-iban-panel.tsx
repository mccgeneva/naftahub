"use client"

import { useState } from "react"
import { toast } from "sonner"
import { AlertTriangle, CheckCircle2, Loader2 } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { ADMIN_PASSCODE } from "@/lib/admin-config"
import { adminCreditSharedIbanPayment } from "@/app/actions/reconciliation"
import type { ApprovalRequest } from "@/lib/approvals-db"

type IbanConflict = {
  iban: string
  candidates: { userId: string; label: string; email: string | null }[]
  detectedAt: string
  resolvedAt?: string
  resolvedUserId?: string
}

export function SharedIbanPanel({ req, onResolved }: { req: ApprovalRequest; onResolved: () => void }) {
  const conflict = (req.payload as { ibanConflict?: IbanConflict } | null)?.ibanConflict
  const [selected, setSelected] = useState("")
  const [busy, setBusy] = useState(false)

  if (req.kind !== "payment" || !conflict) return null

  if (conflict.resolvedAt) {
    const who = conflict.candidates.find((c) => c.userId === conflict.resolvedUserId)?.label ?? "the chosen customer"
    return (
      <div className="mt-1.5 flex items-start gap-1.5 rounded-md border border-emerald-500/30 bg-emerald-500/10 p-2.5 text-[11px] text-emerald-700 dark:text-emerald-300">
        <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0" />
        <span>
          Shared IBAN resolved — credited to <b>{who}</b>.
        </span>
      </div>
    )
  }

  const approved = req.status === "approved"

  async function credit() {
    if (!selected) return
    setBusy(true)
    const res = await adminCreditSharedIbanPayment(ADMIN_PASSCODE, req.id, selected)
    setBusy(false)
    if (res.ok) {
      toast.success("Beneficiary credited", { description: "The payment was credited to the chosen customer's Master Account." })
      onResolved()
    } else {
      toast.error(res.error)
    }
  }

  return (
    <div className="mt-1.5 flex flex-col gap-2 rounded-md border border-destructive/40 bg-destructive/10 p-2.5">
      <div className="flex items-center gap-1.5 text-[11px] font-semibold text-destructive">
        <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
        IBAN shared by {conflict.candidates.length} platform customers — nothing credited
      </div>
      <p className="text-[11px] leading-relaxed text-foreground">
        <span className="font-mono break-all">{conflict.iban}</span> is registered on each account below, so the
        payment can&apos;t be matched automatically. Choose the real beneficiary.
      </p>
      <ul className="flex flex-col gap-0.5 text-[11px] text-muted-foreground">
        {conflict.candidates.map((c) => (
          <li key={c.userId} className="break-words">
            {c.label}
            {c.email ? ` · ${c.email}` : ""}
          </li>
        ))}
      </ul>
      {approved ? (
        <div className="flex flex-col gap-2 sm:flex-row">
          <Select value={selected} onValueChange={setSelected}>
            <SelectTrigger className="h-11 w-full text-base sm:h-9 sm:text-sm">
              <SelectValue placeholder="Select beneficiary" />
            </SelectTrigger>
            <SelectContent>
              {conflict.candidates.map((c) => (
                <SelectItem key={c.userId} value={c.userId}>
                  {c.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <Button className="h-11 shrink-0 sm:h-9" disabled={!selected || busy} onClick={credit}>
            {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : null}
            Credit this customer
          </Button>
        </div>
      ) : (
        <p className="text-[11px] text-muted-foreground">Approve the payment first, then choose the beneficiary.</p>
      )}
    </div>
  )
}
