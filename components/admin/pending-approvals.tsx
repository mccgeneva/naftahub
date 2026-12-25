"use client"

import { SearchableSelect } from "@/components/ui/searchable-select"

import { useEffect, useMemo, useState } from "react"
import { createPortal } from "react-dom"
import useSWR from "swr"
import { toast } from "sonner"
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card"
import { Button } from "@/components/ui/button"
import { Badge } from "@/components/ui/badge"
import { Checkbox } from "@/components/ui/checkbox"
import { Input } from "@/components/ui/input"
import { MoneyInput } from "@/components/ui/money-input"
import { Label } from "@/components/ui/label"
import { Textarea } from "@/components/ui/textarea"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import {
  Check,
  X,
  Loader2,
  ClipboardList,
  Filter,
  RefreshCw,
  User,
  Wallet,
  ArrowDownLeft,
  Coins,
  PackageCheck,
  PackageX,
  Undo2,
  Ban,
  ArrowRight,
  Handshake,
  Share2,
  Search,
  Eye,
  Trash2,
  PauseCircle,
  PlayCircle,
  Lock,
  LockOpen,
  MessagesSquare,
  FileText,
  FileSignature,
  Download,
  ArrowLeft,
  AlertTriangle,
  CreditCard,
} from "lucide-react"
import { ADMIN_PASSCODE } from "@/lib/admin-config"
import { blobFileUrl } from "@/lib/kyc-types"
import { listSelectableClients, type SelectableClient } from "@/app/actions/admin-users"
import { parseQuantityString } from "@/lib/petroleum-products"
import {
  adminListApprovals,
  adminDecideApproval,
  adminBulkDecide,
  adminMarkCommodityDelivered,
  adminMarkPaymentDelivered,
  adminMarkPaymentNotDelivered,
  adminReturnPaymentFromReceiver,
  adminUndoPaymentReturn,
  adminRevokeCommodityDeal,
  adminShareCommodityDeal,
  adminSetCommodityDealHold,
  adminDeleteCommodityDeal,
  adminAdjustLeveragePpi,
  adminAdjustMonetizationReserve,
  adminNegotiateCommodityDeal,
  adminUpdateApprovalRecord,
  adminConfirmYieldTermination,
  adminRequestAccountTopUp,
  adminCreditTopUp,
  adminChargeLeverageFees,
  type DealHoldState,
} from "@/app/actions/approvals"
import { adminDecideCardRequest } from "@/app/actions/cards"
import { applyCashback, formatCashbackPct } from "@/lib/fee-cashback"
import { leverageApplicationCharges } from "@/lib/leverage-audit-fee"
import { computeMonetizationEquity } from "@/lib/monetization-equity"
import { readStampedTrustScore } from "@/lib/ppi-trust"
import { readStampedPpiParams } from "@/lib/ppi-params"
import { yieldCancellationPenalty, YIELD_EARLY_CANCELLATION_PENALTY_RATE } from "@/lib/ppp-yield"
import {
  getClientFinancialSnapshotAdmin,
  getPaymentRecipientSnapshotAdmin,
  type ClientFinancialSnapshot,
} from "@/app/actions/ledger"
import { APPROVAL_KINDS, KIND_LABELS, type ApprovalKind } from "@/lib/approval-kinds"
import {
  PAYMENT_STAGE_SHORT,
  PAYMENT_STAGE_BADGE_CLASS,
  type PaymentStage,
} from "@/lib/payment-status"
import type { ApprovalRequest, ApprovalStatus } from "@/lib/approvals-db"
import { DealDocsVesselDialog } from "@/components/admin/deal-docs-vessel-dialog"
import { SharedIbanPanel } from "@/components/admin/shared-iban-panel"
import { openProjectFinanceDiscussionAdmin } from "@/app/actions/funding"
import {
  adminListConversations,
  adminGetThread,
  adminReply,
  adminDeleteMessage,
  listPaymentApproversAdmin,
  discussPaymentWithMemberAdmin,
  type PaymentApprover,
} from "@/app/actions/bankeka"
import { Messenger } from "@/components/bankeka/messenger"
import type { ProjectFundingRequest, UploadedFundingDoc } from "@/lib/project-funding-store"
import { usePdfViewer } from "@/lib/pdf-viewer"
import { PAYMENT_RETURN_REASONS } from "@/lib/payment-return-reasons"
import { RotateCcw } from "lucide-react"

const PAYMENT_RECALL_REASONS = [
  { code: "COMPLIANCE", label: "Compliance review" },
  { code: "FRAUD", label: "Suspected fraud" },
  { code: "DUPLICATE", label: "Duplicate payment" },
  { code: "WRONG_BENEFICIARY", label: "Wrong beneficiary details" },
  { code: "CLIENT_REQUEST", label: "Requested by the client" },
  { code: "OTHER", label: "Other (see note)" },
]
import { buildPaymentReturnMt103 } from "@/lib/payment-return-mt103"
import { generateSwiftMessagePdf } from "@/lib/swift-message-pdf"
import { generateInvestmentAgreementPdf } from "@/lib/investment-agreement-pdf"
import {
  FACILITY_TYPE_LABELS,
  formatTenor,
  getLoanProduct,
  isLoanFacility,
  loanArrangementFee,
  loanBaseArrangementFee,
  loanCollateralSurcharge,
  loanCoverageRatio,
} from "@/lib/loan-products"

const STATUS_OPTIONS: { value: ApprovalStatus | "all"; label: string }[] = [
  { value: "pending", label: "Pending" },
  { value: "approved", label: "Approved" },
  { value: "rejected", label: "Rejected" },
  { value: "cancelled", label: "Cancelled" },
  { value: "all", label: "All statuses" },
]

function money(n: number, currency?: string | null): string {
  return `${currency ? `${currency} ` : ""}${n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
}

/** An outgoing payment's principal and transaction fee, read from the stored record. */
function paymentSplit(req: ApprovalRequest): { principal: number; fee: number } | null {
  if (req.kind !== "payment") return null
  const rec = (req.payload?.record ?? {}) as { amount?: unknown; fee?: unknown }
  const principal = Number(rec.amount)
  const fee = Number(rec.fee)
  if (!Number.isFinite(principal) || principal <= 0) return null
  return { principal, fee: Number.isFinite(fee) && fee > 0 ? fee : 0 }
}

function formatAmount(req: ApprovalRequest): string {
  // A payment's approval amount is principal + fee; the beneficiary receives
  // only the principal, so that is the figure to transfer.
  const split = paymentSplit(req)
  if (split) return money(split.principal, req.currency)
  if (req.amount == null) return "—"
  return money(req.amount, req.currency)
}

function formatDate(iso: string): string {
  try {
    return new Date(iso).toLocaleString("en-US", { dateStyle: "medium", timeStyle: "short" })
  } catch {
    return iso
  }
}

/** Pull the AES project-funding record out of an approval payload (null for
 *  any other approval kind). */
function fundingRecord(req: ApprovalRequest): ProjectFundingRequest | null {
  if (req.kind !== "project_funding") return null
  const rec = (req.payload as { record?: ProjectFundingRequest } | undefined)?.record
  return rec && typeof rec === "object" && rec.id ? rec : null
}

/** Loan-facility terms for a project-funding request (null for AES equity or any
 *  other kind). Recomputes the arrangement fee AUTHORITATIVELY from facility +
 *  collateral so the admin sees exactly what will be charged on approval. */
function loanFacilityInfo(req: ApprovalRequest): {
  label: string
  currency: string
  annualRate: number
  tenorMonths: number
  collateral: number
  coverage: number
  baseFee: number
  surcharge: number
  totalFee: number
} | null {
  const rec = fundingRecord(req)
  if (!rec || !isLoanFacility(rec.facilityType)) return null
  const t = rec.facilityType
  const product = getLoanProduct(t)
  if (!product) return null
  const facility = Number(rec.facility) || 0
  const collateral = Number(rec.collateralValue) || 0
  return {
    label: FACILITY_TYPE_LABELS[t],
    currency: rec.currency || req.currency || "USD",
    annualRate: product.annualRate,
    tenorMonths: Number(rec.tenorMonths) || product.maxTenorMonths,
    collateral,
    coverage: loanCoverageRatio(facility, collateral, t),
    baseFee: loanBaseArrangementFee(facility, t),
    surcharge: loanCollateralSurcharge(facility, collateral, t),
    totalFee: loanArrangementFee(facility, collateral, t),
  }
}

/** PPI picture for a leverage application: the original premium charged at
 *  application, any admin-negotiated premium, and the resulting refund. Returns
 *  null for non-leverage requests or when there is no PPI to negotiate. */
function leveragePpiInfo(req: ApprovalRequest): {
  currency: string
  original: number
  negotiated: number | null
  refund: number
} | null {
  if (req.kind !== "leverage") return null
  const rec = ((req.payload as { record?: Record<string, unknown> } | undefined)?.record ?? {}) as Record<
    string,
    unknown
  >
  const equity = Number(rec.equity)
  const ratio = Number(rec.leverageRatio)
  const original = leverageApplicationCharges(equity, ratio, readStampedTrustScore(rec), readStampedPpiParams(rec)).ppi
  if (!(original > 0)) return null
  const currency = String(rec.currency || req.currency || "EUR")
  const neg = Number(rec.negotiatedPpi)
  const negotiated = Number.isFinite(neg) && neg >= 0 ? neg : null
  const refund = negotiated == null ? 0 : Math.round((original - negotiated + Number.EPSILON) * 100) / 100
  return { currency, original, negotiated, refund }
}

function formatMoney2(amount: number, currency: string): string {
  return `${currency} ${amount.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
}

/** Reserve picture for a monetization request: the original blocked reserve
 *  (equity deposit + PPI), any admin-negotiated reserve, and the released
 *  excess. Returns null for non-monetization requests or when there is no
 *  reserve to negotiate. */
function monetizationReserveInfo(req: ApprovalRequest): {
  currency: string
  original: number
  negotiated: number | null
  released: number
} | null {
  if (req.kind !== "monetization") return null
  const rec = ((req.payload as { record?: Record<string, unknown> } | undefined)?.record ?? {}) as Record<
    string,
    unknown
  >
  const advance = Number(rec.grossProceeds)
  const ltv = Number(rec.advanceRatePercent)
  const original = computeMonetizationEquity(advance, ltv, readStampedTrustScore(rec)).totalUpfront
  if (!(original > 0)) return null
  const currency = String(rec.currency || req.currency || "EUR")
  const neg = Number(rec.negotiatedReserve)
  const negotiated = Number.isFinite(neg) && neg >= 0 ? neg : null
  const released = negotiated == null ? 0 : Math.round((original - negotiated + Number.EPSILON) * 100) / 100
  return { currency, original, negotiated, released }
}

/** Full price structure for a commodity deal, used both to prefill the
 *  negotiation dialog and to render the negotiated breakdown on the card.
 *  Returns null for non-commodity / shared / unreadable-quantity deals. */
function commodityDealInfo(req: ApprovalRequest): {
  currency: string
  unit: "MT" | "bbl"
  qty: number
  grossUnitPrice: number
  netUnitPrice: number
  tradeStructure: "FOB" | "CIF"
  freightPerUnit: number
  ppiPerUnit: number
  lloydsPerUnit: number
  reservedTotal: number
  originalTotal: number
  discountTotal: number
  buyerShare: number
  sellerShare: number
  negotiated: boolean
} | null {
  if (req.kind !== "commodity") return null
  if ((req.payload as { sharedReadOnly?: boolean } | undefined)?.sharedReadOnly === true) return null
  const rec = ((req.payload as { record?: Record<string, unknown> } | undefined)?.record ?? {}) as Record<
    string,
    unknown
  >
  const qtyInfo = parseQuantityString(String(rec.quantity ?? ""))
  if (!qtyInfo || qtyInfo.amount <= 0) return null
  const r2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100
  const num = (v: unknown, fallback = 0) => {
    const n = Number(v)
    return Number.isFinite(n) ? n : fallback
  }
  const currency = String(rec.currency || req.currency || "USD")
  const qty = qtyInfo.amount
  const unit = qtyInfo.unit
  const negotiated = rec.dealNegotiatedAt != null
  // Gross drives the deal; fall back to the submitted unitPrice, else derive
  // from the stored total ÷ quantity so the dialog always opens with a sane price.
  const storedTotal = num(req.amount ?? rec.approxValue)
  const grossUnitPrice = r2(num(rec.dealGrossUnitPrice, num(rec.unitPrice, qty > 0 ? storedTotal / qty : 0)))
  const netUnitPrice = r2(num(rec.dealNetUnitPrice, grossUnitPrice))
  const tradeStructure = String(rec.dealTradeStructure ?? rec.tradeStructure) === "CIF" ? "CIF" : "FOB"
  const freightPerUnit = r2(num(rec.dealFreightPerUnit))
  const ppiPerUnit = r2(num(rec.dealPpiPerUnit))
  const lloydsPerUnit = r2(num(rec.dealLloydsPerUnit))
  const reservedTotal = r2(num(rec.negotiatedValue, storedTotal))
  const originalTotal = r2(num(rec.dealValueOriginal, storedTotal))
  const discountTotal = r2(num(rec.dealDiscountTotal))
  const buyerShare = r2(num(rec.dealDiscountBuyerShare, discountTotal / 2))
  const sellerShare = r2(num(rec.dealDiscountSellerShare, discountTotal - buyerShare))
  return {
    currency,
    unit,
    qty,
    grossUnitPrice,
    netUnitPrice,
    tradeStructure,
    freightPerUnit,
    ppiPerUnit,
    lloydsPerUnit,
    reservedTotal,
    originalTotal,
    discountTotal,
    buyerShare,
    sellerShare,
    negotiated,
  }
}

/** Early-termination picture for an APPROVED Yield / PPP program: whether the
 *  client has requested to resign, the reason, the exit cost they proposed, and
 *  the standard 2%-of-principal figure the admin can offer as a baseline. Returns
 *  null unless there is an active termination request the admin must action. */
function pppTerminationInfo(req: ApprovalRequest): {
  currency: string
  principal: number
  proposed: number
  suggested: number
  reason: string | null
  requestedAt: string
} | null {
  if (req.kind !== "ppp") return null
  const rec = ((req.payload as { record?: Record<string, unknown> } | undefined)?.record ?? {}) as Record<
    string,
    unknown
  >
  const requestedAt = typeof rec.terminationRequestedAt === "string" ? rec.terminationRequestedAt : null
  if (!requestedAt || rec.cancelledAt) return null
  const principal = Number(rec.amount ?? req.amount) || 0
  const currency = String(rec.currency || req.currency || "USD")
  const suggested = yieldCancellationPenalty(principal)
  const prop = Number(rec.proposedExitCost)
  const proposed = Number.isFinite(prop) && prop >= 0 ? Math.round((prop + Number.EPSILON) * 100) / 100 : suggested
  const reason = typeof rec.terminationReason === "string" && rec.terminationReason.trim() ? rec.terminationReason.trim() : null
  return { currency, principal, proposed, suggested, reason, requestedAt }
}

function formatFileSize(bytes?: number): string {
  if (!bytes || bytes <= 0) return ""
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
}

/** The documentation package the applicant submitted with an AES funding
 *  application. Each stored document opens in an IN-APP viewer overlay (with an
 *  explicit Back / Open-in-browser / Download / Close toolbar) rather than a
 *  bare `target="_blank"` link — inside the installed PWA / in-app webview a
 *  raw file link has no browser chrome, so the administrator would otherwise be
 *  trapped on the file with no way to download or return. Legacy documents
 *  captured before file storage existed show as "not stored" (metadata only). */
function FundingDocuments({ docs }: { docs?: UploadedFundingDoc[] }) {
  const list = docs ?? []
  const [active, setActive] = useState<UploadedFundingDoc | null>(null)
  return (
    <div className="mt-1.5 rounded-md border border-border bg-muted/30 p-2.5">
      <div className="mb-0.5 flex items-center gap-1.5 text-[11px] font-medium text-foreground">
        <FileText className="h-3.5 w-3.5 text-primary" />
        Client documents ({list.length})
      </div>
      {list.length === 0 ? (
        <p className="text-[11px] text-muted-foreground">
          No documents were uploaded with this application.
        </p>
      ) : (
        <>
          <p className="mb-1.5 text-[10px] text-muted-foreground">Tap a document to view or download.</p>
          <ul className="space-y-1.5">
            {list.map((d) => {
              const meta = [d.fileName, formatFileSize(d.size), formatDate(d.uploadedAt)]
                .filter(Boolean)
                .join(" · ")
              return (
                <li key={d.docId}>
                  {d.pathname ? (
                    <button
                      type="button"
                      onClick={() => setActive(d)}
                      className="group flex w-full items-center gap-2 rounded-lg border border-border bg-background px-2.5 py-2 text-left transition-colors hover:border-primary/60 hover:bg-muted active:bg-muted"
                      title={`Open ${d.fileName} to view, then download or go back`}
                    >
                      <FileText className="h-4 w-4 shrink-0 text-primary" />
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-[12px] font-medium text-foreground">{d.title}</span>
                        <span className="block truncate text-[11px] text-muted-foreground">{meta}</span>
                      </span>
                      <span className="flex shrink-0 items-center gap-1 rounded-md bg-primary/10 px-2 py-1 text-[11px] font-medium text-primary">
                        <Eye className="h-3.5 w-3.5" /> View
                      </span>
                    </button>
                  ) : (
                    <div className="flex items-center gap-2 rounded-lg border border-dashed border-border bg-background/50 px-2.5 py-2">
                      <FileText className="h-4 w-4 shrink-0 text-muted-foreground" />
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-[12px] font-medium text-foreground">{d.title}</span>
                        <span className="block truncate text-[11px] text-muted-foreground">
                          {meta} · not stored (metadata only)
                        </span>
                      </span>
                    </div>
                  )}
                </li>
              )
            })}
          </ul>
        </>
      )}
      {active && <FundingDocViewer doc={active} onClose={() => setActive(null)} />}
    </div>
  )
}

/** Full-screen in-app viewer for a single uploaded funding document. Mirrors the
 *  KYC document viewer: a toolbar that is always visible with Back, Open-in-
 *  browser, Download and Close, plus an inline iframe preview (works for PDFs
 *  and images alike). Guarantees the administrator can always get out and can
 *  save the file to their computer. */
function FundingDocViewer({ doc, onClose }: { doc: UploadedFundingDoc; onClose: () => void }) {
  const [downloading, setDownloading] = useState(false)
  const url = doc.pathname ? blobFileUrl(doc.pathname, ADMIN_PASSCODE) : ""

  // A plain `<a download>` does NOT trigger a save inside the installed PWA /
  // in-app webview �� it just navigates the single webview and traps the admin.
  // Instead fetch the file and hand it to the OS: the native share sheet on
  // mobile (Save to Files) or an object-URL download on desktop, mirroring the
  // app's proven `deliverPdf` pattern. Falls back to opening the file if all
  // else fails.
  async function handleDownload() {
    if (downloading || !url) return
    setDownloading(true)
    try {
      const res = await fetch(url, { cache: "no-store", credentials: "include" })
      if (!res.ok) throw new Error(`status ${res.status}`)
      const blob = await res.blob()
      const type = blob.type || doc.contentType || "application/octet-stream"
      const file = new File([blob], doc.fileName || "document", { type })
      const nav = navigator as Navigator & { canShare?: (data?: ShareData) => boolean }
      if (typeof nav.share === "function" && nav.canShare?.({ files: [file] })) {
        try {
          await nav.share({ files: [file], title: doc.title })
          return
        } catch (err) {
          if ((err as Error)?.name === "AbortError") return
          // otherwise fall through to the object-URL download
        }
      }
      const objectUrl = URL.createObjectURL(blob)
      const a = document.createElement("a")
      a.href = objectUrl
      a.download = doc.fileName || "document"
      document.body.appendChild(a)
      a.click()
      a.remove()
      setTimeout(() => URL.revokeObjectURL(objectUrl), 5000)
    } catch {
      window.open(url, "_blank", "noopener,noreferrer")
    } finally {
      setDownloading(false)
    }
  }

  if (typeof document === "undefined" || !doc.pathname) return null
  return createPortal(
    <div className="fixed inset-0 z-[100] flex flex-col bg-background" role="dialog" aria-modal="true">
      <div
        className="flex items-center justify-between gap-2 border-b border-border bg-card px-3 py-2"
        style={{ paddingTop: "max(0.5rem, env(safe-area-inset-top))" }}
      >
        <Button variant="ghost" size="sm" onClick={onClose} className="min-h-11 gap-1.5">
          <ArrowLeft className="h-5 w-5" />
          Back
        </Button>
        <div className="min-w-0 flex-1 text-center">
          <p className="truncate text-sm font-medium text-foreground">{doc.title}</p>
          <p className="truncate text-xs text-muted-foreground">{doc.fileName}</p>
        </div>
        <div className="flex items-center gap-1">
          <Button
            variant="ghost"
            size="icon"
            className="min-h-11 min-w-11"
            title="Download"
            onClick={handleDownload}
            disabled={downloading}
          >
            {downloading ? <Loader2 className="h-5 w-5 animate-spin" /> : <Download className="h-5 w-5" />}
            <span className="sr-only">Download</span>
          </Button>
          <Button variant="ghost" size="icon" onClick={onClose} className="min-h-11 min-w-11" title="Close">
            <X className="h-5 w-5" />
            <span className="sr-only">Close</span>
          </Button>
        </div>
      </div>
      <div className="min-h-0 flex-1 bg-secondary/30">
        <iframe src={url} title={`${doc.title} — ${doc.fileName}`} className="h-full w-full" />
      </div>
    </div>,
    document.body,
  )
}

interface AmendmentTerms {
  approxValue?: number
  quantity?: string
  tradeStructure?: string
  unitPrice?: number
}

// Renders the old → new diff and reason for a commodity_amendment request so the
// administrator sees exactly what the client wants to renegotiate before
// approving (which auto-adjusts the reserved funds) or rejecting.
function AmendmentDiff({ payload }: { payload?: ApprovalRequest["payload"] }) {
  const p = (payload ?? {}) as {
    previous?: AmendmentTerms
    proposed?: AmendmentTerms
    reason?: string
    commodity?: string
  }
  const previous = p.previous
  const proposed = p.proposed
  if (!previous || !proposed) return null

  const money = (v?: number) =>
    typeof v === "number" ? v.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 }) : "—"

  const rows = [
    {
      label: "Unit price",
      from: money(previous.unitPrice),
      to: money(proposed.unitPrice),
      changed:
        typeof proposed.unitPrice === "number" &&
        Math.round((previous.unitPrice ?? 0) * 100) !== Math.round((proposed.unitPrice ?? 0) * 100),
    },
    {
      label: "Value",
      from: money(previous.approxValue),
      to: money(proposed.approxValue),
      changed: Math.round((previous.approxValue ?? 0) * 100) !== Math.round((proposed.approxValue ?? 0) * 100),
    },
    {
      label: "Quantity",
      from: previous.quantity || "—",
      to: proposed.quantity || "—",
      changed: (previous.quantity || "") !== (proposed.quantity || ""),
    },
    {
      label: "Terms",
      from: previous.tradeStructure || "—",
      to: proposed.tradeStructure || "—",
      changed: (previous.tradeStructure || "") !== (proposed.tradeStructure || ""),
    },
  ]

  return (
    <div className="mt-1.5 rounded-md border border-amber-500/30 bg-amber-500/5 p-2.5">
      <div className="mb-1.5 flex items-center gap-1.5 text-[11px] font-medium text-amber-600 dark:text-amber-400">
        <Handshake className="h-3.5 w-3.5" />
        Renegotiated terms — approving will adjust the reserved funds
      </div>
      <div className="space-y-1">
        {rows.map((r) => (
          <div key={r.label} className="flex flex-wrap items-center gap-1.5 text-[11px]">
            <span className="w-14 shrink-0 text-muted-foreground">{r.label}:</span>
            <span className={r.changed ? "text-muted-foreground line-through" : "text-foreground"}>{r.from}</span>
            {r.changed && (
              <>
                <ArrowRight className="h-3 w-3 shrink-0 text-muted-foreground" />
                <span className="font-medium text-foreground">{r.to}</span>
              </>
            )}
          </div>
        ))}
      </div>
      {p.reason && (
        <p className="mt-1.5 text-[11px] text-muted-foreground">
          <span className="font-medium text-foreground">Reason:</span> {p.reason}
        </p>
      )}
    </div>
  )
}

