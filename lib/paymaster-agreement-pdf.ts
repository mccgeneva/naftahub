import { jsPDF } from "jspdf"
import { formatDate, makeDocRef, type GeneratedPdf } from "@/lib/pdf-core"

// The agreement is issued in the PAYMASTER's own name, under their own
// letterhead and signature. It never carries platform letterhead or marks:
// the platform provides the infrastructure only and is not a party.

export interface AgreementImage {
  dataUrl: string
  width: number
  height: number
}

export interface PaymasterAgreementInput {
  reference?: string
  paymaster: {
    company: string
    representative: string
    address: string
    email: string
    registration?: string
  }
  counterparty: {
    name: string
    representative: string
    address: string
    email: string
  }
  account: { iban: string; bic: string; bankName: string; currency: string } | null
  feeTerms: string
  governingLaw: string
  termMonths: number
  letterhead: AgreementImage | null
  signature: AgreementImage | null
}

const INK: [number, number, number] = [20, 24, 32]
const MUTED: [number, number, number] = [100, 106, 118]
const RULE: [number, number, number] = [214, 218, 224]

function imageFormat(dataUrl: string): "PNG" | "JPEG" {
  return /^data:image\/png/i.test(dataUrl) ? "PNG" : "JPEG"
}

function clauses(i: PaymasterAgreementInput): { title: string; body: string }[] {
  const acct = i.account
    ? `${i.account.bankName}, IBAN ${i.account.iban}, BIC ${i.account.bic} (${i.account.currency})`
    : "the dedicated paymaster account designated in writing by the Paymaster"
  return [
    {
      title: "1. Appointment",
      body: `${i.counterparty.name} (the "Client") appoints ${i.paymaster.company} (the "Paymaster") to receive, hold and disburse funds on the Client's behalf strictly in accordance with the Client's written payment instructions.`,
    },
    {
      title: "2. Paymaster Account",
      body: `All funds handled under this Agreement are received into and paid from ${acct}. The account is used exclusively for paymaster operations and is kept separate from the Paymaster's own operating funds.`,
    },
    {
      title: "3. Payment Instructions",
      body: "The Paymaster acts only on instructions issued in writing by the Client's authorised signatory. Each disbursement is executed against a matching instruction and supporting documents, and is confirmed to the Client with the bank transfer reference.",
    },
    {
      title: "4. Fees",
      body: i.feeTerms.trim() || "The fees payable to the Paymaster are set out in a separate fee schedule agreed between the parties.",
    },
    {
      title: "5. Compliance",
      body: "Each party is responsible for its own anti-money-laundering, sanctions and know-your-customer obligations. The Paymaster may suspend or refuse any payment it reasonably believes to be unlawful, and may request supporting documents before executing an instruction.",
    },
    {
      title: "6. Records and Reporting",
      body: "The Paymaster keeps a complete record of every receipt and disbursement and provides the Client with a statement on request and at the end of each calendar month.",
    },
    {
      title: "7. Liability",
      body: "The Paymaster is liable only for losses caused by its own gross negligence, wilful misconduct or failure to follow a valid instruction. The Paymaster is not responsible for the performance of any underlying commercial contract between the Client and third parties.",
    },
    {
      title: "8. Term and Termination",
      body: `This Agreement runs for ${i.termMonths} months from the date of signature and renews automatically unless either party gives 30 days' written notice. On termination, the Paymaster returns any remaining funds to the Client's nominated account after settling instructions already accepted.`,
    },
    {
      title: "9. Confidentiality",
      body: "Each party keeps the terms of this Agreement and all information received under it confidential, except where disclosure is required by law, regulators or the parties' banks.",
    },
    {
      title: "10. Governing Law",
      body: `This Agreement is governed by the laws of ${i.governingLaw.trim() || "Switzerland"}. Any dispute is submitted to the competent courts of that jurisdiction.`,
    },
  ]
}

