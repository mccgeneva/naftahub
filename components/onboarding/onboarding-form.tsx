"use client"

import { useRef, useState } from "react"
import Link from "next/link"
import { upload } from "@vercel/blob/client"
import { Check, CheckCircle2, ChevronLeft, ChevronRight, FileText, Loader2, ScanSearch, Upload, X } from "lucide-react"
import { COST_CATALOGUE_META, COST_SECTIONS } from "@/lib/cost-catalogue"
import { TERMS_META, TERMS_SECTIONS } from "@/lib/terms-content"
import { getCountryByName } from "@/lib/countries"
import { ONBOARDING_TIER_LABELS, type OnboardingTier } from "@/lib/onboarding-types"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Textarea } from "@/components/ui/textarea"
import { Checkbox } from "@/components/ui/checkbox"
import { CountryCombobox } from "@/components/country-combobox"

const PASSPORT_ACCEPT = "image/*,application/pdf,.pdf,.heic,.heif"
// No `accept` filter for KYC: iOS greys out any file outside the list (e.g. Pages
// files or documents saved without an extension), so every file stays selectable.
const KYC_ACCEPT = undefined
const MAX_BYTES = 15 * 1024 * 1024

const DOCX_TYPE = "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
const DOC_TYPE = "application/msword"

const IMAGE_EXT: Record<string, string> = {
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  png: "image/png",
  webp: "image/webp",
  gif: "image/gif",
  heic: "image/heic",
  heif: "image/heif",
  bmp: "image/bmp",
  tif: "image/tiff",
  tiff: "image/tiff",
}

function extFor(file: File) {
  const nameExt = file.name.split(".").pop()?.toLowerCase() ?? ""
  if (file.type === "application/pdf" || nameExt === "pdf") return "pdf"
  if (file.type === DOCX_TYPE || nameExt === "docx") return "docx"
  if (file.type === DOC_TYPE || nameExt === "doc") return "doc"
  if (/heic|heif/i.test(file.type)) return "heic"
  if (file.type.startsWith("image/")) {
    const sub = file.type.slice(6).replace("jpeg", "jpg").replace("svg+xml", "svg")
    return sub || "jpg"
  }
  return IMAGE_EXT[nameExt] ? nameExt : "jpg"
}

function contentTypeFor(file: File) {
  if (file.type) return file.type
  const ext = extFor(file)
  if (ext === "pdf") return "application/pdf"
  if (ext === "docx") return DOCX_TYPE
  if (ext === "doc") return DOC_TYPE
  return IMAGE_EXT[ext] ?? "image/jpeg"
}

function kycExtFor(file: File) {
  const known = extFor(file)
  const nameExt = file.name.includes(".") ? (file.name.split(".").pop()?.toLowerCase() ?? "") : ""
  const isKnown = known === "pdf" || known === "docx" || known === "doc" || file.type.startsWith("image/") || !!IMAGE_EXT[nameExt]
  if (isKnown) return known
  return /^[a-z0-9]{1,8}$/.test(nameExt) ? nameExt : "bin"
}

function kycContentTypeFor(file: File) {
  if (file.type) return file.type
  const ext = kycExtFor(file)
  if (ext === "pdf") return "application/pdf"
  if (ext === "docx") return DOCX_TYPE
  if (ext === "doc") return DOC_TYPE
  return IMAGE_EXT[ext] ?? "application/octet-stream"
}

