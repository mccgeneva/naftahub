import { NextResponse } from "next/server"
import { adminActionAuthorized } from "@/lib/admin-auth"
import { listDynamicUsers } from "@/lib/admin-users-db"
import { listPpiParams, savePpiParams, deletePpiParams } from "@/lib/ppi-params-db"
import { DEFAULT_PPI_PARAMS, normalizePpiParams } from "@/lib/ppi-params"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"

/**
 * Admin PPI pricing: op `list` (global + per-customer overrides + client roster),
 * `save` (upsert a scope), `delete` (remove a customer override / reset global).
 */
export async function POST(req: Request) {
  let body: { pin?: string; op?: string; scope?: string; params?: unknown }
  try {
    body = await req.json()
  } catch {
    return NextResponse.json({ ok: false, error: "Invalid request body." })
  }
  try {
    if (!(await adminActionAuthorized(typeof body.pin === "string" ? body.pin : ""))) {
      return NextResponse.json({ ok: false, error: "Unauthorized." })
    }
    const op = String(body.op ?? "")
    const scope = body.scope && body.scope !== "" ? String(body.scope) : "global"

    if (op === "list") {
      const [rows, users] = await Promise.all([listPpiParams(), listDynamicUsers()])
      const clients = users
        .filter((u) => u.status === "active")
        .map((u) => ({ id: u.id, fullName: u.profile.fullName, company: u.profile.company, email: u.email }))
      const global = rows.find((r) => r.scope === "global") ?? null
      return NextResponse.json({
        ok: true,
        defaults: DEFAULT_PPI_PARAMS,
        global,
        overrides: rows.filter((r) => r.scope !== "global"),
        clients,
      })
    }
    if (op === "save") {
      const saved = await savePpiParams(scope, normalizePpiParams(body.params))
      return NextResponse.json({ ok: true, params: saved })
    }
    if (op === "delete") {
      await deletePpiParams(scope)
      return NextResponse.json({ ok: true })
    }
    return NextResponse.json({ ok: false, error: "Unknown operation." })
  } catch (err) {
    return NextResponse.json({ ok: false, error: (err as Error).message || "Request failed." })
  }
}
