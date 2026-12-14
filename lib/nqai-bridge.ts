import "server-only"
import { createHmac } from "node:crypto"
import { query } from "@/lib/db"

/**
 * Forwards every account bell alert to the SAME person's NQAi.cloud account.
 *
 * NQAi.cloud is a separate app with its own users, so the recipient is matched
 * there by email. Each request is HMAC-SHA256 signed with NQAI_BRIDGE_SECRET
 * (shared by both projects) and carries the notification's id so the receiver
 * de-duplicates retries.
 *
 * Delivery is durable: the send is kept alive past the response via `after()`
 * (a bare fire-and-forget promise is frozen by the serverless runtime), the
 * outcome is stamped on the notification row, and anything not yet delivered
 * is re-sent by `retryPendingNqaiAlerts()` on the next bell poll.
 */

const DEFAULT_ENDPOINT = "https://www.nqai.cloud/api/bridge/naftahub-alert"
const SEND_TIMEOUT_MS = 8000
const MAX_ATTEMPTS = 6
const RETRY_WINDOW_HOURS = 72
const RETRY_BATCH = 15
const RETRY_COOLDOWN_MS = 60_000

export interface BridgeNotification {
  userId: string
  tone?: string
  title: string
  body: string
  href?: string | null
}

let columnsEnsured = false

async function ensureColumns(): Promise<void> {
  if (columnsEnsured) return
  await query(
    `ALTER TABLE user_notifications
       ADD COLUMN IF NOT EXISTS nqai_forwarded_at timestamptz,
       ADD COLUMN IF NOT EXISTS nqai_attempts integer NOT NULL DEFAULT 0`,
  )
  columnsEnsured = true
}

function appBaseUrl(): string {
  const explicit = process.env.NEXT_PUBLIC_APP_URL || process.env.NEXT_PUBLIC_SITE_URL
  if (explicit) return explicit.replace(/\/$/, "")
  const prod = process.env.VERCEL_PROJECT_PRODUCTION_URL || process.env.VERCEL_URL
  return prod ? `https://${prod.replace(/\/$/, "")}` : "https://mcc-btp.app"
}

async function resolveEmail(userId: string): Promise<string | null> {
  try {
    const { getDynamicUserById } = await import("@/lib/admin-users-db")
    const user = await getDynamicUserById(userId)
    const email = user?.email ?? user?.profile?.email
    return email ? String(email).trim().toLowerCase() : null
  } catch {
    return null
  }
}

/** Returns true when the alert is settled (delivered, or nothing to deliver). */
async function send(id: string, n: BridgeNotification, createdAt?: string): Promise<boolean> {
  const secret = process.env.NQAI_BRIDGE_SECRET
  if (!secret) return false
  const email = await resolveEmail(n.userId)
  if (!email) return true

  const payload = JSON.stringify({
    id,
    email,
    tone: n.tone ?? "info",
    title: n.title,
    body: n.body,
    url: n.href ? `${appBaseUrl()}${n.href.startsWith("/") ? n.href : `/${n.href}`}` : appBaseUrl(),
    source: "mcc-btp.app",
    createdAt: createdAt ?? new Date().toISOString(),
  })
  const timestamp = String(Date.now())
  const signature = createHmac("sha256", secret).update(`${timestamp}.${payload}`).digest("hex")

  const res = await fetch(process.env.NQAI_BRIDGE_URL || DEFAULT_ENDPOINT, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "x-naftahub-timestamp": timestamp,
      "x-naftahub-signature": signature,
    },
    body: payload,
    signal: AbortSignal.timeout(SEND_TIMEOUT_MS),
  })
  if (res.ok) return true
  console.error("[nqai-bridge] delivery failed", res.status)
  return false
}

async function deliverAndRecord(id: string, n: BridgeNotification, createdAt?: string): Promise<void> {
  let settled = false
  try {
    settled = await send(id, n, createdAt)
  } catch (err) {
    console.error("[nqai-bridge] delivery error", err instanceof Error ? err.message : err)
  }
  try {
    await ensureColumns()
    await query(
      settled
        ? `UPDATE user_notifications SET nqai_forwarded_at = now(), nqai_attempts = nqai_attempts + 1 WHERE id = $1`
        : `UPDATE user_notifications SET nqai_attempts = nqai_attempts + 1 WHERE id = $1`,
      [id],
    )
  } catch {
    /* recording is best-effort */
  }
}

async function runInBackground(task: () => Promise<void>): Promise<void> {
  try {
    const { after } = await import("next/server")
    after(task)
    return
  } catch {
    /* outside a request scope — run inline below */
  }
  await task().catch(() => {})
}

export function forwardNotificationToNqai(id: string, n: BridgeNotification): void {
  void runInBackground(() => deliverAndRecord(id, n))
}

let lastRetryAt = 0

/** Re-sends recent alerts that never reached NQAi.cloud. Throttled; never throws. */
export async function retryPendingNqaiAlerts(): Promise<void> {
  if (!process.env.NQAI_BRIDGE_SECRET) return
  const now = Date.now()
  if (now - lastRetryAt < RETRY_COOLDOWN_MS) return
  lastRetryAt = now
  try {
    await ensureColumns()
    const { rows } = await query(
      `SELECT id, user_id, tone, title, body, href, created_at
         FROM user_notifications
        WHERE nqai_forwarded_at IS NULL
          AND nqai_attempts < $1
          AND created_at > now() - ($2 || ' hours')::interval
        ORDER BY created_at ASC
        LIMIT $3`,
      [MAX_ATTEMPTS, String(RETRY_WINDOW_HOURS), RETRY_BATCH],
    )
    for (const row of rows as Record<string, unknown>[]) {
      const createdAt = row.created_at instanceof Date ? row.created_at.toISOString() : String(row.created_at)
      await deliverAndRecord(
        String(row.id),
        {
          userId: String(row.user_id),
          tone: (row.tone as string) ?? "info",
          title: String(row.title ?? ""),
          body: String(row.body ?? ""),
          href: (row.href as string | null) ?? null,
        },
        createdAt,
      )
    }
  } catch (err) {
    console.error("[nqai-bridge] retry sweep failed", err instanceof Error ? err.message : err)
  }
}

export function scheduleNqaiRetrySweep(): void {
  void runInBackground(retryPendingNqaiAlerts)
}
