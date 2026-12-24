"use client"

import { useEffect, useState } from "react"
import { toast } from "sonner"
import { upload } from "@vercel/blob/client"
import { FileSignature, Loader2, ImageIcon, PenLine, X } from "lucide-react"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Textarea } from "@/components/ui/textarea"
import { Badge } from "@/components/ui/badge"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { useCurrentUser } from "@/lib/use-current-user"
import { usePdfViewer } from "@/lib/pdf-viewer"
import { saveMyPaymasterAgreement } from "@/app/actions/paymaster"
import { generatePaymasterAgreementPdf, type AgreementImage } from "@/lib/paymaster-agreement-pdf"
import {
  emptyAgreementForm,
  type AgreementParty,
  type PaymasterAccount,
  type PaymasterAgreement,
  type PaymasterAgreementForm,
} from "@/lib/paymaster"

const MAX_IMAGE_SIDE = 1400

// jsPDF cannot decode many real-world files (progressive JPEGs, interlaced or
// 16-bit PNGs, phone photos), and a failed decode leaves the PDF blank. Redraw
// every image on a canvas and re-encode it as a plain PNG it always accepts.
function dataUrlToImage(dataUrl: string): Promise<AgreementImage> {
  return new Promise((resolve, reject) => {
    const img = new Image()
    img.crossOrigin = "anonymous"
    img.onload = () => {
      const w0 = img.naturalWidth
      const h0 = img.naturalHeight
      if (!w0 || !h0) {
        reject(new Error("The file is not a valid image."))
        return
      }
      const scale = Math.min(1, MAX_IMAGE_SIDE / Math.max(w0, h0))
      const width = Math.max(1, Math.round(w0 * scale))
      const height = Math.max(1, Math.round(h0 * scale))
      try {
        const canvas = document.createElement("canvas")
        canvas.width = width
        canvas.height = height
        const ctx = canvas.getContext("2d")
        if (!ctx) throw new Error("no canvas")
        ctx.drawImage(img, 0, 0, width, height)
        resolve({ dataUrl: canvas.toDataURL("image/png"), width, height })
      } catch {
        resolve({ dataUrl, width: w0, height: h0 })
      }
    }
    img.onerror = () => reject(new Error("The file is not a valid image."))
    img.src = dataUrl
  })
}

function readFile(file: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onerror = () => reject(new Error("Could not read the image."))
    reader.onload = () => resolve(String(reader.result))
    reader.readAsDataURL(file)
  })
}

async function loadRemoteImage(url: string): Promise<AgreementImage | null> {
  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(20000) })
    if (!res.ok) return null
    return await dataUrlToImage(await readFile(await res.blob()))
  } catch {
    return null
  }
}

