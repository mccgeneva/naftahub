// ---------------------------------------------------------------------------
// Customer Investigation — server-side aggregation.
//
// Reconstructs a single customer's COMPLETE, exact-time-order activity for a
// chosen date range by merging TWO authoritative server stores:
//   1. the money ledger (ledger_entries) — every transaction and debit, with
//      the resulting settled balance; and
//   2. the security audit trail (security_audit_events) — logins, approvals,
//      blocks, fees, cashback, instrument movements, document generation,
//      cTrader activity, navigation, etc.
// It also snapshots CURRENT positions (balances, blocked funds, equity saving,
// and live facilities/exposures) so an administrator can inspect what the
// customer holds right now.
//
// Data is isolated per customer (and their shared-pool sub/joint members) and
// read-only — the account holder can never see or alter any of it.
// ---------------------------------------------------------------------------

import "server-only"
import { readLedgerEntries } from "@/lib/ledger-db"
import { resolveDataOwnerIdFor, resolveFinancialMemberIds, resolveAccountProfileById } from "@/lib/session-user"
import { listApprovalsForUsers, type ApprovalRequest } from "@/lib/approvals-db"
import { isLiveRequest } from "@/lib/live-request"
import { KIND_LABELS, type ApprovalKind } from "@/lib/approval-kinds"
import { listAuditEventsInRange } from "@/lib/security-audit-db"
import { listSubAccountsForUser } from "@/lib/sub-account-db"
import { listCustomerRecordEvents } from "@/lib/investigation-records"
import {
  classifyEvent,
  type CustomerInvestigation,
  type InvestigationBalance,
  type InvestigationCategory,
  type InvestigationCompartment,
  type InvestigationCreditHistory,
  type InvestigationFacility,
  type TimelineItem,
} from "@/lib/investigation-types"

const round2 = (n: number) => Math.round(n * 100) / 100

/** Products that create borrowed exposure for the customer. */
const DEBIT_EXPOSURE_KINDS: ApprovalKind[] = [
  "leverage",
  "internal_loan",
  "monetization",
  "project_funding",
  "treasury_lending",
  "debit_termination",
]

/** Investment / credit-side products the customer committed funds or collateral to. */
const CREDIT_EXPOSURE_KINDS: ApprovalKind[] = [
  "ppp",
  "trading_fund",
  "fiduciary",
  "instrument",
  "commodity",
  "dof",
  "dtc",
  "euroclear",
]

/** Absolute cap on merged timeline rows to keep the payload/PDF sane. */
const TIMELINE_CAP = 20000

/** Facility kinds that represent an open position / exposure worth snapshotting. */
const POSITION_KINDS: ApprovalKind[] = [
  "leverage",
  "monetization",
  "project_funding",
  "treasury_lending",
  "internal_loan",
  "instrument",
  "ppp",
  "trading_fund",
  "commodity",
]

/** Merge an approval's payload layers into a flat record for isLiveRequest. */
function livenessRecord(a: ApprovalRequest): { status: string } & Record<string, unknown> {
  const payload = (a.payload ?? {}) as Record<string, unknown>
  const record = (payload.record as Record<string, unknown>) ?? {}
  return { ...record, ...payload, status: a.status }
}

/** Pull a numeric amount + currency out of an audit event's free-form details. */
function amountFromDetails(details: Record<string, unknown> | null): { amount: number | null; currency: string | null } {
  if (!details) return { amount: null, currency: null }
  const rawAmount = details.amount ?? details.value ?? details.total
  let amount: number | null = null
  if (typeof rawAmount === "number" && Number.isFinite(rawAmount)) amount = rawAmount
  else if (typeof rawAmount === "string") {
    const n = Number(rawAmount.replace(/[^0-9.-]/g, ""))
    if (Number.isFinite(n) && n !== 0) amount = n
  }
  const cur = details.currency
  return { amount, currency: typeof cur === "string" && cur ? cur : null }
}

