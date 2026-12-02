// GET /api/v1/leverage — leverage lines, internal loans, monetizations, project
// funding and treasury financing. Optional ?status=active|pending|closed.
import { NextResponse } from "next/server"
import { apiError, authenticateMonitor, nextCursor, readPage } from "@/lib/monitor-api"
import { LEVERAGE_KINDS, ownerApprovals, toLeverage } from "@/lib/portfolio-api"

export const dynamic = "force-dynamic"
export const runtime = "nodejs"

export async function GET(req: Request) {
  const auth = await authenticateMonitor(req, "portfolio")
  if (!auth.ok) return auth.response
  try {
    const status = new URL(req.url).searchParams.get("status")
    const all = (await ownerApprovals(auth.owner.id, LEVERAGE_KINDS)).map(toLeverage)
    const list = status ? all.filter((f) => f.status === status) : all
    const live = all.filter((f) => f.status === "active")
    const { limit, offset } = readPage(req)
    return NextResponse.json({
      facilities: list.slice(offset, offset + limit),
      totals: {
        count: all.length,
        active_count: live.length,
        borrowed_eur: Math.round(live.reduce((s, f) => s + f.borrowed_eur, 0) * 100) / 100,
      },
      next_cursor: nextCursor(offset, limit, list.length),
    })
  } catch {
    return apiError(500, "server_error", "Financing could not be loaded.")
  }
}
