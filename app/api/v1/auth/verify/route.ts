// POST /api/v1/auth/verify — investor-monitor credential check (spec v1 §4.1).
// No bearer key: protected by the IP allowlist, a 20/min per-IP limit and a
// 5-failures-in-15-min lockout. Every failure returns the SAME 401 with a
// similar response time, so nothing reveals whether an email exists.
// The request body (password) is never logged.

import { NextResponse } from "next/server"
import { getDynamicUserByEmail } from "@/lib/admin-users-db"
import {
  apiError,
  guardTransport,
  limitVerifyIp,
  lockoutRemaining,
  recordVerifyFailure,
  clearVerifyFailures,
  safeEqual,
} from "@/lib/monitor-api"

export const dynamic = "force-dynamic"
export const runtime = "nodejs"

const MIN_RESPONSE_MS = 600

async function padTo(start: number) {
  const wait = MIN_RESPONSE_MS - (Date.now() - start) + Math.floor(Math.random() * 120)
  if (wait > 0) await new Promise((r) => setTimeout(r, wait))
}

function invalid() {
  return apiError(401, "invalid_credentials", "Invalid email or password.")
}

export async function POST(req: Request) {
  const start = Date.now()
  const blocked = guardTransport(req)
  if (blocked) return blocked

  const limited = await limitVerifyIp(req)
  if (limited) return limited

  let email = ""
  let password = ""
  try {
    const body = (await req.json()) as { email?: unknown; password?: unknown }
    email = typeof body.email === "string" ? body.email.trim() : ""
    password = typeof body.password === "string" ? body.password : ""
  } catch {
    await padTo(start)
    return invalid()
  }
  if (!email || !password) {
    await padTo(start)
    return invalid()
  }

  try {
    const locked = await lockoutRemaining(email)
    if (locked) {
      await padTo(start)
      return apiError(429, "too_many_attempts", "Too many attempts. Try again later.", { "Retry-After": String(locked) })
    }

    const user = await getDynamicUserByEmail(email).catch(() => undefined)
    // Always run the compare (against a dummy when the user is unknown) so
    // timing does not reveal whether the email exists.
    const matches = safeEqual(password, user?.password ?? "\u0000no-account\u0000")
    const ok = !!user && matches && user.status === "active" && user.profile.passwordResetRequired !== true

    if (!ok) {
      await recordVerifyFailure(email).catch(() => {})
      await padTo(start)
      return invalid()
    }

    await clearVerifyFailures(email).catch(() => {})
    await padTo(start)
    return NextResponse.json({ ok: true, user_id: user.id })
  } catch {
    await padTo(start)
    return apiError(500, "server_error", "Verification is temporarily unavailable.")
  }
}
