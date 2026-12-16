// ---------------------------------------------------------------------------
// Customer Investigation — every OTHER customer-owned store.
//
// The ledger + security audit trail + approvals cover money and most actions,
// but a complete investigation must not skip anything the platform holds on a
// customer: notifications they were sent, inbound SWIFT, KYC uploads,
// generated documents, AML cases, gateway accounts, sub-accounts, membership
// upgrades, equity releases, SWIFT routing, PPI, mandates, source-of-funds,
// SKR, certificates, legal desk, verbiage submissions, desk acquisitions,
// beneficiaries and outgoing blocks.
//
// Each table declares its timestamp columns; every timestamp that falls in the
// range becomes its own event ("created", "decided", "credited", …), so the
// full lifecycle of each record appears in exact time order. Tables are read
// generically (SELECT *) and a missing table/column is skipped, never fatal.
// ---------------------------------------------------------------------------

import "server-only"
import { query } from "@/lib/db"
import { classifyEvent, type TimelineItem } from "@/lib/investigation-types"

interface StoreSpec {
  table: string
  section: string
  /** Column holding the owner id (default user_id). */
  userCol?: string
  /** timestamp column → event verb. */
  events: Record<string, string>
}

const STORES: StoreSpec[] = [
  { table: "user_notifications", section: "Notification sent", events: { created_at: "Notified" } },
  {
    table: "incoming_swift_messages",
    section: "Incoming SWIFT",
    events: { created_at: "Received", read_at: "Read", credited_at: "Credited / booked" },
  },
  { table: "kyc_documents", section: "KYC document", events: { created_at: "Uploaded" } },
  { table: "document_traces", section: "Document generated", events: { created_at: "Generated" } },
  {
    table: "aml_cases",
    section: "AML case",
    events: { created_at: "Opened", client_shared_at: "Shared with client", closed_at: "Closed" },
  },
  { table: "gateway_accounts", section: "Gateway account", events: { submitted_at: "Requested", decided_at: "Decided" } },
  {
    table: "sub_accounts",
    section: "Sub-account",
    events: { created_at: "Requested", decided_at: "Decided", activated_at: "Activated", closed_at: "Closed" },
  },
  {
    table: "membership_upgrades",
    section: "Membership",
    events: { requested_at: "Upgrade requested", approved_at: "Upgrade approved", validated_at: "Upgrade validated" },
  },
  {
    table: "equity_release_requests",
    section: "Equity release",
    events: { created_at: "Requested", decided_at: "Decided", released_at: "Released" },
  },
  {
    table: "equity_release_request",
    section: "Equity release",
    events: { created_at: "Requested", decided_at: "Decided", released_at: "Released" },
  },
  { table: "swift_routing_requests", section: "SWIFT routing", events: { created_at: "Submitted", decided_at: "Decided" } },
  { table: "ppi_policies", section: "PPI policy", events: { created_at: "Created", activated_at: "Activated" } },
  {
    table: "managed_mandates",
    section: "Managed mandate",
    events: { created_at: "Created", activated_at: "Activated", exchange_requested_at: "Exchange requested", closed_at: "Closed" },
  },
  { table: "source_of_funds_files", section: "Source of funds", events: { created_at: "Submitted", decided_at: "Decided" } },
  { table: "client_skr_records", section: "SKR", events: { created_at: "Created" } },
  { table: "client_skr_requests", section: "SKR request", events: { created_at: "Requested" } },
  { table: "certificate_requests", section: "Certificate", events: { created_at: "Requested" } },
  { table: "legal_desk_messages", section: "Legal desk", events: { created_at: "Message" } },
  {
    table: "instrument_verbiage_submissions",
    section: "Instrument verbiage",
    events: { created_at: "Submitted", approved_at: "Approved", transmitted_at: "Transmitted", issued_at: "Issued" },
  },
  { table: "desk_acquisition_requests", section: "Desk acquisition", events: { created_at: "Requested" } },
  { table: "client_beneficiaries", section: "Beneficiary", events: { created_at: "Added", updated_at: "Updated" } },
  { table: "outgoing_blocks", section: "Outgoing block", events: { updated_at: "Changed" } },
  { table: "treasury_accounts", section: "Treasury deposit", events: { established_at: "Established", secured_at: "Secured" } },
]