export function generatePaymasterAgreementPdf(input: PaymasterAgreementInput): GeneratedPdf & { reference: string } {
  const doc = new jsPDF({ unit: "pt", format: "a4" })
  const pageW = doc.internal.pageSize.getWidth()
  const pageH = doc.internal.pageSize.getHeight()
  const margin = 56
  const contentW = pageW - margin * 2
  const reference = input.reference || makeDocRef("PMA")
  let y = margin

  const drawLetterhead = () => {
    y = margin
    if (input.letterhead) {
      const maxW = contentW
      const maxH = 70
      const scale = Math.min(maxW / input.letterhead.width, maxH / input.letterhead.height)
      const w = input.letterhead.width * scale
      const h = input.letterhead.height * scale
      try {
        doc.addImage(input.letterhead.dataUrl, imageFormat(input.letterhead.dataUrl), margin, y, w, h)
      } catch {
        // A corrupt image falls back to the text header below.
      }
      y += h + 10
    } else {
      doc.setFont("helvetica", "bold")
      doc.setFontSize(15)
      doc.setTextColor(...INK)
      doc.text(input.paymaster.company || "Paymaster", margin, y + 14)
      doc.setFont("helvetica", "normal")
      doc.setFontSize(9)
      doc.setTextColor(...MUTED)
      const line = [input.paymaster.address, input.paymaster.email].filter(Boolean).join("  ·  ")
      if (line) doc.text(line, margin, y + 30)
      y += 42
    }
    doc.setDrawColor(...RULE)
    doc.setLineWidth(0.8)
    doc.line(margin, y, pageW - margin, y)
    y += 22
  }

  const ensureSpace = (needed: number) => {
    if (y + needed > pageH - margin - 24) {
      doc.addPage()
      drawLetterhead()
    }
  }

  const paragraph = (text: string, size = 10, color = INK, gap = 6) => {
    doc.setFont("helvetica", "normal")
    doc.setFontSize(size)
    doc.setTextColor(...color)
    const lines = doc.splitTextToSize(text, contentW) as string[]
    for (const l of lines) {
      ensureSpace(size + 4)
      doc.text(l, margin, y)
      y += size + 4
    }
    y += gap
  }

  drawLetterhead()

  doc.setFont("helvetica", "bold")
  doc.setFontSize(17)
  doc.setTextColor(...INK)
  doc.text("Paymaster Service Agreement", margin, y)
  y += 18
  doc.setFont("helvetica", "normal")
  doc.setFontSize(9)
  doc.setTextColor(...MUTED)
  doc.text(`Reference ${reference}  ·  Date ${formatDate(new Date())}`, margin, y)
  y += 24

  const party = (label: string, lines: string[]) => {
    ensureSpace(70)
    doc.setFont("helvetica", "bold")
    doc.setFontSize(10)
    doc.setTextColor(...INK)
    doc.text(label, margin, y)
    y += 14
    paragraph(lines.filter(Boolean).join("\n"), 10, INK, 10)
  }
  party("The Paymaster", [
    input.paymaster.company,
    input.paymaster.registration ? `Registration: ${input.paymaster.registration}` : "",
    input.paymaster.address,
    input.paymaster.representative ? `Represented by ${input.paymaster.representative}` : "",
    input.paymaster.email,
  ])
  party("The Client", [
    input.counterparty.name,
    input.counterparty.address,
    input.counterparty.representative ? `Represented by ${input.counterparty.representative}` : "",
    input.counterparty.email,
  ])

  for (const c of clauses(input)) {
    ensureSpace(40)
    doc.setFont("helvetica", "bold")
    doc.setFontSize(10.5)
    doc.setTextColor(...INK)
    doc.text(c.title, margin, y)
    y += 14
    paragraph(c.body)
  }

  // Signature blocks
  ensureSpace(150)
  y += 8
  const colW = (contentW - 24) / 2
  const sigTop = y
  const block = (x: number, title: string, name: string, sig: AgreementImage | null) => {
    let by = sigTop
    doc.setFont("helvetica", "bold")
    doc.setFontSize(10)
    doc.setTextColor(...INK)
    doc.text(title, x, by)
    by += 10
    if (sig) {
      const scale = Math.min(colW / sig.width, 54 / sig.height)
      try {
        doc.addImage(sig.dataUrl, imageFormat(sig.dataUrl), x, by, sig.width * scale, sig.height * scale)
      } catch {
        // ignore a bad signature image; the line still prints
      }
    }
    by += 60
    doc.setDrawColor(...RULE)
    doc.line(x, by, x + colW, by)
    by += 12
    doc.setFont("helvetica", "normal")
    doc.setFontSize(9)
    doc.setTextColor(...MUTED)
    doc.text(name || "Authorised signatory", x, by)
    doc.text("Date: ____________________", x, by + 12)
  }
  block(margin, `For ${input.paymaster.company || "the Paymaster"}`, input.paymaster.representative, input.signature)
  block(margin + colW + 24, `For ${input.counterparty.name || "the Client"}`, input.counterparty.representative, null)

  const pages = doc.getNumberOfPages()
  for (let p = 1; p <= pages; p++) {
    doc.setPage(p)
    doc.setFont("helvetica", "normal")
    doc.setFontSize(8)
    doc.setTextColor(...MUTED)
    doc.text(`${reference}  ·  Page ${p} of ${pages}`, margin, pageH - 28)
  }

  const safeName = (input.counterparty.name || "client").replace(/[^a-z0-9]+/gi, "-").slice(0, 40)
  return {
    doc,
    filename: `Paymaster-Agreement-${safeName}-${reference}.pdf`,
    title: "Paymaster Service Agreement",
    reference,
  }
}
