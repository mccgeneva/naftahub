// Generates the PRIVATE INVESTMENT AGREEMENT (Project Finance — Equity
// Participation Model) PDF for a project-funding application, faithfully
// adopting the approved MCC template (11 clauses + acceptance/signature blocks
// + recommended annex). The administrator generates this from a client's
// funding request BEFORE approval so the terms and both parties' signature
// blocks can be reviewed and executed.
//
// Runs in the browser (jsPDF) like every other PDF generator and is opened via
// the shared PDF viewer (usePdfViewer().show()).

import { jsPDF } from "jspdf"
import { BRAND, formatDate, makeDocRef, money, type GeneratedPdf } from "@/lib/pdf-core"
import { drawBrandMark } from "@/lib/pdf-logos"

export interface InvestmentAgreementInput {
  date?: Date
  // Parties — Investor (MCC) is fixed by the template.
  investorName: string
  investorAddress: string
  investorRegNo?: string
  investorOperativeAddress?: string
  investorSignatory: string
  investorTitle: string
  // Client / Project Owner
  clientName: string
  clientJurisdiction: string
  clientAddress: string
  clientContact: string
  clientTitle: string
  clientCompany: string
  clientEmail: string
  // Project
  projectName: string
  sector: string
  // Financials
  currency: string
  investmentAmount: number
  equityPct: number
  equityAmount: number
  rangeMin: number
  rangeMax: number
  /** Upfront cash portion as a % of total equity, or null when set as a fixed
   *  amount (special conditions) — in which case only the amount is printed. */
  upfrontPct: number | null
  upfrontAmount: number
  /** Required equity-asset portion as a % of total equity, or null when set as
   *  a fixed amount — in which case only the amount is printed. */
  remainingPct: number | null
  remainingAmount: number
  fundingEntity: string
  roiLabel: string
  tenorLabel: string
  /** Annual cost of capital as a FRACTION (0.075 = 7.5%), for the 5.1 illustration. */
  annualRate?: number
  /** Tenor in whole/partial years, for the 5.1 illustration. */
  tenorYears?: number
  gracePeriod?: string
  /** Optional debt-facility note appended to Investment Terms. */
  facilityNote?: string
  governingLaw: string
  // ---- AES funding-scenario model (defaults from the MCC Capital AES sheet) ----
  deploymentLabel?: string
  earlyRedemptionLabel?: string
  dueDiligenceBody?: string
  bankingBeneficiary?: string
  bankingInstitution?: string
  bankingIban?: string
  bankingBic?: string
}

// ---- AES tiered equity model (MCC Capital AES product sheet) ---------------
// Progressive, tranche-based: each band's rate applies only to the portion of
// the facility that falls within that band; total equity is the sum of tranche
// obligations (NOT a flat rate).
const AES_TIERS: Array<{ upper: number; rate: number; label: string }> = [
  { upper: 10_000_000, rate: 0.05, label: "1M – 10M" },
  { upper: 25_000_000, rate: 0.04, label: "10M – 25M" },
  { upper: 100_000_000, rate: 0.03, label: "25M – 100M" },
  { upper: 500_000_000, rate: 0.02, label: "100M – 500M" },
  { upper: Number.POSITIVE_INFINITY, rate: 0.01, label: "Above 500M" },
]

interface AesTrancheRow {
  band: string
  rate: number
  amountInBand: number
  equity: number
}

function computeAesEquity(facility: number): { rows: AesTrancheRow[]; total: number } {
  const rows: AesTrancheRow[] = []
  let total = 0
  let lower = 0
  for (const tier of AES_TIERS) {
    if (facility <= lower) break
    const capped = Math.min(facility, tier.upper)
    const amountInBand = capped - lower
    if (amountInBand > 0) {
      const equity = amountInBand * tier.rate
      total += equity
      rows.push({ band: tier.label, rate: tier.rate, amountInBand, equity })
    }
    lower = tier.upper
  }
  return { rows, total }
}

const dash = (v: string | undefined | null) => (v && v.trim() ? v.trim() : "—")