function FilePicker({
  id,
  label,
  hint,
  file,
  onChange,
  required,
  accept,
}: {
  id: string
  label: string
  hint: string
  file: File | null
  onChange: (f: File | null) => void
  required?: boolean
  accept?: string
}) {
  const ref = useRef<HTMLInputElement>(null)
  return (
    <div className="flex flex-col gap-2">
      <Label htmlFor={id}>
        {label} {required ? <span className="text-destructive">*</span> : <span className="text-muted-foreground">(optional)</span>}
      </Label>
      <input
        ref={ref}
        id={id}
        type="file"
        accept={accept}
        className="sr-only"
        onChange={(e) => onChange(e.target.files?.[0] ?? null)}
      />
      {file ? (
        <div className="flex min-h-11 items-center gap-3 rounded-lg border border-border bg-muted/40 px-3 py-2">
          <FileText className="h-5 w-5 shrink-0 text-primary" aria-hidden="true" />
          <span className="min-w-0 flex-1 truncate text-sm text-foreground">{file.name}</span>
          <Button
            type="button"
            variant="ghost"
            size="icon"
            className="h-11 w-11 shrink-0"
            aria-label={`Remove ${label}`}
            onClick={() => {
              onChange(null)
              if (ref.current) ref.current.value = ""
            }}
          >
            <X className="h-4 w-4" />
          </Button>
        </div>
      ) : (
        <button
          type="button"
          onClick={() => ref.current?.click()}
          className="flex min-h-24 flex-col items-center justify-center gap-1 rounded-lg border border-dashed border-border bg-muted/20 px-4 py-4 text-center transition-colors hover:bg-muted/40 focus:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          <Upload className="h-5 w-5 text-primary" aria-hidden="true" />
          <span className="text-sm font-medium text-foreground">Tap to upload</span>
          <span className="text-xs text-muted-foreground">{hint}</span>
        </button>
      )}
    </div>
  )
}

type ScanState = "idle" | "uploading" | "scanning" | "filled" | "manual" | "error"

interface ExtractedFields {
  documentType?: string
  fullName?: string
  email?: string
  phone?: string
  country?: string
  nationality?: string
  company?: string
  address?: string
  dateOfBirth?: string
  passportNo?: string
  validUntil?: string
}

const STEPS = ["Documents", "Your details", "Membership", "Agreement"] as const

const MEMBERSHIP_ROWS = COST_SECTIONS.find((s) => s.id === "membership")?.rows ?? []

const TIER_CARDS: {
  id: OnboardingTier
  match: string
  summary: string
  highlights: string[]
  excluded: string[]
}[] = [
  {
    id: "visitor",
    match: "Visitor",
    summary: "Free banking account: send and receive payments with no membership fee.",
    highlights: [
      "Receive payments in any currency, any amount",
      "Send payments in any currency, any amount (SWIFT, SEPA, instant transfers)",
      "Multi-currency bank accounts with your own IBAN details",
      "Transaction history and account overview",
      "Payees and payment management",
      "Bankeka secure messaging with the MCC team",
      "NQAi AI co-pilot",
      "Due-diligence tools",
    ],
    excluded: [
      "Currency exchange and trading",
      "Bank instruments, leverage and yield programs",
      "Treasury payouts, sub-accounts, cards and paymaster",
    ],
  },
  {
    id: "pro",
    match: "PRO",
    summary: "For active private investors and SMEs.",
    highlights: [
      "Everything in Visitor, plus:",
      "Live FX exchange between currencies",
      "NAFTAhub trading, trading desk and commodity trading",
      "Bank instruments (BG, SBLC, MTN), SWIFT MT103 / MT760",
      "Leverage lines, internal loans and treasury services",
      "Sub-accounts, cards, payment gateway and paymaster",
      "Trading volume up to €5M / month",
      "Dedicated account manager, email and phone support",
    ],
    excluded: ["Unlimited trading volume", "Priority instrument issuance and fiduciary custody"],
  },
  {
    id: "avantgarde",
    match: "Avant-Garde",
    summary: "For institutions and high-net-worth clients.",
    highlights: [
      "Everything in PRO, plus:",
      "Unlimited trading volume",
      "Priority SBLC / MTN / BG issuance",
      "Yield / PPP program enrollment",
      "Fiduciary and asset custody mandate",
      "Institutional desk and securities settlement",
      "Bespoke compliance and legal desk",
    ],
    excluded: [],
  },
]

function tierRows(match: string) {
  return MEMBERSHIP_ROWS.filter((r) => r.item === match || r.item.startsWith(`${match} —`)).map((r) => ({
    label: r.item.includes("—") ? r.item.split("—")[1].trim() : "Membership",
    fee: r.fee,
  }))
}