const statusVariant: Record<ApprovalStatus, "default" | "secondary" | "destructive" | "outline"> = {
  pending: "default",
  awaiting_master: "outline",
  approved: "secondary",
  rejected: "destructive",
  cancelled: "outline",
}

export function PendingApprovals({ initialKind }: { initialKind?: ApprovalKind }) {
  // For commodity and payments, default to showing every status so the
  // administrator can act on already-approved items (revoke / mark delivered),
  // not just pending ones. Otherwise an approved payment would drop out of view
  // and its stage-3 "Mark funds delivered" action would be unreachable.
  const [statusFilter, setStatusFilter] = useState<ApprovalStatus | "all">(
    initialKind === "commodity" || initialKind === "payment" || initialKind === "ppp" ? "all" : "pending",
  )
  const [kindFilter, setKindFilter] = useState<ApprovalKind | "all">(initialKind ?? "all")

  // When the admin deep-links from a command-center tile, focus that type.
  useEffect(() => {
    if (initialKind) setKindFilter(initialKind)
  }, [initialKind])
  const [clientFilter, setClientFilter] = useState<string>("all")
  // Free-text customer search — matches a request's client by name, company or
  // email so the admin can filter the related payments/transactions by customer
  // without scrolling the (potentially long) client dropdown.
  const [clientSearch, setClientSearch] = useState("")
  const [selectedCustomerId, setSelectedCustomerId] = useState<string | null>(null)
  const [showSuggestions, setShowSuggestions] = useState(false)
  const [fromDate, setFromDate] = useState("")
  const [toDate, setToDate] = useState("")
  const [selected, setSelected] = useState<Set<string>>(new Set())
  const [acting, setActing] = useState(false)

  // Reject-with-reason dialog state. `bulk` true → applies to selection.
  const [rejectTarget, setRejectTarget] = useState<{ id?: string; bulk: boolean } | null>(null)
  const [rejectReason, setRejectReason] = useState("")

  // Revoke-approved-deal dialog state (commodity). Releases the reserved funds.
  const [revokeTarget, setRevokeTarget] = useState<{ id: string; label: string } | null>(null)
  const [revokeReason, setRevokeReason] = useState("")
  // Beneficiary-bank RETURN of an outgoing payment.
  const [returnTarget, setReturnTarget] = useState<{ id: string; title: string } | null>(null)
  const [returnReasonCode, setReturnReasonCode] = useState("")
  const [returnNote, setReturnNote] = useState("")
  const [returnClientName, setReturnClientName] = useState("")
  const [returnMode, setReturnMode] = useState<"bank" | "recall">("bank")
  const [recallChargeFees, setRecallChargeFees] = useState(false)
  // Discuss a pending payment with the co-account member who must approve it.
  const [discussTarget, setDiscussTarget] = useState<{ id: string; title: string; initiator: string } | null>(null)
  const [discussMembers, setDiscussMembers] = useState<PaymentApprover[]>([])
  const [discussLoading, setDiscussLoading] = useState(false)
  const [discussRecipient, setDiscussRecipient] = useState("")
  const [discussNote, setDiscussNote] = useState("")
  const [discussSending, setDiscussSending] = useState(false)

  // Share-deal dialog state (commodity). Sends a read-only visibility copy to
  // one or more other clients — no funds move.
  const [shareTarget, setShareTarget] = useState<{ id: string; label: string; ownerId: string } | null>(null)
  const [shareSelected, setShareSelected] = useState<Set<string>>(new Set())
  const [shareSearch, setShareSearch] = useState("")

  // Delete-deal dialog state (commodity). Permanently removes the deal and
  // releases any reserved funds back to the owner's available balance.
  const [deleteTarget, setDeleteTarget] = useState<{ id: string; label: string } | null>(null)

  // AES funding negotiation: opens the applicant's Bankeka thread inline so the
  // administrator can review documents and negotiate terms BEFORE activating the
  // facility — mirroring the internal-loan discussion gate.
  const [discussFunding, setDiscussFunding] = useState<{
    req: ApprovalRequest
    record: ProjectFundingRequest
  } | null>(null)

  // Client financial-snapshot dialog (due-diligence before approving).
  const [clientView, setClientView] = useState<{
    open: boolean
    loading: boolean
    label: string
    snapshot: ClientFinancialSnapshot | null
    error: string | null
    receiver: boolean
  }>({ open: false, loading: false, label: "", snapshot: null, error: null, receiver: false })

  const openClientSnapshot = async (userId: string, label: string) => {
    setClientView({ open: true, loading: true, label, snapshot: null, error: null, receiver: false })
    const res = await getClientFinancialSnapshotAdmin(ADMIN_PASSCODE, userId)
    if (res.ok) {
      setClientView({ open: true, loading: false, label, snapshot: res.snapshot, error: null, receiver: false })
    } else {
      setClientView({ open: true, loading: false, label, snapshot: null, error: res.error, receiver: false })
    }
  }

  // For an OUTGOING PAYMENT, "View client & funds" must show the RECEIVER
  // (beneficiary), not the sender. Resolve the beneficiary IBAN to the platform
  // customer who owns that bank account and show THEIR funds.
  const openPaymentRecipientSnapshot = async (req: ApprovalRequest) => {
    const record = (req.payload?.record ?? {}) as { beneficiary?: string }
    const beneficiary = record.beneficiary || req.title || "Receiver"
    const label = `Receiver — ${beneficiary}`
    setClientView({ open: true, loading: true, label, snapshot: null, error: null, receiver: true })
    const res = await getPaymentRecipientSnapshotAdmin(ADMIN_PASSCODE, req.id)
    if (res.ok) {
      setClientView({ open: true, loading: false, label: res.recipientLabel ?? label, snapshot: res.snapshot, error: null, receiver: true })
    } else {
      setClientView({ open: true, loading: false, label, snapshot: null, error: res.error, receiver: true })
    }
  }

  const [clients, setClients] = useState<SelectableClient[]>([])
  useEffect(() => {
    listSelectableClients(ADMIN_PASSCODE)
      .then(setClients)
      .catch(() => setClients([]))
  }, [])

  const clientLabel = useMemo(() => {
    const map = new Map<string, string>()
    for (const c of clients) {
      map.set(c.id, `${c.fullName}${c.company ? ` · ${c.company}` : ""}`)
    }
    return (userId: string) => map.get(userId) ?? userId
  }, [clients])

  // Private Investment Agreement — the admin sets the equity-contribution split
  // (upfront cash commitment + required equity asset), each as a % of the total
  // equity OR as a fixed amount for special client conditions, BEFORE generating
  // the contract. The PDF is pre-filled with the applicant's data and both
  // parties' signature blocks and opens in the shared in-app viewer.
  const { show: showPdf } = usePdfViewer()
  const [agTarget, setAgTarget] = useState<{ req: ApprovalRequest; rec: ProjectFundingRequest } | null>(null)
  const [agUpfrontMode, setAgUpfrontMode] = useState<"pct" | "amount">("pct")
  const [agUpfrontValue, setAgUpfrontValue] = useState("")
  const [agAssetMode, setAgAssetMode] = useState<"pct" | "amount">("pct")
  const [agAssetValue, setAgAssetValue] = useState("")

  const openInvestmentAgreement = (req: ApprovalRequest, rec: ProjectFundingRequest) => {
    // If the admin has already negotiated + generated an agreement for this
    // request, restore EXACTLY what was entered last time (persisted onto the
    // record) so reopening never loses the terms.
    const saved = rec as unknown as {
      agreementUpfrontMode?: "pct" | "amount"
      agreementUpfrontValue?: string
      agreementAssetMode?: "pct" | "amount"
      agreementAssetValue?: string
    }
    if (saved.agreementUpfrontValue !== undefined || saved.agreementAssetValue !== undefined) {
      setAgUpfrontMode(saved.agreementUpfrontMode === "amount" ? "amount" : "pct")
      setAgUpfrontValue(saved.agreementUpfrontValue ?? "")
      setAgAssetMode(saved.agreementAssetMode === "amount" ? "amount" : "pct")
      setAgAssetValue(saved.agreementAssetValue ?? "")
      setAgTarget({ req, rec })
      return
    }
    const facility = Number(rec.facility) || 0
    const total = Number(rec.totalEquity) || 0
    // Percentages are of the asked contract (facility) amount, e.g. 5% of USD 3.8M.
    const base = facility > 0 ? facility : total
    const upfront0 = Number(rec.cashCommitment ?? rec.cashCommitmentMin) || 0
    const upPct0 = base > 0 && upfront0 > 0 ? +((upfront0 / base) * 100).toFixed(2) : 0
    const eqPct = base > 0 ? +((total / base) * 100).toFixed(2) : 0
    setAgUpfrontMode("pct")
    setAgUpfrontValue(upPct0 > 0 ? String(upPct0) : "")
    setAgAssetMode("pct")
    setAgAssetValue(eqPct > 0 ? String(Math.max(0, +(eqPct - upPct0).toFixed(2))) : "")
    setAgTarget({ req, rec })
  }

  const generateAgreement = async () => {
    if (!agTarget) return
    const { req, rec } = agTarget
    const total = Number(rec.totalEquity) || 0
    const currency = rec.currency || req.currency || "USD"
    const facility = Number(rec.facility) || 0
    // Percentages entered by the admin are of the asked contract (facility) amount,
    // e.g. 5% of a USD 3,800,000 facility = USD 190,000.
    const pctBase = facility > 0 ? facility : total
    // Either portion may be 0 (a blank field counts as 0) — but not both.
    const upRaw = Number.parseFloat(agUpfrontValue)
    const asRaw = Number.parseFloat(agAssetValue)
    const upNum = Number.isFinite(upRaw) ? upRaw : 0
    const asNum = Number.isFinite(asRaw) ? asRaw : 0
    if (upNum < 0 || asNum < 0 || upNum + asNum <= 0) {
      toast.error("Enter the equity split — either portion may be 0, but not both.")
      return
    }
    const upfrontAmount = agUpfrontMode === "amount" ? upNum : (upNum / 100) * pctBase
    const upfrontPct = agUpfrontMode === "amount" ? null : upNum
    const remainingAmount = agAssetMode === "amount" ? asNum : (asNum / 100) * pctBase
    const remainingPct = agAssetMode === "amount" ? null : asNum

    // The Total Equity required by the contract is resized to exactly the portions
    // the admin set: upfront cash + equity asset. So if the equity asset is left
    // empty, only the upfront cash equity is assumed as the total equity, and its
    // % of the facility is recomputed accordingly (rather than the original 190k).
    const effectiveEquityAmount = upfrontAmount + remainingAmount
    const effectiveEquityPct = pctBase > 0 ? effectiveEquityAmount / pctBase : 0

    const loan = isLoanFacility(rec.facilityType)
    const roiLabel =
      loan && rec.annualRate
        ? `${(rec.annualRate * 100).toFixed(2)}% per annum`
        : "1.80% per annum (fixed institutional cost of capital)"
    const tenorLabel = loan && rec.tenorMonths ? formatTenor(rec.tenorMonths) : "Up to 15 years"
    const label = clientLabel(req.userId)
    const clientCompany = rec.ownerCompany || (label.includes(" · ") ? label.split(" · ")[1] : "") || ""
    const clientContact = rec.ownerName || (label.includes(" · ") ? label.split(" · ")[0] : label)
    const clientName = clientCompany || clientContact
    showPdf(
      generateInvestmentAgreementPdf({
        investorName: "MCC Holding S.A.",
        investorAddress: "Viale Stefano Franscini 3, 6900 Lugano, Switzerland",
        investorRegNo: "CHE-110.027.662",
        investorOperativeAddress: "Rue du Rhône 14, 1204 Geneva, Switzerland",
        investorSignatory: "André Koller",
        investorTitle: "Chief Executive Officer",
        clientName,
        clientJurisdiction: rec.jurisdiction || "",
        clientAddress: "",
        clientContact,
        clientTitle: "",
        clientCompany,
        clientEmail: rec.ownerEmail || "",
        projectName: rec.projectName || req.title || "",
        sector: rec.sector || "",
        currency,
        investmentAmount: facility,
        equityPct: effectiveEquityPct,
        equityAmount: effectiveEquityAmount,
        rangeMin: 0,
        rangeMax: 0,
        upfrontPct,
        upfrontAmount,
        remainingPct,
        remainingAmount,
        fundingEntity: "MCC Holding SA",
        roiLabel,
        tenorLabel,
        annualRate: loan && rec.annualRate ? rec.annualRate : 0.018,
        tenorYears: loan && rec.tenorMonths ? rec.tenorMonths / 12 : 15,
        governingLaw: "Swiss law",
        dueDiligenceBody: "JURIS TREUHAND AG, Zurich",
      }),
    )
    // BIND the negotiated terms to the request so that (a) reopening the dialog
    // restores exactly what was entered, and (b) these are the equity conditions
    // that apply on Approve. `effectiveRate` is stored as a FRACTION (0.05 = 5%),
    // consistent with how the record's rate is treated everywhere. This does NOT
    // change the facility principal disbursed on approval (driven by rec.facility)
    // or the loan arrangement fee (facility + collateral) — only the equity terms.
    try {
      const res = await adminUpdateApprovalRecord(ADMIN_PASSCODE, req.id, {
        totalEquity: effectiveEquityAmount,
        effectiveRate: effectiveEquityPct,
        cashCommitment: upfrontAmount,
        agreementUpfrontMode: agUpfrontMode,
        agreementUpfrontValue: agUpfrontValue,
        agreementAssetMode: agAssetMode,
        agreementAssetValue: agAssetValue,
        agreementGeneratedAt: new Date().toISOString(),
      })
      if (res.ok) {
        await mutate()
        toast.success("Agreement terms saved — these are the conditions that apply on approval.")
      } else {
        toast.error(res.error || "The agreement was generated but its terms could not be saved.")
      }
    } catch {
      toast.error("The agreement was generated but its terms could not be saved. Please try again.")
    }
    setAgTarget(null)
  }

  // Lowercased searchable text per client (name + company + email + id) so the
  // free-text customer search can match on any of them.
  const clientSearchText = useMemo(() => {
    const map = new Map<string, string>()
    for (const c of clients) {
      map.set(c.id, `${c.fullName} ${c.company ?? ""} ${c.email ?? ""} ${c.id}`.toLowerCase())
    }
    return map
  }, [clients])

  const {
    data: requests = [],
    isLoading,
    mutate,
  } = useSWR(
    ["admin-approvals", statusFilter, kindFilter, clientFilter],
    async () => {
      const res = await adminListApprovals(ADMIN_PASSCODE, {
        status: statusFilter === "all" ? undefined : statusFilter,
        kind: kindFilter === "all" ? undefined : kindFilter,
        userId: clientFilter === "all" ? undefined : clientFilter,
      })
      return res.ok ? res.requests : []
    },
    { refreshInterval: 20000 },
  )

  // Distinct customers derived from the loaded requests AND the active roster, so
  // the typeahead can resolve a customer by name/company/email even when they are
  // outside the active roster (staff/compliance, non-active, or a sub/joint whose
  // approval is filed under another id).
  const customerOptions = useMemo(() => {
    const map = new Map<string, { userId: string; name: string; company: string; email: string }>()
    const put = (userId: string, name?: string | null, company?: string | null, email?: string | null) => {
      if (!userId) return
      const existing = map.get(userId)
      map.set(userId, {
        userId,
        name: (name || existing?.name || "").trim(),
        company: (company || existing?.company || "").trim(),
        email: (email || existing?.email || "").trim(),
      })
    }
    for (const c of clients) put(c.id, c.fullName, c.company, c.email)
    for (const r of requests) {
      const rec = (r.payload?.record ?? {}) as { ownerName?: string; ownerCompany?: string; ownerEmail?: string }
      put(r.userId, rec.ownerName, rec.ownerCompany, rec.ownerEmail)
    }
    return Array.from(map.values())
  }, [clients, requests])

  // Live typeahead matches: every whitespace token must appear in the customer's
  // name/company/email/id, so "michael trade" or "kane global" resolve as you type.
  const customerSuggestions = useMemo(() => {
    const q = clientSearch.trim().toLowerCase()
    if (!q || selectedCustomerId) return []
    const tokens = q.split(/\s+/).filter(Boolean)
    return customerOptions
      .filter((o) => {
        const hay = `${o.name} ${o.company} ${o.email} ${o.userId}`.toLowerCase()
        return tokens.every((tok) => hay.includes(tok))
      })
      .slice(0, 8)
  }, [clientSearch, customerOptions, selectedCustomerId])

  // Client-side date + customer-search filtering keeps the query path simple
  // while still meeting the "filter by date" and "search by customer" requirements.
  const filtered = useMemo(() => {
    const q = clientSearch.trim().toLowerCase()
    return requests.filter((r) => {
      const t = new Date(r.createdAt).getTime()
      if (fromDate) {
        const from = new Date(fromDate).getTime()
        if (t < from) return false
      }
      if (toDate) {
        // include the whole "to" day
        const to = new Date(toDate).getTime() + 24 * 60 * 60 * 1000
        if (t >= to) return false
      }
      if (selectedCustomerId) {
        // A customer was picked from the typeahead — lock to that exact account.
        if (r.userId !== selectedCustomerId) return false
      } else if (q) {
        // Resolve the customer from EVERY identity source, not just the active
        // client roster: the request's own embedded owner fields (name, company,
        // email), the beneficiary, the resolved label, and the raw userId. This
        // lets a search resolve a customer even when they aren't in the active
        // roster (staff/compliance accounts, non-active status, or a sub/joint
        // whose approval is filed under another id) or before the roster loads.
        const rec = (r.payload?.record ?? {}) as {
          ownerName?: string
          ownerCompany?: string
          ownerEmail?: string
          beneficiary?: string
        }
        const hay = `${clientSearchText.get(r.userId) ?? ""} ${clientLabel(r.userId)} ${r.userId} ${rec.ownerName ?? ""} ${rec.ownerCompany ?? ""} ${rec.ownerEmail ?? ""} ${rec.beneficiary ?? ""} ${r.title ?? ""}`.toLowerCase()
        // Every whitespace-separated token must match, so partial multi-word
        // queries ("michael trade", "kane global") still resolve the customer.
        if (!q.split(/\s+/).filter(Boolean).every((tok) => hay.includes(tok))) return false
      }
      return true
    })
  }, [requests, fromDate, toDate, clientSearch, clientSearchText, clientLabel, selectedCustomerId])

  const pendingInView = filtered.filter((r) => r.status === "pending")
  const allPendingSelected = pendingInView.length > 0 && pendingInView.every((r) => selected.has(r.id))

  const toggleAll = () => {
    setSelected((prev) => {
      if (allPendingSelected) return new Set()
      return new Set(pendingInView.map((r) => r.id))
    })
  }

  const toggleOne = (id: string) => {
    setSelected((prev) => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }

  const approveOne = async (id: string) => {
    setActing(true)
    const res = await adminDecideApproval(ADMIN_PASSCODE, id, "approved")
    setActing(false)
    if (!res.ok) {
      toast.error(res.error)
      return
    }
    toast.success("Request approved.")
    setSelected((prev) => {
      const next = new Set(prev)
      next.delete(id)
      return next
    })
    mutate()
  }

  // --- Card issuance: the admin must enter the physical/virtual card number,
  // expiry and CVV before a card request can be approved. -------------------
  const [cardApproveTarget, setCardApproveTarget] = useState<ApprovalRequest | null>(null)
  const [cardNumber, setCardNumber] = useState("")
  const [cardExpiry, setCardExpiry] = useState("")
  const [cardCvv, setCardCvv] = useState("")
  const [cardBusy, setCardBusy] = useState(false)

  const formatCardNumber = (raw: string) =>
    raw
      .replace(/\D/g, "")
      .slice(0, 19)
      .replace(/(.{4})/g, "$1 ")
      .trim()
  const formatExpiry = (raw: string) => {
    const d = raw.replace(/\D/g, "").slice(0, 4)
    return d.length <= 2 ? d : `${d.slice(0, 2)}/${d.slice(2)}`
  }

  const openCardApprove = (req: ApprovalRequest) => {
    const existing = (req.payload as { card?: Record<string, unknown> } | undefined)?.card ?? {}
    setCardNumber(existing.number ? formatCardNumber(String(existing.number)) : "")
    setCardExpiry(existing.expiry ? String(existing.expiry) : "")
    setCardCvv(existing.cvv ? String(existing.cvv) : "")
    setCardApproveTarget(req)
  }

  const cardDigits = cardNumber.replace(/\s/g, "")
  const cardExpiryOk = /^(0[1-9]|1[0-2])\/\d{2}$/.test(cardExpiry)
  const cardNumberOk = cardDigits.length >= 15 && cardDigits.length <= 19
  const cardCvvOk = /^\d{3,4}$/.test(cardCvv)
  const cardFormValid = cardNumberOk && cardExpiryOk && cardCvvOk

  const submitCardApprove = async () => {
    if (!cardApproveTarget || !cardFormValid) return
    setCardBusy(true)
    const existing = (cardApproveTarget.payload as { card?: Record<string, unknown> } | undefined)?.card ?? {}
    const finalCard = {
      ...existing,
      number: cardDigits,
      last4: cardDigits.slice(-4),
      expiry: cardExpiry,
      cvv: cardCvv,
    }
    const res = await adminDecideCardRequest(ADMIN_PASSCODE, cardApproveTarget.id, "approved", finalCard)
    setCardBusy(false)
    if (!res.ok) {
      toast.error(res.error)
      return
    }
    toast.success("Card approved and issued.")
    setSelected((prev) => {
      const next = new Set(prev)
      next.delete(cardApproveTarget.id)
      return next
    })
    setCardApproveTarget(null)
    mutate()
  }

  const openReject = (id: string) => {
    setRejectReason("")
    setRejectTarget({ id, bulk: false })
  }

  // PPI negotiation dialog (leverage). The admin agrees a lower PPI premium; the
  // exceeded amount is refunded to the client's Master Account immediately.
  const [ppiTarget, setPpiTarget] = useState<{
    id: string
    label: string
    currency: string
    original: number
    negotiated: number | null
  } | null>(null)
  const [ppiValue, setPpiValue] = useState("")
  const [ppiNote, setPpiNote] = useState("")

  const openPpiNegotiate = (req: ApprovalRequest, info: NonNullable<ReturnType<typeof leveragePpiInfo>>) => {
    setPpiValue((info.negotiated ?? info.original).toFixed(2))
    setPpiNote("")
    setPpiTarget({
      id: req.id,
      label: req.title,
      currency: info.currency,
      original: info.original,
      negotiated: info.negotiated,
    })
  }

  const confirmPpiNegotiate = async () => {
    if (!ppiTarget) return
    const newPpi = Number(ppiValue)
    if (!Number.isFinite(newPpi) || newPpi < 0) {
      toast.error("Enter a valid negotiated PPI amount.")
      return
    }
    if (newPpi > ppiTarget.original + 0.01) {
      toast.error(`The negotiated PPI cannot exceed the ${formatMoney2(ppiTarget.original, ppiTarget.currency)} originally charged.`)
      return
    }
    setActing(true)
    const res = await adminAdjustLeveragePpi(ADMIN_PASSCODE, ppiTarget.id, newPpi, ppiNote.trim() || undefined)
    setActing(false)
    if (!res.ok) {
      toast.error(res.error)
      return
    }
    const refund = Math.round((ppiTarget.original - newPpi + Number.EPSILON) * 100) / 100
    toast.success(
      `PPI set to ${formatMoney2(newPpi, ppiTarget.currency)}. ${formatMoney2(refund, ppiTarget.currency)} refunded to the client's Master Account.`,
    )
    setPpiTarget(null)
    mutate()
  }

  // Top-up request dialog. When the client can't yet cover the PPI + charges,
  // the admin asks them to top up their Master Account with a specific amount
  // (prefilled with the total charges for a leverage line) to close the deal.
  const [topUpTarget, setTopUpTarget] = useState<{ id: string; label: string; currency: string } | null>(null)
  const [topUpValue, setTopUpValue] = useState("")
  const [topUpNote, setTopUpNote] = useState("")

  const openTopUp = (req: ApprovalRequest) => {
    const rec = ((req.payload as { record?: Record<string, unknown> } | undefined)?.record ?? {}) as Record<
      string,
      unknown
    >
    const currency = String(rec.currency || req.currency || "EUR")
    // Prefill with the total leverage charges (audit + PPI) — the amount the
    // client needs to fit — when this is a leverage line; blank otherwise.
    let suggested = ""
    if (req.kind === "leverage") {
      const total = leverageApplicationCharges(Number(rec.equity), Number(rec.leverageRatio), readStampedTrustScore(rec), readStampedPpiParams(rec)).total
      if (total > 0) suggested = total.toFixed(2)
    }
    setTopUpValue(suggested)
    setTopUpNote("")
    setTopUpTarget({ id: req.id, label: req.title, currency })
  }

  const confirmTopUp = async () => {
    if (!topUpTarget) return
    const amount = Number(topUpValue.replace(/,/g, ""))
    if (!Number.isFinite(amount) || amount <= 0) {
      toast.error("Enter a valid top-up amount.")
      return
    }
    setActing(true)
    const res = await adminRequestAccountTopUp(
      ADMIN_PASSCODE,
      topUpTarget.id,
      amount,
      topUpTarget.currency,
      topUpNote.trim() || undefined,
    )
    setActing(false)
    if (!res.ok) {
      toast.error(res.error)
      return
    }
    toast.success(`Top-up request sent — asked the client for ${formatMoney2(amount, topUpTarget.currency)}.`)
    setTopUpTarget(null)
  }

  // Credit (authorize) a top-up the client has funded. Confirms via a dialog
  // prefilled with the requested amount; crediting posts to the client's Master
  // Account and marks the marker done, after which the admin approves the deal.
  const [creditTopUpTarget, setCreditTopUpTarget] = useState<{
    id: string
    label: string
    amount: number
    currency: string
    declared: boolean
  } | null>(null)
  const [creditTopUpValue, setCreditTopUpValue] = useState("")
  const [creditTopUpNote, setCreditTopUpNote] = useState("")

  const openCreditTopUp = (
    req: ApprovalRequest,
    info: { amount: number; currency: string; declared: boolean },
  ) => {
    setCreditTopUpValue(info.amount ? info.amount.toFixed(2) : "")
    setCreditTopUpNote("")
    setCreditTopUpTarget({ id: req.id, label: req.title, amount: info.amount, currency: info.currency, declared: info.declared })
  }

  const confirmCreditTopUp = async () => {
    if (!creditTopUpTarget) return
    const amount = Number(creditTopUpValue.replace(/,/g, ""))
    if (!Number.isFinite(amount) || amount <= 0) {
      toast.error("Enter a valid amount to credit.")
      return
    }
    setActing(true)
    const res = await adminCreditTopUp(ADMIN_PASSCODE, creditTopUpTarget.id, amount, creditTopUpNote.trim() || undefined)
    setActing(false)
    if (!res.ok) {
      toast.error(res.error)
      return
    }
    toast.success(`Top-up credited — ${formatMoney2(res.credited, res.currency)} added to the client's Master Account.`)
    setCreditTopUpTarget(null)
    await mutate()
  }

  // STEP 1 of the two-step leverage flow: charge the audit + PPI fees now. The
  // line stays pending; the admin then executes it via Approve (gated on this).
  const [chargingId, setChargingId] = useState<string | null>(null)
  const handleChargeFees = async (req: ApprovalRequest) => {
    setChargingId(req.id)
    try {
      const res = await adminChargeLeverageFees(ADMIN_PASSCODE, req.id)
      if (!res.ok) {
        toast.error(res.error)
        return
      }
      toast.success(`Fees charged — ${formatMoney2(res.charged, res.currency)} debited. You can now execute the line.`)
      await mutate()
    } finally {
      setChargingId(null)
    }
  }

  // Reserve negotiation dialog (monetization). The admin agrees a lower blocked
  // reserve; the exceeded amount is released back to the client's available
  // balance immediately, and only the agreed reserve stays blocked.
  const [resTarget, setResTarget] = useState<{
    id: string
    label: string
    currency: string
    original: number
    negotiated: number | null
  } | null>(null)
  const [resValue, setResValue] = useState("")
  const [resNote, setResNote] = useState("")

  const openResNegotiate = (req: ApprovalRequest, info: NonNullable<ReturnType<typeof monetizationReserveInfo>>) => {
    setResValue((info.negotiated ?? info.original).toFixed(2))
    setResNote("")
    setResTarget({
      id: req.id,
      label: req.title,
      currency: info.currency,
      original: info.original,
      negotiated: info.negotiated,
    })
  }

  const confirmResNegotiate = async () => {
    if (!resTarget) return
    const newRes = Number(resValue)
    if (!Number.isFinite(newRes) || newRes < 0) {
      toast.error("Enter a valid negotiated reserve amount.")
      return
    }
    if (newRes > resTarget.original + 0.01) {
      toast.error(`The negotiated reserve cannot exceed the ${formatMoney2(resTarget.original, resTarget.currency)} originally blocked.`)
      return
    }
    setActing(true)
    const res = await adminAdjustMonetizationReserve(ADMIN_PASSCODE, resTarget.id, newRes, resNote.trim() || undefined)
    setActing(false)
    if (!res.ok) {
      toast.error(res.error)
      return
    }
    const released = Math.round((resTarget.original - newRes + Number.EPSILON) * 100) / 100
    toast.success(
      `Reserve set to ${formatMoney2(newRes, resTarget.currency)}. ${formatMoney2(released, resTarget.currency)} released to the client's available balance.`,
    )
    setResTarget(null)
    mutate()
  }

  // Commodity deal price negotiation. The admin sets the full price structure —
  // gross & net unit price (per MT/BBL), CIF/FOB, and optional freight / PPI /
  // Lloyds cost lines. Buyer pays gross in full; the gross→net discount is split
  // 50/50 buyer/seller. Applies immediately: reserved funds track the new total
  // and the client is notified.
  const [dealTarget, setDealTarget] = useState<{
    id: string
    label: string
    currency: string
    unit: "MT" | "bbl"
    qty: number
  } | null>(null)
  const [dealGross, setDealGross] = useState("")
  const [dealNet, setDealNet] = useState("")
  const [dealTerm, setDealTerm] = useState<"FOB" | "CIF">("FOB")
  const [dealFreight, setDealFreight] = useState("")
  const [dealPpi, setDealPpi] = useState("")
  const [dealLloyds, setDealLloyds] = useState("")
  const [dealNote, setDealNote] = useState("")

  const openDealNegotiate = (req: ApprovalRequest, info: NonNullable<ReturnType<typeof commodityDealInfo>>) => {
    setDealGross(info.grossUnitPrice > 0 ? String(info.grossUnitPrice) : "")
    setDealNet(info.netUnitPrice > 0 ? String(info.netUnitPrice) : "")
    setDealTerm(info.tradeStructure)
    setDealFreight(info.freightPerUnit > 0 ? String(info.freightPerUnit) : "")
    setDealPpi(info.ppiPerUnit > 0 ? String(info.ppiPerUnit) : "")
    setDealLloyds(info.lloydsPerUnit > 0 ? String(info.lloydsPerUnit) : "")
    setDealNote("")
    setDealTarget({ id: req.id, label: req.title, currency: info.currency, unit: info.unit, qty: info.qty })
  }

  // Live preview of the negotiated economics from the dialog inputs.
  const dealPreview = useMemo(() => {
    if (!dealTarget) return null
    const r2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100
    const gross = Number(dealGross) || 0
    const net = Number(dealNet) || 0
    const freight = Math.max(0, Number(dealFreight) || 0)
    const ppi = Math.max(0, Number(dealPpi) || 0)
    const lloyds = Math.max(0, Number(dealLloyds) || 0)
    const costPerUnit = r2(freight + ppi + lloyds)
    const reservedTotal = r2((gross + costPerUnit) * dealTarget.qty)
    const discountTotal = r2((gross - net) * dealTarget.qty)
    const buyerShare = r2(discountTotal / 2)
    const sellerShare = r2(discountTotal - buyerShare)
    return { gross, net, freight, ppi, lloyds, costPerUnit, reservedTotal, discountTotal, buyerShare, sellerShare }
  }, [dealTarget, dealGross, dealNet, dealFreight, dealPpi, dealLloyds])

  const confirmDealNegotiate = async () => {
    if (!dealTarget || !dealPreview) return
    if (!(dealPreview.gross > 0)) {
      toast.error("Enter a valid gross unit price.")
      return
    }
    if (dealPreview.net < 0 || dealPreview.net > dealPreview.gross) {
      toast.error("The net unit price must be between 0 and the gross price.")
      return
    }
    setActing(true)
    const res = await adminNegotiateCommodityDeal(ADMIN_PASSCODE, dealTarget.id, {
      grossUnitPrice: dealPreview.gross,
      netUnitPrice: dealPreview.net,
      tradeStructure: dealTerm,
      freightPerUnit: dealPreview.freight,
      ppiPerUnit: dealPreview.ppi,
      lloydsPerUnit: dealPreview.lloyds,
      note: dealNote.trim() || undefined,
    })
    setActing(false)
    if (!res.ok) {
      toast.error(res.error)
      return
    }
    toast.success(
      `${dealTerm} price agreed — reserved ${formatMoney2(dealPreview.reservedTotal, dealTarget.currency)}. The client has been notified.`,
    )
    setDealTarget(null)
    mutate()
  }

  // Yield / PPP early-termination dialog. The client requested to resign and
  // proposed an exit cost; the admin agrees the FINAL exit cost (defaults to the
  // client's proposal) then confirms, which settles and terminates the program.
  const [termTarget, setTermTarget] = useState<{
    id: string
    label: string
    currency: string
    principal: number
    proposed: number
    suggested: number
    reason: string | null
  } | null>(null)
  const [termValue, setTermValue] = useState("")
  const [termNote, setTermNote] = useState("")
  // Optional cashback % the admin applies to the STANDARD exit cost; it simply
  // drives the final agreed cost field (which the server charges) so the
  // negotiated flow stays authoritative.
  const [termCashback, setTermCashback] = useState("")

  const openTermConfirm = (req: ApprovalRequest, info: NonNullable<ReturnType<typeof pppTerminationInfo>>) => {
    setTermValue(info.proposed.toFixed(2))
    setTermNote("")
    setTermCashback("")
    setTermTarget({
      id: req.id,
      label: req.title,
      currency: info.currency,
      principal: info.principal,
      proposed: info.proposed,
      suggested: info.suggested,
      reason: info.reason,
    })
  }

  const confirmTermination = async () => {
    if (!termTarget) return
    const finalCost = Number(termValue)
    if (!Number.isFinite(finalCost) || finalCost < 0) {
      toast.error("Enter a valid agreed exit cost.")
      return
    }
    setActing(true)
    const res = await adminConfirmYieldTermination(ADMIN_PASSCODE, termTarget.id, {
      finalCost,
      note: termNote.trim() || undefined,
    })
    setActing(false)
    if (!res.ok) {
      toast.error(res.error)
      return
    }
    toast.success(
      `Program terminated. Agreed exit cost ${formatMoney2(res.exitCost ?? finalCost, res.currency ?? termTarget.currency)} charged; the client keeps earned ROI.`,
    )
    setTermTarget(null)
    mutate()
  }

  // Open (or continue) the negotiation with the AES applicant. For a pending
  // application not yet discussed, this stamps discussionOpenedAt server-side and
  // notifies the applicant, then opens the inline Bankeka thread.
  const openFundingDiscuss = async (req: ApprovalRequest, record: ProjectFundingRequest) => {
    setDiscussFunding({ req, record })
    if (req.status === "pending" && !record.discussionOpenedAt) {
      const res = await openProjectFinanceDiscussionAdmin({ passcode: ADMIN_PASSCODE, approvalId: req.id })
      if (res.ok) {
        setDiscussFunding((prev) =>
          prev && prev.req.id === req.id
            ? { ...prev, record: { ...prev.record, discussionOpenedAt: new Date().toISOString() } }
            : prev,
        )
        mutate()
      } else {
        toast.error("Could not open the discussion", { description: res.error })
      }
    }
  }

  const markDelivered = async (id: string) => {
    setActing(true)
    const res = await adminMarkCommodityDelivered(ADMIN_PASSCODE, id)
    setActing(false)
    if (!res.ok) {
      toast.error(res.error)
      return
    }
    toast.success("Deal flagged delivered. It is now locked from client revocation.")
    mutate()
  }

  // Stage 3 for outgoing payments: confirm the wire reached the beneficiary. No
  // funds move (the debit posted at approval) — this only advances the payment
  // from "Approved & Initiated" to "Completed — Funds Delivered".
  const markPaymentDelivered = async (id: string) => {
    setActing(true)
    const res = await adminMarkPaymentDelivered(ADMIN_PASSCODE, id)
    setActing(false)
    if (!res.ok) {
      toast.error(res.error)
      return
    }
    toast.success("Payment confirmed delivered. The client sees it as completed.")
    mutate()
  }

  // Reverse of stage 3: the funds were NOT received. Reverts the payment to
  // "Approved & Initiated" so the admin can intervene (chase, re-confirm, or
  // recall). No funds move here.
  const markPaymentNotDelivered = async (id: string) => {
    setActing(true)
    const res = await adminMarkPaymentNotDelivered(ADMIN_PASSCODE, id)
    setActing(false)
    if (!res.ok) {
      toast.error(res.error)
      return
    }
    toast.success("Delivery reverted. The payment is back to Approved & Initiated.")
    mutate()
  }

  // Reverse a recorded beneficiary-bank return: rolls back the refund credit and
  // the return charges, putting the payment back to Approved & Initiated so it
  // can be re-sent / delivered / returned again.
  const undoPaymentReturn = async (id: string) => {
    setActing(true)
    const res = await adminUndoPaymentReturn(ADMIN_PASSCODE, id)
    setActing(false)
    if (!res.ok) {
      toast.error(res.error)
      return
    }
    toast.success("Return reversed. The payment is back to Approved & Initiated.")
    mutate()
  }

  // Beneficiary bank rejected the credit and RETURNED the funds. Credits the
  // amount back to the sender's Master Account and lets the admin generate the
  // MT103 return-of-funds printout.
  const openDiscussPayment = async (req: ApprovalRequest) => {
    const rec = (req.payload?.record ?? {}) as Record<string, unknown>
    const initiator = (rec.clientName as string) || (rec.accountHolder as string) || "the client"
    setDiscussTarget({ id: req.id, title: req.title, initiator })
    setDiscussMembers([])
    setDiscussRecipient("")
    setDiscussNote("")
    setDiscussLoading(true)
    const res = await listPaymentApproversAdmin(ADMIN_PASSCODE, req.id)
    setDiscussLoading(false)
    if (!res.ok) {
      toast.error(res.error)
      return
    }
    setDiscussTarget({ id: req.id, title: req.title, initiator: res.initiatorName })
    setDiscussMembers(res.members)
    if (res.members.length === 1) setDiscussRecipient(res.members[0].id)
  }

  const confirmDiscussPayment = async () => {
    if (!discussTarget || !discussRecipient) return
    setDiscussSending(true)
    const res = await discussPaymentWithMemberAdmin(
      ADMIN_PASSCODE,
      discussTarget.id,
      discussRecipient,
      discussNote.trim() || undefined,
    )
    setDiscussSending(false)
    if (!res.ok) {
      toast.error(res.error)
      return
    }
    toast.success("Discussion opened — the message was sent via Bankeka.")
    setDiscussTarget(null)
    setDiscussMembers([])
    setDiscussRecipient("")
    setDiscussNote("")
    mutate()
  }

  // The interbank return leg (:32A:) is ALWAYS the principal the beneficiary bank
  // actually received — never principal + the platform fee. Prefer the stored
  // principal (payload.record.amount); if it's ever missing, derive it as
  // total − fee; only as a last resort fall back to the total.
  const returnPrincipalAmount = (
    rec: Record<string, unknown>,
    approvalAmount?: number | null,
  ): number => {
    const principal = Number(rec.amount)
    if (Number.isFinite(principal) && principal > 0) return principal
    const total = Number(rec.total ?? approvalAmount)
    const fee = Number(rec.fee)
    if (Number.isFinite(total) && Number.isFinite(fee) && total - fee > 0) return total - fee
    return Number.isFinite(total) && total > 0 ? total : 0
  }

  const confirmReturnPayment = async () => {
    if (!returnTarget) return
    const isRecall = returnMode === "recall"
    const reasons = isRecall ? PAYMENT_RECALL_REASONS : PAYMENT_RETURN_REASONS
    const reason = reasons.find((r) => r.code === returnReasonCode)
    if (!reason) {
      toast.error(isRecall ? "Select a recall reason." : "Select a return reason.")
      return
    }
    setActing(true)
    const res = await adminReturnPaymentFromReceiver(
      ADMIN_PASSCODE,
      returnTarget.id,
      reason.code,
      reason.label,
      returnNote.trim() || undefined,
      isRecall ? { recall: true, chargeFees: recallChargeFees } : undefined,
    )
    setActing(false)
    if (!res.ok) {
      toast.error(res.error)
      return
    }
    if (isRecall) {
      toast.success("Payment recalled. Funds credited back to the client's Master Account.")
      setReturnTarget(null)
      setReturnReasonCode("")
      setReturnNote("")
      setRecallChargeFees(false)
      mutate()
      return
    }
    // Generate the MT103 return printout for the admin to keep/forward.
    try {
      const rec = (res.request?.payload?.record ?? {}) as Record<string, unknown>
      const data = buildPaymentReturnMt103({
        id: returnTarget.id,
        beneficiaryName: (rec.beneficiary as string) ?? returnTarget.title,
        beneficiaryIban: (rec.iban as string) ?? (res.request?.payload as { iban?: string } | undefined)?.iban ?? "",
        beneficiaryBankBic: (rec.swiftCode as string) ?? (rec.swift as string) ?? "",
        beneficiaryCountry: (rec.beneficiaryCountry as string) ?? undefined,
        // :32A: is the interbank return leg — the beneficiary bank only ever received
        // the PRINCIPAL, so it returns the principal (never principal + platform fee).
        amount: returnPrincipalAmount(rec, res.request?.amount),
        currency: res.request?.currency ?? "EUR",
        reference: (rec.reference as string) ?? returnTarget.id,
        reasonCode: reason.code,
        note: returnNote.trim() || undefined,
      })
      showPdf(generateSwiftMessagePdf(data))
    } catch (err) {
      console.log("[v0] MT103 return printout failed:", (err as Error).message)
    }
    toast.success("Payment returned. Funds credited back to the client's Master Account.")
    setReturnTarget(null)
    setReturnReasonCode("")
    setReturnNote("")
    mutate()
  }

  // Re-generate the MT103 return-of-funds printout for an already-returned payment,
  // so the administrator can download it again at any time from the stored payload.
  const downloadReturnMt103 = (req: ApprovalRequest) => {
    try {
      const payload = (req.payload ?? {}) as Record<string, unknown>
      const rec = (payload.record ?? {}) as Record<string, unknown>
      const reasonCode =
        (payload.returnReasonCode as string) ?? (rec.returnReasonCode as string) ?? "OTHER"
      const note = (payload.returnNote as string) ?? (rec.returnNote as string) ?? undefined
      const data = buildPaymentReturnMt103({
        id: req.id,
        beneficiaryName: (rec.beneficiary as string) ?? req.title,
        beneficiaryIban: (rec.iban as string) ?? (payload.iban as string) ?? "",
        beneficiaryBankBic: (rec.swiftCode as string) ?? (rec.swift as string) ?? "",
        beneficiaryCountry: (rec.beneficiaryCountry as string) ?? undefined,
        // :32A: is the principal returned by the beneficiary bank (excludes the platform fee).
        amount: returnPrincipalAmount(rec, req.amount),
        currency: req.currency ?? "EUR",
        reference: (rec.reference as string) ?? req.id,
        reasonCode,
        note,
      })
      showPdf(generateSwiftMessagePdf(data))
    } catch (err) {
      console.log("[v0] MT103 re-download failed:", (err as Error).message)
      toast.error("Could not generate the MT103 printout.")
    }
  }

  const confirmRevoke = async () => {
    if (!revokeTarget) return
    setActing(true)
    const res = await adminRevokeCommodityDeal(ADMIN_PASSCODE, revokeTarget.id, revokeReason)
    setActing(false)
    if (!res.ok) {
      toast.error(res.error)
      return
    }
    toast.success("Deal revoked. The reserved funds have been released back to the client's balance.")
    setRevokeTarget(null)
    setRevokeReason("")
    mutate()
  }

  // Suspend / freeze / resume any client's commodity deal. `hold=null` resumes.
  const setHold = async (id: string, hold: DealHoldState | null) => {
    setActing(true)
    const res = await adminSetCommodityDealHold(ADMIN_PASSCODE, id, hold)
    setActing(false)
    if (!res.ok) {
      toast.error(res.error)
      return
    }
    toast.success(
      hold === "frozen"
        ? "Deal frozen. It is locked from all changes until unfrozen."
        : hold === "suspended"
          ? "Deal suspended. Its workflow is paused until resumed."
          : "Hold lifted. The deal is active again.",
    )
    mutate()
  }

  const confirmDelete = async () => {
    if (!deleteTarget) return
    setActing(true)
    const res = await adminDeleteCommodityDeal(ADMIN_PASSCODE, deleteTarget.id)
    setActing(false)
    if (!res.ok) {
      toast.error(res.error)
      return
    }
    toast.success("Deal deleted. Any reserved funds have been released back to the client's balance.")
    setDeleteTarget(null)
    mutate()
  }

  const openShare = (id: string, label: string, ownerId: string) => {
    setShareTarget({ id, label, ownerId })
    setShareSelected(new Set())
    setShareSearch("")
  }

  const toggleShareRecipient = (id: string) => {
    setShareSelected((prev) => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }

  const confirmShare = async () => {
    if (!shareTarget || shareSelected.size === 0) return
    setActing(true)
    const res = await adminShareCommodityDeal(ADMIN_PASSCODE, shareTarget.id, Array.from(shareSelected))
    setActing(false)
    if (!res.ok) {
      toast.error(res.error)
      return
    }
    const names = (res.sharedWith ?? []).map((r) => r.name).join(", ")
    toast.success(
      `Deal shared (read-only) with ${res.sharedWith?.length ?? 0} client${(res.sharedWith?.length ?? 0) === 1 ? "" : "s"}${names ? `: ${names}` : ""}.`,
    )
    setShareTarget(null)
    setShareSelected(new Set())
    setShareSearch("")
    mutate()
  }

  const bulkApprove = async () => {
    if (selected.size === 0) return
    // Card requests need the number/expiry/CVV entered individually — never
    // bulk-approve them. Skip any selected card and tell the admin to open it.
    const selectedCardIds = filtered.filter((r) => selected.has(r.id) && r.kind === "card").map((r) => r.id)
    const approvable = Array.from(selected).filter((id) => !selectedCardIds.includes(id))
    if (selectedCardIds.length > 0) {
      toast.info(
        `${selectedCardIds.length} card request${selectedCardIds.length === 1 ? "" : "s"} skipped — open each card to enter its number, expiry and CVV before approving.`,
      )
    }
    if (approvable.length === 0) {
      return
    }
    setActing(true)
    const res = await adminBulkDecide(ADMIN_PASSCODE, approvable, "approved")
    setActing(false)
    if (res.decided > 0) toast.success(`Approved ${res.decided} request${res.decided === 1 ? "" : "s"}.`)
    if (res.failed > 0) toast.error(`${res.failed} could not be approved.`)
    setSelected(new Set())
    mutate()
  }

  const openBulkReject = () => {
    if (selected.size === 0) return
    setRejectReason("")
    setRejectTarget({ bulk: true })
  }

  const confirmReject = async () => {
    if (!rejectReason.trim()) {
      toast.error("A reason is required to reject.")
      return
    }
    setActing(true)
    if (rejectTarget?.bulk) {
      const res = await adminBulkDecide(ADMIN_PASSCODE, Array.from(selected), "rejected", rejectReason)
      setActing(false)
      if (res.decided > 0) toast.success(`Rejected ${res.decided} request${res.decided === 1 ? "" : "s"}.`)
      if (res.failed > 0) toast.error(`${res.failed} could not be rejected.`)
      setSelected(new Set())
    } else if (rejectTarget?.id) {
      const res = await adminDecideApproval(ADMIN_PASSCODE, rejectTarget.id, "rejected", rejectReason)
      setActing(false)
      if (!res.ok) {
        toast.error(res.error)
        return
      }
      toast.success("Request rejected.")
      setSelected((prev) => {
        const next = new Set(prev)
        next.delete(rejectTarget.id!)
        return next
      })
    } else {
      setActing(false)
    }
    setRejectTarget(null)
    setRejectReason("")
    mutate()
  }

  const resetFilters = () => {
    setStatusFilter("pending")
    setKindFilter("all")
    setClientFilter("all")
    setClientSearch("")
    setFromDate("")
    setToDate("")
  }

  return (
    <Card>
      <CardHeader>
        <div className="flex items-start gap-3">
          <div className="rounded-lg bg-primary/15 p-2">
            <ClipboardList className="h-5 w-5 text-primary" />
          </div>
          <div>
            <CardTitle>Pending Approvals</CardTitle>
            <CardDescription className="text-pretty">
              Every client request awaiting a decision, across all accounts. Approve or reject here — the
              client is notified and any balance effect is applied automatically.
            </CardDescription>
          </div>
        </div>
      </CardHeader>
      <CardContent className="space-y-4">
        {/* Customer search — filter the related payments & transactions by customer */}
        <div className="space-y-1.5">
          <Label className="text-xs">Search customer</Label>
          <div className="relative">
            <Search className="pointer-events-none absolute left-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
            <Input
              value={clientSearch}
              onChange={(e) => {
                setClientSearch(e.target.value)
                setSelectedCustomerId(null)
                setShowSuggestions(true)
              }}
              onFocus={() => setShowSuggestions(true)}
              onBlur={() => setTimeout(() => setShowSuggestions(false), 150)}
              placeholder="Type a name, company or email…"
              className="h-10 pl-9"
              aria-label="Search related payments and transactions by customer"
              autoCapitalize="none"
              autoCorrect="off"
              spellCheck={false}
              autoComplete="off"
              inputMode="search"
            />
            {clientSearch && (
              <button
                type="button"
                onClick={() => {
                  setClientSearch("")
                  setSelectedCustomerId(null)
                  setShowSuggestions(false)
                }}
                aria-label="Clear customer search"
                className="absolute right-2.5 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground"
              >
                <X className="h-4 w-4" />
              </button>
            )}
            {showSuggestions && customerSuggestions.length > 0 && (
              <div className="absolute left-0 right-0 top-full z-50 mt-1 max-h-64 overflow-auto rounded-md border border-border bg-popover shadow-lg">
                {customerSuggestions.map((o) => (
                  <button
                    key={o.userId}
                    type="button"
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => {
                      setSelectedCustomerId(o.userId)
                      setClientSearch(o.name || o.company || o.email || o.userId)
                      setShowSuggestions(false)
                    }}
                    className="flex w-full flex-col items-start gap-0.5 border-b border-border/50 px-3 py-2 text-left last:border-0 hover:bg-accent focus:bg-accent focus:outline-none"
                  >
                    <span className="text-sm font-medium text-foreground">
                      {o.name || o.company || o.email || o.userId}
                    </span>
                    <span className="text-xs text-muted-foreground">
                      {[o.company, o.email].filter(Boolean).join(" · ") || o.userId}
                    </span>
                  </button>
                ))}
              </div>
            )}
          </div>
          {selectedCustomerId && (
            <p className="text-xs text-primary">Filtering by selected customer — clear to search again.</p>
          )}
        </div>

        {/* Filters */}
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-5">
          <div className="space-y-1.5">
            <Label className="text-xs">Status</Label>
            <Select value={statusFilter} onValueChange={(v) => setStatusFilter(v as ApprovalStatus | "all")}>
              <SelectTrigger className="min-h-10">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {STATUS_OPTIONS.map((o) => (
                  <SelectItem key={o.value} value={o.value}>
                    {o.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-1.5">
            <Label className="text-xs">Type</Label>
            <Select value={kindFilter} onValueChange={(v) => setKindFilter(v as ApprovalKind | "all")}>
              <SelectTrigger className="min-h-10">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All types</SelectItem>
                {APPROVAL_KINDS.map((k) => (
                  <SelectItem key={k} value={k}>
                    {KIND_LABELS[k]}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-1.5">
            <Label className="text-xs">Client</Label>
            <SearchableSelect value={clientFilter} onValueChange={setClientFilter}>
                <SelectItem value="all">All clients</SelectItem>
                {clients.map((c) => (
                  <SelectItem key={c.id} value={c.id}>
                    {c.fullName}
                    {c.company ? ` · ${c.company}` : ""}
                  </SelectItem>
                ))}
              </SearchableSelect>
          </div>
          <div className="space-y-1.5">
            <Label className="text-xs">From</Label>
            <Input type="date" value={fromDate} onChange={(e) => setFromDate(e.target.value)} className="h-10" />
          </div>
          <div className="space-y-1.5">
            <Label className="text-xs">To</Label>
            <Input type="date" value={toDate} onChange={(e) => setToDate(e.target.value)} className="h-10" />
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 text-sm text-muted-foreground">
            <Filter className="h-4 w-4" />
            {filtered.length} {filtered.length === 1 ? "request" : "requests"}
            <Button variant="ghost" size="sm" className="h-8 gap-1" onClick={resetFilters}>
              Reset
            </Button>
          </div>
          <Button variant="outline" size="sm" className="h-8 gap-1.5" onClick={() => mutate()} disabled={isLoading}>
            <RefreshCw className={`h-3.5 w-3.5 ${isLoading ? "animate-spin" : ""}`} />
            Refresh
          </Button>
        </div>

        {/* Bulk action bar */}
        {pendingInView.length > 0 && (
          <div className="flex flex-wrap items-center gap-3 rounded-lg border border-border bg-secondary/40 p-2.5">
            <label className="flex cursor-pointer items-center gap-2 text-sm">
              <Checkbox checked={allPendingSelected} onCheckedChange={toggleAll} aria-label="Select all pending" />
              Select all pending
            </label>
            <span className="text-xs text-muted-foreground">{selected.size} selected</span>
            <div className="ml-auto flex items-center gap-2">
              <Button
                size="sm"
                variant="outline"
                className="h-8 gap-1 text-emerald-600"
                disabled={selected.size === 0 || acting}
                onClick={bulkApprove}
              >
                <Check className="h-3.5 w-3.5" /> Approve selected
              </Button>
              <Button
                size="sm"
                variant="outline"
                className="h-8 gap-1 text-destructive"
                disabled={selected.size === 0 || acting}
                onClick={openBulkReject}
              >
                <X className="h-3.5 w-3.5" /> Reject selected
              </Button>
            </div>
          </div>
        )}

        {/* List */}
        {isLoading ? (
          <div className="flex items-center justify-center py-10 text-muted-foreground">
            <Loader2 className="h-5 w-5 animate-spin" />
          </div>
        ) : filtered.length === 0 ? (
          <p className="py-10 text-center text-sm text-muted-foreground">
            No requests match the current filters. You are all caught up.
          </p>
        ) : (
          <ul className="space-y-2">
            {filtered.map((req) => {
              const isPending = req.status === "pending"
              const isDelivered = req.payload?.delivered === true
              const isReturned = (req.payload as { returnedByBank?: boolean } | undefined)?.returnedByBank === true
              // AES project funding: negotiate + review documents before
              // activation. Approve is gated until a discussion is opened.
              const funding = fundingRecord(req)
              const fundingNeedsDiscussion = !!funding && !funding.discussionOpenedAt
              // Leverage PPI negotiation is available while the line is pending
              // or already approved (a special arrangement can be granted at any
              // point before/at approval).
              const ppi = leveragePpiInfo(req)
              const canNegotiatePpi = !!ppi && (req.status === "pending" || req.status === "approved")
              // Monetization reserve negotiation — release the excess of the
              // blocked equity+PPI reserve; available while pending or approved.
              const mon = monetizationReserveInfo(req)
              const canNegotiateReserve = !!mon && (req.status === "pending" || req.status === "approved")
              // Commodity price negotiation — set the final agreed total directly.
              // Available while pending or approved (not once delivered/settled).
              const deal = commodityDealInfo(req)
              const canNegotiateDeal =
                !!deal &&
                (req.status === "pending" || req.status === "approved") &&
                (req.payload as { delivered?: boolean } | undefined)?.delivered !== true
              // Two-step leverage: fees must be charged before the line can be
              // executed (credited). `needsFeeCharge` disables the execute button.
              const isLeverage = req.kind === "leverage"
              const leverageRec = ((req.payload as { record?: Record<string, unknown> } | undefined)?.record ??
                {}) as Record<string, unknown>
              const leverageFeesCharged = Boolean(leverageRec.feesChargedAt)
              const needsFeeCharge = isLeverage && !leverageFeesCharged
              const leverageCharges = isLeverage
                ? leverageApplicationCharges(
                    Number(leverageRec.equity),
                    Number(leverageRec.leverageRatio),
                    readStampedTrustScore(leverageRec),
                    readStampedPpiParams(leverageRec),
                  )
                : null
              const leverageFeeCurrency = String(leverageRec.currency || req.currency || "EUR")
              // An open top-up the admin asked the client to fund (not yet
              // credited). `declared` = the client tapped "I've sent the funds".
              const topUp = (() => {
                const t = (req.payload as { topUpRequest?: Record<string, unknown> } | undefined)?.topUpRequest
                if (!t || t.creditedAt) return null
                const amount = Number(t.amount)
                if (!Number.isFinite(amount) || amount <= 0) return null
                return {
                  amount,
                  currency: String(t.currency || req.currency || "EUR"),
                  declared: Boolean(t.declaredAt),
                  reference: String(t.reference || ""),
                }
              })()
              // Yield / PPP early-termination request — present only on an approved
              // program whose client asked to resign. The admin negotiates the exit
              // cost and confirms, which terminates the program.
              const term = pppTerminationInfo(req)
              // A shared read-only copy is a recipient-owned mirror of another
              // client's deal. It must never expose admin management actions —
              // documents, vessel, sharing and delivery are managed on the
              // original deal only.
              const isSharedCopy = (req.payload as { sharedReadOnly?: boolean } | undefined)?.sharedReadOnly === true
              const canMarkDelivered =
                req.kind === "commodity" && req.status === "approved" && !isDelivered && !isSharedCopy
              // Stage 3 for outgoing payments: an approved, not-yet-delivered wire.
              // Only payments that entered the delivery lifecycle (stamped
              // `deliveryInitiatedAt` at approval) offer the confirm action, so
              // the historical backlog of older approved payments — which predate
              // the delivery feature and will never be delivered — is excluded and
              // stays consistent with the command-center awaiting-delivery count.
              const isPayment = req.kind === "payment"
              const paymentInitiated =
                (req.payload as { deliveryInitiatedAt?: string } | undefined)?.deliveryInitiatedAt != null
              const canMarkPaymentDelivered =
                isPayment && req.status === "approved" && paymentInitiated && !isDelivered
              // Three-stage lifecycle label for outgoing payments.
              const paymentStage: PaymentStage | null = isPayment
                ? req.status === "rejected"
                  ? "rejected"
                  : req.status === "approved"
                    ? isDelivered
                      ? "delivered"
                      : "initiated"
                    : "review"
                : null
              // Active suspend/freeze hold on this deal, if any.
              const held = (req.payload?.record as { hold?: { state?: DealHoldState } } | undefined)?.hold?.state
              // The admin deal-tools row applies to any real (non-shared, non-delivered)
              // commodity deal, regardless of approval status.
              const canManageDeal = req.kind === "commodity" && !isSharedCopy && !isDelivered
              return (
                <li
                  key={req.id}
                  className="flex flex-col gap-3 rounded-lg border border-border p-3 sm:flex-row sm:items-start sm:justify-between"
                >
                  <div className="flex min-w-0 gap-3">
                    {isPending && (
                      <Checkbox
                        checked={selected.has(req.id)}
                        onCheckedChange={() => toggleOne(req.id)}
                        aria-label={`Select ${req.title}`}
                        className="mt-1"
                      />
                    )}
                    <div className="min-w-0 space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <Badge variant="outline" className="text-[10px]">
                          {KIND_LABELS[req.kind]}
                        </Badge>
                        {paymentStage ? (
                          <Badge
                            variant="outline"
                            className={`text-[10px] ${PAYMENT_STAGE_BADGE_CLASS[paymentStage]}`}
                          >
                            {PAYMENT_STAGE_SHORT[paymentStage]}
                          </Badge>
                        ) : (
                          <Badge variant={statusVariant[req.status]} className="text-[10px] capitalize">
                            {req.status}
                          </Badge>
                        )}
                        {isDelivered && !isPayment && (
                          <Badge
                            variant="outline"
                            className="border-green-500/30 bg-green-500/10 text-green-600 text-[10px]"
                          >
                            <PackageCheck className="mr-1 h-3 w-3" />
                            Delivered
                          </Badge>
                        )}
                        {held && (
                          <Badge
                            variant="outline"
                            className="border-amber-500/30 bg-amber-500/10 text-amber-600 text-[10px] capitalize"
                          >
                            {held === "frozen" ? <Lock className="mr-1 h-3 w-3" /> : <PauseCircle className="mr-1 h-3 w-3" />}
                            {held}
                          </Badge>
                        )}
                        <span className="text-sm font-semibold text-foreground">{formatAmount(req)}</span>
                      </div>
                      <p className="truncate text-sm font-medium text-foreground">{req.title}</p>
                      {req.summary && <p className="text-xs text-muted-foreground text-pretty">{req.summary}</p>}
                      {(() => {
                        const split = paymentSplit(req)
                        if (!split || split.fee <= 0) return null
                        const rec = (req.payload?.record ?? {}) as { subAccountLabel?: string }
                        const source = rec.subAccountLabel || "Main account"
                        return (
                          <p className="text-xs text-muted-foreground text-pretty">
                            {"Transfer "}
                            <span className="font-medium text-foreground">{money(split.principal, req.currency)}</span>
                            {" · transaction fee "}
                            <span className="font-medium text-foreground">{money(split.fee, req.currency)}</span>
                            {` charged separately to ${source}`}
                          </p>
                        )
                      })()}
                      {(() => {
                        // Review flags stamped at submission when a protective
                        // financial gate was tripped but the request was routed
                        // here for a decision instead of being blocked.
                        const flags = (req.payload?.record as { adminReviewFlags?: unknown } | undefined)?.adminReviewFlags
                        if (!Array.isArray(flags) || flags.length === 0) return null
                        return (
                          <div className="mt-1.5 rounded-md border border-amber-500/30 bg-amber-500/10 p-2.5">
                            <div className="mb-1 flex items-center gap-1.5 text-[11px] font-semibold text-amber-700 dark:text-amber-400">
                              <AlertTriangle className="h-3.5 w-3.5" />
                              Needs your decision — flagged at submission
                            </div>
                            <ul className="list-disc space-y-0.5 pl-4 text-[11px] text-amber-800 dark:text-amber-200">
                              {flags.map((f, i) => (
                                <li key={i}>{String(f)}</li>
                              ))}
                            </ul>
                          </div>
                        )
                      })()}
                      <SharedIbanPanel req={req} onResolved={() => mutate()} />
                      {req.kind === "commodity_amendment" && <AmendmentDiff payload={req.payload} />}
                      {(() => {
                        const loan = loanFacilityInfo(req)
                        if (!loan) return null
                        return (
                          <div className="mt-1.5 rounded-md border border-border bg-muted/20 p-2.5 text-[11px]">
                            <div className="mb-1.5 flex items-center gap-1.5 text-[11px] font-medium text-foreground">
                              <FileText className="h-3.5 w-3.5 text-primary" />
                              {loan.label} — terms &amp; conditions
                            </div>
                            <dl className="space-y-1">
                              <div className="flex items-center justify-between gap-2">
                                <dt className="text-muted-foreground">Interest rate</dt>
                                <dd className="font-medium text-foreground">
                                  {(loan.annualRate * 100).toFixed(2)}% / yr
                                </dd>
                              </div>
                              <div className="flex items-center justify-between gap-2">
                                <dt className="text-muted-foreground">Tenor</dt>
                                <dd className="font-medium text-foreground">{formatTenor(loan.tenorMonths)}</dd>
                              </div>
                              <div className="flex items-center justify-between gap-2">
                                <dt className="text-muted-foreground">Collateral coverage</dt>
                                <dd className="font-medium text-foreground">
                                  {loan.collateral > 0 ? formatMoney2(loan.collateral, loan.currency) : "None"} ·{" "}
                                  {(loan.coverage * 100).toFixed(0)}%
                                </dd>
                              </div>
                            </dl>
                            <div className="mt-1.5 space-y-1 border-t border-border/60 pt-1.5">
                              <div className="flex items-center justify-between gap-2">
                                <dt className="text-muted-foreground">Base arrangement fee</dt>
                                <dd className="text-foreground">{formatMoney2(loan.baseFee, loan.currency)}</dd>
                              </div>
                              {loan.surcharge > 0 && (
                                <div className="flex items-start justify-between gap-2">
                                  <dt className="text-amber-600 dark:text-amber-400">
                                    Under-collateral surcharge
                                    <span className="block text-[10px] text-muted-foreground">
                                      {(100 - loan.coverage * 100).toFixed(0)}% uncovered
                                    </span>
                                  </dt>
                                  <dd className="text-amber-600 dark:text-amber-400">
                                    +{formatMoney2(loan.surcharge, loan.currency)}
                                  </dd>
                                </div>
                              )}
                              <div className="flex items-center justify-between gap-2">
                                <dt className="font-semibold text-foreground">Total upfront cost</dt>
                                <dd className="font-semibold text-foreground">
                                  {formatMoney2(loan.totalFee, loan.currency)}
                                </dd>
                              </div>
                            </div>
                            <p className="mt-1.5 text-[10px] leading-relaxed text-muted-foreground">
                              The total upfront arrangement fee is charged to the client&apos;s Master Account on
                              approval. Interest then accrues monthly on the facility across the tenor.
                            </p>
                          </div>
                        )
                      })()}
                      {funding && <FundingDocuments docs={funding.uploadedDocuments} />}
                      {ppi && (
                        <div className="mt-1.5 rounded-md border border-orange-500/30 bg-orange-500/5 p-2.5">
                          <div className="mb-1 flex items-center gap-1.5 text-[11px] font-medium text-orange-600 dark:text-orange-400">
                            <Handshake className="h-3.5 w-3.5" />
                            PPI insurance premium
                          </div>
                          <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                            <span className="text-muted-foreground">Charged:</span>
                            <span className={ppi.negotiated != null ? "text-muted-foreground line-through" : "font-medium text-foreground"}>
                              {formatMoney2(ppi.original, ppi.currency)}
                            </span>
                            {ppi.negotiated != null && (
                              <>
                                <ArrowRight className="h-3 w-3 shrink-0 text-muted-foreground" />
                                <span className="font-medium text-foreground">{formatMoney2(ppi.negotiated, ppi.currency)}</span>
                                <span className="text-emerald-600 dark:text-emerald-400">
                                  ({formatMoney2(ppi.refund, ppi.currency)} refunded)
                                </span>
                              </>
                            )}
                          </div>
                        </div>
                      )}
                      {mon && (
                        <div className="mt-1.5 rounded-md border border-orange-500/30 bg-orange-500/5 p-2.5">
                          <div className="mb-1 flex items-center gap-1.5 text-[11px] font-medium text-orange-600 dark:text-orange-400">
                            <Handshake className="h-3.5 w-3.5" />
                            Blocked reserve (equity + PPI)
                          </div>
                          <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                            <span className="text-muted-foreground">Blocked:</span>
                            <span className={mon.negotiated != null ? "text-muted-foreground line-through" : "font-medium text-foreground"}>
                              {formatMoney2(mon.original, mon.currency)}
                            </span>
                            {mon.negotiated != null && (
                              <>
                                <ArrowRight className="h-3 w-3 shrink-0 text-muted-foreground" />
                                <span className="font-medium text-foreground">{formatMoney2(mon.negotiated, mon.currency)}</span>
                                <span className="text-emerald-600 dark:text-emerald-400">
                                  ({formatMoney2(mon.released, mon.currency)} released)
                                </span>
                              </>
                            )}
                          </div>
                          {Boolean((req.payload as Record<string, unknown> | undefined)?.record &&
                            ((req.payload as { record?: { reserveAppeal?: boolean } }).record?.reserveAppeal)) &&
                            mon.negotiated == null && (
                              <p className="mt-1 text-[11px] leading-relaxed text-orange-600 dark:text-orange-400">
                                The client appealed the upfront cost — they couldn&apos;t fund it in full. It is held
                                (their balance may show negative) pending your reduced-cost decision. Use{" "}
                                <strong>Negotiate reserve</strong> to propose the right amount.
                              </p>
                            )}
                        </div>
                      )}
                      {deal && deal.negotiated && (
                        <div className="mt-1.5 rounded-md border border-orange-500/30 bg-orange-500/5 p-2.5">
                          <div className="mb-1.5 flex items-center gap-1.5 text-[11px] font-medium text-orange-600 dark:text-orange-400">
                            <Handshake className="h-3.5 w-3.5" />
                            Negotiated price ({deal.tradeStructure})
                          </div>
                          <div className="grid grid-cols-2 gap-x-3 gap-y-1 text-[11px]">
                            <span className="text-muted-foreground">Gross / {deal.unit}</span>
                            <span className="text-right font-medium tabular-nums text-foreground">
                              {formatMoney2(deal.grossUnitPrice, deal.currency)}
                            </span>
                            <span className="text-muted-foreground">Net / {deal.unit}</span>
                            <span className="text-right font-medium tabular-nums text-foreground">
                              {formatMoney2(deal.netUnitPrice, deal.currency)}
                            </span>
                            {deal.freightPerUnit > 0 && (
                              <>
                                <span className="text-muted-foreground">Freight / {deal.unit}</span>
                                <span className="text-right tabular-nums text-foreground">
                                  {formatMoney2(deal.freightPerUnit, deal.currency)}
                                </span>
                              </>
                            )}
                            {deal.ppiPerUnit > 0 && (
                              <>
                                <span className="text-muted-foreground">PPI / {deal.unit}</span>
                                <span className="text-right tabular-nums text-foreground">
                                  {formatMoney2(deal.ppiPerUnit, deal.currency)}
                                </span>
                              </>
                            )}
                            {deal.lloydsPerUnit > 0 && (
                              <>
                                <span className="text-muted-foreground">Lloyds / {deal.unit}</span>
                                <span className="text-right tabular-nums text-foreground">
                                  {formatMoney2(deal.lloydsPerUnit, deal.currency)}
                                </span>
                              </>
                            )}
                          </div>
                          {deal.discountTotal > 0 && (
                            <div className="mt-1.5 border-t border-orange-500/20 pt-1.5 text-[11px] text-muted-foreground">
                              Discount {formatMoney2(deal.discountTotal, deal.currency)} — 50/50:{" "}
                              <span className="text-emerald-600 dark:text-emerald-400">
                                {formatMoney2(deal.buyerShare, deal.currency)} buyer
                              </span>{" "}
                              /{" "}
                              <span className="text-foreground">{formatMoney2(deal.sellerShare, deal.currency)} MCC</span>
                            </div>
                          )}
                          <div className="mt-1.5 flex items-center justify-between border-t border-orange-500/20 pt-1.5 text-[11px]">
                            <span className="text-muted-foreground">
                              Reserved ({deal.qty.toLocaleString("en-US")} {deal.unit})
                            </span>
                            <span className="font-semibold tabular-nums text-foreground">
                              {formatMoney2(deal.reservedTotal, deal.currency)}
                            </span>
                          </div>
                        </div>
                      )}
                      {isPending && isLeverage && leverageCharges && (
                        <div
                          className={`mt-1.5 rounded-md border p-2.5 ${
                            leverageFeesCharged
                              ? "border-emerald-500/30 bg-emerald-500/5"
                              : "border-amber-500/30 bg-amber-500/5"
                          }`}
                        >
                          <div
                            className={`mb-1 flex items-center gap-1.5 text-[11px] font-medium ${
                              leverageFeesCharged
                                ? "text-emerald-600 dark:text-emerald-400"
                                : "text-amber-600 dark:text-amber-400"
                            }`}
                          >
                            <Coins className="h-3.5 w-3.5" />
                            {leverageFeesCharged ? "Fees charged" : "Fees not charged yet"}
                          </div>
                          <div className="text-[11px] text-muted-foreground">
                            Audit &amp; compliance{" "}
                            <span className="font-medium text-foreground">
                              {formatMoney2(leverageCharges.auditFee, leverageFeeCurrency)}
                            </span>
                            {leverageCharges.ppi > 0 && (
                              <>
                                {" "}
                                + PPI{" "}
                                <span className="font-medium text-foreground">
                                  {formatMoney2(leverageCharges.ppi, leverageFeeCurrency)}
                                </span>
                              </>
                            )}{" "}
                            · {leverageFeesCharged ? "ready to execute & credit" : "charge before executing"}
                          </div>
                        </div>
                      )}
                      {topUp && (
                        <div className="mt-1.5 rounded-md border border-sky-500/30 bg-sky-500/5 p-2.5">
                          <div className="mb-1 flex items-center gap-1.5 text-[11px] font-medium text-sky-600 dark:text-sky-400">
                            <Wallet className="h-3.5 w-3.5" />
                            Top-up requested
                          </div>
                          <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                            <span className="text-muted-foreground">Amount:</span>
                            <span className="font-medium text-foreground">{formatMoney2(topUp.amount, topUp.currency)}</span>
                            {topUp.declared ? (
                              <span className="text-emerald-600 dark:text-emerald-400">· client confirmed — verify &amp; credit</span>
                            ) : (
                              <span className="text-muted-foreground">· awaiting the client to send funds</span>
                            )}
                          </div>
                        </div>
                      )}
                      <div className="flex flex-wrap items-center gap-x-1.5 gap-y-1 text-[11px] text-muted-foreground">
                        <span>
                          {clientLabel(req.userId)} · submitted {formatDate(req.createdAt)}
                        </span>
                        <Button
                          variant="ghost"
                          size="sm"
                          className="h-6 gap-1 px-1.5 text-[11px] text-primary hover:text-primary"
                          onClick={() =>
                            req.kind === "payment"
                              ? openPaymentRecipientSnapshot(req)
                              : openClientSnapshot(req.userId, clientLabel(req.userId))
                          }
                        >
                          <User className="h-3 w-3" />
                          {req.kind === "payment" ? "View receiver & funds" : "View client & funds"}
                        </Button>
                      </div>
                      {req.decisionNote && (
                        <p className="text-[11px] text-muted-foreground">
                          Reason: <span className="text-foreground">{req.decisionNote}</span>
                        </p>
                      )}
                    </div>
                  </div>
                  {isPending && (
                    <div className="flex shrink-0 flex-wrap items-center justify-end gap-1.5">
                      {funding && (
                        <Button
                          size="sm"
                          className="h-8 w-full gap-1 border border-primary bg-primary/15 text-primary hover:bg-primary/25 sm:w-auto"
                          disabled={acting}
                          onClick={() => openInvestmentAgreement(req, funding)}
                          title="Set the equity split (% upfront cash + % equity asset, or fixed amounts) and generate the Private Investment Agreement — no client discussion needed."
                        >
                          <FileSignature className="h-3.5 w-3.5" />
                          Set terms &amp; generate contract
                        </Button>
                      )}
                      {funding && (
                        <Button
                          size="sm"
                          variant={fundingNeedsDiscussion ? "default" : "outline"}
                          className="h-8 gap-1"
                          disabled={acting}
                          onClick={() => openFundingDiscuss(req, funding)}
                          title="Optional — review documents and negotiate terms with the client on Bankeka."
                        >
                          <MessagesSquare className="h-3.5 w-3.5" />
                          {funding.discussionOpenedAt ? "Continue discussion" : "Discuss"}
                        </Button>
                      )}
                      {canNegotiatePpi && ppi && (
                        <Button
                          size="sm"
                          variant="outline"
                          className="h-8 gap-1 text-orange-600"
                          disabled={acting}
                          onClick={() => openPpiNegotiate(req, ppi)}
                          title="Negotiate a lower PPI insurance premium — the exceeded amount is refunded to the client's Master Account."
                        >
                          <Handshake className="h-3.5 w-3.5" /> Negotiate PPI
                        </Button>
                      )}
                      {canNegotiateReserve && mon && (
                        <Button
                          size="sm"
                          variant="outline"
                          className="h-8 gap-1 text-orange-600"
                          disabled={acting}
                          onClick={() => openResNegotiate(req, mon)}
                          title="Negotiate a lower blocked reserve — the exceeded amount is released back to the client's available balance."
                        >
                          <Handshake className="h-3.5 w-3.5" /> Negotiate reserve
                        </Button>
                      )}
                      {canNegotiateDeal && deal && (
                        <Button
                          size="sm"
                          variant="outline"
                          className="h-8 gap-1 text-orange-600"
                          disabled={acting}
                          onClick={() => openDealNegotiate(req, deal)}
                          title="Negotiate the agreed deal value — set the final purchase/selling total. The reserved funds and the client are updated immediately."
                        >
                          <Handshake className="h-3.5 w-3.5" /> Negotiate price
                        </Button>
                      )}
                      <Button
                        size="sm"
                        variant="outline"
                        className="h-8 gap-1 text-sky-600"
                        disabled={acting}
                        onClick={() => openTopUp(req)}
                        title="Ask the client to top up their Master Account with a specific amount so this transaction can be closed."
                      >
                        <Wallet className="h-3.5 w-3.5" /> Request top-up
                      </Button>
                      {topUp && (
                        <Button
                          size="sm"
                          variant={topUp.declared ? "default" : "outline"}
                          className={topUp.declared ? "h-8 gap-1" : "h-8 gap-1 text-sky-600"}
                          disabled={acting}
                          onClick={() => openCreditTopUp(req, topUp)}
                          title="Credit the requested top-up to the client's Master Account to authorize this transaction."
                        >
                          <ArrowDownLeft className="h-3.5 w-3.5" /> Credit top-up
                        </Button>
                      )}
                      {needsFeeCharge && (
                        <Button
                          size="sm"
                          className="h-8 gap-1"
                          disabled={acting || chargingId === req.id}
                          onClick={() => handleChargeFees(req)}
                          title="Charge the audit & compliance + PPI fees to the client now. Required before executing the leverage line."
                        >
                          {chargingId === req.id ? (
                            <Loader2 className="h-3.5 w-3.5 animate-spin" />
                          ) : (
                            <Coins className="h-3.5 w-3.5" />
                          )}
                          Charge fees
                        </Button>
                      )}
                      {isPayment && (
                        <Button
                          size="sm"
                          variant="outline"
                          className="h-8 gap-1 text-sky-600"
                          disabled={acting}
                          onClick={() => openDiscussPayment(req)}
                          title="Discuss this payment with the co-account holder who must approve it, before you execute it."
                        >
                          <MessagesSquare className="h-3.5 w-3.5" /> Discuss
                        </Button>
                      )}
                      <Button
                        size="sm"
                        variant="outline"
                        className="h-8 gap-1 text-emerald-600"
                        disabled={acting || needsFeeCharge}
                        onClick={() => (req.kind === "card" ? openCardApprove(req) : approveOne(req.id))}
                        title={
                          needsFeeCharge
                            ? "Charge the audit & PPI fees first, then execute this leverage line."
                            : req.kind === "card"
                                ? "Enter the card number, expiry and CVV to issue this card."
                                : isLeverage
                                  ? "Execute the leverage line and credit the borrowed funds."
                                  : undefined
                        }
                      >
                        <Check className="h-3.5 w-3.5" /> {isLeverage ? "Execute & credit" : "Approve"}
                      </Button>
                      <Button
                        size="sm"
                        variant="outline"
                        className="h-8 gap-1 text-destructive"
                        disabled={acting}
                        onClick={() => openReject(req.id)}
                      >
                        <X className="h-3.5 w-3.5" /> Reject
                      </Button>
                    </div>
                  )}
                  {canNegotiatePpi && ppi && req.status === "approved" && (
                    <div className="flex shrink-0 flex-wrap items-center justify-end gap-1.5">
                      <Button
                        size="sm"
                        variant="outline"
                        className="h-8 gap-1 text-orange-600"
                        disabled={acting}
                        onClick={() => openPpiNegotiate(req, ppi)}
                        title="Negotiate a lower PPI insurance premium — the exceeded amount is refunded to the client's Master Account."
                      >
                        <Handshake className="h-3.5 w-3.5" /> Negotiate PPI
                      </Button>
                    </div>
                  )}
                  {canNegotiateReserve && mon && req.status === "approved" && (
                    <div className="flex shrink-0 flex-wrap items-center justify-end gap-1.5">
                      <Button
                        size="sm"
                        variant="outline"
                        className="h-8 gap-1 text-orange-600"
                        disabled={acting}
                        onClick={() => openResNegotiate(req, mon)}
                        title="Negotiate a lower blocked reserve — the exceeded amount is released back to the client's available balance."
                      >
                        <Handshake className="h-3.5 w-3.5" /> Negotiate reserve
                      </Button>
                    </div>
                  )}
                  {canNegotiateDeal && deal && req.status === "approved" && (
                    <div className="flex shrink-0 flex-wrap items-center justify-end gap-1.5">
                      <Button
                        size="sm"
                        variant="outline"
                        className="h-8 gap-1 text-orange-600"
                        disabled={acting}
                        onClick={() => openDealNegotiate(req, deal)}
                        title="Negotiate the agreed deal value — set the final purchase/selling total. The reserved funds are re-blocked at the new value and the client is notified."
                      >
                        <Handshake className="h-3.5 w-3.5" /> Negotiate price
                      </Button>
                    </div>
                  )}
                  {term && (
                    <div className="w-full space-y-2 rounded-md border border-orange-500/30 bg-orange-500/5 p-3">
                      <div className="flex items-center gap-1.5 text-sm font-medium text-orange-600 dark:text-orange-400">
                        <Handshake className="h-4 w-4" /> Early resignation requested
                      </div>
                      <div className="grid gap-1 text-xs text-muted-foreground sm:grid-cols-2">
                        <div className="flex items-center justify-between gap-2">
                          <span>Invested principal</span>
                          <span className="font-mono tabular-nums text-foreground">
                            {formatMoney2(term.principal, term.currency)}
                          </span>
                        </div>
                        <div className="flex items-center justify-between gap-2">
                          <span>Standard ({(YIELD_EARLY_CANCELLATION_PENALTY_RATE * 100).toFixed(0)}%)</span>
                          <span className="font-mono tabular-nums text-foreground">
                            {formatMoney2(term.suggested, term.currency)}
                          </span>
                        </div>
                        <div className="flex items-center justify-between gap-2 sm:col-span-2">
                          <span>Client-proposed exit cost</span>
                          <span className="font-mono font-semibold tabular-nums text-orange-600 dark:text-orange-400">
                            {formatMoney2(term.proposed, term.currency)}
                          </span>
                        </div>
                      </div>
                      {term.reason && (
                        <p className="text-xs text-muted-foreground">
                          <span className="font-medium text-foreground">Reason: </span>
                          {term.reason}
                        </p>
                      )}
                      <div className="flex flex-wrap items-center justify-end gap-1.5">
                        <Button
                          size="sm"
                          className="h-8 gap-1"
                          disabled={acting}
                          onClick={() => openTermConfirm(req, term)}
                          title="Agree the final exit cost with the client and confirm — this settles the exit and terminates the yield."
                        >
                          <Handshake className="h-3.5 w-3.5" /> Negotiate &amp; confirm
                        </Button>
                      </div>
                    </div>
                  )}
                  {req.kind === "commodity" && req.status === "approved" && !isSharedCopy && (
                    <div className="flex shrink-0 flex-wrap items-center justify-end gap-1.5">
                      {canMarkDelivered && (
                        <>
                          <Button
                            size="sm"
                            variant="outline"
                            className="h-8 gap-1 text-emerald-600"
                            disabled={acting}
                            onClick={() => markDelivered(req.id)}
                            title="Confirm the commodity has been delivered. Locks the deal so the client can no longer revoke it."
                          >
                            <PackageCheck className="h-3.5 w-3.5" /> Mark delivered
                          </Button>
                          <Button
                            size="sm"
                            variant="outline"
                            className="h-8 gap-1 text-destructive"
                            disabled={acting}
                            onClick={() => setRevokeTarget({ id: req.id, label: `${req.title}` })}
                            title="Revoke this approved deal and release the reserved funds back to the client."
                          >
                            <Ban className="h-3.5 w-3.5" /> Revoke
                          </Button>
                        </>
                      )}
                      <DealDocsVesselDialog req={req} onChanged={() => mutate()} />
                      <Button
                        size="sm"
                        variant="outline"
                        className="h-8 gap-1 text-primary"
                        disabled={acting}
                        onClick={() => openShare(req.id, req.title, req.userId)}
                        title="Share a read-only copy of this deal with other clients for visibility. No funds move."
                      >
                        <Share2 className="h-3.5 w-3.5" /> Share
                      </Button>
                    </div>
                  )}
                  {req.kind === "commodity" && req.status === "approved" && isSharedCopy && (
                    <div className="flex shrink-0 items-center justify-end">
                      <Badge variant="outline" className="gap-1 text-muted-foreground">
                        <Eye className="h-3.5 w-3.5" /> Shared read-only copy
                      </Badge>
                    </div>
                  )}

                  {/* Stage 3 for outgoing payments: confirm the wire reached the
                      beneficiary, moving it from "Approved & Initiated" to
                      "Completed — Funds Delivered". No funds move here. */}
                  {isPayment && req.status === "approved" && (
                    <div className="flex shrink-0 flex-wrap items-center justify-end gap-2">
                      {isReturned ? (
                        <>
                          <Badge
                            variant="outline"
                            className="gap-1 border-orange-500/30 bg-orange-500/10 text-orange-600"
                          >
                            <Undo2 className="h-3.5 w-3.5" /> Returned by beneficiary bank
                          </Badge>
                          <Button
                            size="sm"
                            variant="outline"
                            className="h-8 gap-1"
                            onClick={() => downloadReturnMt103(req)}
                            title="Re-generate the SWIFT MT103 return-of-funds printout for this returned payment."
                          >
                            <Download className="h-3.5 w-3.5" /> MT103 printout
                          </Button>
                          <Button
                            size="sm"
                            variant="outline"
                            className="h-8 gap-1 text-primary"
                            disabled={acting}
                            onClick={() => undoPaymentReturn(req.id)}
                            title="Reverse this return: roll back the refund credit and return charges, putting the payment back to Approved & Initiated so it can be re-sent, delivered, or returned again."
                          >
                            <Undo2 className="h-3.5 w-3.5" /> Undo return
                          </Button>
                        </>
                      ) : (
                        <>
                          {canMarkPaymentDelivered ? (
                            <Button
                              size="sm"
                              variant="outline"
                              className="h-8 gap-1 text-emerald-600"
                              disabled={acting}
                              onClick={() => markPaymentDelivered(req.id)}
                              title="Confirm the funds have reached the beneficiary account. Marks this payment complete for the client."
                            >
                              <PackageCheck className="h-3.5 w-3.5" /> Mark funds delivered
                            </Button>
                          ) : isDelivered ? (
                            <>
                              <Badge
                                variant="outline"
                                className="gap-1 border-green-500/30 bg-green-500/10 text-green-600"
                              >
                                <PackageCheck className="h-3.5 w-3.5" /> Funds delivered
                              </Badge>
                              <Button
                                size="sm"
                                variant="outline"
                                className="h-8 gap-1 text-amber-600"
                                disabled={acting}
                                onClick={() => markPaymentNotDelivered(req.id)}
                                title="The funds were NOT received. Revert this payment to Approved & Initiated so you can intervene, re-confirm, or recall it."
                              >
                                <PackageX className="h-3.5 w-3.5" /> Mark funds not received
                              </Button>
                            </>
                          ) : null}
                          {/* Beneficiary bank rejected the credit and returned the funds.
                              Always available while the payment is live (even after it
                              was marked delivered) — a beneficiary bank can reject and
                              return funds at any later time. */}
                          {paymentInitiated && (
                            <Button
                              size="sm"
                              variant="outline"
                              className="h-8 gap-1 text-orange-600"
                              disabled={acting}
                              onClick={() => {
                                setReturnMode("bank")
                                setReturnTarget({ id: req.id, title: req.title })
                                setReturnClientName(
                                  ((req.payload?.record as { accountHolder?: string } | undefined)?.accountHolder ??
                                    req.title ??
                                    "Client") as string,
                                )
                                setReturnReasonCode("")
                                setReturnNote("")
                              }}
                              title="The beneficiary bank rejected the credit and returned the funds. Credit them back to the client's Master Account and generate an MT103 return printout."
                            >
                              <Undo2 className="h-3.5 w-3.5" /> Returned by bank
                            </Button>
                          )}
                          {paymentInitiated && (
                            <Button
                              size="sm"
                              variant="outline"
                              className="h-8 gap-1 text-destructive"
                              disabled={acting}
                              onClick={() => {
                                setReturnMode("recall")
                                setRecallChargeFees(false)
                                setReturnTarget({ id: req.id, title: req.title })
                                setReturnClientName(
                                  ((req.payload?.record as { accountHolder?: string } | undefined)?.accountHolder ??
                                    req.title ??
                                    "Client") as string,
                                )
                                setReturnReasonCode("")
                                setReturnNote("")
                              }}
                              title="Recall this payment on the administrator's own decision and credit the amount back to the client's Master Account."
                            >
                              <RotateCcw className="h-3.5 w-3.5" /> Recall payment
                            </Button>
                          )}
                        </>
                      )}
                    </div>
                  )}

                  {/* Admin deal tools: suspend / freeze / resume / delete — any deal state. */}
                  {canManageDeal && (
                    <div className="flex shrink-0 flex-wrap items-center justify-end gap-1.5 border-t border-border pt-2 sm:border-t-0 sm:pt-0">
                      {held === "suspended" ? (
                        <Button
                          size="sm"
                          variant="outline"
                          className="h-8 gap-1"
                          disabled={acting}
                          onClick={() => setHold(req.id, null)}
                          title="Resume this suspended deal."
                        >
                          <PlayCircle className="h-3.5 w-3.5" /> Resume
                        </Button>
                      ) : held !== "frozen" ? (
                        <Button
                          size="sm"
                          variant="outline"
                          className="h-8 gap-1"
                          disabled={acting}
                          onClick={() => setHold(req.id, "suspended")}
                          title="Suspend this deal — pauses its workflow until resumed."
                        >
                          <PauseCircle className="h-3.5 w-3.5" /> Suspend
                        </Button>
                      ) : null}
                      {held === "frozen" ? (
                        <Button
                          size="sm"
                          variant="outline"
                          className="h-8 gap-1"
                          disabled={acting}
                          onClick={() => setHold(req.id, null)}
                          title="Unfreeze this deal."
                        >
                          <LockOpen className="h-3.5 w-3.5" /> Unfreeze
                        </Button>
                      ) : held !== "suspended" ? (
                        <Button
                          size="sm"
                          variant="outline"
                          className="h-8 gap-1"
                          disabled={acting}
                          onClick={() => setHold(req.id, "frozen")}
                          title="Freeze this deal — locks all changes and keeps reserved funds blocked."
                        >
                          <Lock className="h-3.5 w-3.5" /> Freeze
                        </Button>
                      ) : null}
                      <Button
                        size="sm"
                        variant="outline"
                        className="h-8 gap-1 text-destructive"
                        disabled={acting || held === "frozen"}
                        onClick={() => setDeleteTarget({ id: req.id, label: req.title })}
                        title={
                          held === "frozen"
                            ? "Unfreeze the deal before deleting."
                            : "Permanently delete this deal and release any reserved funds."
                        }
                      >
                        <Trash2 className="h-3.5 w-3.5" /> Delete
                      </Button>
                    </div>
                  )}
                </li>
              )
            })}
          </ul>
        )}
      </CardContent>

      {/* AES funding discussion — review documents + negotiate on Bankeka */}
      <Dialog open={!!discussFunding} onOpenChange={(o) => !o && setDiscussFunding(null)}>
        <DialogContent className="flex h-[92dvh] max-w-3xl flex-col gap-0 overflow-hidden p-0">
          <DialogHeader className="shrink-0 space-y-1 border-b border-border p-4 pr-12">
            <DialogTitle className="flex items-center gap-2">
              <MessagesSquare className="h-5 w-5 text-primary" /> Funding discussion
            </DialogTitle>
            <DialogDescription className="text-pretty">
              {discussFunding
                ? `Review the documents ${clientLabel(discussFunding.req.userId)} submitted and negotiate the terms of the ${formatAmount(
                    discussFunding.req,
                  )} facility for "${discussFunding.record.projectName}" on Bankeka. They reply from their own Bankeka Messenger.`
                : ""}
            </DialogDescription>
          </DialogHeader>
          {discussFunding && (
            <>
              {/* Decision actions live at the TOP so they never collide with the
                  Messenger composer / on-screen keyboard at the bottom. */}
              {discussFunding.req.status === "pending" && (
                <div className="flex shrink-0 items-center gap-2 border-b border-border p-3">
                  <Button
                    variant="outline"
                    className="flex-1 text-destructive"
                    onClick={() => {
                      const id = discussFunding.req.id
                      setDiscussFunding(null)
                      openReject(id)
                    }}
                  >
                    <X className="mr-2 h-4 w-4" /> Reject
                  </Button>
                  <Button
                    className="flex-1"
                    onClick={() => {
                      const id = discussFunding.req.id
                      setDiscussFunding(null)
                      approveOne(id)
                    }}
                  >
                    <Check className="mr-2 h-4 w-4" /> Approve &amp; activate
                  </Button>
                </div>
              )}
              <div className="min-h-0 flex-1 space-y-4 overflow-y-auto p-4">
                <FundingDocuments docs={discussFunding.record.uploadedDocuments} />
                {discussFunding.req.userId ? (
                  <Messenger
                    key={discussFunding.req.id}
                    scope={`admin-funding-${discussFunding.req.id}`}
                    fetchConversations={() => adminListConversations(ADMIN_PASSCODE)}
                    fetchThread={(id) => adminGetThread(ADMIN_PASSCODE, id)}
                    send={(id, body, atts) => adminReply(ADMIN_PASSCODE, id, body, atts)}
                    deleteMessage={(m) => adminDeleteMessage(ADMIN_PASSCODE, m)}
                    attachmentsEnabled
                    uploadPayload={JSON.stringify({ passcode: ADMIN_PASSCODE })}
                    hideConversationList
                    initialThreadId={discussFunding.req.userId}
                    initialParticipant={{
                      id: discussFunding.req.userId,
                      name: discussFunding.record.ownerName ?? clientLabel(discussFunding.req.userId),
                      company: discussFunding.record.ownerCompany ?? "",
                      initials: (discussFunding.record.ownerName ?? clientLabel(discussFunding.req.userId))
                        .split(/\s+/)
                        .map((w) => w[0])
                        .filter(Boolean)
                        .slice(0, 2)
                        .join("")
                        .toUpperCase(),
                      isAdmin: false,
                    }}
                    initialDraft={`Regarding your AES project funding application ${discussFunding.req.id} — "${discussFunding.record.projectName}", ${formatAmount(
                      discussFunding.req,
                    )}: `}
                  />
                ) : (
                  <p className="text-sm text-muted-foreground">
                    This application has no linked applicant account, so a discussion cannot be opened.
                  </p>
                )}
              </div>
            </>
          )}
        </DialogContent>
      </Dialog>

      {/* Delete commodity deal dialog */}
      <Dialog open={deleteTarget !== null} onOpenChange={(o) => !o && !acting && setDeleteTarget(null)}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <Trash2 className="h-4 w-4 text-destructive" />
              Delete deal
            </DialogTitle>
            <DialogDescription className="text-pretty">
              {deleteTarget ? (
                <>
                  This permanently deletes{" "}
                  <span className="font-medium text-foreground">{deleteTarget.label}</span> and releases any
                  reserved funds back to the client&apos;s available balance. The client will be notified. This
                  cannot be undone.
                </>
              ) : null}
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="ghost" onClick={() => setDeleteTarget(null)} disabled={acting}>
              Cancel
            </Button>
            <Button variant="destructive" onClick={confirmDelete} disabled={acting}>
              {acting ? <Loader2 className="mr-1 h-4 w-4 animate-spin" /> : <Trash2 className="mr-1 h-4 w-4" />}
              Delete &amp; release funds
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Reject reason dialog */}
      {/* Card issuance — enter the physical/virtual card credentials before approval */}
      <Dialog open={cardApproveTarget !== null} onOpenChange={(o) => !o && !cardBusy && setCardApproveTarget(null)}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <CreditCard className="h-4 w-4 text-primary" />
              Issue card
            </DialogTitle>
            <DialogDescription>
              {cardApproveTarget?.title
                ? `Enter the card details to issue "${cardApproveTarget.title}". These are shown to the client on their card.`
                : "Enter the card number, expiry and CVV to issue this card to the client."}
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-4 py-1">
            <div className="space-y-1.5">
              <Label htmlFor="card-number">Card number</Label>
              <Input
                id="card-number"
                inputMode="numeric"
                autoComplete="off"
                placeholder="4111 1111 1111 1111"
                value={cardNumber}
                onChange={(e) => setCardNumber(formatCardNumber(e.target.value))}
                className="font-mono tracking-wider"
              />
              {cardNumber.length > 0 && !cardNumberOk && (
                <p className="text-xs text-destructive">Enter a valid 15–19 digit card number.</p>
              )}
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <Label htmlFor="card-expiry">Expiry (MM/YY)</Label>
                <Input
                  id="card-expiry"
                  inputMode="numeric"
                  autoComplete="off"
                  placeholder="09/29"
                  value={cardExpiry}
                  onChange={(e) => setCardExpiry(formatExpiry(e.target.value))}
                  className="font-mono"
                />
                {cardExpiry.length > 0 && !cardExpiryOk && (
                  <p className="text-xs text-destructive">Use MM/YY.</p>
                )}
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="card-cvv">CVV</Label>
                <Input
                  id="card-cvv"
                  inputMode="numeric"
                  autoComplete="off"
                  placeholder="123"
                  value={cardCvv}
                  onChange={(e) => setCardCvv(e.target.value.replace(/\D/g, "").slice(0, 4))}
                  className="font-mono"
                />
                {cardCvv.length > 0 && !cardCvvOk && (
                  <p className="text-xs text-destructive">3–4 digits.</p>
                )}
              </div>
            </div>
          </div>
          <DialogFooter className="flex-col gap-2 sm:flex-row">
            <Button variant="outline" disabled={cardBusy} onClick={() => setCardApproveTarget(null)}>
              Cancel
            </Button>
            <Button className="gap-1 text-emerald-600" variant="outline" disabled={!cardFormValid || cardBusy} onClick={submitCardApprove}>
              {cardBusy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Check className="h-4 w-4" />}
              Approve &amp; issue card
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={rejectTarget !== null} onOpenChange={(o) => !o && setRejectTarget(null)}>
        <DialogContent className="flex max-h-[88dvh] max-w-md flex-col overflow-hidden">
          <DialogHeader className="shrink-0">
            <DialogTitle>
              {rejectTarget?.bulk ? `Reject ${selected.size} request${selected.size === 1 ? "" : "s"}` : "Reject request"}
            </DialogTitle>
            <DialogDescription>
              A reason is required and will be recorded in the audit trail and shown to the client.
            </DialogDescription>
          </DialogHeader>
          <div className="min-h-0 flex-1 overflow-y-auto">
            <Textarea
              value={rejectReason}
              onChange={(e) => setRejectReason(e.target.value)}
              placeholder="Explain why this request is being declined…"
              className="max-h-60 min-h-24 text-base md:text-sm"
              autoFocus
            />
          </div>
          <DialogFooter className="shrink-0 border-t border-border pt-4">
            <Button variant="ghost" onClick={() => setRejectTarget(null)} disabled={acting}>
              Cancel
            </Button>
            <Button variant="destructive" onClick={confirmReject} disabled={acting || !rejectReason.trim()}>
              {acting ? <Loader2 className="mr-1 h-4 w-4 animate-spin" /> : <X className="mr-1 h-4 w-4" />}
              Confirm rejection
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Request client top-up dialog */}
      <Dialog open={topUpTarget !== null} onOpenChange={(o) => !o && !acting && setTopUpTarget(null)}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <Wallet className="h-4 w-4 text-sky-500" />
              Request account top-up
            </DialogTitle>
            <DialogDescription className="text-pretty">
              Ask the client to top up their Master Account so this transaction can be closed. They receive a
              notification with the amount and a link to fund their account. No money moves and the request stays
              pending until you approve it.
            </DialogDescription>
          </DialogHeader>
          {topUpTarget && (
            <div className="space-y-3">
              <div className="rounded-md border border-border bg-muted/30 p-3 text-xs text-muted-foreground">
                Request: <span className="text-foreground">{topUpTarget.label}</span>
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="topup-amount">Amount to top up ({topUpTarget.currency})</Label>
                <MoneyInput
                  id="topup-amount"
                  value={topUpValue}
                  onValueChange={setTopUpValue}
                  className="text-base md:text-sm"
                  autoFocus
                />
                <p className="text-[11px] text-muted-foreground">
                  Prefilled with the total PPI + charges for a leverage line — adjust to the exact shortfall if needed.
                </p>
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="topup-note">Note (optional)</Label>
                <Textarea
                  id="topup-note"
                  value={topUpNote}
                  onChange={(e) => setTopUpNote(e.target.value)}
                  placeholder="Add context for the client…"
                  className="min-h-16 text-base md:text-sm"
                />
              </div>
            </div>
          )}
          <DialogFooter>
            <Button variant="outline" onClick={() => setTopUpTarget(null)} disabled={acting}>
              Cancel
            </Button>
            <Button className="gap-1" onClick={confirmTopUp} disabled={acting}>
              {acting ? <Loader2 className="h-4 w-4 animate-spin" /> : <Wallet className="h-4 w-4" />}
              Send top-up request
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={agTarget !== null} onOpenChange={(o) => !o && setAgTarget(null)}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <FileSignature className="h-4 w-4 text-primary" />
              Investment Agreement — equity terms
            </DialogTitle>
            <DialogDescription className="text-pretty">
              Set the equity-contribution split before generating the contract. Enter each as a percentage of the
              asked contract amount (the facility), or switch to a fixed amount to apply special conditions for this
              client. Either portion may be set to 0 (but not both). The value you enter is exactly what prints in the
              agreement, is saved to this request, and becomes the equity condition applied when you Approve — reopening
              this dialog restores what you last entered.
            </DialogDescription>
          </DialogHeader>
          {agTarget &&
            (() => {
              const total = Number(agTarget.rec.totalEquity) || 0
              const facility = Number(agTarget.rec.facility) || 0
              const pctBase = facility > 0 ? facility : total
              const ccy = agTarget.rec.currency || agTarget.req.currency || "USD"
              const upNum = Number.parseFloat(agUpfrontValue)
              const asNum = Number.parseFloat(agAssetValue)
              const upAmt = agUpfrontMode === "amount" ? upNum : (upNum / 100) * pctBase
              const asAmt = agAssetMode === "amount" ? asNum : (asNum / 100) * pctBase
              const sum = (Number.isFinite(upAmt) ? upAmt : 0) + (Number.isFinite(asAmt) ? asAmt : 0)
              const toggleCls = (activeMode: boolean) =>
                `rounded px-2 py-0.5 text-xs font-medium transition-colors ${
                  activeMode ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:text-foreground"
                }`
              return (
                <div className="space-y-4">
                  <div className="space-y-1 rounded-md border border-border bg-muted/30 p-3 text-xs text-muted-foreground">
                    <div>
                      Contract amount (facility):{" "}
                      <span className="font-medium text-foreground">{formatMoney2(pctBase, ccy)}</span> — percentages
                      below are of this amount.
                    </div>
                    <div>
                      Total equity participation:{" "}
                      <span className="font-medium text-foreground">{formatMoney2(total, ccy)}</span>
                    </div>
                  </div>

                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between gap-2">
                      <Label htmlFor="ag-upfront">Upfront cash equity commitment</Label>
                      <div className="flex shrink-0 rounded-md border border-border p-0.5">
                        <button type="button" onClick={() => setAgUpfrontMode("pct")} className={toggleCls(agUpfrontMode === "pct")}>
                          %
                        </button>
                        <button type="button" onClick={() => setAgUpfrontMode("amount")} className={toggleCls(agUpfrontMode === "amount")}>
                          {ccy}
                        </button>
                      </div>
                    </div>
                    {agUpfrontMode === "amount" ? (
                      <MoneyInput id="ag-upfront" value={agUpfrontValue} onValueChange={setAgUpfrontValue} className="text-base md:text-sm" />
                    ) : (
                      <Input
                        id="ag-upfront"
                        type="text"
                        inputMode="decimal"
                        value={agUpfrontValue}
                        onChange={(e) => {
                          const v = e.target.value.replace(/[^0-9.]/g, "")
                          setAgUpfrontValue(v)
                          if (Number.parseFloat(v) > 100) setAgUpfrontMode("amount")
                        }}
                        placeholder="e.g. 30"
                        className="text-base md:text-sm"
                      />
                    )}
                    <p className="text-[11px] text-muted-foreground">
                      {agUpfrontMode === "pct"
                        ? Number.isFinite(upAmt) && pctBase > 0
                          ? `${upNum}% of the contract amount = ${formatMoney2(upAmt, ccy)} (clause 3.1)`
                          : "Percentage of the asked contract amount paid upfront in cash (clause 3.1)."
                        : Number.isFinite(upAmt) && pctBase > 0
                          ? `${formatMoney2(upAmt, ccy)} = ${((upAmt / pctBase) * 100).toFixed(2)}% of the contract amount — prints as a fixed amount (clause 3.1)`
                          : "Fixed upfront cash amount — prints in place of the % (clause 3.1)."}
                    </p>
                  </div>

                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between gap-2">
                      <Label htmlFor="ag-asset">Equity asset required</Label>
                      <div className="flex shrink-0 rounded-md border border-border p-0.5">
                        <button type="button" onClick={() => setAgAssetMode("pct")} className={toggleCls(agAssetMode === "pct")}>
                          %
                        </button>
                        <button type="button" onClick={() => setAgAssetMode("amount")} className={toggleCls(agAssetMode === "amount")}>
                          {ccy}
                        </button>
                      </div>
                    </div>
                    {agAssetMode === "amount" ? (
                      <MoneyInput id="ag-asset" value={agAssetValue} onValueChange={setAgAssetValue} className="text-base md:text-sm" />
                    ) : (
                      <Input
                        id="ag-asset"
                        type="text"
                        inputMode="decimal"
                        value={agAssetValue}
                        onChange={(e) => {
                          const v = e.target.value.replace(/[^0-9.]/g, "")
                          setAgAssetValue(v)
                          if (Number.parseFloat(v) > 100) setAgAssetMode("amount")
                        }}
                        placeholder="e.g. 70"
                        className="text-base md:text-sm"
                      />
                    )}
                    <p className="text-[11px] text-muted-foreground">
                      {agAssetMode === "pct"
                        ? Number.isFinite(asAmt) && pctBase > 0
                          ? `${asNum}% of the contract amount = ${formatMoney2(asAmt, ccy)} (clause 3.2)`
                          : "Percentage of the asked contract amount covered by pledged assets (clause 3.2)."
                        : Number.isFinite(asAmt) && pctBase > 0
                          ? `${formatMoney2(asAmt, ccy)} = ${((asAmt / pctBase) * 100).toFixed(2)}% of the contract amount — prints as a fixed amount (clause 3.2)`
                          : "Fixed equity-asset amount — prints in place of the % (clause 3.2)."}
                    </p>
                  </div>

                  {total > 0 && Number.isFinite(sum) && sum > 0 && Math.abs(sum - total) > 0.5 && (
                    <div className="rounded-md border border-amber-500/40 bg-amber-500/10 p-2.5 text-[11px] text-amber-600 dark:text-amber-400">
                      Upfront + equity asset = {formatMoney2(sum, ccy)}, which differs from the total equity of{" "}
                      {formatMoney2(total, ccy)}. Allowed for special conditions — confirm it is intended before
                      generating.
                    </div>
                  )}
                </div>
              )
            })()}
          <DialogFooter>
            <Button variant="outline" onClick={() => setAgTarget(null)}>
              Cancel
            </Button>
            <Button
              className="gap-1"
              onClick={generateAgreement}
              disabled={(() => {
                const u = Number.parseFloat(agUpfrontValue)
                const a = Number.parseFloat(agAssetValue)
                const uu = Number.isFinite(u) ? u : 0
                const aa = Number.isFinite(a) ? a : 0
                // Allow 0 in either field; only block when both are 0/blank or negative.
                const pctTooHigh =
                  (agUpfrontMode === "pct" && uu > 100) || (agAssetMode === "pct" && aa > 100)
                return pctTooHigh || uu < 0 || aa < 0 || uu + aa <= 0
              })()}
            >
              <FileSignature className="h-4 w-4" />
              Generate contract
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={creditTopUpTarget !== null} onOpenChange={(o) => !o && !acting && setCreditTopUpTarget(null)}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <ArrowDownLeft className="h-4 w-4 text-emerald-500" />
              Credit account top-up
            </DialogTitle>
            <DialogDescription className="text-pretty">
              Credit the requested top-up to the client&apos;s Master Account. This posts the funds so their balance
              can cover the transaction — then approve the request to proceed.
            </DialogDescription>
          </DialogHeader>
          {creditTopUpTarget && (
            <div className="space-y-3">
              <div className="rounded-md border border-border bg-muted/30 p-3 text-xs text-muted-foreground">
                Request: <span className="text-foreground">{creditTopUpTarget.label}</span>
                {!creditTopUpTarget.declared && (
                  <span className="mt-1 block text-amber-600 dark:text-amber-400">
                    The client hasn&apos;t confirmed sending the funds yet — only credit once you&apos;ve verified receipt.
                  </span>
                )}
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="credit-topup-amount">Amount to credit ({creditTopUpTarget.currency})</Label>
                <MoneyInput
                  id="credit-topup-amount"
                  value={creditTopUpValue}
                  onValueChange={setCreditTopUpValue}
                  className="text-base md:text-sm"
                  autoFocus
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="credit-topup-note">Note (optional)</Label>
                <Textarea
                  id="credit-topup-note"
                  value={creditTopUpNote}
                  onChange={(e) => setCreditTopUpNote(e.target.value)}
                  placeholder="Receipt reference, sending bank…"
                  className="min-h-16 text-base md:text-sm"
                />
              </div>
            </div>
          )}
          <DialogFooter>
            <Button variant="outline" onClick={() => setCreditTopUpTarget(null)} disabled={acting}>
              Cancel
            </Button>
            <Button className="gap-1" onClick={confirmCreditTopUp} disabled={acting}>
              {acting ? <Loader2 className="h-4 w-4 animate-spin" /> : <ArrowDownLeft className="h-4 w-4" />}
              Credit top-up
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Negotiate leverage PPI premium dialog */}
      <Dialog open={ppiTarget !== null} onOpenChange={(o) => !o && !acting && setPpiTarget(null)}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <Handshake className="h-4 w-4 text-orange-500" />
              Negotiate PPI premium
            </DialogTitle>
            <DialogDescription className="text-pretty">
              Agree a special, lower PPI insurance premium for this leverage line. The exceeded amount is refunded to
              the client&apos;s Master Account immediately, and only the agreed premium remains charged. The client is
              notified of the special treatment.
            </DialogDescription>
          </DialogHeader>
          {ppiTarget && (
            <div className="space-y-3">
              <div className="rounded-md border border-border bg-muted/30 p-3 text-sm">
                <div className="flex items-center justify-between">
                  <span className="text-muted-foreground">Original premium charged</span>
                  <span className="font-mono font-medium tabular-nums text-foreground">
                    {formatMoney2(ppiTarget.original, ppiTarget.currency)}
                  </span>
                </div>
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="ppi-new">New agreed premium ({ppiTarget.currency})</Label>
                <MoneyInput
                  id="ppi-new"
                  value={ppiValue}
                  onValueChange={setPpiValue}
                  className="text-base md:text-sm"
                  autoFocus
                />
              </div>
              <div className="flex items-center justify-between rounded-md border border-emerald-500/30 bg-emerald-500/5 px-3 py-2 text-sm">
                <span className="text-muted-foreground">Refunded to Master Account</span>
                <span className="font-mono font-semibold tabular-nums text-emerald-600 dark:text-emerald-400">
                  {formatMoney2(
                    Math.max(0, Math.round((ppiTarget.original - (Number(ppiValue) || 0) + Number.EPSILON) * 100) / 100),
                    ppiTarget.currency,
                  )}
                </span>
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="ppi-note">Note (optional)</Label>
                <Textarea
                  id="ppi-note"
                  value={ppiNote}
                  onChange={(e) => setPpiNote(e.target.value)}
                  placeholder="Reason for the special arrangement…"
                  className="min-h-16 text-base md:text-sm"
                />
              </div>
            </div>
          )}
          <DialogFooter>
            <Button variant="ghost" onClick={() => setPpiTarget(null)} disabled={acting}>
              Cancel
            </Button>
            <Button onClick={confirmPpiNegotiate} disabled={acting} className="gap-1">
              {acting ? <Loader2 className="h-4 w-4 animate-spin" /> : <Handshake className="h-4 w-4" />}
              Apply &amp; refund
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Negotiate monetization reserve dialog */}
      <Dialog open={resTarget !== null} onOpenChange={(o) => !o && !acting && setResTarget(null)}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <Handshake className="h-4 w-4 text-orange-500" />
              Negotiate blocked reserve
            </DialogTitle>
            <DialogDescription className="text-pretty">
              Agree a special, lower blocked reserve (equity deposit + PPI) for this monetization. The exceeded amount
              is released back to the client&apos;s available balance immediately, and only the agreed reserve stays
              blocked as collateral. The client is notified of the special treatment.
            </DialogDescription>
          </DialogHeader>
          {resTarget && (
            <div className="space-y-3">
              <div className="rounded-md border border-border bg-muted/30 p-3 text-sm">
                <div className="flex items-center justify-between">
                  <span className="text-muted-foreground">Originally blocked</span>
                  <span className="font-mono font-medium tabular-nums text-foreground">
                    {formatMoney2(resTarget.original, resTarget.currency)}
                  </span>
                </div>
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="res-new">New agreed reserve ({resTarget.currency})</Label>
                <MoneyInput
                  id="res-new"
                  value={resValue}
                  onValueChange={setResValue}
                  className="text-base md:text-sm"
                  autoFocus
                />
              </div>
              <div className="flex items-center justify-between rounded-md border border-emerald-500/30 bg-emerald-500/5 px-3 py-2 text-sm">
                <span className="text-muted-foreground">Released to available balance</span>
                <span className="font-mono font-semibold tabular-nums text-emerald-600 dark:text-emerald-400">
                  {formatMoney2(
                    Math.max(0, Math.round((resTarget.original - (Number(resValue) || 0) + Number.EPSILON) * 100) / 100),
                    resTarget.currency,
                  )}
                </span>
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="res-note">Note (optional)</Label>
                <Textarea
                  id="res-note"
                  value={resNote}
                  onChange={(e) => setResNote(e.target.value)}
                  placeholder="Reason for the special arrangement…"
                  className="min-h-16 text-base md:text-sm"
                />
              </div>
            </div>
          )}
          <DialogFooter>
            <Button variant="ghost" onClick={() => setResTarget(null)} disabled={acting}>
              Cancel
            </Button>
            <Button onClick={confirmResNegotiate} disabled={acting} className="gap-1">
              {acting ? <Loader2 className="h-4 w-4 animate-spin" /> : <Handshake className="h-4 w-4" />}
              Apply &amp; release
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Negotiate commodity deal price structure dialog */}
      <Dialog open={dealTarget !== null} onOpenChange={(o) => !o && !acting && setDealTarget(null)}>
        <DialogContent className="flex max-h-[90dvh] max-w-md flex-col overflow-hidden">
          <DialogHeader className="shrink-0">
            <DialogTitle className="flex items-center gap-2">
              <Handshake className="h-4 w-4 text-orange-500" />
              Negotiate price
            </DialogTitle>
            <DialogDescription className="text-pretty">
              Set the oil price per {dealTarget?.unit} and the CIF/FOB term. The buyer pays gross in full; the gross→net
              difference is split 50/50 buyer/seller. Freight and insurance are optional add-on costs per {dealTarget?.unit}.
            </DialogDescription>
          </DialogHeader>
          {dealTarget && dealPreview && (
            <div className="min-h-0 flex-1 space-y-3 overflow-y-auto pr-1">
              <div className="flex items-center justify-between rounded-md border border-border bg-muted/30 p-3 text-sm">
                <span className="text-muted-foreground">Cargo quantity</span>
                <span className="font-mono font-medium tabular-nums text-foreground">
                  {dealTarget.qty.toLocaleString("en-US")} {dealTarget.unit}
                </span>
              </div>

              <div className="space-y-1.5">
                <Label>Trade term</Label>
                <Select value={dealTerm} onValueChange={(v) => setDealTerm(v as "FOB" | "CIF")}>
                  <SelectTrigger className="text-base md:text-sm">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="FOB">FOB — Free On Board</SelectItem>
                    <SelectItem value="CIF">CIF — Cost, Insurance &amp; Freight</SelectItem>
                  </SelectContent>
                </Select>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div className="space-y-1.5">
                  <Label htmlFor="deal-gross">Gross / {dealTarget.unit} ({dealTarget.currency})</Label>
                  <MoneyInput id="deal-gross" value={dealGross} onValueChange={setDealGross} className="text-base md:text-sm" autoFocus />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="deal-net">Net / {dealTarget.unit} ({dealTarget.currency})</Label>
                  <MoneyInput id="deal-net" value={dealNet} onValueChange={setDealNet} className="text-base md:text-sm" />
                </div>
              </div>

              <div className="rounded-md border border-border bg-muted/20 p-2.5">
                <p className="mb-2 text-[11px] font-medium text-muted-foreground">
                  Optional costs — added to the base price, per {dealTarget.unit}
                </p>
                <div className="grid grid-cols-3 gap-2">
                  <div className="space-y-1">
                    <Label htmlFor="deal-freight" className="text-[11px]">Freight</Label>
                    <MoneyInput id="deal-freight" value={dealFreight} onValueChange={setDealFreight} className="text-base md:text-sm" />
                  </div>
                  <div className="space-y-1">
                    <Label htmlFor="deal-ppi" className="text-[11px]">PPI ins.</Label>
                    <MoneyInput id="deal-ppi" value={dealPpi} onValueChange={setDealPpi} className="text-base md:text-sm" />
                  </div>
                  <div className="space-y-1">
                    <Label htmlFor="deal-lloyds" className="text-[11px]">Lloyds</Label>
                    <MoneyInput id="deal-lloyds" value={dealLloyds} onValueChange={setDealLloyds} className="text-base md:text-sm" />
                  </div>
                </div>
              </div>

              <div className="space-y-1 rounded-md border border-orange-500/30 bg-orange-500/5 p-3 text-sm">
                {dealPreview.discountTotal > 0 && (
                  <div className="flex items-center justify-between text-[12px]">
                    <span className="text-muted-foreground">Discount (gross→net)</span>
                    <span className="tabular-nums text-foreground">
                      {formatMoney2(dealPreview.discountTotal, dealTarget.currency)}
                    </span>
                  </div>
                )}
                {dealPreview.discountTotal > 0 && (
                  <div className="flex items-center justify-between text-[12px]">
                    <span className="text-muted-foreground">50/50 split</span>
                    <span className="tabular-nums">
                      <span className="text-emerald-600 dark:text-emerald-400">
                        {formatMoney2(dealPreview.buyerShare, dealTarget.currency)}
                      </span>{" "}
                      buyer / <span className="text-foreground">{formatMoney2(dealPreview.sellerShare, dealTarget.currency)}</span> MCC
                    </span>
                  </div>
                )}
                {dealPreview.costPerUnit > 0 && (
                  <div className="flex items-center justify-between text-[12px]">
                    <span className="text-muted-foreground">Freight + insurance</span>
                    <span className="tabular-nums text-foreground">
                      {formatMoney2(dealPreview.costPerUnit, dealTarget.currency)}/{dealTarget.unit}
                    </span>
                  </div>
                )}
                <div className="mt-1 flex items-center justify-between border-t border-orange-500/20 pt-1.5">
                  <span className="text-muted-foreground">Buyer pays (reserved)</span>
                  <span className="font-mono font-semibold tabular-nums text-foreground">
                    {formatMoney2(dealPreview.reservedTotal, dealTarget.currency)}
                  </span>
                </div>
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="deal-note">Note (optional)</Label>
                <Textarea
                  id="deal-note"
                  value={dealNote}
                  onChange={(e) => setDealNote(e.target.value)}
                  placeholder="Agreed terms with the client…"
                  className="min-h-16 text-base md:text-sm"
                />
              </div>
            </div>
          )}
          <DialogFooter className="shrink-0">
            <Button variant="ghost" onClick={() => setDealTarget(null)} disabled={acting}>
              Cancel
            </Button>
            <Button onClick={confirmDealNegotiate} disabled={acting} className="gap-1">
              {acting ? <Loader2 className="h-4 w-4 animate-spin" /> : <Handshake className="h-4 w-4" />}
              Apply &amp; notify
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Confirm Yield / PPP early termination (negotiated exit cost) dialog */}
      <Dialog open={termTarget !== null} onOpenChange={(o) => !o && !acting && setTermTarget(null)}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <Handshake className="h-4 w-4 text-orange-500" />
              Confirm early termination
            </DialogTitle>
            <DialogDescription className="text-pretty">
              Agree the final exit cost (damages) with the client, then confirm to terminate the program. The client
              keeps all ROI already earned; future ROI stops and the funding is released.
            </DialogDescription>
          </DialogHeader>
          {termTarget && (
            <div className="space-y-4">
              <div className="rounded-md border border-border bg-muted/40 p-3 text-sm">
                <div className="font-medium text-foreground">{termTarget.label}</div>
                <div className="mt-2 grid gap-1 text-xs text-muted-foreground">
                  <div className="flex items-center justify-between gap-2">
                    <span>Invested principal</span>
                    <span className="font-mono tabular-nums text-foreground">
                      {formatMoney2(termTarget.principal, termTarget.currency)}
                    </span>
                  </div>
                  <div className="flex items-center justify-between gap-2">
                    <span>Standard ({(YIELD_EARLY_CANCELLATION_PENALTY_RATE * 100).toFixed(0)}%)</span>
                    <span className="font-mono tabular-nums text-foreground">
                      {formatMoney2(termTarget.suggested, termTarget.currency)}
                    </span>
                  </div>
                  <div className="flex items-center justify-between gap-2">
                    <span>Client proposed</span>
                    <span className="font-mono tabular-nums text-foreground">
                      {formatMoney2(termTarget.proposed, termTarget.currency)}
                    </span>
                  </div>
                </div>
                {termTarget.reason && (
                  <p className="mt-2 text-xs text-muted-foreground">
                    <span className="font-medium text-foreground">Reason: </span>
                    {termTarget.reason}
                  </p>
                )}
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="term-cost">Final agreed exit cost ({termTarget.currency})</Label>
                <MoneyInput
                  id="term-cost"
                  value={termValue}
                  onValueChange={setTermValue}
                  className="text-base md:text-sm"
                />
                <div className="flex flex-wrap gap-2 pt-0.5 text-xs">
                  <button
                    type="button"
                    className="text-orange-600 hover:underline dark:text-orange-400"
                    onClick={() => setTermValue(termTarget.proposed.toFixed(2))}
                  >
                    Use client proposal
                  </button>
                  <span className="text-muted-foreground">·</span>
                  <button
                    type="button"
                    className="text-orange-600 hover:underline dark:text-orange-400"
                    onClick={() => setTermValue(termTarget.suggested.toFixed(2))}
                  >
                    Use standard {(YIELD_EARLY_CANCELLATION_PENALTY_RATE * 100).toFixed(0)}%
                  </button>
                  <span className="text-muted-foreground">·</span>
                  <button
                    type="button"
                    className="text-orange-600 hover:underline dark:text-orange-400"
                    onClick={() => setTermValue("0")}
                  >
                    Waive (0)
                  </button>
                </div>
              </div>
              <div className="rounded-md border border-primary/30 bg-primary/5 p-3">
                <Label htmlFor="term-cashback" className="text-xs">
                  Apply a cashback % to the standard {(YIELD_EARLY_CANCELLATION_PENALTY_RATE * 100).toFixed(0)}% exit cost
                </Label>
                <div className="mt-1.5 flex items-center gap-2">
                  <div className="relative w-28">
                    <Input
                      id="term-cashback"
                      inputMode="decimal"
                      value={termCashback}
                      onChange={(e) => {
                        const raw = e.target.value.replace(/[^0-9.]/g, "")
                        setTermCashback(raw)
                        const pct = Number(raw)
                        if (Number.isFinite(pct) && pct > 0) {
                          setTermValue(applyCashback(termTarget.suggested, Math.min(1, pct / 100)).netFee.toFixed(2))
                        }
                      }}
                      placeholder="0"
                      className="h-10 pr-7 text-base md:text-sm"
                    />
                    <span className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-sm text-muted-foreground">
                      %
                    </span>
                  </div>
                  {Number(termCashback) > 0 && (
                    <span className="text-xs text-emerald-600 dark:text-emerald-400">
                      Net {formatMoney2(applyCashback(termTarget.suggested, Math.min(1, Number(termCashback) / 100)).netFee, termTarget.currency)}{" "}
                      ({formatCashbackPct(Math.min(1, Number(termCashback) / 100))} off)
                    </span>
                  )}
                </div>
                <p className="mt-1 text-[11px] text-muted-foreground">
                  Sets the final agreed exit cost above — you can still edit it directly.
                </p>
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="term-note">Note (optional)</Label>
                <Textarea
                  id="term-note"
                  value={termNote}
                  onChange={(e) => setTermNote(e.target.value)}
                  placeholder="Reason for the agreed figure…"
                  className="min-h-16 text-base md:text-sm"
                />
              </div>
            </div>
          )}
          <DialogFooter>
            <Button variant="ghost" onClick={() => setTermTarget(null)} disabled={acting}>
              Cancel
            </Button>
            <Button onClick={confirmTermination} disabled={acting} className="gap-1">
              {acting ? <Loader2 className="h-4 w-4 animate-spin" /> : <Handshake className="h-4 w-4" />}
              Confirm &amp; terminate
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Revoke approved commodity deal dialog */}
      <Dialog open={returnTarget !== null} onOpenChange={(o) => !o && !acting && setReturnTarget(null)}>
        <DialogContent className="flex max-h-[88dvh] max-w-md flex-col overflow-hidden">
          <DialogHeader className="shrink-0">
            <DialogTitle className="flex items-center gap-2">
              {returnMode === "recall" ? (
                <>
                  <RotateCcw className="h-4 w-4 text-destructive" /> Recall payment
                </>
              ) : (
                <>
                  <Undo2 className="h-4 w-4 text-orange-600" /> Returned by beneficiary bank
                </>
              )}
            </DialogTitle>
            <DialogDescription>
              {returnTarget && returnMode === "recall" ? (
                <>
                  Recall <span className="font-medium text-foreground">{returnTarget.title}</span> on your own decision.
                  The amount sent is credited back to{" "}
                  <span className="font-medium text-foreground">{returnClientName}</span>&apos;s Master Account and the
                  client is notified. The original sending fee is not refunded.
                </>
              ) : returnTarget ? (
                <>
                  The beneficiary bank rejected{" "}
                  <span className="font-medium text-foreground">{returnTarget.title}</span> and returned the funds.
                  Select the reason — the amount is credited back to{" "}
                  <span className="font-medium text-foreground">{returnClientName}</span>&apos;s Master Account and an
                  MT103 return printout is generated (funds return to the platform UBS Geneva master account).
                </>
              ) : null}
            </DialogDescription>
          </DialogHeader>
          <div className="min-h-0 flex-1 space-y-3 overflow-y-auto pr-1">
            <div className="space-y-1.5">
              <label className="text-sm font-medium text-foreground">
                {returnMode === "recall" ? "Recall reason" : "Return reason"}
              </label>
              <Select value={returnReasonCode} onValueChange={setReturnReasonCode}>
                <SelectTrigger>
                  <SelectValue placeholder={returnMode === "recall" ? "Select a recall reason" : "Select a rejection reason"} />
                </SelectTrigger>
                <SelectContent>
                  {(returnMode === "recall" ? PAYMENT_RECALL_REASONS : PAYMENT_RETURN_REASONS).map((r) => (
                    <SelectItem key={r.code} value={r.code}>
                      {r.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1.5">
              <label className="text-sm font-medium text-foreground">Additional note (optional)</label>
              <Textarea
                value={returnNote}
                onChange={(e) => setReturnNote(e.target.value)}
                placeholder={
                  returnMode === "recall"
                    ? "Shown to the client in their notification…"
                    : "Any extra detail from the beneficiary bank's return advice…"
                }
                rows={3}
                className="max-h-40 overflow-y-auto text-base"
              />
            </div>
            {returnMode === "recall" && (
              <label className="flex min-h-11 cursor-pointer items-start gap-3 rounded-md border border-border p-3">
                <Checkbox
                  checked={recallChargeFees}
                  onCheckedChange={(v) => setRecallChargeFees(v === true)}
                  className="mt-0.5"
                />
                <span className="text-sm leading-relaxed text-foreground">
                  Charge return fees (2% transaction fee + 0.50% return fine)
                  <span className="block text-xs text-muted-foreground">
                    Leave unticked to credit the full amount sent with no extra charge.
                  </span>
                </span>
              </label>
            )}
          </div>
          <DialogFooter className="shrink-0">
            <Button variant="ghost" disabled={acting} onClick={() => setReturnTarget(null)}>
              Cancel
            </Button>
            <Button
              className="gap-1 bg-orange-600 text-white hover:bg-orange-700"
              disabled={acting || !returnReasonCode}
              onClick={confirmReturnPayment}
            >
              {acting ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : returnMode === "recall" ? (
                <RotateCcw className="h-4 w-4" />
              ) : (
                <Undo2 className="h-4 w-4" />
              )}
              {returnMode === "recall" ? "Recall & credit back" : "Return funds & generate MT103"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Discuss a pending payment with the co-account member who must approve it */}
      <Dialog open={discussTarget !== null} onOpenChange={(o) => !o && !discussSending && setDiscussTarget(null)}>
        <DialogContent className="flex max-h-[88dvh] max-w-md flex-col overflow-hidden">
          <DialogHeader className="shrink-0">
            <DialogTitle className="flex items-center gap-2">
              <MessagesSquare className="h-4 w-4 text-sky-600" /> Discuss before approving
            </DialogTitle>
            <DialogDescription>
              {discussTarget ? (
                <>
                  This payment was initiated by{" "}
                  <span className="font-medium text-foreground">{discussTarget.initiator}</span>. Open a discussion with
                  the client or any co-account holder — they&apos;ll receive it in Bankeka and can reply before you
                  execute the transfer.
                </>
              ) : null}
            </DialogDescription>
          </DialogHeader>
          <div className="min-h-0 flex-1 overflow-y-auto pr-1">
            {discussLoading ? (
              <div className="flex items-center gap-2 py-6 text-sm text-muted-foreground">
                <Loader2 className="h-4 w-4 animate-spin" /> Loading shared-account members…
              </div>
            ) : discussMembers.length === 0 ? (
              <p className="py-4 text-sm text-muted-foreground">
                No other members are linked to this shared account, so there is no one to route the approval to. You can
                approve or reject the payment directly.
              </p>
            ) : (
              <div className="space-y-3">
                <div className="space-y-1.5">
                  <label className="text-sm font-medium text-foreground">Discuss with</label>
                  <Select value={discussRecipient} onValueChange={setDiscussRecipient}>
                    <SelectTrigger>
                      <SelectValue placeholder="Select who to discuss with" />
                    </SelectTrigger>
                    <SelectContent>
                      {discussMembers.map((m) => (
                        <SelectItem key={m.id} value={m.id}>
                          {m.name} · {m.email} ({m.relationship})
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
                <div className="space-y-1.5">
                  <label className="text-sm font-medium text-foreground">Note (optional)</label>
                  <Textarea
                    value={discussNote}
                    onChange={(e) => setDiscussNote(e.target.value)}
                    placeholder="Any context for the approver…"
                    rows={4}
                    className="max-h-[40dvh] resize-none break-words"
                  />
                </div>
              </div>
            )}
          </div>
          <DialogFooter className="shrink-0">
            <Button variant="ghost" disabled={discussSending} onClick={() => setDiscussTarget(null)}>
              {discussMembers.length === 0 ? "Close" : "Cancel"}
            </Button>
            {discussMembers.length > 0 && (
              <Button
                className="gap-1 bg-sky-600 text-white hover:bg-sky-700"
                disabled={discussSending || !discussRecipient}
                onClick={confirmDiscussPayment}
              >
                {discussSending ? <Loader2 className="h-4 w-4 animate-spin" /> : <MessagesSquare className="h-4 w-4" />}
                Send for approval
              </Button>
            )}
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={revokeTarget !== null} onOpenChange={(o) => !o && !acting && setRevokeTarget(null)}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <Ban className="h-4 w-4 text-destructive" />
              Revoke approved deal
            </DialogTitle>
            <DialogDescription className="text-pretty">
              {revokeTarget ? (
                <>
                  This cancels the approved deal{" "}
                  <span className="font-medium text-foreground">{revokeTarget.label}</span> and releases the
                  reserved funds back to the client&apos;s available balance. The client will be notified. This
                  cannot be undone.
                </>
              ) : null}
            </DialogDescription>
          </DialogHeader>
          <Textarea
            value={revokeReason}
            onChange={(e) => setRevokeReason(e.target.value)}
            placeholder="Optional note for the client and audit trail…"
            className="min-h-24 text-base md:text-sm"
          />
          <DialogFooter>
            <Button variant="ghost" onClick={() => setRevokeTarget(null)} disabled={acting}>
              Keep deal
            </Button>
            <Button variant="destructive" onClick={confirmRevoke} disabled={acting}>
              {acting ? <Loader2 className="mr-1 h-4 w-4 animate-spin" /> : <Ban className="mr-1 h-4 w-4" />}
              Revoke &amp; release funds
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Share commodity deal (read-only) with other clients */}
      <Dialog open={shareTarget !== null} onOpenChange={(o) => !o && !acting && setShareTarget(null)}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <Share2 className="h-4 w-4 text-primary" />
              Share deal with clients
            </DialogTitle>
            <DialogDescription className="text-pretty">
              {shareTarget ? (
                <>
                  Send a <span className="font-medium text-foreground">read-only</span> copy of{" "}
                  <span className="font-medium text-foreground">{shareTarget.label}</span> to the selected
                  clients. It appears in their Commodity Transactions for visibility only — no funds are
                  reserved or moved, and they cannot edit, revoke or act on it.
                </>
              ) : null}
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-3">
            <div className="relative">
              <Search className="pointer-events-none absolute left-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
              <Input
                value={shareSearch}
                onChange={(e) => setShareSearch(e.target.value)}
                placeholder="Search clients by name, company or email…"
                className="pl-8 text-base md:text-sm"
              />
            </div>

            {(() => {
              const q = shareSearch.trim().toLowerCase()
              const recipients = clients.filter((c) => {
                if (shareTarget && c.id === shareTarget.ownerId) return false
                if (!q) return true
                return (
                  c.fullName.toLowerCase().includes(q) ||
                  c.company.toLowerCase().includes(q) ||
                  c.email.toLowerCase().includes(q)
                )
              })
              if (recipients.length === 0) {
                return (
                  <p className="rounded-md border border-dashed border-border py-6 text-center text-sm text-muted-foreground">
                    No matching clients.
                  </p>
                )
              }
              return (
                <ul className="max-h-64 space-y-1 overflow-y-auto rounded-md border border-border p-1">
                  {recipients.map((c) => {
                    const checked = shareSelected.has(c.id)
                    return (
                      <li key={c.id}>
                        <button
                          type="button"
                          onClick={() => toggleShareRecipient(c.id)}
                          className="flex w-full items-center gap-3 rounded-md px-2 py-2 text-left hover:bg-muted"
                        >
                          <Checkbox checked={checked} className="pointer-events-none" aria-hidden />
                          <span className="min-w-0 flex-1">
                            <span className="block truncate text-sm font-medium text-foreground">
                              {c.fullName}
                              {c.company ? <span className="text-muted-foreground"> · {c.company}</span> : null}
                            </span>
                            <span className="block truncate text-xs text-muted-foreground">{c.email}</span>
                          </span>
                        </button>
                      </li>
                    )
                  })}
                </ul>
              )
            })()}

            <p className="text-xs text-muted-foreground">
              {shareSelected.size} client{shareSelected.size === 1 ? "" : "s"} selected
            </p>
          </div>

          <DialogFooter>
            <Button variant="ghost" onClick={() => setShareTarget(null)} disabled={acting}>
              Cancel
            </Button>
            <Button onClick={confirmShare} disabled={acting || shareSelected.size === 0}>
              {acting ? <Loader2 className="mr-1 h-4 w-4 animate-spin" /> : <Share2 className="mr-1 h-4 w-4" />}
              Share read-only
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Client financial-capability snapshot */}
      <Dialog open={clientView.open} onOpenChange={(o) => !o && setClientView((s) => ({ ...s, open: false }))}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <User className="h-4 w-4 text-primary" />
              {clientView.receiver ? "Receiver account & funds" : "Client due diligence"}
            </DialogTitle>
            <DialogDescription className="text-pretty">
              {clientView.receiver
                ? "The beneficiary of this payment, matched by IBAN to their platform account, and the funds currently held in their account."
                : "Account holder and available funds, so you can confirm the client can fund this deal before approving."}
            </DialogDescription>
          </DialogHeader>

          {clientView.loading ? (
            <div className="flex items-center justify-center py-10 text-muted-foreground">
              <Loader2 className="h-5 w-5 animate-spin" />
            </div>
          ) : clientView.error ? (
            <p className="py-6 text-center text-sm text-destructive">{clientView.error}</p>
          ) : clientView.snapshot ? (
            <div className="space-y-4">
              {/* Identity */}
              <div className="rounded-lg border border-border p-3">
                <p className="text-sm font-semibold text-foreground">{clientView.snapshot.fullName}</p>
                {clientView.snapshot.company && clientView.snapshot.company !== "—" && (
                  <p className="text-xs text-muted-foreground">{clientView.snapshot.company}</p>
                )}
                <div className="mt-1.5 flex flex-wrap gap-1.5">
                  {clientView.snapshot.accountBadge && (
                    <Badge variant="outline" className="text-[10px]">
                      {clientView.snapshot.accountBadge}
                    </Badge>
                  )}
                  {clientView.snapshot.relationship && (
                    <Badge variant="secondary" className="text-[10px] capitalize">
                      {clientView.snapshot.relationship}
                    </Badge>
                  )}
                  {clientView.snapshot.country && (
                    <Badge variant="outline" className="text-[10px]">
                      {clientView.snapshot.country}
                    </Badge>
                  )}
                </div>
                {clientView.snapshot.email && (
                  <p className="mt-1.5 text-[11px] text-muted-foreground">{clientView.snapshot.email}</p>
                )}
              </div>

              {/* Available funds */}
              <div>
                <p className="mb-1.5 flex items-center gap-1.5 text-xs font-medium text-muted-foreground">
                  <Wallet className="h-3.5 w-3.5" />
                  Available funds
                </p>
                {clientView.snapshot.balances.length === 0 ? (
                  <p className="rounded-lg border border-dashed border-border p-3 text-center text-xs text-muted-foreground">
                    No ledger balances on record for this account.
                  </p>
                ) : (
                  <ul className="divide-y divide-border rounded-lg border border-border">
                    {clientView.snapshot.balances.map((b) => (
                      <li key={b.currency} className="flex items-center justify-between gap-3 px-3 py-2">
                        <span className="text-xs font-medium text-muted-foreground">{b.currency}</span>
                        <div className="text-right">
                          <p className="text-sm font-semibold tabular-nums text-foreground">
                            {b.currency}{" "}
                            {b.available.toLocaleString("en-US", {
                              minimumFractionDigits: 2,
                              maximumFractionDigits: 2,
                            })}
                          </p>
                          {b.onHold > 0 && (
                            <p className="text-[10px] text-amber-600">
                              {b.currency} {b.onHold.toLocaleString("en-US", { maximumFractionDigits: 2 })} on
                              hold
                            </p>
                          )}
                        </div>
                      </li>
                    ))}
                  </ul>
                )}
              </div>

              <p className="text-[11px] text-muted-foreground">
                {clientView.snapshot.totalEntries} ledger{" "}
                {clientView.snapshot.totalEntries === 1 ? "entry" : "entries"}
                {clientView.snapshot.lastActivity
                  ? ` · last activity ${formatDate(clientView.snapshot.lastActivity)}`
                  : ""}
              </p>
            </div>
          ) : null}

          <DialogFooter>
            <Button variant="outline" onClick={() => setClientView((s) => ({ ...s, open: false }))}>
              Close
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </Card>
  )
}
