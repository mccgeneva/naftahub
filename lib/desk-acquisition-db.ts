import "server-only"
import { query } from "@/lib/db"
import { readLedgerEntries, availableByCurrency, upsertLedgerEntry } from "@/lib/ledger-db"
import { insertApproval, decideApproval } from "@/lib/approvals-db"
import { convertCurrency } from "@/lib/fx"
import type {
  AcqClientView,
  AcqEvent,
  AcqInstrument,
  AcqStatus,
  AcqTerms,
  AcqTxnType,
} from "@/lib/desk-acquisition"

let ready: Promise<void> | null = null
function ensureTables(): Promise<void> {
  if (!ready) {
    ready = (async () => {
      await query(`CREATE TABLE IF NOT EXISTS desk_acquisition_requests (
        id text PRIMARY KEY,
        user_id text NOT NULL,
        owner_id text NOT NULL,
        client_ref text NOT NULL,
        isin text NOT NULL,
        instrument jsonb NOT NULL,
        txn_type text NOT NULL,
        nominal numeric,
        currency text NOT NULL DEFAULT 'EUR',
        client_note text NOT NULL DEFAULT '',
        status text NOT NULL DEFAULT 'pending_review',
        terms jsonb,
        client_response_note text,
        external_contact_approved boolean NOT NULL DEFAULT false,
        created_at timestamptz NOT NULL DEFAULT now(),
        updated_at timestamptz NOT NULL DEFAULT now()
      )`)
      await query(`CREATE INDEX IF NOT EXISTS desk_acq_user_idx ON desk_acquisition_requests (user_id)`)
      await query(`CREATE TABLE IF NOT EXISTS desk_acquisition_events (
        id text PRIMARY KEY,
        request_id text NOT NULL,
        actor text NOT NULL,
        kind text NOT NULL,
        summary text NOT NULL,
        detail jsonb,
        created_at timestamptz NOT NULL DEFAULT now()
      )`)
      await query(`CREATE INDEX IF NOT EXISTS desk_acq_events_req_idx ON desk_acquisition_events (request_id)`)
    })().catch((e) => {
      ready = null
      throw e
    })
  }
  return ready
}

const rid = (p: string) =>
  `${p}-${Date.now().toString(36).toUpperCase()}-${Math.random().toString(36).slice(2, 7).toUpperCase()}`

export type AcqRow = AcqClientView & {
  userId: string
  ownerId: string
  clientRef: string
  externalContactApproved: boolean
}

function toRow(r: Record<string, unknown>): AcqRow {
  return {
    id: String(r.id),
    userId: String(r.user_id),
    ownerId: String(r.owner_id),
    clientRef: String(r.client_ref),
    isin: String(r.isin),
    instrument: r.instrument as AcqInstrument,
    txnType: r.txn_type as AcqTxnType,
    nominal: r.nominal == null ? null : Number(r.nominal),
    currency: String(r.currency),
    clientNote: String(r.client_note ?? ""),
    status: r.status as AcqStatus,
    terms: (r.terms as AcqTerms | null) ?? null,
    clientResponseNote: (r.client_response_note as string | null) ?? null,
    externalContactApproved: Boolean(r.external_contact_approved),
    createdAt: new Date(r.created_at as string).toISOString(),
    updatedAt: new Date(r.updated_at as string).toISOString(),
  }
}

// Strip everything Treasury-internal before handing a row to the client.
export function toClientView(r: AcqRow): AcqClientView {
  return {
    id: r.id,
    isin: r.isin,
    instrument: r.instrument,
    txnType: r.txnType,
    nominal: r.nominal,
    currency: r.currency,
    clientNote: r.clientNote,
    status: r.status,
    terms: r.terms,
    clientResponseNote: r.clientResponseNote,
    createdAt: r.createdAt,
    updatedAt: r.updatedAt,
  }
}

export async function insertAcquisition(input: {
  userId: string
  ownerId: string
  isin: string
  instrument: AcqInstrument
  txnType: AcqTxnType
  nominal: number | null
  currency: string
  clientNote: string
}): Promise<AcqRow> {
  await ensureTables()
  const id = rid("ACQ")
  // Anonymous reference used for any external/institutional exchange — the
  // client's identity is never disclosed to the instrument owner at this stage.
  const clientRef = `MCC-CL-${Math.random().toString(36).slice(2, 8).toUpperCase()}`
  const { rows } = await query(
    `INSERT INTO desk_acquisition_requests
      (id, user_id, owner_id, client_ref, isin, instrument, txn_type, nominal, currency, client_note)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING *`,
    [
      id,
      input.userId,
      input.ownerId,
      clientRef,
      input.isin,
      JSON.stringify(input.instrument),
      input.txnType,
      input.nominal,
      input.currency,
      input.clientNote,
    ],
  )
  return toRow(rows[0])
}

export async function getAcquisition(id: string): Promise<AcqRow | null> {
  await ensureTables()
  const { rows } = await query(`SELECT * FROM desk_acquisition_requests WHERE id = $1`, [id])
  return rows[0] ? toRow(rows[0]) : null
}