/** Build a concise human description from an audit event's details. */
function describeDetails(details: Record<string, unknown> | null, action: string): string {
  if (!details) return ""
  // Prefer a single human-readable field when present.
  for (const key of ["summary", "description", "details", "reference", "note", "message"]) {
    const v = details[key]
    if (typeof v === "string" && v.trim()) return v.trim().slice(0, 200)
  }
  // Otherwise compose a compact key:value list, skipping noise.
  const skip = new Set(["actingAdmin", "path", "userAgent", "ip", "ipAddress"])
  const parts: string[] = []
  for (const [k, v] of Object.entries(details)) {
    if (skip.has(k)) continue
    if (v === null || v === undefined || v === "") continue
    if (typeof v === "object") continue
    parts.push(`${k}: ${String(v)}`)
    if (parts.length >= 6) break
  }
  const composed = parts.join(" · ")
  return composed ? composed.slice(0, 200) : ""
}

/**
 * Build the full investigation for one customer.
 * @param userId  the selected account (may be a master, sub or joint).
 * @param from    inclusive ISO lower bound (optional).
 * @param to      inclusive ISO upper bound (optional).
 */
export async function buildCustomerInvestigation(
  userId: string,
  from?: string | null,
  to?: string | null,
): Promise<CustomerInvestigation> {
  const [memberIds, ownerId, profile] = await Promise.all([
    resolveFinancialMemberIds(userId),
    resolveDataOwnerIdFor(userId),
    resolveAccountProfileById(userId),
  ])

  const recordOwnerIds = Array.from(new Set([...memberIds, ownerId]))
  const [ledgerAll, approvals, auditEvents, subAccounts, recordItems] = await Promise.all([
    readLedgerEntries(ownerId).catch(() => []),
    listApprovalsForUsers(memberIds).catch(() => [] as ApprovalRequest[]),
    listAuditEventsInRange({ userIds: memberIds, from: from ?? undefined, to: to ?? undefined, limit: TIMELINE_CAP }).catch(
      () => [],
    ),
    listSubAccountsForUser(ownerId).catch(() => []),
    listCustomerRecordEvents(recordOwnerIds, from, to).catch(() => [] as TimelineItem[]),
  ])

  // Sub-account compartment labels (the shared ledger tags each row with an
  // optional sub_account_id; NULL ⇒ the master "Main account" pocket).
  const MAIN = "main"
  const compartmentLabel = (subId: string | undefined | null): { id: string; label: string } => {
    if (!subId) return { id: MAIN, label: "Main account" }
    const s = subAccounts.find((x) => x.id === subId)
    return { id: subId, label: s?.label ? `Sub · ${s.label}` : `Sub-account ${subId.slice(-6)}` }
  }

  // --- Current positions (as of now — independent of the range) -------------
  const byCurrency = new Map<string, InvestigationBalance>()
  for (const e of ledgerAll) {
    const cur = e.currency || "USD"
    const line = byCurrency.get(cur) ?? { currency: cur, available: 0, onHold: 0, equitySaving: 0 }
    if (e.status === "hold") {
      line.onHold += e.amount
      if (e.id.startsWith("EQSAV-")) line.equitySaving += e.amount
    } else {
      line.available += e.direction === "credit" ? e.amount : -e.amount
    }
    byCurrency.set(cur, line)
  }
  const balances: InvestigationBalance[] = Array.from(byCurrency.values())
    .map((b) => ({
      currency: b.currency,
      available: round2(b.available),
      onHold: round2(b.onHold),
      equitySaving: round2(b.equitySaving),
    }))
    .sort((a, b) => Math.abs(b.available) - Math.abs(a.available))

  // Same positions math, but split per pocket (Main account + each sub-account
  // compartment) so the admin sees which pocket holds what.
  const compartmentMap = new Map<string, { id: string; label: string; byCcy: Map<string, InvestigationBalance> }>()
  for (const e of ledgerAll) {
    const { id, label } = compartmentLabel(e.subAccountId)
    const comp = compartmentMap.get(id) ?? { id, label, byCcy: new Map<string, InvestigationBalance>() }
    const cur = e.currency || "USD"
    const line = comp.byCcy.get(cur) ?? { currency: cur, available: 0, onHold: 0, equitySaving: 0 }
    if (e.status === "hold") {
      line.onHold += e.amount
      if (e.id.startsWith("EQSAV-")) line.equitySaving += e.amount
    } else {
      line.available += e.direction === "credit" ? e.amount : -e.amount
    }
    comp.byCcy.set(cur, line)
    compartmentMap.set(id, comp)
  }
  const compartments: InvestigationCompartment[] = Array.from(compartmentMap.values())
    .map((c) => ({
      id: c.id,
      label: c.label,
      balances: Array.from(c.byCcy.values())
        .map((b) => ({
          currency: b.currency,
          available: round2(b.available),
          onHold: round2(b.onHold),
          equitySaving: round2(b.equitySaving),
        }))
        .sort((a, b) => Math.abs(b.available) - Math.abs(a.available)),
    }))
    // Main pocket first, then sub-accounts alphabetically.
    .sort((a, b) => (a.id === MAIN ? -1 : b.id === MAIN ? 1 : a.label.localeCompare(b.label)))

  // Live facilities / exposures grouped by kind.
  const facilityMap = new Map<string, InvestigationFacility>()
  for (const a of approvals) {
    if (!POSITION_KINDS.includes(a.kind)) continue
    if (a.status !== "approved") continue
    if (!isLiveRequest(livenessRecord(a))) continue
    const label = KIND_LABELS[a.kind] ?? a.kind
    const entry =
      facilityMap.get(a.kind) ?? { kind: a.kind, label, liveCount: 0, items: [] as InvestigationFacility["items"] }
    entry.liveCount += 1
    if (entry.items.length < 25) {
      entry.items.push({
        title: a.title || a.summary || label,
        amount: a.amount,
        currency: a.currency,
        status: a.status,
        createdAt: a.createdAt,
      })
    }
    facilityMap.set(a.kind, entry)
  }
  const facilities = Array.from(facilityMap.values()).sort((a, b) => b.liveCount - a.liveCount)

  // Lifetime credit history: every request ever made per financing product,
  // regardless of the selected date range.
  type HistoryAcc = InvestigationCreditHistory & { totals: Map<string, number> }
  const historyMap = new Map<string, HistoryAcc>()
  for (const a of approvals) {
    const exposure = DEBIT_EXPOSURE_KINDS.includes(a.kind)
      ? "Debit"
      : CREDIT_EXPOSURE_KINDS.includes(a.kind)
        ? "Credit"
        : null
    if (!exposure) continue
    const h: HistoryAcc =
      historyMap.get(a.kind) ??
      {
        kind: a.kind,
        label: KIND_LABELS[a.kind] ?? a.kind,
        exposure,
        requested: 0,
        approved: 0,
        rejected: 0,
        cancelled: 0,
        pending: 0,
        live: 0,
        closed: 0,
        approvedTotals: [],
        firstRequestedAt: null,
        lastRequestedAt: null,
        totals: new Map<string, number>(),
      }
    h.requested += 1
    const status = String(a.status)
    if (status === "approved") {
      h.approved += 1
      if (isLiveRequest(livenessRecord(a))) h.live += 1
      else h.closed += 1
      if (typeof a.amount === "number" && Number.isFinite(a.amount)) {
        const cur = a.currency || "EUR"
        h.totals.set(cur, (h.totals.get(cur) ?? 0) + a.amount)
      }
    } else if (status === "rejected") h.rejected += 1
    else if (status === "cancelled") h.cancelled += 1
    else h.pending += 1
    if (!h.firstRequestedAt || a.createdAt < h.firstRequestedAt) h.firstRequestedAt = a.createdAt
    if (!h.lastRequestedAt || a.createdAt > h.lastRequestedAt) h.lastRequestedAt = a.createdAt
    historyMap.set(a.kind, h)
  }
  const creditHistory: InvestigationCreditHistory[] = Array.from(historyMap.values())
    .map(({ totals, ...h }) => ({
      ...h,
      approvedTotals: Array.from(totals.entries())
        .map(([currency, amount]) => ({ currency, amount: round2(amount) }))
        .sort((x, y) => y.amount - x.amount),
    }))
    .sort((x, y) => (x.exposure === y.exposure ? y.requested - x.requested : x.exposure === "Debit" ? -1 : 1))

  // --- Chronological timeline (merged ledger + audit trail) -----------------
  // Ledger: run a cumulative SETTLED balance PER POCKET+currency over the FULL
  // ledger (ascending) so each in-range money movement carries the resulting
  // balance of its own pocket (master vs a sub-account), then keep the rows in
  // range. Keying per pocket is what makes a sub-account's balance independent
  // of the master's.
  const ledgerAsc = [...ledgerAll].sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0))
  const running: Record<string, number> = {}
  const ledgerItems: TimelineItem[] = []
  for (const e of ledgerAsc) {
    const cur = e.currency || "USD"
    const pocket = compartmentLabel(e.subAccountId)
    const key = `${pocket.id}\u0000${cur}`
    if (running[key] === undefined) running[key] = 0
    const signed = e.direction === "credit" ? e.amount : -e.amount
    if (e.status !== "hold") running[key] += signed
    const inRange = (!from || e.date >= from) && (!to || e.date <= to)
    if (!inRange) continue
    const held = e.status === "hold"
    const section = e.category || "Transaction"
    const type = held
      ? e.direction === "credit"
        ? "Hold (credit)"
        : "Blocked (debit)"
      : e.direction === "credit"
        ? "Credit"
        : "Debit"
    const description = [e.counterparty, e.comment].filter(Boolean).join(" — ") || e.reference || e.id
    const amount = round2(signed)
    ledgerItems.push({
      at: e.date,
      source: "Ledger",
      section,
      type,
      category: classifyEvent({ source: "Ledger", section, type, description, amount, status: e.status }),
      description,
      amount,
      currency: cur,
      status: e.status,
      balanceAfter: held ? null : round2(running[key]),
      ref: e.reference || e.id,
      ip: null,
      device: null,
      actor: null,
      compartmentId: pocket.id,
      compartment: pocket.label,
    })
  }

  // Audit events: already range-filtered + ascending from the DB.
  const memberLabel = new Map<string, string>()
  memberLabel.set(userId, profile.fullName || profile.company || profile.email || userId)
  // Nothing is filtered out: logins, failed logins, logouts and Face ID are all
  // kept. Administrator maintenance (impersonation) sessions are kept too, but
  // attributed to the administrator so they are never mistaken for the
  // customer's own actions.
  const isMaintenanceEvent = (e: (typeof auditEvents)[number]): boolean => {
    const actingAdmin = e.details && typeof e.details.actingAdmin === "string" ? e.details.actingAdmin : ""
    if (actingAdmin) return true
    const hay = `${e.action ?? ""} ${describeDetails(e.details, e.action)}`.toLowerCase()
    return /signed in as .+ for maintenance|impersonation session|maintenance session/.test(hay)
  }
  const activityItems: TimelineItem[] = auditEvents.map((e) => {
    const { amount, currency } = amountFromDetails(e.details)
    const device = [e.deviceType, e.os, e.browser].filter(Boolean).join(" / ") || null
    const maintenance = isMaintenanceEvent(e)
    const actingAdmin = e.details && typeof e.details.actingAdmin === "string" ? e.details.actingAdmin : ""
    const section = maintenance ? `Administrator · ${e.category || "Activity"}` : e.category || "Activity"
    const type = e.action || "Event"
    const description = describeDetails(e.details, e.action)
    return {
      at: e.createdAt,
      source: "Activity" as const,
      section,
      type,
      category: classifyEvent({ source: "Activity", section, type, description, amount, status: null }),
      description,
      amount,
      currency,
      status: null,
      balanceAfter: null,
      ref: e.id,
      ip: e.ipAddress,
      device,
      actor: maintenance
        ? `Administrator${actingAdmin ? ` (${actingAdmin})` : ""} — maintenance session`
        : e.account || (e.userId && memberLabel.get(e.userId)) || e.userId || null,
      compartmentId: "",
      compartment: "",
    }
  })

  // Approval requests → narrative "applied for X" + "X approved/rejected"
  // events. This is what turns the log into a readable story ("applied for a
  // 1:10 leverage line", "purchased a BG", "went into yield with the BG") on
  // top of the raw money movements the ledger already provides.
  const approvalItems: TimelineItem[] = []
  const decidedVerb: Record<string, string> = {
    approved: "approved",
    rejected: "rejected",
    cancelled: "cancelled",
    canceled: "cancelled",
    awaiting_master: "awaiting master approval",
  }
  for (const a of approvals) {
    const label = KIND_LABELS[a.kind] ?? a.kind
    const detail = [a.summary, a.title]
      .map((s) => (typeof s === "string" ? s.trim() : ""))
      .filter(Boolean)
      .filter((v, i, arr) => arr.indexOf(v) === i)
      .join(" — ")
    const amt = a.amount ?? null
    const cur = a.currency ?? null
    // "Applied for …" — at submission time.
    if (a.createdAt && (!from || a.createdAt >= from) && (!to || a.createdAt <= to)) {
      const description = detail ? `Applied — ${detail}` : `Applied for ${label}`
      approvalItems.push({
        at: a.createdAt,
        source: "Activity",
        section: label,
        type: "Applied",
        category: classifyEvent({ source: "Activity", section: label, type: "Applied", description, amount: amt, status: null }),
        description,
        amount: amt,
        currency: cur,
        status: "pending",
        balanceAfter: null,
        ref: a.id,
        ip: null,
        device: null,
        actor: (a.initiatedByName || (a.userId && memberLabel.get(a.userId))) ?? null,
        compartmentId: "",
        compartment: "",
      })
    }
    // Decision — at decision time, when actually decided.
    const verb = decidedVerb[a.status]
    if (verb && a.decidedAt && (!from || a.decidedAt >= from) && (!to || a.decidedAt <= to)) {
      const description = `${label} ${verb}${a.decisionNote ? ` — ${a.decisionNote}` : ""}`
      approvalItems.push({
        at: a.decidedAt,
        source: "Activity",
        section: label,
        type: verb === "approved" ? "Approved" : verb === "rejected" ? "Rejected" : "Decision",
        category: classifyEvent({ source: "Activity", section: label, type: verb, description, amount: amt, status: null }),
        description,
        amount: amt,
        currency: cur,
        status: a.status,
        balanceAfter: null,
        ref: a.id,
        ip: null,
        device: null,
        actor: a.decidedBy || null,
        compartmentId: "",
        compartment: "",
      })
    }
  }

  const merged = [...ledgerItems, ...activityItems, ...approvalItems, ...recordItems].sort((a, b) => {
    if (a.at < b.at) return -1
    if (a.at > b.at) return 1
    // Stable tiebreak: money movements before activity at the same instant.
    if (a.source !== b.source) return a.source === "Ledger" ? -1 : 1
    return 0
  })
  const truncated = merged.length > TIMELINE_CAP
  const timeline = truncated ? merged.slice(0, TIMELINE_CAP) : merged

  // Per-category tally over the (capped) timeline that is shown / exported.
  const catCounts = new Map<InvestigationCategory, number>()
  for (const t of timeline) catCounts.set(t.category, (catCounts.get(t.category) ?? 0) + 1)
  const byCategory = Array.from(catCounts.entries())
    .map(([category, count]) => ({ category, count }))
    .sort((a, b) => b.count - a.count)

  return {
    userId,
    account: profile.fullName || profile.company || profile.email || userId,
    company: profile.company || "",
    email: profile.email || "",
    accountBadge: profile.accountBadge || "",
    relationship: profile.relationship || "",
    memberIds,
    range: { from: from ?? null, to: to ?? null },
    balances,
    compartments,
    facilities,
    creditHistory,
    timeline,
    counts: {
      total: timeline.length,
      ledger: ledgerItems.length,
      activity: activityItems.length + approvalItems.length + recordItems.length,
    },
    byCategory,
    truncated,
    generatedAt: new Date().toISOString(),
  }
}
