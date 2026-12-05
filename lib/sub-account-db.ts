import "server-only"
import { query } from "@/lib/db"
import type { SubAccount, SubAccountStatus, SubAccountVerification, SubAccountDoc, SubAccountExtraction } from "@/lib/sub-account-types"
import { buildSubAccountFeeEntries } from "@/lib/sub-account-fees"
import { upsertLedgerEntry, readLedgerEntries, deleteLedgerEntry } from "@/lib/ledger-db"
import type { LedgerEntry } from "@/lib/ledger-store"

/** Coerce a jsonb column (already parsed by node-postgres, or a JSON string) into
 *  the document array shape, tolerating null/legacy values. */
function parseDocs(value: unknown): SubAccountDoc[] | undefined {
  if (!value) return undefined
  let arr: unknown = value
  if (typeof value === "string") {
    try {
      arr = JSON.parse(value)
    } catch {
      return undefined
    }
  }
  return Array.isArray(arr) ? (arr as SubAccountDoc[]) : undefined
}

/**
 * Server-only persistence for client-managed sub-accounts (see
 * lib/sub-account-types.ts). One row per sub-account, keyed by its id and owned
 * by a user. The isolated balance itself lives in `ledger_entries` tagged with
 * `sub_account_id = <this id>`; this table only holds the compartment's
 * metadata and administrator-assigned banking coordinates.
 */

let ensured = false

async function ensureTable(): Promise<void> {
  if (ensured) return
  await query(
    `CREATE TABLE IF NOT EXISTS sub_accounts (
       id         text        PRIMARY KEY,
       user_id    text        NOT NULL,
       label      text        NOT NULL DEFAULT '',
       currency   text        NOT NULL DEFAULT 'EUR',
       purpose    text,
       status     text        NOT NULL DEFAULT 'pending',
       iban       text,
       bic        text,
       admin_note text,
       created_at timestamptz NOT NULL DEFAULT now(),
       decided_at timestamptz
     )`,
  )
  await query(`CREATE INDEX IF NOT EXISTS sub_accounts_user_idx ON sub_accounts (user_id, created_at DESC)`)
  await query(`CREATE INDEX IF NOT EXISTS sub_accounts_status_idx ON sub_accounts (status, created_at DESC)`)
  // Additive migrations for the sub-account's own beneficiary (idempotent).
  await query(`ALTER TABLE sub_accounts ADD COLUMN IF NOT EXISTS beneficiary_name text`)
  await query(`ALTER TABLE sub_accounts ADD COLUMN IF NOT EXISTS beneficiary_details text`)
  // Additive migrations for UBO verification (KYC/passport) vs alias liability.
  await query(`ALTER TABLE sub_accounts ADD COLUMN IF NOT EXISTS verification text NOT NULL DEFAULT 'alias'`)
  await query(`ALTER TABLE sub_accounts ADD COLUMN IF NOT EXISTS kyc_documents jsonb`)
  await query(`ALTER TABLE sub_accounts ADD COLUMN IF NOT EXISTS legal_ack_at timestamptz`)
  // Lifecycle anchors for tariff accrual: activation date (annual-fee anchor,
  // preserved through closure) and closure date (stops annual accrual).
  await query(`ALTER TABLE sub_accounts ADD COLUMN IF NOT EXISTS activated_at timestamptz`)
  await query(`ALTER TABLE sub_accounts ADD COLUMN IF NOT EXISTS closed_at timestamptz`)
  // Client-side dismissal: the owner can purge DECLINED requests from their view
  // without affecting the administrator record. Owner-scoped, persisted so the
  // purge holds across devices.
  await query(`ALTER TABLE sub_accounts ADD COLUMN IF NOT EXISTS dismissed_at timestamptz`)
  // Administrator-side dismissal: the admin can remove a TERMINAL (closed /
  // rejected) request from the admin manager once handled. Kept SEPARATE from
  // the client `dismissed_at` so a client purge never hides a row from the admin
  // and vice-versa.
  await query(`ALTER TABLE sub_accounts ADD COLUMN IF NOT EXISTS admin_dismissed_at timestamptz`)
  // Administrator-side automatic data extraction (OCR) from the uploaded
  // documents — consolidated identity + banking fields, cached on the row.
  await query(`ALTER TABLE sub_accounts ADD COLUMN IF NOT EXISTS extracted_data jsonb`)
  ensured = true
}