export function PaymasterAgreementCard({
  account,
  editing,
  onSaved,
  onCancelEdit,
}: {
  account: PaymasterAccount | null
  editing: PaymasterAgreement | null
  onSaved: () => void
  onCancelEdit: () => void
}) {
  const user = useCurrentUser()
  const { show } = usePdfViewer()
  const [form, setForm] = useState<PaymasterAgreementForm>(
    () =>
      editing?.formData ??
      emptyAgreementForm({
        name: user.company ?? "",
        representative: user.fullName ?? "",
        email: user.accountEmail || user.email || "",
      }),
  )
  const [letterhead, setLetterhead] = useState<AgreementImage | null>(null)
  const [signature, setSignature] = useState<AgreementImage | null>(null)
  const [uploading, setUploading] = useState<"letterhead" | "signature" | null>(null)
  const [busy, setBusy] = useState(false)

  // A legacy agreement saved before form data existed opens prefilled with
  // what was stored on the record.
  useEffect(() => {
    if (editing && !editing.formData) {
      setForm((f) => ({
        ...f,
        client: {
          ...f.client,
          name: editing.counterpartyName,
          email: editing.counterpartyEmail,
          address: editing.counterpartyAddress,
        },
      }))
    }
  }, [editing])

  // Reload the stored letterhead and signature when reopening an agreement.
  useEffect(() => {
    const lh = editing?.formData?.letterheadUrl
    const sg = editing?.formData?.signatureUrl
    if (lh) loadRemoteImage(lh).then(setLetterhead)
    if (sg) loadRemoteImage(sg).then(setSignature)
  }, [editing])

  const setParty = (side: "paymaster" | "client", key: keyof AgreementParty, value: string) =>
    setForm((f) => ({ ...f, [side]: { ...f[side], [key]: value } }))
  const set = <K extends keyof PaymasterAgreementForm>(key: K, value: PaymasterAgreementForm[K]) =>
    setForm((f) => ({ ...f, [key]: value }))

  async function pickImage(file: File | undefined, kind: "letterhead" | "signature") {
    if (!file) return
    if (file.type && !/^image\/(png|jpe?g|webp|heic|heif)$/i.test(file.type)) {
      toast.error("Use a PNG, JPEG, WebP or HEIC image.")
      return
    }
    let image: AgreementImage
    try {
      image = await dataUrlToImage(await readFile(file))
      if (kind === "letterhead") setLetterhead(image)
      else setSignature(image)
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not load the image.")
      return
    }
    setUploading(kind)
    try {
      const normalized = await (await fetch(image.dataUrl)).blob()
      const stored = await upload(`paymaster/assets/${kind}-${Date.now()}.png`, normalized, {
        access: "public",
        handleUploadUrl: "/api/paymaster/blob-upload",
        abortSignal: AbortSignal.timeout(60000),
      })
      set(kind === "letterhead" ? "letterheadUrl" : "signatureUrl", stored.url)
    } catch {
      toast.warning("The image is used for this PDF but could not be saved for later edits.")
    } finally {
      setUploading(null)
    }
  }

  function clearImage(kind: "letterhead" | "signature") {
    if (kind === "letterhead") {
      setLetterhead(null)
      set("letterheadUrl", null)
    } else {
      setSignature(null)
      set("signatureUrl", null)
    }
  }

  const canGenerate =
    form.paymaster.name.trim() && form.paymaster.representative.trim() && form.client.name.trim() && !uploading

  async function generate() {
    setBusy(true)
    try {
      const version = editing ? editing.version + 1 : 1
      const pdf = generatePaymasterAgreementPdf({
        reference: editing?.reference,
        version,
        form,
        account:
          account?.status === "active" && account.iban
            ? {
                iban: account.iban,
                bic: account.bic ?? "",
                bankName: account.bankName ?? "",
                currency: account.currency,
                purpose: account.purpose,
                transferReference: account.transferReference,
              }
            : null,
        letterhead,
        signature,
      })

      let pdfUrl: string | null = null
      try {
        const blob = pdf.doc.output("blob")
        const file = new File([blob], pdf.filename, { type: "application/pdf" })
        const stored = await upload(`paymaster/${pdf.filename}`, file, {
          access: "public",
          handleUploadUrl: "/api/paymaster/blob-upload",
          abortSignal: AbortSignal.timeout(60000),
        })
        pdfUrl = stored.url
      } catch {
        toast.warning("The agreement was generated but the PDF could not be stored. You can still download it now.")
      }

      const res = await saveMyPaymasterAgreement({
        agreementId: editing?.id ?? null,
        reference: pdf.reference,
        title: pdf.title,
        pdfUrl,
        form,
      })
      if (!res.ok) toast.error(res.error)
      else toast.success(editing ? `Saved as version ${res.agreement.version}` : "Agreement saved to My agreements")
      show(pdf)
      onSaved()
    } finally {
      setBusy(false)
    }
  }

  return (
    <Card className="min-w-0" id="agreement-editor">
      <CardHeader>
        <div className="flex items-center justify-between gap-2">
          <div className="flex min-w-0 items-center gap-2">
            <FileSignature className="size-5 shrink-0 text-primary" aria-hidden />
            <CardTitle className="truncate text-base">{editing ? "Edit agreement" : "New paymaster agreement"}</CardTitle>
          </div>
          {editing && (
            <Badge variant="secondary" className="shrink-0">
              v{editing.version}
            </Badge>
          )}
        </div>
        <CardDescription className="text-pretty">
          {editing
            ? `Editing ${editing.reference}. Saving creates version ${editing.version + 1}; the reference stays the same.`
            : "A full international paymaster agreement on your own letterhead: 30 articles, signature blocks and four annexes."}
        </CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-5">
        <PartyFields legend="Your company (Paymaster)" prefix="pm" party={form.paymaster} onChange={(k, v) => setParty("paymaster", k, v)} />
        <PartyFields legend="Your client" prefix="cl" party={form.client} onChange={(k, v) => setParty("client", k, v)} />

        <fieldset className="flex flex-col gap-3">
          <legend className="mb-1 text-sm font-medium text-foreground">Scope and fees</legend>
          <TextArea
            id="ag-payment-description"
            label="Description of the payment"
            value={form.paymentDescription ?? ""}
            onChange={(v) => set("paymentDescription", v)}
            placeholder="e.g. Payment for 50,000 MT EN590 10ppm diesel, CIF Rotterdam, under SPA ref. MCC/2026/014 — buyer to seller, paid by SWIFT MT103 after SGS inspection"
          />
          <TextArea
            id="ag-services"
            label="Services (optional)"
            value={form.services}
            onChange={(v) => set("services", v)}
            placeholder="e.g. receipt and disbursement of funds for the purchase of EN590 diesel cargoes"
          />
          <TextArea
            id="ag-fees"
            label="Fee schedule (Annex B)"
            value={form.feeTerms}
            onChange={(v) => set("feeTerms", v)}
            placeholder="e.g. 0.5% of each disbursed amount, minimum EUR 500 per transaction, invoiced monthly"
          />
          <Field
            id="ag-cap"
            label="Liability cap (optional)"
            value={form.liabilityCap}
            onChange={(v) => set("liabilityCap", v)}
            placeholder="Default: fees paid in the previous 12 months"
          />
        </fieldset>

        <fieldset className="flex flex-col gap-3">
          <legend className="mb-1 text-sm font-medium text-foreground">Term and law</legend>
          <Field id="ag-date" label="Effective date" type="date" value={form.effectiveDate} onChange={(v) => set("effectiveDate", v)} />
          <div className="grid grid-cols-2 gap-3">
            <Field
              id="ag-term"
              label="Initial term (months)"
              type="number"
              value={String(form.termMonths)}
              onChange={(v) => set("termMonths", Number(v) || 0)}
            />
            <Field
              id="ag-notice"
              label="Notice (days)"
              type="number"
              value={String(form.noticeDays)}
              onChange={(v) => set("noticeDays", Number(v) || 0)}
            />
          </div>
          <Field id="ag-law" label="Governing law" value={form.governingLaw} onChange={(v) => set("governingLaw", v)} />
          <div className="flex flex-col gap-2">
            <Label htmlFor="ag-dispute">Dispute resolution</Label>
            <Select
              value={form.disputeResolution}
              onValueChange={(v) => set("disputeResolution", v === "courts" ? "courts" : "arbitration")}
            >
              <SelectTrigger id="ag-dispute" className="h-11 text-base">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="arbitration">ICC arbitration (recommended for cross-border)</SelectItem>
                <SelectItem value="courts">Competent state courts</SelectItem>
              </SelectContent>
            </Select>
          </div>
          <Field
            id="ag-seat"
            label={form.disputeResolution === "arbitration" ? "Seat of arbitration" : "Courts of"}
            value={form.disputeSeat}
            onChange={(v) => set("disputeSeat", v)}
          />
        </fieldset>

        <fieldset className="flex flex-col gap-3">
          <legend className="mb-1 text-sm font-medium text-foreground">Letterhead and signature</legend>
          <ImagePick
            id="ag-lh"
            icon={<ImageIcon className="size-4" aria-hidden />}
            label={uploading === "letterhead" ? "Saving letterhead…" : letterhead ? "Letterhead added" : "Upload letterhead (PNG or JPEG)"}
            onPick={(f) => pickImage(f, "letterhead")}
            onClear={letterhead ? () => clearImage("letterhead") : undefined}
          />
          <ImagePick
            id="ag-sig"
            icon={<PenLine className="size-4" aria-hidden />}
            label={uploading === "signature" ? "Saving signature…" : signature ? "Signature added" : "Upload signature (PNG or JPEG)"}
            onPick={(f) => pickImage(f, "signature")}
            onClear={signature ? () => clearImage("signature") : undefined}
          />
          <p className="text-xs leading-relaxed text-muted-foreground">
            Without a letterhead, your company name and address are printed as the header. Both images are saved with
            the agreement so you can regenerate it later.
          </p>
        </fieldset>

        <div className="flex flex-col gap-2">
          <Button className="h-11" onClick={generate} disabled={busy || !canGenerate}>
            {busy ? <Loader2 className="size-4 animate-spin" aria-hidden /> : <FileSignature className="size-4" aria-hidden />}
            {editing ? `Save version ${editing.version + 1} and generate PDF` : "Generate and save agreement"}
          </Button>
          {editing && (
            <Button variant="outline" className="h-11" onClick={onCancelEdit} disabled={busy}>
              <X className="size-4" aria-hidden />
              Cancel editing
            </Button>
          )}
        </div>
      </CardContent>
    </Card>
  )
}

