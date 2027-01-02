import { NextResponse } from "next/server"
import { del } from "@vercel/blob"
import { adminActionAuthorized } from "@/lib/admin-auth"
import {
  approveOnboardingRequests,
  completeOnboardingAccount,
  countNewOnboardingRequests,
  deleteOnboardingRequests,
  getOnboardingRequest,
  listOnboardingRequests,
  markRejectionEmailed,
  rejectOnboardingRequest,
  setOnboardingRead,
  updateOnboardingStatus,
} from "@/lib/onboarding-db"
import { sendOnboardingRejectionEmail } from "@/lib/onboarding-email"
import { ONBOARDING_STATUSES, type OnboardingStatus } from "@/lib/onboarding-types"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"

const MAX_IDS = 200

function cleanIds(v: unknown): string[] {
  if (!Array.isArray(v)) return []
  return [...new Set(v.filter((x): x is string => typeof x === "string" && x.length > 0 && x.length < 100))].slice(
    0,
    MAX_IDS,
  )
}

// Admin enrolment-request API. PIN-gated.
// ops: list, count, status, read, approve, reject, complete, delete
export async function POST(req: Request) {
  let body: {
    pin?: string
    op?: string
    id?: string
    ids?: unknown
    status?: string
    note?: string
    read?: boolean
    reason?: string
  }
  try {
    body = await req.json()
  } catch {
    return NextResponse.json({ ok: false, error: "Invalid request body." })
  }

  try {
    if (!(await adminActionAuthorized(typeof body.pin === "string" ? body.pin : ""))) {
      return NextResponse.json({ ok: false, reason: "unauthorized" })
    }

    switch (body.op) {
      case "count":
        return NextResponse.json({ ok: true, count: await countNewOnboardingRequests() })

      case "status": {
        const status = body.status as OnboardingStatus
        if (!body.id || !ONBOARDING_STATUSES.includes(status)) {
          return NextResponse.json({ ok: false, error: "Invalid status update." })
        }
        const note = typeof body.note === "string" ? body.note.slice(0, 2000) : ""
        const updated = await updateOnboardingStatus(body.id, status, note)
        if (!updated) return NextResponse.json({ ok: false, error: "Request not found." })
        return NextResponse.json({ ok: true, request: updated })
      }

      case "read": {
        const ids = cleanIds(body.ids)
        if (!ids.length) return NextResponse.json({ ok: false, error: "No requests selected." })
        return NextResponse.json({ ok: true, requests: await setOnboardingRead(ids, body.read !== false) })
      }

      case "approve": {
        const ids = cleanIds(body.ids)
        if (!ids.length) return NextResponse.json({ ok: false, error: "No requests selected." })
        const approved = await approveOnboardingRequests(ids)
        return NextResponse.json({ ok: true, requests: approved, skipped: ids.length - approved.length })
      }

      case "reject": {
        const ids = cleanIds(body.ids)
        const reason = typeof body.reason === "string" ? body.reason.trim().slice(0, 2000) : ""
        if (!ids.length) return NextResponse.json({ ok: false, error: "No requests selected." })
        if (reason.length < 10) {
          return NextResponse.json({ ok: false, error: "Give the applicant a clear reason (at least 10 characters)." })
        }
        const results = []
        let emailed = 0
        let skipped = 0
        for (const id of ids) {
          const rejected = await rejectOnboardingRequest(id, reason)
          if (!rejected) {
            skipped++
            continue
          }
          const sent = rejected.email
            ? await sendOnboardingRejectionEmail({ to: rejected.email, name: rejected.fullName, reason })
            : false
          if (sent) {
            emailed++
            results.push((await markRejectionEmailed(id)) ?? rejected)
          } else {
            results.push(rejected)
          }
        }
        return NextResponse.json({ ok: true, requests: results, emailed, skipped })
      }

      case "complete": {
        if (!body.id) return NextResponse.json({ ok: false, error: "Missing request." })
        const done = await completeOnboardingAccount(body.id)
        if (!done) return NextResponse.json({ ok: false, error: "Only an approved, on-hold request can be completed." })
        return NextResponse.json({ ok: true, request: done })
      }

      case "resend-rejection": {
        if (!body.id) return NextResponse.json({ ok: false, error: "Missing request." })
        const r = await getOnboardingRequest(body.id)
        if (!r || r.status !== "declined" || !r.rejectionReason) {
          return NextResponse.json({ ok: false, error: "This request is not rejected." })
        }
        const sent = await sendOnboardingRejectionEmail({ to: r.email, name: r.fullName, reason: r.rejectionReason })
        if (!sent) return NextResponse.json({ ok: false, error: "The email could not be sent." })
        return NextResponse.json({ ok: true, request: (await markRejectionEmailed(r.id)) ?? r })
      }

      case "delete": {
        const ids = cleanIds(body.ids)
        if (!ids.length) return NextResponse.json({ ok: false, error: "No requests selected." })
        const pathnames = await deleteOnboardingRequests(ids)
        await Promise.all(
          pathnames.map((p) =>
            del(p).catch(() => {
              // Best-effort: the record is already gone; a leftover file is harmless.
            }),
          ),
        )
        return NextResponse.json({ ok: true, deleted: ids })
      }

      default:
        return NextResponse.json({ ok: true, requests: await listOnboardingRequests(500) })
    }
  } catch (err) {
    return NextResponse.json({ ok: false, error: (err as Error)?.message ?? "Request failed." })
  }
}
