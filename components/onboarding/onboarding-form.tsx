"use client"

import { useRef, useState } from "react"
import Link from "next/link"
import { upload } from "@vercel/blob/client"
import { CheckCircle2, FileText, Loader2, Upload, X } from "lucide-react"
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

export function OnboardingForm() {
  const [fullName, setFullName] = useState("")
  const [email, setEmail] = useState("")
  const [phone, setPhone] = useState("")
  const [country, setCountry] = useState("")
  const [company, setCompany] = useState("")
  const [message, setMessage] = useState("")
  const [passport, setPassport] = useState<File | null>(null)
  const [kyc, setKyc] = useState<File | null>(null)
  const [consent, setConsent] = useState(false)
  const [busy, setBusy] = useState(false)
  const [stage, setStage] = useState("")
  const [error, setError] = useState("")
  const [reference, setReference] = useState<string | null>(null)

  const submit = async (e: React.FormEvent) => {
    e.preventDefault()
    setError("")
    if (!passport) return setError("Please upload a copy of your passport.")
    for (const f of [passport, kyc]) {
      if (f && f.size > MAX_BYTES) return setError(`${f.name} is larger than 15 MB.`)
    }
    if (!consent) return setError("Please confirm you agree to the review of your documents.")

    setBusy(true)
    try {
      const stamp = Date.now()
      setStage("Uploading passport…")
      const passportBlob = await upload(`onboarding/${stamp}-passport.${extFor(passport)}`, passport, {
        access: "public",
        handleUploadUrl: "/api/onboarding/blob-upload",
        contentType: contentTypeFor(passport),
      })
      let kycBlob: { pathname: string } | null = null
      if (kyc) {
        setStage("Uploading KYC document…")
        kycBlob = await upload(`onboarding/${stamp}-kyc.${kycExtFor(kyc)}`, kyc, {
          access: "public",
          handleUploadUrl: "/api/onboarding/blob-upload",
          contentType: kycContentTypeFor(kyc),
        })
      }

      setStage("Sending your request…")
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
          passportPathname: passportBlob.pathname,
          passportContentType: contentTypeFor(passport),
          kycPathname: kycBlob?.pathname ?? null,
          kycContentType: kyc ? kycContentTypeFor(kyc) : null,
          kycFilename: kyc?.name ?? null,
        }),
      })
      const data = (await res.json().catch(() => ({}))) as { ok?: boolean; error?: string; reference?: string }
      if (!res.ok || !data.ok) throw new Error(data.error || "We couldn't send your request. Please try again.")
      setReference(data.reference ?? "")
    } catch (err) {
      setError(err instanceof Error ? err.message : "Something went wrong. Please try again.")
    } finally {
      setBusy(false)
      setStage("")
    }
  }

  if (reference !== null) {
    return (
      <div className="flex flex-col items-center gap-4 py-4 text-center">
        <CheckCircle2 className="h-12 w-12 text-primary" aria-hidden="true" />
        <h2 className="text-xl font-semibold text-foreground text-balance">Request received</h2>
        <p className="text-sm leading-relaxed text-muted-foreground text-pretty">
          Thank you, {fullName.split(" ")[0] || "and welcome"}. Our onboarding team will review your documents and contact
          you at <span className="font-medium text-foreground">{email}</span> to complete your enrolment.
        </p>
        {reference && (
          <p className="rounded-md bg-muted px-3 py-2 font-mono text-sm text-foreground">Reference {reference}</p>
        )}
        <Button asChild variant="outline" className="h-11 w-full">
          <Link href="/login">Back to sign in</Link>
        </Button>
      </div>
    )
  }

  return (
    <form onSubmit={submit} className="flex flex-col gap-5" noValidate>
      <div className="flex flex-col gap-2">
        <Label htmlFor="onb-name">
          Full name <span className="text-destructive">*</span>
        </Label>
        <Input id="onb-name" value={fullName} onChange={(e) => setFullName(e.target.value)} autoComplete="name" className="h-11 text-base" required />
      </div>
      <div className="flex flex-col gap-2">
        <Label htmlFor="onb-email">
          Email <span className="text-destructive">*</span>
        </Label>
        <Input id="onb-email" type="email" inputMode="email" value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="email" className="h-11 text-base" required />
      </div>
      <div className="flex flex-col gap-2">
        <Label htmlFor="onb-phone">
          Phone <span className="text-destructive">*</span>
        </Label>
        <Input id="onb-phone" type="tel" inputMode="tel" value={phone} onChange={(e) => setPhone(e.target.value)} autoComplete="tel" className="h-11 text-base" required />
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

      <FilePicker
        id="onb-passport"
        label="Passport copy"
        hint="Photo or PDF of the bio-data page · max 15 MB"
        file={passport}
        onChange={setPassport}
        accept={PASSPORT_ACCEPT}
        required
      />
      <FilePicker
        id="onb-kyc"
        label="KYC document"
        hint="Any document — PDF, Word, Pages or image · max 15 MB"
        accept={KYC_ACCEPT}
        file={kyc}
        onChange={setKyc}
      />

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

      <label htmlFor="onb-consent" className="flex min-h-11 cursor-pointer items-start gap-3 text-sm leading-relaxed text-muted-foreground">
        <Checkbox id="onb-consent" checked={consent} onCheckedChange={(v) => setConsent(v === true)} className="mt-0.5" />
        <span>
          I agree that MCC Capital may review my documents and contact me to complete onboarding. Documents are used only for
          identity verification.
        </span>
      </label>

      {error && (
        <p role="alert" className="rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2 text-sm text-destructive">
          {error}
        </p>
      )}

      <Button type="submit" className="h-11 w-full" disabled={busy}>
        {busy ? (
          <span className="flex items-center gap-2">
            <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
            {stage || "Sending…"}
          </span>
        ) : (
          "Submit enrolment request"
        )}
      </Button>
    </form>
  )
}
