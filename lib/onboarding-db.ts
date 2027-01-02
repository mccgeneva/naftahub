import "server-only"
import { query } from "@/lib/db"
import {
  ONBOARDING_TIERS,
  type OnboardingRequest,
  type OnboardingStatus,
  type OnboardingTier,
} from "@/lib/onboarding-types"

// Prospective-client enrolment requests submitted from the public /onboard page
// (passport + optional KYC document). Reviewed by administrators, who then
// contact the applicant to complete onboarding. Nothing here creates an account.

let ensured: Promise<void> | null = null

async function ensureTable(): Promise<void> {
  if (!ensured) {
    ensured = query(`
      CREATE TABLE IF NOT EXISTS onboarding_requests (
        id                     TEXT PRIMARY KEY,
        created_at             TIMESTAMPTZ NOT NULL DEFAULT now(),
        updated_at             TIMESTAMPTZ NOT NULL DEFAULT now(),
        full_name              TEXT NOT NULL DEFAULT '',
        email                  TEXT NOT NULL DEFAULT '',
        phone                  TEXT NOT NULL DEFAULT '',
        country                TEXT NOT NULL DEFAULT '',
        company                TEXT NOT NULL DEFAULT '',
        message                TEXT NOT NULL DEFAULT '',
        passport_pathname      TEXT NOT NULL,
        passport_content_type  TEXT NOT NULL DEFAULT 'image/jpeg',
        kyc_pathname           TEXT,
        kyc_content_type       TEXT,
        kyc_filename           TEXT,
        passport_check         JSONB,
        kyc_analysis           JSONB,
        analysis_status        TEXT NOT NULL DEFAULT 'pending',
        analysis_error         TEXT,
        status                 TEXT NOT NULL DEFAULT 'new',
        admin_note             TEXT NOT NULL DEFAULT '',
        ip                     TEXT,
        user_agent             TEXT
      );
      CREATE INDEX IF NOT EXISTS onboarding_requests_created_idx ON onboarding_requests (created_at DESC);
      CREATE INDEX IF NOT EXISTS onboarding_requests_ip_idx ON onboarding_requests (ip, created_at DESC);
      ALTER TABLE onboarding_requests ADD COLUMN IF NOT EXISTS tier TEXT;
      ALTER TABLE onboarding_requests ADD COLUMN IF NOT EXISTS terms_version TEXT;
      ALTER TABLE onboarding_requests ADD COLUMN IF NOT EXISTS terms_accepted_at TIMESTAMPTZ;
      ALTER TABLE onboarding_requests ADD COLUMN IF NOT EXISTS utility_pathname TEXT;
      ALTER TABLE onboarding_requests ADD COLUMN IF NOT EXISTS utility_content_type TEXT;
      ALTER TABLE onboarding_requests ADD COLUMN IF NOT EXISTS utility_filename TEXT;
      ALTER TABLE onboarding_requests ADD COLUMN IF NOT EXISTS utility_analysis JSONB;
      ALTER TABLE onboarding_requests ADD COLUMN IF NOT EXISTS read_at TIMESTAMPTZ;
      ALTER TABLE onboarding_requests ADD COLUMN IF NOT EXISTS approved_at TIMESTAMPTZ;
      ALTER TABLE onboarding_requests ADD COLUMN IF NOT EXISTS account_request_ref TEXT;
      ALTER TABLE onboarding_requests ADD COLUMN IF NOT EXISTS rejection_reason TEXT;
      ALTER TABLE onboarding_requests ADD COLUMN IF NOT EXISTS rejected_at TIMESTAMPTZ;
      ALTER TABLE onboarding_requests ADD COLUMN IF NOT EXISTS rejection_emailed_at TIMESTAMPTZ;
    `)
      .then(() => undefined)
      .catch((err) => {
        ensured = null
        throw err
      })
  }
  return ensured
}

interface Row {
  id: string
  created_at: Date | string
  updated_at: Date | string
  full_name: string
  email: string
  phone: string
  country: string
  company: string
  message: string
  passport_pathname: string
  passport_content_type: string
  kyc_pathname: string | null
  kyc_content_type: string | null
  kyc_filename: string | null
  passport_check: unknown
  kyc_analysis: unknown
  utility_pathname: string | null
  utility_content_type: string | null
  utility_filename: string | null
  utility_analysis: unknown
  analysis_status: string
  analysis_error: string | null
  status: string
  admin_note: string
  ip: string | null
  tier: string | null
  terms_version: string | null
  terms_accepted_at: Date | string | null
  read_at: Date | string | null
  approved_at: Date | string | null
  account_request_ref: string | null
  rejection_reason: string | null
  rejected_at: Date | string | null
  rejection_emailed_at: Date | string | null
}

const iso = (v: Date | string) => (typeof v === "string" ? v : v.toISOString())