function ScanStatus({ state, message }: { state: ScanState; message: string }) {
  if (state === "idle") return null
  const busy = state === "uploading" || state === "scanning"
  const tone =
    state === "filled"
      ? "border-primary/30 bg-primary/5 text-foreground"
      : state === "error"
        ? "border-destructive/40 bg-destructive/10 text-destructive"
        : "border-border bg-muted/40 text-muted-foreground"
  return (
    <p role="status" className={`flex items-start gap-2 rounded-md border px-3 py-2 text-sm leading-relaxed ${tone}`}>
      {busy ? (
        <Loader2 className="mt-0.5 h-4 w-4 shrink-0 animate-spin" aria-hidden="true" />
      ) : state === "filled" ? (
        <ScanSearch className="mt-0.5 h-4 w-4 shrink-0 text-primary" aria-hidden="true" />
      ) : (
        <FileText className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
      )}
      <span>{message}</span>
    </p>
  )
}

export function OnboardingForm() {
  const [step, setStep] = useState(0)
  const [fullName, setFullName] = useState("")
  const [email, setEmail] = useState("")
  const [phone, setPhone] = useState("")
  const [country, setCountry] = useState("")
  const [company, setCompany] = useState("")
  const [message, setMessage] = useState("")
  const [passport, setPassport] = useState<File | null>(null)
  const [kyc, setKyc] = useState<File | null>(null)
  const [passportPath, setPassportPath] = useState<string | null>(null)
  const [kycPath, setKycPath] = useState<string | null>(null)
  const [passportScan, setPassportScan] = useState<{ state: ScanState; message: string }>({ state: "idle", message: "" })
  const [kycScan, setKycScan] = useState<{ state: ScanState; message: string }>({ state: "idle", message: "" })
  const [utility, setUtility] = useState<File | null>(null)
  const [utilityPath, setUtilityPath] = useState<string | null>(null)
  const [utilityScan, setUtilityScan] = useState<{ state: ScanState; message: string }>({ state: "idle", message: "" })
  const [extracted, setExtracted] = useState<ExtractedFields>({})
  const [tier, setTier] = useState<OnboardingTier | null>(null)
  const [readToEnd, setReadToEnd] = useState(false)
  const [termsAccepted, setTermsAccepted] = useState(false)
  const [consent, setConsent] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState("")
  const [reference, setReference] = useState<string | null>(null)
  const topRef = useRef<HTMLDivElement>(null)
  const uploadSeq = useRef({ passport: 0, kyc: 0, utility: 0 })

  const applyFields = (f: ExtractedFields) => {
    if (f.fullName) setFullName((v) => v || f.fullName!)
    if (f.email) setEmail((v) => v || f.email!.toLowerCase())
    if (f.phone) setPhone((v) => v || f.phone!)
    if (f.company) setCompany((v) => v || f.company!)
    const countryName = getCountryByName(f.country ?? "")?.name ?? getCountryByName(f.nationality ?? "")?.name
    if (countryName) setCountry((v) => v || countryName)
    setExtracted((prev) => {
      const next = { ...prev }
      for (const [k, v] of Object.entries(f) as [keyof ExtractedFields, string | undefined][]) {
        if (v && !next[k]) next[k] = v
      }
      return next
    })
  }

  const filledLabels = (f: ExtractedFields) =>
    [
      f.fullName && "name",
      f.email && "email",
      f.phone && "phone",
      (f.country || f.nationality) && "country",
      f.company && "company",
      f.passportNo && "document number",
      f.dateOfBirth && "date of birth",
    ].filter(Boolean) as string[]

  const handleFile = async (kind: "passport" | "kyc" | "utility", file: File | null) => {
    const setFile = kind === "passport" ? setPassport : kind === "kyc" ? setKyc : setUtility
    const setPath = kind === "passport" ? setPassportPath : kind === "kyc" ? setKycPath : setUtilityPath
    const setScan = kind === "passport" ? setPassportScan : kind === "kyc" ? setKycScan : setUtilityScan
    const seq = ++uploadSeq.current[kind]
    setFile(file)
    setPath(null)
    setError("")
    if (!file) return setScan({ state: "idle", message: "" })
    if (file.size > MAX_BYTES) return setScan({ state: "error", message: `${file.name} is larger than 15 MB.` })

    const label = kind === "passport" ? "passport" : kind === "kyc" ? "KYC document" : "proof of address"
    const ext = kind === "passport" ? extFor(file) : kycExtFor(file)
    const contentType = kind === "passport" ? contentTypeFor(file) : kycContentTypeFor(file)
    try {
      setScan({ state: "uploading", message: `Uploading your ${label}…` })
      const blob = await upload(`onboarding/${Date.now()}-${kind}.${ext}`, file, {
        access: "public",
        handleUploadUrl: "/api/onboarding/blob-upload",
        contentType,
      })
      if (seq !== uploadSeq.current[kind]) return
      setPath(blob.pathname)
      setScan({ state: "scanning", message: `Reading your ${label} and filling in your details…` })
      const res = await fetch("/api/onboarding/scan", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ pathname: blob.pathname, contentType, filename: file.name }),
      })
      const data = (await res.json().catch(() => ({}))) as { ok?: boolean; fields?: ExtractedFields; error?: string }
      if (seq !== uploadSeq.current[kind]) return
      if (!res.ok || !data.ok || !data.fields) {
        return setScan({
          state: "manual",
          message: `${label[0].toUpperCase()}${label.slice(1)} uploaded. ${data.error ?? "Please complete your details manually."}`,
        })
      }
      applyFields(data.fields)
      const found = filledLabels(data.fields)
      setScan(
        found.length
          ? {
              state: "filled",
              message: `${data.fields.documentType || "Document"} recognised — ${found.join(", ")} filled in. Please check them in the next step.`,
            }
          : { state: "manual", message: `${label[0].toUpperCase()}${label.slice(1)} uploaded. No details could be read — please fill them in.` },
      )
    } catch {
      if (seq !== uploadSeq.current[kind]) return
      setPath(null)
      setScan({ state: "error", message: `The ${label} couldn't be uploaded. Please try again.` })
    }
  }

  const scanning = [passportScan.state, kycScan.state, utilityScan.state].some(
    (s) => s === "uploading" || s === "scanning",
  )

  const validate = (s: number): string => {
    if (s === 0) {
      if (!passport) return "Please upload a copy of your passport."
      if (!passportPath) return scanning ? "Please wait until your passport has finished uploading." : "Please upload your passport again."
      if (kyc && !kycPath) return scanning ? "Please wait until your KYC document has finished uploading." : "Please upload your KYC document again."
      if (!utility)
        return "Please upload a proof of address: a bank statement, an energy invoice or a tax declaration for your home."
      if (!utilityPath)
        return scanning ? "Please wait until your proof of address has finished uploading." : "Please upload your proof of address again."
    }
    if (s === 1) {
      if (!fullName.trim()) return "Please enter your full name."
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) return "Please enter a valid email address."
      if (!phone.trim()) return "Please enter a phone number."
    }
    if (s === 2 && !tier) return "Please choose the membership you want to apply for."
    if (s === 3) {
      if (!readToEnd) return "Please scroll to the end of the agreement, terms and costs."
      if (!termsAccepted) return "Please confirm you have read and accept the agreement, terms and costs."
      if (!consent) return "Please confirm you agree to the review of your documents."
    }
    return ""
  }

  const goTo = (next: number) => {
    setError("")
    setStep(next)
    topRef.current?.scrollIntoView({ behavior: "smooth", block: "start" })
  }

  const next = () => {
    const msg = validate(step)
    if (msg) return setError(msg)
    goTo(step + 1)
  }

  const submit = async () => {
    for (let s = 0; s < STEPS.length; s++) {
      const msg = validate(s)
      if (msg) {
        setStep(s)
        return setError(msg)
      }
    }
    setBusy(true)
    setError("")
    try {
      const res = await fetch("/api/onboarding/submit", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          fullName,
          email,
          phone,
          country,
          company,
          message,
          consent,
          tier,
          termsAccepted,
          passportPathname: passportPath,
          passportContentType: passport ? contentTypeFor(passport) : null,
          kycPathname: kycPath,
          kycContentType: kyc && kycPath ? kycContentTypeFor(kyc) : null,
          kycFilename: kyc && kycPath ? kyc.name : null,
          utilityPathname: utilityPath,
          utilityContentType: utility && utilityPath ? kycContentTypeFor(utility) : null,
          utilityFilename: utility && utilityPath ? utility.name : null,
        }),
      })
      const data = (await res.json().catch(() => ({}))) as { ok?: boolean; error?: string; reference?: string }
      if (!res.ok || !data.ok) throw new Error(data.error || "We couldn't send your application. Please try again.")
      setReference(data.reference ?? "")
    } catch (err) {
      setError(err instanceof Error ? err.message : "Something went wrong. Please try again.")
    } finally {
      setBusy(false)
    }
  }

  if (reference !== null) {
    return (
      <div className="flex flex-col items-center gap-4 py-4 text-center">
        <CheckCircle2 className="h-12 w-12 text-primary" aria-hidden="true" />
        <h2 className="text-xl font-semibold text-foreground text-balance">Application received</h2>
        <p className="text-sm leading-relaxed text-muted-foreground text-pretty">
          Thank you, {fullName.split(" ")[0] || "and welcome"}. Our onboarding team will review your{" "}
          {tier ? ONBOARDING_TIER_LABELS[tier] : ""} application and contact you at{" "}
          <span className="font-medium text-foreground">{email}</span> to complete your enrolment.
        </p>
        {reference && <p className="rounded-md bg-muted px-3 py-2 font-mono text-sm text-foreground">Reference {reference}</p>}
        <Button asChild variant="outline" className="h-11 w-full">
          <Link href="/login">Back to sign in</Link>
        </Button>
      </div>
    )
  }

  const extraDetails = [
    ["Nationality", extracted.nationality],
    ["Date of birth", extracted.dateOfBirth],
    ["Document no.", extracted.passportNo],
    ["Valid until", extracted.validUntil],
    ["Address", extracted.address],
  ].filter(([, v]) => v) as [string, string][]

  return (
    <div ref={topRef} className="flex scroll-mt-4 flex-col gap-5">
      <ol className="grid grid-cols-4 gap-2" aria-label="Application steps">
        {STEPS.map((label, i) => (
          <li key={label} className="flex flex-col gap-1.5" aria-current={i === step ? "step" : undefined}>
            <span className={`h-1.5 rounded-full ${i <= step ? "bg-primary" : "bg-muted"}`} />
            <span className={`text-xs leading-tight ${i === step ? "font-medium text-foreground" : "text-muted-foreground"}`}>
              {label}
            </span>
          </li>
        ))}
      </ol>

      {step === 0 && (
        <section className="flex flex-col gap-4" aria-labelledby="onb-step-docs">
          <div className="flex flex-col gap-1">
            <h2 id="onb-step-docs" className="text-lg font-semibold text-foreground">
              Upload your documents
            </h2>
            <p className="text-sm leading-relaxed text-muted-foreground">
              We read them automatically and fill in your details for you.
            </p>
          </div>
          <FilePicker
            id="onb-passport"
            label="Passport copy"
            hint="Photo or PDF of the bio-data page · max 15 MB"
            file={passport}
            onChange={(f) => handleFile("passport", f)}
            accept={PASSPORT_ACCEPT}
            required
          />
          <ScanStatus state={passportScan.state} message={passportScan.message} />
          <FilePicker
            id="onb-kyc"
            label="KYC document"
            hint="Client information sheet or any document — PDF, Word, Pages or image · max 15 MB"
            accept={KYC_ACCEPT}
            file={kyc}
            onChange={(f) => handleFile("kyc", f)}
          />
          <ScanStatus state={kycScan.state} message={kycScan.message} />
          <FilePicker
            id="onb-utility"
            label="Proof of address (utility bill)"
            hint="Bank account statement, energy invoice or tax declaration for your home — dated within 3 months where possible · PDF, Word or image · max 15 MB"
            accept={KYC_ACCEPT}
            file={utility}
            onChange={(f) => handleFile("utility", f)}
            required
          />
          <ScanStatus state={utilityScan.state} message={utilityScan.message} />
        </section>
      )}

      {step === 1 && (
        <section className="flex flex-col gap-4" aria-labelledby="onb-step-details">
          <div className="flex flex-col gap-1">
            <h2 id="onb-step-details" className="text-lg font-semibold text-foreground">
              Check your details
            </h2>
            <p className="text-sm leading-relaxed text-muted-foreground">
              Filled in from your documents where possible. Correct anything that&apos;s wrong.
            </p>
          </div>
          <div className="flex flex-col gap-2">
            <Label htmlFor="onb-name">
              Full name <span className="text-destructive">*</span>
            </Label>
            <Input id="onb-name" value={fullName} onChange={(e) => setFullName(e.target.value)} autoComplete="name" className="h-11 text-base" />
          </div>
          <div className="flex flex-col gap-2">
            <Label htmlFor="onb-email">
              Email <span className="text-destructive">*</span>
            </Label>
            <Input id="onb-email" type="email" inputMode="email" value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="email" className="h-11 text-base" />
          </div>
          <div className="flex flex-col gap-2">
            <Label htmlFor="onb-phone">
              Phone <span className="text-destructive">*</span>
            </Label>
            <Input id="onb-phone" type="tel" inputMode="tel" value={phone} onChange={(e) => setPhone(e.target.value)} autoComplete="tel" className="h-11 text-base" />
          </div>
          <div className="flex flex-col gap-2">
            <Label>Country of residence</Label>
            <CountryCombobox value={country} onChange={setCountry} valueMode="name" />
          </div>
          <div className="flex flex-col gap-2">
            <Label htmlFor="onb-company">
              Company <span className="text-muted-foreground">(optional)</span>
            </Label>
            <Input id="onb-company" value={company} onChange={(e) => setCompany(e.target.value)} autoComplete="organization" className="h-11 text-base" />
          </div>
          {extraDetails.length > 0 && (
            <dl className="flex flex-col gap-2 rounded-lg border border-border bg-muted/30 p-3 text-sm">
              <dt className="text-xs font-medium uppercase tracking-wide text-muted-foreground">Also read from your documents</dt>
              {extraDetails.map(([k, v]) => (
                <div key={k} className="flex justify-between gap-3">
                  <dt className="shrink-0 text-muted-foreground">{k}</dt>
                  <dd className="min-w-0 break-words text-right text-foreground">{v}</dd>
                </div>
              ))}
            </dl>
          )}
          <div className="flex flex-col gap-2">
            <Label htmlFor="onb-message">
              Message <span className="text-muted-foreground">(optional)</span>
            </Label>
            <Textarea
              id="onb-message"
              value={message}
              onChange={(e) => setMessage(e.target.value)}
              rows={3}
              className="text-base"
              placeholder="Tell us briefly what you would like to use the platform for."
            />
          </div>
        </section>
      )}

      {step === 2 && (
        <section className="flex flex-col gap-4" aria-labelledby="onb-step-tier">
          <div className="flex flex-col gap-1">
            <h2 id="onb-step-tier" className="text-lg font-semibold text-foreground">
              Choose your membership
            </h2>
            <p className="text-sm leading-relaxed text-muted-foreground">
              Security deposits are refundable guarantees held in treasury, not fees.
            </p>
          </div>
          <div role="radiogroup" aria-label="Membership tier" className="flex flex-col gap-3">
            {TIER_CARDS.map((t) => {
              const selected = tier === t.id
              return (
                <button
                  key={t.id}
                  type="button"
                  role="radio"
                  aria-checked={selected}
                  onClick={() => {
                    setTier(t.id)
                    setError("")
                  }}
                  className={`flex flex-col gap-3 rounded-lg border p-4 text-left transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-ring ${
                    selected ? "border-primary bg-primary/5" : "border-border bg-card hover:bg-muted/40"
                  }`}
                >
                  <div className="flex items-start justify-between gap-3">
                    <div className="flex flex-col gap-0.5">
                      <span className="text-base font-semibold text-foreground">{ONBOARDING_TIER_LABELS[t.id]}</span>
                      <span className="text-sm text-muted-foreground">{t.summary}</span>
                    </div>
                    <span
                      className={`mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full border ${
                        selected ? "border-primary bg-primary text-primary-foreground" : "border-border"
                      }`}
                      aria-hidden="true"
                    >
                      {selected && <Check className="h-3 w-3" />}
                    </span>
                  </div>
                  <dl className="flex flex-col gap-1.5 border-t border-border pt-3 text-sm">
                    {tierRows(t.match).map((r) => (
                      <div key={r.label} className="flex items-baseline justify-between gap-3">
                        <dt className="capitalize text-muted-foreground">{r.label}</dt>
                        <dd className="text-right font-medium tabular-nums text-foreground">{r.fee}</dd>
                      </div>
                    ))}
                  </dl>
                  <ul className="flex flex-col gap-1 text-sm text-foreground">
                    {t.highlights.map((h) => (
                      <li key={h} className="flex items-start gap-2">
                        <Check className="mt-0.5 h-4 w-4 shrink-0 text-primary" aria-hidden="true" />
                        <span>{h}</span>
                      </li>
                    ))}
                  </ul>
                  {t.excluded.length > 0 && (
                    <div className="flex flex-col gap-1 border-t border-border pt-3">
                      <span className="text-xs font-medium uppercase tracking-wide text-muted-foreground">
                        Not included
                      </span>
                      <ul className="flex flex-col gap-1 text-sm text-muted-foreground">
                        {t.excluded.map((x) => (
                          <li key={x} className="flex items-start gap-2">
                            <X className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
                            <span>{x}</span>
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}
                </button>
              )
            })}
          </div>
        </section>
      )}

      {step === 3 && (
        <section className="flex flex-col gap-4" aria-labelledby="onb-step-terms">
          <div className="flex flex-col gap-1">
            <h2 id="onb-step-terms" className="text-lg font-semibold text-foreground">
              Agreement, terms &amp; costs
            </h2>
            <p className="text-sm leading-relaxed text-muted-foreground">
              Applying for <span className="font-medium text-foreground">{tier ? ONBOARDING_TIER_LABELS[tier] : "—"}</span>.
              Scroll to the end to continue.
            </p>
          </div>
          <div
            tabIndex={0}
            aria-label="Platform agreement, terms and costs"
            onScroll={(e) => {
              const el = e.currentTarget
              if (el.scrollTop + el.clientHeight >= el.scrollHeight - 16) setReadToEnd(true)
            }}
            className="flex h-80 flex-col gap-4 overflow-y-auto rounded-lg border border-border bg-muted/20 p-4 text-sm leading-relaxed text-foreground focus:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            <div className="flex flex-col gap-1">
              <h3 className="text-base font-semibold">{TERMS_META.title}</h3>
              <p className="text-xs text-muted-foreground">{TERMS_META.version}</p>
            </div>
            {TERMS_SECTIONS.map((s) => (
              <div key={s.id} className="flex flex-col gap-2">
                <h4 className="font-semibold">
                  {s.number}. {s.title}
                </h4>
                {s.intro && <p className="text-muted-foreground">{s.intro}</p>}
                {s.subsections.map((sub) => (
                  <div key={sub.heading} className="flex flex-col gap-1">
                    <p className="font-medium">{sub.heading}</p>
                    {sub.paragraphs?.map((p) => (
                      <p key={p} className="text-muted-foreground">
                        {p}
                      </p>
                    ))}
                    {sub.bullets && (
                      <ul className="flex list-disc flex-col gap-0.5 pl-5 text-muted-foreground">
                        {sub.bullets.map((b) => (
                          <li key={b}>{b}</li>
                        ))}
                      </ul>
                    )}
                  </div>
                ))}
              </div>
            ))}
            <div className="flex flex-col gap-1 border-t border-border pt-4">
              <h3 className="text-base font-semibold">{COST_CATALOGUE_META.title}</h3>
              <p className="text-xs text-muted-foreground">{COST_CATALOGUE_META.version}</p>
            </div>
            {COST_SECTIONS.map((s) => (
              <div key={s.id} className="flex flex-col gap-2">
                <h4 className="font-semibold">
                  {s.number}. {s.title}
                </h4>
                {s.intro && <p className="text-muted-foreground">{s.intro}</p>}
                <dl className="flex flex-col gap-2">
                  {s.rows.map((r) => (
                    <div key={`${r.item}-${r.fee}`} className="flex flex-col gap-0.5 rounded-md bg-card p-2">
                      <div className="flex items-baseline justify-between gap-3">
                        <dt className="font-medium">{r.item}</dt>
                        <dd className="shrink-0 text-right font-medium tabular-nums">{r.fee}</dd>
                      </div>
                      <p className="text-xs text-muted-foreground">{r.when}</p>
                    </div>
                  ))}
                </dl>
                {s.note && <p className="text-xs text-muted-foreground">{s.note}</p>}
              </div>
            ))}
            <p className="border-t border-border pt-3 text-xs text-muted-foreground">End of document.</p>
          </div>
          {!readToEnd && <p className="text-xs text-muted-foreground">Scroll to the end of the document to accept it.</p>}
          <label
            htmlFor="onb-terms"
            className={`flex min-h-11 items-start gap-3 text-sm leading-relaxed ${
              readToEnd ? "cursor-pointer text-foreground" : "cursor-not-allowed text-muted-foreground"
            }`}
          >
            <Checkbox
              id="onb-terms"
              checked={termsAccepted}
              disabled={!readToEnd}
              onCheckedChange={(v) => setTermsAccepted(v === true)}
              className="mt-0.5"
            />
            <span>I have read, understood and accept the Platform Terms of Use and the Terms &amp; Costs fee catalogue.</span>
          </label>
          <label htmlFor="onb-consent" className="flex min-h-11 cursor-pointer items-start gap-3 text-sm leading-relaxed text-foreground">
            <Checkbox id="onb-consent" checked={consent} onCheckedChange={(v) => setConsent(v === true)} className="mt-0.5" />
            <span>
              I agree that MCC Capital may review my documents and contact me to complete onboarding. Documents are used only for
              identity verification.
            </span>
          </label>
        </section>
      )}

      {error && (
        <p role="alert" className="rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2 text-sm text-destructive">
          {error}
        </p>
      )}

      <div className="flex gap-3">
        {step > 0 && (
          <Button type="button" variant="outline" className="h-11 flex-1" onClick={() => goTo(step - 1)} disabled={busy}>
            <ChevronLeft className="h-4 w-4" aria-hidden="true" />
            Back
          </Button>
        )}
        {step < STEPS.length - 1 ? (
          <Button type="button" className="h-11 flex-1" onClick={next} disabled={step === 0 && scanning}>
            {step === 0 && scanning ? (
              <span className="flex items-center gap-2">
                <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                Reading documents…
              </span>
            ) : (
              <span className="flex items-center gap-1">
                Continue
                <ChevronRight className="h-4 w-4" aria-hidden="true" />
              </span>
            )}
          </Button>
        ) : (
          <Button type="button" className="h-11 flex-1" onClick={submit} disabled={busy || !readToEnd || !termsAccepted || !consent}>
            {busy ? (
              <span className="flex items-center gap-2">
                <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                Sending…
              </span>
            ) : (
              "Submit application"
            )}
          </Button>
        )}
      </div>
    </div>
  )
}