const PER_TABLE_LIMIT = 3000

const DESC_KEYS = [
  "title",
  "body",
  "summary",
  "message",
  "subject",
  "status",
  "message_type",
  "kind",
  "type",
  "label",
  "file_name",
  "doc_type",
  "document_type",
  "name",
  "bank_name",
  "reference",
  "currency",
  "amount",
  "reason",
  "note",
  "admin_note",
]

function toIso(v: unknown): string | null {
  if (!v) return null
  const d = v instanceof Date ? v : new Date(String(v))
  return Number.isNaN(d.getTime()) ? null : d.toISOString()
}

function describe(row: Record<string, unknown>): string {
  const parts: string[] = []
  for (const k of DESC_KEYS) {
    const v = row[k]
    if (v === null || v === undefined || v === "" || typeof v === "object") continue
    const s = String(v).trim()
    if (!s) continue
    parts.push(k === "title" || k === "body" || k === "summary" || k === "message" ? s : `${k.replace(/_/g, " ")}: ${s}`)
    if (parts.join(" · ").length > 260) break
  }
  return parts.join(" · ").slice(0, 300)
}

function amountOf(row: Record<string, unknown>): { amount: number | null; currency: string | null } {
  const raw = row.amount ?? row.face_value ?? row.requested_amount ?? row.approved_amount
  let amount: number | null = null
  if (raw !== null && raw !== undefined && raw !== "") {
    const n = Number(String(raw).replace(/[^0-9.-]/g, ""))
    if (Number.isFinite(n) && n !== 0) amount = n
  }
  const cur = row.currency
  return { amount, currency: typeof cur === "string" && cur ? cur : null }
}

async function readStore(spec: StoreSpec, userIds: string[], from?: string | null, to?: string | null): Promise<TimelineItem[]> {
  const col = spec.userCol ?? "user_id"
  let rows: Record<string, unknown>[] = []
  try {
    const res = await query(`SELECT * FROM "${spec.table}" WHERE "${col}" = ANY($1) LIMIT ${PER_TABLE_LIMIT}`, [userIds])
    rows = res.rows as Record<string, unknown>[]
  } catch {
    return [] // table absent in this environment
  }
  const items: TimelineItem[] = []
  for (const row of rows) {
    const description = describe(row)
    const { amount, currency } = amountOf(row)
    const status = typeof row.status === "string" ? row.status : null
    const ref = row.id !== undefined && row.id !== null ? String(row.id) : null
    for (const [tsCol, verb] of Object.entries(spec.events)) {
      const at = toIso(row[tsCol])
      if (!at) continue
      if (from && at < from) continue
      if (to && at > to) continue
      // An "updated" stamp equal to creation is not a separate event.
      if (tsCol === "updated_at" && toIso(row.created_at) === at) continue
      items.push({
        at,
        source: "Activity",
        section: spec.section,
        type: verb,
        category: classifyEvent({ source: "Activity", section: spec.section, type: verb, description, amount, status }),
        description: description || `${spec.section} — ${verb}`,
        amount,
        currency,
        status,
        balanceAfter: null,
        ref,
        ip: typeof row.ip_address === "string" ? row.ip_address : typeof row.ip === "string" ? row.ip : null,
        device: typeof row.user_agent === "string" ? row.user_agent.slice(0, 120) : null,
        actor: null,
        compartmentId: "",
        compartment: "",
      })
    }
  }
  return items
}

/** Every record-lifecycle event across the customer's other stores, unsorted. */
export async function listCustomerRecordEvents(
  userIds: string[],
  from?: string | null,
  to?: string | null,
): Promise<TimelineItem[]> {
  const ids = userIds.filter(Boolean)
  if (!ids.length) return []
  const all = await Promise.all(STORES.map((s) => readStore(s, ids, from, to)))
  return all.flat()
}
