import { NextResponse } from "next/server"
import { extractOnboardingFields } from "@/lib/kyc-analyze"
import { ONBOARDING_BLOB_PREFIX } from "@/lib/onboarding-types"

// Public: reads a just-uploaded onboarding document and returns the fields it
// contains so the enrolment form can pre-fill itself. Only files under the
// onboarding/ prefix can be read, and each connection is rate-limited.
export const runtime = "nodejs"
export const maxDuration = 60

const WINDOW_MS = 10 * 60 * 1000
const MAX_SCANS = 12
const hits = new Map<string, number[]>()

function rateLimited(ip: string) {
  const now = Date.now()
  const recent = (hits.get(ip) ?? []).filter((t) => now - t < WINDOW_MS)
  recent.push(now)
  hits.set(ip, recent)
  return recent.length > MAX_SCANS
}

export async function POST(req: Request) {
  let body: Record<string, unknown>
  try {
    body = (await req.json()) as Record<string, unknown>
  } catch {
    return NextResponse.json({ ok: false, error: "Invalid request." }, { status: 400 })
  }
  const pathname = typeof body.pathname === "string" ? body.pathname.trim() : ""
  const contentType = typeof body.contentType === "string" ? body.contentType.slice(0, 120) : ""
  const filename = typeof body.filename === "string" ? body.filename.slice(0, 200) : ""
  if (!pathname.startsWith(ONBOARDING_BLOB_PREFIX) || pathname.includes("..")) {
    return NextResponse.json({ ok: false, error: "Invalid file." }, { status: 400 })
  }

  const ip = (req.headers.get("x-forwarded-for") ?? "").split(",")[0]?.trim() || "unknown"
  if (rateLimited(ip)) {
    return NextResponse.json({ ok: false, error: "Too many scans. Please fill the fields manually." }, { status: 429 })
  }

  try {
    const fields = await extractOnboardingFields(pathname, contentType, filename)
    return NextResponse.json({ ok: true, fields })
  } catch (err) {
    console.error("[onboarding] scan failed:", err)
    return NextResponse.json(
      { ok: false, error: "We couldn't read this document automatically. Please fill the fields manually." },
      { status: 422 },
    )
  }
}