// ---- integer-to-words (for the "amount in words" template field) ----------
const ONES = [
  "", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten",
  "eleven", "twelve", "thirteen", "fourteen", "fifteen", "sixteen", "seventeen", "eighteen", "nineteen",
]
const TENS = ["", "", "twenty", "thirty", "forty", "fifty", "sixty", "seventy", "eighty", "ninety"]
const SCALES = ["", "thousand", "million", "billion", "trillion"]

function threeToWords(n: number): string {
  const parts: string[] = []
  const h = Math.floor(n / 100)
  const r = n % 100
  if (h) parts.push(`${ONES[h]} hundred`)
  if (r) {
    if (r < 20) parts.push(ONES[r])
    else {
      const t = Math.floor(r / 10)
      const o = r % 10
      parts.push(o ? `${TENS[t]}-${ONES[o]}` : TENS[t])
    }
  }
  return parts.join(" ")
}

function intToWords(value: number): string {
  const n = Math.floor(Math.abs(value))
  if (n === 0) return "zero"
  const groups: number[] = []
  let rest = n
  while (rest > 0) {
    groups.push(rest % 1000)
    rest = Math.floor(rest / 1000)
  }
  if (groups.length > SCALES.length) return "" // beyond trillions — skip words
  const chunks: string[] = []
  for (let i = groups.length - 1; i >= 0; i--) {
    const g = groups[i]
    if (!g) continue
    chunks.push(SCALES[i] ? `${threeToWords(g)} ${SCALES[i]}` : threeToWords(g))
  }
  return chunks.join(" ")
}

const CURRENCY_WORDS: Record<string, string> = {
  USD: "US Dollars",
  EUR: "Euros",
  GBP: "Pounds Sterling",
  CHF: "Swiss Francs",
}

function amountInWords(amount: number, currency: string): string {
  const whole = Math.floor(Math.abs(amount))
  const words = intToWords(whole)
  if (!words) return ""
  const unit = CURRENCY_WORDS[currency] || currency
  const cents = Math.round((Math.abs(amount) - whole) * 100)
  const capital = words.charAt(0).toUpperCase() + words.slice(1)
  return cents > 0 ? `${capital} ${unit} and ${cents}/100` : `${capital} ${unit}`
}

