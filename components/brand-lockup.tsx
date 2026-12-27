import { cn } from "@/lib/utils"

type BrandLockupProps = {
  size?: "sm" | "lg"
  className?: string
  tone?: "foreground" | "sidebar"
}

export function BrandLockup({ size = "sm", className, tone = "foreground" }: BrandLockupProps) {
  const large = size === "lg"
  return (
    <span className={cn("flex min-w-0 items-center gap-2.5", className)}>
      <img
        src="/images/mcc-logo.png"
        alt="MCC logo"
        className={cn("shrink-0 rounded-full object-cover", large ? "h-12 w-12" : "h-8 w-8")}
      />
      <span
        className={cn(
          "min-w-0 whitespace-nowrap font-brand font-semibold leading-none tracking-[0.01em]",
          tone === "sidebar" ? "text-sidebar-foreground" : "text-foreground",
          large ? "text-[clamp(17px,4.8vw,28px)]" : "text-[13px]",
        )}
      >
        MCC Bank Trading Platform System
        <span className="ml-[0.3em] text-primary">/:</span>
      </span>
    </span>
  )
}
