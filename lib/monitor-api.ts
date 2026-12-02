// ---------------------------------------------------------------------------
// Investor-monitor API (spec "mcc-btp.app API Specification v1").
//
// Shared guards and data builders for the read-only /api/v1 monitor routes:
//   POST /auth/verify, GET /me, GET /investments, GET /investments/{id}/ledger
//
// Rules enforced here:
//   - HTTPS only (plain HTTP refused, localhost dev excepted).
//   - Server-to-server: caller IP must be on MONITOR_API_ALLOWED_IPS
//     (default 45.76.35.97). Others get 403.
//   - Rate limits: 60/min per key, 20/min per IP for /auth/verify → 429 +
//     Retry-After. Counters live in Postgres so every serverless instance agrees.
//   - Lockout: 5 failed verifies for one email in 15 min → 429 for 15 min.
//   - Read-only: nothing here moves money or changes data (except counters).
//   - Keys, passwords and request bodies are never logged.
// ---------------------------------------------------------------------------

import "server-only"
import { createHash, timingSafeEqual } from "node:crypto"
import { NextResponse } from "next/server"
import { query } from "@/lib/db"
import { authenticateApiRequest } from "@/lib/api-request-auth"
import { getDynamicUserById, type DynamicUserRecord } from "@/lib/admin-users-db"
import type { ApiKeyRecord, ApiKeyScope } from "@/lib/api-keys-db"
import { listApprovalsForUsers, type ApprovalRequest } from "@/lib/approvals-db"
import { resolveFinancialMemberIds, resolveDataOwnerIdFor } from "@/lib/session-user"
import { readLedgerEntries } from "@/lib/ledger-db"
import { convertCurrency } from "@/lib/fx"
import { isLiveRequest } from "@/lib/live-request"
import {
  tradingFundCapitalDebitId,
  tradingFundReturnId,
  tradingFundCommissionId,
  tradingFundPenaltyId,
  tradingFundChargesId,
} from "@/lib/trading-fund"

export const TOKEN_SIZE_EUR = 10_000
const DEFAULT_ALLOWED_IPS = ["45.76.35.97"]
const KEY_LIMIT_PER_MIN = 60
const VERIFY_IP_LIMIT_PER_MIN = 20
const LOCKOUT_ATTEMPTS = 5
const LOCKOUT_WINDOW_MS = 15 * 60_000

export function apiError(status: number, code: string, message: string, headers?: Record<string, string>) {
  return NextResponse.json({ ok: false, error: { code, message } }, { status, headers })
}

// --- Transport + IP guard ---------------------------------------------------

export function callerIp(req: Request): string {
  const h = req.headers
  return (
    h.get("x-vercel-forwarded-for")?.split(",")[0]?.trim() ||
    h.get("x-forwarded-for")?.split(",")[0]?.trim() ||
    h.get("x-real-ip")?.trim() ||
    ""
  )
}

function allowedIps(): string[] {
  const raw = process.env.MONITOR_API_ALLOWED_IPS
  if (!raw) return DEFAULT_ALLOWED_IPS
  return raw
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean)
}

function isLocalhost(req: Request): boolean {
  const host = new URL(req.url).hostname
  return host === "localhost" || host === "127.0.0.1"
}

/** HTTPS + IP allowlist. Returns an error Response, or null when allowed. */
export function guardTransport(req: Request): NextResponse | null {
  if (isLocalhost(req)) return null
  const proto = req.headers.get("x-forwarded-proto") ?? new URL(req.url).protocol.replace(":", "")
  if (proto !== "https") return apiError(403, "https_required", "HTTPS is required.")
  const ip = callerIp(req)
  if (!ip || !allowedIps().includes(ip)) {
    return apiError(403, "ip_not_allowed", "This endpoint only accepts calls from the allowlisted monitor server.")
  }
  return null
}

// --- Rate limiting (Postgres fixed window) -----------------------------------

let tablesReady = false
async function ensureTables() {
  if (tablesReady) return
  await query(`CREATE TABLE IF NOT EXISTS monitor_api_rate (
    bucket text NOT NULL, window_start bigint NOT NULL, hits int NOT NULL DEFAULT 0,
    PRIMARY KEY (bucket, window_start))`)
  await query(`CREATE TABLE IF NOT EXISTS monitor_api_lockout (
    email_hash text PRIMARY KEY, failures int NOT NULL DEFAULT 0,
    first_failed_at timestamptz, locked_until timestamptz)`)
  tablesReady = true
}

