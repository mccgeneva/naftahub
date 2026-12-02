// Read-only portfolio builders for the /api/v1 monitor routes (scope "portfolio").
// Everything is scoped to the key owner's shared account (master + subs + joints)
// and nothing here writes data.

import "server-only"
import type { LedgerEntry } from "@/lib/ledger-store"
import { readLedgerEntries } from "@/lib/ledger-db"
import { listApprovalsForUsers, type ApprovalRequest } from "@/lib/approvals-db"
import type { ApprovalKind } from "@/lib/approval-kinds"
import { resolveDataOwnerIdFor, resolveFinancialMemberIds } from "@/lib/session-user"
import { convertCurrency } from "@/lib/fx"
import { isLiveRequest } from "@/lib/live-request"

const round2 = (n: number) => Math.round(n * 100) / 100
const toEur = (amount: number, currency: string) =>
  round2(currency === "EUR" ? amount : convertCurrency(amount, currency, "EUR"))
const iso = (v: unknown) => (typeof v === "string" && v ? new Date(v).toISOString() : null)
const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : Number(v) || 0)

// --- Accounts & transactions ----------------------------------------------------

export async function ownerLedger(ownerId: string): Promise<LedgerEntry[]> {
  return readLedgerEntries(await resolveDataOwnerIdFor(ownerId))
}

export interface AccountBalance {
  currency: string
  balance: number
  reserved: number
  available: number
  locked_credits: number
  balance_eur: number
}

export function balancesFromLedger(entries: LedgerEntry[]): { accounts: AccountBalance[]; total_eur: number } {
  const map = new Map<string, { settled: number; reserved: number; locked: number }>()
  for (const e of entries) {
    if (e.subAccountId) continue
    const cur = (e.currency || "EUR").toUpperCase()
    const row = map.get(cur) ?? { settled: 0, reserved: 0, locked: 0 }
    if (e.status === "completed") row.settled += e.direction === "credit" ? e.amount : -e.amount
    else if (e.status === "hold") {
      if (e.direction === "debit") row.reserved += e.amount
      else row.locked += e.amount
    }
    map.set(cur, row)
  }
  const accounts = [...map.entries()]
    .map(([currency, r]) => ({
      currency,
      balance: round2(r.settled),
      reserved: round2(r.reserved),
      available: round2(r.settled - r.reserved),
      locked_credits: round2(r.locked),
      balance_eur: toEur(r.settled, currency),
    }))
    .sort((a, b) => (a.currency === "EUR" ? -1 : b.currency === "EUR" ? 1 : a.currency.localeCompare(b.currency)))
  return { accounts, total_eur: round2(accounts.reduce((s, a) => s + a.balance_eur, 0)) }
}

export interface ApiTransaction {
  entry_id: string
  date: string
  direction: "credit" | "debit"
  status: string
  amount: number
  currency: string
  amount_eur: number
  category: string | null
  counterparty: string | null
  reference: string | null
  description: string | null
}

export function toTransaction(e: LedgerEntry): ApiTransaction {
  return {
    entry_id: e.id,
    date: e.date,
    direction: e.direction,
    status: e.status,
    amount: round2(e.amount),
    currency: e.currency,
    amount_eur: toEur(e.amount, e.currency),
    category: e.category ?? null,
    counterparty: e.counterparty || null,
    reference: e.reference ?? null,
    description: e.comment ?? null,
  }
}

const TRADING_RE = /trad|ctrader|wallet|position|margin/i
export function isTradingEntry(e: LedgerEntry): boolean {
  return TRADING_RE.test(`${e.category ?? ""} ${e.counterparty ?? ""}`) && !/treuhand|trading fund/i.test(e.category ?? "")
}

// --- Facilities (approvals) ---------------------------------------------------------

function merged(req: ApprovalRequest): Record<string, unknown> {
  const payload = (req.payload ?? {}) as Record<string, unknown>
  const record = (payload.record ?? {}) as Record<string, unknown>
  return { ...payload, ...record, status: req.status }
}

