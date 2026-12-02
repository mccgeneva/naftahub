// GET /api/v1/yields — Yield / PPP programs. Optional ?status=active|pending|closed.
import { NextResponse } from "next/server"
import { apiError, authenticateMonitor, nextCursor, readPage } from "@/lib/monitor-api"
import { ownerApprovals, toYield } from "@/lib/portfolio-api"
import type { ApprovalKind } from "@/lib/approval-kinds"

export const dynamic = "force-dynamic"
export const runtime = "nodejs"

export async function GET(req: Request) {
  const auth = await authenticateMonitor(req, "portfolio")
  if (!auth.ok) return auth.response
  try {
    const status = new URL(req.url).searchParams.get("status")
    const all = (await ownerApprovals(auth.owner.id, ["ppp" as ApprovalKind])).map(toYield)
    const list = status ? all.filter((y) => y.status === status) : all
    const live = all.filter((y) => y.status === "active")
    const { limit, offset } = readPage(req)
    return NextResponse.json({
      programs: list.slice(offset, offset + limit),
      totals: {
        count: all.length,
        active_count: live.length,
        invested_eur: Math.round(live.reduce((s, y) => s + y.amount_eur, 0) * 100) / 100,
      },
      next_cursor: nextCursor(offset, limit, list.length),
    })
  } catch {
    return apiError(500, "server_error", "Yield programs could not be loaded.")
  }
}
