import "server-only"
import { query } from "@/lib/db"
import { readLedgerEntries, availableByCurrency } from "@/lib/ledger-db"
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