export function facilityStatus(req: ApprovalRequest): "pending" | "active" | "closed" | "rejected" | "cancelled" {
  if (req.status === "pending" || req.status === "awaiting_master") return "pending"
  if (req.status === "approved") return isLiveRequest(merged(req) as { status?: string }) ? "active" : "closed"
  if (req.status === "rejected") return "rejected"
  return "cancelled"
}

export async function ownerApprovals(ownerId: string, kinds: ApprovalKind[]): Promise<ApprovalRequest[]> {
  const ids = await resolveFinancialMemberIds(ownerId)
  const lists = await Promise.all(kinds.map((k) => listApprovalsForUsers(ids, k)))
  return lists.flat().sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime())
}

function base(req: ApprovalRequest) {
  const m = merged(req)
  const currency = String(m.currency ?? req.currency ?? "EUR").toUpperCase()
  return { m, currency }
}

export function toLeverage(req: ApprovalRequest) {
  const { m, currency } = base(req)
  const equity = num(m.equity)
  const borrowed = num(m.borrowedAmount ?? m.amount ?? req.amount)
  return {
    id: req.id,
    kind: req.kind,
    product: req.title,
    status: facilityStatus(req),
    currency,
    equity: round2(equity),
    leverage_ratio: m.leverageRatio != null ? num(m.leverageRatio) : null,
    borrowed: round2(borrowed),
    borrowed_eur: toEur(borrowed, currency),
    funding_source: (m.account as string) ?? null,
    collateral_instrument_id:
      (m.pledgedInstrumentId as string) ?? (m.collateralInstrumentId as string) ?? (m.instrumentId as string) ?? null,
    requested_at: iso(req.createdAt),
    decided_at: iso(req.decidedAt),
    closed_at: iso(m.closedAt ?? m.settledAt ?? m.reversedAt),
  }
}

export function toYield(req: ApprovalRequest) {
  const { m, currency } = base(req)
  const amount = num(m.amount ?? req.amount)
  return {
    id: req.id,
    program: String(m.programName ?? m.name ?? req.title),
    status: facilityStatus(req),
    currency,
    amount: round2(amount),
    amount_eur: toEur(amount, currency),
    expected_return: (m.expectedReturn as string) ?? null,
    return_frequency: (m.returnFrequency as string) ?? null,
    duration: (m.duration as string) ?? null,
    funding_instrument_id: (m.fundingInstrumentId as string) ?? null,
    roi_locked_until_maturity: m.leverageFunded === true,
    started_at: iso(req.decidedAt ?? req.createdAt),
    ended_at: iso(m.cancelledAt ?? m.settledAt ?? m.closedAt),
  }
}

export function toInstrument(req: ApprovalRequest) {
  const payload = (req.payload ?? {}) as Record<string, unknown>
  const inst = ((payload.issuedByAdmin ? payload.instrument : (payload.record ?? payload.instrument)) ??
    {}) as Record<string, unknown>
  const currency = String(inst.currency ?? req.currency ?? "EUR").toUpperCase()
  const face = num(inst.faceValue ?? req.amount)
  const status =
    req.status === "approved" ? (payload.transferredTo ? "transferred" : "active") : facilityStatus(req)
  return {
    id: String(inst.id ?? req.id),
    approval_id: req.id,
    type: (inst.type as string) ?? null,
    type_full: (inst.typeFull as string) ?? null,
    issuer: (inst.issuer as string) ?? null,
    rating: (inst.rating as string) ?? null,
    isin: (inst.isin as string) ?? null,
    face_value: round2(face),
    currency,
    face_value_eur: toEur(face, currency),
    issued_date: iso(inst.issuedDate ?? req.decidedAt),
    expiry_date: iso(inst.expiryDate),
    status,
  }
}

export const LEVERAGE_KINDS: ApprovalKind[] = [
  "leverage",
  "internal_loan",
  "monetization",
  "project_funding",
  "treasury_lending",
] as ApprovalKind[]
