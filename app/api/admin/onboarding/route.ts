import { NextResponse } from "next/server"
import { adminActionAuthorized } from "@/lib/admin-auth"
import {
  countNewOnboardingRequests,
  listOnboardingRequests,
  updateOnboardingStatus,
} from "@/lib/onboarding-db"
import { ONBOARDING_STATUSES, type OnboardingStatus } from "@/lib/onboarding-types"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"

// Admin enrolment-request API (ops: list, count, status). PIN-gated.
export async function POST(req: Request) {
  let body: { pin?: string; op?: string; id?: string; status?: string; note?: string }
  try {
    body = await req.json()
  } catch {
    return NextResponse.json({ ok: false, error: "Invalid request body." })
  }

  try {
    if (!(await adminActionAuthorized(typeof body.pin === "string" ? body.pin : ""))) {
      return NextResponse.json({ ok: false, reason: "unauthorized" })
    }

    if (body.op === "count") {
      return NextResponse.json({ ok: true, count: await countNewOnboardingRequests() })
    }

    if (body.op === "status") {
      const status = body.status as OnboardingStatus
      if (!body.id || !ONBOARDING_STATUSES.includes(status)) {
        return NextResponse.json({ ok: false, error: "Invalid status update." })
      }
      const note = typeof body.note === "string" ? body.note.slice(0, 2000) : ""
      const updated = await updateOnboardingStatus(body.id, status, note)
      if (!updated) return NextResponse.json({ ok: false, error: "Request not found." })
      return NextResponse.json({ ok: true, request: updated })
    }

    return NextResponse.json({ ok: true, requests: await listOnboardingRequests(200) })
  } catch (err) {
    return NextResponse.json({ ok: false, error: (err as Error)?.message ?? "Request failed." })
  }
}
