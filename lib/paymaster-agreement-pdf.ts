import { jsPDF, AcroFormTextField } from "jspdf"
import { formatDate, makeDocRef, type GeneratedPdf } from "@/lib/pdf-core"
import type { PaymasterAgreementForm, AgreementParty } from "@/lib/paymaster"

// The agreement is issued in the PAYMASTER's own name, under their own
// letterhead and signature. It never carries platform letterhead or marks:
// the platform provides infrastructure only and is not a party.

export interface AgreementImage {
  dataUrl: string
  width: number
  height: number
}

export interface PaymasterAgreementInput {
  reference?: string
  version?: number
  form: PaymasterAgreementForm
  account: {
    iban: string
    bic: string
    bankName: string
    currency: string
    purpose?: string | null
    transferReference?: string | null
  } | null
  letterhead: AgreementImage | null
  signature: AgreementImage | null
}

interface Article {
  title: string
  clauses: string[]
}

const INK: [number, number, number] = [20, 24, 32]
const MUTED: [number, number, number] = [100, 106, 118]
const RULE: [number, number, number] = [214, 218, 224]
const FIELD_FILL: [number, number, number] = [236, 243, 252]
const FIELD_BORDER: [number, number, number] = [160, 182, 212]

function imageFormat(dataUrl: string): "PNG" | "JPEG" {
  return /^data:image\/png/i.test(dataUrl) ? "PNG" : "JPEG"
}

function partyLine(p: AgreementParty, fallback: string): string {
  const parts = [
    p.name || fallback,
    p.jurisdiction ? `a company organised under the laws of ${p.jurisdiction}` : "",
    p.registration ? `registered under number ${p.registration}` : "",
    p.address ? `with its registered office at ${p.address}` : "",
    p.representative
      ? `duly represented by ${p.representative}${p.representativeTitle ? `, ${p.representativeTitle}` : ""}`
      : "",
  ].filter(Boolean)
  return parts.join(", ")
}

function paymentDescriptionText(fromForm: string | undefined, fromAccount: string | null | undefined): string {
  const text = (fromForm ?? "").trim() || (fromAccount ?? "").trim()
  return text || "as set out in each Payment Instruction issued under this Agreement"
}

