"use client"

import { useState } from "react"
import { toast } from "sonner"
import { Landmark, Loader2, Clock, CheckCircle2 } from "lucide-react"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Button } from "@/components/ui/button"
import { Badge } from "@/components/ui/badge"
import { Label } from "@/components/ui/label"
import { Textarea } from "@/components/ui/textarea"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { requestPaymasterAccount } from "@/app/actions/paymaster"
import { PAYMASTER_CURRENCIES, type PaymasterAccount } from "@/lib/paymaster"

export function PaymasterAccountCard({
  account,
  onChanged,
}: {
  account: PaymasterAccount | null
  onChanged: () => void
}) {
  const [currency, setCurrency] = useState<string>("EUR")
  const [purpose, setPurpose] = useState("")
  const [submitting, setSubmitting] = useState(false)

  async function submit() {
    setSubmitting(true)
    try {
      const res = await requestPaymasterAccount({ currency, purpose })
      if (!res.ok) {
        toast.error(res.error)
        return
      }
      toast.success("Request sent", { description: "The administrator will review and open your Paymaster account." })
      setPurpose("")
      onChanged()
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <Card className="min-w-0">
      <CardHeader>
        <div className="flex items-start justify-between gap-3">
          <div className="flex min-w-0 items-center gap-2">
            <Landmark className="size-5 shrink-0 text-primary" aria-hidden />
            <CardTitle className="text-base">Paymaster bank account</CardTitle>
          </div>
          {account?.status === "active" && (
            <Badge className="bg-emerald-600/15 text-emerald-600 hover:bg-emerald-600/15">Active</Badge>
          )}
          {account?.status === "pending" && <Badge variant="secondary">Under review</Badge>}
        </div>
        <CardDescription className="text-pretty">
          A dedicated account used only for paymaster operations, linked to your Master Account and kept separate from it.
        </CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        {account?.status === "active" ? (
          <dl className="flex flex-col gap-3 rounded-lg border border-border bg-muted/40 p-4 text-sm">
            <Row label="Account holder" value={account.holderLabel || "—"} />
            <Row label="IBAN" value={account.iban ?? "—"} mono />
            <Row label="BIC / SWIFT" value={account.bic ?? "—"} mono />
            <Row label="Bank" value={account.bankName ?? "—"} />
            <Row label="Currency" value={account.currency} />
            <Row label="Account ID" value={account.id} mono />
            <div className="flex flex-col gap-0.5 border-t border-border pt-3">
              <dt className="text-xs uppercase tracking-wide text-muted-foreground">Description of the payment</dt>
              <dd className="whitespace-pre-wrap break-words leading-relaxed text-foreground">
                {account.purpose?.trim() || "—"}
              </dd>
            </div>
          </dl>
        ) : account?.status === "pending" ? (
          <div className="flex items-start gap-3 rounded-lg border border-border bg-muted/40 p-4 text-sm">
            <Clock className="mt-0.5 size-4 shrink-0 text-muted-foreground" aria-hidden />
            <p className="leading-relaxed text-muted-foreground">
              Your {account.currency} Paymaster account request ({account.id}) is waiting for administrator approval.
              You will get a notification with the account details once it is open.
            </p>
          </div>
        ) : (
          <>
            <div className="flex flex-col gap-2">
              <Label htmlFor="pm-currency">Account currency</Label>
              <Select value={currency} onValueChange={setCurrency}>
                <SelectTrigger id="pm-currency" className="h-11 text-base">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {PAYMASTER_CURRENCIES.map((c) => (
                    <SelectItem key={c} value={c}>
                      {c}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="flex flex-col gap-2">
              <Label htmlFor="pm-purpose">Purpose of the account</Label>
              <Textarea
                id="pm-purpose"
                value={purpose}
                onChange={(e) => setPurpose(e.target.value)}
                rows={3}
                className="text-base"
                placeholder="e.g. Receiving and disbursing commodity trade payments for my client network"
              />
            </div>
            <Button className="h-11" onClick={submit} disabled={submitting || purpose.trim().length < 10}>
              {submitting ? <Loader2 className="size-4 animate-spin" aria-hidden /> : <CheckCircle2 className="size-4" aria-hidden />}
              Request Paymaster account
            </Button>
          </>
        )}
      </CardContent>
    </Card>
  )
}

function Row({ label, value, mono }: { label: string; value: string; mono?: boolean }) {
  return (
    <div className="flex flex-col gap-0.5">
      <dt className="text-xs uppercase tracking-wide text-muted-foreground">{label}</dt>
      <dd className={`break-all text-foreground ${mono ? "font-mono" : ""}`}>{value}</dd>
    </div>
  )
}
