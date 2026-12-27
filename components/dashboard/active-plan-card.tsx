"use client"

import { Badge } from "@/components/ui/badge"
import { useCurrentUser } from "@/lib/use-current-user"
import { useMembership } from "@/lib/use-membership"
import { effectivePlatformTier } from "@/lib/membership"
import { resolvePlatformTier } from "@/lib/platform-tier"

const TIER_NOTE: Record<string, string> = {
  avantgarde: "Unlimited trading volume",
  pro: "Trading volume up to €5M / month",
  visitor: "Read-only — upgrade to transact",
}

export function ActivePlanCard() {
  const user = useCurrentUser()
  const { membership } = useMembership()
  const tier = membership
    ? effectivePlatformTier(user.accountBadge, membership)
    : resolvePlatformTier(user.accountBadge)

  return (
    <div className="rounded-lg bg-gradient-to-r from-primary/20 to-primary/5 p-3">
      <div className="flex items-center gap-2">
        <Badge className="bg-primary text-primary-foreground text-[10px]">{tier.label}</Badge>
        <span className="text-xs text-sidebar-foreground">Active Plan</span>
      </div>
      <p className="mt-1 text-[10px] text-muted-foreground">{TIER_NOTE[tier.id] ?? tier.tagline}</p>
    </div>
  )
}
