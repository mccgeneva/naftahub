import "server-only"
import { query } from "@/lib/db"

export type DdSubjectType = "individual" | "corporate"
export type DdRiskLevel = "low" | "medium" | "high" | "critical"
export type DdRecommendation = "proceed" | "review" | "reject"
export type DdDecision = "proceed" | "request_info" | "reject"

export interface DdSubject {
  type: DdSubjectType
  name: string
  country?: string
  registrationNumber?: string
  email?: string
  website?: string
  notes?: string
}

export interface DdIndicator {
  category: string
  finding: string
  severity: "info" | "low" | "medium" | "high"
  source: string
}

export interface DdDocumentFinding {
  document: string
  assessment: string
  issues: string[]
}

export interface DdReport {
  summary: string
  riskLevel: DdRiskLevel
  riskScore: number
  confidence: number
  recommendation: DdRecommendation
  recommendationNotes: string
  indicators: DdIndicator[]
  documentFindings: DdDocumentFinding[]
  missingItems: string[]
  nextSteps: string[]
}

export interface DdAuditStep {
  check: string
  status: "done" | "partial" | "unavailable"
  detail: string
  at: string
  sources?: string[]
  articles?: DdArticle[]
}

export interface DdArticle {
  title: string
  link: string
  date: string
  adverse: boolean
}

export interface DueDiligenceRecord {
  id: string
  userId: string
  subject: DdSubject
  documents: { name: string; type: string; size: number }[]
  report: DdReport | null
  audit: DdAuditStep[]
  language: string
  status: "completed" | "failed"
  decision: DdDecision | null
  decisionNote: string | null
  decidedAt: string | null
  createdAt: string
}

let ready: Promise<void> | null = null

function ensureTable() {
  if (!ready) {
    ready = (async () => {
      await query(`CREATE TABLE IF NOT EXISTS due_diligence_reports (
        id text PRIMARY KEY,
        user_id text NOT NULL,
        subject jsonb NOT NULL,
        documents jsonb NOT NULL DEFAULT '[]'::jsonb,
        report jsonb,
        audit jsonb NOT NULL DEFAULT '[]'::jsonb,
        language text NOT NULL DEFAULT 'English',
        status text NOT NULL DEFAULT 'completed',
        risk_level text,
        recommendation text,
        decision text,
        decision_note text,
        decided_at timestamptz,
        created_at timestamptz NOT NULL DEFAULT now()
      )`)
      await query(`CREATE INDEX IF NOT EXISTS due_diligence_user_idx ON due_diligence_reports (user_id, created_at DESC)`)
    })().catch((err) => {
      ready = null
      throw err
    })
  }
  return ready
}

type Row = {
  id: string
  user_id: string
  subject: DdSubject
  documents: DueDiligenceRecord["documents"]
  report: DdReport | null
  audit: DdAuditStep[]
  language: string
  status: DueDiligenceRecord["status"]
  decision: DdDecision | null
  decision_note: string | null
  decided_at: Date | string | null
  created_at: Date | string
}

const iso = (v: Date | string | null) => (v == null ? null : new Date(v).toISOString())

function toRecord(r: Row): DueDiligenceRecord {
  return {
    id: r.id,
    userId: r.user_id,
    subject: r.subject,
    documents: r.documents ?? [],
    report: r.report,
    audit: r.audit ?? [],
    language: r.language,
    status: r.status,
    decision: r.decision,
    decisionNote: r.decision_note,
    decidedAt: iso(r.decided_at),
    createdAt: iso(r.created_at) as string,
  }
}

export async function insertDueDiligence(rec: Omit<DueDiligenceRecord, "decision" | "decisionNote" | "decidedAt" | "createdAt">) {
  await ensureTable()
  const { rows } = await query<Row>(
    `INSERT INTO due_diligence_reports (id, user_id, subject, documents, report, audit, language, status, risk_level, recommendation)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING *`,
    [
      rec.id,
      rec.userId,
      JSON.stringify(rec.subject),
      JSON.stringify(rec.documents),
      rec.report ? JSON.stringify(rec.report) : null,
      JSON.stringify(rec.audit),
      rec.language,
      rec.status,
      rec.report?.riskLevel ?? null,
      rec.report?.recommendation ?? null,
    ],
  )
  return toRecord(rows[0])
}

export async function listDueDiligenceForUser(userId: string): Promise<DueDiligenceRecord[]> {
  await ensureTable()
  const { rows } = await query<Row>(
    `SELECT * FROM due_diligence_reports WHERE user_id = $1 ORDER BY created_at DESC LIMIT 100`,
    [userId],
  )
  return rows.map(toRecord)
}

export async function recordDueDiligenceDecision(
  userId: string,
  id: string,
  decision: DdDecision,
  note: string | null,
): Promise<DueDiligenceRecord | null> {
  await ensureTable()
  const { rows } = await query<Row>(
    `UPDATE due_diligence_reports SET decision = $3, decision_note = $4, decided_at = now()
     WHERE id = $1 AND user_id = $2 RETURNING *`,
    [id, userId, decision, note],
  )
  return rows[0] ? toRecord(rows[0]) : null
}

export async function listAllDueDiligence(limit = 300): Promise<DueDiligenceRecord[]> {
  await ensureTable()
  const { rows } = await query<Row>(`SELECT * FROM due_diligence_reports ORDER BY created_at DESC LIMIT $1`, [limit])
  return rows.map(toRecord)
}

export async function countUndecidedHighRisk(): Promise<number> {
  await ensureTable()
  const { rows } = await query<{ n: string }>(
    `SELECT COUNT(*)::text AS n FROM due_diligence_reports WHERE decision IS NULL AND risk_level IN ('high','critical')`,
  )
  return Number(rows[0]?.n ?? 0)
}
