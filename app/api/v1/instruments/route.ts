// GET /api/v1/instruments — bank instruments held (BG, SBLC, MT760, MTN, bonds...).
// Optional ?status=active|pending|transferred|closed.
import { NextResponse } from "next/server"
import { apiError, authenticateMonitor, nextCursor, readPage } from "@/lib/monitor-api"
import { ownerApprovals, toInstrument } from "@/lib/portfolio-api"
import type { ApprovalKind } from "@/lib/approval-kinds"

export const dynamic = "force-dynamic"
export const runtime = "nodejs"

export async function GET(req: Request) {
  const auth = await authenticateMonitor(req, "portfolio")
  if (!auth.ok) return auth.response
  try {
    const status = new URL(req.url).searchParams.get("status")
    const all = (await ownerApprovals(auth.owner.id, ["instrument" as ApprovalKind])).map(toInstrument)
    const list = status ? all.filter((i) => i.status === status) : all
    const held = all.filter((i) => i.status === "active")
    const { limit, offset } = readPage(req)
    return NextResponse.json({
      instruments: list.slice(offset, offset + limit),
      totals: {
        count: all.length,
        active_count: held.length,
        face_value_eur: Math.round(held.reduce((s, i) => s + i.face_value_eur, 0) * 100) / 100,
      },
      next_cursor: nextCursor(offset, limit, list.length),
    })
  } catch {
    return apiError(500, "server_error", "Instruments could not be loaded.")
  }
}
