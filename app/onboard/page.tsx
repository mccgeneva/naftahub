import Link from "next/link"
import type { Metadata } from "next"
import { ArrowLeft, ShieldCheck } from "lucide-react"
import { BrandLockup } from "@/components/brand-lockup"
import { OnboardingForm } from "@/components/onboarding/onboarding-form"

export const metadata: Metadata = {
  title: "Enrol on the platform | MCC Trading Platform",
  description: "Request access to the MCC Capital trading platform by submitting your passport and KYC documents.",
}

export default function OnboardPage() {
  return (
    <main className="flex min-h-screen justify-center bg-background px-4 py-10">
      <div className="w-full max-w-md">
        <Link
          href="/login"
          className="mb-6 inline-flex min-h-11 items-center gap-2 text-sm text-muted-foreground hover:text-foreground"
        >
          <ArrowLeft className="h-4 w-4" aria-hidden="true" />
          Back to sign in
        </Link>
        <div className="mb-6 flex flex-col items-center text-center">
          <BrandLockup size="lg" />
          <h1 className="mt-6 text-2xl font-bold text-foreground text-balance">Enrol on the platform</h1>
          <p className="mt-2 text-sm leading-relaxed text-muted-foreground text-pretty">
            Upload a copy of your passport and, if you have one, a KYC document. Our team reviews every request and will
            contact you to complete onboarding.
          </p>
        </div>

        <div className="rounded-xl border border-border bg-card p-5 shadow-sm sm:p-8">
          <OnboardingForm />
        </div>

        <p className="mt-4 flex items-start gap-2 text-xs leading-relaxed text-muted-foreground">
          <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-primary" aria-hidden="true" />
          Your documents are stored securely and seen only by our onboarding team.
        </p>
      </div>
    </main>
  )
}