/** Count one hit; returns seconds to wait when over `limit`, else null. */
async function hit(bucket: string, limit: number): Promise<number | null> {
  await ensureTables()
  const now = Date.now()
  const windowStart = Math.floor(now / 60_000) * 60_000
  const { rows } = await query(
    `INSERT INTO monitor_api_rate (bucket, window_start, hits) VALUES ($1,$2,1)
     ON CONFLICT (bucket, window_start) DO UPDATE SET hits = monitor_api_rate.hits + 1
     RETURNING hits`,
    [bucket, windowStart],
  )
  if (Math.random() < 0.02) {
    query(`DELETE FROM monitor_api_rate WHERE window_start < $1`, [windowStart - 10 * 60_000]).catch(() => {})
  }
  const hits = Number(rows[0]?.hits ?? 0)
  if (hits <= limit) return null
  return Math.max(1, Math.ceil((windowStart + 60_000 - now) / 1000))
}

function tooMany(retryAfter: number, code = "rate_limited", message = "Too many requests. Try again later.") {
  return apiError(429, code, message, { "Retry-After": String(retryAfter) })
}

export async function limitVerifyIp(req: Request): Promise<NextResponse | null> {
  const wait = await hit(`verify-ip:${callerIp(req) || "unknown"}`, VERIFY_IP_LIMIT_PER_MIN).catch(() => null)
  return wait ? tooMany(wait) : null
}

// --- Lockout -----------------------------------------------------------------

function emailHash(email: string) {
  return createHash("sha256").update(email.trim().toLowerCase(), "utf8").digest("hex")
}

/** Seconds remaining on a lockout, or null when not locked. */
export async function lockoutRemaining(email: string): Promise<number | null> {
  await ensureTables()
  const { rows } = await query(`SELECT locked_until FROM monitor_api_lockout WHERE email_hash = $1`, [emailHash(email)])
  const until = rows[0]?.locked_until ? new Date(rows[0].locked_until as string).getTime() : 0
  return until > Date.now() ? Math.ceil((until - Date.now()) / 1000) : null
}

export async function recordVerifyFailure(email: string): Promise<void> {
  await ensureTables()
  const h = emailHash(email)
  const { rows } = await query(`SELECT failures, first_failed_at FROM monitor_api_lockout WHERE email_hash = $1`, [h])
  const first = rows[0]?.first_failed_at ? new Date(rows[0].first_failed_at as string).getTime() : 0
  const inWindow = first && Date.now() - first < LOCKOUT_WINDOW_MS
  const failures = inWindow ? Number(rows[0].failures) + 1 : 1
  const firstAt = inWindow ? new Date(first) : new Date()
  const lockedUntil = failures >= LOCKOUT_ATTEMPTS ? new Date(Date.now() + LOCKOUT_WINDOW_MS) : null
  await query(
    `INSERT INTO monitor_api_lockout (email_hash, failures, first_failed_at, locked_until)
     VALUES ($1,$2,$3,$4)
     ON CONFLICT (email_hash) DO UPDATE SET failures = $2, first_failed_at = $3, locked_until = $4`,
    [h, failures, firstAt, lockedUntil],
  )
}

export async function clearVerifyFailures(email: string): Promise<void> {
  await ensureTables()
  await query(`DELETE FROM monitor_api_lockout WHERE email_hash = $1`, [emailHash(email)])
}

/** Constant-time string compare (hashes first so lengths always match). */
export function safeEqual(a: string, b: string): boolean {
  const x = createHash("sha256").update(a, "utf8").digest()
  const y = createHash("sha256").update(b, "utf8").digest()
  return timingSafeEqual(x, y)
}

// --- Bearer-key guard for /me and /investments -------------------------------

export type MonitorAuth = { ok: true; key: ApiKeyRecord; owner: DynamicUserRecord } | { ok: false; response: NextResponse }

/**
 * Full guard for a Bearer route: transport → key + scope → per-key rate limit →
 * the key must be user-bound (the monitor only ever reads its owner's data).
 */
export async function authenticateMonitor(req: Request, scope: ApiKeyScope): Promise<MonitorAuth> {
  const blocked = guardTransport(req)
  if (blocked) return { ok: false, response: blocked }

  const auth = await authenticateApiRequest(req, scope)
  if (!auth.ok) return auth

  const wait = await hit(`key:${auth.key.id}`, KEY_LIMIT_PER_MIN).catch(() => null)
  if (wait) return { ok: false, response: tooMany(wait) }

  if (!auth.key.ownerUserId) {
    return { ok: false, response: apiError(403, "user_key_required", "Use a key bound to one user account.") }
  }
  const owner = await getDynamicUserById(auth.key.ownerUserId).catch(() => undefined)
  if (!owner) return { ok: false, response: apiError(404, "owner_not_found", "The account bound to this key no longer exists.") }
  return { ok: true, key: auth.key, owner }
}

export function monitorStatus(status: string): "active" | "suspended" | "closed" {
  if (status === "active") return "active"
  if (status === "closed" || status === "deleted" || status === "rejected") return "closed"
  return "suspended"
}

// --- Pagination ----------------------------------------------------------------

