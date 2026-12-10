import { NextResponse } from "next/server"
import { resolveCurrentSession, resolveDataOwnerIdFor } from "@/lib/session-user"
import { insertAcquisition, listAcquisitionsForUser, toClientView, addAcquisitionEvent } from "@/lib/desk-acquisition-db"
import { ACQ_TXN_IDS, acqTxnLabel, type AcqInstrument, type AcqTxnType } from "@/lib/desk-acquisition"
import { notifyAllAdminsOfClientRequest } from "@/lib/notify-admins"
import { logActivity } from "@/app/actions/log-activity"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"

const ISIN_RE = /^[A-Z]{2}[A-Z0-9]{9}\d$/
const CCY_RE = /^[A-Z]{3}$/

const str = (v: unknown, max = 120): string | null => {
  if (typeof v !== "string") return null
  const t = v.trim().slice(0, max)
  return t.length ? t : null
}
const num = (v: unknown): number | null => {
  const n = typeof v === "number" ? v : Number(v)
  return Number.isFinite(n) ? n : null
}

export async function GET() {
  const session = await resolveCurrentSession()
  if (!session) return NextResponse.json({ ok: false, error: "Not signed in." }, { status: 401 })
  const rows = await listAcquisitionsForUser(session.id)
  return NextResponse.json({ ok: true, requests: rows.map(toClientView) })
}

export async function POST(req: Request) {
  const session = await resolveCurrentSession()
  if (!session) return NextResponse.json({ ok: false, error: "Not signed in." }, { status: 401 })

  const body = (await req.json().catch(() => null)) as Record<string, unknown> | null
  const isin = String(body?.isin ?? "").trim().toUpperCase()
  if (!ISIN_RE.test(isin)) return NextResponse.json({ ok: false, error: "Enter a valid 12-character ISIN." }, { status: 400 })

  const txnType = String(body?.txnType ?? "")
  if (!ACQ_TXN_IDS.has(txnType)) return NextResponse.json({ ok: false, error: "Select a transaction type." }, { status: 400 })

  const currency = String(body?.currency ?? "EUR").toUpperCase()
  if (!CCY_RE.test(currency)) return NextResponse.json({ ok: false, error: "Invalid currency." }, { status: 400 })

  const nominalRaw = num(body?.nominal)
  if (nominalRaw != null && (nominalRaw <= 0 || nominalRaw > 1e13)) {
    return NextResponse.json({ ok: false, error: "Nominal must be a positive amount." }, { status: 400 })
  }

  const ins = (body?.instrument ?? {}) as Record<string, unknown>
  const instrument: AcqInstrument = {
    isin,
    name: str(ins.name),
    issuer: str(ins.issuer),
    type: str(ins.type, 60),
    maturity: str(ins.maturity, 20),
    coupon: num(ins.coupon),
    custodian: str(ins.custodian),
    country: str(ins.country, 60),
    faceValue: num(ins.faceValue),
    currency: str(ins.currency, 3),
  }
  const clientNote = str(body?.note, 1000) ?? ""

  const ownerId = await resolveDataOwnerIdFor(session.id)
  const row = await insertAcquisition({
    userId: session.id,
    ownerId,
    isin,
    instrument,
    txnType: txnType as AcqTxnType,
    nominal: nominalRaw,
    currency,
    clientNote,
  })

  await addAcquisitionEvent({
    requestId: row.id,
    actor: "client",
    kind: "created",
    summary: `Confidential ${acqTxnLabel(txnType)} request submitted for ${isin} — Pending Treasury Review`,
    detail: { nominal: nominalRaw, currency, clientRef: row.clientRef },
  }).catch(() => {})

  const name = session.profile.fullName || session.profile.company || "A client"
  await notifyAllAdminsOfClientRequest({
    customerName: name,
    title: `Trading Desk — ${acqTxnLabel(txnType)} request`,
    body: `${name} submitted a confidential ${acqTxnLabel(txnType)} request for ISIN ${isin}. Open Treasury Desk Requests to review.`,
    href: "/dashboard/admin?view=deskacq",
    excludeIds: [session.id],
  }).catch(() => {})

  await logActivity({
    action: `Trading Desk acquisition request ${row.id} submitted`,
    category: "Trading Desk",
    details: { isin, txnType, currency, nominal: nominalRaw ?? undefined },
  }).catch(() => {})

  return NextResponse.json({ ok: true, request: toClientView(row) })
}
