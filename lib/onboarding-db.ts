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

export async function countNewOnboardingRequests(): Promise<number> {
  await ensureTable()
  const { rows } = await query<{ n: string }>(
    `SELECT COUNT(*)::text AS n FROM onboarding_requests WHERE status = 'new'`,
  )
  return Number(rows[0]?.n ?? 0)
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
