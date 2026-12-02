// GET /api/v1/transactions — the Master Account ledger, newest first.
// Optional filters: ?currency=EUR ?from=YYYY-MM-DD ?to=YYYY-MM-DD; paginated (?limit, ?cursor).
import { NextResponse } from "next/server"
import { apiError, authenticateMonitor, nextCursor, readPage } from "@/lib/monitor-api"
import { ownerLedger, toTransaction } from "@/lib/portfolio-api"

export const dynamic = "force-dynamic"
export const runtime = "nodejs"

export async function GET(req: Request) {
  const auth = await authenticateMonitor(req, "portfolio")
  if (!auth.ok) return auth.response
  try {
    const p = new URL(req.url).searchParams
    const currency = p.get("currency")?.toUpperCase()
    const from = p.get("from")
    const to = p.get("to")
    const rows = (await ownerLedger(auth.owner.id))
      .filter((e) => !e.subAccountId)
      .filter((e) => !currency || e.currency.toUpperCase() === currency)
      .filter((e) => !from || e.date.slice(0, 10) >= from)
      .filter((e) => !to || e.date.slice(0, 10) <= to)
      .sort((a, b) => b.date.localeCompare(a.date))
    const { limit, offset } = readPage(req)
    return NextResponse.json({
      transactions: rows.slice(offset, offset + limit).map(toTransaction),
      total: rows.length,
      next_cursor: nextCursor(offset, limit, rows.length),
    })
  } catch {
    return apiError(500, "server_error", "Transactions could not be loaded.")
  }
}
