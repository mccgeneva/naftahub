"use client"

import { useState } from "react"
import { toast } from "sonner"
import { Coins, Loader2, Users } from "lucide-react"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Button } from "@/components/ui/button"
import { claimPaymasterBenefit } from "@/app/actions/paymaster"
import type { PaymasterOverview } from "@/lib/paymaster"

const eur = (n: number) =>
  new Intl.NumberFormat("en-US", { style: "currency", currency: "EUR", maximumFractionDigits: 2 }).format(n)

export function PaymasterBenefitCard({ data, onChanged }: { data: PaymasterOverview; onChanged: () => void }) {
  const [claiming, setClaiming] = useState(false)
  const active = data.account?.status === "active"
  const pct = Math.round(data.shareRate * 10000) / 100

  async function claim() {
    setClaiming(true)
    try {
      const res = await claimPaymasterBenefit()
      if (!res.ok) {
        toast.error(res.error)
        return
      }
      toast.success(`${eur(res.amountEur)} credited to your Master Account`)
      onChanged()
    } finally {
      setClaiming(false)
    }
  }

  return (
    <Card className="min-w-0">
      <CardHeader>
        <div className="flex items-center gap-2">
          <Coins className="size-5 shrink-0 text-primary" aria-hidden />
          <CardTitle className="text-base">Customer transaction benefit</CardTitle>
        </div>
        <CardDescription className="text-pretty">
          You earn {pct}% of the platform fees paid by your linked customer accounts, counted from the day your Paymaster
          account opened. The rate is set by the administrator.
        </CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        {!active ? (
          <p className="text-sm leading-relaxed text-muted-foreground">
            Benefits start accruing once your Paymaster account is active.
          </p>
        ) : (
          <>
            <div className="grid grid-cols-3 gap-2">
              <Stat label="Accrued" value={eur(data.accruedEur)} />
              <Stat label="Paid out" value={eur(data.claimedEur)} />
              <Stat label="Available" value={eur(data.claimableEur)} highlight />
            </div>
            <Button className="h-11" onClick={claim} disabled={claiming || data.claimableEur < 0.01}>
              {claiming && <Loader2 className="size-4 animate-spin" aria-hidden />}
              Credit {eur(data.claimableEur)} to Master Account
            </Button>
            <div className="flex flex-col gap-2">
              <h3 className="flex items-center gap-2 text-sm font-medium text-foreground">
                <Users className="size-4 text-muted-foreground" aria-hidden />
                Linked customers ({data.customers.length})
              </h3>
              {data.customers.length === 0 ? (
                <p className="text-sm leading-relaxed text-muted-foreground">
                  No linked customer accounts yet. Customers you onboard as child accounts appear here.
                </p>
              ) : (
                <ul className="flex flex-col divide-y divide-border rounded-lg border border-border">
                  {data.customers.map((c) => (
                    <li key={c.customerId} className="flex items-center justify-between gap-3 p-3">
                      <div className="min-w-0">
                        <p className="truncate text-sm font-medium text-foreground">{c.customerName}</p>
                        <p className="text-xs text-muted-foreground">
                          {c.feeTransactions} fee transaction{c.feeTransactions === 1 ? "" : "s"} · fees {eur(c.feesEur)}
                        </p>
                      </div>
                      <span className="shrink-0 font-mono text-sm text-foreground">{eur(c.benefitEur)}</span>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </>
        )}
      </CardContent>
    </Card>
  )
}

function Stat({ label, value, highlight }: { label: string; value: string; highlight?: boolean }) {
  return (
    <div className="flex min-w-0 flex-col gap-1 rounded-lg border border-border p-2.5">
      <span className="text-xs text-muted-foreground">{label}</span>
      <span className={`truncate font-mono text-sm ${highlight ? "font-semibold text-primary" : "text-foreground"}`}>
        {value}
      </span>
    </div>
  )
}
