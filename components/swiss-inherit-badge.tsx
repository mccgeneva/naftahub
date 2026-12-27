import { cn } from "@/lib/utils"

export function SwissInheritBadge({
  className,
  compact = false,
}: {
  className?: string
  compact?: boolean
}) {
  return (
    <div
      role="img"
      aria-label="Swiss Inherit — Fiduciary Structured Platform. Preserving Wealth. Protecting Legacy. Powered by NQAi and NQAD."
      className={cn(
        "flex flex-col items-center rounded-2xl border border-border bg-card text-center",
        compact ? "gap-2 px-4 py-4" : "gap-3 px-6 py-6",
        className,
      )}
    >
      <div
        aria-hidden="true"
        className={cn(
          "relative flex items-center justify-center rounded-lg bg-swiss",
          compact ? "h-10 w-10" : "h-14 w-14",
        )}
      >
        <span className="absolute h-[18%] w-[62%] bg-swiss-foreground" />
        <span className="absolute h-[62%] w-[18%] bg-swiss-foreground" />
      </div>

      <div className="flex flex-col items-center gap-1">
        <p
          className={cn(
            "font-sans font-bold uppercase leading-none tracking-tight text-foreground",
            compact ? "text-lg" : "text-2xl",
          )}
        >
          Swiss Inherit
        </p>
        <p
          className={cn(
            "font-sans font-medium uppercase tracking-wide text-foreground",
            compact ? "text-[10px]" : "text-xs",
          )}
        >
          Fiduciary Structured Platform
        </p>
      </div>

      <div className="h-px w-full bg-border" />

      <p className={cn("italic text-muted-foreground", compact ? "text-xs" : "text-sm")}>
        Preserving Wealth. Protecting Legacy.
      </p>
      <p className="text-[11px] text-muted-foreground">Powered by NQAi &amp; NQAD</p>
    </div>
  )
}