function articles(i: PaymasterAgreementInput): Article[] {
  const f = i.form
  const pm = f.paymaster.name || "the Paymaster"
  const law = f.governingLaw.trim() || "Switzerland"
  const seat = f.disputeSeat.trim() || "Geneva, Switzerland"
  const cap = f.liabilityCap.trim() || "the total fees paid by the Client to the Paymaster in the twelve (12) months preceding the event giving rise to the claim"
  const services =
    f.services.trim() ||
    "the receipt, holding and disbursement of funds in connection with the Client's lawful commercial transactions"

  const dispute: string[] =
    f.disputeResolution === "arbitration"
      ? [
          "Any dispute, controversy or claim arising out of or in connection with this Agreement, including its formation, validity, interpretation, performance, breach or termination, shall be finally settled under the Rules of Arbitration of the International Chamber of Commerce (ICC) by one or more arbitrators appointed in accordance with those Rules.",
          `The seat of arbitration shall be ${seat}. The language of the arbitration shall be English. The number of arbitrators shall be one (1) where the amount in dispute does not exceed EUR 1,000,000, and three (3) otherwise.`,
          "The award shall be final and binding on the Parties, who undertake to carry it out without delay. The Parties acknowledge that the award is enforceable under the Convention on the Recognition and Enforcement of Foreign Arbitral Awards (New York, 1958).",
          "Nothing in this Article prevents a Party from seeking urgent interim or conservatory measures from any competent court before the arbitral tribunal is constituted.",
          "Before commencing arbitration, the Parties shall attempt in good faith to resolve the dispute through negotiation between senior representatives for a period of thirty (30) days from written notice of the dispute.",
        ]
      : [
          `Any dispute arising out of or in connection with this Agreement shall be submitted to the exclusive jurisdiction of the competent courts of ${seat}, subject to any right of appeal to the federal or supreme court of that jurisdiction.`,
          "Before commencing proceedings, the Parties shall attempt in good faith to resolve the dispute through negotiation between senior representatives for a period of thirty (30) days from written notice of the dispute.",
          "Nothing in this Article prevents a Party from seeking urgent interim or conservatory measures from any competent court.",
        ]

  return [
    {
      title: "Definitions and Interpretation",
      clauses: [
        '"Agreement" means this Paymaster Service Agreement, including its Recitals and Annexes, as amended from time to time.',
        '"Paymaster Account" means the segregated bank account described in Annex A, held by the Paymaster and used exclusively for the Services.',
        '"Payment Instruction" means a written instruction issued by an Authorised Signatory of the Client in substantially the form set out in Annex D.',
        '"Authorised Signatory" means a person listed in Annex C, as updated by the Client in writing from time to time.',
        '"Applicable Law" means all laws, regulations, sanctions regimes, regulatory guidance and binding court decisions applicable to a Party or to the Services, including anti-money-laundering, counter-terrorist-financing, sanctions, anti-bribery and data protection laws.',
        '"Business Day" means a day, other than a Saturday, Sunday or public holiday, on which banks are open for general business in the jurisdiction of the Paymaster Account.',
        '"Funds" means all monies received into the Paymaster Account for the account of the Client.',
        "Headings are for convenience only. Words in the singular include the plural and vice versa. References to a statute include any amendment or re-enactment of it. The words \"including\" and \"include\" are to be read without limitation.",
      ],
    },
    {
      title: "Appointment and Scope of Services",
      clauses: [
        `The Client appoints ${pm} as its paymaster, and the Paymaster accepts that appointment, on the terms of this Agreement.`,
        `The Services consist of ${services}, in each case strictly in accordance with Payment Instructions and this Agreement.`,
        `Description of the payment: ${paymentDescriptionText(f.paymentDescription, i.account?.purpose ?? null)}. The Paymaster shall not receive or disburse Funds for any other purpose without the prior written agreement of both Parties.`,
        "The Paymaster acts as an administrative agent of the Client in respect of the Funds only. The Paymaster does not provide investment, legal, tax or financial advice, does not guarantee the performance of any underlying transaction, and is not responsible for the commercial merits of any transaction for which the Funds are used.",
        "The Paymaster is not obliged to take any action that is not expressly set out in this Agreement or in a valid Payment Instruction.",
      ],
    },
    {
      title: "The Paymaster Account",
      clauses: [
        "All Funds shall be received into and disbursed from the Paymaster Account only.",
        "The Paymaster shall keep the Funds segregated from its own assets and from the funds of its other clients in its books and records, and shall identify them as held for the account of the Client.",
        "To the extent permitted by Applicable Law, the Funds do not form part of the Paymaster's own estate and shall not be available to its creditors.",
        "Unless otherwise agreed in writing, no interest accrues to the Client on Funds held in the Paymaster Account. Bank charges levied on the Paymaster Account in connection with the Client's transactions are borne by the Client.",
      ],
    },
    {
      title: "Conditions Precedent",
      clauses: [
        "The Paymaster is not obliged to receive or disburse any Funds until it has received, in form and substance satisfactory to it: (a) this Agreement duly signed by both Parties; (b) complete know-your-customer and beneficial-ownership documentation for the Client and, where relevant, its counterparties; (c) the list of Authorised Signatories with specimen signatures; and (d) evidence of the lawful source of the Funds.",
        "The Paymaster shall confirm in writing when the conditions precedent are satisfied.",
      ],
    },
    {
      title: "Payment Instructions",
      clauses: [
        "The Paymaster shall act only on Payment Instructions that are in writing, signed by an Authorised Signatory, and that identify the amount, currency, beneficiary, beneficiary bank details, value date and payment purpose.",
        "The Paymaster may verify any Payment Instruction by a call-back to an Authorised Signatory at a contact number previously provided, and may delay execution until verification is complete.",
        "Payment Instructions received after 14:00 (time of the Paymaster's registered office) on a Business Day are treated as received on the next Business Day.",
        "The Paymaster may refuse or suspend any Payment Instruction that is incomplete, ambiguous, inconsistent with this Agreement, exceeds the available Funds, or that it reasonably believes may breach Applicable Law. The Paymaster shall promptly inform the Client unless prohibited by law.",
        "Once executed, a Payment Instruction cannot be revoked. The Paymaster shall use reasonable efforts to assist with a recall request but does not guarantee its success.",
      ],
    },
    {
      title: "Receipt and Disbursement of Funds",
      clauses: [
        "The Paymaster shall notify the Client of each receipt of Funds within one (1) Business Day, stating the amount, currency, remitter and value date.",
        "The Paymaster shall execute valid Payment Instructions within two (2) Business Days after receipt, subject to cleared Funds being available and to the completion of any compliance checks.",
        "Each disbursement shall be confirmed to the Client with the bank transfer reference (including, where available, the SWIFT MT103 or UETR reference).",
        "Currency conversions, if instructed, are made at the rate obtained by the Paymaster from its bank at the time of execution.",
      ],
    },
    {
      title: "Anti-Money Laundering, Counter-Terrorist Financing and Sanctions",
      clauses: [
        "Each Party shall comply with all Applicable Law on anti-money laundering and counter-terrorist financing, including legislation implementing the Recommendations of the Financial Action Task Force (FATF).",
        "Neither Party, nor any of its directors, officers, beneficial owners or, to its knowledge, its counterparties, is a person targeted by, or located in a country subject to, sanctions administered by the United Nations Security Council, the European Union, the Swiss State Secretariat for Economic Affairs (SECO), the United Kingdom (HM Treasury / OFSI) or the United States (OFAC).",
        "The Client shall provide, promptly on request, any information or document the Paymaster or its bank reasonably requires to establish the identity of any person involved in a transaction, the source of the Funds and the purpose of any payment.",
        "The Paymaster may block, reject, suspend or return Funds, and may report any transaction to the competent authorities, where required by Applicable Law. The Paymaster shall have no liability for any action taken in good faith under this Article, and is not required to disclose any report it makes where disclosure is prohibited by law.",
      ],
    },
    {
      title: "Anti-Bribery and Corruption",
      clauses: [
        "Each Party shall comply with all applicable anti-bribery and anti-corruption laws, including those implementing the OECD Convention on Combating Bribery of Foreign Public Officials in International Business Transactions, the UK Bribery Act 2010 and the US Foreign Corrupt Practices Act, where applicable.",
        "Neither Party shall offer, give, request or accept any bribe, facilitation payment or other improper advantage in connection with this Agreement.",
      ],
    },
    {
      title: "Fees, Expenses and Taxes",
      clauses: [
        f.feeTerms.trim() ||
          "The Client shall pay the Paymaster the fees set out in Annex B. Fees are earned when the relevant Service is performed.",
        "The Paymaster may deduct its due and invoiced fees from the Funds only where the Client has given its prior written consent, either generally in Annex B or for a specific deduction.",
        "Invoices are payable within fourteen (14) days of issue. Late amounts bear interest at the statutory default rate applicable under the governing law.",
        "All fees are exclusive of value added tax or similar taxes, which shall be added where applicable. Each Party is responsible for its own taxes on income and gains. Any withholding required by law shall be applied and evidenced to the other Party.",
      ],
    },
    {
      title: "Records, Statements and Audit",
      clauses: [
        "The Paymaster shall keep complete and accurate records of all receipts, disbursements and Payment Instructions for at least ten (10) years, or longer if required by Applicable Law.",
        "The Paymaster shall provide the Client with a statement of the Paymaster Account at the end of each calendar month and at any other time on reasonable request.",
        "The Client, or an independent auditor appointed by it and bound by confidentiality, may inspect the records relating to the Funds once per calendar year on fifteen (15) Business Days' notice, at the Client's cost.",
      ],
    },
    {
      title: "Representations and Warranties",
      clauses: [
        "Each Party represents and warrants that: (a) it is duly incorporated and validly existing under the laws of its jurisdiction; (b) it has full power and authority to enter into and perform this Agreement; (c) this Agreement constitutes its legal, valid and binding obligations; (d) its entry into and performance of this Agreement do not breach its constitutional documents, any Applicable Law or any agreement binding on it; and (e) all information it has provided to the other Party is true, complete and not misleading.",
        "The Client further represents and warrants that the Funds are derived from lawful sources, that it is the beneficial owner of the Funds or has disclosed the beneficial owner, and that the underlying transactions are genuine and lawful.",
        "These representations are repeated on each date a Payment Instruction is issued.",
      ],
    },
    {
      title: "Undertakings of the Client",
      clauses: [
        "The Client shall not use the Services for any unlawful purpose, for the benefit of any sanctioned person, or for any transaction it knows or suspects to be fraudulent.",
        "The Client shall promptly notify the Paymaster of any change in its ownership, control, Authorised Signatories or contact details, and of any fact that makes any representation untrue.",
        "The Client shall keep its credentials and signing methods secure and shall notify the Paymaster immediately of any suspected unauthorised instruction.",
      ],
    },
    {
      title: "Indemnity",
      clauses: [
        "The Client shall indemnify and hold harmless the Paymaster, its directors, officers and employees from and against all losses, liabilities, costs and expenses (including reasonable legal fees) arising from: (a) any act taken in accordance with a Payment Instruction that appears genuine; (b) any breach by the Client of this Agreement or of Applicable Law; or (c) any claim by a third party in connection with an underlying transaction, except to the extent caused by the Paymaster's gross negligence, fraud or wilful misconduct.",
      ],
    },
    {
      title: "Limitation of Liability",
      clauses: [
        "The Paymaster is liable to the Client only for direct losses caused by its gross negligence, fraud, wilful misconduct or failure to execute a valid Payment Instruction in accordance with this Agreement.",
        "Neither Party is liable for any indirect or consequential loss, loss of profit, loss of business, loss of opportunity or loss of goodwill, however arising.",
        `The aggregate liability of the Paymaster under or in connection with this Agreement shall not exceed ${cap}.`,
        "Nothing in this Agreement limits or excludes liability that cannot be limited or excluded under the governing law, including liability for fraud or wilful misconduct.",
      ],
    },
    {
      title: "Force Majeure",
      clauses: [
        "Neither Party is liable for any failure or delay in performance caused by an event beyond its reasonable control, including natural disaster, epidemic, war, terrorism, civil unrest, governmental or regulatory action, sanctions, failure of a payment or settlement system, or failure of telecommunications, interpreted consistently with the ICC Force Majeure Clause 2020.",
        "The affected Party shall notify the other Party promptly and use reasonable efforts to mitigate the effects of the event. If the event continues for more than sixty (60) days, either Party may terminate this Agreement by written notice.",
      ],
    },
    {
      title: "Confidentiality",
      clauses: [
        "Each Party shall keep confidential the terms of this Agreement and all information received from the other Party in connection with it, and shall use that information only for the purposes of this Agreement.",
        "This obligation does not apply to information that is or becomes public through no fault of the receiving Party, or that must be disclosed by law, by a regulator, by a court, or to a Party's banks, auditors and professional advisers bound by confidentiality.",
        "This Article survives termination for five (5) years.",
      ],
    },
    {
      title: "Data Protection",
      clauses: [
        "Each Party shall process personal data received under this Agreement in accordance with applicable data protection law, including, where applicable, Regulation (EU) 2016/679 (GDPR) and the Swiss Federal Act on Data Protection (nFADP).",
        "Each Party acts as an independent controller of the personal data it processes. Personal data shall be processed only for the performance of this Agreement and compliance with Applicable Law, kept secure, and retained no longer than necessary.",
      ],
    },
    {
      title: "Term and Renewal",
      clauses: [
        `This Agreement enters into force on ${formatDate(new Date(f.effectiveDate || Date.now()))} and remains in force for an initial term of ${f.termMonths} months.`,
        `It renews automatically for successive periods of twelve (12) months unless either Party gives at least ${f.noticeDays} days' written notice of non-renewal before the end of the current term.`,
      ],
    },
    {
      title: "Termination",
      clauses: [
        `Either Party may terminate this Agreement for convenience on ${f.noticeDays} days' written notice.`,
        "Either Party may terminate this Agreement with immediate effect by written notice if the other Party: (a) commits a material breach that is not remedied within thirty (30) days of written notice; (b) becomes insolvent, enters into liquidation, administration or any composition with its creditors; or (c) becomes subject to sanctions.",
        "The Paymaster may terminate this Agreement, or suspend the Services, with immediate effect if required by Applicable Law, by its bank or by a competent authority, or if the Client fails to provide information requested under Article 7.",
      ],
    },
    {
      title: "Consequences of Termination",
      clauses: [
        "On termination, the Paymaster shall complete Payment Instructions already accepted, deduct any fees due with the Client's consent, and return the remaining Funds to an account in the Client's name designated in writing, subject to completion of any compliance checks.",
        "Termination does not affect rights and obligations accrued before termination. Articles 10, 13, 14, 16, 17, 29 and 30 survive termination.",
      ],
    },
    {
      title: "Independent Parties and Third-Party Providers",
      clauses: [
        "The Parties are independent contracting parties. Nothing in this Agreement creates a partnership, joint venture or employment relationship, or a trust or fiduciary relationship beyond the duties expressly set out in this Agreement.",
        "Any bank, payment institution or technology service provider used by the Paymaster to perform the Services is not a party to this Agreement and assumes no obligation under it.",
      ],
    },
    {
      title: "Assignment and Subcontracting",
      clauses: [
        "Neither Party may assign or transfer its rights or obligations under this Agreement without the prior written consent of the other Party, which shall not be unreasonably withheld.",
        "The Paymaster may use banks and service providers to perform the Services, and remains responsible for the performance of its own obligations.",
      ],
    },
    {
      title: "Notices",
      clauses: [
        "Notices under this Agreement shall be in writing in English and delivered by hand, by internationally recognised courier, or by email to the addresses set out at the head of this Agreement, or to any other address a Party notifies in writing.",
        "A notice is deemed received: on delivery if delivered by hand or courier; and on the next Business Day after sending if sent by email, provided no delivery failure message is received.",
      ],
    },
    {
      title: "Amendments and Waiver",
      clauses: [
        "This Agreement may be amended only by a written instrument signed by both Parties. Annex C may be updated by the Client by written notice signed by an existing Authorised Signatory.",
        "No failure or delay in exercising any right operates as a waiver of it, and no single or partial exercise of a right prevents any further exercise of it.",
      ],
    },
    {
      title: "Entire Agreement",
      clauses: [
        "This Agreement constitutes the entire agreement between the Parties regarding its subject matter and supersedes all prior negotiations, representations and agreements, whether written or oral.",
      ],
    },
    {
      title: "Severability",
      clauses: [
        "If any provision of this Agreement is held invalid or unenforceable, the remaining provisions remain in full force, and the Parties shall replace the affected provision with a valid one that most closely reflects their original intention.",
      ],
    },
    {
      title: "Counterparts and Electronic Signature",
      clauses: [
        "This Agreement may be executed in any number of counterparts, each of which is an original and all of which together constitute one instrument.",
        "The Parties agree that this Agreement may be signed by electronic signature, which shall have the same legal effect as a handwritten signature to the extent permitted by applicable law, including Regulation (EU) No 910/2014 (eIDAS), the Swiss Federal Act on Electronic Signatures (ZertES) and laws based on the UNCITRAL Model Law on Electronic Signatures.",
      ],
    },
    {
      title: "Language",
      clauses: [
        "This Agreement is made in English. If it is translated, the English version prevails.",
      ],
    },
    {
      title: "Governing Law",
      clauses: [
        `This Agreement, and any non-contractual obligation arising out of or in connection with it, is governed by and construed in accordance with the substantive laws of ${law}, excluding its conflict-of-laws rules. The United Nations Convention on Contracts for the International Sale of Goods (Vienna, 1980) does not apply.`,
      ],
    },
    {
      title: f.disputeResolution === "arbitration" ? "Dispute Resolution and Arbitration" : "Dispute Resolution and Jurisdiction",
      clauses: dispute,
    },
  ]
}

