"use client"

import Link from "next/link"
import { ChevronRight, Landmark } from "lucide-react"
import { useTierCapabilities } from "@/lib/use-tier-capabilities"

/** Shortcut into the Paymaster module. Renders nothing for Visitor accounts. */
export function PaymasterEntryCard() {
  const { isVisitor } = useTierCapabilities()
  if (isVisitor) return null
  return (
    <Link
      href="/dashboard/paymaster"
      className="flex min-h-11 items-center gap-3 rounded-lg border border-border bg-card p-4 text-card-foreground transition-colors hover:bg-muted/50"
    >
      <Landmark className="size-5 shrink-0 text-primary" aria-hidden />
      <span className="flex min-w-0 flex-1 flex-col">
        <span className="text-sm font-medium">Paymaster</span>
        <span className="text-xs leading-relaxed text-muted-foreground">
          Dedicated account, customer fee share and service agreements
        </span>
      </span>
      <ChevronRight className="size-4 shrink-0 text-muted-foreground" aria-hidden />
    </Link>
  )
}
