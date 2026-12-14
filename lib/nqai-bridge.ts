import "server-only"
import { createHmac } from "node:crypto"

/**
 * Forwards every account bell alert to the SAME person's NQAi.cloud account.
 *
 * NQAi.cloud is a separate app with its own users, so the recipient is matched
 * there by email. Each request is HMAC-SHA256 signed with NQAI_BRIDGE_SECRET
 * (shared by both projects) and carries the notification's id so the receiver
 * can de-duplicate retries. Best-effort: it never throws and never delays the
 * notification that was already stored here.
 */

const DEFAULT_ENDPOINT = "https://www.nqai.cloud/api/bridge/naftahub-alert"
const SEND_TIMEOUT_MS = 5000

export interface BridgeNotification {
  userId: string
  tone?: string
  title: string
  body: string
  href?: string | null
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

async function send(id: string, n: BridgeNotification): Promise<void> {
  const secret = process.env.NQAI_BRIDGE_SECRET
  if (!secret) return
  const email = await resolveEmail(n.userId)
  if (!email) return

  const payload = JSON.stringify({
    id,
    email,
    tone: n.tone ?? "info",
    title: n.title,
    body: n.body,
    url: n.href ? `${appBaseUrl()}${n.href.startsWith("/") ? n.href : `/${n.href}`}` : appBaseUrl(),
    source: "mcc-btp.app",
    createdAt: new Date().toISOString(),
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
  if (!res.ok && res.status !== 404) {
    console.error("[nqai-bridge] delivery failed", res.status)
  }
}

export function forwardNotificationToNqai(id: string, n: BridgeNotification): void {
  void send(id, n).catch((err) => {
    console.error("[nqai-bridge] delivery error", err instanceof Error ? err.message : err)
  })
}