/** Coerce the jsonb extraction column into the typed shape, tolerating null. */
function parseExtraction(value: unknown): SubAccountExtraction | undefined {
  if (!value) return undefined
  let obj: unknown = value
  if (typeof value === "string") {
    try {
      obj = JSON.parse(value)
    } catch {
      return undefined
    }
  }
  return obj && typeof obj === "object" ? (obj as SubAccountExtraction) : undefined
}

function rowToSubAccount(r: Record<string, unknown>): SubAccount {
  return {
    id: String(r.id),
    userId: String(r.user_id),
    label: (r.label as string) ?? "",
    currency: (r.currency as string) ?? "EUR",
    purpose: (r.purpose as string) ?? undefined,
    beneficiaryName: (r.beneficiary_name as string) ?? undefined,
    beneficiaryDetails: (r.beneficiary_details as string) ?? undefined,
    verification: ((r.verification as string) ?? "alias") as SubAccountVerification,
    kycDocuments: parseDocs(r.kyc_documents),
    legalResponsibilityAcceptedAt: r.legal_ack_at ? new Date(r.legal_ack_at as string).toISOString() : undefined,
    status: ((r.status as string) ?? "pending") as SubAccountStatus,
    iban: (r.iban as string) ?? undefined,
    bic: (r.bic as string) ?? undefined,
    adminNote: (r.admin_note as string) ?? undefined,
    createdAt: r.created_at ? new Date(r.created_at as string).toISOString() : new Date().toISOString(),
    decidedAt: r.decided_at ? new Date(r.decided_at as string).toISOString() : undefined,
    activatedAt: r.activated_at ? new Date(r.activated_at as string).toISOString() : undefined,
    closedAt: r.closed_at ? new Date(r.closed_at as string).toISOString() : undefined,
    extractedData: parseExtraction(r.extracted_data),
  }
}

/** Store the administrator-side OCR extraction on a sub-account request. */
export async function setSubAccountExtraction(
  id: string,
  extraction: SubAccountExtraction,
): Promise<SubAccount | null> {
  await ensureTable()
  const { rows } = await query(
    `UPDATE sub_accounts SET extracted_data = $2::jsonb WHERE id = $1 RETURNING *`,
    [id, JSON.stringify(extraction)],
  )
  return rows[0] ? rowToSubAccount(rows[0]) : null
}

/** Insert a brand-new sub-account request (status = pending). */
export async function insertSubAccount(input: {
  id: string
  userId: string
  label: string
  currency: string
  purpose?: string
  beneficiaryName?: string
  beneficiaryDetails?: string
  verification: SubAccountVerification
  kycDocuments?: SubAccountDoc[]
  legalResponsibilityAcceptedAt?: string
}): Promise<SubAccount> {
  await ensureTable()
  const { rows } = await query(
    `INSERT INTO sub_accounts
       (id, user_id, label, currency, purpose, beneficiary_name, beneficiary_details,
        verification, kyc_documents, legal_ack_at, status)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9::jsonb,$10,'pending') RETURNING *`,
    [
      input.id,
      input.userId,
      input.label,
      input.currency,
      input.purpose ?? null,
      input.beneficiaryName ?? null,
      input.beneficiaryDetails ?? null,
      input.verification,
      input.kycDocuments && input.kycDocuments.length ? JSON.stringify(input.kycDocuments) : null,
      input.legalResponsibilityAcceptedAt ?? null,
    ],
  )
  return rowToSubAccount(rows[0])
}