export function generatePaymasterAgreementPdf(input: PaymasterAgreementInput): GeneratedPdf & { reference: string } {
  const f = input.form
  const doc = new jsPDF({ unit: "pt", format: "a4" })
  const pageW = doc.internal.pageSize.getWidth()
  const pageH = doc.internal.pageSize.getHeight()
  const margin = 56
  const contentW = pageW - margin * 2
  const reference = input.reference || makeDocRef("PMA")
  const version = input.version ?? 1
  let y = margin

  const drawLetterhead = () => {
    y = margin
    if (input.letterhead) {
      const scale = Math.min(contentW / input.letterhead.width, 70 / input.letterhead.height)
      const w = input.letterhead.width * scale
      const h = input.letterhead.height * scale
      try {
        doc.addImage(input.letterhead.dataUrl, imageFormat(input.letterhead.dataUrl), margin, y, w, h)
      } catch {
        // A corrupt image falls back to the plain rule below.
      }
      y += h + 10
    } else {
      doc.setFont("helvetica", "bold")
      doc.setFontSize(15)
      doc.setTextColor(...INK)
      doc.text(f.paymaster.name || "Paymaster", margin, y + 14)
      doc.setFont("helvetica", "normal")
      doc.setFontSize(9)
      doc.setTextColor(...MUTED)
      const line = [f.paymaster.address, f.paymaster.email].filter(Boolean).join("  ·  ")
      if (line) doc.text(doc.splitTextToSize(line, contentW)[0] as string, margin, y + 30)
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

  const write = (text: string, opts: { size?: number; bold?: boolean; color?: typeof INK; indent?: number; gap?: number } = {}) => {
    const size = opts.size ?? 10
    const indent = opts.indent ?? 0
    doc.setFont("helvetica", opts.bold ? "bold" : "normal")
    doc.setFontSize(size)
    doc.setTextColor(...(opts.color ?? INK))
    const lines = doc.splitTextToSize(text, contentW - indent) as string[]
    for (const l of lines) {
      ensureSpace(size + 4)
      doc.text(l, margin + indent, y)
      y += size + 4
    }
    y += opts.gap ?? 6
  }

  const numbered = (num: string, text: string) => {
    const size = 10
    const indent = 30
    doc.setFont("helvetica", "normal")
    doc.setFontSize(size)
    doc.setTextColor(...INK)
    const lines = doc.splitTextToSize(text, contentW - indent) as string[]
    lines.forEach((l, idx) => {
      ensureSpace(size + 4)
      if (idx === 0) doc.text(num, margin, y)
      doc.text(l, margin + indent, y)
      y += size + 4
    })
    y += 5
  }

  // Fillable form fields: a shaded box marks where the customer can type
  // directly in Acrobat, Preview, iOS Files or Chrome.
  const usedFieldNames = new Set<string>()
  const field = (name: string, x: number, top: number, w: number, h: number, value = "", multiline = false) => {
    let fieldName = name.replace(/[^a-zA-Z0-9_]+/g, "_")
    let n = 2
    while (usedFieldNames.has(fieldName)) fieldName = `${name}_${n++}`
    usedFieldNames.add(fieldName)
    doc.setFillColor(...FIELD_FILL)
    doc.setDrawColor(...FIELD_BORDER)
    doc.setLineWidth(0.5)
    doc.rect(x, top, w, h, "FD")
    const tf = new AcroFormTextField()
    tf.fieldName = fieldName
    tf.x = x
    tf.y = top
    tf.width = w
    tf.height = h
    tf.fontSize = 9
    tf.multiline = multiline
    tf.value = value
    tf.defaultValue = value
    doc.addField(tf)
  }

  const heading = (text: string) => {
    ensureSpace(48)
    y += 4
    write(text, { size: 11, bold: true, gap: 4 })
  }

  drawLetterhead()

  // Title block
  write("PAYMASTER SERVICE AGREEMENT", { size: 17, bold: true, gap: 2 })
  write(
    `Reference ${reference}  ·  Version ${version}  ·  Effective date ${formatDate(new Date(f.effectiveDate || Date.now()))}`,
    { size: 9, color: MUTED, gap: 4 },
  )
  write(
    "Shaded boxes are fillable: type directly into them in any PDF reader (Adobe Acrobat, Apple Preview, iPhone Files, Chrome), sign, save and return the completed PDF to the Paymaster.",
    { size: 8.5, color: MUTED, gap: 16 },
  )

  // Parties
  write("BETWEEN", { size: 10, bold: true, gap: 4 })
  write(`(1) ${partyLine(f.paymaster, "the Paymaster")} (the "Paymaster"); and`, { gap: 8 })
  write(`(2) ${partyLine(f.client, "the Client")} (the "Client").`, { gap: 6 })
  write('The Paymaster and the Client are each a "Party" and together the "Parties".', { color: MUTED, gap: 14 })

  // Recitals
  write("RECITALS", { size: 10, bold: true, gap: 4 })
  numbered("(A)", "The Client wishes to appoint an independent paymaster to receive, hold and disburse funds relating to its commercial transactions in a controlled, documented and verifiable manner.")
  numbered("(B)", "The Paymaster holds a dedicated, segregated account for this purpose and has the organisation and procedures to provide the Services described in this Agreement.")
  numbered("(C)", "The Parties wish to set out the terms on which the Paymaster provides the Services, in accordance with internationally recognised standards of commercial practice and Applicable Law.")
  write("NOW, THEREFORE, the Parties agree as follows:", { gap: 10 })

  // Articles
  articles(input).forEach((a, ai) => {
    const n = ai + 1
    heading(`Article ${n}  —  ${a.title}`)
    a.clauses.forEach((c, ci) => numbered(`${n}.${ci + 1}`, c))
  })

  // Signatures
  ensureSpace(200)
  y += 6
  write("IN WITNESS WHEREOF, the Parties have executed this Agreement by their duly authorised representatives on the dates set out below.", { gap: 16 })
  const colW = (contentW - 24) / 2
  const sigTop = y
  const block = (x: number, p: AgreementParty, fallback: string, sig: AgreementImage | null, prefix: string, clientFillable: boolean) => {
    let by = sigTop
    doc.setFont("helvetica", "bold")
    doc.setFontSize(10)
    doc.setTextColor(...INK)
    doc.text(doc.splitTextToSize(`For and on behalf of ${p.name || fallback}`, colW) as string[], x, by)
    by += 24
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
    const labelW = 34
    const lines: Array<[string, string, string, boolean]> = [
      ["Name:", "name", p.representative, clientFillable || !p.representative],
      ["Title:", "title", p.representativeTitle, clientFillable || !p.representativeTitle],
      ["Date:", "date", "", true],
      ["Place:", "place", "", true],
    ]
    lines.forEach(([label, key, value, fillable], i) => {
      const ly = by + i * 17
      doc.setFont("helvetica", "normal")
      doc.setFontSize(9)
      doc.setTextColor(...MUTED)
      doc.text(label, x, ly)
      if (fillable) {
        field(`${prefix}_${key}`, x + labelW, ly - 10, colW - labelW, 14, value)
      } else {
        doc.setTextColor(...INK)
        doc.text(doc.splitTextToSize(value, colW - labelW)[0] as string, x + labelW, ly)
      }
    })
  }
  block(margin, f.paymaster, "the Paymaster", input.signature, "paymaster_signatory", false)
  block(margin + colW + 24, f.client, "the Client", null, "client_signatory", true)
  y = sigTop + 170

  // Annexes
  const annex = (title: string) => {
    doc.addPage()
    drawLetterhead()
    write(title, { size: 13, bold: true, gap: 10 })
  }
  /** A label with a fillable box (prefilled with `value`, still editable). */
  const fillRow = (label: string, name: string, value = "", height = 16) => {
    ensureSpace(height + 10)
    doc.setFont("helvetica", "bold")
    doc.setFontSize(9.5)
    doc.setTextColor(...MUTED)
    const labelLines = doc.splitTextToSize(label, 140) as string[]
    doc.text(labelLines, margin, y)
    field(name, margin + 150, y - 11, contentW - 150, height, value, height > 20)
    y += Math.max(height, labelLines.length * 12) + 8
  }
  const row = (label: string, value: string) => {
    ensureSpace(20)
    doc.setFont("helvetica", "bold")
    doc.setFontSize(9.5)
    doc.setTextColor(...MUTED)
    doc.text(label, margin, y)
    doc.setFont("helvetica", "normal")
    doc.setTextColor(...INK)
    const lines = doc.splitTextToSize(value || "—", contentW - 150) as string[]
    lines.forEach((l, i) => doc.text(l, margin + 150, y + i * 13))
    y += Math.max(1, lines.length) * 13 + 6
  }

  annex("Annex A  —  Paymaster Account")
  if (input.account) {
    row("Account holder", f.paymaster.name)
    row("Bank", input.account.bankName)
    row("IBAN", input.account.iban)
    row("BIC / SWIFT", input.account.bic)
    row("Currency", input.account.currency)
    if (input.account.transferReference) {
      row("Transfer reference (SWIFT :70:)", input.account.transferReference)
    }
    row("Description of the payment", paymentDescriptionText(f.paymentDescription, input.account.purpose))
    if (input.account.transferReference) {
      write(
        `Payment instruction: every remittance of Funds to the Paymaster Account must state the transfer reference "${input.account.transferReference}" in the remittance information (SWIFT MT103 field :70: or SEPA unstructured remittance). The receiving bank may reject or return any payment without it; the Paymaster is not liable for delays, returns or charges caused by a missing or incorrect reference.`,
        { gap: 8 },
      )
    }
  } else {
    row("Description of the payment", paymentDescriptionText(f.paymentDescription, null))
    write("The Paymaster Account details will be notified to the Client in writing by the Paymaster before the first receipt of Funds.", { gap: 8 })
  }
  write("The Paymaster Account is used exclusively for the Services. Funds are not to be sent to any other account in the Paymaster's name.", { color: MUTED, size: 9 })

  annex("Annex B  —  Fee Schedule")
  write(f.feeTerms.trim() || "To be agreed in writing between the Parties.", { gap: 10 })
  write("Fees are exclusive of VAT and bank charges. The Client consents to the deduction of invoiced fees from the Funds only as stated above.", { color: MUTED, size: 9 })

  annex("Annex C  —  Authorised Signatories of the Client")
  write("Client details", { bold: true, gap: 6 })
  fillRow("Company name", "client_company", f.client.name)
  fillRow("Registration number", "client_registration", f.client.registration)
  fillRow("Jurisdiction", "client_jurisdiction", f.client.jurisdiction)
  fillRow("Registered address", "client_address", f.client.address, 30)
  fillRow("Email", "client_email", f.client.email)
  y += 8
  write("Payment Instructions are valid only if signed by the following persons. Any change must be notified in writing in accordance with Article 24.", { gap: 12 })
  for (let s = 1; s <= 3; s++) {
    ensureSpace(150)
    write(`Signatory ${s}`, { bold: true, gap: 6 })
    fillRow("Full name", `signatory${s}_name`, s === 1 ? f.client.representative : "")
    fillRow("Position", `signatory${s}_position`, s === 1 ? f.client.representativeTitle : "")
    fillRow("Phone (call-back)", `signatory${s}_phone`)
    fillRow("Email", `signatory${s}_email`)
    // Specimen signature is signed with the reader's Sign tool, not typed.
    doc.setFont("helvetica", "bold")
    doc.setFontSize(9.5)
    doc.setTextColor(...MUTED)
    doc.text("Specimen signature", margin, y)
    doc.setDrawColor(...FIELD_BORDER)
    doc.setLineWidth(0.5)
    doc.rect(margin + 150, y - 11, Math.min(220, contentW - 150), 40)
    y += 46
  }

  annex("Annex D  —  Form of Payment Instruction")
  write(`To: ${f.paymaster.name || "the Paymaster"}  ·  Agreement reference: ${reference}`, { gap: 10 })
  const instructionRows: Array<[string, number]> = [
    ["Instruction number", 16],
    ["Date", 16],
    ["Amount and currency", 16],
    ["Value date", 16],
    ["Beneficiary name", 16],
    ["Beneficiary address", 30],
    ["Beneficiary bank", 16],
    ["IBAN / account number", 16],
    ["BIC / SWIFT", 16],
    ["Payment purpose", 30],
    ["Supporting documents", 30],
  ]
  for (const [label, h] of instructionRows) {
    fillRow(label, `instruction_${label}`, "", h)
  }
  y += 6
  write("We instruct you to execute the above payment from the Paymaster Account in accordance with the Paymaster Service Agreement.", { gap: 14 })
  fillRow("Authorised signatory name", "instruction_signatory_name")
  fillRow("Signature", "instruction_signature", "", 36)

  // Advisory note + footer
  ensureSpace(40)
  y += 14
  write(
    "This document is a standard-form agreement prepared for the Parties' convenience. Each Party should obtain independent legal advice in its own jurisdiction before signing.",
    { size: 8, color: MUTED },
  )

  const pages = doc.getNumberOfPages()
  for (let p = 1; p <= pages; p++) {
    doc.setPage(p)
    doc.setFont("helvetica", "normal")
    doc.setFontSize(8)
    doc.setTextColor(...MUTED)
    doc.text(`${reference}  ·  v${version}  ·  Page ${p} of ${pages}`, margin, pageH - 28)
    const boxW = 44
    const right = pageW - margin
    field(`initials_client_p${p}`, right - boxW, pageH - 39, boxW, 15)
    field(`initials_paymaster_p${p}`, right - boxW * 2 - 6, pageH - 39, boxW, 15)
    doc.setFont("helvetica", "normal")
    doc.setFontSize(8)
    doc.setTextColor(...MUTED)
    doc.text("Initials:", right - boxW * 2 - 12, pageH - 28, { align: "right" })
  }

  const safeName = (f.client.name || "client").replace(/[^a-z0-9]+/gi, "-").slice(0, 40)
  return {
    doc,
    filename: `Paymaster-Agreement-${safeName}-${reference}-v${version}.pdf`,
    title: "Paymaster Service Agreement",
    reference,
  }
}