function PartyFields({
  legend,
  prefix,
  party,
  onChange,
}: {
  legend: string
  prefix: string
  party: AgreementParty
  onChange: (key: keyof AgreementParty, value: string) => void
}) {
  return (
    <fieldset className="flex flex-col gap-3">
      <legend className="mb-1 text-sm font-medium text-foreground">{legend}</legend>
      <Field id={`${prefix}-name`} label="Legal name" value={party.name} onChange={(v) => onChange("name", v)} />
      <Field
        id={`${prefix}-jur`}
        label="Jurisdiction of incorporation"
        value={party.jurisdiction}
        onChange={(v) => onChange("jurisdiction", v)}
        placeholder="e.g. Switzerland"
      />
      <Field id={`${prefix}-reg`} label="Registration number" value={party.registration} onChange={(v) => onChange("registration", v)} />
      <Field id={`${prefix}-addr`} label="Registered address" value={party.address} onChange={(v) => onChange("address", v)} />
      <div className="grid grid-cols-2 gap-3">
        <Field id={`${prefix}-rep`} label="Signatory" value={party.representative} onChange={(v) => onChange("representative", v)} />
        <Field
          id={`${prefix}-title`}
          label="Position"
          value={party.representativeTitle}
          onChange={(v) => onChange("representativeTitle", v)}
          placeholder="Director"
        />
      </div>
      <Field id={`${prefix}-mail`} label="Notices email" type="email" value={party.email} onChange={(v) => onChange("email", v)} />
    </fieldset>
  )
}

