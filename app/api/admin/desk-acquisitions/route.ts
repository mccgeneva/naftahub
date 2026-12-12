import { NextResponse } from "next/server"
import { adminActionAuthorized } from "@/lib/admin-auth"
import { resolveAccountProfileById } from "@/lib/session-user"
import {
  addAcquisitionEvent,
  countActionableAcquisitions,
  settleAcquisition,
  platformPurchasePrice,
  getAcquisition,
  listAcquisitionEvents,
  listAllAcquisitions,
  updateAcquisition,
} from "@/lib/desk-acquisition-db"
import { ACQ_STATUS_LABELS, acqTxnLabel, type AcqDossier, type AcqStatus, type AcqTerms } from "@/lib/desk-acquisition"
import { insertNotification } from "@/lib/notifications-db"
import { logActivity } from "@/app/actions/log-activity"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"

const TREASURY_STATUSES = new Set<AcqStatus>(["pending_review", "channel_exploration", "negotiating", "settled", "cancelled"])
const CCY_RE = /^[A-Z]{3}$/

const bad = (error: string, status = 400) => NextResponse.json({ ok: false, error }, { status })

export async function POST(req: Request) {
  const body = (await req.json().catch(() => null)) as Record<string, unknown> | null
  if (!(await adminActionAuthorized(String(body?.pin ?? "")))) return bad("Not authorised.", 401)
  const op = String(body?.op ?? "")

  if (op === "count") {
    return NextResponse.json({ ok: true, count: await countActionableAcquisitions() })
  }

  if (op === "list") {
    const rows = await listAllAcquisitions()
    const events = await listAcquisitionEvents(rows.map((r) => r.id))
    const dossiers: AcqDossier[] = await Promise.all(
      rows.map(async (r) => {
        const p = await resolveAccountProfileById(r.userId).catch(() => null)
        return {
          ...r,
          clientName: p?.fullName || r.userId,
          clientEmail: p?.email || "",
          clientCompany: p?.company || "",
          events: events.filter((e) => e.requestId === r.id),
        }
      }),
    )
    return NextResponse.json({ ok: true, requests: dossiers })
  }

  const id = String(body?.id ?? "")
  const row = id ? await getAcquisition(id) : null
  if (!row) return bad("Request not found.", 404)
  if (row.status === "settled" || row.status === "cancelled" || row.status === "client_rejected") {
    if (op !== "note") return bad("This request is closed.", 409)
  }

  const notifyClient = (title: string, msg: string, tone: "info" | "success" | "warning" = "info") =>
    insertNotification({ userId: row.userId, tone, title, body: msg, href: "/dashboard/desk" }).catch(() => {})

  if (op === "note") {
    const note = String(body?.note ?? "").trim().slice(0, 2000)
    if (!note) return bad("Enter a note.")
    await addAcquisitionEvent({ requestId: row.id, actor: "treasury", kind: "note", summary: note, detail: null })
    return NextResponse.json({ ok: true })
  }

  if (op === "approve-contact") {
    await updateAcquisition(row.id, { externalContactApproved: true, status: "channel_exploration" })
    await addAcquisitionEvent({
      requestId: row.id,
      actor: "treasury",
      kind: "status",
      summary: `Administrator approved institutional channel contact (client disclosed only as ${row.clientRef})`,
      detail: null,
    })
    await notifyClient("Trading Desk — Treasury review in progress", `Treasury is exploring institutional channels for ${row.isin}.`)
    return NextResponse.json({ ok: true })
  }

  if (op === "institutional") {
    if (!row.externalContactApproved) return bad("Approve institutional contact before logging external communications.", 409)
    const bank = String(body?.bank ?? "").trim().slice(0, 120)
    const bic = String(body?.bic ?? "").trim().toUpperCase().slice(0, 11)
    const summary = String(body?.summary ?? "").trim().slice(0, 2000)
    if (!bank || !summary) return bad("Enter the counterparty bank and a summary.")
    await addAcquisitionEvent({
      requestId: row.id,
      actor: "treasury",
      kind: "institutional",
      summary: `Bank-to-bank interaction with ${bank}${bic ? ` (${bic})` : ""}: ${summary}`,
      detail: { bank, bic, summary, clientRef: row.clientRef },
    })
    return NextResponse.json({ ok: true })
  }

  if (op === "propose") {
    const t = (body?.terms ?? {}) as Record<string, unknown>
    const price = Number(t.price)
    const fee = Number(t.fee ?? 0)
    const currency = String(t.currency ?? row.currency).toUpperCase()
    if (!Number.isFinite(price) || price <= 0) return bad("Enter a positive price.")
    if (!Number.isFinite(fee) || fee < 0) return bad("Fee cannot be negative.")
    if (!CCY_RE.test(currency)) return bad("Invalid currency.")
    const terms: AcqTerms = {
      price: Math.round(price * 100) / 100,
      fee: Math.round(fee * 100) / 100,
      currency,
      settlementDate: typeof t.settlementDate === "string" && t.settlementDate ? t.settlementDate.slice(0, 10) : null,
      conditions: String(t.conditions ?? "").trim().slice(0, 2000),
      proposedAt: new Date().toISOString(),
    }
    await updateAcquisition(row.id, { terms, status: "terms_proposed", clientResponseNote: null })
    await addAcquisitionEvent({
      requestId: row.id,
      actor: "treasury",
      kind: "terms",
      summary: `Commercial terms proposed: ${currency} ${terms.price.toLocaleString("en-US")} + fee ${terms.fee.toLocaleString("en-US")}`,
      detail: terms as unknown as Record<string, unknown>,
    })
    await notifyClient(
      "Trading Desk — commercial terms proposed",
      `Treasury proposed terms for your ${acqTxnLabel(row.txnType)} of ${row.isin}: ${currency} ${terms.price.toLocaleString("en-US")}. Review and accept, reject or negotiate on the Trading Desk.`,
      "success",
    )
    return NextResponse.json({ ok: true })
  }

  const settle = async (terms: AcqTerms, how: string) => {
    const p = await resolveAccountProfileById(row.userId).catch(() => null)
    const res = await settleAcquisition(row, terms, p?.fullName || p?.company || "")
    if (!res.ok) return bad(res.error, 409)
    await updateAcquisition(row.id, { status: "settled", terms })
    await addAcquisitionEvent({
      requestId: row.id,
      actor: "treasury",
      kind: "status",
      summary: `${how}: Master Account debited ${terms.currency} ${(terms.price + terms.fee).toLocaleString("en-US")} and instrument ${res.instrumentId} issued to the client's Bank Instruments`,
      detail: null,
    })
    await notifyClient(
      "Trading Desk — instrument acquired",
      `Your ${acqTxnLabel(row.txnType)} of ${row.isin} is settled. The instrument is now in your Bank Instruments and ${terms.currency} ${(terms.price + terms.fee).toLocaleString("en-US")} was charged to your Master Account.`,
      "success",
    )
    await logActivity({
      action: `Treasury settled acquisition ${row.id} (${row.isin})`,
      category: "Administration / Trading Desk",
      details: { isin: row.isin, instrumentId: res.instrumentId },
    }).catch(() => {})
    return NextResponse.json({ ok: true })
  }

  if (op === "approve-issue") {
    const t = (body?.terms ?? {}) as Record<string, unknown>
    const fallback = row.nominal && row.nominal > 0 ? platformPurchasePrice(row.nominal) : 0
    const price = Number(t.price ?? 0) > 0 ? Number(t.price) : fallback
    const fee = Number(t.fee ?? 0)
    const currency = String(t.currency || row.currency).toUpperCase()
    if (!Number.isFinite(price) || price <= 0) return bad("Enter the acquisition price to charge.")
    if (!Number.isFinite(fee) || fee < 0) return bad("Fee cannot be negative.")
    if (!CCY_RE.test(currency)) return bad("Invalid currency.")
    return settle(
      {
        price: Math.round(price * 100) / 100,
        fee: Math.round(fee * 100) / 100,
        currency,
        settlementDate: new Date().toISOString().slice(0, 10),
        conditions: String(t.conditions ?? "").trim().slice(0, 2000),
        proposedAt: new Date().toISOString(),
      },
      "Approved & issued by Treasury",
    )
  }

  if (op === "status") {
    const next = String(body?.status ?? "") as AcqStatus
    if (!TREASURY_STATUSES.has(next)) return bad("Invalid status.")
    if (next === "channel_exploration" && !row.externalContactApproved) {
      return bad("Use \"Approve institutional contact\" to open external channels.", 409)
    }
    if (next === "settled") {
      if (row.status !== "client_accepted" || !row.terms) return bad("Only client-accepted terms can be settled.", 409)
      return settle(row.terms, "Settled on client-accepted terms")
    }
    const reason = String(body?.note ?? "").trim().slice(0, 1000)
    await updateAcquisition(row.id, { status: next })
    await addAcquisitionEvent({
      requestId: row.id,
      actor: "treasury",
      kind: "status",
      summary: `Status → ${ACQ_STATUS_LABELS[next]}${reason ? ` — ${reason}` : ""}`,
      detail: null,
    })
    await notifyClient(
      `Trading Desk — ${ACQ_STATUS_LABELS[next]}`,
      `Your request for ${row.isin} is now: ${ACQ_STATUS_LABELS[next]}.${reason ? ` ${reason}` : ""}`,
      next === "cancelled" ? "warning" : "info",
    )
    await logActivity({
      action: `Treasury set acquisition ${row.id} to ${ACQ_STATUS_LABELS[next]}`,
      category: "Administration / Trading Desk",
      details: { isin: row.isin },
    }).catch(() => {})
    return NextResponse.json({ ok: true })
  }

  return bad("Unknown operation.")
}
