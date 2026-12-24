"use client"

import { useState } from "react"
import { toast } from "sonner"
import { upload } from "@vercel/blob/client"
import { FileSignature, Loader2, Download, ImageIcon, PenLine } from "lucide-react"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Textarea } from "@/components/ui/textarea"
import { useCurrentUser } from "@/lib/use-current-user"
import { usePdfViewer } from "@/lib/pdf-viewer"
import { downloadFile } from "@/lib/download-file"
import { recordPaymasterAgreement } from "@/app/actions/paymaster"
import { generatePaymasterAgreementPdf, type AgreementImage } from "@/lib/paymaster-agreement-pdf"
import type { PaymasterAccount, PaymasterAgreement } from "@/lib/paymaster"

function readImage(file: File): Promise<AgreementImage> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onerror = () => reject(new Error("Could not read the image."))
    reader.onload = () => {
      const dataUrl = String(reader.result)
      const img = new Image()
      img.onload = () => resolve({ dataUrl, width: img.naturalWidth, height: img.naturalHeight })
      img.onerror = () => reject(new Error("The file is not a valid image."))
      img.src = dataUrl
    }
    reader.readAsDataURL(file)
  })
}

export function PaymasterAgreementCard({
  account,
  agreements,
  onChanged,
}: {
  account: PaymasterAccount | null
  agreements: PaymasterAgreement[]
  onChanged: () => void
}) {
  const user = useCurrentUser()
  const { show } = usePdfViewer()
  const [company, setCompany] = useState(user.company ?? "")
  const [representative, setRepresentative] = useState(user.fullName ?? "")
  const [address, setAddress] = useState("")
  const [email, setEmail] = useState(user.accountEmail || user.email || "")
  const [registration, setRegistration] = useState("")
  const [clientName, setClientName] = useState("")
  const [clientRep, setClientRep] = useState("")
  const [clientAddress, setClientAddress] = useState("")
  const [clientEmail, setClientEmail] = useState("")
  const [feeTerms, setFeeTerms] = useState("")
  const [governingLaw, setGoverningLaw] = useState("Switzerland")
  const [letterhead, setLetterhead] = useState<AgreementImage | null>(null)
  const [signature, setSignature] = useState<AgreementImage | null>(null)
  const [busy, setBusy] = useState(false)

  async function pickImage(file: File | undefined, set: (v: AgreementImage | null) => void) {
    if (!file) return
    if (!/^image\/(png|jpe?g)$/i.test(file.type)) {
      toast.error("Use a PNG or JPEG image.")
      return
    }
    try {
      set(await readImage(file))
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not load the image.")
    }
  }

  const canGenerate = company.trim() && representative.trim() && clientName.trim()

  async function generate() {
    setBusy(true)
    try {
      const pdf = generatePaymasterAgreementPdf({
        paymaster: { company, representative, address, email, registration },
        counterparty: { name: clientName, representative: clientRep, address: clientAddress, email: clientEmail },
        account:
          account?.status === "active" && account.iban
            ? { iban: account.iban, bic: account.bic ?? "", bankName: account.bankName ?? "", currency: account.currency }
            : null,
        feeTerms,
        governingLaw,
        termMonths: 12,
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
        toast.warning("The agreement was generated but could not be stored. You can still download it now.")
      }

      const res = await recordPaymasterAgreement({
        reference: pdf.reference,
        title: pdf.title,
        counterpartyName: clientName,
        counterpartyEmail: clientEmail,
        counterpartyAddress: clientAddress,
        pdfUrl,
      })
      if (!res.ok) toast.error(res.error)
      else toast.success("Agreement generated and saved to your documents")
      show(pdf)
      onChanged()
    } finally {
      setBusy(false)
    }
  }

  return (
    <Card className="min-w-0">
      <CardHeader>
        <div className="flex items-center gap-2">
          <FileSignature className="size-5 shrink-0 text-primary" aria-hidden />
          <CardTitle className="text-base">Paymaster service agreement</CardTitle>
        </div>
        <CardDescription className="text-pretty">
          Issue an agreement between your company and your client, on your own letterhead and with your signature. You
          handle signing with your client outside the platform.
        </CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-5">
        <fieldset className="flex flex-col gap-3">
          <legend className="mb-1 text-sm font-medium text-foreground">Your company</legend>
          <Field id="pm-co" label="Company name" value={company} onChange={setCompany} />
          <Field id="pm-rep" label="Signatory" value={representative} onChange={setRepresentative} />
          <Field id="pm-reg" label="Registration number (optional)" value={registration} onChange={setRegistration} />
          <Field id="pm-addr" label="Registered address" value={address} onChange={setAddress} />
          <Field id="pm-mail" label="Email" value={email} onChange={setEmail} type="email" />
        </fieldset>

        <fieldset className="flex flex-col gap-3">
          <legend className="mb-1 text-sm font-medium text-foreground">Your client</legend>
          <Field id="pm-cn" label="Client company or name" value={clientName} onChange={setClientName} />
          <Field id="pm-cr" label="Client signatory" value={clientRep} onChange={setClientRep} />
          <Field id="pm-ca" label="Client address" value={clientAddress} onChange={setClientAddress} />
          <Field id="pm-ce" label="Client email" value={clientEmail} onChange={setClientEmail} type="email" />
        </fieldset>

        <fieldset className="flex flex-col gap-3">
          <legend className="mb-1 text-sm font-medium text-foreground">Terms</legend>
          <div className="flex flex-col gap-2">
            <Label htmlFor="pm-fees">Fees</Label>
            <Textarea
              id="pm-fees"
              rows={3}
              className="text-base"
              value={feeTerms}
              onChange={(e) => setFeeTerms(e.target.value)}
              placeholder="e.g. 0.5% of each disbursed amount, invoiced monthly"
            />
          </div>
          <Field id="pm-law" label="Governing law" value={governingLaw} onChange={setGoverningLaw} />
        </fieldset>

        <fieldset className="flex flex-col gap-3">
          <legend className="mb-1 text-sm font-medium text-foreground">Letterhead and signature</legend>
          <ImagePick
            id="pm-lh"
            icon={<ImageIcon className="size-4" aria-hidden />}
            label={letterhead ? "Letterhead added" : "Upload letterhead (PNG or JPEG)"}
            onPick={(f) => pickImage(f, setLetterhead)}
            onClear={letterhead ? () => setLetterhead(null) : undefined}
          />
          <ImagePick
            id="pm-sig"
            icon={<PenLine className="size-4" aria-hidden />}
            label={signature ? "Signature added" : "Upload signature (PNG or JPEG)"}
            onPick={(f) => pickImage(f, setSignature)}
            onClear={signature ? () => setSignature(null) : undefined}
          />
          <p className="text-xs leading-relaxed text-muted-foreground">
            Without a letterhead, your company name and address are printed as the header. Images stay on your device;
            only the finished PDF is stored.
          </p>
        </fieldset>

        <Button className="h-11" onClick={generate} disabled={busy || !canGenerate}>
          {busy ? <Loader2 className="size-4 animate-spin" aria-hidden /> : <FileSignature className="size-4" aria-hidden />}
          Generate agreement PDF
        </Button>

        {agreements.length > 0 && (
          <div className="flex flex-col gap-2">
            <h3 className="text-sm font-medium text-foreground">Generated agreements</h3>
            <ul className="flex flex-col divide-y divide-border rounded-lg border border-border">
              {agreements.map((a) => (
                <li key={a.id} className="flex items-center justify-between gap-3 p-3">
                  <div className="min-w-0">
                    <p className="truncate text-sm font-medium text-foreground">{a.counterpartyName || a.title}</p>
                    <p className="truncate text-xs text-muted-foreground">
                      {a.reference} · {new Date(a.createdAt).toLocaleDateString()}
                    </p>
                  </div>
                  {a.pdfUrl && (
                    <Button
                      variant="outline"
                      size="icon"
                      className="size-11 shrink-0"
                      aria-label={`Download agreement ${a.reference}`}
                      onClick={() => downloadFile(a.pdfUrl as string, `Paymaster-Agreement-${a.reference}.pdf`)}
                    >
                      <Download className="size-4" aria-hidden />
                    </Button>
                  )}
                </li>
              ))}
            </ul>
          </div>
        )}
      </CardContent>
    </Card>
  )
}

function Field({
  id,
  label,
  value,
  onChange,
  type = "text",
}: {
  id: string
  label: string
  value: string
  onChange: (v: string) => void
  type?: string
}) {
  return (
    <div className="flex flex-col gap-2">
      <Label htmlFor={id}>{label}</Label>
      <Input id={id} type={type} value={value} onChange={(e) => onChange(e.target.value)} className="h-11 text-base" />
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
        accept="image/png,image/jpeg"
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