/** Owner-scoped update of a sub-account's own beneficiary (managed by the client). */
export async function updateSubAccountBeneficiary(
  id: string,
  userId: string,
  input: { beneficiaryName?: string; beneficiaryDetails?: string },
): Promise<SubAccount | null> {
  await ensureTable()
  const { rows } = await query(
    `UPDATE sub_accounts
        SET beneficiary_name = $3, beneficiary_details = $4
      WHERE id = $1 AND user_id = $2
      RETURNING *`,
    [id, userId, input.beneficiaryName ?? null, input.beneficiaryDetails ?? null],
  )
  return rows[0] ? rowToSubAccount(rows[0]) : null
}

/** All sub-accounts owned by a user (most recent first), excluding any the
 *  client has purged from their view. */
export async function listSubAccountsForUser(userId: string): Promise<SubAccount[]> {
  await ensureTable()
  const { rows } = await query(
    `SELECT * FROM sub_accounts WHERE user_id = $1 AND dismissed_at IS NULL ORDER BY created_at DESC`,
    [userId],
  )
  return rows.map(rowToSubAccount)
}

/**
 * Client purge: hide every DECLINED (rejected) request from the owner's view.
 * Owner-scoped; only rejected rows are affected so live/pending/active
 * sub-accounts are never touched. The administrator record is unchanged (admin
 * lists use listAllSubAccounts). Returns how many were purged.
 */
export async function dismissDeclinedSubAccounts(userId: string): Promise<number> {
  await ensureTable()
  const { rowCount } = await query(
    `UPDATE sub_accounts
        SET dismissed_at = now()
      WHERE user_id = $1 AND status = 'rejected' AND dismissed_at IS NULL`,
    [userId],
  )
  return rowCount ?? 0
}

/** A single sub-account by id (scoped nowhere — callers must check ownership). */
export async function getSubAccountById(id: string): Promise<SubAccount | null> {
  await ensureTable()
  const { rows } = await query(`SELECT * FROM sub_accounts WHERE id = $1`, [id])
  return rows[0] ? rowToSubAccount(rows[0]) : null
}

/** Every sub-account across all users, optionally filtered by status. Admin use.
 *  Rows the admin has dismissed (handled terminal requests) are excluded. */
export async function listAllSubAccounts(status?: SubAccountStatus): Promise<SubAccount[]> {
  await ensureTable()
  const { rows } = status
    ? await query(
        `SELECT * FROM sub_accounts WHERE status = $1 AND admin_dismissed_at IS NULL ORDER BY created_at DESC`,
        [status],
      )
    : await query(`SELECT * FROM sub_accounts WHERE admin_dismissed_at IS NULL ORDER BY created_at DESC`)
  return rows.map(rowToSubAccount)
}

/**
 * Administrator: remove a TERMINAL (closed / rejected) sub-account from the
 * admin manager. Soft delete via `admin_dismissed_at` — the row is preserved
 * for audit but no longer listed. Guarded so live/pending/active rows can never
 * be dismissed (they must be resolved first). Returns the row, or null if it
 * was not in a dismissible state.
 */
export async function dismissSubAccountForAdmin(id: string): Promise<SubAccount | null> {
  await ensureTable()
  const { rows } = await query(
    `UPDATE sub_accounts
        SET admin_dismissed_at = now()
      WHERE id = $1 AND status IN ('closed','rejected') AND admin_dismissed_at IS NULL
      RETURNING *`,
    [id],
  )
  return rows[0] ? rowToSubAccount(rows[0]) : null
}

/**
 * Administrator activation: assign IBAN/BIC and flip to active. Uses a guarded
 * WHERE so a request can only be activated once from the pending state.
 */
