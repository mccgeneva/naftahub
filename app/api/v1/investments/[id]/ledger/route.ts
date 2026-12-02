// GET /api/v1/investments/{id}/ledger — dated entries for one investment
// (spec v1 §4.4). A foreign or unknown id returns 404.

import { NextResponse } from "next/server"
import {
  apiError,
  authenticateMonitor,
  investmentLedger,
  listOwnerInvestments,
  nextCursor,
  readPage,
} from "@/lib/monitor-api"

export const dynamic = "force-dynamic"
export const runtime = "nodejs"

export async function GET(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const auth = await authenticateMonitor(req, "investments")
  if (!auth.ok) return auth.response

  const { id } = await ctx.params
  try {
    const { raw } = await listOwnerInvestments(auth.owner.id)
    const investment = raw.find((r) => r.id === id)
    if (!investment) return apiError(404, "not_found", "Investment not found.")

    const entries = await investmentLedger(auth.owner.id, investment)
    const { limit, offset } = readPage(req)
    return NextResponse.json({
      investment_id: id,
      entries: entries.slice(offset, offset + limit),
      next_cursor: nextCursor(offset, limit, entries.length),
    })
  } catch {
    return apiError(500, "server_error", "Ledger could not be loaded.")
  }
}
