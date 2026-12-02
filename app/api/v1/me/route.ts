// GET /api/v1/me — the account that owns the bearer key (spec v1 §4.2).

import { NextResponse } from "next/server"
import { authenticateMonitor, monitorStatus } from "@/lib/monitor-api"

export const dynamic = "force-dynamic"
export const runtime = "nodejs"

export async function GET(req: Request) {
  const auth = await authenticateMonitor(req, "me")
  if (!auth.ok) return auth.response
  const { owner } = auth
  return NextResponse.json({
    user_id: owner.id,
    email: owner.email,
    display_name: owner.profile.fullName || owner.profile.company || owner.email,
    status: monitorStatus(owner.status),
  })
}