function mapRow(r: Row): OnboardingRequest {
  return {
    id: r.id,
    createdAt: iso(r.created_at),
    updatedAt: iso(r.updated_at),
    fullName: r.full_name,
    email: r.email,
    phone: r.phone,
    country: r.country,
    company: r.company,
    message: r.message,
    passportPathname: r.passport_pathname,
    passportContentType: r.passport_content_type,
    kycPathname: r.kyc_pathname,
    kycContentType: r.kyc_content_type,
    kycFilename: r.kyc_filename,
    passportCheck: (r.passport_check as OnboardingRequest["passportCheck"]) ?? null,
    kycAnalysis: (r.kyc_analysis as OnboardingRequest["kycAnalysis"]) ?? null,
    utilityPathname: r.utility_pathname,
    utilityContentType: r.utility_content_type,
    utilityFilename: r.utility_filename,
    utilityAnalysis: (r.utility_analysis as OnboardingRequest["utilityAnalysis"]) ?? null,
    analysisStatus: (r.analysis_status as OnboardingRequest["analysisStatus"]) ?? "pending",
    analysisError: r.analysis_error,
    status: (r.status as OnboardingStatus) ?? "new",
    adminNote: r.admin_note,
    ip: r.ip,
    tier: (ONBOARDING_TIERS as readonly string[]).includes(r.tier ?? "") ? (r.tier as OnboardingTier) : null,
    termsVersion: r.terms_version,
    termsAcceptedAt: r.terms_accepted_at ? iso(r.terms_accepted_at) : null,
    readAt: r.read_at ? iso(r.read_at) : null,
    approvedAt: r.approved_at ? iso(r.approved_at) : null,
    accountRequestRef: r.account_request_ref,
    rejectionReason: r.rejection_reason,
    rejectedAt: r.rejected_at ? iso(r.rejected_at) : null,
    rejectionEmailedAt: r.rejection_emailed_at ? iso(r.rejection_emailed_at) : null,
  }
}

export interface NewOnboardingRequest {
  id: string
  fullName: string
  email: string
  phone: string
  country: string
  company: string
  message: string
  passportPathname: string
  passportContentType: string
  kycPathname: string | null
  kycContentType: string | null
  kycFilename: string | null
  utilityPathname: string
  utilityContentType: string
  utilityFilename: string
  ip: string | null
  userAgent: string | null
  tier: OnboardingTier
  termsVersion: string
}

export async function insertOnboardingRequest(input: NewOnboardingRequest): Promise<void> {
  await ensureTable()
  await query(
    `INSERT INTO onboarding_requests
       (id, full_name, email, phone, country, company, message, passport_pathname, passport_content_type,
        kyc_pathname, kyc_content_type, kyc_filename, ip, user_agent, tier, terms_version, terms_accepted_at,
        utility_pathname, utility_content_type, utility_filename)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,now(),$17,$18,$19)
     ON CONFLICT (id) DO NOTHING`,
    [
      input.id,
      input.fullName,
      input.email,
      input.phone,
      input.country,
      input.company,
      input.message,
      input.passportPathname,
      input.passportContentType,
      input.kycPathname,
      input.kycContentType,
      input.kycFilename,
      input.ip,
      input.userAgent,
      input.tier,
      input.termsVersion,
      input.utilityPathname,
      input.utilityContentType,
      input.utilityFilename,
    ],
  )
}

export async function saveOnboardingAnalysis(
  id: string,
  result: { passportCheck: unknown; kycAnalysis: unknown; utilityAnalysis?: unknown; error: string | null },
): Promise<void> {
  await ensureTable()
  await query(
    `UPDATE onboarding_requests
        SET passport_check = $2::jsonb, kyc_analysis = $3::jsonb,
            analysis_status = $4, analysis_error = $5, utility_analysis = $6::jsonb, updated_at = now()
      WHERE id = $1`,
    [
      id,
      result.passportCheck == null ? null : JSON.stringify(result.passportCheck),
      result.kycAnalysis == null ? null : JSON.stringify(result.kycAnalysis),
      result.error ? "failed" : "done",
      result.error,
      result.utilityAnalysis == null ? null : JSON.stringify(result.utilityAnalysis),
    ],
  )
}

export async function listOnboardingRequests(limit = 200): Promise<OnboardingRequest[]> {
  await ensureTable()
  const { rows } = await query<Row>(
    `SELECT * FROM onboarding_requests ORDER BY created_at DESC LIMIT $1`,
    [limit],
  )
  return rows.map(mapRow)
}

/** Unread requests still awaiting a decision — drives the admin badge. */
export async function countNewOnboardingRequests(): Promise<number> {
  await ensureTable()
  const { rows } = await query<{ n: string }>(
    `SELECT COUNT(*)::text AS n FROM onboarding_requests
      WHERE read_at IS NULL AND status IN ('new','contacted','in_progress')`,
  )
  return Number(rows[0]?.n ?? 0)
}

