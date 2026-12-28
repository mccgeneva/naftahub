import "server-only"
import { query } from "@/lib/db"

// Platform-wide counterparty block driven by the user's own Due Diligence
// decisions. If the latest decision a user recorded on an entity is "reject",
// every payment, transfer and service involving that entity is refused for that
// user. Re-opening the report in Due Diligence and choosing "Proceed" (or a newer
// report on the same entity that is approved) lifts the block immediately.

const LEGAL_SUFFIXES = new Set([
  "ltd", "limited", "llc", "inc", "incorporated", "corp", "corporation", "co", "company",
  "sa", "ag", "gmbh", "plc", "bv", "nv", "srl", "spa", "sarl", "sas", "lp", "llp", "pte",
  "pty", "fzco", "fze", "fzllc", "dmcc", "oy", "ab", "as", "kg", "the",
])

export function normalizeEntityName(raw: string): string {
  return raw
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .split(" ")
    .filter((t) => t && !LEGAL_SUFFIXES.has(t))
    .join(" ")
    .trim()
}

function namesMatch(a: string, b: string): boolean {
  if (!a || !b) return false
  if (a === b) return true
  const [short, long] = a.length <= b.length ? [a, b] : [b, a]
  // Containment only for distinctive names, matched on word boundaries.
  return short.length >= 6 && ` ${long} `.includes(` ${short} `)
}

// The platform operator's own people and companies. Clients cannot run Due
// Diligence on them and cannot block them; no report is generated at all.
const PROTECTED_ENTITIES = [
  "Luigi Forino",
  "André Koller",
  "Marc Dunand Corner",
  "MCC Capital",
  "MCC Petroli",
  "MCC Petroli Company",
  "MCC Holding SA",
  "NAC Enterprise",
  "Neural Artificial Corporation",
].map(normalizeEntityName)

export function isProtectedEntity(name: string): boolean {
  const norm = normalizeEntityName(name)
  return PROTECTED_ENTITIES.some((p) => namesMatch(norm, p))
}

export const PROTECTED_ENTITY_MESSAGE =
  "This name belongs to the platform operator, which cannot be assessed with this tool. For official company documentation, contact admin@mccgva.ch."

export interface RejectedEntity {
  reportId: string
  name: string
  email: string | null
  rejectedAt: string
}

export async function listRejectedEntities(userId: string): Promise<RejectedEntity[]> {
  try {
    const { rows } = await query<{
      id: string
      subject: { name?: string; email?: string }
      decision: string | null
      decided_at: Date | string
    }>(
      `SELECT id, subject, decision, decided_at FROM due_diligence_reports
       WHERE user_id = $1 AND decision IS NOT NULL ORDER BY decided_at DESC`,
      [userId],
    )
    // Latest decision per entity wins, so approving the report again lifts the block.
    const seen = new Set<string>()
    const out: RejectedEntity[] = []
    for (const r of rows) {
      const key = normalizeEntityName(r.subject?.name ?? "")
      if (!key || seen.has(key) || isProtectedEntity(key)) continue
      seen.add(key)
      if (r.decision === "reject") {
        out.push({
          reportId: r.id,
          name: r.subject?.name ?? key,
          email: r.subject?.email?.trim().toLowerCase() || null,
          rejectedAt: new Date(r.decided_at).toISOString(),
        })
      }
    }
    return out
  } catch (err) {
    // Table not created yet = no rejections recorded.
    if (/does not exist/i.test((err as Error).message)) return []
    throw err
  }
}

const COUNTERPARTY_KEY =
  /^(beneficiar|counterpart|recipient|payee|buyer|seller|supplier|vendor|issuer|partner|consignee|shipper|broker|agent|company|entity|toName|to$)/i
const IGNORED_KEY = /^(accountHolder|holder|customer|owner|applicantUser|user)/i

function collectCandidates(value: unknown, out: Set<string>, depth = 0, key = "") {
  if (depth > 4 || value == null) return
  if (typeof value === "string") {
    if (key && COUNTERPARTY_KEY.test(key) && !IGNORED_KEY.test(key)) {
      const v = value.trim()
      if (v && v.length <= 200) out.add(v)
    }
    return
  }
  if (Array.isArray(value)) {
    for (const v of value) collectCandidates(v, out, depth + 1, key)
    return
  }
  if (typeof value === "object") {
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      collectCandidates(v, out, depth + 1, k)
    }
  }
}

export function counterpartyCandidates(payload: unknown, extra: Array<string | null | undefined> = []): string[] {
  const set = new Set<string>()
  collectCandidates(payload, set)
  for (const e of extra) if (e && e.trim()) set.add(e.trim())
  return [...set]
}

export function findRejectedMatch(rejected: RejectedEntity[], candidates: string[]): RejectedEntity | null {
  if (!rejected.length || !candidates.length) return null
  for (const c of candidates) {
    const lc = c.toLowerCase()
    const norm = normalizeEntityName(c)
    for (const r of rejected) {
      if (r.email && lc.includes("@") && lc === r.email) return r
      if (namesMatch(norm, normalizeEntityName(r.name))) return r
    }
  }
  return null
}

export function rejectedEntityMessage(r: RejectedEntity): string {
  return `Operation refused: "${r.name}" was rejected in your Due Diligence report. Payments and services with this entity are blocked. To allow them, open Due Diligence, find the report on "${r.name}" and select Proceed.`
}

/** Returns a refusal message when the operation involves an entity the user rejected, else null. Fails open. */
export async function checkRejectedCounterparty(
  userId: string,
  payload: unknown,
  extra: Array<string | null | undefined> = [],
): Promise<string | null> {
  try {
    const rejected = await listRejectedEntities(userId)
    if (!rejected.length) return null
    const match = findRejectedMatch(rejected, counterpartyCandidates(payload, extra))
    return match ? rejectedEntityMessage(match) : null
  } catch (err) {
    console.log("[v0] due-diligence entity block check failed (allowing):", (err as Error).message)
    return null
  }
}
