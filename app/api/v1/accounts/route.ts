// GET /api/v1/accounts — per-currency balances of the key owner's Master Account.
import { NextResponse } from "next/server"
import { apiError, authenticateMonitor } from "@/lib/monitor-api"
import { balancesFromLedger, ownerLedger } from "@/lib/portfolio-api"

export const dynamic = "force-dynamic"
export const runtime = "nodejs"

export async function GET(req: Request) {
  const auth = await authenticateMonitor(req, "portfolio")
  if (!auth.ok) return auth.response
  try {
    return NextResponse.json(balancesFromLedger(await ownerLedger(auth.owner.id)))
  } catch {
    return apiError(500, "server_error", "Balances could not be loaded.")
  }
}
