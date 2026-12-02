// GET /api/v1/portfolio — one-call summary of every section for the key owner.
import { NextResponse } from "next/server"
import { apiError, authenticateMonitor, investmentTotals, listOwnerInvestments } from "@/lib/monitor-api"
import {
  LEVERAGE_KINDS,
  balancesFromLedger,
  isTradingEntry,
  ownerApprovals,
  ownerLedger,
  toInstrument,
  toLeverage,
  toYield,
} from "@/lib/portfolio-api"
import type { ApprovalKind } from "@/lib/approval-kinds"

export const dynamic = "force-dynamic"
export const runtime = "nodejs"

const sum = (xs: number[]) => Math.round(xs.reduce((s, x) => s + x, 0) * 100) / 100

export async function GET(req: Request) {
  const auth = await authenticateMonitor(req, "portfolio")
  if (!auth.ok) return auth.response
  try {
    const id = auth.owner.id
    const [ledger, fund, financing, yields, instruments] = await Promise.all([
      ownerLedger(id),
      listOwnerInvestments(id),
      ownerApprovals(id, LEVERAGE_KINDS),
      ownerApprovals(id, ["ppp" as ApprovalKind]),
      ownerApprovals(id, ["instrument" as ApprovalKind]),
    ])
    const lev = financing.map(toLeverage).filter((f) => f.status === "active")
    const ppp = yields.map(toYield).filter((y) => y.status === "active")
    const inst = instruments.map(toInstrument).filter((i) => i.status === "active")
    return NextResponse.json({
      generated_at: new Date().toISOString(),
      accounts: balancesFromLedger(ledger),
      treuhand_fund: investmentTotals(fund.list),
      trading: { movements: ledger.filter((e) => !e.subAccountId && isTradingEntry(e)).length },
      leverage: { active_count: lev.length, borrowed_eur: sum(lev.map((f) => f.borrowed_eur)) },
      yields: { active_count: ppp.length, invested_eur: sum(ppp.map((y) => y.amount_eur)) },
      instruments: { active_count: inst.length, face_value_eur: sum(inst.map((i) => i.face_value_eur)) },
    })
  } catch {
    return apiError(500, "server_error", "Portfolio could not be loaded.")
  }
}