export async function listAcquisitionsForUser(userId: string): Promise<AcqRow[]> {
  await ensureTables()
  const { rows } = await query(
    `SELECT * FROM desk_acquisition_requests WHERE user_id = $1 ORDER BY created_at DESC LIMIT 100`,
    [userId],
  )
  return rows.map(toRow)
}

export async function listAllAcquisitions(): Promise<AcqRow[]> {
  await ensureTables()
  const { rows } = await query(`SELECT * FROM desk_acquisition_requests ORDER BY updated_at DESC LIMIT 300`)
  return rows.map(toRow)
}

export async function countActionableAcquisitions(): Promise<number> {
  await ensureTables()
  const { rows } = await query(
    `SELECT COUNT(*)::int AS n FROM desk_acquisition_requests
     WHERE status IN ('pending_review','channel_exploration','negotiating','client_accepted')`,
  )
  return Number(rows[0]?.n ?? 0)
}

export async function updateAcquisition(
  id: string,
  patch: Partial<{
    status: AcqStatus
    terms: AcqTerms | null
    clientResponseNote: string | null
    externalContactApproved: boolean
  }>,
): Promise<AcqRow | null> {
  await ensureTables()
  const sets: string[] = []
  const vals: unknown[] = [id]
  const add = (col: string, v: unknown) => {
    vals.push(v)
    sets.push(`${col} = $${vals.length}`)
  }
  if (patch.status !== undefined) add("status", patch.status)
  if (patch.terms !== undefined) add("terms", patch.terms ? JSON.stringify(patch.terms) : null)
  if (patch.clientResponseNote !== undefined) add("client_response_note", patch.clientResponseNote)
  if (patch.externalContactApproved !== undefined) add("external_contact_approved", patch.externalContactApproved)
  if (!sets.length) return getAcquisition(id)
  const { rows } = await query(
    `UPDATE desk_acquisition_requests SET ${sets.join(", ")}, updated_at = now() WHERE id = $1 RETURNING *`,
    vals,
  )
  return rows[0] ? toRow(rows[0]) : null
}

// Every state change / note / institutional interaction is appended to the
// request's lineage — the auditable NQAD synapse trail.
export async function addAcquisitionEvent(e: Omit<AcqEvent, "id" | "createdAt">): Promise<void> {
  await ensureTables()
  await query(
    `INSERT INTO desk_acquisition_events (id, request_id, actor, kind, summary, detail) VALUES ($1,$2,$3,$4,$5,$6)`,
    [rid("SYN"), e.requestId, e.actor, e.kind, e.summary, e.detail ? JSON.stringify(e.detail) : null],
  )
}

export async function listAcquisitionEvents(requestIds: string[]): Promise<AcqEvent[]> {
  if (!requestIds.length) return []
  await ensureTables()
  const { rows } = await query(
    `SELECT * FROM desk_acquisition_events WHERE request_id = ANY($1) ORDER BY created_at ASC`,
    [requestIds],
  )
  return rows.map((r) => ({
    id: String(r.id),
    requestId: String(r.request_id),
    actor: r.actor as AcqEvent["actor"],
    kind: r.kind as AcqEvent["kind"],
    summary: String(r.summary),
    detail: (r.detail as Record<string, unknown> | null) ?? null,
    createdAt: new Date(r.created_at as string).toISOString(),
  }))
}

function instrumentTypeCode(type: string | null): { code: string; full: string } {
  const t = (type ?? "").toLowerCase()
  if (t.includes("medium term") || t.includes("mtn")) return { code: "MTN", full: "Medium Term Note" }
  if (t.includes("euro") && t.includes("bond")) return { code: "EUROBOND", full: "Eurobond" }
  if (t.includes("bond")) return { code: "BOND", full: type || "Bond" }
  if (t.includes("standby") || t.includes("sblc")) return { code: "SBLC", full: "Standby Letter of Credit" }
  if (t.includes("guarantee")) return { code: "BG", full: "Bank Guarantee" }
  return { code: "BOND", full: type || "Security" }
}

function parseMaturity(value: string | null): string | null {
  if (!value) return null
  const d = new Date(value)
  return Number.isFinite(d.getTime()) && d.getFullYear() > 2000 ? d.toISOString().slice(0, 10) : null
}

// NAFTAhub buys bank instruments at 20% of face value and resells them on the
// marketplace at 23% (ACQUISITION_FEE_RATES.purchase).
export const PLATFORM_PURCHASE_RATE = 0.2
const PLATFORM_ADMIN_EMAIL = "admin@mccgva.ch"

export function platformPurchasePrice(faceValue: number): number {
  return Math.round(faceValue * PLATFORM_PURCHASE_RATE * 100) / 100
}

