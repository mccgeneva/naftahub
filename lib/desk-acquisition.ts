// Client-safe model for the MCC Trading Desk confidential ISIN acquisition
// & Treasury negotiation workflow. Shared by the API routes and the UI.

export const ACQ_TXN_TYPES = [
  { id: "outright_purchase", label: "Outright Purchase" },
  { id: "leasing", label: "Instrument Leasing" },
  { id: "transfer", label: "Instrument Transfer" },
  { id: "collateral", label: "Collateral Transaction" },
  { id: "otc", label: "OTC Transaction" },
] as const

export type AcqTxnType = (typeof ACQ_TXN_TYPES)[number]["id"]
export const ACQ_TXN_IDS = new Set<string>(ACQ_TXN_TYPES.map((t) => t.id))
export const acqTxnLabel = (id: string) => ACQ_TXN_TYPES.find((t) => t.id === id)?.label ?? id

export type AcqStatus =
  | "pending_review"
  | "channel_exploration"
  | "terms_proposed"
  | "negotiating"
  | "client_accepted"
  | "client_rejected"
  | "settled"
  | "cancelled"

export const ACQ_STATUS_LABELS: Record<AcqStatus, string> = {
  pending_review: "Pending Treasury Review",
  channel_exploration: "Institutional channel exploration",
  terms_proposed: "Commercial terms proposed",
  negotiating: "Further negotiation",
  client_accepted: "Accepted by client",
  client_rejected: "Rejected by client",
  settled: "Settled",
  cancelled: "Cancelled",
}

export const ACQ_OPEN_STATUSES: AcqStatus[] = [
  "pending_review",
  "channel_exploration",
  "terms_proposed",
  "negotiating",
  "client_accepted",
]

export const ACQ_TERMINAL: AcqStatus[] = ["client_rejected", "settled", "cancelled"]

// The 7 workflow stages; returns the 1-based stage the request has reached.
export const ACQ_STAGES = [
  "ISIN identified",
  "Transaction type",
  "Request submitted",
  "Treasury review",
  "Terms proposed",
  "Client decision",
  "Settlement",
] as const

export function acqStageFor(status: AcqStatus): number {
  switch (status) {
    case "pending_review":
      return 3
    case "channel_exploration":
      return 4
    case "terms_proposed":
    case "negotiating":
      return 5
    case "client_accepted":
    case "client_rejected":
      return 6
    case "settled":
    case "cancelled":
      return 7
  }
}

export type AcqInstrument = {
  isin: string
  name: string | null
  issuer: string | null
  type: string | null
  maturity: string | null
  coupon: number | null
  custodian: string | null
  country: string | null
  faceValue: number | null
  currency: string | null
}

export type AcqTerms = {
  price: number
  currency: string
  fee: number
  settlementDate: string | null
  conditions: string
  proposedAt: string
}

// What the CLIENT sees: high-level status + proposed terms only. No internal
// Treasury notes, no counterparty/institutional details.
export type AcqClientView = {
  id: string
  isin: string
  instrument: AcqInstrument
  txnType: AcqTxnType
  nominal: number | null
  currency: string
  clientNote: string
  status: AcqStatus
  terms: AcqTerms | null
  clientResponseNote: string | null
  createdAt: string
  updatedAt: string
}

export type AcqEvent = {
  id: string
  requestId: string
  actor: "client" | "treasury" | "system"
  kind: "status" | "note" | "terms" | "institutional" | "response" | "created"
  summary: string
  detail: Record<string, unknown> | null
  createdAt: string
}

// What TREASURY sees: the full dossier incl. client identity.
export type AcqDossier = AcqClientView & {
  userId: string
  ownerId: string
  clientRef: string
  clientName: string
  clientEmail: string
  clientCompany: string
  externalContactApproved: boolean
  events: AcqEvent[]
}