export function readPage(req: Request): { limit: number; offset: number } {
  const p = new URL(req.url).searchParams
  const limit = Math.min(100, Math.max(1, Number.parseInt(p.get("limit") || "50", 10) || 50))
  let offset = 0
  const cursor = p.get("cursor")
  if (cursor) {
    const n = Number.parseInt(Buffer.from(cursor, "base64url").toString("utf8"), 10)
    if (Number.isFinite(n) && n > 0) offset = n
  }
  return { limit, offset }
}

export function nextCursor(offset: number, limit: number, total: number): string | null {
  const next = offset + limit
  return next < total ? Buffer.from(String(next), "utf8").toString("base64url") : null
}

// --- Investments -----------------------------------------------------------------

export interface MonitorInvestment {
  id: string
  product: string
  status: "pending" | "active" | "closed" | "cancelled"
  amount_eur: number
  token_count: number
  original_currency: string
  original_amount: number
  start_date: string
  end_date: string | null
}

const round2 = (n: number) => Math.round(n * 100) / 100
const isoDate = (v: string | null | undefined) => (v ? new Date(v).toISOString().slice(0, 10) : null)

function merged(req: ApprovalRequest): Record<string, unknown> {
  const payload = (req.payload ?? {}) as Record<string, unknown>
  const record = (payload.record ?? {}) as Record<string, unknown>
  return { ...payload, ...record, status: req.status }
}

function investmentStatus(req: ApprovalRequest): MonitorInvestment["status"] {
  if (req.status === "pending" || req.status === "awaiting_master") return "pending"
  if (req.status === "approved") return isLiveRequest(merged(req) as { status?: string }) ? "active" : "closed"
  return "cancelled"
}

function toInvestment(req: ApprovalRequest): MonitorInvestment {
  const m = merged(req)
  const currency = String(m.currency ?? req.currency ?? "EUR").toUpperCase()
  const amount = Number(m.amount ?? req.amount ?? 0) || 0
  const amountEur = round2(currency === "EUR" ? amount : convertCurrency(amount, currency, "EUR"))
  const status = investmentStatus(req)
  const endRaw = (m.closedAt ?? m.exitedAt ?? m.cancelledAt ?? null) as string | null
  return {
    id: req.id,
    product: String(m.fundName ?? m.productName ?? "NAFTAhub Treuhand AG LIMITED"),
    status,
    amount_eur: amountEur,
    token_count: Math.floor(amountEur / TOKEN_SIZE_EUR),
    original_currency: currency,
    original_amount: round2(amount),
    start_date: isoDate(req.decidedAt ?? req.createdAt) ?? "",
    end_date: status === "closed" || status === "cancelled" ? isoDate(endRaw ?? req.decidedAt) : null,
  }
}

/** All of the owner's Treuhand investments (whole shared account), newest first. */
export async function listOwnerInvestments(ownerId: string): Promise<{ list: MonitorInvestment[]; raw: ApprovalRequest[] }> {
  const ids = await resolveFinancialMemberIds(ownerId)
  const raw = (await listApprovalsForUsers(ids, "trading_fund")).sort(
    (a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime(),
  )
  return { list: raw.map(toInvestment), raw }
}

export function investmentTotals(list: MonitorInvestment[]) {
  const live = list.filter((i) => i.status === "active" || i.status === "pending")
  const invested = round2(live.reduce((s, i) => s + i.amount_eur, 0))
  return {
    count: list.length,
    active_count: list.filter((i) => i.status === "active").length,
    invested_eur: invested,
    token_count: live.reduce((s, i) => s + i.token_count, 0),
  }
}

export interface MonitorLedgerEntry {
  entry_id: string
  date: string
  type: "deposit" | "withdrawal" | "adjustment"
  amount_eur: number
}

/**
 * Dated capital movements for one investment. ROI credits are deliberately
 * excluded (no return figures are shown to investors in this phase).
 */
export async function investmentLedger(ownerId: string, req: ApprovalRequest): Promise<MonitorLedgerEntry[]> {
  const ledgerOwner = await resolveDataOwnerIdFor(req.userId || ownerId)
  const entries = await readLedgerEntries(ledgerOwner)
  const map: Record<string, MonitorLedgerEntry["type"]> = {
    [tradingFundCapitalDebitId(req.id)]: "deposit",
    [tradingFundReturnId(req.id)]: "withdrawal",
    [tradingFundCommissionId(req.id)]: "adjustment",
    [tradingFundPenaltyId(req.id)]: "adjustment",
    [tradingFundChargesId(req.id)]: "adjustment",
  }
  return entries
    .filter((e) => map[e.id] && e.status === "completed")
    .map((e) => {
      const type = map[e.id]
      const eur = round2(e.currency === "EUR" ? e.amount : convertCurrency(e.amount, e.currency, "EUR"))
      return { entry_id: e.id, date: isoDate(e.date) ?? "", type, amount_eur: type === "adjustment" ? -eur : eur }
    })
    .sort((a, b) => a.date.localeCompare(b.date))
}
