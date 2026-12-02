// GET /api/v1/investments — the key owner's own investments (spec v1 §4.3).
// Paginated with ?limit (default 50, max 100) and ?cursor. `totals` covers ALL
// of the owner's investments, not only the current page. No ROI figures.

import { NextResponse } from "next/server"
import {
  apiError,
  authenticateMonitor,
  investmentTotals,
  listOwnerInvestments,
  nextCursor,
  readPage,
} from "@/lib/monitor-api"

export const dynamic = "force-dynamic"
export const runtime = "nodejs"

export async function GET(req: Request) {
  const auth = await authenticateMonitor(req, "investments")
  if (!auth.ok) return auth.response

  try {
    const { list } = await listOwnerInvestments(auth.owner.id)
    const { limit, offset } = readPage(req)
    return NextResponse.json({
      investments: list.slice(offset, offset + limit),
      totals: investmentTotals(list),
      next_cursor: nextCursor(offset, limit, list.length),
    })
  } catch {
    return apiError(500, "server_error", "Investments could not be loaded.")
  }
}