export async function getOnboardingRequest(id: string): Promise<OnboardingRequest | null> {
  await ensureTable()
  const { rows } = await query<Row>(`SELECT * FROM onboarding_requests WHERE id = $1`, [id])
  return rows[0] ? mapRow(rows[0]) : null
}

export async function setOnboardingRead(ids: string[], read: boolean): Promise<OnboardingRequest[]> {
  await ensureTable()
  const { rows } = await query<Row>(
    `UPDATE onboarding_requests
        SET read_at = CASE WHEN $2::boolean THEN COALESCE(read_at, now()) ELSE NULL END
      WHERE id = ANY($1::text[]) RETURNING *`,
    [ids, read],
  )
  return rows.map(mapRow)
}

/**
 * Approve: the request (with all its documents) becomes an account-opening
 * request parked ON HOLD for an administrator to complete later. Only open
 * (undecided) requests can be approved.
 */
export async function approveOnboardingRequests(ids: string[]): Promise<OnboardingRequest[]> {
  await ensureTable()
  const { rows } = await query<Row>(
    `UPDATE onboarding_requests
        SET status = 'approved', approved_at = now(), read_at = COALESCE(read_at, now()),
            account_request_ref = COALESCE(account_request_ref, 'ACR-' || upper(substr(md5(id || now()::text), 1, 8))),
            updated_at = now()
      WHERE id = ANY($1::text[]) AND status IN ('new','contacted','in_progress')
      RETURNING *`,
    [ids],
  )
  return rows.map(mapRow)
}

export async function rejectOnboardingRequest(id: string, reason: string): Promise<OnboardingRequest | null> {
  await ensureTable()
  const { rows } = await query<Row>(
    `UPDATE onboarding_requests
        SET status = 'declined', rejection_reason = $2, rejected_at = now(),
            read_at = COALESCE(read_at, now()), updated_at = now()
      WHERE id = $1 AND status IN ('new','contacted','in_progress')
      RETURNING *`,
    [id, reason],
  )
  return rows[0] ? mapRow(rows[0]) : null
}

export async function markRejectionEmailed(id: string): Promise<OnboardingRequest | null> {
  await ensureTable()
  const { rows } = await query<Row>(
    `UPDATE onboarding_requests SET rejection_emailed_at = now() WHERE id = $1 RETURNING *`,
    [id],
  )
  return rows[0] ? mapRow(rows[0]) : null
}

/** Move an on-hold account request to completed once the admin has opened the account. */
export async function completeOnboardingAccount(id: string): Promise<OnboardingRequest | null> {
  await ensureTable()
  const { rows } = await query<Row>(
    `UPDATE onboarding_requests SET status = 'onboarded', updated_at = now()
      WHERE id = $1 AND status = 'approved' RETURNING *`,
    [id],
  )
  return rows[0] ? mapRow(rows[0]) : null
}

/** Delete records; returns the blob pathnames so the caller can remove the files. */
export async function deleteOnboardingRequests(ids: string[]): Promise<string[]> {
  await ensureTable()
  const { rows } = await query<{
    passport_pathname: string
    kyc_pathname: string | null
    utility_pathname: string | null
    status: string
  }>(
    `DELETE FROM onboarding_requests WHERE id = ANY($1::text[])
     RETURNING passport_pathname, kyc_pathname, utility_pathname, status`,
    [ids],
  )
  // A completed request's files now back the created client account's KYC
  // documents, so they are kept when the enrolment record is removed.
  return rows
    .filter((r) => r.status !== "onboarded")
    .flatMap((r) => [r.passport_pathname, r.kyc_pathname, r.utility_pathname])
    .filter((p): p is string => !!p)
}

/** Submissions from one IP in the last `minutes` — abuse guard for the public form. */
export async function countRecentOnboardingFromIp(ip: string, minutes: number): Promise<number> {
  await ensureTable()
  const { rows } = await query<{ n: string }>(
    `SELECT COUNT(*)::text AS n FROM onboarding_requests
      WHERE ip = $1 AND created_at > now() - ($2 || ' minutes')::interval`,
    [ip, String(minutes)],
  )
  return Number(rows[0]?.n ?? 0)
}

export async function updateOnboardingStatus(
  id: string,
  status: OnboardingStatus,
  adminNote: string,
): Promise<OnboardingRequest | null> {
  await ensureTable()
  const { rows } = await query<Row>(
    `UPDATE onboarding_requests SET status = $2, admin_note = $3, updated_at = now()
      WHERE id = $1 RETURNING *`,
    [id, status, adminNote],
  )
  return rows[0] ? mapRow(rows[0]) : null
}
