import { cn } from "@/lib/utils"

type BrandLockupProps = {
  size?: "sm" | "lg"
  className?: string
  tone?: "foreground" | "sidebar"
}

export function BrandLockup({ size = "sm", className, tone = "foreground" }: BrandLockupProps) {
  const large = size === "lg"
  return (
    <span className={cn("flex items-center gap-2.5", className)}>
      <img
        src="/images/mcc-logo.png"
        alt="MCC logo"
        className={cn("shrink-0 rounded-full object-cover", large ? "h-12 w-12" : "h-9 w-9")}
      />
      <span className="flex min-w-0 flex-col items-start leading-none">
        <span
          className={cn(
            "font-terminal font-semibold uppercase tracking-tight",
            tone === "sidebar" ? "text-sidebar-foreground" : "text-foreground",
            large ? "text-xl" : "text-base",
          )}
        >
          MCC Bank
        </span>
        <span
          className={cn(
            "mt-1 whitespace-nowrap font-terminal uppercase text-muted-foreground",
            large ? "text-[11px] tracking-[0.2em]" : "text-[9px] tracking-[0.16em]",
          )}
        >
          Trading Platform System <span className="font-semibold text-primary">/:</span>
        </span>
      </span>
    </span>
  )
}
