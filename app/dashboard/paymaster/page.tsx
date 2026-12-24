"use client"

import useSWR from "swr"
import { Loader2, ShieldCheck } from "lucide-react"
import { useTierCapabilities } from "@/lib/use-tier-capabilities"
import { getMyPaymaster } from "@/app/actions/paymaster"
import { PaymasterAccountCard } from "@/components/paymaster/paymaster-account-card"
import { PaymasterBenefitCard } from "@/components/paymaster/paymaster-benefit-card"
import { PaymasterAgreementCard } from "@/components/paymaster/paymaster-agreement-card"

export default function PaymasterPage() {
  const { isVisitor } = useTierCapabilities()
  const { data, isLoading, mutate } = useSWR(isVisitor ? null : "paymaster-overview", () => getMyPaymaster())

  if (isVisitor || (data && !data.eligible)) {
    return (
      <div className="flex flex-col items-center gap-3 p-6 text-center">
        <ShieldCheck className="size-8 text-muted-foreground" aria-hidden />
        <p className="text-sm text-muted-foreground">This section is not available for your account.</p>
      </div>
    )
  }

  return (
    <div className="flex min-w-0 flex-col gap-6 p-4 md:p-6">
      <header className="flex flex-col gap-1">
        <h1 className="text-2xl font-bold text-foreground text-balance">Paymaster</h1>
        <p className="text-sm leading-relaxed text-muted-foreground text-pretty">
          Act as paymaster for your own customer network: a dedicated account, a share of your customers&apos; fees, and
          service agreements on your letterhead.
        </p>
      </header>

      {isLoading || !data ? (
        <div className="flex items-center justify-center py-16">
          <Loader2 className="size-6 animate-spin text-muted-foreground" aria-label="Loading" />
        </div>
      ) : (
        <div className="grid min-w-0 gap-6 lg:grid-cols-2">
          <div className="flex min-w-0 flex-col gap-6">
            <PaymasterAccountCard account={data.account} onChanged={() => mutate()} />
            <PaymasterBenefitCard data={data} onChanged={() => mutate()} />
          </div>
          <PaymasterAgreementCard account={data.account} agreements={data.agreements} onChanged={() => mutate()} />
        </div>
      )}
    </div>
  )
}
