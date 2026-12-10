import { NextResponse } from "next/server"
import { resolveCurrentSession } from "@/lib/session-user"
import {
  addAcquisitionEvent,
  canCoverTerms,
  getAcquisition,
  toClientView,
  updateAcquisition,
} from "@/lib/desk-acquisition-db"
import type { AcqStatus } from "@/lib/desk-acquisition"
import { notifyAllAdminsOfClientRequest } from "@/lib/notify-admins"
import { logActivity } from "@/app/actions/log-activity"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"

const DECISIONS: Record<string, AcqStatus> = {
  accept: "client_accepted",
  reject: "client_rejected",
  negotiate: "negotiating",
  cancel: "cancelled",
}

export async function POST(req: Request) {
  const session = await resolveCurrentSession()
  if (!session) return NextResponse.json({ ok: false, error: "Not signed in." }, { status: 401 })

  const body = (await req.json().catch(() => null)) as { id?: string; decision?: string; note?: string } | null
  const next = DECISIONS[String(body?.decision ?? "")]
  if (!body?.id || !next) return NextResponse.json({ ok: false, error: "Invalid request." }, { status: 400 })

  const row = await getAcquisition(body.id)
  // Strict per-user isolation: a client can only act on their own requests.
  if (!row || row.userId !== session.id) return NextResponse.json({ ok: false, error: "Request not found." }, { status: 404 })

  const note = typeof body.note === "string" ? body.note.trim().slice(0, 1000) : ""

  if (next === "cancelled") {
    if (!["pending_review", "channel_exploration", "terms_proposed", "negotiating"].includes(row.status)) {
      return NextResponse.json({ ok: false, error: "This request can no longer be withdrawn." }, { status: 409 })
    }
  } else {
    if (row.status !== "terms_proposed" || !row.terms) {
      return NextResponse.json({ ok: false, error: "There are no open terms to respond to." }, { status: 409 })
    }
    if (next === "negotiating" && !note) {
      return NextResponse.json({ ok: false, error: "Tell Treasury what you would like to change." }, { status: 400 })
    }
    if (next === "client_accepted") {
      const cover = await canCoverTerms(row.ownerId, row.terms)
      if (!cover.ok) {
        return NextResponse.json(
          {
            ok: false,
            error: `Your Master Account must cover ${row.terms.currency} ${cover.required.toLocaleString("en-US", { minimumFractionDigits: 2 })} (available ${cover.available.toLocaleString("en-US", { minimumFractionDigits: 2 })}). A negative balance is not permitted — top up first.`,
          },
          { status: 409 },
        )
      }
    }
  }

  const updated = await updateAcquisition(row.id, { status: next, clientResponseNote: note || null })
  const verb = next === "client_accepted" ? "accepted" : next === "client_rejected" ? "rejected" : next === "negotiating" ? "requested further negotiation on" : "withdrew"
  await addAcquisitionEvent({
    requestId: row.id,
    actor: "client",
    kind: "response",
    summary: `Client ${verb} ${next === "cancelled" ? "the request" : "the proposed terms"}`,
    detail: note ? { note } : null,
  }).catch(() => {})

  const name = session.profile.fullName || session.profile.company || "A client"
  await notifyAllAdminsOfClientRequest({
    customerName: name,
    title: `Trading Desk — client ${verb} (${row.isin})`,
    body: `${name} ${verb} ${next === "cancelled" ? "their request" : "the proposed terms"} for ${row.isin}.${note ? ` Note: "${note}"` : ""}`,
    href: "/dashboard/admin?view=deskacq",
    excludeIds: [session.id],
  }).catch(() => {})

  await logActivity({
    action: `Trading Desk acquisition ${row.id}: client ${verb}`,
    category: "Trading Desk",
    details: { isin: row.isin, status: next },
  }).catch(() => {})

  return NextResponse.json({ ok: true, request: updated ? toClientView(updated) : null })
}