export function generateInvestmentAgreementPdf(input: InvestmentAgreementInput): GeneratedPdf {
  const doc = new jsPDF({ unit: "pt", format: "a4" })
  const pageWidth = doc.internal.pageSize.getWidth()
  const pageHeight = doc.internal.pageSize.getHeight()
  const margin = 52
  const contentWidth = pageWidth - margin * 2
  const bottomLimit = pageHeight - 60

  const docRef = makeDocRef("PIA")
  const issue = input.date ?? new Date()
  const ccy = input.currency || "USD"

  let y = 0
  let pageNo = 0

  const drawFooter = () => {
    doc.setDrawColor(...BRAND.line)
    doc.setLineWidth(1)
    doc.line(margin, bottomLimit + 16, pageWidth - margin, bottomLimit + 16)
    doc.setFont("helvetica", "normal")
    doc.setFontSize(7.5)
    doc.setTextColor(...BRAND.slate)
    doc.text(`${input.investorName} · Private Investment Agreement · ${docRef}`, margin, bottomLimit + 30)
    doc.text("CONFIDENTIAL — FOR THE PARTIES ONLY", pageWidth - margin, bottomLimit + 30, { align: "right" })
    doc.text(`Page ${pageNo}`, pageWidth - margin, bottomLimit + 42, { align: "right" })
  }

  const drawHeaderBand = () => {
    doc.setFillColor(...BRAND.ink)
    doc.rect(0, 0, pageWidth, 44, "F")
    const markW = drawBrandMark(doc, "capital", margin, 7, 72, 30, { panel: true, radius: 4 })
    doc.setTextColor(...BRAND.white)
    doc.setFont("helvetica", "bold")
    doc.setFontSize(10)
    doc.text(input.investorName.toUpperCase(), margin + markW + 12, 26)
    doc.setTextColor(...BRAND.gold)
    doc.setFont("helvetica", "bold")
    doc.setFontSize(9)
    doc.text("PRIVATE INVESTMENT AGREEMENT", pageWidth - margin, 26, { align: "right" })
  }

  const newPage = () => {
    doc.addPage()
    pageNo += 1
    drawHeaderBand()
    drawFooter()
    y = 64
  }

  const ensureSpace = (needed: number) => {
    if (y + needed > bottomLimit) newPage()
  }

  const sectionTitle = (text: string) => {
    ensureSpace(34)
    y += 6
    doc.setFont("helvetica", "bold")
    doc.setFontSize(11.5)
    doc.setTextColor(...BRAND.ink)
    doc.text(text, margin, y)
    y += 8
    doc.setDrawColor(...BRAND.gold)
    doc.setLineWidth(1.5)
    doc.line(margin, y, margin + 30, y)
    y += 12
  }

  const paragraph = (
    text: string,
    opts?: { color?: [number, number, number]; size?: number; bold?: boolean; indent?: number },
  ) => {
    if (!text) return
    const indent = opts?.indent ?? 0
    doc.setFont("helvetica", opts?.bold ? "bold" : "normal")
    doc.setFontSize(opts?.size ?? 9.5)
    doc.setTextColor(...(opts?.color ?? BRAND.ink))
    const lines = doc.splitTextToSize(text, contentWidth - indent) as string[]
    lines.forEach((ln) => {
      ensureSpace(14)
      doc.text(ln, margin + indent, y)
      y += 14
    })
    y += 4
  }

  const bullets = (items: string[]) => {
    doc.setFont("helvetica", "normal")
    doc.setFontSize(9.5)
    doc.setTextColor(...BRAND.ink)
    items.forEach((item) => {
      const lines = doc.splitTextToSize(item, contentWidth - 16) as string[]
      ensureSpace(lines.length * 13 + 2)
      doc.setFillColor(...BRAND.gold)
      doc.circle(margin + 3, y - 3, 1.6, "F")
      lines.forEach((ln, i) => doc.text(ln, margin + 14, y + i * 13))
      y += lines.length * 13 + 2
    })
    y += 4
  }

  const kvRows = (rows: Array<[string, string]>) => {
    const labelW = 170
    const valueX = margin + labelW + 10
    const valueW = contentWidth - labelW - 10
    const lineHeight = 13
    rows.forEach(([label, value]) => {
      const vLines = doc.splitTextToSize(value || "—", valueW) as string[]
      const rowH = Math.max(lineHeight, vLines.length * lineHeight) + 6
      ensureSpace(rowH)
      doc.setFont("helvetica", "bold")
      doc.setFontSize(9)
      doc.setTextColor(...BRAND.slate)
      doc.text(label, margin, y)
      doc.setFont("helvetica", "normal")
      doc.setFontSize(9.5)
      doc.setTextColor(...BRAND.ink)
      vLines.forEach((ln, i) => doc.text(ln, valueX, y + i * lineHeight))
      y += rowH
    })
    y += 4
  }

  const table = (headers: string[], rows: string[][], widths: number[]) => {
    const rowH = 15
    ensureSpace(rowH * (rows.length + 1) + 12)
    const startY = y - 11
    doc.setFillColor(...BRAND.ink)
    doc.rect(margin, startY, contentWidth, rowH, "F")
    doc.setFont("helvetica", "bold")
    doc.setFontSize(8)
    doc.setTextColor(...BRAND.white)
    let cx = margin + 6
    headers.forEach((h, i) => {
      doc.text(h, cx, y)
      cx += widths[i]
    })
    y += rowH
    doc.setFont("helvetica", "normal")
    doc.setFontSize(8.5)
    doc.setTextColor(...BRAND.ink)
    rows.forEach((r, ri) => {
      if (ri % 2 === 1) {
        doc.setFillColor(...BRAND.light)
        doc.rect(margin, y - 11, contentWidth, rowH, "F")
      }
      cx = margin + 6
      r.forEach((c, i) => {
        doc.text(c, cx, y)
        cx += widths[i]
      })
      y += rowH
    })
    doc.setDrawColor(...BRAND.line)
    doc.setLineWidth(0.75)
    doc.rect(margin, startY, contentWidth, rowH * (rows.length + 1))
    y += 12
  }

  // ===== Title page header =====
  pageNo = 1
  drawHeaderBand()
  drawFooter()
  y = 70

  doc.setFont("helvetica", "bold")
  doc.setFontSize(19)
  doc.setTextColor(...BRAND.ink)
  doc.text("PRIVATE INVESTMENT AGREEMENT", margin, y)
  y += 20
  doc.setFont("helvetica", "normal")
  doc.setFontSize(10)
  doc.setTextColor(...BRAND.slate)
  doc.text("Project Finance | Adaptive Equity System (AES) | Revision 01", margin, y)
  y += 18

  // Meta box
  doc.setDrawColor(...BRAND.line)
  doc.setFillColor(...BRAND.light)
  const metaH = 58
  doc.rect(margin, y, contentWidth, metaH, "FD")
  const colW = contentWidth / 3
  const metas: Array<[string, string]> = [
    ["Document Ref", docRef],
    ["Date", formatDate(issue)],
    ["Classification", "CONFIDENTIAL"],
  ]
  metas.forEach(([label, value], i) => {
    const cx = margin + i * colW + 12
    doc.setFont("helvetica", "bold")
    doc.setFontSize(7.5)
    doc.setTextColor(...BRAND.slate)
    doc.text(label.toUpperCase(), cx, y + 22)
    doc.setFont("helvetica", "bold")
    doc.setFontSize(9.5)
    doc.setTextColor(...BRAND.ink)
    doc.text(value, cx, y + 38)
  })
  y += metaH + 14

  // ===== Review-draft banner (Revision 01) =====
  doc.setFillColor(...BRAND.light)
  doc.setDrawColor(...BRAND.gold)
  const bannerLines = doc.splitTextToSize(
    "REVIEW DRAFT — NOT FOR SIGNATURE OR PAYMENT UNTIL ALL OPEN ITEMS ARE RESOLVED. The proposed terms require approval by both parties and qualified counsel in the relevant jurisdictions.",
    contentWidth - 20,
  ) as string[]
  const bannerH = bannerLines.length * 12 + 14
  doc.rect(margin, y, contentWidth, bannerH, "FD")
  doc.setFont("helvetica", "bold")
  doc.setFontSize(8.5)
  doc.setTextColor(...BRAND.ink)
  bannerLines.forEach((ln, i) => doc.text(ln, margin + 10, y + 16 + i * 12))
  y += bannerH + 14

  const facility = input.investmentAmount
  const rate = input.annualRate ?? 0
  const years = input.tenorYears ?? 0
  const pct = (v: number) => `${(v * 100).toFixed(2)}%`

  // ===== 1. Parties, purpose and definitions =====
  sectionTitle("1. Parties, purpose and definitions")
  paragraph(
    `${input.investorName} (Investor or MCC), trading as MCC Capital, stated registration ${
      input.investorRegNo || "CHE-110.027.662"
    }, stated registered office ${dash(input.investorAddress)}, and operative address ${
      input.investorOperativeAddress || "Rue du Rhône 14, 1204 Geneva, Switzerland"
    }; and ${dash(input.clientName)} (Client), stated to be incorporated in ${dash(input.clientJurisdiction)}, ${
      dash(input.clientAddress) !== "—"
        ? `registered office ${input.clientAddress}`
        : "company number and registered office to be confirmed"
    }. Corporate identities, authority and addresses must be independently verified before execution.`,
  )
  const words = amountInWords(facility, ccy)
  paragraph(
    `The Client seeks up to ${money(facility, ccy)}${words ? ` (${words})` : ""} for the ${dash(input.projectName)} project${
      dash(input.sector) !== "—" ? ` (${input.sector})` : ""
    }. The parties intend an equity participation rather than a loan to the Client. The precise legal instrument, ownership and economic rights, allocation of losses and distributions, and maturity treatment must be specified in a signed participation schedule before execution. The legal classification depends on the substance of the arrangement and applicable law.`,
  )
  paragraph(
    `Facility means the maximum approved project investment; deployed capital means amounts actually paid by MCC for approved project costs; Activation means written confirmation that all conditions precedent are met and funds are available for deployment. Tenor means ${dash(
      input.tenorLabel,
    )} from Activation. Cost of Capital means the agreed annual remuneration, subject to the final legal participation structure.`,
  )

  // ===== 2. Adaptive Equity System (AES) =====
  sectionTitle("2. Adaptive Equity System (AES)")
  table(
    ["Facility band", "Marginal contribution rate"],
    [
      [`Up to ${ccy} 10m (minimum facility ${ccy} 1m)`, "5%"],
      [`Above ${ccy} 10m to ${ccy} 25m`, "4%"],
      [`Above ${ccy} 25m to ${ccy} 100m`, "3%"],
      [`Above ${ccy} 100m to ${ccy} 500m`, "2%"],
      [`Above ${ccy} 500m`, "1%"],
    ],
    [300, 190],
  )
  paragraph(
    "Each rate applies only to the portion in its band. Accepted forms may include approved assets, cash, BG, SBLC or MTN, subject to independent valuation, enforceability and acceptance.",
  )

  const aes = computeAesEquity(facility)
  const adjustment = input.equityAmount - aes.total
  const hasAdjustment = Math.abs(adjustment) >= 0.01
  paragraph("2.1 Transaction-specific calculation", { bold: true })
  const calcRows: string[][] = aes.rows.map((r) => [
    `${money(r.amountInBand, ccy)} x ${(r.rate * 100).toFixed(0)}%`,
    money(r.equity, ccy),
  ])
  calcRows.push([
    `Standard AES contribution (${facility > 0 ? pct(aes.total / facility) : "0.00%"})`,
    money(aes.total, ccy),
  ])
  if (hasAdjustment) {
    calcRows.push(["Negotiated adjustment", money(adjustment, ccy)])
    calcRows.push([
      `Agreed contribution (${facility > 0 ? pct(input.equityAmount / facility) : "0.00%"})`,
      money(input.equityAmount, ccy),
    ])
  }
  table(["Calculation", "Amount"], calcRows, [300, 190])
  paragraph(
    hasAdjustment
      ? "The negotiated contribution supersedes the standard AES calculation for this transaction only, subject to explicit written acceptance by both parties. It is not an additional fee."
      : "The agreed contribution equals the standard AES calculation for this transaction. It is not a fee.",
  )

  // ===== 3. Equity contribution and safeguards =====
  sectionTitle("3. Equity contribution and safeguards")
  paragraph(
    `3.1 The proposed contribution comprises ${money(input.upfrontAmount, ccy)} cash${
      input.upfrontPct != null ? ` (${input.upfrontPct}% of the Facility)` : ""
    } and ${money(input.remainingAmount, ccy)} in approved assets${
      input.remainingPct != null ? ` (${input.remainingPct}% of the Facility)` : ""
    }. No additional cash commitment is payable on top of the agreed ${money(
      input.equityAmount,
      ccy,
    )} without a signed amendment.`,
  )
  paragraph(
    `3.2 The risk-based activation component is included within the ${money(
      input.upfrontAmount,
      ccy,
    )} cash contribution, not added to it. Its minimum is 0.10% of the Facility (${money(
      facility * 0.001,
      ccy,
    )}) and maximum is 10% of agreed equity (${money(
      input.equityAmount * 0.1,
      ccy,
    )}). The independent risk report must specify the rate and amount; the remaining cash contribution equals the cash contribution less that amount.`,
  )
  paragraph(
    "3.3 Assets remain the property of the Client unless expressly transferred under a separate instrument. Any pledge or restriction requires a signed security schedule defining valuation, priority, permitted enforcement, release and applicable law. No blanket lien or undisclosed encumbrance is permitted.",
  )
  paragraph(
    "3.4 No payment or pledge is due before independent verification of the parties, funding availability, final participation documents and verified banking instructions. Cash shall be held under a mutually agreed safeguarded arrangement with documented release conditions. No release to MCC before simultaneous activation and evidence of funding availability. The cash is a project contribution, not an arrangement or due diligence fee.",
  )
  paragraph(
    "3.5 If activation fails or the agreement terminates before deployment, all cash contributions must be returned in full within ten business days, subject only to mandatory legal restrictions, and all pledges released promptly. No unilateral deduction or forfeiture is permitted. Any shortfall in approved asset value requires written agreement on replacement assets, cash substitution or a revised facility.",
  )

  // ===== 4. Nature of participation =====
  sectionTitle("4. Nature of participation")
  paragraph(
    "The intended relationship is private project investment, not a loan to the Client. No ordinary principal repayment, loan interest or lending-style acceleration is intended. MCC may use its own financing arrangements, provided these create no undisclosed obligation for the Client. No representation of regulatory status, tax exemption or guaranteed funding is made without supporting evidence. The final instrument must specify genuine participation rights and risk allocation; if legal review determines the arrangement is debt or another regulated instrument, the parties must amend it before execution.",
  )

  // ===== 5. Investment economics =====
  sectionTitle("5. Investment economics")
  kvRows([
    ["Maximum investment", money(facility, ccy)],
    ["Annual cost of capital", rate > 0 ? pct(rate) : dash(input.roiLabel)],
    ["Tenor", `${dash(input.tenorLabel)} from Activation`],
    ["Deployment target", input.deploymentLabel || "5 business days after Activation"],
    ["Early exit premium", input.earlyRedemptionLabel || "70% of residual deployed balance"],
    ["Grace period", input.gracePeriod || "None proposed; confirm in schedule"],
  ])
  const annual = facility * rate
  paragraph(
    `5.1 Annual remuneration is calculated on actual outstanding deployed capital, using actual days / 365, and payable on each anniversary of Activation and at final settlement for any stub period.${
      rate > 0 && years > 0
        ? ` At a constant ${money(facility, ccy)} deployed for a full 365-day year, remuneration is ${money(
            annual,
            ccy,
          )}; ${years} such years total ${money(annual * years, ccy)}.`
        : ""
    } These illustrations exclude early exit and taxes. No remuneration accrues on undrawn amounts.`,
  )
  const exampleResidual = Math.round(facility * 0.4)
  paragraph(
    `5.2 Proposed early exit calculation: residual deployed balance = cumulative verified disbursements less documented capital recoveries or reductions, floored at zero. Premium = 70% x residual deployed balance. Example: ${money(
      exampleResidual,
      ccy,
    )} residual balance produces ${money(
      exampleResidual * 0.7,
      ccy,
    )} premium. The premium is not an automatic additional principal repayment. Any other settlement amount, treatment of accrued remuneration and partial exit mechanics must be expressly agreed in the participation schedule.`,
  )
  paragraph(
    "5.3 At ordinary maturity, the parties shall settle accrued remuneration and unwind the participation in accordance with the signed schedule, including treatment of capital, ownership interests, distributions, losses and security release. No automatic renewal. The parties must resolve these material economic terms before execution. No undisclosed fees are payable. Each party bears taxes imposed on it by applicable law.",
  )

  // ===== 6. Fund management and controlled disbursement =====
  sectionTitle("6. Fund management and controlled disbursement")
  paragraph(
    "MCC shall deploy capital directly to verified suppliers, contractors and other approved project beneficiaries against validated invoices and an agreed budget. No unrestricted lump-sum payment to the Client is contemplated. MCC shall provide a disbursement ledger, supporting confirmations and periodic reconciliation. Material changes to the budget require written approval.",
  )
  paragraph(
    "Banking instructions: WITHHELD PENDING INDEPENDENT VERIFICATION. Before any transfer, both parties must verify the account holder, bank, IBAN and BIC directly through independently sourced bank contacts and sign a separate banking schedule. No transfer to an unverified third-party account. Payment evidence may be a bank confirmation or equivalent authenticated record; an MT103 is not the sole acceptable evidence.",
  )

  // ===== 7. Management and control =====
  sectionTitle("7. Management and control")
  paragraph(
    "The Client retains operational management. MCC oversight is limited to agreed financial reporting, compliance, project budget and capital allocation, without undisclosed management rights. Any ownership, voting or reserved-matter rights must be set out in the participation schedule.",
  )

  // ===== 8. Due diligence and risk scoring =====
  sectionTitle("8. Due diligence and risk scoring")
  paragraph(
    `The proposed external reviewer is ${
      input.dueDiligenceBody || "an independent reviewer to be appointed"
    }. Its identity, independence, engagement and authority must be verified. Due diligence is at no cost to the Client and includes corporate identity, beneficial ownership, sanctions, AML, financial capacity, project feasibility, asset valuation and source of funds. The written score (0–10) and the approved scoring-to-cash mapping must be disclosed before any commitment. Both parties must cooperate with lawful verification.`,
  )

  // ===== 9. Operational lifecycle =====
  sectionTitle("9. Operational lifecycle")
  paragraph(
    "1. Project submission. 2. Independent due diligence. 3. Written risk scoring and approval. 4. AES calculation and negotiated adjustment. 5. Equity and security structuring. 6. Verification of funding and safeguarded cash arrangements. 7. Written activation and simultaneous release under agreed conditions. 8. Controlled disbursement and reconciliation.",
  )
  paragraph(
    "The five-business-day deployment period is a target, not an unconditional guarantee. MCC shall notify the Client promptly of delays, reasons and a revised timetable. The Client may terminate if the agreed long-stop date is missed.",
  )

  // ===== 10. Mutual protections and compliance =====
  sectionTitle("10. Mutual protections and compliance")
  paragraph(
    "Both parties shall comply with applicable AML/KYC, sanctions, anti-bribery, financial services and tax requirements. Confidentiality does not prevent disclosure to banks, regulators, courts or professional advisers where lawful or required. No promise of anonymity from a regulated institution is made. Neither party may misrepresent funding availability, asset values or authority.",
  )
  paragraph(
    "Security may be enforced only in accordance with the agreed security schedule and applicable law. Upon settlement or pre-activation termination, security shall be released and any remaining safeguarded contributions returned as applicable. Neither party may impose undisclosed charges.",
  )

  // ===== 11. Conditions precedent and termination =====
  sectionTitle("11. Conditions precedent and termination")
  paragraph(
    "Before execution and activation as applicable, the parties must complete corporate verification and authority checks, independent due diligence and risk approval, legal and regulatory review, verified evidence of available funding, signed participation and security schedules, project budget and deployment plan, verified banking and safeguarded contribution arrangements. No funds shall be solicited or transferred while these items remain unresolved.",
  )
  paragraph(
    "The parties shall agree a written activation long-stop date before execution. Either party may terminate before activation if conditions cannot be met by that date; the Client may terminate earlier if material verification fails. Clause 3.5 applies. After activation, material breach requires written notice and a reasonable cure period (proposed 15 business days), except where immediate action is required by law. Remedies and settlement are subject to the final participation schedule and applicable law.",
  )

  // ===== 12. Confidentiality =====
  sectionTitle("12. Confidentiality")
  paragraph(
    "Each party shall protect confidential information and use it only for the transaction, subject to lawful disclosures, professional advice and mandatory retention requirements. Confidentiality survives termination. Personal data shall be processed in accordance with applicable law.",
  )

  // ===== 13. Governing law and general provisions =====
  sectionTitle("13. Governing law and general provisions")
  paragraph(
    `${dash(input.governingLaw)} governs this agreement and related non-contractual obligations, subject to mandatory applicable law. The courts of the Canton of Geneva have exclusive jurisdiction to the extent legally permitted. Parties shall first seek amicable resolution. Amendments require written agreement. Invalid provisions are severable where legally possible. Notices shall be sent to verified addresses designated in the execution schedule. Neither party may assign obligations without written consent, except as required by law.`,
  )

  // ===== 14. Acceptance and execution =====
  sectionTitle("14. Acceptance and execution")
  paragraph(
    "This revision is a proposal only. It does not amend any executed agreement or authorize a payment. A final execution copy must incorporate all approved schedules and resolve the outstanding matters below. The actual date of signature must be recorded; no backdating.",
  )
  ensureSpace(200)
  y += 6
  const halfW = contentWidth / 2 - 10
  const blockTop = y

  const drawSignBlock = (x: number, heading: string, prefilled: Array<[string, string]>) => {
    doc.setFont("helvetica", "bold")
    doc.setFontSize(9)
    doc.setTextColor(...BRAND.ink)
    doc.text(heading, x, blockTop)
    let ly = blockTop + 20
    prefilled.forEach(([label, value]) => {
      doc.setFont("helvetica", "bold")
      doc.setFontSize(8.5)
      doc.setTextColor(...BRAND.slate)
      doc.text(`${label}:`, x, ly)
      doc.setFont("helvetica", "normal")
      doc.setTextColor(...BRAND.ink)
      const vLines = doc.splitTextToSize(value || "—", halfW - 56) as string[]
      vLines.forEach((ln, i) => doc.text(ln, x + 56, ly + i * 11))
      ly += Math.max(14, vLines.length * 11 + 3)
    })
    ly += 18
    doc.setFont("helvetica", "normal")
    doc.setFontSize(9)
    doc.setTextColor(...BRAND.slate)
    ;["Signature", "Date"].forEach((label) => {
      doc.setDrawColor(...BRAND.line)
      doc.setLineWidth(0.75)
      doc.line(x, ly, x + halfW, ly)
      doc.text(label, x, ly + 12)
      ly += 38
    })
  }

  drawSignBlock(margin, "INVESTOR", [
    ["Entity", input.investorName],
    ["Name", dash(input.investorSignatory)],
    ["Title", input.investorTitle ? `${input.investorTitle} (stated)` : "To confirm"],
    ["Authority", "To verify"],
  ])
  drawSignBlock(margin + contentWidth / 2 + 10, "CLIENT", [
    ["Entity", dash(input.clientCompany || input.clientName)],
    ["Name", dash(input.clientContact)],
    ["Title", input.clientTitle ? input.clientTitle : "To confirm"],
    ["Authority", "To verify"],
  ])
  y = blockTop + 200

  sectionTitle("Mandatory schedules / execution checklist")
  bullets([
    "A. Verified corporate details and signatory authority.",
    "B. Participation instrument: ownership, voting, profit/loss allocation, remuneration, maturity and early-exit settlement.",
    "C. Independent funding evidence and regulatory/legal review.",
    "D. Risk score, cash-rate mapping and negotiated AES override approval.",
    "E. Asset declaration, valuation, pledge and release terms.",
    "F. Independently verified bank instructions and safeguarded cash arrangement.",
    "G. Project budget, disbursement milestones, activation long-stop date and reporting.",
    "H. Tax review and notices.",
  ])

  sectionTitle("Revision control")
  paragraph(
    "Revision 01: equity participation only, with no loan or arrangement-fee reference; bank coordinates withheld pending verification; tax and confidentiality stated under applicable law; the cash activation component is included within the cash contribution; remuneration accrues on deployed capital only; residual-balance early-exit formula; ten-business-day refund on failed activation. This document performs no external verification of corporate, bank, funding or regulatory claims.",
    { size: 9, color: BRAND.slate },
  )


  const safeName = dash(input.clientName) === "—" ? "Client" : input.clientName.trim().replace(/[^\w.\- ]+/g, "").replace(/\s+/g, "-").slice(0, 40)
  return {
    doc,
    filename: `Private-Investment-Agreement-${safeName}-${docRef}.pdf`,
    title: `Private Investment Agreement — ${dash(input.clientName) === "—" ? input.investorName : input.clientName.trim()}`,
  }
}