export async function activateSubAccount(
  id: string,
  input: { iban: string; bic?: string; adminNote?: string },
): Promise<SubAccount | null> {
  await ensureTable()
  const { rows } = await query(
    `UPDATE sub_accounts
        SET status = 'active', iban = $2, bic = $3, admin_note = $4,
            decided_at = now(), activated_at = COALESCE(activated_at, now())
      WHERE id = $1 AND status IN ('pending','rejected')
      RETURNING *`,
    [id, input.iban, input.bic ?? null, input.adminNote ?? null],
  )
  return rows[0] ? rowToSubAccount(rows[0]) : null
}

  /**
  * Administrator edit of a sub-account's details (any status). Only the keys
  * present in `patch` are changed; an empty string clears an optional field.
  * Currency is deliberately not editable — ledger rows are tagged per
  * compartment and a currency switch would misstate its balance.
  */
  export async function updateSubAccountDetails(
  id: string,
  patch: {
  label?: string
  purpose?: string
  beneficiaryName?: string
  beneficiaryDetails?: string
  iban?: string
  bic?: string
  adminNote?: string
  },
  ): Promise<SubAccount | null> {
  await ensureTable()
  const columns: Record<keyof typeof patch, string> = {
  label: "label",
  purpose: "purpose",
  beneficiaryName: "beneficiary_name",
  beneficiaryDetails: "beneficiary_details",
  iban: "iban",
  bic: "bic",
  adminNote: "admin_note",
  }
  const sets: string[] = []
  const values: unknown[] = [id]
  for (const key of Object.keys(columns) as (keyof typeof patch)[]) {
  const v = patch[key]
  if (v === undefined) continue
  values.push(key === "label" ? v : v.trim() ? v : null)
  sets.push(`${columns[key]} = $${values.length}`)
  }
  if (sets.length === 0) return getSubAccountById(id)
  const { rows } = await query(`UPDATE sub_accounts SET ${sets.join(", ")} WHERE id = $1 RETURNING *`, values)
  return rows[0] ? rowToSubAccount(rows[0]) : null
  }

  /** Administrator decision: reject a pending request. */
export async function rejectSubAccount(id: string, adminNote?: string): Promise<SubAccount | null> {
  await ensureTable()
  const { rows } = await query(
    `UPDATE sub_accounts
        SET status = 'rejected', admin_note = $2, decided_at = now()
      WHERE id = $1 AND status = 'pending'
      RETURNING *`,
    [id, adminNote ?? null],
  )
  return rows[0] ? rowToSubAccount(rows[0]) : null
}

/**
 * Post any sub-account tariffs (service / annual / closing) that have accrued
 * for an owner but are not yet on the ledger. Runs on every ledger read so the
 * recurring ANNUAL fee accrues cross-device with no scheduler; deterministic
 * `SUBA-*` ids make it idempotent (existing rows are skipped). Charges land on
 * the owner's MASTER ledger, so tariffs reflect on the Master Account.
 */
export async function reconcileSubAccountFees(ownerId: string, now: Date = new Date()): Promise<void> {
  await ensureTable()
  const subs = await listSubAccountsForUser(ownerId)
  const relevant = subs.filter((s) => s.status === "active" || s.status === "closed")
  if (!relevant.length) return

  const existing = new Set<string>()
  const { rows } = await query(`SELECT entry_id FROM ledger_entries WHERE user_id = $1 AND entry_id LIKE 'SUBA-%'`, [
    ownerId,
  ])
  for (const r of rows) existing.add(String((r as Record<string, unknown>).entry_id))

  const nowIso = now.toISOString()
  for (const sub of relevant) {
    for (const post of buildSubAccountFeeEntries(sub, nowIso)) {
      if (existing.has(post.id)) continue
      await upsertLedgerEntry(ownerId, post)
      existing.add(post.id)
    }
  }
}

/** Settled + held balance of one compartment in its own currency (mirrors the
 *  client `compartmentBalance` helper: a debit hold reduces available, a credit
 *  hold is ignored, completed rows net normally). */
function compartmentBalanceOf(entries: LedgerEntry[], currency: string, subId: string): number {
  let total = 0
  for (const e of entries) {
    if (e.currency !== currency) continue
    const tag = e.subAccountId || undefined
    if (tag !== subId) continue
    if (e.status === "hold") {
      if (e.direction === "debit") total -= e.amount
    } else {
      total += e.direction === "credit" ? e.amount : -e.amount
    }
  }
  return total
}

