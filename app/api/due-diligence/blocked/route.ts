import { NextResponse } from "next/server"
import { resolveCurrentSession } from "@/lib/session-user"
import { checkRejectedCounterparty } from "@/lib/dd-entity-block"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"

export async function POST(req: Request) {
  const session = await resolveCurrentSession()
  if (!session) return NextResponse.json({ blocked: null }, { status: 401 })
  let candidates: string[] = []
  try {
    const body = (await req.json()) as { candidates?: unknown }
    if (Array.isArray(body.candidates)) {
      candidates = body.candidates.filter((c): c is string => typeof c === "string").slice(0, 10)
    }
  } catch {
    return NextResponse.json({ blocked: null }, { status: 400 })
  }
  const blocked = await checkRejectedCounterparty(session.id, null, candidates)
  return NextResponse.json({ blocked })
}
