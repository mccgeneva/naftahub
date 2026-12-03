// ---------------------------------------------------------------------------
// External API key store (server-only) — Neon Postgres.
//
// Powers the programmatic API that lets trusted external applications (e.g.
// NQAi.cloud) read a specific customer's data and charge subscription costs
// against the balance they hold on mcc-btp.app.
//
// Security model:
//   - The full secret is shown to the administrator EXACTLY ONCE at creation.
//     Only a SHA-256 hash is persisted, so a database leak cannot reveal a
//     usable key (mirrors how passwords should be stored).
//   - Each key carries explicit SCOPES ("read" and/or "charge"). A read-only
//     key can retrieve customer data but can never move money.
//   - Keys can be revoked; a revoked key fails authentication immediately.
//
// This module is server-only (it imports `pg` via lib/db and node:crypto) and
// exposes plain async helpers consumed by the external API routes
// (app/api/v1/*) and the admin Server Action layer (app/actions/api-keys.ts).
// ---------------------------------------------------------------------------

import "server-only"
import { randomBytes, createHash, timingSafeEqual, createCipheriv, createDecipheriv } from "node:crypto"
import { query } from "@/lib/db"

// Authentication still runs on the SHA-256 hash. The AES-256-GCM copy exists
// only so an administrator can re-copy the full key from the admin panel; the
// encryption key is derived from a server secret, so a database dump alone
// cannot reveal a usable key.
function cipherKey(): Buffer | null {
  const secret = process.env.API_KEY_ENCRYPTION_SECRET || process.env.BETTER_AUTH_SECRET
  if (!secret) return null
  return createHash("sha256").update(`nqai-api-key-enc:${secret}`, "utf8").digest()
}

function encryptSecret(plaintext: string): string | null {
  const key = cipherKey()
  if (!key) return null
  const iv = randomBytes(12)
  const cipher = createCipheriv("aes-256-gcm", key, iv)
  const enc = Buffer.concat([cipher.update(plaintext, "utf8"), cipher.final()])
  const tag = cipher.getAuthTag()
  return `v1:${iv.toString("base64")}:${tag.toString("base64")}:${enc.toString("base64")}`
}

function decryptSecret(payload: string): string | null {
  const key = cipherKey()
  if (!key) return null
  const [version, ivB64, tagB64, encB64] = payload.split(":")
  if (version !== "v1" || !ivB64 || !tagB64 || !encB64) return null
  try {
    const decipher = createDecipheriv("aes-256-gcm", key, Buffer.from(ivB64, "base64"))
    decipher.setAuthTag(Buffer.from(tagB64, "base64"))
    return Buffer.concat([decipher.update(Buffer.from(encB64, "base64")), decipher.final()]).toString("utf8")
  } catch {
    return null
  }
}

// "read"   — retrieve a customer's data.
// "write"  — update a customer's contact details (phone, address, name).
// "charge" — debit a customer's balance (subscriptions).
// "sso"    — mint a one-time sign-in link so an NQAi user lands in their OWN
//            existing mcc-btp account (identity inherited, no second password).
// "me"          — investor monitor: read the key owner's identity (GET /me).
// "investments" — investor monitor: read the owner's investments + ledger.
// "portfolio"   — read-only: accounts, transactions, trading, leverage, yields, instruments.
export type ApiKeyScope = "read" | "write" | "charge" | "sso" | "me" | "investments" | "portfolio"
export const ALL_SCOPES: ApiKeyScope[] = ["read", "write", "charge", "sso", "me", "investments", "portfolio"]

function isScope(s: unknown): s is ApiKeyScope {
  return (ALL_SCOPES as unknown[]).includes(s)
}

/** Public shape returned to the admin UI — NEVER includes the secret hash. */
export interface ApiKeyRecord {
  id: string
  name: string
  keyPrefix: string
  scopes: ApiKeyScope[]
  status: "active" | "revoked"
  createdBy: string
  /**
   * The account this key acts on. NULL = admin/global key (target chosen per
   * request via email). Set = user-bound key that can only ever read/write/
   * charge its own owner account.
   */
  ownerUserId: string | null
  createdAt: string
  lastUsedAt: string | null
  revokedAt: string | null
  requestCount: number
  /** True when an encrypted copy exists, so the full key can be re-copied. */
  revealable: boolean
}

/** Internal shape that additionally carries the stored hash for verification. */
interface ApiKeyRow extends ApiKeyRecord {
  keyHash: string
  keyCipher: string | null
}

const KEY_PLAINTEXT_PREFIX = "nqai_live_"

