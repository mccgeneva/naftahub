import Link from "next/link"
import { RegulatoryDisclaimer } from "@/components/regulatory-disclaimer"
import type { Metadata } from "next"
import { ShieldAlert, UserPlus } from "lucide-react"
import { LoginForm } from "@/components/login-form"
import { DownloadAppButton } from "@/components/download-app-button"
import { BrandLockup } from "@/components/brand-lockup"
import { SwissInheritBadge } from "@/components/swiss-inherit-badge"

export const metadata: Metadata = {
  title: "Sign In | MCC Trading Platform",
  description: "Secure login to the MCC Capital trading platform.",
}

const EXPIRED_MESSAGES: Record<string, string> = {
  expiry: "Your session expired. Please sign in again.",
  "tab-close": "You were signed out because the browser tab was closed.",
  inactivity: "You were signed out after 15 minutes of inactivity.",
}

export default async function LoginPage({
  searchParams,
}: {
  searchParams: Promise<{ expired?: string }>
}) {
  const { expired } = await searchParams
  const expiredMessage = expired ? EXPIRED_MESSAGES[expired] : undefined

  return (
    <main className="flex min-h-screen items-center justify-center bg-background px-4 py-12">
      <div className="w-full max-w-md">
        <div className="mb-8 flex flex-col items-center text-center">
          <Link href="/" className="mb-6">
            <BrandLockup size="lg" />
          </Link>
          <h1 className="text-2xl font-bold text-foreground text-balance">Sign in to your account</h1>
          <p className="mt-2 text-sm text-muted-foreground text-pretty">
            Enter your credentials to access the trading platform.
          </p>
        </div>

        {expiredMessage && (
          <div
            role="alert"
            className="mb-4 flex items-center gap-2 rounded-lg border border-primary/40 bg-primary/10 px-3 py-2.5 text-sm text-foreground"
          >
            <ShieldAlert className="h-4 w-4 shrink-0 text-primary" />
            <span>{expiredMessage}</span>
          </div>
        )}

        <div className="rounded-xl border border-border bg-card p-6 shadow-sm sm:p-8">
          <LoginForm />
          <DownloadAppButton />
        </div>

        <div className="mt-4 flex flex-col gap-3 rounded-xl border border-primary/30 bg-primary/5 p-5">
          <div className="flex items-start gap-3">
            <UserPlus className="mt-0.5 h-5 w-5 shrink-0 text-primary" aria-hidden="true" />
            <div>
              <h2 className="text-sm font-semibold text-foreground">New to the platform?</h2>
              <p className="mt-1 text-sm leading-relaxed text-muted-foreground text-pretty">
                Request to enrol by uploading your passport and KYC documents. Our team will contact you to complete
                onboarding.
              </p>
            </div>
          </div>
          <Link
            href="/onboard"
            className="inline-flex h-11 w-full items-center justify-center rounded-md border border-primary bg-background text-sm font-medium text-primary transition-colors hover:bg-primary/10"
          >
            Request onboarding
          </Link>
        </div>

        <div className="mt-6 rounded-lg border border-border bg-muted/40 p-4 text-center">
          <p className="text-[11px] font-medium uppercase tracking-wide text-muted-foreground">
            Platform operated by
          </p>
          <p className="mt-1 text-sm font-semibold text-foreground">MCC Capital</p>
          <p className="mt-3 border-t border-border pt-3 text-[11px] font-medium uppercase tracking-wide text-muted-foreground">
            Platform owned by
          </p>
          <p className="mt-1 text-sm font-semibold text-foreground">NAFTAHUB PLC</p>
          <p className="text-xs text-muted-foreground">Company number 16421621</p>
          <p className="mt-2 text-xs leading-relaxed text-muted-foreground text-pretty">
            Registered office: 71-75 Shelton Street, Covent Garden, London, United Kingdom, WC2H 9JQ
          </p>
          <p className="mt-3 border-t border-border pt-3 text-xs text-muted-foreground text-pretty">
            Under the umbrella of the Swiss inherit fiduciary structured platform holding{" "}
            <span className="font-medium text-foreground">MCC Holding Hong Kong Corp. Ltd.</span>
          </p>
          <SwissInheritBadge compact className="mt-4" />
        </div>

        <RegulatoryDisclaimer id="licensing-disclaimer-title" className="mt-4" />

        <p className="mt-6 text-center text-xs text-muted-foreground">
          {"\u00A9"} 2024 MCC Holding SA. For qualified investors only.
        </p>
      </div>
    </main>
  )
}