async function isPlatformAdminOwner(ownerId: string): Promise<boolean> {
  try {
    const { getDynamicUserByEmail } = await import("@/lib/admin-users-db")
    const admin = await getDynamicUserByEmail(PLATFORM_ADMIN_EMAIL)
    return !!admin && admin.id === ownerId
  } catch {
    return false
  }
}

// Settles an agreed acquisition: debits the client's Master Account (price +
// fee, deterministic ids so a retry never double-charges) and issues the
// instrument into the client's Bank Instruments as an approved holding.
export async function settleAcquisition(
  row: AcqRow,
  terms: AcqTerms,
  holderName: string,
): Promise<{ ok: true; instrumentId: string } | { ok: false; error: string }> {
  const faceForPrice = row.nominal && row.nominal > 0 ? row.nominal : Number(row.instrument.faceValue ?? 0)
  if (faceForPrice > 0 && (await isPlatformAdminOwner(row.ownerId))) {
    terms = { ...terms, price: platformPurchasePrice(faceForPrice) }
  }
  const cover = await canCoverTerms(row.ownerId, terms)
  if (!cover.ok) {
    return {
      ok: false,
      error: `The client's Master Account must cover ${terms.currency} ${cover.required.toLocaleString("en-US", { minimumFractionDigits: 2 })} (available ${cover.available.toLocaleString("en-US", { minimumFractionDigits: 2 })}).`,
    }
  }

  const now = new Date().toISOString()
  const { code, full } = instrumentTypeCode(row.instrument.type)
  const faceValue = row.nominal && row.nominal > 0 ? row.nominal : Number(row.instrument.faceValue ?? 0) || terms.price
  const currency = row.instrument.currency || row.currency
  const issuer = row.instrument.issuer || row.instrument.name || "Issuer"
  const maturity = parseMaturity(row.instrument.maturity)
  const expiry = maturity ?? new Date(Date.now() + 3 * 365 * 86400000).toISOString().slice(0, 10)
  const daysRemaining = Math.max(0, Math.round((new Date(expiry).getTime() - Date.now()) / 86400000))
  const instrumentId = `${code}-${row.id}`

  await upsertLedgerEntry(row.ownerId, {
    id: `DESK-ACQ-${row.id}`,
    direction: "debit",
    amount: Math.round(terms.price * 100) / 100,
    currency: terms.currency,
    status: "completed",
    date: now,
    counterparty: "MCC Treasury — Trading Desk",
    reference: row.isin,
    category: "Instrument Acquisition",
    comment: `${full} ${row.isin} (${issuer}) acquired via the Trading Desk.`,
  })
  if (terms.fee > 0) {
    await upsertLedgerEntry(row.ownerId, {
      id: `DESK-ACQ-${row.id}-FEE`,
      direction: "debit",
      amount: Math.round(terms.fee * 100) / 100,
      currency: terms.currency,
      status: "completed",
      date: new Date(Date.now() - 1000).toISOString(),
      counterparty: "MCC Treasury — Trading Desk",
      reference: row.isin,
      category: "Instrument Acquisition Fee",
      comment: `Treasury fee for the acquisition of ${row.isin}.`,
    })
  }

  const instrument: Record<string, unknown> = {
    id: instrumentId,
    type: code,
    typeFull: full,
    issuer,
    isin: row.isin,
    faceValue,
    currency,
    rating: "AAA",
    coupon: row.instrument.coupon ?? undefined,
    purpose: `Acquired via the Trading Desk — pledgeable as leverage / PPP collateral`,
    assignable: true,
    monetizable: true,
    blocked: false,
    owner: holderName || undefined,
    issuedDate: now.slice(0, 10),
    expiryDate: expiry,
    daysRemaining,
    deliveryMethod: row.instrument.custodian ? `Euroclear / ${row.instrument.custodian}` : "Euroclear / Clearstream",
    tradeType: `Trading Desk acquisition (${row.txnType.replace(/_/g, " ")})`,
  }

  const created = await insertApproval({
    userId: row.userId,
    kind: "instrument",
    title: `${full} · ${issuer}`,
    summary: `${currency} ${faceValue.toLocaleString("en-US")} ${full} ${row.isin} acquired via the Trading Desk.`,
    amount: faceValue,
    currency,
    payload: { issuedByAdmin: true, instrument, deskAcquisitionId: row.id },
  })
  await decideApproval(created.id, "approved", "Treasury")
  return { ok: true, instrumentId }
}

// No negative Master Account: the proposed total must be covered by the
// client's available (non-held) balance across currencies.
export async function canCoverTerms(
  ownerId: string,
  terms: AcqTerms,
): Promise<{ ok: boolean; available: number; required: number }> {
  const required = Math.round((terms.price + terms.fee) * 100) / 100
  const avail = availableByCurrency(await readLedgerEntries(ownerId))
  let available = 0
  for (const [ccy, amt] of Object.entries(avail)) {
    if (amt > 0) available += ccy === terms.currency ? amt : convertCurrency(amt, ccy, terms.currency)
  }
  available = Math.round(available * 100) / 100
  return { ok: required <= available + 0.01, available, required }
}