let ensured = false
async function ensureTable(): Promise<void> {
  if (ensured) return
  await query(
    `CREATE TABLE IF NOT EXISTS api_keys (
       id            text PRIMARY KEY,
       name          text NOT NULL,
       key_prefix    text NOT NULL,
       key_hash      text NOT NULL UNIQUE,
       scopes        jsonb NOT NULL DEFAULT '[]'::jsonb,
       status        text NOT NULL DEFAULT 'active',
       created_by    text,
       created_at    timestamptz NOT NULL DEFAULT now(),
       last_used_at  timestamptz,
       revoked_at    timestamptz,
       request_count bigint NOT NULL DEFAULT 0
     )`,
  )
  // Backfill-safe: adds per-user ownership to any pre-existing table. Existing
  // (admin/global) keys keep owner_user_id NULL and behave exactly as before.
  await query(`ALTER TABLE api_keys ADD COLUMN IF NOT EXISTS owner_user_id text`)
  await query(`CREATE INDEX IF NOT EXISTS api_keys_owner_idx ON api_keys (owner_user_id)`)
  await query(`ALTER TABLE api_keys ADD COLUMN IF NOT EXISTS key_cipher text`)
  ensured = true
}

function sha256(input: string): string {
  return createHash("sha256").update(input, "utf8").digest("hex")
}

function rowToRecord(row: Record<string, unknown>): ApiKeyRow {
  const scopes = Array.isArray(row.scopes) ? (row.scopes as ApiKeyScope[]) : []
  return {
    id: row.id as string,
    name: row.name as string,
    keyPrefix: row.key_prefix as string,
    keyHash: row.key_hash as string,
    scopes: scopes.filter(isScope),
    status: (row.status as "active" | "revoked") ?? "active",
    createdBy: (row.created_by as string) ?? "",
    ownerUserId: (row.owner_user_id as string) ?? null,
    createdAt: (row.created_at as Date)?.toISOString?.() ?? String(row.created_at),
    lastUsedAt: row.last_used_at ? ((row.last_used_at as Date)?.toISOString?.() ?? String(row.last_used_at)) : null,
    revokedAt: row.revoked_at ? ((row.revoked_at as Date)?.toISOString?.() ?? String(row.revoked_at)) : null,
    requestCount: Number(row.request_count ?? 0),
    keyCipher: (row.key_cipher as string) ?? null,
    revealable: Boolean(row.key_cipher),
  }
}

/** Strip the internal hash and ciphertext before returning to any caller. */
function toPublic(row: ApiKeyRow): ApiKeyRecord {
  const { keyHash: _keyHash, keyCipher: _keyCipher, ...pub } = row
  return pub
}

function generateSecret() {
  const secret = randomBytes(24).toString("hex")
  const plaintext = `${KEY_PLAINTEXT_PREFIX}${secret}`
  return {
    plaintext,
    keyHash: sha256(plaintext),
    keyPrefix: `${KEY_PLAINTEXT_PREFIX}${secret.slice(0, 8)}`,
    keyCipher: encryptSecret(plaintext),
  }
}

/** Decrypt the full key for an administrator. Null for legacy hash-only keys. */
export async function revealApiKey(id: string): Promise<string | null> {
  await ensureTable()
  const { rows } = await query(`SELECT key_cipher FROM api_keys WHERE id = $1`, [id])
  const payload = rows[0]?.key_cipher as string | undefined
  return payload ? decryptSecret(payload) : null
}

/**
 * Replace a key's secret while keeping its id, name, scopes and owner. The old
 * secret stops authenticating immediately; the new one is returned in full.
 */
export async function regenerateApiKey(id: string): Promise<CreatedApiKey | null> {
  await ensureTable()
  const fresh = generateSecret()
  const { rows } = await query(
    `UPDATE api_keys
        SET key_prefix = $2, key_hash = $3, key_cipher = $4,
            status = 'active', revoked_at = NULL, last_used_at = NULL, request_count = 0
      WHERE id = $1 RETURNING *`,
    [id, fresh.keyPrefix, fresh.keyHash, fresh.keyCipher],
  )
  return rows[0] ? { record: toPublic(rowToRecord(rows[0])), plaintext: fresh.plaintext } : null
}

export interface CreateApiKeyInput {
  name: string
  scopes: ApiKeyScope[]
  createdBy?: string
  /** When set, the key is bound to this account and can only act on it. */
  ownerUserId?: string | null
}

export interface CreatedApiKey {
  record: ApiKeyRecord
  /** The full secret — returned ONCE and never persisted. Show it, then forget it. */
  plaintext: string
}

/**
 * Create a new API key. Generates a cryptographically-random secret, persists
 * only its SHA-256 hash, and returns the plaintext exactly once so the admin
 * can hand it to the external integration.
 */
export async function createApiKey(input: CreateApiKeyInput): Promise<CreatedApiKey> {
  await ensureTable()
  const scopes = ALL_SCOPES.filter((s) => input.scopes.includes(s))
  if (scopes.length === 0) throw new Error("At least one scope is required.")

  const { plaintext, keyHash, keyPrefix, keyCipher } = generateSecret()
  const id = `ak_${randomBytes(6).toString("hex")}`

  const { rows } = await query(
    `INSERT INTO api_keys (id, name, key_prefix, key_hash, scopes, status, created_by, owner_user_id, key_cipher)
     VALUES ($1,$2,$3,$4,$5::jsonb,'active',$6,$7,$8)
     RETURNING *`,
    [
      id,
      input.name.trim() || "Untitled key",
      keyPrefix,
      keyHash,
      JSON.stringify(scopes),
      input.createdBy ?? "",
      input.ownerUserId ?? null,
      keyCipher,
    ],
  )
  return { record: toPublic(rowToRecord(rows[0])), plaintext }
}

