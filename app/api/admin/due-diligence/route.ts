import { NextResponse } from "next/server"
import { adminActionAuthorized } from "@/lib/admin-auth"
import { resolveAccountProfileById } from "@/lib/session-user"
import { countUndecidedHighRisk, listAllDueDiligence } from "@/lib/due-diligence-db"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"

export async function POST(req: Request) {
  const body = (await req.json().catch(() => null)) as { passcode?: string; op?: string } | null
  if (!body || !(await adminActionAuthorized(String(body.passcode ?? "")))) {
    return NextResponse.json({ error: "Not authorized." }, { status: 403 })
  }
  try {
    if (body.op === "count") {
      return NextResponse.json({ count: await countUndecidedHighRisk() })
    }
    const records = await listAllDueDiligence()
    const ids = [...new Set(records.map((r) => r.userId))]
    const labels: Record<string, { name: string; email: string }> = {}
    await Promise.all(
      ids.map(async (id) => {
        try {
          const p = await resolveAccountProfileById(id)
          labels[id] = {
            name: [p.fullName, p.company].filter(Boolean).join(" · ") || id,
            email: p.email ?? "",
          }
        } catch {
          labels[id] = { name: id, email: "" }
        }
      }),
    )
    return NextResponse.json({
      records: records.map((r) => ({ ...r, requester: labels[r.userId] ?? { name: r.userId, email: "" } })),
    })
  } catch (err) {
    console.error("[admin/due-diligence] failed:", err)
    return NextResponse.json({ error: "Could not load due diligence reports." }, { status: 500 })
  }
}
