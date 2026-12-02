// GET /api/v1/trading — trading-related money movements on the Master Account
// (wallet funding/withdrawals, realized results, margin charges). Paginated.
import { NextResponse } from "next/server"
import { apiError, authenticateMonitor, nextCursor, readPage } from "@/lib/monitor-api"
import { isTradingEntry, ownerLedger, toTransaction } from "@/lib/portfolio-api"

export const dynamic = "force-dynamic"
export const runtime = "nodejs"

export async function GET(req: Request) {
  const auth = await authenticateMonitor(req, "portfolio")
  if (!auth.ok) return auth.response
  try {
    const rows = (await ownerLedger(auth.owner.id))
      .filter((e) => !e.subAccountId && isTradingEntry(e))
      .sort((a, b) => b.date.localeCompare(a.date))
    const { limit, offset } = readPage(req)
    return NextResponse.json({
      movements: rows.slice(offset, offset + limit).map(toTransaction),
      total: rows.length,
      next_cursor: nextCursor(offset, limit, rows.length),
    })
  } catch {
    return apiError(500, "server_error", "Trading activity could not be loaded.")
  }
}
