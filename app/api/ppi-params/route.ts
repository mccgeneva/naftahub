import { NextResponse } from "next/server"
import { resolveCurrentSession, resolveDataOwnerIdFor } from "@/lib/session-user"
import { getPpiParamsForOwner } from "@/lib/ppi-params-db"
import { DEFAULT_PPI_PARAMS } from "@/lib/ppi-params"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"

/** The signed-in customer's resolved PPI pricing (for the leverage preview). */
export async function GET() {
  try {
    const session = await resolveCurrentSession()
    if (!session?.id) return NextResponse.json({ ok: true, params: DEFAULT_PPI_PARAMS })
    const ownerId = await resolveDataOwnerIdFor(session.id)
    return NextResponse.json({ ok: true, params: await getPpiParamsForOwner(ownerId) })
  } catch {
    return NextResponse.json({ ok: true, params: DEFAULT_PPI_PARAMS })
  }
}