function Field({
  id,
  label,
  value,
  onChange,
  type = "text",
  placeholder,
}: {
  id: string
  label: string
  value: string
  onChange: (v: string) => void
  type?: string
  placeholder?: string
}) {
  return (
    <div className="flex min-w-0 flex-col gap-2">
      <Label htmlFor={id}>{label}</Label>
      <Input
        id={id}
        type={type}
        inputMode={type === "number" ? "numeric" : undefined}
        value={value}
        placeholder={placeholder}
        onChange={(e) => onChange(e.target.value)}
        className="h-11 text-base"
      />
    </div>
  )
}

function TextArea({
  id,
  label,
  value,
  onChange,
  placeholder,
}: {
  id: string
  label: string
  value: string
  onChange: (v: string) => void
  placeholder?: string
}) {
  return (
    <div className="flex flex-col gap-2">
      <Label htmlFor={id}>{label}</Label>
      <Textarea id={id} rows={3} className="text-base" value={value} onChange={(e) => onChange(e.target.value)} placeholder={placeholder} />
    </div>
  )
}

function ImagePick({
  id,
  icon,
  label,
  onPick,
  onClear,
}: {
  id: string
  icon: React.ReactNode
  label: string
  onPick: (f: File | undefined) => void
  onClear?: () => void
}) {
  return (
    <div className="flex items-center gap-2">
      <label
        htmlFor={id}
        className="flex h-11 min-w-0 flex-1 cursor-pointer items-center gap-2 rounded-md border border-dashed border-border px-3 text-sm text-foreground hover:bg-muted/50"
      >
        {icon}
        <span className="truncate">{label}</span>
      </label>
      <input
        id={id}
        type="file"
        accept="image/png,image/jpeg,image/webp,image/heic,image/heif"
        className="sr-only"
        onChange={(e) => {
          onPick(e.target.files?.[0])
          e.target.value = ""
        }}
      />
      {onClear && (
        <Button variant="ghost" className="h-11" onClick={onClear}>
          Remove
        </Button>
      )}
    </div>
  )
}