/**
 * Sweep a sub-account compartment's remaining balance to the owner's Main
 * (untagged) account in the SAME currency before the compartment is closed, so
 * no funds are ever stranded. Zero-sum on the owner's ledger and fee-free (this
 * is a mandatory closure move, not a user-initiated 2% transfer). Deterministic
 * `SUBA-SWEEP-<subId>` ids make it idempotent — re-running finds a now-empty
 * compartment and does nothing. Returns the amount moved to Main (signed:
 * positive = credited to Main, negative = a deficit carried to Main).
 */
export async function sweepSubAccountBalanceToMain(
  ownerId: string,
  sub: { id: string; currency: string; label: string },
): Promise<number> {
  const entries = await readLedgerEntries(ownerId)
  const balance = compartmentBalanceOf(entries, sub.currency, sub.id)
  if (Math.abs(balance) <= 0.01) return 0

  const amount = Math.abs(balance)
  const positive = balance > 0
  const ref = `SUBA-SWEEP-${sub.id}`
  const nowIso = new Date().toISOString()

  // Empty the compartment (tagged with the sub-account id).
  await upsertLedgerEntry(ownerId, {
    id: `${ref}-OUT`,
    direction: positive ? "debit" : "credit",
    amount,
    currency: sub.currency,
    status: "completed",
    date: nowIso,
    counterparty: "Main account",
    reference: ref,
    comment: `Balance swept to your Main account on closing sub-account "${sub.label}".`,
    category: "Sub-account Closure",
    subAccountId: sub.id,
  })
  // Land it on the Main account (untagged) in the same currency.
  await upsertLedgerEntry(ownerId, {
    id: `${ref}-IN`,
    direction: positive ? "credit" : "debit",
    amount,
    currency: sub.currency,
    status: "completed",
    date: nowIso,
    counterparty: sub.label,
    reference: ref,
    comment: `Balance transferred in from closed sub-account "${sub.label}".`,
    category: "Sub-account Closure",
    subAccountId: undefined,
  })
  return positive ? amount : -amount
}

/**
 * Administrator: reactivate (revive) a CLOSED sub-account. Flips status back to
 * `active` and clears the closure anchor so tariff accrual resumes cleanly, and
 * REFUNDS the €350 closing fee by deleting its deterministic `SUBA-CLOSE-<id>`
 * ledger row (not a credit) — so a future re-close re-charges cleanly via the
 * reconciler's stable id, with no double-refund. The activation date is
 * preserved (annual-fee anchor). The compartment balance is NOT restored: any
 * balance was already swept to the Main account on close and can be moved back
 * via "Add / move funds"; the account revives Active with a 0 compartment.
 */
export async function reactivateSubAccount(id: string, adminNote?: string): Promise<SubAccount | null> {
  await ensureTable()
  const { rows } = await query(
    `UPDATE sub_accounts
        SET status = 'active', admin_note = COALESCE($2, admin_note),
            decided_at = now(), closed_at = NULL
      WHERE id = $1 AND status = 'closed'
      RETURNING *`,
    [id, adminNote ?? null],
  )
  const sub = rows[0] ? rowToSubAccount(rows[0]) : null
  if (sub) {
    // Refund the closing fee: remove the SUBA-CLOSE-<id> debit from the owner's
    // Master ledger. Deterministic id → a later re-close re-posts it fresh.
    await deleteLedgerEntry(sub.userId, `SUBA-CLOSE-${sub.id}`).catch(() => false)
  }
  return sub
}

/** Administrator: close an active sub-account (kept for the audit trail). */
export async function closeSubAccount(id: string, adminNote?: string): Promise<SubAccount | null> {
  await ensureTable()
  const { rows } = await query(
    `UPDATE sub_accounts
        SET status = 'closed', admin_note = COALESCE($2, admin_note),
            decided_at = now(), closed_at = COALESCE(closed_at, now())
      WHERE id = $1 AND status = 'active'
      RETURNING *`,
    [id, adminNote ?? null],
  )
  return rows[0] ? rowToSubAccount(rows[0]) : null
}