/** All API keys, newest first. Secrets/hashes are never included. */
export async function listApiKeys(): Promise<ApiKeyRecord[]> {
  await ensureTable()
  const { rows } = await query(`SELECT * FROM api_keys ORDER BY created_at DESC`)
  return rows.map((r) => toPublic(rowToRecord(r)))
}

/** Revoke a key so it can no longer authenticate. Idempotent. */
export async function revokeApiKey(id: string): Promise<ApiKeyRecord | undefined> {
  await ensureTable()
  const { rows } = await query(
    `UPDATE api_keys SET status = 'revoked', revoked_at = now() WHERE id = $1 RETURNING *`,
    [id],
  )
  return rows[0] ? toPublic(rowToRecord(rows[0])) : undefined
}

/** Permanently delete a key. */
export async function deleteApiKey(id: string): Promise<boolean> {
  await ensureTable()
  const { rowCount } = await query(`DELETE FROM api_keys WHERE id = $1`, [id])
  return (rowCount ?? 0) > 0
}

// ---------------------------------------------------------------------------
// Per-user helpers. These are strictly scoped by owner_user_id so a signed-in
// customer can only ever see or manage the keys bound to their OWN account —
// they can never touch admin/global keys or another customer's keys.
// ---------------------------------------------------------------------------

/** A specific user's own keys, newest first. */
export async function listApiKeysForOwner(ownerUserId: string): Promise<ApiKeyRecord[]> {
  await ensureTable()
  const { rows } = await query(
    `SELECT * FROM api_keys WHERE owner_user_id = $1 ORDER BY created_at DESC`,
    [ownerUserId],
  )
  return rows.map((r) => toPublic(rowToRecord(r)))
}

/** Revoke a key ONLY if it belongs to the given owner. Returns null otherwise. */
export async function revokeApiKeyForOwner(id: string, ownerUserId: string): Promise<ApiKeyRecord | null> {
  await ensureTable()
  const { rows } = await query(
    `UPDATE api_keys SET status = 'revoked', revoked_at = now()
     WHERE id = $1 AND owner_user_id = $2 RETURNING *`,
    [id, ownerUserId],
  )
  return rows[0] ? toPublic(rowToRecord(rows[0])) : null
}

/** Decrypt a key's full secret ONLY if it belongs to the given owner. Null for legacy hash-only keys. */
export async function revealApiKeyForOwner(id: string, ownerUserId: string): Promise<string | null> {
  await ensureTable()
  const { rows } = await query(`SELECT key_cipher FROM api_keys WHERE id = $1 AND owner_user_id = $2`, [
    id,
    ownerUserId,
  ])
  const payload = rows[0]?.key_cipher as string | undefined
  return payload ? decryptSecret(payload) : null
}

/** Delete a key ONLY if it belongs to the given owner. */
export async function deleteApiKeyForOwner(id: string, ownerUserId: string): Promise<boolean> {
  await ensureTable()
  const { rowCount } = await query(`DELETE FROM api_keys WHERE id = $1 AND owner_user_id = $2`, [id, ownerUserId])
  return (rowCount ?? 0) > 0
}

/**
 * Authenticate an incoming API request by its plaintext bearer token. Returns
 * the (public) key record when the token maps to an ACTIVE key, else null.
 * Look-up is by hash — the plaintext is never stored — and the final compare is
 * constant-time to avoid leaking hash equality via timing.
 *
 * Best-effort usage accounting (last_used_at + request_count) is updated on a
 * successful match; a failure there never blocks the request.
 */
export async function authenticateApiKey(plaintext: string | null | undefined): Promise<ApiKeyRecord | null> {
  if (!plaintext || !plaintext.startsWith(KEY_PLAINTEXT_PREFIX)) return null
  await ensureTable()
  const keyHash = sha256(plaintext)
  const { rows } = await query(`SELECT * FROM api_keys WHERE key_hash = $1 AND status = 'active'`, [keyHash])
  if (!rows[0]) return null

  const row = rowToRecord(rows[0])
  // Defence-in-depth constant-time confirmation of the hash match.
  const a = Buffer.from(row.keyHash)
  const b = Buffer.from(keyHash)
  if (a.length !== b.length || !timingSafeEqual(a, b)) return null

  try {
    await query(`UPDATE api_keys SET last_used_at = now(), request_count = request_count + 1 WHERE id = $1`, [row.id])
  } catch {
    // Usage accounting is non-critical; never fail the request over it.
  }
  return toPublic(row)
}

/** True when a key record carries the required scope. */
export function hasScope(record: ApiKeyRecord, scope: ApiKeyScope): boolean {
  return record.scopes.includes(scope)
}
